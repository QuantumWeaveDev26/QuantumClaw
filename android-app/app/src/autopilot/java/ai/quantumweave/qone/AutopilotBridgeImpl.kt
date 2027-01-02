package ai.quantumweave.qone

import android.accessibilityservice.AccessibilityServiceInfo
import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.text.TextUtils
import android.view.View
import android.view.accessibility.AccessibilityManager
import android.widget.Toast
import androidx.core.content.FileProvider
import com.google.android.material.snackbar.Snackbar
import ai.quantumweave.qone.autopilot.QoneAccessibilityAgentService
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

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

    @Volatile
    private var updateCheckedThisProcess = false

    override fun checkForAppUpdate(activity: Activity, anchorView: View) {
        if (updateCheckedThisProcess) return
        updateCheckedThisProcess = true

        thread(name = "qone-update-check") {
            var conn: HttpURLConnection? = null
            try {
                conn = (URL("${BuildConfig.BASE_URL}/api/mobile/version").openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 8_000
                    readTimeout = 8_000
                    useCaches = false
                }
                if (conn.responseCode !in 200..299) return@thread
                val body = conn.inputStream.bufferedReader().use { it.readText() }
                val root = JSONObject(body)
                val ap = root.optJSONObject("autopilot") ?: return@thread
                val latestCode = ap.optInt("versionCode", 0)
                val latestName = ap.optString("versionName", "")
                val downloadUrl = ap.optString("downloadUrl", "${BuildConfig.BASE_URL}/qone-autopilot.apk")

                if (latestCode > BuildConfig.VERSION_CODE && downloadUrl.isNotBlank()) {
                    activity.runOnUiThread {
                        if (activity.isFinishing || activity.isDestroyed) return@runOnUiThread
                        Snackbar.make(
                            anchorView,
                            "Qone Autopilot $latestName available",
                            Snackbar.LENGTH_INDEFINITE
                        ).setAction("Update") {
                            downloadAndInstallApk(activity, anchorView, downloadUrl)
                        }.show()
                    }
                }
            } catch (_: Exception) {
                // Silent best-effort update check
            } finally {
                conn?.disconnect()
            }
        }
    }

    private fun downloadAndInstallApk(activity: Activity, anchorView: View, downloadUrl: String) {
        Toast.makeText(activity, "Downloading Qone Autopilot update…", Toast.LENGTH_SHORT).show()
        thread(name = "qone-apk-download") {
            var conn: HttpURLConnection? = null
            try {
                val updatesDir = File(activity.cacheDir, "updates").apply { mkdirs() }
                val apkFile = File(updatesDir, "qone-autopilot-update.apk")
                val cacheBust = if (downloadUrl.contains("?")) "&t=${System.currentTimeMillis()}" else "?t=${System.currentTimeMillis()}"
                conn = (URL("$downloadUrl$cacheBust").openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 15_000
                    readTimeout = 45_000
                    useCaches = false
                }
                if (conn.responseCode !in 200..299) throw IllegalStateException("HTTP ${conn.responseCode}")
                conn.inputStream.use { input ->
                    FileOutputStream(apkFile).use { output ->
                        input.copyTo(output)
                    }
                }
                if (apkFile.length() < 100_000L) throw IllegalStateException("Incomplete APK download")

                val contentUri = FileProvider.getUriForFile(
                    activity,
                    "${activity.packageName}.fileprovider",
                    apkFile
                )
                activity.runOnUiThread {
                    if (activity.isFinishing || activity.isDestroyed) return@runOnUiThread
                    val launchInstaller = {
                        val installIntent = Intent(Intent.ACTION_VIEW).apply {
                            setDataAndType(contentUri, "application/vnd.android.package-archive")
                            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        }
                        runCatching { activity.startActivity(installIntent) }
                            .onFailure {
                                runCatching {
                                    activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(downloadUrl)))
                                }
                            }
                    }
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !activity.packageManager.canRequestPackageInstalls()) {
                        Toast.makeText(activity, "Allow Qone Autopilot to install updates, then tap Install.", Toast.LENGTH_LONG).show()
                        Snackbar.make(
                            anchorView,
                            "Update downloaded — tap Install",
                            Snackbar.LENGTH_INDEFINITE
                        ).setAction("Install") {
                            if (activity.packageManager.canRequestPackageInstalls()) {
                                launchInstaller()
                            } else {
                                runCatching {
                                    activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(downloadUrl)))
                                }
                            }
                        }.show()
                        runCatching {
                            val permIntent = Intent(
                                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                Uri.parse("package:${activity.packageName}")
                            ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                            activity.startActivity(permIntent)
                        }
                        return@runOnUiThread
                    }
                    launchInstaller()
                }
            } catch (_: Exception) {
                activity.runOnUiThread {
                    Toast.makeText(activity, "Opening browser to download latest Qone Autopilot APK…", Toast.LENGTH_SHORT).show()
                    runCatching {
                        activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(downloadUrl)))
                    }
                }
            } finally {
                conn?.disconnect()
            }
        }
    }
}
