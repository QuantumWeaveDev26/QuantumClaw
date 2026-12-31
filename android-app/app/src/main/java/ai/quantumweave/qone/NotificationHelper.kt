package ai.quantumweave.qone

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

object NotificationHelper {

    const val CHANNEL_APPROVALS = "qone_approvals"
    const val CHANNEL_DEADLINES = "qone_deadlines"
    const val CHANNEL_SECURITY = "qone_security"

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

        manager.createNotificationChannels(listOf(approvals, deadlines, security))
    }

    fun resolveChannelId(rawChannel: String?): String {
        val value = rawChannel?.lowercase()?.trim().orEmpty()
        return when {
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
        targetTab: String?
    ) {
        if (!canPostNotifications(context)) return

        createChannels(context)

        val resolvedUrl = resolveTargetUrl(targetUrl, targetTab)
        val launchIntent = Intent(context, MainActivity::class.java).apply {
            action = Intent.ACTION_VIEW
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(QoneConfig.EXTRA_TARGET_URL, resolvedUrl)
            if (!targetTab.isNullOrBlank()) {
                putExtra(QoneConfig.EXTRA_TARGET_TAB, targetTab)
            }
        }

        val stableIntId = (notificationId.hashCode() and 0x7FFFFFFF).coerceAtLeast(1000)
        val pendingIntent = PendingIntent.getActivity(
            context,
            stableIntId,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val priority = when (channelId) {
            CHANNEL_APPROVALS, CHANNEL_SECURITY -> NotificationCompat.PRIORITY_HIGH
            else -> NotificationCompat.PRIORITY_DEFAULT
        }

        val accentColor = if (channelId == CHANNEL_SECURITY) {
            Color.parseColor("#DC2626")
        } else {
            Color.parseColor("#10B981")
        }

        val notification = NotificationCompat.Builder(context, channelId)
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
            .build()

        runCatching {
            NotificationManagerCompat.from(context).notify(stableIntId, notification)
        }
    }

    private fun resolveTargetUrl(rawUrl: String?, rawTab: String?): String {
        val url = rawUrl?.trim().orEmpty()
        if (url.startsWith("https://${QoneConfig.HOST}")) {
            return url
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
