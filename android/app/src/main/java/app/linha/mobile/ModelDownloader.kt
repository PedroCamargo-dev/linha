package app.linha.mobile

import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest

/**
 * Baixa um arquivo com retomada (`.part`), redirects manuais e verificação SHA-256.
 *
 * Semântica:
 * - grava em `<target>.part` e renomeia atomicamente para `target` só ao final, com SHA-256 correto;
 * - retomada: se `<target>.part` já tem N bytes, pede `Range: bytes=N-` e envia
 *   `Accept-Encoding: identity` (sem compressão, para o `Content-Length` valer);
 * - resposta 206 retoma; resposta 200 com `.part` existente trunca e recomeça do zero;
 * - resposta 416 com `.part` existente (arquivo já completo): valida o SHA-256 do `.part`,
 *   renomeia e retorna; se divergir, apaga o `.part` e lança;
 * - redirects 301/302/303/307/308 seguidos manualmente até [MAX_REDIRECTS] saltos, reaplicando
 *   `Range` + `Accept-Encoding` a cada salto; corpo de redirect nunca é gravado;
 * - `total` = bytes já presentes + `Content-Length` (206) ou `Content-Length` (200); `-1` se
 *   desconhecido;
 * - progresso emitido no máximo a cada ~100 ms ou 256 KiB (o que vier primeiro) e uma última vez
 *   em 100%;
 * - erro de rede deixa o `.part` para retomada; SHA-256 divergente apaga o `.part` e lança;
 * - `isCancelled` verificado a cada chunk: para, fecha e deixa o `.part`, lançando [IOException].
 */
object ModelDownloader {

    /** Sufixo do arquivo temporário. */
    const val PART_SUFFIX = ".part"

    /** Máximo de saltos de redirect seguidos. */
    const val MAX_REDIRECTS = 5

    private const val BUFFER_SIZE = 64 * 1024
    private const val CONNECT_TIMEOUT_MS = 30_000
    private const val READ_TIMEOUT_MS = 60_000
    private const val PROGRESS_INTERVAL_MS = 100L
    private const val PROGRESS_INTERVAL_BYTES = 256L * 1024
    private const val HTTP_RANGE_NOT_SATISFIABLE = 416

    private val REDIRECT_CODES = setOf(301, 302, 303, 307, 308)

    fun download(
        url: URL,
        target: File,
        expectedSha256: String,
        onProgress: (received: Long, total: Long) -> Unit,
        isCancelled: () -> Boolean,
    ): File {
        val parent = target.absoluteFile.parentFile
        parent.mkdirs()
        val partFile = File(parent, target.name + PART_SUFFIX)

        var existing = if (partFile.isFile) partFile.length() else 0L
        val digest = MessageDigest.getInstance("SHA-256")

        var out = FileOutputStream(partFile, /* append = */ existing > 0)

        try {
            val connection = openFollowingRedirects(url, existing)
            val status = connection.responseCode

            // `.part` já completo: o servidor recusa o Range; valida e finaliza sem baixar nada.
            if (status == HTTP_RANGE_NOT_SATISFIABLE && existing > 0) {
                connection.disconnect()
                out.close()
                val actualSha = sha256Of(partFile)
                if (actualSha.equals(expectedSha256.trim(), ignoreCase = true)) {
                    onProgress(existing, existing)
                    atomicRename(partFile, target)
                    return target
                }
                partFile.delete()
                throw IOException(
                    "HTTP 416 e SHA-256 divergente: esperado ${expectedSha256.trim()}, obtido $actualSha",
                )
            }

            if (status != HttpURLConnection.HTTP_OK && status != HttpURLConnection.HTTP_PARTIAL) {
                connection.disconnect()
                throw IOException("HTTP $status em $url")
            }

            val append = status == HttpURLConnection.HTTP_PARTIAL && existing > 0
            if (!append) {
                // 200 (ou 206 sem `.part`): trunca e recomeça do zero.
                out.close()
                out = FileOutputStream(partFile, /* append = */ false)
                existing = 0L
                digest.reset()
            }

            val contentLength = connection.contentLengthLong
            val total = if (contentLength >= 0) existing + contentLength else -1L

            if (append) {
                // o digest cobre o conteúdo completo: alimenta primeiro o que já estava no `.part`.
                feedDigest(partFile, digest)
            }

            var received = existing
            var lastEmittedAt = System.nanoTime()
            var lastEmittedBytes = received

            fun emit(force: Boolean) {
                val now = System.nanoTime()
                val elapsedMs = (now - lastEmittedAt) / 1_000_000
                val bytesSince = received - lastEmittedBytes
                if (force || elapsedMs >= PROGRESS_INTERVAL_MS || bytesSince >= PROGRESS_INTERVAL_BYTES) {
                    onProgress(received, total)
                    lastEmittedAt = now
                    lastEmittedBytes = received
                }
            }

            try {
                connection.inputStream.use { input ->
                    val buffer = ByteArray(BUFFER_SIZE)
                    while (true) {
                        if (isCancelled()) throw IOException("download cancelado")
                        val n = input.read(buffer)
                        if (n < 0) break
                        if (n > 0) {
                            out.write(buffer, 0, n)
                            digest.update(buffer, 0, n)
                            received += n
                            emit(force = false)
                        }
                    }
                }
            } finally {
                connection.disconnect()
                out.flush()
            }

            if (isCancelled()) throw IOException("download cancelado")

            val finalTotal = if (total >= 0) total else received
            onProgress(received, finalTotal)

            val actualSha = digest.digest().joinToString("") { "%02x".format(it) }
            if (!actualSha.equals(expectedSha256.trim(), ignoreCase = true)) {
                out.close()
                partFile.delete()
                throw IOException(
                    "SHA-256 divergente: esperado ${expectedSha256.trim()}, obtido $actualSha",
                )
            }

            out.close()
            atomicRename(partFile, target)
            return target
        } catch (t: Throwable) {
            try { out.flush() } catch (_: IOException) { }
            throw t
        } finally {
            try { out.close() } catch (_: IOException) { }
        }
    }

    /** Abre a conexão seguindo redirects manualmente, reaplicando `Range` em cada salto. */
    private fun openFollowingRedirects(url: URL, existing: Long): HttpURLConnection {
        var current = url
        var redirects = 0
        while (true) {
            val connection = (current.openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = CONNECT_TIMEOUT_MS
                readTimeout = READ_TIMEOUT_MS
                requestMethod = "GET"
                setRequestProperty("Accept-Encoding", "identity")
                if (existing > 0) setRequestProperty("Range", "bytes=$existing-")
            }

            val status = try {
                connection.responseCode
            } catch (e: IOException) {
                connection.disconnect()
                throw e
            }

            if (status !in REDIRECT_CODES) return connection

            val location = connection.getHeaderField("Location")
            connection.disconnect() // corpo de redirect nunca é gravado
            if (location.isNullOrBlank()) {
                throw IOException("redirect $status sem Location em $current")
            }
            redirects++
            if (redirects > MAX_REDIRECTS) {
                throw IOException("redirects demais (>$MAX_REDIRECTS) em $url")
            }
            current = URL(current, location)
        }
    }

    private fun feedDigest(file: File, digest: MessageDigest) {
        FileInputStream(file).use { input ->
            val buffer = ByteArray(BUFFER_SIZE)
            while (true) {
                val n = input.read(buffer)
                if (n < 0) break
                if (n > 0) digest.update(buffer, 0, n)
            }
        }
    }

    private fun sha256Of(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        feedDigest(file, digest)
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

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
