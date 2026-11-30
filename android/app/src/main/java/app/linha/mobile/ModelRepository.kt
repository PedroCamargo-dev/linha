package app.linha.mobile

import java.io.File

/** Tamanho exato, em bytes, do modelo `htdemucs_6s_fp16weights.onnx`. */
const val MODEL_BYTES = 136_428_532L

/** Versão do modelo reportada ao JS. */
const val MODEL_VERSION = "htdemucs_6s-fp16-2026-05"

/** Nome do arquivo do modelo dentro do diretório `models`. */
const val MODEL_FILE_NAME = "htdemucs_6s_fp16weights.onnx"

/** Status do modelo no dispositivo. */
data class ModelInfo(
    val present: Boolean,
    val bytes: Long,
    val version: String,
)

/**
 * Lê o status do modelo em `dir`.
 * `present` só é true quando `<dir>/htdemucs_6s_fp16weights.onnx` é um arquivo
 * com exatamente [MODEL_BYTES] bytes; `bytes` é o tamanho real encontrado.
 */
class ModelRepository(private val dir: File) {

    fun status(): ModelInfo {
        val file = File(dir, MODEL_FILE_NAME)
        val isFile = file.isFile
        val bytes = if (isFile) file.length() else 0L
        val present = isFile && bytes == MODEL_BYTES
        return ModelInfo(present = present, bytes = bytes, version = MODEL_VERSION)
    }
}
