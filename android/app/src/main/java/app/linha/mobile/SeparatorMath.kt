package app.linha.mobile

/**
 * Constantes e janela do chunking de separação.
 *
 * O grafo ONNX tem forma fixa: entrada `mix` `(1, 2, [SEGMENT])` e saída
 * `stems` `(1, 6, 2, [SEGMENT])` float32 a [SAMPLE_RATE]. Áudio maior que
 * [SEGMENT] é processado em blocos com sobreposição de 25% ([OVERLAP]) e passo
 * [STRIDE], exatamente como a referência `demucs-onnx` faz.
 *
 * A janela é o trapézio da referência: rampa linear de [OVERLAP] amostras nas
 * pontas (`linspace(0, 1, overlap)` e sua reversão) e 1 no miolo. Não é o
 * triângulo de largura total do `apply.py` original do Demucs.
 */
object SeparatorMath {

    /** Taxa de amostragem nativa do modelo. */
    const val SAMPLE_RATE = 44_100

    /** Frames de um segmento de inferência (7,8 s a 44,1 kHz). */
    const val SEGMENT = 343_980

    /** Frames de sobreposição entre segmentos: 25% de [SEGMENT]. */
    const val OVERLAP = 85_995

    /** Distância entre inícios de segmentos consecutivos: [SEGMENT] - [OVERLAP]. */
    const val STRIDE = 257_985

    /**
     * Número de segmentos necessários para [totalFrames], no mínimo 1.
     *
     * É o `(total_len + stride - 1) // stride` da referência, mas com piso 1
     * para que uma faixa vazia ainda produza um WAV (vazio) em vez de quebrar
     * o fluxo do chamador.
     */
    fun chunkCount(totalFrames: Int): Int {
        require(totalFrames >= 0) { "totalFrames deve ser >= 0" }
        if (totalFrames == 0) return 1
        return (totalFrames + STRIDE - 1) / STRIDE
    }

    /**
     * Janela de overlap-add de [n] amostras com rampas de [overlap] nas pontas.
     *
     * Com `overlap > 0`: `w[0] == w[n - 1] == 0`, `w[overlap - 1] ==
     * w[n - overlap] == 1` e o miolo vale 1. Janelas adjacentes, deslocadas de
     * `n - overlap`, somam 1 na região de sobreposição. Com `overlap == 0` a
     * janela é toda 1.
     */
    fun window(n: Int = SEGMENT, overlap: Int = OVERLAP): FloatArray {
        require(n > 0) { "n deve ser positivo" }
        require(overlap >= 0 && overlap * 2 <= n) { "overlap deve caber em n" }

        val w = FloatArray(n) { 1f }
        if (overlap == 0) return w

        // linspace(0, 1, overlap) inclusive; com uma única amostra, vale 0.
        val denominator = (overlap - 1).toFloat()
        for (i in 0 until overlap) {
            val value = if (overlap == 1) 0f else i / denominator
            w[i] = value
            w[n - 1 - i] = value
        }
        return w
    }
}
