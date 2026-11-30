package app.linha.mobile

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.BufferedOutputStream
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Verifica o caminho `audio/raw` do decodificador com um WAV gerado no aparelho.
 *
 * O caminho comprimido (`MediaCodec`, ex.: MP3) é verificado manualmente na
 * Task 16 com um arquivo real.
 */
@RunWith(AndroidJUnit4::class)
class AudioDecoderTest {

    @Test
    fun decodesRawPcmWav() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val source = File(context.cacheDir, "decoder-source.wav")
        val pcm = File(context.cacheDir, "decoder-source.pcm")

        val sampleRate = 48_000
        val channels = 2
        val frames = 48_000
        val samples = ShortArray(frames * channels) { index ->
            val frame = index / channels
            val frequency = if (index % channels == 0) 440.0 else 660.0
            (0.5 * 32767.0 * sin(2.0 * PI * frequency * frame / sampleRate))
                .toInt()
                .toShort()
        }
        writeWav(source, sampleRate, channels, samples)

        val decoded = AudioDecoder.decodeToPcm16(context, source, pcm)

        assertEquals("taxa", sampleRate, decoded.sampleRate)
        assertEquals("canais", channels, decoded.channels)
        assertTrue("frames ${decoded.frames}", abs(decoded.frames - frames.toLong()) <= 1)
        assertEquals("duração", 1.0, decoded.durationSec, 0.01)

        val decodedBytes = pcm.readBytes()
        assertEquals(
            "bytes de PCM16",
            decoded.frames.toInt() * channels * 2,
            decodedBytes.size,
        )

        val sourceRms = rms(samples)
        val decodedRms = rms(decodedBytes)
        assertTrue(
            "RMS da origem $sourceRms, do decodificado $decodedRms",
            abs(decodedRms - sourceRms) / sourceRms < 0.01,
        )

        source.delete()
        pcm.delete()
    }

    /** RMS normalizado de amostras PCM16. */
    private fun rms(samples: ShortArray): Double {
        var sum = 0.0
        for (sample in samples) {
            val value = Pcm.shortToFloat(sample).toDouble()
            sum += value * value
        }
        return sqrt(sum / samples.size)
    }

    /** RMS normalizado de bytes PCM16 little-endian intercalados. */
    private fun rms(bytes: ByteArray): Double {
        val buffer = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        val count = bytes.size / 2
        var sum = 0.0
        for (i in 0 until count) {
            val value = Pcm.shortToFloat(buffer.getShort(i * 2)).toDouble()
            sum += value * value
        }
        return sqrt(sum / count)
    }

    /** Escreve um WAV PCM16 com cabeçalho RIFF manual. */
    private fun writeWav(file: File, sampleRate: Int, channels: Int, samples: ShortArray) {
        val dataBytes = samples.size * 2
        val header = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN)
        header.put("RIFF".toByteArray(Charsets.US_ASCII))
        header.putInt(36 + dataBytes)
        header.put("WAVE".toByteArray(Charsets.US_ASCII))
        header.put("fmt ".toByteArray(Charsets.US_ASCII))
        header.putInt(16)
        header.putShort(1) // PCM linear
        header.putShort(channels.toShort())
        header.putInt(sampleRate)
        header.putInt(sampleRate * channels * 2)
        header.putShort((channels * 2).toShort())
        header.putShort(16)
        header.put("data".toByteArray(Charsets.US_ASCII))
        header.putInt(dataBytes)

        val data = ByteBuffer.allocate(dataBytes).order(ByteOrder.LITTLE_ENDIAN)
        for (sample in samples) data.putShort(sample)

        BufferedOutputStream(file.outputStream()).use { out ->
            out.write(header.array())
            out.write(data.array())
        }
    }
}
