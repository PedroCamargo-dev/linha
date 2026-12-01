package app.linha.mobile

import android.content.Context
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.Closeable
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.OutputStream
import java.io.RandomAccessFile
import java.util.concurrent.CancellationException
import kotlin.math.min
import org.json.JSONArray
import org.json.JSONObject

/** Resultado de uma separação: os seis WAVs, o tempo, as threads e os EPs. */
data class SeparateResult(
    val stems: List<File>,
    val elapsedSec: Double,
    val threads: Int,
    val provider: String,
)

/**
 * Pipeline completo da separação, do áudio importado aos seis WAVs.
 *
 * 1. `decode`: [AudioDecoder] grava PCM16 intercalado em `tmp/source.pcm`;
 * 2. normalização: em **um** passo de streaming, o PCM vira estéreo a 44,1 kHz
 *    em `tmp/source-44k.pcm` (mono duplica, >2 canais ficam com os dois
 *    primeiros, 44,1 kHz não reamostra). Fonte já estéreo a 44,1 kHz é
 *    reaproveitada, sem cópia;
 * 3. `model`: [OnnxInfer] abre a sessão ONNX com [threads] threads;
 * 4. `separate`: [SeparatorCore] lê a mistura por bloco e emite as stems;
 * 5. `write`: cada bloco é gravado no [WavWriter] do stem e acumulado no
 *    [PeaksAccumulator] (bucket de 100 ms); no fim o `peaks.json` é escrito.
 *
 * Em qualquer falha ou cancelamento os WAVs parciais, o `peaks.json` e os PCMs
 * temporários são apagados. [inferFactory] é dono do [Infer] devolvido, mas o
 * ciclo de vida é fechado aqui.
 *
 * [context] só é usado pelo decoder padrão; os testes passam `null` e um
 * decoder falso.
 */
