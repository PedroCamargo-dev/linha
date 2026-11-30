package app.linha.mobile

import java.io.File
import java.io.RandomAccessFile
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class ModelRepositoryTest {

    @get:Rule
    val temporaryFolder: TemporaryFolder = TemporaryFolder()

    /** Cria `models/htdemucs_6s_fp16weights.onnx` como arquivo esparso com `length` bytes. */
    private fun createModelFile(length: Long): File {
        val modelsDir = temporaryFolder.newFolder("models")
        val modelFile = File(modelsDir, "htdemucs_6s_fp16weights.onnx")
        RandomAccessFile(modelFile, "rw").use { raf -> raf.setLength(length) }
        return modelsDir
    }

    @Test
    fun `present when sparse model has exactly 136428532 bytes`() {
        val modelsDir = createModelFile(136_428_532L)

        val info = ModelRepository(modelsDir).status()

        assertTrue(info.present)
        assertEquals(136_428_532L, info.bytes)
        assertEquals("htdemucs_6s-fp16-2026-05", info.version)
    }

    @Test
    fun `not present for a 1 KiB model file`() {
        val modelsDir = createModelFile(1024L)

        val info = ModelRepository(modelsDir).status()

        assertFalse(info.present)
        assertEquals(1024L, info.bytes)
        assertEquals("htdemucs_6s-fp16-2026-05", info.version)
    }

    @Test
    fun `not present in an empty dir`() {
        val modelsDir = temporaryFolder.newFolder("models")

        val info = ModelRepository(modelsDir).status()

        assertFalse(info.present)
        assertEquals(0L, info.bytes)
        assertEquals("htdemucs_6s-fp16-2026-05", info.version)
    }
}
