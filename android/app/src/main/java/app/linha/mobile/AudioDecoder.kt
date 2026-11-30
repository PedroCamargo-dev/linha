package app.linha.mobile

import android.content.Context
import android.media.AudioFormat
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import java.io.BufferedOutputStream
import java.io.Closeable
import java.io.File
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** Resultado de uma decodificação: o PCM16 intercalado está em `out`. */
data class DecodedAudio(
    val sampleRate: Int,
    val channels: Int,
    val frames: Long,
    val durationSec: Double,
)

/** O arquivo não pôde ser decodificado (mensagem própria para a UI). */
class AudioDecodeException(message: String, cause: Throwable? = null) : IOException(message, cause)

/**
 * Decodifica um arquivo importado (Task 6) para PCM16 intercalado em disco.
 *
 * Duas rotas:
 * - `audio/raw` (WAV): as amostras saem direto do [MediaExtractor]; 8, 16, 24
 *   e 32 bits inteiros e float são convertidos para 16 bits.
 * - qualquer outro codec (MP3, M4A/AAC, FLAC, OGG): [MediaCodec] recebe o
 *   formato da faixa, é alimentado pelo extractor e o PCM de saída é copiado
 *   em blocos; taxa e canais vêm do formato de saída do codec.
 *
 * A decodificação é incremental (buffers fixos), então nenhum áudio inteiro é
 * carregado na memória.
 */
object AudioDecoder {

    /** MIME das faixas PCM cruas (WAV). */
    private const val MIME_RAW = "audio/raw"

    /** Tamanho dos blocos de escrita (64 KiB). */
    private const val WRITE_BUFFER_BYTES = 64 * 1024

    /** Espera máxima por um buffer do codec. */
    private const val CODEC_TIMEOUT_US = 10_000L

    /** Limite de segurança para uma decodificação travada (2 minutos). */
    private const val DECODE_DEADLINE_MS = 120_000L

    /**
     * Decodifica [source] para PCM16 intercalado em [out].
     *
     * Em qualquer falha o arquivo parcial de [out] é apagado e uma
     * [AudioDecodeException] é lançada. [context] faz parte do contrato da
     * camada (o extractor trabalha por caminho de arquivo).
     */
    fun decodeToPcm16(
        @Suppress("UNUSED_PARAMETER") context: Context,
        source: File,
        out: File,
    ): DecodedAudio {
        if (!source.isFile) throw AudioDecodeException("Arquivo de áudio não encontrado.")

        val extractor = MediaExtractor()
        val sink = PcmSink(out)
        try {
            extractor.setDataSource(source.absolutePath)

            val trackIndex = findAudioTrack(extractor)
            if (trackIndex < 0) throw AudioDecodeException("O arquivo não tem faixa de áudio.")
            extractor.selectTrack(trackIndex)

            val format = extractor.getTrackFormat(trackIndex)
            val mime = format.optString(MediaFormat.KEY_MIME)
                ?: throw AudioDecodeException("Faixa de áudio sem formato reconhecido.")

            val (sampleRate, channels) =
                if (mime == MIME_RAW) {
                    decodeRaw(extractor, format, sink)
                } else {
                    decodeWithCodec(extractor, format, mime, sink)
                }

            sink.flush()
            val frames = sink.bytes / (2L * channels)
            return DecodedAudio(
                sampleRate = sampleRate,
                channels = channels,
                frames = frames,
                durationSec = frames.toDouble() / sampleRate,
            )
        } catch (e: Exception) {
            try {
                sink.close()
            } catch (_: Exception) {
                // fecha best-effort antes de apagar o parcial
            }
            out.delete()
            if (e is AudioDecodeException) throw e
            throw AudioDecodeException(
                "Falha ao decodificar o áudio: ${e.message ?: "erro desconhecido"}",
                e,
            )
        } finally {
            try {
                sink.close()
            } catch (_: Exception) {
                // close é idempotente; ignora erro no fechamento
            }
            try {
                extractor.release()
            } catch (_: Exception) {
                // release é best-effort
            }
        }
    }

    /** Índice da primeira faixa cujo MIME começa com `audio/`; -1 se não houver. */
    private fun findAudioTrack(extractor: MediaExtractor): Int {
        for (index in 0 until extractor.trackCount) {
            val mime = extractor.getTrackFormat(index).optString(MediaFormat.KEY_MIME) ?: continue
            if (mime.startsWith("audio/")) return index
        }
        return -1
    }

