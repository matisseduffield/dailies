package com.matisseduffield.ladder

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.view.View
import android.widget.RemoteViews
import org.json.JSONObject
import java.time.LocalDate
import java.time.ZoneId

/**
 * The home screen widgets: today's games, which are done, and the days in a row.
 * The page works it out (web/clock.js, Clock.widget) and sends it whenever a page is
 * left or the home screen is drawn; it's kept here as sent. Past midnight the widgets
 * show the new day as not yet played, keeping the run if yesterday was played, so
 * they're right before the app is next opened.
 */
object Widgets {
    private const val PREFS = "widget"
    private const val KEY = "state"
    const val REFRESH = "com.matisseduffield.ladder.WIDGET_REFRESH"
    const val GAME = "game"
    private val ID = Regex("^[a-z]+$")

    /** What the page sent: kept, and every widget drawn again if it changed. */
    fun save(context: Context, msg: JSONObject) {
        msg.remove("type")
        val text = msg.toString()
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (prefs.getString(KEY, null) == text) return
        prefs.edit().putString(KEY, text).apply()
        refresh(context)
    }

    fun refresh(context: Context) {
        val manager = AppWidgetManager.getInstance(context)
        for (kind in listOf(SmallWidget::class.java, WideWidget::class.java)) {
            val ids = manager.getAppWidgetIds(ComponentName(context, kind))
            if (ids.isNotEmpty()) draw(context, manager, ids, wide = kind == WideWidget::class.java)
        }
    }

    private class Game(val id: String, val name: String, val state: String)

