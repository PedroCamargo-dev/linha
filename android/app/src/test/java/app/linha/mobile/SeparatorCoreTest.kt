package app.linha.mobile

import java.util.concurrent.CancellationException
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.sin
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Overlap-add em streaming com um `infer` identidade.
 *
 * Se o modelo devolve seis cópias da mistura, o resultado reconstruído tem de
 * ser a própria mistura em todos os frames, exceto o frame 0 (a janela vale 0
 * na borda, então o frame 0 é 0 na referência). Isso cobre a leitura por bloco,
 * o janelamento, a acumulação da cauda e a normalização pelo peso.
 */
class SeparatorCoreTest {

    private class IdentityInfer(val beforeReturn: () -> Unit = {}) : Infer {
        var calls = 0

        override fun infer(mixPlanar: FloatArray): Array<FloatArray> {
            calls++
            val output = Array(6) { mixPlanar.copyOf() }
            beforeReturn()
            return output
        }

        override fun close() = Unit
    }

    private fun sine(frames: Int, channel: Int): FloatArray {
        val frequency = 220.0 + channel * 110.0
        return FloatArray(frames) { i ->
            (0.8 * sin(2.0 * PI * frequency * i / SeparatorMath.SAMPLE_RATE)).toFloat()
        }
    }

    private fun reader(left: FloatArray, right: FloatArray, totalFrames: Int) =
        MixReader { startFrame, outL, outR, count ->
            for (k in 0 until count) {
                val frame = startFrame + k
                outL[k] = if (frame < totalFrames) left[frame] else 0f
                outR[k] = if (frame < totalFrames) right[frame] else 0f
            }
        }

    private fun assertReconstructs(totalFrames: Int) {
        val left = sine(totalFrames, 0)
        val right = sine(totalFrames, 1)
        val infer = IdentityInfer()
        val core = SeparatorCore(totalFrames, infer, reader(left, right, totalFrames))

        val collected = Array(6) { FloatArray(2 * totalFrames) }
        val emitted = IntArray(6)
        val chunks = ArrayList<Int>()

        core.run(
            onOutput = { stem, startFrame, samples, count ->
                assertEquals("ordem dos blocos do stem $stem", emitted[stem], startFrame)
                System.arraycopy(samples, 0, collected[stem], startFrame * 2, count * 2)
                emitted[stem] += count
            },
            onChunk = { chunk, count -> chunks.add(chunk); assertEquals(core.chunkCount, count) },
            isCancelled = { false },
        )

        assertEquals(SeparatorMath.chunkCount(totalFrames), infer.calls)
        assertEquals(SeparatorMath.chunkCount(totalFrames), chunks.size)
        for (stem in 0 until 6) {
            assertEquals("frames emitidos do stem $stem", totalFrames, emitted[stem])
        }

        assertEquals(0f, collected[0][0], 0f)
        assertEquals(0f, collected[0][1], 0f)

        var worst = 0f
        for (frame in 1 until totalFrames) {
            for (stem in 0 until 6) {
                worst = maxOf(
                    worst,
                    abs(collected[stem][frame * 2] - left[frame]),
                    abs(collected[stem][frame * 2 + 1] - right[frame]),
                )
            }
        }
        assertTrue("maior erro $worst", worst < 1e-4f)
    }

    @Test
    fun identityInferReconstructsASingleChunk() {
        assertReconstructs(SeparatorMath.SAMPLE_RATE)
    }

    @Test
    fun identityInferReconstructsAcrossChunks() {
        assertReconstructs(352_800)
    }

    @Test
    fun identityInferReconstructsWhenTheFirstChunkIsPartial() {
        // Primeiro segmento menor que SEGMENT mas maior que STRIDE: a cauda
        // mantida não começa num múltiplo exato do segmento.
        assertReconstructs(SeparatorMath.STRIDE + 42_015)
    }

    @Test
    fun identityInferReconstructsExactlyOneChunkBoundary() {
        assertReconstructs(SeparatorMath.STRIDE)
    }

    @Test
    fun lastChunkIsPaddedWithZerosAndEmitsNothingPastTheEnd() {
        val totalFrames = SeparatorMath.STRIDE + SeparatorMath.SAMPLE_RATE
        val left = FloatArray(totalFrames) { 0.25f }
        val right = FloatArray(totalFrames) { -0.25f }
        val infer = IdentityInfer()
        val core = SeparatorCore(totalFrames, infer, reader(left, right, totalFrames))

        var emitted = 0
        core.run(onOutput = { _, _, _, count -> emitted += count * 2 })

        assertEquals(2, infer.calls)
        assertEquals(totalFrames, emitted / 12)
    }

    @Test
    fun cancellationBeforeEmitDiscardsTheChunk() {
        var cancelled = false
        val infer = IdentityInfer { cancelled = true }
        val totalFrames = SeparatorMath.SAMPLE_RATE
        val core = SeparatorCore(totalFrames, infer, reader(FloatArray(totalFrames), FloatArray(totalFrames), totalFrames))

        var emitted = 0
        assertThrows(CancellationException::class.java) {
            core.run(
                onOutput = { _, _, _, count -> emitted += count },
                isCancelled = { cancelled },
            )
        }
        assertEquals(1, infer.calls)
        assertEquals(0, emitted)
    }

    @Test
    fun cancellationBetweenChunksStopsBeforeTheNextInference() {
        var cancelled = false
        val infer = IdentityInfer()
        val totalFrames = SeparatorMath.STRIDE + SeparatorMath.SAMPLE_RATE
        val core = SeparatorCore(totalFrames, infer, reader(FloatArray(totalFrames), FloatArray(totalFrames), totalFrames))

        val emitted = IntArray(6)
        assertThrows(CancellationException::class.java) {
            core.run(
                onOutput = { stem, _, _, count ->
                    emitted[stem] += count
                    cancelled = true
                },
                isCancelled = { cancelled },
            )
        }
        assertEquals(1, infer.calls)
        for (stem in 0 until 6) assertEquals(SeparatorMath.STRIDE, emitted[stem])
    }
}
