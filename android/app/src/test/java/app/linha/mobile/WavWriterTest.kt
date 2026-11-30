package app.linha.mobile

import java.nio.charset.StandardCharsets
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/**
 * WAV PCM16 estéreo de 44,1 kHz: header canônico de 44 bytes, tamanhos
 * corrigidos no `close()` e leitura simétrica pelo [WavReader].
 */
class WavWriterTest {

    @get:Rule
    val folder = TemporaryFolder()

    /** Quatro frames: `[L,R]` alternando 0,5 / 0,25 e seus negativos. */
    private val frames = floatArrayOf(0.5f, -0.5f, 0.25f, -0.25f, 0.5f, -0.5f, 0.25f, -0.25f)

    private fun le16(bytes: ByteArray, offset: Int): Int =
        (bytes[offset].toInt() and 0xFF) or ((bytes[offset + 1].toInt() and 0xFF) shl 8)

    private fun le32(bytes: ByteArray, offset: Int): Long =
        (bytes[offset].toInt() and 0xFF).toLong() or
            ((bytes[offset + 1].toInt() and 0xFF).toLong() shl 8) or
            ((bytes[offset + 2].toInt() and 0xFF).toLong() shl 16) or
            ((bytes[offset + 3].toInt() and 0xFF).toLong() shl 24)

    private fun ascii(bytes: ByteArray, offset: Int, length: Int): String =
        String(bytes, offset, length, StandardCharsets.US_ASCII)

    private fun pcm16(bytes: ByteArray, offset: Int, samples: Int): ShortArray =
        ShortArray(samples) { i -> le16(bytes, offset + i * 2).toShort() }

    @Test
    fun writesCanonicalPcm16StereoHeader() {
        val file = folder.newFile("drums.wav")
        WavWriter(file).use { it.write(frames) }

        val bytes = file.readBytes()
        assertEquals("tamanho do arquivo", 60, bytes.size)
        assertEquals("RIFF", ascii(bytes, 0, 4))
        assertEquals("tamanho RIFF", 52L, le32(bytes, 4))
        assertEquals("WAVE", ascii(bytes, 8, 4))
        assertEquals("fmt ", ascii(bytes, 12, 4))
        assertEquals("tamanho do fmt", 16L, le32(bytes, 16))
        assertEquals("formato PCM", 1, le16(bytes, 20))
        assertEquals("canais", 2, le16(bytes, 22))
        assertEquals("taxa", 44_100L, le32(bytes, 24))
        assertEquals("byte rate", 176_400L, le32(bytes, 28))
        assertEquals("block align", 4, le16(bytes, 32))
        assertEquals("bits", 16, le16(bytes, 34))
        assertEquals("data", ascii(bytes, 36, 4))
        assertEquals("tamanho do data", 16L, le32(bytes, 40))
        assertArrayEquals(
            "amostras PCM16",
            shortArrayOf(16384, -16384, 8192, -8192, 16384, -16384, 8192, -8192),
            pcm16(bytes, 44, 8),
        )
    }

    @Test
    fun patchesSizesAfterStreamingWrites() {
        val file = folder.newFile("vocals.wav")
        val writer = WavWriter(file)
        writer.write(floatArrayOf(0.5f, -0.5f))
        writer.write(floatArrayOf(0.25f, -0.25f))

        val placeholder = file.readBytes()
        assertEquals("data ainda não fechado", 0L, le32(placeholder, 40))

        writer.close()
        val bytes = file.readBytes()
        assertEquals(52, bytes.size)
        assertEquals(44L, le32(bytes, 4))
        assertEquals(8L, le32(bytes, 40))
    }

    @Test
    fun readerExposesFormatAndReadsAllSamples() {
        val file = folder.newFile("bass.wav")
        WavWriter(file).use { it.write(frames) }

        WavReader(file).use { reader ->
            assertEquals(44_100, reader.sampleRate)
            assertEquals(2, reader.channels)
            assertEquals(4, reader.frames)
            val out = ShortArray(8)
            assertEquals(8, reader.read(out))
            assertArrayEquals(
                shortArrayOf(16384, -16384, 8192, -8192, 16384, -16384, 8192, -8192),
                out,
            )
            assertEquals("fim do arquivo", 0, reader.read(out))
        }
    }

    @Test
    fun readerReadsInParts() {
        val file = folder.newFile("other.wav")
        WavWriter(file).use { it.write(frames) }

        WavReader(file).use { reader ->
            val first = ShortArray(3)
            assertEquals(3, reader.read(first))
            assertArrayEquals(shortArrayOf(16384, -16384, 8192), first)

            val second = ShortArray(5)
            assertEquals(5, reader.read(second))
            assertArrayEquals(shortArrayOf(-8192, 16384, -16384, 8192, -8192), second)

            assertEquals(0, reader.read(ShortArray(4)))
        }
    }

    @Test
    fun writerSaturatesOutOfRangeSamples() {
        val file = folder.newFile("guitar.wav")
        WavWriter(file).use { it.write(floatArrayOf(1.5f, -1.5f)) }

        WavReader(file).use { reader ->
            val out = ShortArray(2)
            assertEquals(2, reader.read(out))
            assertArrayEquals(shortArrayOf(Short.MAX_VALUE, Short.MIN_VALUE), out)
        }
    }

    @Test
    fun writerRejectsWritesAfterClose() {
        val file = folder.newFile("piano.wav")
        val writer = WavWriter(file)
        writer.close()
        assertThrows(IllegalStateException::class.java) { writer.write(frames) }
    }
}
