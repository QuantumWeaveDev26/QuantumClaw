package ai.quantumweave.qone

import android.accessibilityservice.AccessibilityServiceInfo
import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.provider.Settings
import android.text.TextUtils
import android.view.accessibility.AccessibilityManager
import ai.quantumweave.qone.autopilot.QoneAccessibilityAgentService

/**
 * Autopilot flavor implementation backed by QoneAccessibilityAgentService.
 */
object AutopilotBridgeImpl : AutopilotBridge {

    override fun isAutopilotFlavor(): Boolean = true

    override fun isAccessibilityEnabled(context: Context): Boolean {
        if (QoneAccessibilityAgentService.isServiceRunning()) {
            return true
        }

        val expectedPackage = context.packageName
        val expectedClass = QoneAccessibilityAgentService::class.java.name

        val enabledViaManager = runCatching {
            val am = context.getSystemService(Context.ACCESSIBILITY_SERVICE) as? AccessibilityManager
                ?: return@runCatching false
            val enabledList = am.getEnabledAccessibilityServiceList(
                AccessibilityServiceInfo.FEEDBACK_ALL_MASK
            )
            enabledList.any { info ->
                val svc = info.resolveInfo?.serviceInfo ?: return@any false
                svc.packageName == expectedPackage && svc.name == expectedClass
            }
        }.getOrDefault(false)
        if (enabledViaManager) return true

        return runCatching {
            val accessibilityEnabled = Settings.Secure.getInt(
                context.contentResolver,
                Settings.Secure.ACCESSIBILITY_ENABLED,
                0
            )
            if (accessibilityEnabled != 1) return false

            val expectedComponent = ComponentName(expectedPackage, expectedClass)
            val enabledServices = Settings.Secure.getString(
                context.contentResolver,
                Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
            ) ?: return false

            val splitter = TextUtils.SimpleStringSplitter(':')
            splitter.setString(enabledServices)
            while (splitter.hasNext()) {
                val entry = splitter.next()
                val parsed = ComponentName.unflattenFromString(entry)
                if (parsed != null && parsed == expectedComponent) {
                    return true
                }
            }
            false
        }.getOrDefault(false)
    }

    override fun openAccessibilitySettings(activity: Activity) {
        runCatching {
            val intent = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.startActivity(intent)
        }
    }

    override fun triggerPollNow(context: Context) {
        QoneAccessibilityAgentService.triggerPollNow(context)
    }
}
