package app.linha.mobile

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import org.json.JSONObject

/**
 * Estado que o nativo grava em `sessions/<id>/native-state.json`.
 *
 * O dono do arquivo é o nativo (e do `session.json`, o JS). O JS reconcilia os
 * dois na abertura da sessão: se a WebView morreu no meio, este arquivo ainda
 * diz se a separação segue viva, terminou ou falhou.
 */
data class NativeState(
    val state: String,
    val error: String?,
    val updatedAt: Long,
)

/**
 * Leitura e escrita atômica de `native-state.json`.
 *
 * `write` grava em `native-state.json.tmp`, sincroniza e renomeia para o nome
 * final dentro da mesma pasta: uma morte de processo deixa o estado antigo
 * intacto, nunca um JSON pela metade. `read` devolve `null` para arquivo
 * ausente, ilegível ou com JSON inválido — o chamador trata como "sem estado".
 */
object SessionStateStore {

    /** Nome do arquivo de estado dentro da sessão. */
    const val FILE_NAME = "native-state.json"

    /** Arquivo de passagem usado pelo write atômico. */
    const val TEMP_FILE_NAME = "native-state.json.tmp"

    /** Estados que o arquivo pode carregar. */
    private val STATES = setOf("idle", "running", "done", "error")

    /**
     * Grava `{state, error?, updatedAt}` em [dir], criando a pasta se preciso.
     * [error] só entra no JSON quando não é nulo.
     */
    fun write(dir: File, state: String, error: String? = null): NativeState {
        require(state in STATES) { "estado inválido: $state" }
        dir.mkdirs()

        val updatedAt = System.currentTimeMillis()
        val json = JSONObject()
            .put("state", state)
            .put("updatedAt", updatedAt)
        if (error != null) json.put("error", error)

        val target = File(dir, FILE_NAME)
        val temp = File(dir, TEMP_FILE_NAME)
        try {
            FileOutputStream(temp).use { stream ->
                stream.write(json.toString().toByteArray(Charsets.UTF_8))
                stream.flush()
                stream.fd.sync()
            }
            atomicRename(temp, target)
        } finally {
            temp.delete()
        }
        return NativeState(state, error, updatedAt)
    }

    /** Lê `native-state.json`; `null` quando ausente, inválido ou desconhecido. */
    fun read(dir: File): NativeState? {
        val file = File(dir, FILE_NAME)
        if (!file.isFile) return null
        return try {
            val json = JSONObject(file.readText(Charsets.UTF_8))
            val state = json.optString("state", "")
            if (state !in STATES) return null
            val error = if (json.has("error") && !json.isNull("error")) {
                json.optString("error")
            } else {
                null
            }
            NativeState(
                state = state,
                error = error,
                updatedAt = json.optLong("updatedAt", 0L),
            )
        } catch (_: Exception) {
            // JSON corrompido, arquivo apagado na corrida, bytes inválidos.
            null
        }
    }

    /**
     * Reescreve como `error` todo `running` que não pertence a uma separação
     * viva deste processo e apaga o que a execução interrompida deixou.
     *
     * Chamado na carga do plugin: um processo morto no meio deixa `running` no
     * disco, mas [SeparationRuntime] desta instância não conhece a sessão. Os
     * WAVs parciais, o `peaks.json` e os PCMs temporários do motor não tiveram
     * como ser limpos no `finally`, então a limpeza acontece aqui.
     */
    fun recoverInterrupted(sessionsDir: File, message: String = INTERRUPTED_MESSAGE) {
        val sessions = sessionsDir.listFiles() ?: return
        for (session in sessions) {
            if (!session.isDirectory) continue
            val state = read(session) ?: continue
            if (state.state != "running") continue
            if (SeparationRuntime.isRunning(session.name)) continue
            deleteInterruptedArtifacts(session)
            write(session, "error", message)
        }
    }

    /** Apaga stems parciais, `peaks.json` e os PCMs temporários da sessão. */
    private fun deleteInterruptedArtifacts(sessionDir: File) {
        File(sessionDir, SeparationEngine.STEMS_DIR).listFiles()?.forEach { it.delete() }
        File(sessionDir, SeparationEngine.PEAKS_FILE).delete()
        val tmp = File(sessionDir, SeparationEngine.TMP_DIR)
        tmp.listFiles()?.forEach { it.delete() }
        tmp.delete()
    }

    /** Mensagem gravada quando um `running` órfão é encontrado. */
    const val INTERRUPTED_MESSAGE = "Separação interrompida"

    private fun atomicRename(from: File, to: File) {
        try {
            Files.move(
                from.toPath(),
                to.toPath(),
                StandardCopyOption.REPLACE_EXISTING,
                StandardCopyOption.ATOMIC_MOVE,
            )
        } catch (_: AtomicMoveNotSupportedException) {
            Files.move(from.toPath(), to.toPath(), StandardCopyOption.REPLACE_EXISTING)
        } catch (e: IOException) {
            if (to.exists() && !to.delete()) throw e
            if (!from.renameTo(to)) throw e
        }
    }
}

/**
 * Quem está separando neste processo, se alguém está.
 *
 * O plugin confere antes de iniciar o serviço (mesma sessão → só espera;
 * outra → `busy`) e o serviço limpa no `finally`. Um `running` no disco sem
 * sessão aqui é estado órfão de um processo que morreu.
 */
object SeparationRuntime {

    /** Sessão em execução agora, ou `null`. */
    @Volatile
    var runningSessionId: String? = null
        private set

    /** true quando [sessionId] é a separação viva deste processo. */
    fun isRunning(sessionId: String): Boolean = runningSessionId == sessionId

    /**
     * Reserva a execução para [sessionId]: true se estava livre ou já era dele.
     * Devolve false quando outra sessão está separando.
     */
    @Synchronized
    fun claim(sessionId: String): Boolean {
        val current = runningSessionId
        if (current == null) {
            runningSessionId = sessionId
            return true
        }
        return current == sessionId
    }

    /** Libera [sessionId]; sem argumento, limpa incondicionalmente (testes). */
    @Synchronized
    fun clear(sessionId: String? = null) {
        if (sessionId == null || runningSessionId == sessionId) runningSessionId = null
    }
}
