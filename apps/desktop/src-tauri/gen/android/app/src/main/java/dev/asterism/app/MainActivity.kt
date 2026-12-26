package dev.asterism.app

import android.content.Intent
import android.os.Bundle
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    fitSystemBarsAndKeyboard()
    if (savedInstanceState == null) consumeShare(intent)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    consumeShare(intent)
  }

  private fun consumeShare(intent: Intent?) {
    if (intent?.action != Intent.ACTION_SEND || intent.type != "text/plain") return

    try {
      val subject = intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT)?.toString()
      val text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()
      intent.removeExtra(Intent.EXTRA_SUBJECT)
      intent.removeExtra(Intent.EXTRA_TEXT)
      if (subject != null || text != null) receiveShare(subject, text)
    } catch (_: RuntimeException) {
      // An exported activity can receive malformed extras from any app.
      intent.replaceExtras(null as Bundle?)
    }
  }

  private external fun receiveShare(subject: String?, text: String?)

  override fun onWebViewCreate(webView: WebView) {
    // Posted so that it is added after Tauri's own callback: the newest callback wins.
    webView.post { handleBack(webView) }
  }

  /**
   * Edge-to-edge is enforced from Android 15 on, and only recent WebViews report the system bars
   * to CSS `env(safe-area-inset-*)` or shrink for the keyboard. Padding the content here works on
   * every version; the insets are consumed so the page does not add them a second time.
   */
  private fun fitSystemBarsAndKeyboard() {
    ViewCompat.setOnApplyWindowInsetsListener(findViewById(android.R.id.content)) { view, insets ->
      val bars = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or
          WindowInsetsCompat.Type.displayCutout() or
          WindowInsetsCompat.Type.ime(),
      )
      view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      WindowInsetsCompat.CONSUMED
    }
  }

  /**
   * The page closes its top layer first (dialog, drawer, then back to the home view). Only when it
   * has nothing left to close does the app go to the background, keeping what it holds in memory.
   */
  private fun handleBack(webView: WebView) {
    val callback = object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        webView.evaluateJavascript("window.asterismDispatchBack?.() === true") { consumed ->
          if (consumed != "true") moveTaskToBack(true)
        }
      }
    }
    onBackPressedDispatcher.addCallback(this, callback)
  }
}
