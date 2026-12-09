package dev.rastro.android

import android.app.Activity
import android.app.Application
import android.content.Context
import android.os.Build
import android.os.Bundle
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.view.Window
import android.widget.AdapterView
import android.widget.CompoundButton
import android.widget.EditText
import android.widget.SeekBar
import android.widget.TextView
import dev.rastro.Rastro
import dev.rastro.RastroConfig
import dev.rastro.RastroElement
import java.util.UUID

/**
 * Android entry point. Call once in Application.onCreate:
 *
 *     RastroAndroid.start(this, RastroConfig(endpoint = "https://api.example.com/events", appId = "my-android"))
 *
 * Captures automatically:
 * - screen_view for every Activity that resumes
 * - click for taps on clickable views (Button, ImageButton, CheckBox, Switch, RadioButton, any View with a click listener)
 * - focus / blur on EditText with text length only; password fields are never read
 * - pending events flush when the app goes to background
 *
 * Name views with android:contentDescription, a resource id, or view.setTag(R.id.rastro_name, "cta_buy").
 */
object RastroAndroid {
    private const val PREFS = "rastro"

    @JvmStatic
    fun start(app: Application, config: RastroConfig, autocapture: Boolean = true): Rastro {
        Rastro.shared?.let { return it }
        val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val aid = config.anonymousId ?: prefs.getString("aid", null) ?: UUID.randomUUID().toString().also {
            prefs.edit().putString("aid", it).apply()
        }
        val version = runCatching { app.packageManager.getPackageInfo(app.packageName, 0).versionName }.getOrNull()
        val ctx = mapOf(
            "runtime" to "android", "os" to "Android", "osVersion" to Build.VERSION.RELEASE,
            "device" to "${Build.MANUFACTURER} ${Build.MODEL}", "appVersion" to version,
            "locale" to java.util.Locale.getDefault().toLanguageTag(),
        ) + config.context
        val r = Rastro.start(config.copy(anonymousId = aid, context = ctx))
        if (prefs.getBoolean("optout", false)) r.optOut()
        if (autocapture) app.registerActivityLifecycleCallbacks(Lifecycle(r))
        return r
    }

    @JvmStatic
    fun optOut(context: Context, value: Boolean = true) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean("optout", value).apply()
        Rastro.shared?.optOut(value)
    }

    private class Lifecycle(val r: Rastro) : Application.ActivityLifecycleCallbacks {
        private var started = 0

        override fun onActivityCreated(a: Activity, b: Bundle?) {
            val original = a.window.callback ?: return
            if (original is TouchCallback) return
            a.window.callback = TouchCallback(original, a.window, r)
            a.window.decorView.viewTreeObserver.addOnGlobalFocusChangeListener(FocusListener(r))
        }

        override fun onActivityResumed(a: Activity) {
            val title = a.title?.toString()?.takeIf { it.isNotBlank() && it != a.applicationInfo.loadLabel(a.packageManager).toString() }
            val name = a.javaClass.simpleName + (title?.let { " ($it)" } ?: "")
            r.screen(name)
        }

        override fun onActivityStarted(a: Activity) { started++ }
        override fun onActivityStopped(a: Activity) { if (--started <= 0) r.flushAsync() }
        override fun onActivityPaused(a: Activity) {}
        override fun onActivitySaveInstanceState(a: Activity, b: Bundle) {}
        override fun onActivityDestroyed(a: Activity) {}
    }

    private class TouchCallback(val original: Window.Callback, val window: Window, val r: Rastro) : Window.Callback by original {
        override fun dispatchTouchEvent(event: MotionEvent?): Boolean {
            val handled = original.dispatchTouchEvent(event)
            if (event != null && event.actionMasked == MotionEvent.ACTION_UP) {
                runCatching {
                    val x = event.rawX.toInt()
                    val y = event.rawY.toInt()
                    val target = Views.findClickable(window.decorView, x, y)
                    if (target != null && target !is EditText) {
                        val el = Views.describe(target)
                        r.emit("click", el.name, mapOf("x" to x, "y" to y), element = el)
                    }
                }
            }
            return handled
        }
    }

    private class FocusListener(val r: Rastro) : ViewTreeObserver.OnGlobalFocusChangeListener {
        override fun onGlobalFocusChanged(oldFocus: View?, newFocus: View?) {
            (oldFocus as? EditText)?.let {
                val el = Views.describe(it)
                val len = it.text?.length ?: 0
                r.emit("blur", el.name, mapOf("length" to len, "empty" to (len == 0)), element = el)
            }
            (newFocus as? EditText)?.let {
                val el = Views.describe(it)
                r.emit("focus", el.name, element = el)
            }
        }
    }
}

/** View helpers, public so apps can reuse them for manual events. */
object Views {
    private val loc = IntArray(2)

    /** Deepest visible, clickable view under the screen point. */
    fun findClickable(root: View, x: Int, y: Int): View? {
        if (root.visibility != View.VISIBLE || !contains(root, x, y)) return null
        if (root is ViewGroup) {
            for (i in root.childCount - 1 downTo 0) {
                findClickable(root.getChildAt(i), x, y)?.let { return it }
            }
        }
        return if (isInteractive(root)) root else null
    }

    private fun contains(v: View, x: Int, y: Int): Boolean {
        v.getLocationOnScreen(loc)
        return x >= loc[0] && x < loc[0] + v.width && y >= loc[1] && y < loc[1] + v.height
    }

    fun isInteractive(v: View): Boolean =
        v.isClickable || v.isLongClickable || v is CompoundButton || v is EditText || v is SeekBar || v.parent is AdapterView<*>

    fun kind(v: View): String = when (v) {
        is android.widget.Switch -> "switch"
        is android.widget.RadioButton -> "radio"
        is CompoundButton -> if (v.javaClass.simpleName.contains("Switch")) "switch" else "checkbox"
        is EditText -> if (isPassword(v)) "password" else "input"
        is android.widget.Button -> "button"
        is android.widget.ImageButton -> "button"
        is SeekBar -> "range"
        else -> if (v.parent is AdapterView<*>) "option" else if (v.javaClass.simpleName.contains("Compose")) "compose" else "clickable"
    }

    fun isPassword(v: TextView): Boolean {
        val t = v.inputType and 0xfff
        return t == 0x81 || t == 0x91 || t == 0xe1 || t == 0x12 // text/web/visible password, number password
    }

    fun describe(v: View): RastroElement {
        val idName = if (v.id != View.NO_ID) runCatching { v.resources.getResourceEntryName(v.id) }.getOrNull() else null
        val tagName = (v.getTag(R.id.rastro_name) as? String)
        val secure = v is TextView && (v is EditText) && isPassword(v)
        val text = if (v is TextView && v !is EditText) v.text?.toString() else null
        val desc = v.contentDescription?.toString()
        val hint = (v as? TextView)?.hint?.toString()
        val name = (tagName ?: idName ?: desc ?: text ?: hint ?: kind(v)).take(60)
        return RastroElement(
            kind = kind(v), name = name, tag = v.javaClass.simpleName,
            text = if (secure) null else (text ?: desc)?.take(60), id = idName,
            component = (v.context as? Activity)?.javaClass?.simpleName,
            disabled = if (v.isEnabled) null else true,
        )
    }
}
