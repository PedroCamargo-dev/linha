package app.linha.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ImportPolicyTest {

    private val gib = 1024L * 1024L * 1024L

    private fun validate(
        durationSec: Double,
        freeBytes: Long = 10_000_000_000L,
        hasModel: Boolean = true,
        totalRamBytes: Long = 6 * gib,
    ): ImportDecision = ImportPolicy.validate(durationSec, freeBytes, hasModel, totalRamBytes)

    @Test
    fun `601 s is blocked for duration`() {
        val decision = validate(601.0)

        assertEquals(ImportStatus.BLOCKED, decision.status)
        assertEquals(ImportReason.DURATION, decision.reason)
    }

    @Test
    fun `non-positive duration is blocked for duration`() {
        assertEquals(ImportReason.DURATION, validate(0.0).reason)
        assertEquals(ImportReason.DURATION, validate(-5.0).reason)
    }

    @Test
    fun `180 s with 400 MB free is blocked for space`() {
        // 3 min → 3 × 85 MB + 200 MB = 455 MB necessários
        val decision = validate(180.0, freeBytes = 400_000_000L)

        assertEquals(ImportStatus.BLOCKED, decision.status)
        assertEquals(ImportReason.SPACE, decision.reason)
    }

    @Test
    fun `180 s with 500 MB free and model present is ok`() {
        val decision = validate(180.0, freeBytes = 500_000_000L, hasModel = true)

        assertEquals(ImportStatus.OK, decision.status)
        assertNull(decision.reason)
    }

    @Test
    fun `180 s with 500 MB free and no model is blocked for space`() {
        // 455 MB + 136.428.532 do modelo = 591.428.532 bytes
        val decision = validate(180.0, freeBytes = 500_000_000L, hasModel = false)

        assertEquals(ImportStatus.BLOCKED, decision.status)
        assertEquals(ImportReason.SPACE, decision.reason)
    }

    @Test
    fun `3 GB of RAM warns for device but never blocks`() {
        val decision = validate(180.0, totalRamBytes = 3 * gib)

        assertEquals(ImportStatus.WARN, decision.status)
        assertEquals(ImportReason.DEVICE, decision.reason)
    }

    @Test
    fun `4 GB of RAM warns for device`() {
        val decision = validate(180.0, totalRamBytes = 4 * gib)

        assertEquals(ImportStatus.WARN, decision.status)
        assertEquals(ImportReason.DEVICE, decision.reason)
    }

    @Test
    fun `6 GB of RAM is ok`() {
        val decision = validate(180.0, totalRamBytes = 6 * gib)

        assertEquals(ImportStatus.OK, decision.status)
        assertNull(decision.reason)
    }

    @Test
    fun `600 s is accepted at the duration boundary`() {
        assertEquals(ImportStatus.OK, validate(600.0).status)
    }

    @Test
    fun `duration is checked before space`() {
        val decision = validate(601.0, freeBytes = 0L, hasModel = false, totalRamBytes = 1 * gib)

        assertEquals(ImportReason.DURATION, decision.reason)
    }

    @Test
    fun `space is checked before device`() {
        val decision = validate(180.0, freeBytes = 0L, totalRamBytes = 1 * gib)

        assertEquals(ImportReason.SPACE, decision.reason)
    }

    @Test
    fun `space boundary is inclusive`() {
        // 180 s sem modelo → 455.000.000 + 136.428.532
        val required = 455_000_000L + 136_428_532L

        assertEquals(ImportStatus.OK, validate(180.0, freeBytes = required, hasModel = false).status)
        assertEquals(
            ImportReason.SPACE,
            validate(180.0, freeBytes = required - 1, hasModel = false).reason,
        )
    }
}
