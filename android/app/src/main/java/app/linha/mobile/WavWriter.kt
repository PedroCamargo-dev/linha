package app.linha.mobile

import java.io.BufferedOutputStream
import java.io.Closeable
import java.io.File
import java.io.FileOutputStream
import java.io.RandomAccessFile

/**
 * Gravador WAV PCM16 intercalado, em streaming.
 *
 * O header canônico de 44 bytes é escrito na abertura com tamanhos zerados e
 * corrigido no [close] via [RandomAccessFile]: os tamanhos do `RIFF` e do
 * `data` só são conhecidos depois da última amostra. O áudio nunca é
 * acumulado em memória — cada [write] converte e grava na hora.
 */
class WavWriter(
    private val file: File,
    private val sampleRate: Int = SeparatorMath.SAMPLE_RATE,
    private val channels: Int = 2,
) : Closeable {

    init {
        require(sampleRate > 0) { "sampleRate deve ser positivo" }
        require(channels > 0) { "channels deve ser positivo" }
    }

    private val out = BufferedOutputStream(FileOutputStream(file), BUFFER_BYTES)

    /** Buffer de conversão reutilizado entre [write]s. */
    private var scratch = ByteArray(64 * 1024)

    /** Bytes de áudio já gravados (sem o header). */
    private var dataBytes = 0L

    private var closed = false

    init {
        out.write(placeholderHeader())
        // Deixa o placeholder visível no arquivo enquanto a gravação corre.
        out.flush()
    }

    /** Grava todas as amostras intercaladas de [interleaved]. */
    fun write(interleaved: FloatArray) = write(interleaved, interleaved.size)

    /**
     * Grava as primeiras [count] amostras intercaladas de [interleaved].
     *
     * Frames incompletos no fim (quando [count] não é múltiplo de `channels`)
     * são ignorados, para nunca gravar um frame parcial.
     */
    @Synchronized
    fun write(interleaved: FloatArray, count: Int) {
        check(!closed) { "WavWriter já fechado" }
        require(count >= 0 && count <= interleaved.size) { "count fora do buffer" }

        val samples = count - count % channels
        if (samples == 0) return

        val needed = samples * 2
        if (scratch.size < needed) scratch = ByteArray(needed)
        val buffer = scratch
        for (i in 0 until samples) {
            val value = Pcm.floatToShort(interleaved[i]).toInt()
            buffer[i * 2] = (value and 0xFF).toByte()
            buffer[i * 2 + 1] = ((value shr 8) and 0xFF).toByte()
        }
        out.write(buffer, 0, needed)
        dataBytes += needed
    }

    /** Fecha o fluxo e corrige os tamanhos do header. Idempotente. */
    @Synchronized
    override fun close() {
        if (closed) return
        check(dataBytes + 36 <= 0xFFFF_FFFFL) { "áudio grande demais para um WAV de 32 bits" }
        closed = true
        out.flush()
        out.close()

        RandomAccessFile(file, "rw").use { access ->
            access.seek(OFFSET_RIFF_SIZE)
            writeIntLE(access, 36 + dataBytes)
            access.seek(OFFSET_DATA_SIZE)
            writeIntLE(access, dataBytes)
        }
    }

    /** Header de 44 bytes com tamanhos zerados (corrigidos no [close]). */
    private fun placeholderHeader(): ByteArray {
        val header = ByteArray(HEADER_BYTES)
        putAscii(header, 0, "RIFF")
        putIntLE(header, 4, 0)
        putAscii(header, 8, "WAVE")
        putAscii(header, 12, "fmt ")
        putIntLE(header, 16, 16)
        putShortLE(header, 20, 1) // PCM
        putShortLE(header, 22, channels)
        putIntLE(header, 24, sampleRate.toLong())
        putIntLE(header, 28, sampleRate.toLong() * channels * 2)
        putShortLE(header, 32, channels * 2)
        putShortLE(header, 34, 16)
        putAscii(header, 36, "data")
        putIntLE(header, 40, 0)
        return header
    }

    companion object {
        /** Tamanho do header canônico PCM16. */
        const val HEADER_BYTES = 44

        private const val OFFSET_RIFF_SIZE = 4L
        private const val OFFSET_DATA_SIZE = 40L
        private const val BUFFER_BYTES = 64 * 1024

        internal fun putAscii(target: ByteArray, offset: Int, text: String) {
            for (i in text.indices) target[offset + i] = text[i].code.toByte()
        }

        internal fun putShortLE(target: ByteArray, offset: Int, value: Int) {
            target[offset] = (value and 0xFF).toByte()
            target[offset + 1] = ((value shr 8) and 0xFF).toByte()
        }

        internal fun putIntLE(target: ByteArray, offset: Int, value: Long) {
            target[offset] = (value and 0xFF).toByte()
            target[offset + 1] = ((value shr 8) and 0xFF).toByte()
            target[offset + 2] = ((value shr 16) and 0xFF).toByte()
            target[offset + 3] = ((value shr 24) and 0xFF).toByte()
        }

        internal fun readUnsignedShortLE(source: ByteArray, offset: Int): Int =
            (source[offset].toInt() and 0xFF) or ((source[offset + 1].toInt() and 0xFF) shl 8)

        internal fun readUnsignedIntLE(source: ByteArray, offset: Int): Long =
            (source[offset].toInt() and 0xFF).toLong() or
                ((source[offset + 1].toInt() and 0xFF).toLong() shl 8) or
                ((source[offset + 2].toInt() and 0xFF).toLong() shl 16) or
                ((source[offset + 3].toInt() and 0xFF).toLong() shl 24)

        private fun writeIntLE(access: RandomAccessFile, value: Long) {
            access.write((value and 0xFF).toInt())
            access.write((value shr 8 and 0xFF).toInt())
            access.write((value shr 16 and 0xFF).toInt())
            access.write((value shr 24 and 0xFF).toInt())
        }
    }
}
