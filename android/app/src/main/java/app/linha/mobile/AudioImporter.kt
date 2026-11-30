package app.linha.mobile

import android.content.Context
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import java.io.File
import java.io.IOException

/** Metadados lidos do arquivo escolhido antes de copiar qualquer byte. */
data class AudioProbe(val durationSec: Double, val sampleRate: Int)

/** Resultado de uma importação concluída; [path] é absoluto. */
data class ImportedAudio(val path: File, val durationSec: Double, val sampleRate: Int)

/** O formato não pôde ser decodificado/inspecionado (mensagem própria na UI). */
class UnsupportedAudioException(message: String) : IOException(message)

/** Falha de I/O durante a cópia; o `source.*` parcial já foi apagado. */
class AudioImportException(message: String, cause: Throwable? = null) : IOException(message, cause)

/** A política recusou a importação; nada foi copiado. */
class ImportBlockedException(val decision: ImportDecision, message: String) : IOException(message)

/** Tamanho do bloco de cópia (64 KiB): o arquivo nunca é carregado inteiro na memória. */
const val IMPORT_BUFFER_BYTES = 64 * 1024

/** Extensões conhecidas por MIME, usadas quando o nome do arquivo não tem extensão útil. */
private val MIME_EXTENSION = mapOf(
    "audio/mpeg" to "mp3",
    "audio/mp3" to "mp3",
    "audio/mp4" to "m4a",
    "audio/x-m4a" to "m4a",
    "audio/m4a" to "m4a",
    "audio/aac" to "aac",
    "audio/wav" to "wav",
    "audio/x-wav" to "wav",
    "audio/wave" to "wav",
    "audio/vnd.wave" to "wav",
    "audio/flac" to "flac",
    "audio/x-flac" to "flac",
    "audio/ogg" to "ogg",
    "audio/opus" to "opus",
    "audio/webm" to "webm",
)

/**
 * Lê a duração e a taxa de amostragem de `uri` sem decodificar áudio.
 *
 * Usa [MediaMetadataRetriever] primeiro (`METADATA_KEY_DURATION` e, a partir do
 * Android 12, `METADATA_KEY_SAMPLERATE`) e completa o que faltar com o
 * [MediaExtractor] (`KEY_DURATION`, `KEY_SAMPLE_RATE`).
 */
internal fun probeAudio(context: Context, uri: Uri): AudioProbe {
    var durationMs = 0L
    var sampleRate = 0

    val retriever = MediaMetadataRetriever()
    try {
        retriever.setDataSource(context, uri)
        durationMs =
            retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
                ?.toLongOrNull() ?: 0L
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            sampleRate =
                retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_SAMPLERATE)
                    ?.toIntOrNull() ?: 0
        }
    } catch (e: Exception) {
        // Sem metadados pelo retriever; o extractor abaixo pode salvar o arquivo.
    } finally {
        try {
            retriever.release()
        } catch (e: Exception) {
            // release é best-effort
        }
    }

    if (durationMs <= 0L || sampleRate <= 0) {
        val extracted = probeWithExtractor(context, uri)
        if (durationMs <= 0L && extracted.durationSec > 0.0) {
            durationMs = (extracted.durationSec * 1000.0).toLong()
        }
        if (sampleRate <= 0) sampleRate = extracted.sampleRate
    }

    if (durationMs <= 0L) {
        throw UnsupportedAudioException("Não foi possível ler a duração deste áudio.")
    }
    if (sampleRate <= 0) {
        throw UnsupportedAudioException("Não foi possível ler a taxa de amostragem deste áudio.")
    }

    return AudioProbe(durationMs / 1000.0, sampleRate)
}

/** Segunda fonte de metadados: primeira faixa de áudio do [MediaExtractor]. */
private fun probeWithExtractor(context: Context, uri: Uri): AudioProbe {
    val extractor = MediaExtractor()
    try {
        extractor.setDataSource(context, uri, null)
        for (index in 0 until extractor.trackCount) {
            val format = extractor.getTrackFormat(index)
            val mime = format.getString(MediaFormat.KEY_MIME) ?: continue
            if (!mime.startsWith("audio/")) continue

            val durationUs =
                if (format.containsKey(MediaFormat.KEY_DURATION)) {
                    format.getLong(MediaFormat.KEY_DURATION)
                } else {
                    0L
                }
            val sampleRate =
                if (format.containsKey(MediaFormat.KEY_SAMPLE_RATE)) {
                    format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
                } else {
                    0
                }
            return AudioProbe(durationUs / 1_000_000.0, sampleRate)
        }
    } catch (e: Exception) {
        // Formato ilegível; devolve "desconhecido" para o chamador decidir.
    } finally {
        try {
            extractor.release()
        } catch (e: Exception) {
            // release é best-effort
        }
    }
    return AudioProbe(0.0, 0)
}

/**
 * Importa um áudio escolhido pelo usuário para `sessions/<sessionId>/source.<ext>`.
 *
 * Sonda duração/taxa, aplica [ImportPolicy] e só então copia em blocos de
 * [IMPORT_BUFFER_BYTES]. Em qualquer falha o `source.*` parcial é apagado.
 */
