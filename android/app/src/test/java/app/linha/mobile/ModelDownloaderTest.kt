package app.linha.mobile

import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.CopyOnWriteArrayList
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/**
 * Servidor HTTP/1.1 mínimo que serve [payload] em `/file` e aceita `Range: bytes=N-`.
 * Quando [honorRange] é false, ignora o header e responde sempre 200 com o corpo inteiro.
 */
private class ModelServer(
    private val payload: ByteArray,
    private val honorRange: Boolean,
) : AutoCloseable {

    /** Valor do header `Range` de cada requisição (null quando ausente). */
    val rangeRequests = CopyOnWriteArrayList<String?>()

    private val serverSocket: ServerSocket = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    private val acceptor: Thread = Thread { acceptLoop() }.apply {
        isDaemon = true
        start()
    }

    val url: URL = URL("http://127.0.0.1:${serverSocket.localPort}/file")

    private fun acceptLoop() {
        while (!serverSocket.isClosed) {
            val client = try {
                serverSocket.accept()
            } catch (_: IOException) {
                return
            }
            try {
                client.soTimeout = 10_000
                serve(client)
            } catch (_: IOException) {
                // cliente fechou no meio; segue servindo
            } finally {
                client.close()
            }
        }
    }

    private fun serve(client: Socket) {
        val input = BufferedInputStream(client.getInputStream())
        val requestLine = readLine(input) ?: return
        val headers = mutableMapOf<String, String>()
        while (true) {
            val line = readLine(input) ?: break
            if (line.isEmpty()) break
            val colon = line.indexOf(':')
            if (colon > 0) headers[line.substring(0, colon).trim().lowercase()] =
                line.substring(colon + 1).trim()
        }

        val out = BufferedOutputStream(client.getOutputStream())
        if (!requestLine.startsWith("GET ")) {
            writeHead(out, 405, mapOf("Content-Length" to "0"))
            out.flush()
            return
        }

        val range = headers["range"]
        rangeRequests += range
        val start = if (honorRange) parseRangeStart(range) else null

        if (honorRange && start != null && start >= payload.size) {
            writeHead(
                out,
                416,
                mapOf(
                    "Content-Length" to "0",
                    "Content-Range" to "bytes */${payload.size}",
                ),
            )
        } else if (start != null && start in 1 until payload.size) {
            val remaining = payload.size - start
            writeHead(
                out,
                206,
                mapOf(
                    "Content-Length" to remaining.toString(),
                    "Content-Range" to "bytes $start-${payload.size - 1}/${payload.size}",
                    "Accept-Ranges" to "bytes",
                    "Content-Type" to "application/octet-stream",
                ),
            )
            out.write(payload, start, remaining)
        } else {
            writeHead(
                out,
                200,
                mapOf(
                    "Content-Length" to payload.size.toString(),
                    "Accept-Ranges" to "bytes",
                    "Content-Type" to "application/octet-stream",
                ),
            )
            out.write(payload)
        }
        out.flush()
    }

    private fun writeHead(out: BufferedOutputStream, status: Int, headers: Map<String, String>) {
        val reason = when (status) {
            206 -> "Partial Content"
            416 -> "Requested Range Not Satisfiable"
            else -> "OK"
        }
        val builder = StringBuilder("HTTP/1.1 $status $reason\r\n")
        for ((name, value) in headers) builder.append("$name: $value\r\n")
        builder.append("Connection: close\r\n\r\n")
        out.write(builder.toString().toByteArray(Charsets.ISO_8859_1))
    }

    private fun readLine(input: InputStream): String? {
        val line = StringBuilder()
        while (true) {
            val b = input.read()
            if (b < 0) return if (line.isEmpty()) null else line.toString()
            if (b == '\n'.code) return line.toString().trimEnd('\r')
            line.append(b.toChar())
        }
    }

    private fun parseRangeStart(range: String?): Int? {
        val match = Regex("""bytes=(\d+)-""").find(range ?: return null) ?: return null
        return match.groupValues[1].toIntOrNull()
    }

    override fun close() {
        serverSocket.close()
        acceptor.interrupt()
    }
}

class ModelDownloaderTest {

    @get:Rule
    val temporaryFolder: TemporaryFolder = TemporaryFolder()

    private val payload: ByteArray = ByteArray(1024 * 1024) { index -> (index % 251).toByte() }
    private val payloadSha: String = sha256(payload)

