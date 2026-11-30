package app.linha.mobile

import java.io.File
import kotlin.math.min
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/**
 * Mistura dos stems com o mesmo grafo do playback: ganho, mute/solo e pan
 * constante-potência do `StereoPannerNode` estéreo.
 *
 * Os stems de teste são constantes e "mono-in-stereo": A vale 0,5 nos dois
 * canais e B vale 0,25. O centro passa os canais a unidade; hard left soma
 * `L + R` à esquerda e zera a direita.
 */
class MixRendererTest {

    @get:Rule
    val folder = TemporaryFolder()

    private val stemFrames = 44_100

    /** Escreve um WAV estéreo de [length] frames com [value] nos dois canais. */
    private fun writeStem(name: String, value: Float, length: Int = stemFrames): File {
        val file = folder.newFile(name)
        WavWriter(file).use { writer ->
            val chunk = FloatArray(4_096 * 2) { value }
            var written = 0
            while (written < length) {
                val frames = min(4_096, length - written)
                writer.write(chunk, frames * 2)
                written += frames
            }
        }
        return file
    }

    /** Renderiza a mistura e devolve as amostras intercaladas em float. */
    private fun render(
        stems: Map<String, File>,
        gains: Map<String, Float> = emptyMap(),
        mutes: Map<String, Boolean> = emptyMap(),
        solos: Map<String, Boolean> = emptyMap(),
        pans: Map<String, Float> = emptyMap(),
    ): FloatArray {
        val out = folder.newFile()
        MixRenderer.render(stems, out, gains, mutes, solos, pans)
        WavReader(out).use { reader ->
            assertEquals("taxa do mix", 44_100, reader.sampleRate)
            assertEquals("canais do mix", 2, reader.channels)
            val samples = ShortArray(reader.frames * 2)
            assertEquals("todas as amostras", samples.size, reader.read(samples))
            return FloatArray(samples.size) { Pcm.shortToFloat(samples[it]) }
        }
    }

    private fun channel(mix: FloatArray, channel: Int, frame: Int): Float =
        mix[frame * 2 + channel]

    private fun assertSample(expected: Double, actual: Float, message: String) {
        assertEquals(message, expected, actual.toDouble(), 1e-3)
    }

    @Test
    fun sumsStemsAtCenterWithUnityPassThrough() {
        val mix = render(
            stems = mapOf("a" to writeStem("a.wav", 0.5f), "b" to writeStem("b.wav", 0.25f)),
            gains = mapOf("a" to 1f, "b" to 0.5f),
        )

        assertEquals("frames do mix", stemFrames, mix.size / 2)
        for (frame in listOf(0, 1_000, stemFrames - 1)) {
            assertSample(0.625, channel(mix, 0, frame), "esquerda no frame $frame")
            assertSample(0.625, channel(mix, 1, frame), "direita no frame $frame")
        }
    }

    @Test
    fun mutedStemIsSilent() {
        val mix = render(
            stems = mapOf("a" to writeStem("a.wav", 0.5f), "b" to writeStem("b.wav", 0.25f)),
            gains = mapOf("a" to 1f, "b" to 0.5f),
            mutes = mapOf("b" to true),
        )

        assertSample(0.5, channel(mix, 0, 2_000), "esquerda sem B")
        assertSample(0.5, channel(mix, 1, 2_000), "direita sem B")
    }

    @Test
    fun soloSilencesTheOtherStems() {
        val mix = render(
            stems = mapOf("a" to writeStem("a.wav", 0.5f), "b" to writeStem("b.wav", 0.25f)),
            gains = mapOf("a" to 1f, "b" to 0.5f),
            solos = mapOf("a" to true),
        )

        assertSample(0.5, channel(mix, 0, 2_000), "esquerda só com A")
        assertSample(0.5, channel(mix, 1, 2_000), "direita só com A")
    }

    @Test
    fun hardLeftPanSumsBothChannelsIntoTheLeft() {
        val mix = render(
            stems = mapOf("a" to writeStem("a.wav", 0.5f)),
            pans = mapOf("a" to -1f),
        )

        assertSample(1.0, channel(mix, 0, 2_000), "esquerda soma L + R")
        assertSample(0.0, channel(mix, 1, 2_000), "direita zerada")
    }

    @Test
    fun hardRightPanSumsBothChannelsIntoTheRight() {
        val mix = render(
            stems = mapOf("a" to writeStem("a.wav", 0.5f)),
            pans = mapOf("a" to 1f),
        )

        assertSample(0.0, channel(mix, 0, 2_000), "esquerda zerada")
        assertSample(1.0, channel(mix, 1, 2_000), "direita soma L + R")
    }

    @Test
    fun shorterStemContributesSilenceAfterItsEnd() {
        val mix = render(
            stems = mapOf(
                "a" to writeStem("a.wav", 0.5f),
                "b" to writeStem("b.wav", 0.25f, length = stemFrames / 2),
            ),
            gains = mapOf("a" to 1f, "b" to 0.5f),
        )

        assertEquals("o mix vai até o stem mais longo", stemFrames, mix.size / 2)
        assertSample(0.625, channel(mix, 0, 10_000), "antes do fim de B")
        assertSample(0.5, channel(mix, 0, 30_000), "depois do fim de B")
    }
}