class AudioImporter(
    private val context: Context,
    private val sessionsDir: File,
    private val hasModel: () -> Boolean = {
        ModelRepository(File(context.filesDir, "models")).status().present
    },
    private val totalRamBytes: () -> Long = {
        DeviceInfo.read(context).totalRamBytes
    },
    private val freeBytes: () -> Long = {
        context.filesDir.usableSpace
    },
    private val probe: (Uri) -> AudioProbe = { uri -> probeAudio(context, uri) },
) {

    fun importAudio(uri: String, name: String, sessionId: String): ImportedAudio {
        require(sessionId.isNotBlank() && !sessionId.contains('/') && !sessionId.contains('\\')) {
            "sessionId inválido"
        }

        val parsed = parseUri(uri)
        val audio = probe(parsed)

        val decision = ImportPolicy.validate(
            durationSec = audio.durationSec,
            freeBytes = freeBytes(),
            hasModel = hasModel(),
            totalRamBytes = totalRamBytes(),
        )
        if (decision.status == ImportStatus.BLOCKED) {
            throw ImportBlockedException(decision, blockedMessage(decision, audio.durationSec))
        }

        val sessionDir = File(sessionsDir, sessionId)
        if (!sessionDir.isDirectory && !sessionDir.mkdirs()) {
            throw AudioImportException("Não foi possível criar a pasta da sessão.")
        }

        val target = File(sessionDir, "source.${extensionFor(parsed, name)}")
        if (target.exists() && !target.delete()) {
            throw AudioImportException("Não foi possível substituir o arquivo anterior.")
        }

        try {
            copyToFile(parsed, target)
        } catch (e: Exception) {
            target.delete()
            if (e is AudioImportException) throw e
            throw AudioImportException(
                "Falha ao copiar o áudio para o aparelho: ${e.message ?: "erro de I/O"}",
                e,
            )
        }

        return ImportedAudio(target, audio.durationSec, audio.sampleRate)
    }

    private fun copyToFile(uri: Uri, target: File) {
        val input = try {
            context.contentResolver.openInputStream(uri)
        } catch (e: Exception) {
            throw UnsupportedAudioException("Não foi possível abrir o arquivo escolhido: ${e.message}")
        } ?: throw UnsupportedAudioException("Não foi possível abrir o arquivo escolhido.")

        input.use { source ->
            target.outputStream().buffered(IMPORT_BUFFER_BYTES).use { sink ->
                val buffer = ByteArray(IMPORT_BUFFER_BYTES)
                while (true) {
                    val read = source.read(buffer)
                    if (read <= 0) break
                    sink.write(buffer, 0, read)
                }
            }
        }
    }

    private fun parseUri(uri: String): Uri {
        val parsed = Uri.parse(uri)
        return if (parsed.scheme == null) Uri.fromFile(File(uri)) else parsed
    }

    private fun extensionFor(uri: Uri, name: String): String {
        val fromName = name.substringAfterLast('.', "").lowercase()
        if (fromName.matches(EXTENSION_REGEX)) return fromName

        val mime = try {
            context.contentResolver.getType(uri)?.lowercase()
        } catch (e: Exception) {
            null
        }
        return mime?.let { MIME_EXTENSION[it] } ?: "audio"
    }

    private fun blockedMessage(decision: ImportDecision, durationSec: Double): String =
        when (decision.reason) {
            ImportReason.DURATION ->
                if (durationSec > ImportPolicy.MAX_DURATION_SEC) {
                    "Música longa demais: ${formatMmSs(durationSec)} (o limite é 10:00)."
                } else {
                    "Não foi possível ler a duração deste áudio."
                }
            ImportReason.SPACE -> {
                val required = ImportPolicy.requiredBytes(durationSec, hasModel())
                "Espaço insuficiente: são necessários ${formatMB(required)} MB livres e há " +
                    "${formatMB(freeBytes())} MB."
            }
            ImportReason.DEVICE -> "Este aparelho tem pouca memória para separar o áudio."
            null -> "Importação recusada."
        }
}

private val EXTENSION_REGEX = Regex("[a-z0-9]{1,5}")

/** Formata segundos como `m:ss` (ou `h:mm:ss`). */
internal fun formatMmSs(durationSec: Double): String {
    val total = if (durationSec.isFinite()) durationSec.toLong().coerceAtLeast(0L) else 0L
    val hours = total / 3600
    val minutes = (total % 3600) / 60
    val seconds = total % 60
    val mm = if (hours > 0) minutes.toString().padStart(2, '0') else minutes.toString()
    val ss = seconds.toString().padStart(2, '0')
    return if (hours > 0) "$hours:$mm:$ss" else "$mm:$ss"
}

/** Formata bytes como MB decimais inteiros (arredondando para cima). */
internal fun formatMB(bytes: Long): Long = (bytes + 999_999L) / 1_000_000L
