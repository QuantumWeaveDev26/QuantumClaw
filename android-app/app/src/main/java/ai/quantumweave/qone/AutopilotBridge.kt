package ai.quantumweave.qone

import android.app.Activity
import android.content.Context

/**
 * Clean flavor boundary between Play Store (zero AccessibilityService code) and
 * Personal Autopilot (on-device QoneAccessibilityAgentService).
 */
interface AutopilotBridge {
    fun isAutopilotFlavor(): Boolean
    fun isAccessibilityEnabled(context: Context): Boolean
    fun openAccessibilitySettings(activity: Activity)
    fun triggerPollNow(context: Context)
}
