package app.linha.mobile

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File
import java.net.URL
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

/** Plugin Capacitor `LinhaSeparator`. */
@CapacitorPlugin(name = "LinhaSeparator")
class LinhaSeparatorPlugin : Plugin() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val cancelRequested = AtomicBoolean(false)
    private val notificationRequested = AtomicBoolean(false)

    @Volatile
    private var downloadJob: Job? = null

    private val repository: ModelRepository
        get() = ModelRepository(File(context.filesDir, "models"))

    private val sessionsDir: File
        get() = File(context.filesDir, "sessions")

    /**
     * Ao carregar, converte todo `native-state.json` em `running` que não
     * pertence a este processo em `error` ("Separação interrompida") e passa a
     * repassar o progresso do serviço para o JS.
     */
    override fun load() {
        super.load()
        try {
            SessionStateStore.recoverInterrupted(sessionsDir)
        } catch (_: Exception) {
            // Sem acesso às sessões agora; a próxima carga tenta de novo.
        }
        scope.launch {
            SeparationBus.events.filterNotNull().collect { event ->
                if (event is SeparationEvent.Progress) {
                    val data = JSObject()
                    data.put("sessionId", event.sessionId)
                    data.put("stage", event.stage)
                    data.put("chunk", event.chunk)
                    data.put("chunks", event.chunks)
                    data.put("elapsedSec", event.elapsedSec)
                    notifyListeners("progress", data)
                }
            }
        }
    }

    /** `deviceInfo`: RAM total, flag low-RAM, núcleos e espaço livre. */
    @PluginMethod
    fun deviceInfo(call: PluginCall) {
        val info = DeviceInfo.read(context)
        val result = JSObject()
        result.put("totalRamBytes", info.totalRamBytes)
        result.put("isLowRam", info.isLowRam)
        result.put("cores", info.cores)
        result.put("freeBytes", info.freeBytes)
        call.resolve(result)
    }

    /** `modelStatus`: status do modelo em `files/models`. */
    @PluginMethod
    fun modelStatus(call: PluginCall) {
        val info = repository.status()
        val result = JSObject()
        result.put("present", info.present)
        result.put("bytes", info.bytes)
        result.put("version", info.version)
        call.resolve(result)
    }

    /**
     * `importAudio`: sonda a duração/taxa, aplica [ImportPolicy] e copia o
     * arquivo escolhido para `files/sessions/<id>/source.<ext>`.
     * Resolve `{path, durationSec, sampleRate}` com `path` absoluto.
     */
    @PluginMethod
    fun importAudio(call: PluginCall) {
        val uri = call.getString("uri")
        val name = call.getString("name") ?: ""
        // Mesma validação estrita de `separate`/`renderMix`: o id vira caminho
        // de pasta, então `..` ou `/` não podem passar pela fronteira do plugin.
        val sessionId = validSessionId(call.getString("sessionId"))

        if (uri.isNullOrBlank() || sessionId == null) {
            call.reject("Parâmetros ausentes ou sessão inválida: uri e sessionId", "ERR_IMPORT_ARGS")
            return
        }

        val importer = AudioImporter(context, File(context.filesDir, "sessions"))
        scope.launch {
            try {
                val imported = importer.importAudio(uri, name, sessionId)
                val result = JSObject()
                result.put("path", imported.path.absolutePath)
                result.put("durationSec", imported.durationSec)
                result.put("sampleRate", imported.sampleRate)
                call.resolve(result)
            } catch (e: ImportBlockedException) {
                val code = when (e.decision.reason) {
                    ImportReason.DURATION -> "ERR_BLOCKED_DURATION"
                    ImportReason.SPACE -> "ERR_BLOCKED_SPACE"
                    else -> "ERR_BLOCKED"
                }
                call.reject(e.message ?: "Importação recusada", code)
            } catch (e: UnsupportedAudioException) {
                call.reject(e.message ?: "Formato de áudio não suportado", "ERR_UNSUPPORTED_AUDIO")
            } catch (e: Exception) {
                call.reject(e.message ?: "Falha ao importar o áudio", "ERR_IMPORT")
            }
        }
    }

    /**
     * `downloadModel`: baixa o modelo para `files/models`, retomando um `.part` existente.
     * Emite `downloadProgress {received,total}` e resolve `{path, bytes}`.
     */
    @PluginMethod
    fun downloadModel(call: PluginCall) {
        if (downloadJob?.isActive == true) {
            call.reject("Download já em andamento")
            return
        }

        val repo = repository
        // Um `.part` já ocupa espaço: só é preciso baixar o restante, mantendo
        // a reserva mínima livre para o fim do download.
        val partBytes = if (repo.partFile.isFile) repo.partFile.length() else 0L
        val usable = context.filesDir.usableSpace + partBytes
        val required = MODEL_BYTES + MODEL_MIN_FREE_BYTES
        if (usable < required) {
            call.reject(
                "Espaço insuficiente: são necessários ${required / 1_000_000} MB livres, " +
                    "há ${usable / 1_000_000} MB",
            )
            return
        }

        cancelRequested.set(false)
        downloadJob = scope.launch {
            try {
                repo.file.parentFile?.mkdirs()

                // Feedback imediato de retomada: anuncia o que já está no `.part`.
                if (partBytes in 1 until MODEL_BYTES) {
                    val initial = JSObject()
                    initial.put("received", partBytes)
                    initial.put("total", MODEL_BYTES)
                    notifyListeners("downloadProgress", initial)
                }

                val file = ModelDownloader.download(
                    url = URL(MODEL_URL),
                    target = repo.file,
                    expectedSha256 = MODEL_SHA256,
                    onProgress = { received, total ->
                        val event = JSObject()
                        event.put("received", received)
                        event.put("total", total)
                        notifyListeners("downloadProgress", event)
                    },
                    isCancelled = { cancelRequested.get() },
                )
                val result = JSObject()
                result.put("path", file.absolutePath)
                result.put("bytes", file.length())
                call.resolve(result)
            } catch (e: Exception) {
                if (cancelRequested.get()) {
                    call.reject("Download cancelado", e)
                } else {
                    call.reject(e.message ?: "Falha no download", e)
                }
            } finally {
                downloadJob = null
            }
        }
    }

    /** `cancelDownload`: pede ao downloader que pare no próximo chunk e preserve o `.part`. */
    @PluginMethod
    fun cancelDownload(call: PluginCall) {
        cancelRequested.set(true)
        call.resolve()
    }

    /** `deleteModel`: apaga o modelo final e qualquer `.part`. */
    @PluginMethod
    fun deleteModel(call: PluginCall) {
        if (downloadJob?.isActive == true) {
            call.reject("Download em andamento")
            return
        }
        scope.launch {
            try {
                repository.delete()
                call.resolve()
            } catch (e: Exception) {
                call.reject(e.message ?: "Falha ao apagar o modelo", e)
            }
        }
    }

    /**
     * `separate`: inicia (ou acompanha) a separação da sessão no serviço em
     * primeiro plano. Resolve `{stems: {stem: caminho relativo}, elapsedSec,
     * threads, provider}` quando o serviço publica `Done` e rejeita no `Error`.
     * Com a mesma sessão já em execução, apenas espera; com outra, rejeita
     * `busy`.
     */
    @PluginMethod
    fun separate(call: PluginCall) {
        val sessionId = validSessionId(call.getString("sessionId"))
        if (sessionId == null) {
            call.reject("Sessão inválida", "ERR_ARGS")
            return
        }

        val threads = call.getInt("threads") ?: OnnxInfer.DEFAULT_THREADS
        if (threads < 1) {
            call.reject("threads deve ser >= 1", "ERR_ARGS")
            return
        }

        if (!File(sessionsDir, sessionId).isDirectory) {
            call.reject("Sessão não encontrada", "ERR_SESSION")
            return
        }
        if (!repository.status().present) {
            call.reject("Modelo ainda não baixado", "ERR_MODEL")
            return
        }

        val alreadyRunning = SeparationRuntime.isRunning(sessionId)
        if (!alreadyRunning && SeparationRuntime.runningSessionId != null) {
            call.reject("Outra separação em andamento", "busy")
            return
        }

        if (!alreadyRunning) {
            // Reserva antes de iniciar: duas chamadas simultâneas não podem
            // disparar dois serviços para sessões diferentes.
            if (!SeparationRuntime.claim(sessionId)) {
                call.reject("Outra separação em andamento", "busy")
                return
            }
            requestNotificationPermission()
            try {
                SeparationBus.reset()
                SeparationService.start(context, sessionId, threads)
            } catch (error: Exception) {
                SeparationRuntime.clear(sessionId)
                call.reject(
                    error.message ?: "Não foi possível iniciar a separação",
                    "ERR_START",
                )
                return
            }
        }

        call.setKeepAlive(true)
        scope.launch { awaitSeparation(call, sessionId) }
    }

    /** `cancelSeparation`: pede ao serviço para parar e apagar os parciais. */
    @PluginMethod
    fun cancelSeparation(call: PluginCall) {
        if (SeparationRuntime.runningSessionId != null) {
            SeparationService.cancel(context)
        }
        call.resolve()
    }

    /** `sessionState`: estado nativo da sessão + se ela está separando agora. */
    @PluginMethod
    fun sessionState(call: PluginCall) {
        val sessionId = validSessionId(call.getString("sessionId"))
        if (sessionId == null) {
            call.reject("Sessão inválida", "ERR_ARGS")
            return
        }

        val state = SessionStateStore.read(File(sessionsDir, sessionId))
        val result = JSObject()
        result.put("state", state?.state ?: "idle")
        state?.error?.let { result.put("error", it) }
        result.put("running", SeparationRuntime.isRunning(sessionId))
        call.resolve(result)
    }

    /**
     * `renderMix`: soma os seis stems da sessão em `sessions/<id>/mix.wav` com
     * ganho, mute, solo e pan. Resolve `{path}` relativo a `filesDir`.
     */
    @PluginMethod
    fun renderMix(call: PluginCall) {
        val sessionId = validSessionId(call.getString("sessionId"))
        if (sessionId == null) {
            call.reject("Sessão inválida", "ERR_ARGS")
            return
        }

        val sessionDir = File(sessionsDir, sessionId)
        if (!sessionDir.isDirectory) {
            call.reject("Sessão não encontrada", "ERR_SESSION")
            return
        }

        val stems = LinkedHashMap<String, File>()
        val missing = mutableListOf<String>()
        for (name in SeparationEngine.STEM_NAMES) {
            val file = File(File(sessionDir, SeparationEngine.STEMS_DIR), "$name.wav")
            if (file.isFile) stems[name] = file else missing.add(name)
        }
        if (missing.isNotEmpty()) {
            call.reject("Stems ausentes: ${missing.joinToString()}", "ERR_STEMS")
            return
        }

        val gains = readFloatMap(call.getObject("gains"))
        val mutes = readBooleanMap(call.getObject("mutes"))
        val solos = readBooleanMap(call.getObject("solos"))
        val pans = readFloatMap(call.getObject("pans"))
        val out = File(sessionDir, MIX_FILE)

        scope.launch {
            try {
                MixRenderer.render(stems, out, gains, mutes, solos, pans)
                val result = JSObject()
                result.put("path", "sessions/$sessionId/$MIX_FILE")
                call.resolve(result)
            } catch (e: Exception) {
                call.reject(e.message ?: "Falha ao renderizar o mix", "ERR_RENDER")
            }
        }
    }

    /** Espera o evento final da sessão e responde à chamada `separate`. */
    private suspend fun awaitSeparation(call: PluginCall, sessionId: String) {
        try {
            val event = SeparationBus.events.filterNotNull().first { event ->
                event.sessionId == sessionId &&
                    (event is SeparationEvent.Done || event is SeparationEvent.Error)
            }
            call.setKeepAlive(false)
            when (event) {
                is SeparationEvent.Done -> {
                    val stems = JSObject()
                    for ((name, path) in event.stems) stems.put(name, path)
                    val result = JSObject()
                    result.put("stems", stems)
                    result.put("elapsedSec", event.elapsedSec)
                    result.put("threads", event.threads)
                    result.put("provider", event.provider)
                    call.resolve(result)
                }

                is SeparationEvent.Error -> {
                    if (event.message == SeparationService.CANCELLED_MESSAGE) {
                        call.reject(event.message, "ERR_CANCELLED")
                    } else {
                        call.reject(event.message, "ERR_SEPARATION")
                    }
                }

                else -> call.reject("Falha na separação", "ERR_SEPARATION")
            }
        } catch (error: Exception) {
            call.setKeepAlive(false)
            call.reject(error.message ?: "Falha na separação", "ERR_SEPARATION")
        }
    }

    /**
     * No Android 13+ pede `POST_NOTIFICATIONS` antes do primeiro início. A
     * resposta não é aguardada: negar só esconde o progresso na gaveta, a
     * separação continua.
     */
    private fun requestNotificationPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        val granted = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.POST_NOTIFICATIONS,
        ) == PackageManager.PERMISSION_GRANTED
        if (granted) return
        if (!notificationRequested.compareAndSet(false, true)) return
        val host = activity ?: return
        ActivityCompat.requestPermissions(
            host,
            arrayOf(Manifest.permission.POST_NOTIFICATIONS),
            NOTIFICATION_REQUEST_CODE,
        )
    }

    /** Id de sessão estrito: nada de `..` ou caminho saindo de `sessions/`. */
    private fun validSessionId(value: String?): String? =
        value?.takeIf { SESSION_ID.matches(it) }

    /** Lê um mapa `stem -> número` de um `JSObject`, ignorando valores inválidos. */
    private fun readFloatMap(source: JSObject?): Map<String, Float> {
        if (source == null) return emptyMap()
        val values = mutableMapOf<String, Float>()
        val keys = source.keys()
        while (keys.hasNext()) {
            val key = keys.next()
            val value = source.optDouble(key, Double.NaN)
            if (value.isFinite()) values[key] = value.toFloat()
        }
        return values
    }

    /** Lê um mapa `stem -> booleano` de um `JSObject`, ignorando valores inválidos. */
    private fun readBooleanMap(source: JSObject?): Map<String, Boolean> {
        if (source == null) return emptyMap()
        val values = mutableMapOf<String, Boolean>()
        val keys = source.keys()
        while (keys.hasNext()) {
            val key = keys.next()
            values[key] = source.optBoolean(key)
        }
        return values
    }

    override fun handleOnDestroy() {
        cancelRequested.set(true)
        scope.cancel()
    }

    private companion object {
        /** Id aceito no contrato do plugin (UUID entra com folga). */
        val SESSION_ID = Regex("^[A-Za-z0-9-]{1,64}$")

        /** Código do pedido de POST_NOTIFICATIONS. */
        const val NOTIFICATION_REQUEST_CODE = 4_119

        /** Nome do WAV renderizado dentro da sessão. */
        const val MIX_FILE = "mix.wav"
    }
}
