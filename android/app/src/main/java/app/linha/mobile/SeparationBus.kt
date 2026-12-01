package app.linha.mobile

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Evento da separação publicado pelo [SeparationService] e consumido pelo
 * [LinhaSeparatorPlugin].
 *
 * O serviço roda fora da WebView (e sobrevive a ela); o plugin coleta o fluxo
 * até ver `Done`/`Error` da sessão que pediu. [Progress] é informativo: a
 * última etapa, o trecho atual e o tempo decorrido.
 */
sealed interface SeparationEvent {

    /** Sessão dona do evento. */
    val sessionId: String

    /** Progresso de etapa; `chunk` é 1-based quando há trechos. */
    data class Progress(
        override val sessionId: String,
        val stage: String,
        val chunk: Int,
        val chunks: Int,
        val elapsedSec: Double,
    ) : SeparationEvent

    /** Fim bem-sucedido: stems relativos a `filesDir` → caminho. */
    data class Done(
        override val sessionId: String,
        val stems: Map<String, String>,
        val elapsedSec: Double,
        /** Threads intra-op efetivas da sessão ONNX. */
        val threads: Int,
        /** Cadeia de EPs aceita (ex.: `NNAPI,XNNPACK,CPU`). */
        val provider: String,
    ) : SeparationEvent

    /** Fim com falha (ou cancelamento); a mensagem já vem pronta para a UI. */
    data class Error(
        override val sessionId: String,
        val message: String,
    ) : SeparationEvent
}

/**
 * Último evento da separação no processo.
 *
 * `StateFlow` guarda o valor atual, então quem chega depois ainda vê o último
 * evento — necessário quando a WebView é recriada com o serviço já em curso.
 * O plugin limpa antes de iniciar uma nova execução para não confundir um
 * `Done` antigo com o resultado novo.
 */
object SeparationBus {

    private val mutable = MutableStateFlow<SeparationEvent?>(null)

    /** Fluxo do último evento (começa em `null`). */
    val events: StateFlow<SeparationEvent?> = mutable.asStateFlow()

    /** Publica [event] como o último evento. */
    fun publish(event: SeparationEvent) {
        mutable.value = event
    }

    /** Descarta o evento anterior (início de uma nova execução). */
    fun reset() {
        mutable.value = null
    }
}
