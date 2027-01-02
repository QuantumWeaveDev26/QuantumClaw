package ai.quantumweave.qone

import android.net.Uri

object QoneConfig {
    const val HOST = "qone.agentarjun.tech"
    const val BASE_URL = "https://qone.agentarjun.tech"
    const val TODAY_URL = "$BASE_URL/today"
    const val BROWSER_URL = "$BASE_URL/browser"
    const val NOTIFICATIONS_API_URL = "$BASE_URL/api/mobile/notifications"
    const val LOCATION_API_URL = "$BASE_URL/api/mobile/location"
    const val USER_AGENT_TAG = "QoneAndroid/1.0"
    const val SESSION_COOKIE_NAME = "qclaw_session"
    const val CUSTOM_SCHEME = "qone"

    const val EXTRA_TARGET_URL = "ai.quantumweave.qone.extra.TARGET_URL"
    const val EXTRA_TARGET_TAB = "ai.quantumweave.qone.extra.TARGET_TAB"

    val VALID_TABS = setOf("today", "inbox", "work", "browser", "settings")

    fun urlForTab(tab: String): String {
        val clean = tab.lowercase().trim()
        return when (clean) {
            "browser" -> BROWSER_URL
            "inbox", "work", "settings", "today" -> "$TODAY_URL?tab=$clean"
            else -> TODAY_URL
        }
    }

    fun shouldOpenInCustomTab(url: String): Boolean {
        val uri = runCatching { Uri.parse(url) }.getOrNull() ?: return false
        val scheme = uri.scheme?.lowercase() ?: return false
        if (scheme != "http" && scheme != "https") return false

        val host = uri.host?.lowercase() ?: return true
        val path = uri.path?.lowercase() ?: ""

        // Never open Google OAuth or OAuth start endpoints inside Android WebView
        if (host == "accounts.google.com" || host.endsWith(".accounts.google.com")) {
            return true
        }
        if (path.contains("/api/oauth/google/")) {
            return true
        }

        // Open all external non-Qone websites in Chrome Custom Tabs
        return host != HOST
    }

    fun isInternalQoneUrl(url: String): Boolean {
        val uri = runCatching { Uri.parse(url) }.getOrNull() ?: return false
        val scheme = uri.scheme?.lowercase() ?: return false
        val host = uri.host?.lowercase() ?: return false
        return scheme == "https" && host == HOST
    }

    fun resolveDeepLinkUri(uri: Uri?): String? {
        if (uri == null) return null
        val scheme = uri.scheme?.lowercase() ?: return null

        return when (scheme) {
            "https" -> {
                if (uri.host?.lowercase() == HOST) {
                    val path = uri.path.orEmpty()
                    if (path.isEmpty() || path == "/") {
                        TODAY_URL
                    } else {
                        uri.toString()
                    }
                } else {
                    null
                }
            }
            CUSTOM_SCHEME -> {
                val host = uri.host?.lowercase().orEmpty()
                val path = uri.path.orEmpty().trimStart('/')
                val query = uri.encodedQuery?.let { "?$it" }.orEmpty()
                when {
                    host == "browser" || path == "browser" -> "$BROWSER_URL$query"
                    host in setOf("inbox", "work", "settings") -> {
                        val suffix = if (query.isEmpty()) "?tab=$host" else "$query&tab=$host"
                        "$TODAY_URL$suffix"
                    }
                    host == "today" || host == "oauth-return" || host.isEmpty() -> {
                        val targetPath = if (path.isNotEmpty()) "/$path" else "/today"
                        "$BASE_URL$targetPath$query"
                    }
                    else -> {
                        val targetPath = if (path.isNotEmpty()) "/$host/$path" else "/$host"
                        "$BASE_URL$targetPath$query"
                    }
                }
            }
            else -> null
        }
    }

    fun buildSharedUrl(
        sharedText: String,
        sharedMime: String? = null,
        sharedName: String? = null
    ): String {
        val builder = Uri.parse(TODAY_URL).buildUpon()
            .appendQueryParameter("shared", sharedText)
        if (!sharedMime.isNullOrBlank()) {
            builder.appendQueryParameter("shared_mime", sharedMime)
        }
        if (!sharedName.isNullOrBlank()) {
            builder.appendQueryParameter("shared_name", sharedName)
        }
        return builder.build().toString()
    }

    fun inferTabFromUrl(url: String?): String? {
        if (url.isNullOrBlank()) return null
        val uri = runCatching { Uri.parse(url) }.getOrNull() ?: return null
        if (uri.host?.lowercase() != HOST) return null
        val path = uri.path?.lowercase().orEmpty()
        if (path.startsWith("/browser")) return "browser"
        if (path.startsWith("/today")) {
            val tabParam = uri.getQueryParameter("tab")?.lowercase()
            return if (tabParam in VALID_TABS) tabParam else "today"
        }
        return null
    }

    fun shouldHideChromeForUrl(url: String?): Boolean {
        if (url.isNullOrBlank()) return false
        val uri = runCatching { Uri.parse(url) }.getOrNull() ?: return false
        val path = uri.path?.lowercase().orEmpty()
        return path.startsWith("/login") || path.startsWith("/privacy") || path.startsWith("/terms")
    }
}
