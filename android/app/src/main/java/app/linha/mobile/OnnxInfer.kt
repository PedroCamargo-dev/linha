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
 * Este caminho depende da biblioteca nativa do Android, por isso não tem teste
 * unitário de JVM: é exercitado no emulador (Tasks 9 e 16).
 */
class OnnxInfer(modelFile: File, threads: Int = DEFAULT_THREADS) : Infer {

    init {
        require(threads >= 1) { "threads deve ser >= 1" }
        require(modelFile.isFile) { "modelo ausente: $modelFile" }
    }

    private val environment: OrtEnvironment = OrtEnvironment.getEnvironment()

    private val options: OrtSession.SessionOptions = OrtSession.SessionOptions().apply {
        setIntraOpNumThreads(threads)
        setInterOpNumThreads(1)
        setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT)
    }

    private val session: OrtSession = try {
        environment.createSession(modelFile.absolutePath, options)
    } catch (error: Throwable) {
        // Não deixa as opções nativas vazarem quando a sessão não abre.
        options.close()
        throw error
    }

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
        /** Threads intra-op usadas por padrão (o serviço pode sobrescrever). */
        const val DEFAULT_THREADS = 4

        private const val INPUT_NAME = "mix"
        private const val OUTPUT_NAME = "stems"
    }
}
