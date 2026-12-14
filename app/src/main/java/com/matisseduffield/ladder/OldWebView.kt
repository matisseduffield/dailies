package com.matisseduffield.ladder

import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.webkit.WebView
import androidx.activity.ComponentActivity

/**
 * The pages are drawn by the phone's own browser engine (Android System WebView,
 * or Chrome on some phones), which Google Play keeps up to date. On a phone that
 * never updated the one it came with, the home screen came up empty. So an engine
 * older than the pages need isn't given them: a plain prompt opens the engine's
 * Google Play page instead. An engine whose version can't be read counts as fine.
 */
class OldWebView(private val activity: ComponentActivity) {
    private companion object {
        // Chrome 111 (March 2023): the newest things the pages use (100dvh, @container, color-mix).
        const val OLDEST = 111
        val ENGINE = Regex("Chrome/(\\d+)")
    }

    private var open = false

    fun tooOld(web: WebView): Boolean {
        val version = runCatching { ENGINE.find(web.settings.userAgentString)?.groupValues?.get(1)?.toIntOrNull() }.getOrNull()
        return version != null && version < OLDEST
    }

    /** Call from onResume while the engine is too old: the prompt is there again after a look at Google Play. */
    fun ask() {
        if (open || activity.isFinishing) return
        val engine = runCatching { WebView.getCurrentWebViewPackage() }.getOrNull()
        val id = engine?.packageName ?: "com.google.android.webview"
        val name = runCatching { engine?.applicationInfo?.let { activity.packageManager.getApplicationLabel(it).toString() } }.getOrNull()
            ?.takeIf { it.isNotBlank() } ?: "Android System WebView"
        open = true
        AlertDialog.Builder(activity)
            .setTitle("Update needed")
            .setMessage("Dailies needs a newer version of $name.")
            .setPositiveButton("Update") { _, _ -> openStore(id) }
            .setCancelable(false)
            .setOnDismissListener { open = false }
            .show()
    }

    private fun openStore(id: String) {
        val play = Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$id")).setPackage("com.android.vending")
        try {
            activity.startActivity(play)
        } catch (_: ActivityNotFoundException) {
            runCatching { activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=$id"))) }
        }
    }
}
