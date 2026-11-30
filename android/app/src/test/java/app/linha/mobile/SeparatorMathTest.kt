package app.linha.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

/**
 * Constantes de chunking e janela do grafo ONNX.
 *
 * Os valores vêm do Demucs: segmento de 343.980 amostras (7,8 s a 44,1 kHz),
 * 25% de sobreposição (85.995) e stride de 257.985. A janela é o trapézio do
 * `demucs-onnx` (rampa de `overlap` amostras nas pontas, 1 no meio), não o
 * triângulo de largura total do `apply.py` original.
 */
class SeparatorMathTest {

    @Test
    fun constantsMatchTheOnnxGraph() {
        assertEquals(44_100, SeparatorMath.SAMPLE_RATE)
        assertEquals(343_980, SeparatorMath.SEGMENT)
        assertEquals(85_995, SeparatorMath.OVERLAP)
        assertEquals(257_985, SeparatorMath.STRIDE)
        assertEquals(SeparatorMath.SEGMENT - SeparatorMath.OVERLAP, SeparatorMath.STRIDE)
    }

    @Test
    fun chunkCountCoversTheWholeTrack() {
        assertEquals(1, SeparatorMath.chunkCount(257_985))
        assertEquals(2, SeparatorMath.chunkCount(257_986))
        assertEquals(2, SeparatorMath.chunkCount(343_980))
        assertEquals(31, SeparatorMath.chunkCount(7_938_000))
    }

    @Test
    fun chunkCountIsAtLeastOneForEmptyInput() {
        assertEquals(1, SeparatorMath.chunkCount(0))
        assertEquals(1, SeparatorMath.chunkCount(1))
    }

    @Test
    fun windowHasZeroEdgesAndUnityMiddle() {
        val n = SeparatorMath.SEGMENT
        val transition = SeparatorMath.OVERLAP
        val w = SeparatorMath.window()

        assertEquals(n, w.size)
        assertEquals(0f, w[0], 0f)
        assertEquals(1f, w[transition - 1], 0f)
        assertEquals(1f, w[n - transition], 0f)
        assertEquals(0f, w[n - 1], 0f)
        for (i in transition until n - transition) {
            assertEquals("meio da janela em $i", 1f, w[i], 0f)
        }
    }

    @Test
    fun windowRampsLinearlyOnBothEdges() {
        val w = SeparatorMath.window()
        val transition = SeparatorMath.OVERLAP
        val denominator = (transition - 1).toFloat()
        for (i in 0 until transition) {
            assertEquals("rampa de entrada em $i", i / denominator, w[i], 1e-7f)
            assertEquals("rampa de saída em $i", i / denominator, w[w.size - 1 - i], 1e-7f)
        }
    }

    @Test
    fun windowIsSymmetric() {
        val w = SeparatorMath.window()
        for (i in w.indices) {
            assertTrue("simetria em $i", abs(w[i] - w[w.size - 1 - i]) <= 1e-7f)
        }
    }

    @Test
    fun adjacentWindowsSumToOneInTheOverlap() {
        val w = SeparatorMath.window()
        val transition = SeparatorMath.OVERLAP
        for (k in 0 until transition) {
            val sum = w[k] + w[SeparatorMath.STRIDE + k]
            assertEquals("sobreposição em $k", 1f, sum, 1e-6f)
        }
    }

    @Test
    fun windowHonoursExplicitSizeAndOverlap() {
        val w = SeparatorMath.window(n = 1_000, overlap = 250)
        assertEquals(1_000, w.size)
        assertEquals(0f, w[0], 0f)
        assertEquals(1f, w[249], 0f)
        assertEquals(1f, w[750], 0f)
        assertEquals(0f, w[999], 0f)
        for (i in 250 until 750) assertEquals(1f, w[i], 0f)
        for (k in 0 until 250) assertEquals(1f, w[k] + w[750 + k], 1e-6f)
    }
}
