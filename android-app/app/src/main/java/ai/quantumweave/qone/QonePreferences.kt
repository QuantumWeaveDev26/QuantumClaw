package ai.quantumweave.qone

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray

class QonePreferences(context: Context) {

    private val prefs: SharedPreferences =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    var isBiometricLockEnabled: Boolean
        get() = prefs.getBoolean(KEY_BIOMETRIC_LOCK_ENABLED, false)
        set(value) {
            prefs.edit().putBoolean(KEY_BIOMETRIC_LOCK_ENABLED, value).apply()
        }

    var hasRequestedNotificationPermission: Boolean
        get() = prefs.getBoolean(KEY_NOTIF_PERM_REQUESTED, false)
        set(value) {
            prefs.edit().putBoolean(KEY_NOTIF_PERM_REQUESTED, value).apply()
        }

    var hasRequestedLocationPermission: Boolean
        get() = prefs.getBoolean(KEY_LOCATION_PERM_REQUESTED, false)
        set(value) {
            prefs.edit().putBoolean(KEY_LOCATION_PERM_REQUESTED, value).apply()
        }

    var lastLocationSyncMs: Long
        get() = prefs.getLong(KEY_LAST_LOCATION_SYNC_MS, 0L)
        set(value) {
            prefs.edit().putLong(KEY_LAST_LOCATION_SYNC_MS, value).apply()
        }

    var hasDismissedAutopilotPrompt: Boolean
        get() = prefs.getBoolean(KEY_AUTOPILOT_PROMPT_DISMISSED, false)
        set(value) {
            prefs.edit().putBoolean(KEY_AUTOPILOT_PROMPT_DISMISSED, value).apply()
        }

    var lastNotificationSyncMs: Long
        get() = prefs.getLong(KEY_LAST_NOTIF_SYNC_MS, 0L)
        set(value) {
            prefs.edit().putLong(KEY_LAST_NOTIF_SYNC_MS, value).apply()
        }

    @Synchronized
    fun hasSeenNotification(id: String): Boolean {
        return loadSeenNotificationIds().contains(id)
    }

    @Synchronized
    fun markNotificationSeen(id: String) {
        val list = loadSeenNotificationIds().toMutableList()
        list.remove(id)
        list.add(id)
        while (list.size > MAX_SEEN_NOTIFICATIONS) {
            list.removeAt(0)
        }
        val array = JSONArray()
        list.forEach { array.put(it) }
        prefs.edit().putString(KEY_SEEN_NOTIFICATION_IDS, array.toString()).apply()
    }

    private fun loadSeenNotificationIds(): List<String> {
        val raw = prefs.getString(KEY_SEEN_NOTIFICATION_IDS, null) ?: return emptyList()
        return runCatching {
            val arr = JSONArray(raw)
            buildList(arr.length()) {
                for (i in 0 until arr.length()) {
                    val value = arr.optString(i)
                    if (value.isNotBlank()) add(value)
                }
            }
        }.getOrDefault(emptyList())
    }

    companion object {
        private const val PREFS_NAME = "qone_prefs"
        const val KEY_BIOMETRIC_LOCK_ENABLED = "biometric_lock_enabled"
        private const val KEY_NOTIF_PERM_REQUESTED = "notif_permission_requested"
        private const val KEY_LOCATION_PERM_REQUESTED = "location_permission_requested"
        private const val KEY_LAST_LOCATION_SYNC_MS = "last_location_sync_ms"
        private const val KEY_AUTOPILOT_PROMPT_DISMISSED = "autopilot_prompt_dismissed"
        private const val KEY_LAST_NOTIF_SYNC_MS = "last_notif_sync_ms"
        private const val KEY_SEEN_NOTIFICATION_IDS = "seen_notification_ids"
        private const val MAX_SEEN_NOTIFICATIONS = 200
    }
}
