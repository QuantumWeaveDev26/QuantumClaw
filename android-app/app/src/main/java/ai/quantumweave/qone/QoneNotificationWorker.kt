package ai.quantumweave.qone

import android.content.Context
import android.webkit.CookieManager
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.TimeUnit

class QoneNotificationWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val cookieHeader = readQoneSessionCookies()
        if (cookieHeader.isNullOrBlank() || !hasValidSessionCookie(cookieHeader)) {
            return@withContext Result.success()
        }

        val prefs = QonePreferences(applicationContext)
        var connection: HttpURLConnection? = null
        try {
            val url = URL(QoneConfig.NOTIFICATIONS_API_URL)
            connection = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 15_000
                readTimeout = 15_000
                useCaches = false
                setRequestProperty("Cookie", cookieHeader)
                setRequestProperty("Accept", "application/json")
                setRequestProperty("User-Agent", QoneConfig.USER_AGENT_TAG)
                setRequestProperty("X-Qone-Client", "android")
                setRequestProperty("X-Qone-App-Version", BuildConfig.VERSION_NAME)
            }

            val statusCode = connection.responseCode
            if (statusCode == HttpURLConnection.HTTP_UNAUTHORIZED ||
                statusCode == HttpURLConnection.HTTP_FORBIDDEN ||
                statusCode == HttpURLConnection.HTTP_NOT_FOUND
            ) {
                return@withContext Result.success()
            }

            if (statusCode !in 200..299) {
                return@withContext if (runAttemptCount < 3) Result.retry() else Result.success()
            }

            val payload = BufferedReader(InputStreamReader(connection.inputStream, Charsets.UTF_8))
                .use { it.readText() }

            val parsed = parseNotifications(payload)
            for (item in parsed.items) {
                if (parsed.quietHoursActive &&
                    item.channelId != NotificationHelper.CHANNEL_SECURITY &&
                    item.channelId != NotificationHelper.CHANNEL_PHONE_ACTIONS
                ) {
                    continue
                }
                if (prefs.hasSeenNotification(item.id)) continue
                NotificationHelper.postNotification(
                    context = applicationContext,
                    notificationId = item.id,
                    channelId = item.channelId,
                    title = item.title,
                    body = item.body,
                    targetUrl = item.url,
                    targetTab = item.tab,
                    deepLinkUrl = item.deepLinkUrl,
                    fallbackWebUrl = item.fallbackWebUrl,
                    actionLabel = item.actionLabel
                )
                prefs.markNotificationSeen(item.id)
            }

            prefs.lastNotificationSyncMs = System.currentTimeMillis()
            Result.success()
        } catch (_: Exception) {
            if (runAttemptCount < 3) Result.retry() else Result.success()
        } finally {
            connection?.disconnect()
        }
    }

    private fun readQoneSessionCookies(): String? {
        return runCatching {
            val cm = CookieManager.getInstance()
            cm.getCookie(QoneConfig.BASE_URL) ?: cm.getCookie(QoneConfig.TODAY_URL)
        }.getOrNull()
    }

    private fun hasValidSessionCookie(cookieHeader: String): Boolean {
        return cookieHeader.split(";")
            .map { it.trim() }
            .any { pair ->
                pair.startsWith("${QoneConfig.SESSION_COOKIE_NAME}=") &&
                    pair.substringAfter("=").isNotBlank()
            }
    }

    private fun parseNotifications(rawJson: String): NotificationSyncPayload {
        val trimmed = rawJson.trim()
        if (trimmed.isEmpty()) return NotificationSyncPayload(false, emptyList())

        var quietHoursActive = false
        val array: JSONArray = runCatching {
            if (trimmed.startsWith("[")) {
                JSONArray(trimmed)
            } else {
                val root = JSONObject(trimmed)
                quietHoursActive = root.optBoolean("quietHoursActive", false)
                root.optJSONArray("notifications")
                    ?: root.optJSONArray("items")
                    ?: root.optJSONArray("data")
                    ?: JSONArray()
            }
        }.getOrElse { return NotificationSyncPayload(false, emptyList()) }

        val result = mutableListOf<MobileNotification>()
        for (i in 0 until array.length()) {
            val obj = array.optJSONObject(i) ?: continue
            val title = obj.optString("title").trim()
            val body = obj.optString("body")
                .ifBlank { obj.optString("message") }
                .ifBlank { obj.optString("summary") }
                .trim()
            if (title.isEmpty() && body.isEmpty()) continue

            val rawChannel = obj.optString("channel")
                .ifBlank { obj.optString("type") }
                .ifBlank { obj.optString("category") }
            val channelId = NotificationHelper.resolveChannelId(rawChannel)

            val rawId = obj.optString("id").trim()
            val stableId = rawId.ifBlank {
                "$channelId|$title|$body".hashCode().toString()
            }

            val url = obj.optNonNullString("targetUrl")
                .ifBlank { obj.optNonNullString("url") }
                .ifBlank { obj.optNonNullString("route") }
                .ifBlank { obj.optNonNullString("deepLink") }
                .takeIf { it.isNotBlank() }

            val deepLinkUrl = obj.optNonNullString("deepLinkUrl")
                .ifBlank { obj.optNonNullString("deep_link_url") }
                .takeIf { it.isNotBlank() }

            val fallbackWebUrl = obj.optNonNullString("fallbackWebUrl")
                .ifBlank { obj.optNonNullString("fallback_web_url") }
                .takeIf { it.isNotBlank() }

            val actionLabel = obj.optNonNullString("actionLabel")
                .ifBlank { obj.optNonNullString("ctaLabel") }
                .takeIf { it.isNotBlank() }

            val tab = obj.optNonNullString("tab")
                .ifBlank { defaultTabForChannel(channelId, rawChannel) }

            result.add(
                MobileNotification(
                    id = stableId,
                    channelId = channelId,
                    title = title.ifBlank { "Qone" },
                    body = body.ifBlank { title },
                    url = url,
                    tab = tab,
                    deepLinkUrl = deepLinkUrl,
                    fallbackWebUrl = fallbackWebUrl,
                    actionLabel = actionLabel
                )
            )
        }
        return NotificationSyncPayload(quietHoursActive, result)
    }

    private fun JSONObject.optNonNullString(key: String): String {
        if (isNull(key)) return ""
        return optString(key, "").trim()
    }

    private fun defaultTabForChannel(channelId: String, rawChannel: String): String {
        if (rawChannel.equals("urgent", ignoreCase = true) ||
            rawChannel.equals("focus_vip", ignoreCase = true)
        ) {
            return "inbox"
        }
        return when (channelId) {
            NotificationHelper.CHANNEL_APPROVALS -> "today"
            NotificationHelper.CHANNEL_SECURITY -> "today"
            NotificationHelper.CHANNEL_PHONE_ACTIONS -> "today"
            else -> "today"
        }
    }

    private data class NotificationSyncPayload(
        val quietHoursActive: Boolean,
        val items: List<MobileNotification>
    )

    private data class MobileNotification(
        val id: String,
        val channelId: String,
        val title: String,
        val body: String,
        val url: String?,
        val tab: String?,
        val deepLinkUrl: String? = null,
        val fallbackWebUrl: String? = null,
        val actionLabel: String? = null
    )

    companion object {
        private const val PERIODIC_WORK_NAME = "qone_notification_sync_periodic"
        private const val IMMEDIATE_WORK_NAME = "qone_notification_sync_now"

        fun schedulePeriodic(context: Context) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()

            val request = PeriodicWorkRequestBuilder<QoneNotificationWorker>(15, TimeUnit.MINUTES)
                .setConstraints(constraints)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 1, TimeUnit.MINUTES)
                .build()

            WorkManager.getInstance(context.applicationContext).enqueueUniquePeriodicWork(
                PERIODIC_WORK_NAME,
                ExistingPeriodicWorkPolicy.KEEP,
                request
            )
        }

        fun triggerImmediateSync(context: Context) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()

            val request = OneTimeWorkRequestBuilder<QoneNotificationWorker>()
                .setConstraints(constraints)
                .build()

            WorkManager.getInstance(context.applicationContext).enqueueUniqueWork(
                IMMEDIATE_WORK_NAME,
                ExistingWorkPolicy.REPLACE,
                request
            )
        }
    }
}
