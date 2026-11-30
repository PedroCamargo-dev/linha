package app.linha.mobile

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/**
 * `native-state.json`: o retrato que o nativo deixa da separação em cada sessão.
 *
 * O JS reconcilia `session.json` com esse arquivo na abertura; por isso o
 * contrato é pequeno e rígido: round-trip de `running`/`done`/`error`, JSON
 * corrompido vira `null` (nunca exceção) e a escrita é atômica (temp + rename),
 * para uma morte de processo não deixar um JSON pela metade.
 */
class SessionStateTest {

    @get:Rule
    val temporary = TemporaryFolder()

    private fun store(dir: File) = SessionStateStore

    @Test
    fun runningRoundTrip() {
        val dir = temporary.newFolder("session")
        store(dir).write(dir, "running")

        val state = store(dir).read(dir)
        assertEquals("running", state?.state)
        assertNull(state?.error)
        assertTrue("updatedAt deve ser um instante recente", state!!.updatedAt > 0)
    }

    @Test
    fun doneRoundTrip() {
        val dir = temporary.newFolder("session")
        store(dir).write(dir, "done")

        assertEquals("done", store(dir).read(dir)?.state)
    }

    @Test
    fun errorPreservesTheMessage() {
        val dir = temporary.newFolder("session")
        store(dir).write(dir, "error", "Modelo corrompido")

        val state = store(dir).read(dir)
        assertEquals("error", state?.state)
        assertEquals("Modelo corrompido", state?.error)
    }

    @Test
    fun corruptJsonReturnsNull() {
        val dir = temporary.newFolder("session")
        File(dir, SessionStateStore.FILE_NAME).writeText("{\"state\": \"run")

        assertNull(store(dir).read(dir))
    }

    @Test
    fun unknownStateReturnsNull() {
        val dir = temporary.newFolder("session")
        File(dir, SessionStateStore.FILE_NAME).writeText("{\"state\":\"voando\",\"updatedAt\":1}")

        assertNull(store(dir).read(dir))
    }

    @Test
    fun missingFileReturnsNull() {
        val dir = temporary.newFolder("session")
        assertNull(store(dir).read(dir))
    }

    @Test
    fun writeIsAtomicAndLeavesNoTempFile() {
        val dir = temporary.newFolder("session")
        store(dir).write(dir, "running")
        store(dir).write(dir, "done")

        assertEquals("done", store(dir).read(dir)?.state)
        assertTrue(
            "o arquivo temporário não pode sobrar depois do rename",
            !File(dir, SessionStateStore.TEMP_FILE_NAME).exists(),
        )
    }

    @Test
    fun writeReplacesAnExistingState() {
        val dir = temporary.newFolder("session")
        File(dir, SessionStateStore.FILE_NAME).writeText("conteúdo antigo")

        store(dir).write(dir, "running")

        assertEquals("running", store(dir).read(dir)?.state)
    }

    @Test
    fun writingCreatesTheSessionDirectory() {
        val dir = File(temporary.root, "sessions/abc")

        store(dir).write(dir, "running")

        assertTrue(dir.isDirectory)
        assertEquals("running", store(dir).read(dir)?.state)
    }
}
