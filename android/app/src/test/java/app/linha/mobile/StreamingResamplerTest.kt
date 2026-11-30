package app.linha.mobile

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.sin

class StreamingResamplerTest {

    @Test
    fun resamplesOneKhzSineFrom48kTo44k() {
        val fromRate = 48_000
        val toRate = 44_100
        val input = oneKhzSine(fromRate = fromRate, frames = fromRate)

        val resampler = StreamingResampler(fromRate, toRate, channels = 1)
        val collected = collect(resampler, input, channels = 1, chunkFrames = 4096)

        val expectedLength = Math.ceil(fromRate * (toRate / fromRate.toDouble())).toInt()
        assertEquals("tamanho da saída", expectedLength.toDouble(), collected.size.toDouble(), 2.0)

        var crossings = 0
        var peak = 0
        var previous = 0
        for (i in collected.indices) {
            val sample = collected[i].toInt()
            if (previous <= 0 && sample > 0) crossings++
            previous = sample
            peak = max(peak, abs(sample))
        }
        assertTrue("cruzamentos de zero: $crossings", abs(crossings - 1000) <= 5)
        assertTrue("pico: ${peak / 32768.0}", abs(peak / 32768.0 - 0.5) <= 0.05)
    }

    @Test
    fun upsamplingKeepsStereoChannelsSeparate() {
        val fromRate = 44_100
        val toRate = 48_000
        val frames = fromRate
        val interleaved = ShortArray(frames * 2) { index ->
            val frame = index / 2
            val left = (0.5 * 32767.0 * sin(2.0 * PI * 440.0 * frame / fromRate)).toInt()
            if (index % 2 == 0) left.toShort() else 0
        }

        val resampler = StreamingResampler(fromRate, toRate, channels = 2)
        val collected = collect(resampler, interleaved, channels = 2, chunkFrames = 1024)

        val expectedSamples = Math.ceil(frames * (toRate / fromRate.toDouble())).toInt() * 2
        assertEquals(
            "tamanho da saída",
            expectedSamples.toDouble(),
            collected.size.toDouble(),
            4.0,
        )

        var leftPeak = 0
        var rightPeak = 0
        for (frame in 0 until collected.size / 2) {
            leftPeak = max(leftPeak, abs(collected[frame * 2].toInt()))
            rightPeak = max(rightPeak, abs(collected[frame * 2 + 1].toInt()))
        }
        assertTrue("canal esquerdo vazio", leftPeak > 8000)
        assertTrue("canal direito não ficou em silêncio: $rightPeak", rightPeak < 50)
    }

    @Test
    fun drainRecoversBacklogWithoutDuplicatingInput() {
        val fromRate = 48_000
        val toRate = 44_100
        val input = oneKhzSine(fromRate = fromRate, frames = 12_000)

        // Referência: buffer de saída grande, sem backlog.
        val reference = collect(
            StreamingResampler(fromRate, toRate, channels = 1),
            input,
            channels = 1,
            chunkFrames = 4096,
        )

        // Saída minúscula (100 amostras): o resto sai exclusivamente por drain().
        val resampler = StreamingResampler(fromRate, toRate, channels = 1)
        val tiny = ShortArray(100)
        val collected = ShortArray(input.size * 2)
        var written = 0
        var offset = 0

        fun append(produced: Int) {
            System.arraycopy(tiny, 0, collected, written, produced)
            written += produced
        }

        while (offset < input.size) {
            val count = minOf(2048, input.size - offset)
            val block = input.copyOfRange(offset, offset + count)
            append(resampler.process(block, count, tiny))
            // Drena o backlog antes de alimentar o próximo bloco (nunca reenvia a entrada).
            while (resampler.pendingFrames > 0) {
                val produced = resampler.drain(tiny)
                assertTrue("drain sem progresso", produced > 0)
                append(produced)
            }
            offset += count
        }
        while (true) {
            val produced = resampler.flush(tiny)
            if (produced == 0) break
            append(produced)
        }

        assertEquals("tamanho após drenar", reference.size, written)
        assertArrayEquals(reference, collected.copyOf(written))

        // pendingFrames reporta exatamente o que drain() entrega.
        val probe = StreamingResampler(fromRate, toRate, channels = 1)
        val block = oneKhzSine(fromRate, frames = 4096)
        val head = ShortArray(100)
        assertTrue(probe.process(block, block.size, head) <= head.size)
        val pending = probe.pendingFrames
        assertTrue("deveria haver backlog, pending=$pending", pending > 0)

        var drained = 0
        val chunk = ShortArray(64)
        while (true) {
            val produced = probe.drain(chunk)
            if (produced == 0) break
            drained += produced
        }
        assertEquals("backlog informado", pending, drained)
        assertEquals("drain sem backlog", 0, probe.drain(chunk))
    }

    /** Processa [input] em blocos de [chunkFrames] frames e devolve a saída acumulada. */
    private fun collect(
        resampler: StreamingResampler,
        input: ShortArray,
        channels: Int,
        chunkFrames: Int,
    ): ShortArray {
        val chunk = ShortArray(chunkFrames * channels)
        val outChunk = ShortArray(chunk.size * 2 + 1024)
        val output = ShortArray(input.size * 2 + outChunk.size)
        var written = 0
        var offset = 0
        while (offset < input.size) {
            val count = minOf(chunk.size, input.size - offset)
            System.arraycopy(input, offset, chunk, 0, count)
            val produced = resampler.process(chunk, count, outChunk)
            System.arraycopy(outChunk, 0, output, written, produced)
            written += produced
            offset += count
        }
        val tail = resampler.flush(outChunk)
        System.arraycopy(outChunk, 0, output, written, tail)
        written += tail
        return output.copyOf(written)
    }

    private fun oneKhzSine(fromRate: Int, frames: Int): ShortArray =
        ShortArray(frames) { frame ->
            (0.5 * 32767.0 * sin(2.0 * PI * 1000.0 * frame / fromRate)).toInt().toShort()
        }
}
