package app.linha.mobile

import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.CancellationException
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/**
 * Orquestração completa da separação, com decoder e infer falsos.
 *
 * O decoder grava PCM16 em `tmp/source.pcm` (1 s) e o infer devolve seis
 * cópias da mistura; assim o teste cobre normalização estéreo/44,1 kHz,
 * `SeparatorCore`, as seis escritas WAV, o `peaks.json`, a limpeza dos
 * temporários e o cancelamento — sem Android nem ONNX.
 */
class SeparationEngineTest {

    @get:Rule
    val temporary = TemporaryFolder()

    private lateinit var sessionDir: File
    private lateinit var modelFile: File

    @Before
    fun setUp() {
        SeparationRuntime.clear()
        sessionDir = temporary.newFolder("session")
        File(sessionDir, "source.mp3").writeBytes(byteArrayOf(1, 2, 3))
        modelFile = File(temporary.root, "model.onnx").apply { writeBytes(byteArrayOf(7)) }
    }

    /** Infer identidade: seis cópias planares da mistura. */
    private class FakeInfer(private val beforeReturn: () -> Unit = {}) : Infer {
        var calls = 0
        var closed = false

        override fun infer(mixPlanar: FloatArray): Array<FloatArray> {
            calls++
            val output = Array(SeparatorCore.STEM_COUNT) { mixPlanar.copyOf() }
            beforeReturn()
            return output
        }

        override fun close() {
            closed = true
        }
    }

    /** Escreve [frames] frames PCM16 constantes em [channels] canais e devolve o DecodedAudio. */
    private fun constantDecoder(
        rate: Int,
        channels: Int,
        frames: Int,
        value: Float = 0.5f,
    ): (File, File) -> DecodedAudio = { _, out ->
        val sample = Pcm.floatToShort(value)
        val frame = ByteArray(2 * channels) { index ->
            if (index % 2 == 0) (sample.toInt() and 0xFF).toByte()
            else ((sample.toInt() shr 8) and 0xFF).toByte()
        }
        FileOutputStream(out).buffered(64 * 1024).use { stream ->
            repeat(frames) { stream.write(frame) }
        }
        DecodedAudio(
            sampleRate = rate,
            channels = channels,
            frames = frames.toLong(),
            durationSec = frames.toDouble() / rate,
        )
    }

    private fun engine(
        decoder: (File, File) -> DecodedAudio,
        inferFactory: (File, Int) -> Infer,
        isCancelled: () -> Boolean = { false },
        onProgress: (String, Int, Int) -> Unit = { _, _, _ -> },
    ) = SeparationEngine(
        context = null,
        sessionDir = sessionDir,
        modelFile = modelFile,
        threads = 2,
        onProgress = onProgress,
        isCancelled = isCancelled,
        decoder = decoder,
        inferFactory = inferFactory,
    )

    @Test
    fun separatesSixStemsAndWritesPeaks() {
        val infer = FakeInfer()
        val progress = ArrayList<Triple<String, Int, Int>>()

        val result = engine(
            decoder = constantDecoder(rate = 44_100, channels = 2, frames = 44_100),
            inferFactory = { _, _ -> infer },
            onProgress = { stage, chunk, chunks -> progress.add(Triple(stage, chunk, chunks)) },
        ).run()

        assertEquals(6, result.stems.size)
        for (stem in 0 until SeparatorCore.STEM_COUNT) {
            val file = result.stems[stem]
            assertEquals("${SeparationEngine.STEM_NAMES[stem]}.wav", file.name)
            assertTrue("WAV do stem ${file.name} deve existir", file.isFile)
            WavReader(file).use { wav ->
                assertEquals("frames do stem ${file.name}", 44_100, wav.frames)
                assertEquals(SeparatorMath.SAMPLE_RATE, wav.sampleRate)
                assertEquals(2, wav.channels)
            }
        }
        assertTrue("o infer deve ser fechado", infer.closed)
        assertTrue("elapsedSec deve ser >= 0", result.elapsedSec >= 0.0)

        val peaksFile = File(sessionDir, "peaks.json")
        assertTrue("peaks.json deve existir", peaksFile.isFile)
        val peaks = JSONObject(peaksFile.readText(Charsets.UTF_8))
        assertEquals(SeparatorCore.STEM_COUNT, peaks.length())
        for (name in SeparationEngine.STEM_NAMES) {
            val buckets = peaks.getJSONArray(name)
            // 1 s / 100 ms = 10 buckets completos.
            assertEquals("buckets de $name", 10, buckets.length())
            val first = buckets.getJSONArray(0)
            assertEquals("mínimo do primeiro bucket de $name", 0.0, first.getDouble(0), 1e-6)
            assertEquals("máximo do primeiro bucket de $name", 0.5, first.getDouble(1), 1e-6)
        }

        assertFalse(File(sessionDir, "tmp/source.pcm").exists())
        assertFalse(File(sessionDir, "tmp/source-44k.pcm").exists())

        val stages = progress.map { it.first }.distinct()
        assertEquals(listOf("decode", "model", "separate", "write"), stages)
        assertTrue(
            "progresso do trecho é 1-based",
            progress.any { it.first == "separate" && it.second == 1 && it.third == 1 },
        )
    }