    fun draw(context: Context, manager: AppWidgetManager, ids: IntArray, wide: Boolean) {
        val saved = runCatching {
            JSONObject(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null) ?: "")
        }.getOrNull()
        manager.updateAppWidget(ids, views(context, saved, LocalDate.now(), wide))
        atMidnight(context)
    }

    /** A widget's face for [today], from what the page last sent ([saved], or null before it has). */
    fun views(context: Context, saved: JSONObject?, today: LocalDate, wide: Boolean): RemoteViews {
        // Today's results only count on the day they were sent for.
        val sameDay = saved?.optString("day") == today.toString()
        val games = saved?.optJSONArray("games")?.let { list ->
            (0 until list.length()).mapNotNull { i ->
                val g = list.optJSONObject(i) ?: return@mapNotNull null
                val id = g.optString("id")
                if (!ID.matches(id)) null else Game(id, g.optString("name"), if (sameDay) g.optString("state") else "open")
            }
        } ?: FRESH.map { (id, name) -> Game(id, name, "open") }
        // The run counts while today or yesterday was played.
        val last = saved?.optString("last").orEmpty()
        val run = if (last == today.toString() || last == today.minusDays(1).toString()) saved?.optInt("run") ?: 0 else 0
        val done = games.count { it.state != "open" }

        val views = RemoteViews(context.packageName, if (wide) R.layout.widget_wide else R.layout.widget_small)
        // Along the bottom: how many are done ("4 of 10", "All done"), and the streak with its flame.
        val all = games.isNotEmpty() && done == games.size
        views.setTextViewText(R.id.countDone, if (all) "All done" else "$done")
        views.setTextViewText(R.id.countOf, " of ${games.size}")
        views.setViewVisibility(R.id.countOf, if (all) View.GONE else View.VISIBLE)
        if (wide) views.setViewVisibility(R.id.played, if (all) View.GONE else View.VISIBLE)
        views.setTextViewText(R.id.streak, if (wide) "$run day streak" else "$run")
        views.setViewVisibility(R.id.flame, if (run > 0) View.VISIBLE else View.GONE)
        views.setViewVisibility(R.id.streak, if (run > 0) View.VISIBLE else View.GONE)
        views.setContentDescription(
            android.R.id.background,
            listOfNotNull(if (all) "All done" else "$done of ${games.size} played", if (run > 0) "$run day streak" else null).joinToString(", "),
        )

        // Small: four to a row. Wide: two rows, the first one longer when the number of games is odd.
        val slots = if (wide) 6 else 4
        val perRow = if (wide) (games.size + 1) / 2 else 4
        for (slot in 0 until 12) {
            val row = slot / slots
            val col = slot % slots
            val index = row * perRow + col
            val game = games.getOrNull(index)?.takeIf { col < perRow }
            val icon = game?.let { context.resources.getIdentifier("widget_${it.id}", "drawable", context.packageName) } ?: 0
            val cell = CELLS[slot]
            if (game == null || icon == 0) {
                // A cell past the games keeps its place in a short row, so the icons stay in columns.
                views.setViewVisibility(cell, if (col < perRow) View.INVISIBLE else View.GONE)
                continue
            }
            views.setViewVisibility(cell, View.VISIBLE)
            views.setImageViewResource(ICONS[slot], icon)
            views.setInt(ICONS[slot], "setImageAlpha", if (game.state == "open") 255 else 72)
            views.setViewVisibility(BADGES[slot], if (game.state == "open") View.GONE else View.VISIBLE)
            views.setImageViewResource(BADGES[slot], if (game.state == "lost") R.drawable.widget_lost else R.drawable.widget_done)
            views.setContentDescription(
                cell,
                game.name + when (game.state) { "done" -> ", played"; "lost" -> ", lost"; else -> ", to play" },
            )
            // On the wide widget each game opens itself; on the small one the whole widget opens the app.
            if (wide) views.setOnClickPendingIntent(cell, open(context, game.id))
        }
        views.setOnClickPendingIntent(android.R.id.background, open(context, null))
        return views
    }

    // Before the app has sent anything: every game still to play.
    private val FRESH = listOf(
        "slugle" to "Slugle", "hunch" to "Hunch", "sorted" to "Sorted", "reach" to "Reach", "cluey" to "Cluey",
        "mend" to "Mend", "dated" to "Dated", "overland" to "Overland", "splice" to "Splice", "shunt" to "Shunt",
    )

    private fun open(context: Context, game: String?): PendingIntent {
        val intent = Intent(context, MainActivity::class.java)
            .setAction(Intent.ACTION_MAIN)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (game != null) {
            // A different address for each game, so each has a PendingIntent of its own.
            intent.setAction(GAME).setData(Uri.parse("dailies-widget://game/$game")).putExtra(GAME, game)
        }
        return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    /** A new day: the widgets drawn again just after midnight, near enough. */
    private fun atMidnight(context: Context) {
        val alarms = context.getSystemService(AlarmManager::class.java) ?: return
        val at = LocalDate.now().plusDays(1).atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli() + 30_000
        val pending = PendingIntent.getBroadcast(
            context, 0,
            Intent(context, SmallWidget::class.java).setAction(REFRESH),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        alarms.setWindow(AlarmManager.RTC, at, 5 * 60 * 1000L, pending)
    }

    /** The game a widget's tap asked for, or null. */
    fun gameIn(intent: Intent?): String? {
        if (intent?.action != GAME) return null
        val game = intent.getStringExtra(GAME)?.takeIf { ID.matches(it) }
        intent.action = Intent.ACTION_MAIN
        intent.removeExtra(GAME)
        return game
    }

    private val CELLS = intArrayOf(
        R.id.cell0, R.id.cell1, R.id.cell2, R.id.cell3, R.id.cell4, R.id.cell5,
        R.id.cell6, R.id.cell7, R.id.cell8, R.id.cell9, R.id.cell10, R.id.cell11,
    )
    private val ICONS = intArrayOf(
        R.id.icon0, R.id.icon1, R.id.icon2, R.id.icon3, R.id.icon4, R.id.icon5,
        R.id.icon6, R.id.icon7, R.id.icon8, R.id.icon9, R.id.icon10, R.id.icon11,
    )
    private val BADGES = intArrayOf(
        R.id.badge0, R.id.badge1, R.id.badge2, R.id.badge3, R.id.badge4, R.id.badge5,
        R.id.badge6, R.id.badge7, R.id.badge8, R.id.badge9, R.id.badge10, R.id.badge11,
    )
}

/** The small widget, 2 by 2. */
class SmallWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) =
        Widgets.draw(context, manager, ids, wide = false)

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Widgets.REFRESH || intent.action == Intent.ACTION_TIME_CHANGED ||
            intent.action == Intent.ACTION_TIMEZONE_CHANGED
        ) Widgets.refresh(context) else super.onReceive(context, intent)
    }
}

/** The wide widget, 4 by 2: tapping a game opens it. */
class WideWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) =
        Widgets.draw(context, manager, ids, wide = true)
}
