package works.phosphor.webview

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.webkit.CookieManager
import android.webkit.ValueCallback
import android.webkit.WebStorage
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val CHOOSE_REALM_FILE = 0x5068

class PhosphorWebViewModule : Module() {
  private val chooser = RealmFileChooser { appContext.currentActivity }

  override fun definition() = ModuleDefinition {
    Name("PhosphorWebView")
    OnActivityResult { _, result ->
      if (result.requestCode == CHOOSE_REALM_FILE) chooser.finish(result.resultCode, result.data)
    }
    // Owner change: the previous owner's page storage goes before the next document loads.
    AsyncFunction("clearStorage") { promise: Promise ->
      WebStorage.getInstance().deleteAllData()
      val cookies = CookieManager.getInstance()
      cookies.removeAllCookies {
        cookies.flush()
        promise.resolve(null)
      }
    }.runOnQueue(Queues.MAIN)
    View(PhosphorWebView::class) {
      Events("onRealmMessage", "onRealmState", "onRealmTheme")
      OnViewDidUpdateProps { view: PhosphorWebView -> view.chooser = chooser }
      OnViewDestroys { view: PhosphorWebView -> view.dispose() }
      AsyncFunction("send") { view: PhosphorWebView, text: String -> view.send(text) }
    }
  }
}

internal class RealmFileChooser(private val activity: () -> Activity?) {
  private var owner: PhosphorWebView? = null
  private var callback: ValueCallback<Array<Uri>>? = null
  private var inFlight = false

  @Suppress("DEPRECATION") // Expo routes the Activity result through OnActivityResult.
  fun open(view: PhosphorWebView, result: ValueCallback<Array<Uri>>, multiple: Boolean, accept: Array<String>): Boolean {
    val current = activity() ?: return false
    if (inFlight) return false
    val types = accept.flatMap { it.split(',') }.map { it.trim() }.filter { it.contains('/') }.toTypedArray()
    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
      addCategory(Intent.CATEGORY_OPENABLE)
      type = types.singleOrNull() ?: "*/*"
      if (types.size > 1) putExtra(Intent.EXTRA_MIME_TYPES, types)
      putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple)
    }
    return try {
      current.startActivityForResult(intent, CHOOSE_REALM_FILE)
      inFlight = true
      owner = view
      callback = result
      true
    } catch (_: ActivityNotFoundException) {
      false
    }
  }

  fun finish(code: Int, data: Intent?) {
    inFlight = false
    val uris = if (code == Activity.RESULT_OK && data != null) {
      val clips = data.clipData
      if (clips == null) listOfNotNull(data.data) else (0 until minOf(clips.itemCount, 16)).map { clips.getItemAt(it).uri }
    } else emptyList()
    complete(uris.filter { it.scheme == "content" }.toTypedArray().takeIf { it.isNotEmpty() })
  }

  fun close(view: PhosphorWebView) {
    if (owner === view) complete(null)
  }

  private fun complete(uris: Array<Uri>?) {
    val result = callback
    owner = null
    callback = null
    result?.onReceiveValue(uris)
  }
}