    @Test
    fun upmixesAndResamplesMonoToStereo44100() {
        val infer = FakeInfer()

        val result = engine(
            decoder = constantDecoder(rate = 22_050, channels = 1, frames = 22_050),
            inferFactory = { _, _ -> infer },
        ).run()

        for (file in result.stems) {
            WavReader(file).use { wav ->
                assertEquals("frames de ${file.name}", 44_100, wav.frames)
                assertEquals(2, wav.channels)
            }
        }
        assertFalse(File(sessionDir, "tmp/source.pcm").exists())
        assertFalse(File(sessionDir, "tmp/source-44k.pcm").exists())
    }

    @Test
    fun cancellationDeletesPartialsAndThrows() {
        var cancelled = false
        val infer = FakeInfer(beforeReturn = { cancelled = true })

        assertThrows(CancellationException::class.java) {
            engine(
                decoder = constantDecoder(rate = 44_100, channels = 2, frames = 44_100),
                inferFactory = { _, _ -> infer },
                isCancelled = { cancelled },
            ).run()
        }

        val stems = File(sessionDir, "stems")
        assertTrue(
            "nenhum WAV parcial pode sobrar",
            stems.listFiles().isNullOrEmpty(),
        )
        assertFalse(File(sessionDir, "peaks.json").exists())
        assertFalse(File(sessionDir, "tmp/source.pcm").exists())
        assertFalse(File(sessionDir, "tmp/source-44k.pcm").exists())
        assertTrue("o infer deve ser fechado no cancelamento", infer.closed)
    }

    @Test
    fun inferenceFailureDeletesPartials() {
        val failing = object : Infer {
            override fun infer(mixPlanar: FloatArray): Array<FloatArray> =
                throw IllegalStateException("falha simulada")

            override fun close() = Unit
        }

        val thrown = assertThrows(IllegalStateException::class.java) {
            engine(
                decoder = constantDecoder(rate = 44_100, channels = 2, frames = 44_100),
                inferFactory = { _, _ -> failing },
            ).run()
        }
        assertEquals("falha simulada", thrown.message)

        assertTrue(File(sessionDir, "stems").listFiles().isNullOrEmpty())
        assertFalse(File(sessionDir, "peaks.json").exists())
        assertFalse(File(sessionDir, "tmp/source.pcm").exists())
    }

    @Test
    fun resultCarriesThreadsAndProviderFromInfer() {
        val tagged = object : Infer {
            override val threads = 3
            override val provider = "XNNPACK,CPU"

            override fun infer(mixPlanar: FloatArray): Array<FloatArray> =
                Array(SeparatorCore.STEM_COUNT) { mixPlanar.copyOf() }

            override fun close() = Unit
        }

        val result = engine(
            decoder = constantDecoder(rate = 44_100, channels = 2, frames = 44_100),
            inferFactory = { _, _ -> tagged },
        ).run()

        assertEquals(3, result.threads)
        assertEquals("XNNPACK,CPU", result.provider)
    }

    @Test
    fun recoverInterruptedRewritesOnlyOrphanRunningStates() {
        val sessionsDir = temporary.newFolder("sessions")
        val stale = File(sessionsDir, "sessao-antiga").apply { mkdirs() }
        val live = File(sessionsDir, "sessao-viva").apply { mkdirs() }
        val done = File(sessionsDir, "sessao-pronta").apply { mkdirs() }
        SessionStateStore.write(stale, "running")
        SessionStateStore.write(live, "running")
        SessionStateStore.write(done, "done")
        for (dir in listOf(stale, live)) {
            File(dir, "stems").mkdirs()
            File(dir, "stems/vocals.wav").writeBytes(byteArrayOf(1, 2))
            File(dir, "peaks.json").writeText("{}")
            File(dir, "tmp").mkdirs()
            File(dir, "tmp/source.pcm").writeBytes(byteArrayOf(3, 4))
        }

        assertTrue(SeparationRuntime.claim("sessao-viva"))
        try {
            SessionStateStore.recoverInterrupted(sessionsDir)

            val recovered = SessionStateStore.read(stale)
            assertEquals("error", recovered?.state)
            assertEquals(SessionStateStore.INTERRUPTED_MESSAGE, recovered?.error)
            assertTrue("WAV parcial da sessão órfã deve sumir", File(stale, "stems").listFiles().isNullOrEmpty())
            assertFalse(File(stale, "peaks.json").exists())
            assertFalse(File(stale, "tmp/source.pcm").exists())

            assertEquals("running", SessionStateStore.read(live)?.state)
            assertEquals("done", SessionStateStore.read(done)?.state)
            assertTrue("a sessão viva mantém seus arquivos", File(live, "stems/vocals.wav").isFile)
            assertTrue(File(live, "tmp/source.pcm").isFile)
        } finally {
            SeparationRuntime.clear()
        }
    }
}