    /**
     * Rota `audio/raw`: lê as amostras do extractor e grava PCM16.
     *
     * Devolve `(sampleRate, channels)` do formato da faixa.
     */
    private fun decodeRaw(
        extractor: MediaExtractor,
        format: MediaFormat,
        sink: PcmSink,
    ): Pair<Int, Int> {
        val sampleRate = format.optInt(MediaFormat.KEY_SAMPLE_RATE, 0)
        val channels = format.optInt(MediaFormat.KEY_CHANNEL_COUNT, 0)
        if (sampleRate <= 0 || channels <= 0) {
            throw AudioDecodeException("Faixa PCM sem taxa de amostragem ou canais.")
        }

        val encoding =
            if (format.containsKey(MediaFormat.KEY_PCM_ENCODING)) {
                format.getInteger(MediaFormat.KEY_PCM_ENCODING)
            } else {
                AudioFormat.ENCODING_PCM_16BIT
            }
        val bytesPerSample = when (encoding) {
            AudioFormat.ENCODING_PCM_8BIT -> 1
            AudioFormat.ENCODING_PCM_16BIT -> 2
            AudioFormat.ENCODING_PCM_24BIT_PACKED -> 3
            AudioFormat.ENCODING_PCM_32BIT -> 4
            AudioFormat.ENCODING_PCM_FLOAT -> 4
            else -> throw AudioDecodeException("Codificação PCM não suportada: $encoding.")
        }
        val frameBytes = bytesPerSample * channels

        var capacity = WRITE_BUFFER_BYTES
        val maxInput = format.optInt(MediaFormat.KEY_MAX_INPUT_SIZE, 0)
        if (maxInput > capacity) capacity = alignUp(maxInput, frameBytes)
        val input = ByteBuffer.allocateDirect(capacity).order(ByteOrder.LITTLE_ENDIAN)

        val chunkFrames = maxOf(1, WRITE_BUFFER_BYTES / (2 * frameBytes))
        val chunk = ByteArray(chunkFrames * 2)
        var chunkUsed = 0

        while (true) {
            input.clear()
            val size = extractor.readSampleData(input, 0)
            if (size < 0) break

            val frames = size / frameBytes
            if (frames > 0) {
                val samples = frames * channels
                input.limit(frames * frameBytes)
                for (sample in 0 until samples) {
                    val value = readSample(input, sample * bytesPerSample, encoding)
                    chunk[chunkUsed] = (value.toInt() and 0xFF).toByte()
                    chunk[chunkUsed + 1] = ((value.toInt() shr 8) and 0xFF).toByte()
                    chunkUsed += 2
                    if (chunkUsed == chunk.size) {
                        sink.write(chunk, 0, chunkUsed)
                        chunkUsed = 0
                    }
                }
            }
            extractor.advance()
        }

        if (chunkUsed > 0) sink.write(chunk, 0, chunkUsed)
        return sampleRate to channels
    }

    /** Converte uma amostra do buffer para PCM16 conforme a codificação. */
    private fun readSample(buffer: ByteBuffer, offset: Int, encoding: Int): Short =
        when (encoding) {
            AudioFormat.ENCODING_PCM_16BIT -> buffer.getShort(offset)
            AudioFormat.ENCODING_PCM_8BIT ->
                (((buffer.get(offset).toInt() and 0xFF) - 128) shl 8).toShort()
            AudioFormat.ENCODING_PCM_24BIT_PACKED ->
                // Os 16 bits mais significativos do inteiro de 24 bits (3 bytes LE).
                ((buffer.get(offset + 2).toInt() shl 8) or
                    (buffer.get(offset + 1).toInt() and 0xFF)).toShort()
            AudioFormat.ENCODING_PCM_32BIT ->
                ((buffer.get(offset + 3).toInt() shl 8) or
                    (buffer.get(offset + 2).toInt() and 0xFF)).toShort()
            AudioFormat.ENCODING_PCM_FLOAT -> Pcm.floatToShort(buffer.getFloat(offset))
            else -> 0
        }

