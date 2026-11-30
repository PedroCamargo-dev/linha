package app.linha.mobile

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
import kotlinx.coroutines.launch

/** Plugin Capacitor `LinhaSeparator`. */
@CapacitorPlugin(name = "LinhaSeparator")
class LinhaSeparatorPlugin : Plugin() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val cancelRequested = AtomicBoolean(false)

    @Volatile
    private var downloadJob: Job? = null

    private val repository: ModelRepository
        get() = ModelRepository(File(context.filesDir, "models"))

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
        val sessionId = call.getString("sessionId")

        if (uri.isNullOrBlank() || sessionId.isNullOrBlank()) {
            call.reject("Parâmetros ausentes: uri e sessionId", "ERR_IMPORT_ARGS")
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

        val usable = context.filesDir.usableSpace
        val required = MODEL_BYTES + MODEL_MIN_FREE_BYTES
        if (usable < required) {
            call.reject(
                "Espaço insuficiente: são necessários ${required / 1_000_000} MB livres, " +
                    "há ${usable / 1_000_000} MB",
            )
            return
        }

        cancelRequested.set(false)
        val repo = repository
        downloadJob = scope.launch {
            try {
                repo.file.parentFile?.mkdirs()

                // Feedback imediato de retomada: anuncia o que já está no `.part`.
                val partBytes = if (repo.partFile.isFile) repo.partFile.length() else 0L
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

    override fun handleOnDestroy() {
        cancelRequested.set(true)
        scope.cancel()
    }
}
