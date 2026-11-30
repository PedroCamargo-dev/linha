package app.linha.mobile

import kotlin.math.min

/**
 * Acumula min/max por bucket de frames para as formas de onda da UI.
 *
 * Cada bucket tem [bucketFrames] frames (4.410 = 100 ms a 44,1 kHz) e considera
 * os dois canais juntos: o par `[min, max]` resume o envelope do trecho. O
 * bucket parcial no fim também é devolvido, para a waveform não perder o rabo.
 */
class PeaksAccumulator(private val bucketFrames: Int = DEFAULT_BUCKET_FRAMES) {

    init {
        require(bucketFrames > 0) { "bucketFrames deve ser positivo" }
    }

    private val finished = ArrayList<FloatArray>()

    private var currentMin = Float.POSITIVE_INFINITY
    private var currentMax = Float.NEGATIVE_INFINITY
    private var framesInBucket = 0

    /**
     * Consome [frameCount] frames de [interleaved] (`2 * frameCount` amostras,
     * `[L0, R0, L1, R1, …]`), fechando buckets na fronteira de [bucketFrames].
     */
    @Synchronized
    fun add(interleaved: FloatArray, frameCount: Int) {
        require(frameCount >= 0) { "frameCount deve ser >= 0" }
        require(2 * frameCount <= interleaved.size) { "frameCount maior que o buffer" }

        var index = 0
        var remaining = frameCount
        while (remaining > 0) {
            val take = min(remaining, bucketFrames - framesInBucket)
            for (frame in 0 until take) {
                val left = interleaved[index]
                val right = interleaved[index + 1]
                if (left < currentMin) currentMin = left
                if (left > currentMax) currentMax = left
                if (right < currentMin) currentMin = right
                if (right > currentMax) currentMax = right
                index += 2
            }
            framesInBucket += take
            remaining -= take
            if (framesInBucket == bucketFrames) closeBucket()
        }
    }

    /**
     * Pares `[min, max]` por bucket, na ordem temporal. O bucket parcial final
     * é incluído; um acumulador vazio devolve uma lista vazia.
     */
    @Synchronized
    fun peaks(): List<FloatArray> {
        val result = ArrayList<FloatArray>(finished.size + 1)
        for (bucket in finished) result.add(bucket.copyOf())
        if (framesInBucket > 0) result.add(floatArrayOf(currentMin, currentMax))
        return result
    }

    private fun closeBucket() {
        finished.add(floatArrayOf(currentMin, currentMax))
        currentMin = Float.POSITIVE_INFINITY
        currentMax = Float.NEGATIVE_INFINITY
        framesInBucket = 0
    }

    companion object {
        /** 100 ms a 44,1 kHz (ruling do plano: bucket de 100 ms, não 10 ms). */
        const val DEFAULT_BUCKET_FRAMES = 4_410
    }
}
