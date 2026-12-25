package app.farabi

import android.graphics.Color
import android.view.View
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

/** Dark icons on the system bars, also when the tablet is in night mode: the app is always light. */
fun ComponentActivity.drawBehindSystemBars() {
    val bars = SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
    enableEdgeToEdge(bars, bars)
}

/** Keeps [this] view clear of system bars, camera cut-outs and the keyboard (Android 15 draws apps behind them). */
fun View.keepClearOfSystemBars(onChange: (Insets) -> Unit = {}) {
    ViewCompat.setOnApplyWindowInsetsListener(this) { view, windowInsets ->
        val insets = windowInsets.getInsets(
            WindowInsetsCompat.Type.systemBars() or
                WindowInsetsCompat.Type.displayCutout() or
                WindowInsetsCompat.Type.ime(),
        )
        view.setPadding(insets.left, insets.top, insets.right, insets.bottom)
        onChange(insets)
        // Consumed, so that a newer WebView does not make room a second time.
        WindowInsetsCompat.CONSUMED
    }
}

/** Long lines are hard to read on a tablet. */
fun View.limitWidth(maxWidth: Int) {
    val parent = parent as View
    parent.addOnLayoutChangeListener { _, left, _, right, _, _, _, _, _ ->
        val available = right - left - parent.paddingLeft - parent.paddingRight
        val width = if (available > maxWidth) maxWidth else ViewGroup.LayoutParams.MATCH_PARENT
        if (layoutParams.width != width) post { layoutParams = layoutParams.also { it.width = width } }
    }
}
