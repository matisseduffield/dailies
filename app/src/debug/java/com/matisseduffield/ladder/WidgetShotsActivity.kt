package com.matisseduffield.ladder

import android.app.Activity
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.os.Bundle
import android.util.TypedValue
import android.view.View
import android.widget.FrameLayout
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.time.LocalDate

/**
 * Debug builds only. Draws the home screen widgets as a launcher would (RemoteViews,
 * applied) to PNGs in the app's external files folder, in the phone's current light
 * or dark: widget-<case>-<small|medium>-<light|dark>.png.
 */
class WidgetShotsActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val dark = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        val today = LocalDate.now()
        val names = listOf("slugle", "hunch", "sorted", "reach", "cluey", "mend", "dated", "overland", "splice", "shunt")
        fun state(states: (String) -> String, run: Int) = JSONObject()
            .put("day", today.toString()).put("last", today.toString()).put("run", run)
            .put("games", JSONArray(names.map { JSONObject().put("id", it).put("name", it.replaceFirstChar(Char::uppercase)).put("state", states(it)) }))
        val cases = listOf(
            "today" to state({ mapOf("slugle" to "done", "hunch" to "done", "sorted" to "lost", "cluey" to "done")[it] ?: "open" }, 5),
            "all" to state({ if (it == "sorted") "lost" else "done" }, 12),
            "new" to null,
        )
        val out = getExternalFilesDir(null) ?: filesDir
        val dp = { v: Float -> TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, resources.displayMetrics).toInt() }
        for ((name, saved) in cases) for (wide in listOf(false, true)) {
            val face = Widgets.views(this, saved, today, wide).apply(this, FrameLayout(this))
            val w = dp(if (wide) 352f else 170f)
            val h = dp(170f)
            val margin = dp(24f)
            face.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY))
            face.layout(0, 0, w, h)
            val bitmap = Bitmap.createBitmap(w + 2 * margin, h + 2 * margin, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(bitmap)
            canvas.drawColor(if (dark) Color.rgb(0x1B, 0x23, 0x33) else Color.rgb(0xC9, 0xD6, 0xEA))
            canvas.translate(margin.toFloat(), margin.toFloat())
            face.draw(canvas)
            File(out, "widget-$name-${if (wide) "medium" else "small"}-${if (dark) "dark" else "light"}.png")
                .outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
        File(out, "done-${if (dark) "dark" else "light"}").writeText("ok")
        finish()
    }
}
