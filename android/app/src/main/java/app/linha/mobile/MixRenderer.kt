package app.linha.mobile

import java.io.File
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.sin

/**
 * Renderiza a mistura dos stems em um WAV PCM16 estéreo a 44,1 kHz.
 *
 * O caminho de sinal é o mesmo do playback na WebView:
 * `MediaElementAudioSourceNode → GainNode → StereoPannerNode → master`. O pan
 * segue a lei do `StereoPannerNode` para entrada estéreo (constante-potência
 * com L e R passando a unidade no centro), então o arquivo exportado soa como
 * a prévia.
 */
object MixRenderer {

    /** Frames lidos por passada em cada stem. */
    private const val CHUNK_FRAMES = 8_192

    /**
     * Soma [stems] (nome → arquivo) em [out].
     *
     * Os stems podem ter durações diferentes: o mix vai até o mais longo e um
     * stem mais curto contribui com silêncio depois do seu fim. Mapas ausentes
     * usam os padrões do playback: ganho 1, sem mute/solo, pan 0.
     */
    fun render(
        stems: Map<String, File>,
        out: File,
        gains: Map<String, Float> = emptyMap(),
        mutes: Map<String, Boolean> = emptyMap(),
        solos: Map<String, Boolean> = emptyMap(),
        pans: Map<String, Float> = emptyMap(),
    ) {
        require(stems.isNotEmpty()) { "nenhum stem para misturar" }

        val inputs = openInputs(stems, gains, mutes, solos, pans)
        try {
            val sampleRate = inputs.first().reader.sampleRate
            require(inputs.all { it.reader.sampleRate == sampleRate }) {
                "stems com taxas de amostragem diferentes"
            }
            val totalFrames = inputs.maxOf { it.reader.frames }
            val acc = FloatArray(CHUNK_FRAMES * 2)
            val scratch = ShortArray(CHUNK_FRAMES * 2)

            WavWriter(out, sampleRate, 2).use { writer ->
                var position = 0
                while (position < totalFrames) {
                    val frames = min(CHUNK_FRAMES, totalFrames - position)
                    acc.fill(0f)
                    for (input in inputs) mixInto(acc, scratch, input, position, frames)
                    writer.write(acc, frames * 2)
                    position += frames
                }
            }
        } finally {
            inputs.forEach { it.reader.close() }
        }
    }

    /** Abre os stems como [StemInput]s, já com ganho e pan resolvidos. */
    private fun openInputs(
        stems: Map<String, File>,
        gains: Map<String, Float>,
        mutes: Map<String, Boolean>,
        solos: Map<String, Boolean>,
        pans: Map<String, Float>,
    ): List<StemInput> {
        val anySolo = solos.values.any { it }
        val inputs = ArrayList<StemInput>(stems.size)
        try {
            for ((name, file) in stems) {
                val reader = WavReader(file)
                if (reader.channels != 2) {
                    reader.close()
                    throw IllegalArgumentException("stem $name não é estéreo")
                }
                val gain = effectiveGain(
                    gain = gains[name]?.takeIf { it.isFinite() } ?: 1f,
                    mute = mutes[name] ?: false,
                    solo = solos[name] ?: false,
                    anySolo = anySolo,
                )
                val pan = (pans[name] ?: 0f)
                    .takeIf { it.isFinite() }?.coerceIn(-1f, 1f) ?: 0f
                inputs += StemInput(reader, gain, pan)
            }
        } catch (error: Throwable) {
            inputs.forEach { it.reader.close() }
            throw error
        }
        return inputs
    }

    /** `mute ? 0 : (qualquer solo && !este solo ? 0 : volume)`, como no playback. */
    private fun effectiveGain(
        gain: Float,
        mute: Boolean,
        solo: Boolean,
        anySolo: Boolean,
    ): Float = when {
        mute -> 0f
        anySolo && !solo -> 0f
        else -> gain
    }

    /** Soma um stem em [acc], lendo até [frames] frames a partir de [position]. */
    private fun mixInto(
        acc: FloatArray,
        scratch: ShortArray,
        input: StemInput,
        position: Int,
        frames: Int,
    ) {
        if (input.gain == 0f || position >= input.reader.frames) return

        scratch.fill(0)
        val got = input.reader.read(scratch)
        for (frame in 0 until frames) {
            val left = if (frame * 2 < got) Pcm.shortToFloat(scratch[frame * 2]) else 0f
            val right = if (frame * 2 + 1 < got) Pcm.shortToFloat(scratch[frame * 2 + 1]) else 0f
            acc[frame * 2] += input.gain * input.left(left, right)
            acc[frame * 2 + 1] += input.gain * input.right(left, right)
        }
    }

    /**
     * Coeficientes de ganho do pan, um stem por canal.
     *
     * `pan <= 0`: `gL = cos((pan+1)·π/2)`, `gR = sin((pan+1)·π/2)`,
     * `outL = L + R·gL`, `outR = R·gR`. `pan > 0` espelha o mesmo par.
     */
    private class StemInput(
        val reader: WavReader,
        val gain: Float,
        pan: Float,
    ) {
        private val leftward = pan <= 0f
        private val gainLeft: Float
        private val gainRight: Float

        init {
            val angle = if (leftward) (pan + 1f) * (PI.toFloat() / 2f) else pan * (PI.toFloat() / 2f)
            gainLeft = cos(angle)
            gainRight = sin(angle)
        }

        fun left(left: Float, right: Float): Float =
            if (leftward) left + right * gainLeft else left * gainLeft

        fun right(left: Float, right: Float): Float =
            if (leftward) right * gainRight else right + left * gainRight
    }
}
