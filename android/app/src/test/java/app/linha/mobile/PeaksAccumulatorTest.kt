package app.linha.mobile

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * Acumulador min/max por bucket para o `peaks.json` das formas de onda.
 *
 * O padrão é 4.410 frames por bucket (100 ms a 44,1 kHz, decisão do plano) e o
 * min/max considera os dois canais juntos.
 */
class PeaksAccumulatorTest {

    @Test
    fun defaultBucketIsOneHundredMilliseconds() {
        val accumulator = PeaksAccumulator()
        accumulator.add(FloatArray(2 * 8_820) { 0.5f }, 8_820)

        val peaks = accumulator.peaks()
        assertEquals(2, peaks.size)
        assertArrayEquals(floatArrayOf(0.5f, 0.5f), peaks[0], 0f)
        assertArrayEquals(floatArrayOf(0.5f, 0.5f), peaks[1], 0f)
    }

    @Test
    fun alternatingChannelsReachBothExtremes() {
        val accumulator = PeaksAccumulator()
        val frames = 8_820
        val samples = FloatArray(frames * 2)
        for (frame in 0 until frames) {
            val value = if (frame % 2 == 0) 1f else -1f
            samples[frame * 2] = value
            samples[frame * 2 + 1] = -value
        }

        accumulator.add(samples, frames)

        val peaks = accumulator.peaks()
        assertEquals(2, peaks.size)
        assertArrayEquals(floatArrayOf(-1f, 1f), peaks[0], 0f)
        assertArrayEquals(floatArrayOf(-1f, 1f), peaks[1], 0f)
    }

    @Test
    fun addMaySplitAcrossBuckets() {
        val accumulator = PeaksAccumulator()
        accumulator.add(FloatArray(2 * 4_410) { 0.5f }, 4_410)
        assertEquals(1, accumulator.peaks().size)
        assertArrayEquals(floatArrayOf(0.5f, 0.5f), accumulator.peaks()[0], 0f)

        accumulator.add(FloatArray(2 * 4_410) { -0.5f }, 4_410)

        val peaks = accumulator.peaks()
        assertEquals(2, peaks.size)
        assertArrayEquals(floatArrayOf(-0.5f, -0.5f), peaks[1], 0f)
    }

    @Test
    fun addMaySpanBucketsInOneCall() {
        val accumulator = PeaksAccumulator()
        val samples = FloatArray(2 * 8_820) { i -> if (i < 8_820) 0.5f else -0.25f }
        accumulator.add(samples, 8_820)

        val peaks = accumulator.peaks()
        assertEquals(2, peaks.size)
        assertArrayEquals(floatArrayOf(0.5f, 0.5f), peaks[0], 0f)
        assertArrayEquals(floatArrayOf(-0.25f, -0.25f), peaks[1], 0f)
    }

    @Test
    fun partialFinalBucketIsIncluded() {
        val accumulator = PeaksAccumulator()
        val frames = 4_410 + 590
        val samples = FloatArray(2 * frames) { i -> if (i < 8_820) 0.1f else 0.9f }
        accumulator.add(samples, frames)

        val peaks = accumulator.peaks()
        assertEquals("bucket parcial no fim", 2, peaks.size)
        assertArrayEquals(floatArrayOf(0.1f, 0.1f), peaks[0], 0f)
        assertArrayEquals(floatArrayOf(0.9f, 0.9f), peaks[1], 0f)
    }

    @Test
    fun peaksDoesNotChangeOnRepeatedCalls() {
        val accumulator = PeaksAccumulator()
        accumulator.add(FloatArray(2 * 4_410) { 0.5f }, 4_410)
        assertEquals(1, accumulator.peaks().size)
        assertEquals(1, accumulator.peaks().size)
    }

    @Test
    fun customBucketFramesAreRespected() {
        val accumulator = PeaksAccumulator(bucketFrames = 2)
        accumulator.add(floatArrayOf(1f, -1f, 0.5f, -0.5f, 0.25f, -0.25f), 3)

        val peaks = accumulator.peaks()
        assertEquals(2, peaks.size)
        assertArrayEquals(floatArrayOf(-1f, 1f), peaks[0], 0f)
        assertArrayEquals(floatArrayOf(-0.25f, 0.25f), peaks[1], 0f)
    }
}
