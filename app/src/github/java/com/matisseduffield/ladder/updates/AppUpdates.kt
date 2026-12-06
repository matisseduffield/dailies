package com.matisseduffield.ladder.updates

import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import androidx.activity.ComponentActivity
import androidx.lifecycle.lifecycleScope
import com.matisseduffield.ladder.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import java.io.File
import org.json.JSONObject

/**
 * Copies installed from the APK on GitHub: when a newer version is out, a plain
 * prompt sends people to Google Play for it. Updates come only from the store
 * now; this copy no longer downloads or installs anything itself.
 */
@Suppress("UNUSED_PARAMETER")
class AppUpdates(private val activity: ComponentActivity, send: (JSONObject) -> Unit) {
    private companion object {
        const val CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000L
    }

    private var lastUpdateCheck = 0L
    private var promptOpen = false

    // "Not now" holds for as long as the app stays running.
    private var declined = 0

    /** Call from onCreate. [firstCreate] is false when the activity is being rebuilt. */
    fun start(firstCreate: Boolean) {
        // Left behind by the old self-updater.
        if (firstCreate) {
            activity.lifecycleScope.launch(Dispatchers.IO) { File(activity.cacheDir, "updates").deleteRecursively() }
        }
    }

    fun onResume() {
        val now = System.currentTimeMillis()
        if (promptOpen || now - lastUpdateCheck < CHECK_INTERVAL_MS) return
        lastUpdateCheck = now
        activity.lifecycleScope.launch {
            val code = UpdateManager.newerVersion() ?: return@launch
            if (!activity.isFinishing && !promptOpen && code != declined) offer(code)
        }
    }

    // The page's update card and its Check for updates are for the old self-updater: nothing to do.
    fun onPageReady() = Unit
    fun installPending() = Unit
    fun checkNow() = Unit

    private fun offer(code: Int) {
        promptOpen = true
        AlertDialog.Builder(activity)
            .setTitle("Update available")
            .setMessage(
                "A new version of Dailies is available on Google Play.\n\n" +
                    "This copy wasn't installed from Google Play, so Play can't update it. Uninstall it, " +
                    "then install Dailies from Google Play. Your streaks and stats on this phone won't carry over.",
            )
            .setPositiveButton("Open Google Play") { _, _ -> openPlay() }
            .setNegativeButton("Not now") { _, _ -> declined = code }
            .setOnDismissListener { promptOpen = false }
            .show()
    }

    private fun openPlay() {
        val id = BuildConfig.APPLICATION_ID
        val store = Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$id")).setPackage("com.android.vending")
        try {
            activity.startActivity(store)
        } catch (_: ActivityNotFoundException) {
            runCatching { activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=$id"))) }
        }
    }
}
