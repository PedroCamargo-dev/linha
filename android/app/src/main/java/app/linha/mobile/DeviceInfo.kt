package app.linha.mobile

import android.app.ActivityManager
import android.content.Context

/** Informações do aparelho para a política de execução. */
data class DeviceInfo(
    val totalRamBytes: Long,
    val isLowRam: Boolean,
    val cores: Int,
) {
    companion object {
        /** Lê RAM total, flag low-RAM e número de núcleos disponíveis. */
        fun read(context: Context): DeviceInfo {
            val activityManager = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
            val memoryInfo = ActivityManager.MemoryInfo()
            activityManager?.getMemoryInfo(memoryInfo)
            val totalRamBytes = if (activityManager != null) memoryInfo.totalMem else 0L
            val isLowRam = activityManager?.isLowRamDevice ?: false
            val cores = Runtime.getRuntime().availableProcessors()
            return DeviceInfo(
                totalRamBytes = totalRamBytes,
                isLowRam = isLowRam,
                cores = cores,
            )
        }
    }
}
