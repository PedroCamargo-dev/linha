package app.linha.mobile

/**
 * Política de importação: duração, espaço em disco e RAM do aparelho.
 *
 * Espelha `mobile/src/lib/limits.ts` (os valores são o contrato) e é a
 * autoridade usada antes de copiar qualquer byte do arquivo escolhido.
 * 1 MB = 1.000.000 bytes (decimal).
 */
object ImportPolicy {

    /** Duração máxima aceita para importação, em segundos (10 minutos). */
    const val MAX_DURATION_SEC = 600.0

    /** Bytes de trabalho por minuto de áudio (dois PCMs temporários + seis stems). */
    const val WORK_BYTES_PER_MIN = 85_000_000.0

    /** Bytes fixos reservados por sessão. */
    const val BASE_BYTES = 200_000_000.0

    /** Abaixo desta RAM total o aparelho recebe um aviso (separação pode ser bloqueada depois). */
    const val WARN_TOTAL_RAM_BYTES = 5L * 1024L * 1024L * 1024L

    /**
     * Decide se um áudio pode ser importado.
     *
     * Ordem das checagens: duração → espaço → aparelho.
     * - duração não positiva ou acima de [MAX_DURATION_SEC] → `blocked/duration`
     * - `freeBytes` menor que o necessário → `blocked/space`
     * - RAM total abaixo de [WARN_TOTAL_RAM_BYTES] → `warn/device`
     * - caso contrário → `ok`
     *
     * RAM baixa nunca bloqueia a importação: o usuário ainda pode importar e
     * ouvir; só a separação é bloqueada (portão da Task 15).
     */
    fun validate(
        durationSec: Double,
        freeBytes: Long,
        hasModel: Boolean,
        totalRamBytes: Long,
    ): ImportDecision {
        if (!(durationSec > 0.0) || durationSec > MAX_DURATION_SEC) {
            return ImportDecision(ImportStatus.BLOCKED, ImportReason.DURATION)
        }

        val required = requiredBytes(durationSec, hasModel)
        if (freeBytes < required) {
            return ImportDecision(ImportStatus.BLOCKED, ImportReason.SPACE)
        }

        if (totalRamBytes < WARN_TOTAL_RAM_BYTES) {
            return ImportDecision(ImportStatus.WARN, ImportReason.DEVICE)
        }

        return ImportDecision(ImportStatus.OK, null)
    }

    /** Bytes necessários em disco para importar [durationSec] de áudio. */
    fun requiredBytes(durationSec: Double, hasModel: Boolean): Long {
        // MODEL_BYTES vem de ModelRepository.kt: uma única fonte para o tamanho do modelo.
        val bytes = (durationSec / 60.0) * WORK_BYTES_PER_MIN + BASE_BYTES +
            (if (hasModel) 0L else MODEL_BYTES)
        return bytes.toLong()
    }
}

/** Resultado da política de importação. */
enum class ImportStatus(val value: String) {
    OK("ok"),
    WARN("warn"),
    BLOCKED("blocked"),
}

/** Motivo do aviso ou do bloqueio. */
enum class ImportReason(val value: String) {
    DURATION("duration"),
    SPACE("space"),
    DEVICE("device"),
}

/** Decisão de importação: status + motivo (nulo quando `ok`). */
data class ImportDecision(val status: ImportStatus, val reason: ImportReason?)
