package app.linha.mobile

import java.io.Closeable
import java.util.Arrays
import java.util.concurrent.CancellationException
import kotlin.math.min

/**
 * Motor de inferência: recebe a mistura planar e devolve as stems planares.
 *
 * A entrada tem `2 * N` amostras (canal L e depois R, cada um com `N` frames
 * do segmento) e a saída tem seis arrays no mesmo formato planar, na ordem do
 * modelo: `drums, bass, other, vocals, guitar, piano`.
 */
interface Infer : Closeable {
    fun infer(mixPlanar: FloatArray): Array<FloatArray>

    /** Threads intra-op efetivas; `0` quando o backend não informa. */
    val threads: Int get() = 0

    /** Cadeia de execution providers (ex.: `NNAPI,XNNPACK,CPU`). */
    val provider: String get() = "CPU"
}

/**
 * Fonte da mistura no disco: copia [count] frames a partir de [startFrame]
 * para [outL]/[outR] (um canal por buffer).
 *
 * Depois de `totalFrames` o leitor deve preencher com zeros; o último segmento
 * do overlap-add é sempre completado assim.
 */
fun interface MixReader {
    fun read(startFrame: Int, outL: FloatArray, outR: FloatArray, count: Int)
}

/**
 * Overlap-add em streaming sobre a mistura inteira.
 *
 * Para cada segmento de [SeparatorMath.SEGMENT] frames, avança
 * [SeparatorMath.STRIDE] e aplica a janela de [SeparatorMath.window]. As
 * contribuições ficam em buffers de cauda do tamanho de um segmento, e apenas
 * os frames que não receberão mais contribuições são normalizados pelo peso
 * acumulado e entregues a `onOutput`. A memória é constante (cauda de um
 * segmento por stem e canal), nunca proporcional à música.
 *
 * O último segmento é completado com zeros pela leitura, como na referência.
 * A borda esquerda da janela vale 0, então o frame 0 do resultado é 0.
 */
class SeparatorCore(
    private val totalFrames: Int,
    private val infer: Infer,
    private val readMix: MixReader,
    private val window: FloatArray = SeparatorMath.window(),
) {

    init {
        require(totalFrames >= 0) { "totalFrames deve ser >= 0" }
        require(window.size >= SeparatorMath.SEGMENT) { "janela menor que o segmento" }
    }

    /** Número de segmentos que [run] vai processar (no mínimo 1). */
    val chunkCount: Int = SeparatorMath.chunkCount(totalFrames)

    /**
     * Processa a mistura inteira, emitindo blocos fechados de cada stem.
     *
     * [onOutput] recebe o stem, o frame absoluto inicial, um buffer estéreo
     * intercalado (`[L0, R0, L1, R1, …]`, `2 * count` amostras) e a contagem
     * de frames. **O mesmo buffer é reutilizado entre chamadas**: consuma-o de
     * forma síncrona (copie se precisar guardá-lo).
     *
     * [onChunk] é chamado ao fim de cada segmento, com o índice do segmento
     * (base 0) e o total. [isCancelled] é consultado antes de cada segmento e
     * antes de emitir: ao cancelar, [run] lança [CancellationException] sem
     * emitir o bloco pendente.
     *
     * O [infer] não é fechado aqui; quem o criou é dono do ciclo de vida.
     */
    fun run(
        onOutput: (stem: Int, startFrame: Int, samples: FloatArray, count: Int) -> Unit,
        onChunk: (chunk: Int, chunks: Int) -> Unit = { _, _ -> },
        isCancelled: () -> Boolean = { false },
    ) {
        val left = FloatArray(SeparatorMath.SEGMENT)
        val right = FloatArray(SeparatorMath.SEGMENT)
        val planar = FloatArray(2 * SeparatorMath.SEGMENT)
        val tails = Array(STEM_COUNT) { Array(CHANNELS) { FloatArray(SeparatorMath.SEGMENT) } }
        val weights = FloatArray(SeparatorMath.SEGMENT)
        val block = FloatArray(2 * SeparatorMath.STRIDE)
        var emittedFrames = 0

        for (chunk in 0 until chunkCount) {
            if (isCancelled()) throw CancellationException("separação cancelada")

            val start = chunk * SeparatorMath.STRIDE
            val end = min(start + SeparatorMath.SEGMENT, totalFrames)
            val chunkFrames = end - start

            readMix.read(start, left, right, chunkFrames)
            // O leitor só escreve `chunkFrames`; o resto do segmento (zona de
            // padding do último bloco) precisa ser silêncio.
            Arrays.fill(left, chunkFrames, SeparatorMath.SEGMENT, 0f)
            Arrays.fill(right, chunkFrames, SeparatorMath.SEGMENT, 0f)
            System.arraycopy(left, 0, planar, 0, SeparatorMath.SEGMENT)
            System.arraycopy(right, 0, planar, SeparatorMath.SEGMENT, SeparatorMath.SEGMENT)

            val stems = infer.infer(planar)
            require(stems.size >= STEM_COUNT) { "infer devolveu ${stems.size} stems" }
            for (stem in 0 until STEM_COUNT) {
                val source = stems[stem]
                require(source.size >= 2 * SeparatorMath.SEGMENT) {
                    "stem $stem com ${source.size} amostras"
                }
                for (channel in 0 until CHANNELS) {
                    val tail = tails[stem][channel]
                    val offset = channel * SeparatorMath.SEGMENT
                    for (frame in 0 until chunkFrames) {
                        tail[frame] += source[offset + frame] * window[frame]
                    }
                }
            }
            for (frame in 0 until chunkFrames) {
                weights[frame] += window[frame]
            }

            if (isCancelled()) throw CancellationException("separação cancelada")

            // Frames antes deste ponto não recebem mais contribuição: o
            // próximo segmento começa exatamente em (chunk + 1) * STRIDE.
            val closeAt = min((chunk + 1) * SeparatorMath.STRIDE, totalFrames)
            val closeFrames = closeAt - emittedFrames

            for (stem in 0 until STEM_COUNT) {
                for (frame in 0 until closeFrames) {
                    val weight = weights[frame]
                    val scale = if (weight > EPSILON) 1f / weight else 1f / EPSILON
                    block[frame * 2] = tails[stem][0][frame] * scale
                    block[frame * 2 + 1] = tails[stem][1][frame] * scale
                }
                onOutput(stem, emittedFrames, block, closeFrames)
            }

            val keep = chunkFrames - closeFrames
            if (keep > 0) {
                for (stem in 0 until STEM_COUNT) {
                    for (channel in 0 until CHANNELS) {
                        val tail = tails[stem][channel]
                        System.arraycopy(tail, closeFrames, tail, 0, keep)
                        Arrays.fill(tail, keep, SeparatorMath.SEGMENT, 0f)
                    }
                }
                System.arraycopy(weights, closeFrames, weights, 0, keep)
            }
            Arrays.fill(weights, keep, SeparatorMath.SEGMENT, 0f)

            emittedFrames = closeAt
            onChunk(chunk, chunkCount)
        }
    }

    companion object {
        /** Stems do modelo, na ordem de `stems` `(1, 6, 2, N)`. */
        const val STEM_COUNT = 6

        /** Canais fixos do grafo (estéreo). */
        const val CHANNELS = 2

        /** Piso do peso na normalização, igual ao `np.maximum(weight, 1e-8)` da referência. */
        private const val EPSILON = 1e-8f
    }
}