class SeparationEngine(
    context: Context?,
    private val sessionDir: File,
    private val modelFile: File,
    private val threads: Int = OnnxInfer.DEFAULT_THREADS,
    private val onProgress: (stage: String, chunk: Int, chunks: Int) -> Unit = { _, _, _ -> },
    private val isCancelled: () -> Boolean = { false },
    private val decoder: (File, File) -> DecodedAudio = { source, out ->
        AudioDecoder.decodeToPcm16(
            checkNotNull(context) { "decoder padrão exige um Context" },
            source,
            out,
        )
    },
    private val inferFactory: (File, Int) -> Infer = ::OnnxInfer,
) {

    private val tmpDir = File(sessionDir, TMP_DIR)
    private val stemsDir = File(sessionDir, STEMS_DIR)
    private val peaksFile = File(sessionDir, PEAKS_FILE)
    private val sourcePcm = File(tmpDir, SOURCE_PCM)
    private val resampledPcm = File(tmpDir, SOURCE_44K_PCM)

    /**
     * Executa o pipeline e devolve os seis WAVs. Lança [CancellationException]
     * quando [isCancelled] pede para parar (depois de limpar os parciais) e
     * propaga qualquer outra falha, também após limpar.
     */
    fun run(): SeparateResult {
        val started = System.nanoTime()
        val source = findSource()
            ?: throw IllegalStateException("Áudio de origem ausente na sessão")
        tmpDir.mkdirs()
        stemsDir.mkdirs()

        var infer: Infer? = null
        var reader: PcmMixReader? = null
        val writers = LinkedHashMap<Int, WavWriter>()
        val peaks = Array(SeparatorCore.STEM_COUNT) { PeaksAccumulator(PEAKS_BUCKET_FRAMES) }
        var usedThreads = threads
        var usedProvider = "CPU"
        var completed = false

        try {
            checkCancelled()
            progress(STAGE_DECODE, 0, 0)
            val decoded = decoder(source, sourcePcm)
            checkCancelled()
            progress(STAGE_DECODE, 1, 1)

            val mixFile = prepareMix(decoded)
            val totalFrames = (mixFile.length() / (2L * SeparatorCore.CHANNELS)).toInt()

            progress(STAGE_MODEL, 0, 0)
            val created = inferFactory(modelFile, threads)
            infer = created
            usedThreads = created.threads.takeIf { it > 0 } ?: threads
            usedProvider = created.provider
            progress(STAGE_MODEL, 1, 1)

            val mixReader = PcmMixReader(mixFile, totalFrames)
            reader = mixReader
            val core = SeparatorCore(totalFrames, created, mixReader)

            for (stem in STEM_NAMES.indices) {
                writers[stem] = WavWriter(File(stemsDir, "${STEM_NAMES[stem]}.wav"))
            }

            progress(STAGE_SEPARATE, 0, core.chunkCount)
            core.run(
                onOutput = { stem, _, samples, count ->
                    writers.getValue(stem).write(samples, count * SeparatorCore.CHANNELS)
                    peaks[stem].add(samples, count)
                },
                onChunk = { chunk, chunks -> progress(STAGE_SEPARATE, chunk + 1, chunks) },
                isCancelled = isCancelled,
            )

            progress(STAGE_WRITE, 0, 0)
            for (writer in writers.values) writer.close()
            writers.clear()
            writePeaks(peaks)
            progress(STAGE_WRITE, 1, 1)
            completed = true
        } finally {
            for (writer in writers.values) {
                try {
                    writer.close()
                } catch (_: Exception) {
                    // fecha o resto; a limpeza abaixo apaga o parcial
                }
            }
            writers.clear()
            reader?.let {
                try {
                    it.close()
                } catch (_: Exception) {
                    // leitura é best-effort no encerramento
                }
            }
            infer?.let {
                try {
                    it.close()
                } catch (_: Exception) {
                    // liberar a sessão ONNX é best-effort
                }
            }
            if (!completed) deletePartials()
            sourcePcm.delete()
            resampledPcm.delete()
            tmpDir.delete() // só apaga se estiver vazia
        }

        val stems = STEM_NAMES.map { File(stemsDir, "$it.wav") }
        val elapsedSec = (System.nanoTime() - started) / 1_000_000_000.0
        return SeparateResult(stems, elapsedSec, usedThreads, usedProvider)
    }

    /** Áudio importado da sessão (`source.<ext>`, nunca um `.part`). */
    private fun findSource(): File? = sessionDir.listFiles()
        ?.filter { it.isFile && it.name.startsWith("source.") && !it.name.endsWith(".part") }
        ?.minByOrNull { it.name }

    /**
     * Normaliza o PCM decodificado para estéreo 44,1 kHz em um passo de
     * streaming. Devolve o arquivo a usar como mistura (a fonte, quando já
     * está no formato, ou `tmp/source-44k.pcm`).
     */
    private fun prepareMix(decoded: DecodedAudio): File {
        val alreadyNative =
            decoded.sampleRate == SeparatorMath.SAMPLE_RATE &&
                decoded.channels == SeparatorCore.CHANNELS
        if (alreadyNative) return sourcePcm

        val resampler = if (decoded.sampleRate == SeparatorMath.SAMPLE_RATE) {
            null
        } else {
            StreamingResampler(
                fromRate = decoded.sampleRate,
                toRate = SeparatorMath.SAMPLE_RATE,
                channels = SeparatorCore.CHANNELS,
            )
        }

        val input = ShortArray(INPUT_FRAMES * decoded.channels)
        val stereo = ShortArray(INPUT_FRAMES * SeparatorCore.CHANNELS)
        Pcm16Reader(sourcePcm).use { reader ->
            BufferedOutputStream(FileOutputStream(resampledPcm), IO_BUFFER_BYTES).use { sink ->
                while (true) {
                    checkCancelled()
                    val samples = reader.read(input)
                    if (samples <= 0) break
                    val frames = samples / decoded.channels
                    if (frames == 0) continue

                    toStereo(input, decoded.channels, frames, stereo)
                    if (resampler == null) {
                        writeSamples(sink, stereo, frames * SeparatorCore.CHANNELS)
                        continue
                    }

                    val capacity = frames * SeparatorMath.SAMPLE_RATE / decoded.sampleRate + 64
                    val output = ShortArray(capacity * SeparatorCore.CHANNELS)
                    writeSamples(sink, output, resampler.process(stereo, frames * 2, output))
                    while (resampler.pendingFrames > 0) {
                        val pending = ShortArray(resampler.pendingFrames * SeparatorCore.CHANNELS)
                        val written = resampler.drain(pending)
                        if (written == 0) break
                        writeSamples(sink, pending, written)
                    }
                }

                if (resampler != null) {
                    val tail = ShortArray(TAIL_FRAMES * SeparatorCore.CHANNELS)
                    while (true) {
                        checkCancelled()
                        val written = resampler.flush(tail)
                        if (written == 0) break
                        writeSamples(sink, tail, written)
                    }
                }
            }
        }
        return resampledPcm
    }

    /** Converte [frames] frames intercalados de [channels] canais em estéreo intercalado. */
    private fun toStereo(input: ShortArray, channels: Int, frames: Int, out: ShortArray) {
        when (channels) {
            1 -> for (frame in 0 until frames) {
                val sample = input[frame]
                out[frame * 2] = sample
                out[frame * 2 + 1] = sample
            }

            2 -> System.arraycopy(input, 0, out, 0, frames * 2)

            else -> for (frame in 0 until frames) {
                out[frame * 2] = input[frame * channels]
                out[frame * 2 + 1] = input[frame * channels + 1]
            }
        }
    }

    /** Grava [samples] amostras intercaladas (bytes little-endian) no [sink]. */
    private fun writeSamples(sink: OutputStream, samples: ShortArray, count: Int) {
        if (count <= 0) return
        if (encodeBuffer.size < count * 2) encodeBuffer = ByteArray(count * 2)
        val bytes = encodeBuffer
        for (i in 0 until count) {
            val value = samples[i].toInt()
            bytes[i * 2] = (value and 0xFF).toByte()
            bytes[i * 2 + 1] = ((value shr 8) and 0xFF).toByte()
        }
        sink.write(bytes, 0, count * 2)
    }

    /** `peaks.json`: `{stem: [[min, max], ...]}` com um bucket de 100 ms. */
    private fun writePeaks(peaks: Array<PeaksAccumulator>) {
        val root = JSONObject()
        for (stem in STEM_NAMES.indices) {
            val buckets = JSONArray()
            for (peak in peaks[stem].peaks()) {
                buckets.put(JSONArray().put(peak[0].toDouble()).put(peak[1].toDouble()))
            }
            root.put(STEM_NAMES[stem], buckets)
        }
        peaksFile.writeText(root.toString(), Charsets.UTF_8)
    }

    /** Apaga WAVs parciais e `peaks.json` de uma execução que não completou. */
    private fun deletePartials() {
        for (name in STEM_NAMES) File(stemsDir, "$name.wav").delete()
        peaksFile.delete()
    }

    private fun progress(stage: String, chunk: Int, chunks: Int) =
        onProgress(stage, chunk, chunks)

    private fun checkCancelled() {
        if (isCancelled()) throw CancellationException("separação cancelada")
    }

    /** Buffer de conversão para PCM16; cresce até o maior bloco. */
    private var encodeBuffer = ByteArray(64 * 1024)

    /**
     * Leitor sequencial de PCM16 little-endian em blocos, com carry de byte
     * entre leituras (um `read` pode cortar um sample no meio).
     */
    private class Pcm16Reader(file: File) : Closeable {
        private val input = BufferedInputStream(FileInputStream(file), IO_BUFFER_BYTES)
        private val buffer = ByteArray(IO_BUFFER_BYTES)
        private var position = 0
        private var length = 0
        private var carry = -1

        /** Lê até `into.size` amostras; 0 no fim do arquivo. */
        fun read(into: ShortArray): Int {
            var count = 0
            while (count < into.size) {
                if (position >= length) {
                    length = input.read(buffer)
                    position = 0
                    if (length <= 0) break
                }
                if (carry >= 0) {
                    // Fecha o sample cujo byte baixo ficou na leitura anterior.
                    into[count] = ((carry and 0xFF) or (buffer[position].toInt() shl 8)).toShort()
                    count++
                    position++
                    carry = -1
                    continue
                }
                val available = (length - position) / 2
                if (available == 0) {
                    carry = buffer[position].toInt() and 0xFF
                    position = length
                    continue
                }
                val take = min(available, into.size - count)
                for (i in 0 until take) {
                    val base = position + i * 2
                    into[count + i] = (
                        (buffer[base].toInt() and 0xFF) or
                            (buffer[base + 1].toInt() shl 8)
                        ).toShort()
                }
                position += take * 2
                count += take
            }
            return count
        }

        override fun close() = input.close()
    }

    /**
     * Mistura estéreo PCM16 lida por frame absoluto, direto do disco.
     *
     * O núcleo pede blocos que se sobrepõem (stride < segmento), então cada
     * leitura faz `seek` no frame pedido — a memória fica constante. Depois de
     * `totalFrames` (ou no fim real do arquivo) os canais são completados com
     * zero, como o contrato de `MixReader` exige.
     */
    private class PcmMixReader(
        private val file: File,
        private val totalFrames: Int,
    ) : MixReader, Closeable {

        private val access = RandomAccessFile(file, "r")
        private var bytes = ByteArray(0)

        override fun read(startFrame: Int, outL: FloatArray, outR: FloatArray, count: Int) {
            var frames = 0
            if (startFrame in 0 until totalFrames) {
                val available = min(count, totalFrames - startFrame)
                if (available > 0) {
                    val needed = available * 4
                    if (bytes.size < needed) bytes = ByteArray(needed)
                    access.seek(startFrame.toLong() * 4L)
                    var read = 0
                    while (read < needed) {
                        val got = access.read(bytes, read, needed - read)
                        if (got < 0) break
                        read += got
                    }
                    frames = read / 4
                    for (frame in 0 until frames) {
                        val base = frame * 4
                        outL[frame] = Pcm.shortToFloat(shortAt(base))
                        outR[frame] = Pcm.shortToFloat(shortAt(base + 2))
                    }
                }
            }
            for (frame in frames until count) {
                outL[frame] = 0f
                outR[frame] = 0f
            }
        }

        private fun shortAt(offset: Int): Short = (
            (bytes[offset].toInt() and 0xFF) or
                (bytes[offset + 1].toInt() shl 8)
            ).toShort()

        override fun close() = access.close()
    }

    companion object {
        /** Stems na ordem do modelo (`stems` `(1, 6, 2, N)`). */
        val STEM_NAMES = listOf("drums", "bass", "other", "vocals", "guitar", "piano")

        /** Subpasta de temporários da sessão. */
        const val TMP_DIR = "tmp"

        /** Subpasta dos WAVs finais. */
        const val STEMS_DIR = "stems"

        /** Nome do JSON de formas de onda. */
        const val PEAKS_FILE = "peaks.json"

        /** PCM16 decodificado, antes da normalização. */
        const val SOURCE_PCM = "source.pcm"

        /** PCM16 estéreo a 44,1 kHz. */
        const val SOURCE_44K_PCM = "source-44k.pcm"

        /** Padding de silêncio na cauda do reamostrador. */
        private const val TAIL_FRAMES = 8_192

        /** Frames lidos por bloco na normalização. */
        private const val INPUT_FRAMES = 8_192

        /** Buffer de I/O (64 KiB), como no decoder. */
        private const val IO_BUFFER_BYTES = 64 * 1024

        /** Bucket das formas de onda: 100 ms a 44,1 kHz. */
        const val PEAKS_BUCKET_FRAMES = PeaksAccumulator.DEFAULT_BUCKET_FRAMES

        const val STAGE_DECODE = "decode"
        const val STAGE_MODEL = "model"
        const val STAGE_SEPARATE = "separate"
        const val STAGE_WRITE = "write"
    }
}
