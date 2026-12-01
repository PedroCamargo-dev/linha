package app.linha.mobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import java.io.File
import java.util.concurrent.CancellationException
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * Serviço em primeiro plano que roda a separação fora da WebView.
 *
 * O trabalho pesado (decode, ONNX, escrita) fica no [SeparationEngine], numa
 * corrotina do próprio serviço: minimizar ou bloquear a tela não interrompe a
 * separação, e a notificação de baixa importância mostra o progresso com a
 * ação "Cancelar".
 *
 * Contrato de estado:
 * - ao começar grava `native-state.json` com `running` e reserva
 *   [SeparationRuntime];
 * - ao terminar grava `done` (ou `error`, inclusive no cancelamento) e publica
 *   o evento final em [SeparationBus];
 * - no `finally` libera [SeparationRuntime] e encerra o primeiro plano.
 *
 * `START_NOT_STICKY`: se o processo morrer, o sistema não tenta reexecutar a
 * separação. O `running` órfão é convertido em `error` por
 * [SessionStateStore.recoverInterrupted] na próxima carga do plugin.
 */
class SeparationService : Service() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val cancelRequested = AtomicBoolean(false)

    @Volatile
    private var job: Job? = null

    /** Wakelock parcial que mantém a CPU acordada durante o ONNX. */
    @Volatile
    private var wakeLock: PowerManager.WakeLock? = null

    private val appFilesDir: File
        get() = applicationContext.filesDir

    override fun onCreate() {
        super.onCreate()
        createChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Obrigatório antes de qualquer trabalho: o serviço entra em primeiro
        // plano imediatamente, mesmo que o modelo ainda nem tenha sido aberto.
        startForegroundCompat(buildNotification("Preparando…", null, true))

        when (intent?.action) {
            ACTION_CANCEL -> {
                cancelRequested.set(true)
                if (job?.isActive == true) {
                    updateNotification("Cancelando…", null, true)
                } else {
                    stopSelfSafely()
                }
            }

            ACTION_START -> startSeparation(intent)
            else -> stopSelfSafely()
        }
        return START_NOT_STICKY
    }

    /** Inicia a corrotina do motor para a sessão pedida no [intent]. */
    private fun startSeparation(intent: Intent) {
        val sessionId = intent.getStringExtra(EXTRA_SESSION_ID)
        if (sessionId.isNullOrBlank()) {
            stopSelfSafely()
            return
        }
        if (job?.isActive == true) {
            publishError(sessionId, "Outra separação em andamento")
            return
        }

        val threads = intent.getIntExtra(EXTRA_THREADS, OnnxInfer.DEFAULT_THREADS)
        val dir = File(appFilesDir, "sessions/$sessionId")
        val modelFile = File(appFilesDir, "models/$MODEL_FILE_NAME")
        if (!SeparationRuntime.claim(sessionId)) {
            publishError(sessionId, "Outra separação em andamento")
            stopSelfSafely()
            return
        }
        cancelRequested.set(false)
        SeparationBus.reset()

        job = scope.launch {
            try {
                runSeparation(sessionId, dir, modelFile, threads)
            } finally {
                SeparationRuntime.clear(sessionId)
                job = null
                stopSelfSafely()
            }
        }
    }

    /** Pipeline em si: grava estado, roda o motor e publica o desfecho. */
    private fun runSeparation(sessionId: String, dir: File, modelFile: File, threads: Int) {
        val started = System.nanoTime()
        // A tela pode apagar durante a separação; sem o lock o CPU suspende e o
        // ONNX congela até o usuário acordar o aparelho. O `startForeground` já
        // rodou em `onStartCommand` antes de chegar aqui.
        acquireWakeLock()
        try {
            writeState(dir, "running")
            updateNotification("Preparando…", null, true)

            if (!dir.isDirectory) {
                throw IllegalStateException("Sessão não encontrada")
            }

            val engine = SeparationEngine(
                context = applicationContext,
                sessionDir = dir,
                modelFile = modelFile,
                threads = threads,
                onProgress = { stage, chunk, chunks ->
                    val elapsedSec = (System.nanoTime() - started) / 1_000_000_000.0
                    SeparationBus.publish(
                        SeparationEvent.Progress(sessionId, stage, chunk, chunks, elapsedSec),
                    )
                    updateForProgress(stage, chunk, chunks)
                },
                isCancelled = { cancelRequested.get() },
            )
            val result = engine.run()

            val stems = LinkedHashMap<String, String>()
            result.stems.forEachIndexed { index, file ->
                stems[SeparationEngine.STEM_NAMES[index]] = relativePath(file)
            }
            writeState(dir, "done")
            SeparationBus.publish(
                SeparationEvent.Done(
                    sessionId,
                    stems,
                    result.elapsedSec,
                    result.threads,
                    result.provider,
                ),
            )
            updateNotification("Separação concluída", null, false)
        } catch (_: CancellationException) {
            writeState(dir, "error", CANCELLED_MESSAGE)
            SeparationBus.publish(SeparationEvent.Error(sessionId, CANCELLED_MESSAGE))
        } catch (error: Exception) {
            val message = error.message?.takeIf { it.isNotBlank() } ?: "Falha na separação"
            writeState(dir, "error", message)
            SeparationBus.publish(SeparationEvent.Error(sessionId, message))
        } finally {
            cancelRequested.set(false)
            releaseWakeLock()
        }
    }

    /**
     * Segura um `PARTIAL_WAKE_LOCK` com timeout (30 min) enquanto o motor roda.
     * Sem permissão ou cota, a separação segue normalmente — o lock é só uma
     * proteção extra para a tela apagada.
     */
    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        val power = getSystemService(PowerManager::class.java) ?: return
        val lock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, WAKE_LOCK_TAG)
        lock.setReferenceCounted(false)
        try {
            lock.acquire(WAKE_LOCK_TIMEOUT_MS)
            wakeLock = lock
        } catch (_: Exception) {
            // Sem permissão/cota: não há lock, mas o serviço continua.
        }
    }

    /** Solta o wakelock; seguro mesmo se já foi solto ou nunca adquirido. */
    private fun releaseWakeLock() {
        val lock = wakeLock ?: return
        wakeLock = null
        try {
            if (lock.isHeld) lock.release()
        } catch (_: Exception) {
            // Lock já liberado pelo timeout ou pelo sistema.
        }
    }

    /** Grava o estado sem deixar uma falha de I/O derrubar o serviço. */
    private fun writeState(dir: File, state: String, error: String? = null) {
        try {
            SessionStateStore.write(dir, state, error)
        } catch (_: Exception) {
            // Sem espaço/permissão: o evento do bus ainda conta o desfecho.
        }
    }

    private fun publishError(sessionId: String, message: String) {
        SeparationBus.publish(SeparationEvent.Error(sessionId, message))
    }

    /** Caminho de [file] relativo a `filesDir` com separador `/`. */
    private fun relativePath(file: File): String =
        file.relativeTo(appFilesDir).invariantSeparatorsPath

    // ---------- notificação ----------

    private fun createChannel() {
        val channel = NotificationChannel(
            CHANNEL_ID,
            "Separação",
            NotificationManager.IMPORTANCE_LOW,
        ).apply {
            description = "Progresso da separação de stems"
            setShowBadge(false)
        }
        getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
    }

    private fun buildNotification(
        text: String,
        percent: Int?,
        indeterminate: Boolean,
    ): Notification {
        val openApp = PendingIntent.getActivity(
            this,
            REQUEST_OPEN,
            Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            },
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val cancel = PendingIntent.getService(
            this,
            REQUEST_CANCEL,
            Intent(this, SeparationService::class.java).setAction(ACTION_CANCEL),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_separation)
            .setContentTitle("Separando áudio")
            .setContentText(text)
            .setProgress(100, percent ?: 0, indeterminate)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(openApp)
            .addAction(0, "Cancelar", cancel)
            .build()
    }

    private fun updateForProgress(stage: String, chunk: Int, chunks: Int) {
        val text = when (stage) {
            SeparationEngine.STAGE_DECODE -> "Decodificando áudio"
            SeparationEngine.STAGE_MODEL -> "Carregando modelo"
            SeparationEngine.STAGE_SEPARATE ->
                if (chunks > 0) "Separando · trecho $chunk de $chunks" else "Separando"

            SeparationEngine.STAGE_WRITE -> "Gravando stems"
            else -> "Separando"
        }
        if (stage == SeparationEngine.STAGE_SEPARATE && chunks > 0) {
            val percent = (chunk * 100 / chunks).coerceIn(0, 100)
            updateNotification(text, percent, false)
        } else {
            updateNotification(text, null, true)
        }
    }

    private fun updateNotification(text: String, percent: Int?, indeterminate: Boolean) {
        val manager = getSystemService(NotificationManager::class.java) ?: return
        try {
            manager.notify(NOTIFICATION_ID, buildNotification(text, percent, indeterminate))
        } catch (_: SecurityException) {
            // Sem POST_NOTIFICATIONS a notificação de progresso simplesmente
            // não aparece; a separação continua.
        }
    }

    private fun startForegroundCompat(notification: Notification) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC,
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun stopSelfSafely() {
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        cancelRequested.set(true)
        releaseWakeLock()
        job?.cancel()
        scope.cancel()
        super.onDestroy()
    }

    companion object {
        /** Ação de início, com `EXTRA_SESSION_ID`. */
        const val ACTION_START = "app.linha.mobile.separation.START"

        /** Ação de cancelamento (também usada pela notificação). */
        const val ACTION_CANCEL = "app.linha.mobile.separation.CANCEL"

        /** Sessão a separar. */
        const val EXTRA_SESSION_ID = "sessionId"

        /** Threads intra-op do ONNX (padrão: [OnnxInfer.DEFAULT_THREADS]). */
        const val EXTRA_THREADS = "threads"

        /** Mensagem publicada/gravada quando o usuário cancela. */
        const val CANCELLED_MESSAGE = "Separação cancelada"

        /** Tag do wakelock mostrada em `dumpsys power`. */
        private const val WAKE_LOCK_TAG = "Linha:separation"

        /** Timeout defensivo do wakelock (30 min), nunca indefinido. */
        private const val WAKE_LOCK_TIMEOUT_MS = 30 * 60 * 1000L

        private const val CHANNEL_ID = "separacao"
        private const val NOTIFICATION_ID = 41
        private const val REQUEST_OPEN = 1
        private const val REQUEST_CANCEL = 2

        /** Pede ao serviço para separar [sessionId] com [threads] threads. */
        fun start(context: Context, sessionId: String, threads: Int = OnnxInfer.DEFAULT_THREADS) {
            val intent = Intent(context, SeparationService::class.java)
                .setAction(ACTION_START)
                .putExtra(EXTRA_SESSION_ID, sessionId)
                .putExtra(EXTRA_THREADS, threads)
            context.startForegroundService(intent)
        }

        /**
         * Pede o cancelamento da execução corrente. Só faz sentido com uma
         * separação viva; o plugin confere [SeparationRuntime] antes.
         */
        fun cancel(context: Context) {
            try {
                context.startService(
                    Intent(context, SeparationService::class.java).setAction(ACTION_CANCEL),
                )
            } catch (_: Exception) {
                // Serviço já encerrado: não há o que cancelar.
            }
        }
    }
}
