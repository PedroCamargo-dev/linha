package app.linha.mobile

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Reamostrador de PCM16 intercalado com filtro FIR de janela Kaiser.
 *
 * O filtro é um sinc janelado de [taps] coeficientes, corte em `0,9 ×` a menor
 * das duas frequências de Nyquist e janela Kaiser com `β = 8,6`. Os pesos de
 * cada fase fracionária são pré-calculados em [PHASES] subdivisões, então o
 * laço de processamento é apenas um produto escalar de 32 amostras.
 *
 * O estado é incremental: [process] acumula os blocos recebidos, emite apenas
 * os frames que já têm suporte completo do filtro e descarta a história que não
 * é mais necessária. A memória é proporcional a [taps], nunca ao áudio inteiro.
 * Ao final, [flush] completa a cauda com zeros e limita a saída ao número
 * esperado de frames (`ceil(framesDeEntrada × toRate / fromRate)`).
 *
 * Contrato de saída pequena: se `output` não couber tudo, [process] emite o que
 * cabe e guarda o resto como backlog — **o bloco já foi consumido**. Nunca
 * repita `process` com o mesmo `input`/`count` para "tentar de novo": isso
 * duplicaria o áudio. Use [pendingFrames] para dimensionar o buffer e
 * [drain] para esvaziar o backlog sem reanexar a entrada.
 */
