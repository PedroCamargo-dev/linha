package app.linha.mobile

import java.io.Closeable
import java.io.File
import java.io.RandomAccessFile
import kotlin.math.min

/**
 * Leitor de WAV PCM16 em streaming.
 *
 * Percorre os chunks (`fmt `, `data`) em vez de assumir o layout de 44 bytes,
 * de modo que arquivos gerados com chunks extras continuam legíveis. A leitura
 * começa no primeiro `data` e devolve as amostras intercaladas de 16 bits, sem
 * carregar o arquivo inteiro na memória.
 */
class WavReader(private val file: File) : Closeable {

    /** Taxa de amostragem declarada no `fmt `. */
    val sampleRate: Int

    /** Canais declarados no `fmt `. */
    val channels: Int

    /** Frames de áudio no chunk `data`. */
    val frames: Int

    private val dataStart: Long
    private val dataBytes: Long
    private val input: RandomAccessFile

    private var scratch = ByteArray(0)
    private var positionBytes = 0L
    private var closed = false

    init {
        val access = RandomAccessFile(file, "r")
        try {
            val riff = ByteArray(12)
            access.readFully(riff)
            require(ascii(riff, 0, 4) == "RIFF" && ascii(riff, 8, 4) == "WAVE") {
                "não é um arquivo WAV"
            }

            var audioFormat = 0
            var parsedChannels = 0
            var parsedRate = 0
            var bitsPerSample = 0
            var parsedDataStart = 0L
            var parsedDataBytes = 0L
            var foundData = false

            while (!foundData) {
                val header = ByteArray(8)
                if (access.read(header) < 8) throw IllegalArgumentException("WAV sem chunk data")

                val id = ascii(header, 0, 4)
                val size = WavWriter.readUnsignedIntLE(header, 4)
                when (id) {
                    "fmt " -> {
                        require(size >= 16) { "chunk fmt curto demais" }
                        val fmt = ByteArray(16)
                        access.readFully(fmt)
                        audioFormat = WavWriter.readUnsignedShortLE(fmt, 0)
                        parsedChannels = WavWriter.readUnsignedShortLE(fmt, 2)
                        parsedRate = WavWriter.readUnsignedIntLE(fmt, 4).toInt()
                        bitsPerSample = WavWriter.readUnsignedShortLE(fmt, 14)
                        skip(access, size - 16)
                    }

                    "data" -> {
                        parsedDataStart = access.filePointer
                        parsedDataBytes = size
                        foundData = true
                    }

                    else -> skip(access, size)
                }
            }

            require(audioFormat == 1) { "WAV não é PCM (formato $audioFormat)" }
            require(parsedChannels > 0) { "WAV sem canais" }
            require(parsedRate > 0) { "WAV sem taxa de amostragem" }
            require(bitsPerSample == 16) { "WAV com $bitsPerSample bits por amostra" }

            channels = parsedChannels
            sampleRate = parsedRate
            frames = (parsedDataBytes / (channels * 2)).toInt()
            dataStart = parsedDataStart
            dataBytes = parsedDataBytes
            input = access
            access.seek(dataStart)
        } catch (error: Throwable) {
            access.close()
            throw error
        }
    }

    /**
     * Lê até `out.size` amostras intercaladas. Devolve a quantidade escrita e
     * 0 no fim do arquivo.
     */
    @Synchronized
    fun read(out: ShortArray): Int {
        check(!closed) { "WavReader já fechado" }
        if (out.isEmpty()) return 0

        val remaining = (dataBytes - positionBytes) / 2
        if (remaining <= 0) return 0
        val samples = min(out.size.toLong(), remaining).toInt()
        val needed = samples * 2
        if (scratch.size < needed) scratch = ByteArray(needed)

        var read = 0
        while (read < needed) {
            val count = input.read(scratch, read, needed - read)
            if (count < 0) break
            read += count
        }
        val got = read / 2
        for (i in 0 until got) {
            out[i] = WavWriter.readUnsignedShortLE(scratch, i * 2).toShort()
        }
        positionBytes += got * 2L
        return got
    }

    @Synchronized
    override fun close() {
        if (closed) return
        closed = true
        input.close()
    }

    /** Chunks são alinhados em 2 bytes; pula o padding quando o tamanho é ímpar. */
    private fun skip(access: RandomAccessFile, size: Long) {
        if (size <= 0) return
        access.seek(access.filePointer + size + (size and 1L))
    }

    private fun ascii(source: ByteArray, offset: Int, length: Int): String {
        val chars = CharArray(length)
        for (i in 0 until length) chars[i] = (source[offset + i].toInt() and 0xFF).toChar()
        return String(chars)
    }
}
