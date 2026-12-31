package ai.quantumweave.qone

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.browser.customtabs.CustomTabColorSchemeParams
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.content.ContextCompat

object CustomTabHelper {

    fun openUrl(context: Context, url: String) {
        val uri = runCatching { Uri.parse(url) }.getOrNull() ?: return
        val scheme = uri.scheme?.lowercase() ?: return
        if (scheme != "http" && scheme != "https") {
            runCatching {
                context.startActivity(Intent(Intent.ACTION_VIEW, uri))
            }
            return
        }

        val obsidian = ContextCompat.getColor(context, R.color.qone_obsidian)
        val emerald = ContextCompat.getColor(context, R.color.qone_emerald)

        val colorParams = CustomTabColorSchemeParams.Builder()
            .setToolbarColor(obsidian)
            .setSecondaryToolbarColor(emerald)
            .setNavigationBarColor(obsidian)
            .build()

        val customTabsIntent = CustomTabsIntent.Builder()
            .setDefaultColorSchemeParams(colorParams)
            .setShowTitle(true)
            .setUrlBarHidingEnabled(true)
            .setShareState(CustomTabsIntent.SHARE_STATE_ON)
            .build()

        val launched = runCatching {
            customTabsIntent.launchUrl(context, uri)
            true
        }.getOrDefault(false)

        if (!launched) {
            runCatching {
                context.startActivity(Intent(Intent.ACTION_VIEW, uri))
            }
        }
    }
}
