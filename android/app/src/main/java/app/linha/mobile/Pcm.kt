package app.linha.mobile

/**
 * Conversões entre PCM16 (`Short`) e PCM float normalizado em `[-1, 1)`.
 *
 * A escala é 32768 (2^15), o que preserva o valor de uma amostra de 16 bits
 * sem deslocamento: `shortToFloat(16384) = 0.5` e o caminho inverso devolve
 * 16384. Amostras float fora de faixa são limitadas em `[-32768, 32767]`,
 * porque 32768 não cabe em um `Short` com sinal.
 */
object Pcm {

    /** Converte uma amostra PCM16 em float normalizado (divisão exata por 32768). */
    fun shortToFloat(value: Short): Float = value / 32768f

    /** Converte um float normalizado em PCM16, com saturação nos extremos. */
    fun floatToShort(value: Float): Short {
        val scaled = value * 32768f
        return when {
            scaled <= Short.MIN_VALUE.toFloat() -> Short.MIN_VALUE
            scaled >= Short.MAX_VALUE.toFloat() -> Short.MAX_VALUE
            else -> scaled.toInt().toShort()
        }
    }

    /**
     * Duplica o canal de um buffer mono, produzindo um buffer estéreo
     * intercalado: `[1, -1]` vira `[1, 1, -1, -1]`.
     */
    fun upmixMono(input: ShortArray): ShortArray {
        val output = ShortArray(input.size * 2)
        for (i in input.indices) {
            val sample = input[i]
            output[i * 2] = sample
            output[i * 2 + 1] = sample
        }
        return output
    }

    /**
     * Separa um buffer intercalado em um buffer por canal.
     *
     * `deinterleave([L0, R0, L1, R1], 2) = [[L0, L1], [R0, R1]]`. Amostras que
     * sobram de um frame incompleto no fim são ignoradas.
     */
    fun deinterleave(input: ShortArray, channels: Int): Array<ShortArray> {
        require(channels > 0) { "channels deve ser positivo" }
        val frames = input.size / channels
        return Array(channels) { channel ->
            ShortArray(frames) { frame -> input[frame * channels + channel] }
        }
    }
}
