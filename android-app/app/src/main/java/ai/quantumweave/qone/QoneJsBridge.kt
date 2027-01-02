package ai.quantumweave.qone

import android.webkit.JavascriptInterface

class QoneJsBridge(
    private val host: HostCallbacks
) {

    interface HostCallbacks {
        fun onTriggerVoiceInput()
        fun onSetVoiceFabVisible(visible: Boolean)
        fun onSetBiometricLock(enabled: Boolean): Boolean
        fun onIsBiometricLockEnabled(): Boolean
        fun onOpenExternalUrl(url: String)
        fun onOpenAppDeepLink(deepLinkUrl: String, fallbackWebUrl: String)
        fun onShareText(title: String, text: String)
        fun onVibrateLight()
        fun onSyncNotificationsNow()
        fun onWebTabChanged(tab: String)
        fun onGetPendingSharedFileInfo(): String
        fun onRefreshLocation()
        fun onIsAutopilotFlavor(): Boolean
        fun onIsAutopilotEnabled(): Boolean
        fun onOpenAccessibilitySettings()
        fun onTriggerAutopilotPollNow()
    }

    @JavascriptInterface
    fun getAppVersion(): String = BuildConfig.VERSION_NAME

    @JavascriptInterface
    fun isAndroidApp(): Boolean = true

    @JavascriptInterface
    fun triggerVoiceInput() {
        host.onTriggerVoiceInput()
    }

    @JavascriptInterface
    fun requestVoiceInput() {
        host.onTriggerVoiceInput()
    }

    @JavascriptInterface
    fun setVoiceFabVisible(visible: Boolean) {
        host.onSetVoiceFabVisible(visible)
    }

    @JavascriptInterface
    fun setBiometricLock(enabled: Boolean): Boolean {
        return host.onSetBiometricLock(enabled)
    }

    @JavascriptInterface
    fun isBiometricLockEnabled(): Boolean {
        return host.onIsBiometricLockEnabled()
    }

    @JavascriptInterface
    fun isBiometricLocked(): Boolean {
        return host.onIsBiometricLockEnabled()
    }

    @JavascriptInterface
    fun openExternalUrl(url: String) {
        if (url.isNotBlank()) {
            host.onOpenExternalUrl(url)
        }
    }

    @JavascriptInterface
    fun openAppDeepLink(deepLinkUrl: String?, fallbackWebUrl: String?) {
        val cleanDeepLink = deepLinkUrl?.trim().orEmpty()
        val cleanFallback = fallbackWebUrl?.trim().orEmpty()
        if (cleanDeepLink.isNotEmpty() || cleanFallback.isNotEmpty()) {
            host.onOpenAppDeepLink(cleanDeepLink, cleanFallback)
        }
    }

    @JavascriptInterface
    fun shareText(title: String, text: String) {
        if (text.isNotBlank()) {
            host.onShareText(title, text)
        }
    }

    @JavascriptInterface
    fun vibrateLight() {
        host.onVibrateLight()
    }

    @JavascriptInterface
    fun hapticFeedback() {
        host.onVibrateLight()
    }

    @JavascriptInterface
    fun hapticFeedback(style: String?) {
        host.onVibrateLight()
    }

    @JavascriptInterface
    fun syncNotificationsNow() {
        host.onSyncNotificationsNow()
    }

    @JavascriptInterface
    fun onActiveTabChanged(tab: String) {
        if (tab.isNotBlank()) {
            host.onWebTabChanged(tab)
        }
    }

    @JavascriptInterface
    fun getPendingSharedFileInfo(): String {
        return host.onGetPendingSharedFileInfo()
    }

    @JavascriptInterface
    fun refreshLocation() {
        host.onRefreshLocation()
    }

    @JavascriptInterface
    fun isAutopilotFlavor(): Boolean {
        return host.onIsAutopilotFlavor()
    }

    @JavascriptInterface
    fun isAutopilotEnabled(): Boolean {
        return host.onIsAutopilotEnabled()
    }

    @JavascriptInterface
    fun openAccessibilitySettings() {
        host.onOpenAccessibilitySettings()
    }

    @JavascriptInterface
    fun triggerAutopilotPollNow() {
        host.onTriggerAutopilotPollNow()
    }
}