    private fun sha256(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    private fun target(): File = File(temporaryFolder.root, "models/model.onnx")

    private fun part(): File = File(temporaryFolder.root, "models/model.onnx.part")

    private fun ensureModelsDir() {
        File(temporaryFolder.root, "models").mkdirs()
    }

    @Test
    fun `fresh download writes the full file and reports progress`() {
        ModelServer(payload, honorRange = true).use { server ->
            val progress = mutableListOf<Pair<Long, Long>>()

            val file = ModelDownloader.download(
                server.url,
                target(),
                payloadSha,
                { received, total -> progress += received to total },
                { false },
            )

            assertArrayEquals(payload, file.readBytes())
            assertEquals(payload.size.toLong(), file.length())
            assertFalse(part().exists())
            assertNull("primeira requisição não deve pedir Range", server.rangeRequests.last())
            assertTrue("progresso deve ser emitido ao menos duas vezes", progress.size >= 2)
            assertEquals(payload.size.toLong(), progress.last().first)
            assertEquals(payload.size.toLong(), progress.last().second)
        }
    }

    @Test
    fun `resumes a 512 KiB part with Range and produces the same bytes`() {
        ensureModelsDir()
        part().writeBytes(payload.copyOfRange(0, 512 * 1024))

        ModelServer(payload, honorRange = true).use { server ->
            val file = ModelDownloader.download(
                server.url,
                target(),
                payloadSha,
                { _, _ -> },
                { false },
            )

            assertEquals("bytes=${512 * 1024}-", server.rangeRequests.last())
            assertArrayEquals(payload, file.readBytes())
            assertEquals(payload.size.toLong(), file.length())
            assertFalse(part().exists())
        }
    }

    @Test
    fun `wrong SHA deletes the part and a retry starts from zero`() {
        ModelServer(payload, honorRange = true).use { server ->
            val thrown = assertThrows(IOException::class.java) {
                ModelDownloader.download(
                    server.url,
                    target(),
                    "0".repeat(64),
                    { _, _ -> },
                    { false },
                )
            }
            assertTrue(thrown.message!!.contains("SHA-256"))
            assertFalse("o .part corrompido deve ser apagado", part().exists())
            assertFalse(target().exists())

            val file = ModelDownloader.download(
                server.url,
                target(),
                payloadSha,
                { _, _ -> },
                { false },
            )

            assertNull("a nova tentativa não pode retomar o .part apagado", server.rangeRequests.last())
            assertArrayEquals(payload, file.readBytes())
        }
    }

    @Test
    fun `cancellation stops and leaves the part for resume`() {
        ModelServer(payload, honorRange = true).use { server ->
            var progressCalls = 0

            assertThrows(IOException::class.java) {
                ModelDownloader.download(
                    server.url,
                    target(),
                    payloadSha,
                    { _, _ -> progressCalls++ },
                    { progressCalls >= 1 },
                )
            }

            assertTrue(part().isFile)
            val partial = part().length()
            assertTrue("deve ter parado no meio: $partial", partial in 1 until payload.size.toLong())
            assertFalse(target().exists())

            val file = ModelDownloader.download(
                server.url,
                target(),
                payloadSha,
                { _, _ -> },
                { false },
            )

            assertEquals("bytes=$partial-", server.rangeRequests.last())
            assertArrayEquals(payload, file.readBytes())
            assertEquals(payload.size.toLong(), file.length())
        }
    }

    @Test
    fun `a server that ignores Range answers 200 and the download restarts from zero`() {
        ensureModelsDir()
        part().writeBytes(ByteArray(512 * 1024))

        ModelServer(payload, honorRange = false).use { server ->
            val progress = mutableListOf<Pair<Long, Long>>()

            val file = ModelDownloader.download(
                server.url,
                target(),
                payloadSha,
                { received, total -> progress += received to total },
                { false },
            )

            assertEquals("bytes=${512 * 1024}-", server.rangeRequests.last())
            assertArrayEquals(payload, file.readBytes())
            assertEquals(payload.size.toLong(), file.length())
            assertEquals("total não pode somar o .part truncado", payload.size.toLong(), progress.last().second)
            assertFalse(part().exists())
        }
    }

    @Test
    fun `a complete part is renamed when the server answers 416`() {
        ensureModelsDir()
        part().writeBytes(payload)

        ModelServer(payload, honorRange = true).use { server ->
            val progress = mutableListOf<Pair<Long, Long>>()

            val file = ModelDownloader.download(
                server.url,
                target(),
                payloadSha,
                { received, total -> progress += received to total },
                { false },
            )

            assertEquals("bytes=${payload.size}-", server.rangeRequests.last())
            assertFalse("o .part completo deve virar o arquivo final", part().exists())
            assertArrayEquals(payload, file.readBytes())
            assertEquals(payload.size.toLong(), file.length())
            assertEquals(payload.size.toLong(), progress.last().first)
            assertEquals(payload.size.toLong(), progress.last().second)
        }
    }

    @Test
    fun `a corrupt complete part is deleted when the server answers 416`() {
        ensureModelsDir()
        val corrupt = payload.copyOf().also { it[0] = (it[0].toInt() xor 0xFF).toByte() }
        part().writeBytes(corrupt)

        ModelServer(payload, honorRange = true).use { server ->
            val thrown = assertThrows(IOException::class.java) {
                ModelDownloader.download(
                    server.url,
                    target(),
                    payloadSha,
                    { _, _ -> },
                    { false },
                )
            }

            assertTrue(thrown.message!!, thrown.message!!.contains("416"))
            assertFalse("o .part corrompido deve ser apagado", part().exists())
            assertFalse(target().exists())
        }
    }
}
