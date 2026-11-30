package app.linha.mobile

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

class PcmTest {

    @Test
    fun shortToFloatMapsHalfScale() {
        assertEquals(0.5f, Pcm.shortToFloat(16384.toShort()), 0f)
    }

    @Test
    fun floatToShortMapsHalfScale() {
        assertEquals(16384.toShort(), Pcm.floatToShort(0.5f))
    }

    @Test
    fun floatToShortClampsOutOfRange() {
        assertEquals(Short.MIN_VALUE, Pcm.floatToShort(-1.5f))
        assertEquals(Short.MAX_VALUE, Pcm.floatToShort(1.5f))
    }

    @Test
    fun upmixMonoDuplicatesChannel() {
        assertArrayEquals(shortArrayOf(1, 1, -1, -1), Pcm.upmixMono(shortArrayOf(1, -1)))
    }

    @Test
    fun deinterleaveSplitsChannels() {
        val channels = Pcm.deinterleave(shortArrayOf(10, 20, 11, 21), 2)
        assertEquals(2, channels.size)
        assertArrayEquals(shortArrayOf(10, 11), channels[0])
        assertArrayEquals(shortArrayOf(20, 21), channels[1])
    }
}
