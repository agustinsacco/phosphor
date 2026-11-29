package works.phosphor.webview

import android.content.Context
import android.os.Bundle
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

class PhosphorWebView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onRealmMessage by EventDispatcher<Bundle>()
  private val onRealmState by EventDispatcher<Bundle>()
  private val assets = RealmAssets(context)
  private var web: WebView? = null
  private var reply: JavaScriptReplyProxy? = null
  internal var chooser: RealmFileChooser? = null
  private var started = false
  override val shouldUseAndroidLayout = true

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    if (started) return
    started = true
    if (!assets.available || !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
      state("unavailable")
      return
    }
    val view = WebView(context)
    web = view
    configure(view)
    addView(view, MATCH_PARENT, MATCH_PARENT)
    ViewCompat.requestApplyInsets(this)
    view.loadUrl("$REALM_ORIGIN/")
  }

  @Suppress("SetJavaScriptEnabled") // Only the packaged realm may execute scripts.
  private fun configure(view: WebView) {
    // A debuggable Android OS can force inspection independently of the app.
    WebView.setWebContentsDebuggingEnabled(false)
    view.settings.apply {
      javaScriptEnabled = true
      domStorageEnabled = true
      allowFileAccess = false
      allowContentAccess = false
      blockNetworkLoads = true
      setSupportMultipleWindows(true) // Default onCreateWindow refuses every popup.
      javaScriptCanOpenWindowsAutomatically = false
    }
    // Resize the WebView viewport; padding WebView itself does not inset its document.
    ViewCompat.setOnApplyWindowInsetsListener(this) { host, insets ->
      val safe = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
      val bottom = maxOf(safe.bottom, ime.bottom)
      if (host.paddingLeft != safe.left || host.paddingTop != safe.top ||
        host.paddingRight != safe.right || host.paddingBottom != bottom) {
        host.setPadding(safe.left, safe.top, safe.right, bottom)
      }
      insets
    }
    WebViewCompat.addWebMessageListener(view, "PhosphorRealm", setOf(REALM_ORIGIN)) { _, message, origin, mainFrame, sender ->
      if (!mainFrame || origin.toString() != REALM_ORIGIN || message.type != WebMessageCompat.TYPE_STRING) return@addWebMessageListener
      val text = message.data ?: return@addWebMessageListener
      if (!withinLimit(text)) {
        onRealmMessage(Bundle().apply { putBoolean("tooLarge", true) })
        return@addWebMessageListener
      }
      reply = sender
      onRealmMessage(Bundle().apply { putString("text", text) })
    }
    view.webChromeClient = object : WebChromeClient() {
      override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<android.net.Uri>>, params: FileChooserParams): Boolean {
        if (chooser?.open(this@PhosphorWebView, callback, params.mode == FileChooserParams.MODE_OPEN_MULTIPLE, params.acceptTypes) != true) callback.onReceiveValue(null)
        return true
      }
    }
    view.webViewClient = object : WebViewClient() {
      override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) =
        !request.isForMainFrame || request.method != "GET" || !assets.isDocument(request.url)

      override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest) = assets.intercept(request)

      override fun onPageStarted(view: WebView, url: String?, icon: android.graphics.Bitmap?) {
        reply = null
        chooser?.close(this@PhosphorWebView)
        state("loading")
      }

      override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
        dispose()
        state("terminated")
        return true
      }
    }
  }

  internal fun send(text: String): Boolean {
    val sender = reply ?: return false
    if (!withinLimit(text)) return false
    return try {
      sender.postMessage(text)
      true
    } catch (_: IllegalStateException) {
      false
    }
  }

  internal fun dispose() {
    reply = null
    chooser?.close(this)
    val view = web ?: return
    web = null
    removeView(view)
    view.destroy()
  }

  private fun state(value: String) = onRealmState(Bundle().apply { putString("state", value) })
  private fun withinLimit(text: String) = text.length <= MAX_ENVELOPE && text.toByteArray().size <= MAX_ENVELOPE
}
