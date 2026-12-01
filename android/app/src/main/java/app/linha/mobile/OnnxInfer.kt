package app.linha.mobile

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import java.io.File
import java.nio.FloatBuffer

/**
 * Inferência do `htdemucs_6s_fp16weights.onnx` via ONNX Runtime.
 *
 * O grafo tem forma fixa: entrada `mix` `(1, 2, 343980)` float32 e saída
 * `stems` `(1, 6, 2, 343980)`, na ordem `drums, bass, other, vocals, guitar,
 * piano`. A sessão é criada uma vez ([threads] threads intra-op, uma inter-op,
 * otimização `ALL_OPT`) e reutilizada em todas as chamadas; [close] libera a
 * sessão e as opções.
 *
 * Execution providers, na ordem de preferência:
 * 1. **NNAPI** (NPU/GPU via Android Neural Networks API) — **desligado** por
 *    padrão ([ENABLE_NNAPI]): no AVD ele cai no driver `nnapi-reference`
 *    (CPU) e mediu 487,7 s para 60 s de áudio contra 68,0 s do CPU;
 * 2. **XNNPACK** (CPU otimizado) — **desligado** por padrão
 *    ([ENABLE_XNNPACK]): no AVD de 6 GB a sessão chega a ~4,8 GiB de RSS e o
 *    `lmkd` mata o processo;
 * 3. **CPU** do ONNX Runtime — configuração padrão e melhor medida.
 *
 * As medições estão em `docs/apk-validation.md`. Se a criação com
 * aceleradores falhar, a sessão é recriada só com a CPU: o app nunca regride
 * para erro duro por causa de um EP. [provider] expõe a cadeia que a sessão
 * aceitou (ex.: `CPU`), para o diagnóstico e para a validação no emulador.
 *
 * Este caminho depende da biblioteca nativa do Android, por isso não tem teste
 * unitário de JVM: é exercitado no emulador (Tasks 9 e 16).
 */
class OnnxInfer(modelFile: File, override val threads: Int = DEFAULT_THREADS) : Infer {

    init {
        require(threads >= 1) { "threads deve ser >= 1" }
        require(modelFile.isFile) { "modelo ausente: $modelFile" }
    }

    private val environment: OrtEnvironment = OrtEnvironment.getEnvironment()

    private val options: OrtSession.SessionOptions
    private val session: OrtSession

    /** Cadeia de EPs aceita pela sessão, na ordem configurada. */
    override val provider: String

    init {
        val loaded = try {
            open(modelFile, threads, accelerate = true)
        } catch (error: Throwable) {
            // VirtualMachineError não é recuperável: não tenta de novo.
            if (error is VirtualMachineError) throw error
            open(modelFile, threads, accelerate = false)
        }
        session = loaded.session
        options = loaded.options
        provider = loaded.provider
    }

    private class Opened(
        val session: OrtSession,
        val options: OrtSession.SessionOptions,
        val provider: String,
    )