class StreamingResampler(
    private val fromRate: Int,
    private val toRate: Int,
    private val channels: Int,
    private val taps: Int = 32,
) {

    init {
        require(fromRate > 0) { "fromRate deve ser positivo" }
        require(toRate > 0) { "toRate deve ser positivo" }
        require(channels > 0) { "channels deve ser positivo" }
        require(taps >= 4 && taps % 2 == 0) { "taps deve ser par e >= 4" }
    }

    /** Fator de conversão de frames de entrada para frames de saída. */
    private val ratio = toRate.toDouble() / fromRate.toDouble()

    /** Corte em ciclos por amostra de entrada: 0,9 da menor das duas Nyquists. */
    private val cutoff = 0.45 * min(1.0, ratio)

    /** Metade do suporte do filtro, em amostras de entrada. */
    private val half = taps / 2

    /** Pesos de todas as fases fracionárias, já normalizados para ganho unitário. */
    private val phases: Array<DoubleArray> = buildPhases()

    /** História por canal; cada buffer guarda [framesInBuffer] frames a partir de [head]. */
    private val buffers = Array(channels) { DoubleArray(maxOf(taps * 8, 2_048)) }

    /** Posição de escrita dentro de cada buffer (frames já descartados à esquerda). */
    private var head = 0

    /** Frames válidos em cada buffer. */
    private var framesInBuffer = 0

    /** Índice absoluto (no fluxo) do frame guardado em `buffers[c][head]`. */
    private var streamStart = 0L

    /** Frames reais recebidos por [process] (a cauda de zeros de [flush] não conta). */
    private var realFrames = 0L

    /** Frames já emitidos. */
    private var totalOut = 0L

    init {
        // Prefixo virtual de zeros: a primeira saída (t = 0) precisa de história.
        framesInBuffer = half
    }

    /**
     * Frames de saída já prontos e ainda não escritos (backlog).
     *
     * Útil para dimensionar o buffer de [drain]. Depois de [flush], o que falta
     * é completado chamando [flush] novamente (não [drain]).
     */
    val pendingFrames: Int
        get() {
            if (!canEmitAt(totalOut)) return 0
            // canEmitAt é monotônica (verdadeiro e depois falso): busca binária.
            var low = 0L
            var high = ((framesInBuffer + 2 * taps) * ratio).toLong() + 2
            while (low + 1 < high) {
                val middle = (low + high) / 2
                if (canEmitAt(totalOut + middle)) low = middle else high = middle
            }
            return (low + 1).toInt()
        }

    /**
     * Consome [count] amostras de [input] (intercaladas, `count / channels`
     * frames) e escreve até `output.size` amostras intercaladas em [output].
     *
     * Retorna quantas amostras foram escritas a partir de `output[0]`. O bloco
     * de entrada é consumido por inteiro, mesmo que a saída não caiba: o que
     * não coube fica no backlog. Para esvaziá-lo, chame [drain] com um buffer
     * maior — **não** repita esta chamada com o mesmo [input], isso duplicaria
     * o áudio. Consulte [pendingFrames] para saber quantos frames faltam.
     */
    fun process(input: ShortArray, count: Int, output: ShortArray): Int {
        require(count >= 0 && count <= input.size) { "count fora de input" }
        require(count % channels == 0) { "count deve ser múltiplo de channels" }
        append(input, count)
        return drain(output)
    }

    /**
     * Esvazia o backlog de saída sem consumir nova entrada.
     *
     * Escreve até `output.size` amostras intercaladas e devolve quantas foram
     * escritas. É a forma segura de recuperar o que [process] não coube em
     * `output`: chamar [process] com `count = 0` é equivalente a chamar [drain].
     * Depois de [flush], termine a cauda chamando [flush] novamente.
     */
    fun drain(output: ShortArray): Int {
        var written = 0
        while (written + channels <= output.size && canEmit()) {
            emit(output, written)
            written += channels
        }
        trim()
        return written
    }

    /**
     * Completa a cauda com zeros e devolve as últimas amostras intercaladas.
     *
     * Emite no máximo `ceil(framesDeEntrada × toRate / fromRate)` frames no
     * total; frames além disso são descartados.
     */
    fun flush(output: ShortArray): Int {
        val target = ceil(realFrames * ratio).toLong()
        if (totalOut >= target) return 0

        appendZeros(taps)

        var written = 0
        while (written + channels <= output.size && totalOut < target && canEmit()) {
            emit(output, written)
            written += channels
        }
        return written
    }

    /** Verifica se o próximo frame de saída já tem [taps] amostras disponíveis. */
    private fun canEmit(): Boolean = canEmitAt(totalOut)

    /** Versão de [canEmit] para o frame de saída [out] (usada por [pendingFrames]). */
    private fun canEmitAt(out: Long): Boolean {
        val base = floor(half + out / ratio).toLong() - half + 1
        return base >= streamStart && base + taps <= streamStart + framesInBuffer
    }

    /** Índice absoluto no fluxo da primeira amostra que forma o próximo frame. */
    private fun baseIndex(): Long {
        val position = half + totalOut / ratio
        return floor(position).toLong() - half + 1
    }

    /** Escreve um frame intercalado em `output[at]` usando os pesos da fase atual. */
    private fun emit(output: ShortArray, at: Int) {
        val position = half + totalOut / ratio
        val fractional = position - floor(position)
        // Trunca para a fase mais próxima abaixo; 511 evita o índice 512 no fim.
        val index = min((fractional * PHASES).toInt(), PHASES - 1)
        val weights = phases[index]
        val start = head + (baseIndex() - streamStart).toInt()

        for (channel in 0 until channels) {
            val buffer = buffers[channel]
            var accumulator = 0.0
            for (tap in 0 until taps) {
                accumulator += buffer[start + tap] * weights[tap]
            }
            output[at + channel] = Pcm.floatToShort((accumulator / 32768.0).toFloat())
        }
        totalOut++
    }

    /** Acrescenta frames reais de [input]. */
    private fun append(input: ShortArray, count: Int) {
        val frames = count / channels
        if (frames == 0) return
        ensureCapacity(frames)

        val base = head + framesInBuffer
        for (frame in 0 until frames) {
            val sampleBase = frame * channels
            for (channel in 0 until channels) {
                buffers[channel][base + frame] = input[sampleBase + channel].toDouble()
            }
        }
        framesInBuffer += frames
        realFrames += frames
    }

    /** Acrescenta [frames] frames de silêncio (usado por [flush]). */
    private fun appendZeros(frames: Int) {
        ensureCapacity(frames)
        val base = head + framesInBuffer
        for (channel in 0 until channels) {
            buffers[channel].fill(0.0, base, base + frames)
        }
        framesInBuffer += frames
    }

    /** Descarta a história que nenhum frame futuro pode alcançar. */
    private fun trim() {
        val keepFrom = floor(half + totalOut / ratio).toLong() - half
        var drop = (keepFrom - streamStart).toInt()
        if (drop <= 0) return
        if (drop > framesInBuffer) drop = framesInBuffer

        head += drop
        framesInBuffer -= drop
        streamStart += drop

        if (head > 8_192 && head > framesInBuffer) compact()
    }

    /** Move a história restante para o começo dos buffers. */
    private fun compact() {
        for (channel in 0 until channels) {
            System.arraycopy(buffers[channel], head, buffers[channel], 0, framesInBuffer)
        }
        head = 0
    }

    /** Garante espaço para mais [frames] frames, compactando e/ou crescendo. */
    private fun ensureCapacity(frames: Int) {
        if (head + framesInBuffer + frames <= buffers[0].size) return

        if (head > 0) {
            compact()
            if (framesInBuffer + frames <= buffers[0].size) return
        }

        var size = buffers[0].size
        while (size < framesInBuffer + frames) size *= 2
        for (channel in 0 until channels) {
            buffers[channel] = buffers[channel].copyOf(size)
        }
    }

    /** Pré-calcula os [taps] pesos de cada fase, normalizados para DC unitário. */
    private fun buildPhases(): Array<DoubleArray> {
        val beta = 8.6
        val denominator = besselI0(beta)
        val table = Array(PHASES) { phase ->
            val fractional = phase.toDouble() / PHASES
            val weights = DoubleArray(taps)
            var sum = 0.0
            for (tap in 0 until taps) {
                val distance = fractional + (half - 1) - tap
                weights[tap] = kernel(distance, cutoff, beta, denominator)
                sum += weights[tap]
            }
            if (abs(sum) < 1e-12) {
                weights.fill(1.0 / taps)
            } else {
                for (tap in 0 until taps) weights[tap] /= sum
            }
            weights
        }
        return table
    }

    /** Sinc janelado em uma distância de [distance] amostras de entrada. */
    private fun kernel(
        distance: Double,
        cutoff: Double,
        beta: Double,
        denominator: Double,
    ): Double {
        val radius = distance / half
        if (abs(radius) >= 1.0) return 0.0

        val argument = 2.0 * cutoff * distance
        val sinc =
            if (abs(argument) < 1e-9) {
                1.0
            } else {
                sin(PI * argument) / (PI * argument)
            }
        val window = besselI0(beta * sqrt(1.0 - radius * radius)) / denominator
        return 2.0 * cutoff * sinc * window
    }

    /** Função de Bessel modificada de primeira espécie, ordem zero (série). */
    private fun besselI0(value: Double): Double {
        var sum = 1.0
        var term = 1.0
        val squared = value * value / 4.0
        var order = 0
        while (order < 64) {
            order++
            term *= squared / (order * order)
            sum += term
            if (term < 1e-12 * sum) break
        }
        return sum
    }

    companion object {
        /** Subdivisões por amostra do atraso fracionário (erro máximo de 1/512 amostra). */
        const val PHASES = 512
    }
}
