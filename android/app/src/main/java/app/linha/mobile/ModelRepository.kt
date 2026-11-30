package app.linha.mobile

import java.io.File

/** Tamanho exato, em bytes, do modelo `htdemucs_6s_fp16weights.onnx`. */
const val MODEL_BYTES = 136_428_532L

/** Versão do modelo reportada ao JS. */
const val MODEL_VERSION = "htdemucs_6s-fp16-2026-05"

/** Nome do arquivo do modelo dentro do diretório `models`. */
const val MODEL_FILE_NAME = "htdemucs_6s_fp16weights.onnx"

/** Origem do modelo (o HF redireciona para o CDN; o downloader segue manualmente). */
const val MODEL_URL =
    "https://huggingface.co/StemSplitio/htdemucs-6s-onnx/resolve/main/" +
        "htdemucs_6s_fp16weights.onnx?download=true"

/** SHA-256 do arquivo publicado em [MODEL_URL]. */
const val MODEL_SHA256 = "7ce55792e2231c93fbf92de95f5fd5b3a5e6c89f7db690dfd693e8f1dce56869"

/** Folga exigida além de [MODEL_BYTES] antes de iniciar o download. */
const val MODEL_MIN_FREE_BYTES = 50_000_000L

/** Status do modelo no dispositivo. */
data class ModelInfo(
    val present: Boolean,
    val bytes: Long,
    val version: String,
)

/**
 * Lê e apaga o modelo em `dir`.
 * `present` só é true quando `<dir>/htdemucs_6s_fp16weights.onnx` é um arquivo
 * com exatamente [MODEL_BYTES] bytes; `bytes` é o tamanho real encontrado.
 */
class ModelRepository(private val dir: File) {

    /** Arquivo final do modelo. */
    val file: File
        get() = File(dir, MODEL_FILE_NAME)

    /** Arquivo temporário de um download interrompido (retomável). */
    val partFile: File
        get() = File(dir, MODEL_FILE_NAME + ModelDownloader.PART_SUFFIX)

    fun status(): ModelInfo {
        val modelFile = file
        val isFile = modelFile.isFile
        val bytes = if (isFile) modelFile.length() else 0L
        val present = isFile && bytes == MODEL_BYTES
        return ModelInfo(present = present, bytes = bytes, version = MODEL_VERSION)
    }

    /** Apaga o modelo final e qualquer `.part`; idempotente. */
    fun delete() {
        file.delete()
        partFile.delete()
    }
}
