package app.linha.mobile

import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File

/** Plugin Capacitor `LinhaSeparator`. */
@CapacitorPlugin(name = "LinhaSeparator")
class LinhaSeparatorPlugin : Plugin() {

    /** `modelStatus`: status do modelo em `files/models`. */
    @PluginMethod
    fun modelStatus(call: PluginCall) {
        val info = ModelRepository(File(context.filesDir, "models")).status()
        val result = JSObject()
        result.put("present", info.present)
        result.put("bytes", info.bytes)
        result.put("version", info.version)
        call.resolve(result)
    }
}
