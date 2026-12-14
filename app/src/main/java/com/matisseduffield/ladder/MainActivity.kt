package com.matisseduffield.ladder

import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Bitmap
import android.os.Bundle
import android.os.SystemClock
import android.view.HapticFeedbackConstants
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.net.toUri
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.lifecycleScope
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.matisseduffield.ladder.updates.AppUpdates
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * Hosts web/index.html, the hub, and the games in the folders beside it
 * (bundled as assets) in a WebView. The asset loader serves them from a real
 * https origin, so localStorage behaves exactly as it does in a browser. A
 * message bridge, limited to that origin, lets a page drive Back, sharing,
 * haptics and update checks.
 */
class MainActivity : ComponentActivity() {
    private companion object {
        const val APP_HOST = WebViewAssetLoader.DEFAULT_DOMAIN
        const val APP_ORIGIN = "https://$APP_HOST"
        const val START_URL = "$APP_ORIGIN/assets/index.html"
        // A group's invite link: https://dailies.teloone.au/g/<code>.
        const val SITE_HOST = "dailies.teloone.au"
        val JOIN_LINK = Regex("^/g/([A-Za-z]{4})/?$")
        const val BRIDGE_NAME = "ladderApp"
        const val CLOCK_NAME = "ladderClock"
        const val CLOCK_INTERVAL_MS = 15 * 60 * 1000L
        // A failed check goes again while the app is open: a phone just
        // restarted is often a minute away from a signal.
        val CLOCK_RETRIES_MS = longArrayOf(0, 10_000, 30_000, 90_000)

        // A game's ladderBack() closes a sheet or leaves practice, and says
        // whether it did anything. If not, Back goes to the page before it.
        const val BACK_JS = "(() => typeof ladderBack === 'function' && ladderBack() === true)()"
    }

    private lateinit var web: WebView
    private val clock by lazy { TrustedClock(this) }
    private var lastClockCheck = 0L
    private var clockCheck: Job? = null
    private var renderGone = false
    private val updates = AppUpdates(this, ::send)
    private val oldWebView = OldWebView(this)
    // The phone's browser engine is too old for the pages: nothing is loaded, a prompt asks for its update.
    private var engineTooOld = false
    private var page: JavaScriptReplyProxy? = null
    private var pageWantsBack = false
    // A game tapped on the wide widget: the hub opens first, then the game, so Back goes to the hub.
    private var widgetGame: String? = null

    // With the bridge, Back is only intercepted while there's somewhere to go
    // back to (a game's "back" message, or the hub behind a game), so the
    // system's predictive back gesture works on the hub.
    private val pageBack = object : OnBackPressedCallback(false) {
        override fun handleOnBackPressed() {
            web.evaluateJavascript(BACK_JS) { handled ->
                if (handled != "true" && web.canGoBack()) web.goBack()
            }
        }
    }

    private fun updateBack() {
        pageBack.isEnabled = pageWantsBack || web.canGoBack()
    }

    // Light or dark as picked in Settings (the page sends it); System follows the phone.
    private fun showBars(mode: String) {
        val night = when (mode) {
            "dark" -> true
            "light" -> false
            else -> (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        }
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = !night
            isAppearanceLightNavigationBars = !night
        }
    }