    /**
     * Abre a sessão com as opções pedidas. Com [accelerate], tenta NNAPI e
     * XNNPACK antes do CPU; sem, fica só no CPU do ONNX Runtime.
     */
    private fun open(modelFile: File, threads: Int, accelerate: Boolean): Opened {
        val opts = OrtSession.SessionOptions().apply {
            setIntraOpNumThreads(threads)
            setInterOpNumThreads(1)
            setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT)
            setExecutionMode(OrtSession.SessionOptions.ExecutionMode.SEQUENTIAL)
            setMemoryPatternOptimization(true)
            setCPUArenaAllocator(true)
        }
        var created: OrtSession? = null
        try {
            val eps = mutableListOf<String>()
            if (accelerate) {
                // Medições no AVD (docs/apk-validation.md): NNAPI cai no driver
                // `nnapi-reference` e é 7,4x mais lento; XNNPACK estoura a
                // memória de 6 GB. Ambos ficam desligados por padrão.
                if (ENABLE_NNAPI && tryAdd { opts.addNnapi() }) eps += NNAPI_EP
                if (ENABLE_XNNPACK && tryAdd { opts.addXnnpack(xnnpackOptions(threads)) }) {
                    eps += XNNPACK_EP
                }
            }
            created = environment.createSession(modelFile.absolutePath, opts)
            eps += CPU_EP
            return Opened(created, opts, eps.joinToString(","))
        } catch (error: Throwable) {
            created?.close()
            opts.close()
            throw error
        }
    }

    /** Registra um EP opcional; falha isolada não impede o resto. */
    private fun tryAdd(add: () -> Unit): Boolean = try {
        add()
        true
    } catch (_: Exception) {
        false
    }

    private fun xnnpackOptions(threads: Int): Map<String, String> = mapOf(
        "intra_op_num_threads" to threads.toString(),
        // Evita a contenção entre o pool do ORT e o pool interno do XNNPACK.
        "allow_spinning" to "0",
    )

    private var closed = false

    /**
     * Recebe a mistura planar (`L` e depois `R`, `2 * N` amostras) e devolve
     * seis arrays planares (`L` e depois `R`) na ordem do modelo.
     */
    override fun infer(mixPlanar: FloatArray): Array<FloatArray> {
        check(!closed) { "OnnxInfer já fechado" }
        require(mixPlanar.size == 2 * SeparatorMath.SEGMENT) {
            "mistura com ${mixPlanar.size} amostras; esperado ${2 * SeparatorMath.SEGMENT}"
        }

        val shape = longArrayOf(1, 2, SeparatorMath.SEGMENT.toLong())
        val input = OnnxTensor.createTensor(environment, FloatBuffer.wrap(mixPlanar), shape)
        try {
            session.run(mapOf(INPUT_NAME to input)).use { result ->
                val value = result.get(OUTPUT_NAME).orElseThrow {
                    IllegalStateException("saída '$OUTPUT_NAME' ausente no modelo")
                }
                val tensor = value as? OnnxTensor
                    ?: throw IllegalStateException("saída '$OUTPUT_NAME' não é um tensor")
                val buffer = tensor.floatBuffer
                val expected = SeparatorCore.STEM_COUNT * 2 * SeparatorMath.SEGMENT
                require(buffer.capacity() == expected) {
                    "saída com ${buffer.capacity()} amostras; esperado $expected"
                }
                buffer.rewind()
                val stems = Array(SeparatorCore.STEM_COUNT) {
                    FloatArray(2 * SeparatorMath.SEGMENT)
                }
                for (stem in stems.indices) {
                    buffer.get(stems[stem], 0, SeparatorMath.SEGMENT)
                    buffer.get(stems[stem], SeparatorMath.SEGMENT, SeparatorMath.SEGMENT)
                }
                return stems
            }
        } finally {
            input.close()
        }
    }

    override fun close() {
        if (closed) return
        closed = true
        session.close()
        options.close()
    }

    companion object {
        /** Teto de threads: 8+ núcleos incluem little cores que só atrasam. */
        const val MAX_THREADS = 6

        /** Threads intra-op usadas por padrão (o serviço pode sobrescrever). */
        val DEFAULT_THREADS: Int
            get() = Runtime.getRuntime().availableProcessors().coerceIn(1, MAX_THREADS)

        private const val NNAPI_EP = "NNAPI"
        private const val XNNPACK_EP = "XNNPACK"
        private const val CPU_EP = "CPU"

        /**
         * Prefere NNAPI antes do XNNPACK. `false` até existir medição em
         * aparelho com acelerador real (no AVD o driver de referência só atrasa).
         */
        const val ENABLE_NNAPI = false

        /**
         * Tenta XNNPACK no CPU. `false` por padrão: no AVD de 6 GB a sessão
         * incha até o `lmkd` matar o processo (ver `docs/apk-validation.md`).
         */
        const val ENABLE_XNNPACK = false

        private const val INPUT_NAME = "mix"
        private const val OUTPUT_NAME = "stems"
    }
}
