package ai.quantumweave.qone

import android.app.Activity
import android.content.Context
import android.view.View

/**
 * Play Store flavor stub — 100% Google Play Policy compliant.
 * Contains ZERO AccessibilityService or self-update references or permissions.
 */
object AutopilotBridgeImpl : AutopilotBridge {

    override fun isAutopilotFlavor(): Boolean = false

    override fun isAccessibilityEnabled(context: Context): Boolean = false

    override fun openAccessibilitySettings(activity: Activity) {
        // Intentional no-op on Google Play Store build
    }

    override fun triggerPollNow(context: Context) {
        // Intentional no-op on Google Play Store build
    }

    override fun checkForAppUpdate(activity: Activity, anchorView: View) {
        // Intentional no-op on Google Play Store build (Google Play handles updates)
    }
}