    // Asking to send the daily reminder (Android 13 and later ask; before that it's allowed).
    private val askNotifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) {
        send(JSONObject().put("type", "notifications").put("allowed", Reminders.allowed(this)))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        WindowCompat.setDecorFitsSystemWindows(window, false)
        showBars("system")

        val assets = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        web = WebView(this).apply {
            setBackgroundColor(getColor(R.color.page_bg))
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            // Follow the phone's font size setting.
            settings.textZoom = (resources.configuration.fontScale * 100).toInt()
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest,
                ): WebResourceResponse? = assets.shouldInterceptRequest(request.url)

                override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
                    pageWantsBack = false
                }

                // The hub is the bottom of the stack, however it was reached
                // (an invite link opens it as ?join=<code>), so Back there leaves the app.
                override fun onPageFinished(view: WebView, url: String) {
                    if (url.substringBefore('?') == START_URL) {
                        view.clearHistory()
                        widgetGame?.let { widgetGame = null; view.loadUrl("$APP_ORIGIN/assets/$it/index.html") }
                    }
                    updateBack()
                }

                override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) {
                    updateBack()
                }

                // If Android ends the page's renderer (low memory), start the
                // screen again rather than letting the whole app crash.
                override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                    // From the hub, not the page that may have run it out of memory.
                    renderGone = true
                    recreate()
                    return true
                }

                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    if (request.url.host == APP_HOST) return false
                    val opened = runCatching { startActivity(Intent(Intent.ACTION_VIEW, request.url)) }.isSuccess
                    // An email link no app on the phone takes: the page shows the address to copy.
                    if (!opened && request.url.scheme == "mailto") send(JSONObject().put("type", "noMail"))
                    return true
                }
            }
        }

        val root = FrameLayout(this).apply {
            setBackgroundColor(getColor(R.color.page_bg))
            addView(web)
        }
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
            )
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            view.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
            WindowInsetsCompat.CONSUMED
        }
        setContentView(root)

        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(web, BRIDGE_NAME, setOf(APP_ORIGIN)) { _, message, origin, isMainFrame, reply ->
                if (isMainFrame && origin == APP_ORIGIN.toUri()) onPageMessage(message, reply)
            }
            onBackPressedDispatcher.addCallback(this, pageBack)
        } else {
            // Older WebView without the bridge: always ask the page first.
            onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    web.evaluateJavascript(BACK_JS) { handled ->
                        if (handled == "true") return@evaluateJavascript
                        if (web.canGoBack()) web.goBack() else moveTaskToBack(true)
                    }
                }
            })
        }
        web.addJavascriptInterface(clock, CLOCK_NAME)
        engineTooOld = oldWebView.tooOld(web)
        if (engineTooOld) return
        // A theme or font change, or Android ending the app in the background,
        // rebuilds the screen: carry on with the page that was open. It loads
        // afresh, so it reads the clock, says hello and takes the new colours.
        // An invite link that opened the app opens the hub, which offers to join;
        // the link was taken then, so a rebuild doesn't take it again.
        val linked = if (savedInstanceState == null) joinQuery(intent) else null
        widgetGame = if (savedInstanceState == null) Widgets.gameIn(intent) else null
        if (linked != null) web.loadUrl(START_URL + linked)
        else if (widgetGame != null) web.loadUrl(START_URL)
        else if (savedInstanceState?.let { web.restoreState(it) } == null) web.loadUrl(START_URL)

        updates.start(firstCreate = savedInstanceState == null)
    }

    // Out of sight, the page's timers stop entirely; they resume (and catch
    // up with a new day) as soon as the app is back.
    override fun onResume() {
        super.onResume()
        web.onResume()
        web.resumeTimers()
        if (engineTooOld) return oldWebView.ask()
        maybeCheckClock()
        updates.onResume()
        // Back from Settings: tell the page whether notifications are allowed now.
        web.evaluateJavascript("window.ladderAsk && ladderAsk()", null)
    }

    override fun onPause() {
        clockCheck?.cancel()
        web.onPause()
        web.pauseTimers()
        super.onPause()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        if (!renderGone) web.saveState(outState)
    }

    override fun onDestroy() {
        web.destroy()
        super.onDestroy()
    }

    // An invite link opened while the app is running, in front or behind.
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        joinQuery(intent)?.let { web.loadUrl(START_URL + it) }
        Widgets.gameIn(intent)?.let { widgetGame = it; web.loadUrl(START_URL) }
    }

    /**
     * For a group's invite link opened on the phone, the hub's query that offers
     * to join (?join=<code>, as the website has it); null for anything else.
     */
    private fun joinQuery(intent: Intent?): String? {
        if (intent?.action != Intent.ACTION_VIEW) return null
        val link = intent.data ?: return null
        intent.data = null
        if (link.scheme != "https" || link.host != SITE_HOST) return null
        val code = JOIN_LINK.matchEntire(link.path ?: "")?.groupValues?.get(1) ?: return null
        return "?join=" + code.uppercase()
    }

    // Time since boot carries the reading between checks, so these are only for a
    // restart or a new time zone. A failed check tries a few more times while the
    // app is open, then again on the next open.
    private fun maybeCheckClock() {
        val sinceBoot = SystemClock.elapsedRealtime()
        if (lastClockCheck != 0L && sinceBoot - lastClockCheck < CLOCK_INTERVAL_MS) return
        if (clockCheck?.isActive == true) return
        clockCheck = lifecycleScope.launch {
            for (wait in CLOCK_RETRIES_MS) {
                delay(wait)
                if (clock.check()) {
                    lastClockCheck = SystemClock.elapsedRealtime()
                    web.evaluateJavascript("dispatchEvent(new Event('clock'))", null)
                    return@launch
                }
            }
        }
    }

    private fun onPageMessage(message: WebMessageCompat, reply: JavaScriptReplyProxy) {
        val msg = runCatching { JSONObject(message.data ?: return) }.getOrNull() ?: return
        when (msg.optString("type")) {
            "hello" -> {
                page = reply
                send(
                    JSONObject().put("type", "info").put("version", BuildConfig.VERSION_NAME).put("updates", BuildConfig.SELF_UPDATER)
                        // The ways into an account this app can do itself (email is always there).
                        .put("signIn", org.json.JSONArray(if (GoogleSignIn.available) listOf("google") else emptyList<String>()))
                        // Whether notifications are allowed is for the daily reminder.
                        .put("notifications", Reminders.allowed(this)),
                )
                updates.onPageReady()
            }
            "back" -> {
                pageWantsBack = msg.optBoolean("enabled")
                updateBack()
            }
            "share" -> runCatching {
                val send = Intent(Intent.ACTION_SEND)
                    .setType("text/plain")
                    .putExtra(Intent.EXTRA_SUBJECT, msg.optString("title"))
                    .putExtra(Intent.EXTRA_TEXT, msg.optString("text"))
                startActivity(Intent.createChooser(send, null))
            }
            // System touch feedback; Android skips it if touch feedback is off. A tap by default, a tick
            // for a small change, and from Android 11 its own "done" and "no" (a plain tap before that).
            "haptic" -> web.performHapticFeedback(
                when (msg.optString("kind")) {
                    "tick" -> HapticFeedbackConstants.CLOCK_TICK
                    "ok" -> if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.VIRTUAL_KEY
                    "no" -> if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.REJECT else HapticFeedbackConstants.LONG_PRESS
                    else -> HapticFeedbackConstants.VIRTUAL_KEY
                },
            )
            "copy" -> msg.optString("text").takeIf { it.isNotEmpty() && it.length <= 200 }?.let { text ->
                runCatching { getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("Dailies", text)) }
            }
            "signIn" -> if (msg.optString("provider") == "google") {
                lifecycleScope.launch { send(GoogleSignIn.run(this@MainActivity)) }
            } else {
                send(JSONObject().put("type", "signIn").put("provider", msg.optString("provider")).put("error", "unavailable"))
            }
            "askNotifications" -> if (Build.VERSION.SDK_INT >= 33 &&
                checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
            ) {
                askNotifications.launch(android.Manifest.permission.POST_NOTIFICATIONS)
            } else {
                send(JSONObject().put("type", "notifications").put("allowed", Reminders.allowed(this)))
            }
            "notify" -> Reminders.replace(this, msg.optJSONArray("items") ?: org.json.JSONArray())
            "widget" -> Widgets.save(this, msg)
            "openSettings" -> runCatching {
                startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName))
            }
            "theme" -> showBars(msg.optString("mode"))
            // The page has seen real use: Google Play's own review sheet, if Play shows it.
            "review" -> StoreReview.ask(this)
            "checkUpdate" -> updates.checkNow()
            "installUpdate" -> updates.installPending()
        }
    }

    // Only reachable when WEB_MESSAGE_LISTENER is supported: [page] is set by a bridge message.
    @SuppressLint("RequiresFeature")
    private fun send(json: JSONObject) {
        runCatching { page?.postMessage(json.toString()) }
    }

}
