package ai.quantumweave.qone

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

object NotificationHelper {

    const val CHANNEL_APPROVALS = "qone_approvals"
    const val CHANNEL_DEADLINES = "qone_deadlines"
    const val CHANNEL_SECURITY = "qone_security"
    const val CHANNEL_PHONE_ACTIONS = "qone_phone_actions"

    const val EXTRA_DEEP_LINK_URL = "ai.quantumweave.qone.extra.DEEP_LINK_URL"
    const val EXTRA_FALLBACK_WEB_URL = "ai.quantumweave.qone.extra.FALLBACK_WEB_URL"
    const val EXTRA_NOTIFICATION_ID = "ai.quantumweave.qone.extra.NOTIFICATION_ID"

    private const val CHANNEL_PHONE_ACTIONS_NAME = "Phone App Actions & VIP Alerts"
    private const val CHANNEL_PHONE_ACTIONS_DESC =
        "Instant phone app handoffs, prepared bookings, and VIP Focus alerts from Qone."

    fun createChannels(context: Context) {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

        val approvals = NotificationChannel(
            CHANNEL_APPROVALS,
            context.getString(R.string.channel_approvals_name),
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = context.getString(R.string.channel_approvals_desc)
            enableLights(true)
            lightColor = Color.parseColor("#10B981")
            enableVibration(true)
        }

        val deadlines = NotificationChannel(
            CHANNEL_DEADLINES,
            context.getString(R.string.channel_deadlines_name),
            NotificationManager.IMPORTANCE_DEFAULT
        ).apply {
            description = context.getString(R.string.channel_deadlines_desc)
            enableLights(true)
            lightColor = Color.parseColor("#10B981")
        }

        val security = NotificationChannel(
            CHANNEL_SECURITY,
            context.getString(R.string.channel_security_name),
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = context.getString(R.string.channel_security_desc)
            enableLights(true)
            lightColor = Color.parseColor("#DC2626")
            enableVibration(true)
        }

        val phoneActions = NotificationChannel(
            CHANNEL_PHONE_ACTIONS,
            CHANNEL_PHONE_ACTIONS_NAME,
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = CHANNEL_PHONE_ACTIONS_DESC
            enableLights(true)
            lightColor = Color.parseColor("#10B981")
            enableVibration(true)
        }

        manager.createNotificationChannels(listOf(approvals, deadlines, security, phoneActions))
    }

    fun resolveChannelId(rawChannel: String?): String {
        val value = rawChannel?.lowercase()?.trim().orEmpty()
        return when {
            value == CHANNEL_PHONE_ACTIONS ||
                value == "phone_action" ||
                value == "focus_vip" ||
                value.contains("phone_action") ||
                value.contains("focus_vip") ||
                value.contains("vip") -> CHANNEL_PHONE_ACTIONS

            value == CHANNEL_APPROVALS ||
                value.contains("approv") ||
                value.contains("draft") ||
                value.contains("urgent") ||
                value.contains("action") -> CHANNEL_APPROVALS

            value == CHANNEL_SECURITY ||
                value.contains("secur") ||
                value.contains("auth") ||
                value.contains("oauth") ||
                value.contains("login") ||
                value.contains("warn") ||
                value.contains("alert") -> CHANNEL_SECURITY

            else -> CHANNEL_DEADLINES
        }
    }

    fun canPostNotifications(context: Context): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) return false
        }
        return NotificationManagerCompat.from(context).areNotificationsEnabled()
    }

    fun postNotification(
        context: Context,
        notificationId: String,
        channelId: String,
        title: String,
        body: String,
        targetUrl: String?,
        targetTab: String?,
        deepLinkUrl: String? = null,
        fallbackWebUrl: String? = null,
        actionLabel: String? = null
    ) {
        if (!canPostNotifications(context)) return

        createChannels(context)

        val resolvedUrl = resolveTargetUrl(targetUrl, targetTab)
        val stableIntId = (notificationId.hashCode() and 0x7FFFFFFF).coerceAtLeast(1000)
        val cleanDeepLink = deepLinkUrl?.trim().orEmpty()
        val cleanFallback = fallbackWebUrl?.trim().orEmpty()
        val hasAppDeepLink = cleanDeepLink.isNotEmpty() || cleanFallback.isNotEmpty()

        val launchIntent = Intent(context, MainActivity::class.java).apply {
            action = Intent.ACTION_VIEW
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(QoneConfig.EXTRA_TARGET_URL, resolvedUrl)
            putExtra(EXTRA_NOTIFICATION_ID, stableIntId)
            if (!targetTab.isNullOrBlank()) {
                putExtra(QoneConfig.EXTRA_TARGET_TAB, targetTab)
            }
            if (cleanDeepLink.isNotEmpty()) {
                putExtra(EXTRA_DEEP_LINK_URL, cleanDeepLink)
            }
            if (cleanFallback.isNotEmpty()) {
                putExtra(EXTRA_FALLBACK_WEB_URL, cleanFallback)
            }
        }

        val pendingIntent = PendingIntent.getActivity(
            context,
            stableIntId,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val priority = when (channelId) {
            CHANNEL_APPROVALS, CHANNEL_SECURITY, CHANNEL_PHONE_ACTIONS -> NotificationCompat.PRIORITY_HIGH
            else -> NotificationCompat.PRIORITY_DEFAULT
        }

        val accentColor = if (channelId == CHANNEL_SECURITY) {
            Color.parseColor("#DC2626")
        } else {
            Color.parseColor("#10B981")
        }

        val builder = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(R.drawable.ic_stat_qone)
            .setColor(accentColor)
            .setContentTitle(title.ifBlank { context.getString(R.string.app_name) })
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(priority)
            .setCategory(
                if (channelId == CHANNEL_SECURITY) {
                    NotificationCompat.CATEGORY_ALARM
                } else {
                    NotificationCompat.CATEGORY_MESSAGE
                }
            )
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)

        if (hasAppDeepLink) {
            val actionIntent = Intent(launchIntent)
            val actionRequestCode = ((stableIntId xor 0x20000000) and 0x7FFFFFFF).coerceAtLeast(1000)
            val actionPendingIntent = PendingIntent.getActivity(
                context,
                actionRequestCode,
                actionIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val buttonLabel = actionLabel?.trim().takeIf { !it.isNullOrEmpty() } ?: "Open App"
            builder.addAction(R.drawable.ic_stat_qone, buttonLabel, actionPendingIntent)
        }

        runCatching {
            NotificationManagerCompat.from(context).notify(stableIntId, builder.build())
        }
    }

    private fun resolveTargetUrl(rawUrl: String?, rawTab: String?): String {
        val url = rawUrl?.trim().orEmpty()
        if (url.startsWith("https://${QoneConfig.HOST}")) {
            return url
        }
        if (url.startsWith("${QoneConfig.CUSTOM_SCHEME}://")) {
            val resolved = QoneConfig.resolveDeepLinkUri(runCatching { Uri.parse(url) }.getOrNull())
            if (!resolved.isNullOrBlank()) return resolved
        }
        if (url.startsWith("/")) {
            return "${QoneConfig.BASE_URL}$url"
        }
        val tab = rawTab?.lowercase()?.trim()
        if (!tab.isNullOrBlank()) {
            return QoneConfig.urlForTab(tab)
        }
        return QoneConfig.TODAY_URL
    }
}