    /**
     * Rota comprimida: [MediaCodec] decodifica e o PCM de saída é copiado.
     *
     * Taxa e canais são lidos do formato de saída (mais confiável que o formato
     * da faixa) e devolvidos junto com a contagem de bytes escritos.
     */
    private fun decodeWithCodec(
        extractor: MediaExtractor,
        format: MediaFormat,
        mime: String,
        sink: PcmSink,
    ): Pair<Int, Int> {
        var sampleRate = format.optInt(MediaFormat.KEY_SAMPLE_RATE, 0)
        var channels = format.optInt(MediaFormat.KEY_CHANNEL_COUNT, 0)

        val codec = try {
            MediaCodec.createDecoderByType(mime)
        } catch (e: Exception) {
            throw AudioDecodeException("Decodificador indisponível para $mime.", e)
        }

        try {
            codec.configure(format, null, null, 0)
            codec.start()

            val info = MediaCodec.BufferInfo()
            val deadline = System.nanoTime() + DECODE_DEADLINE_MS * 1_000_000L
            val chunk = ByteArray(WRITE_BUFFER_BYTES)
            var inputDone = false
            var outputDone = false

            while (!outputDone) {
                if (System.nanoTime() > deadline) {
                    throw AudioDecodeException("Tempo esgotado ao decodificar o áudio.")
                }

                if (!inputDone) {
                    val inputIndex = codec.dequeueInputBuffer(CODEC_TIMEOUT_US)
                    if (inputIndex >= 0) {
                        val buffer = codec.getInputBuffer(inputIndex)
                        if (buffer == null) {
                            codec.queueInputBuffer(
                                inputIndex,
                                0,
                                0,
                                0,
                                MediaCodec.BUFFER_FLAG_END_OF_STREAM,
                            )
                            inputDone = true
                        } else {
                            buffer.clear()
                            val size = extractor.readSampleData(buffer, 0)
                            if (size < 0) {
                                codec.queueInputBuffer(
                                    inputIndex,
                                    0,
                                    0,
                                    0,
                                    MediaCodec.BUFFER_FLAG_END_OF_STREAM,
                                )
                                inputDone = true
                            } else {
                                codec.queueInputBuffer(inputIndex, 0, size, extractor.sampleTime, 0)
                                extractor.advance()
                            }
                        }
                    }
                }

                when (val outputIndex = codec.dequeueOutputBuffer(info, CODEC_TIMEOUT_US)) {
                    MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                        val output = codec.outputFormat
                        sampleRate = output.optInt(MediaFormat.KEY_SAMPLE_RATE, sampleRate)
                        channels = output.optInt(MediaFormat.KEY_CHANNEL_COUNT, channels)
                    }

                    MediaCodec.INFO_TRY_AGAIN_LATER -> {
                        // Sem dados agora; o limite de tempo cobre o caso travado.
                    }

                    else -> if (outputIndex >= 0) {
                        val buffer = codec.getOutputBuffer(outputIndex)
                        if (buffer != null && info.size > 0) {
                            buffer.position(info.offset)
                            buffer.limit(info.offset + info.size)
                            var remaining = info.size
                            while (remaining > 0) {
                                val count = minOf(remaining, chunk.size)
                                buffer.get(chunk, 0, count)
                                sink.write(chunk, 0, count)
                                remaining -= count
                            }
                        }
                        codec.releaseOutputBuffer(outputIndex, false)
                        if ((info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                            outputDone = true
                        }
                    }
                }
            }
        } finally {
            try {
                codec.stop()
            } catch (_: Exception) {
                // stop após erro de decodificação é best-effort
            }
            try {
                codec.release()
            } catch (_: Exception) {
                // release é best-effort
            }
        }

        if (sampleRate <= 0 || channels <= 0) {
            throw AudioDecodeException("O decodificador não informou taxa de amostragem ou canais.")
        }
        return sampleRate to channels
    }

    /** Arredonda [value] para o próximo múltiplo de [alignment]. */
    private fun alignUp(value: Int, alignment: Int): Int =
        ((value + alignment - 1) / alignment) * alignment

    /** `MediaFormat.getString` sem lançar quando a chave falta. */
    private fun MediaFormat.optString(key: String): String? =
        if (containsKey(key)) getString(key) else null

    /** `MediaFormat.getInteger` com valor padrão quando a chave falta. */
    private fun MediaFormat.optInt(key: String, fallback: Int): Int =
        if (containsKey(key)) getInteger(key) else fallback

    /** Saída PCM16 com contagem de bytes escritos e fechamento idempotente. */
    private class PcmSink(file: File) : Closeable {
        private val stream = BufferedOutputStream(file.outputStream(), WRITE_BUFFER_BYTES)
        private var closed = false

        var bytes = 0L
            private set

        fun write(data: ByteArray, offset: Int, count: Int) {
            stream.write(data, offset, count)
            bytes += count
        }

        fun flush() = stream.flush()

        override fun close() {
            if (closed) return
            closed = true
            stream.close()
        }
    }
}
