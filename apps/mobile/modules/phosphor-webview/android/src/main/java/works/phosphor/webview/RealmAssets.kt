package works.phosphor.webview

import android.content.Context
import android.net.Uri
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import androidx.webkit.WebViewAssetLoader
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException

internal const val REALM_ORIGIN = "https://appassets.androidplatform.net"
internal const val MAX_ENVELOPE = 64 * 1024
private const val ROOT = "phosphor-realm"
private const val DOCUMENT = "/index.html"
internal class RealmAssets(context: Context) {
  private class Manifest(val paths: Set<String>, val routes: Regex, val csp: String)
  private val manifest: Manifest? = try {
    val json = context.assets.open("$ROOT/phosphor-assets.json").bufferedReader().use { JSONObject(it.readText()) }
    val files = json.getJSONArray("files")
    Manifest((0 until files.length()).mapTo(mutableSetOf()) { files.getString(it) },
      Regex(json.getString("routes")), json.getString("csp"))
  } catch (_: IOException) {
    null
  } catch (_: JSONException) {
    null
  } catch (_: IllegalArgumentException) {
    null
  }

  private val loader = WebViewAssetLoader.Builder()
    .addPathHandler("/") { path ->
      val asset = "/$path"
      val bundle = manifest ?: return@addPathHandler null
      if (asset !in bundle.paths) return@addPathHandler null
      try {
        val mime = when (path.substringAfterLast('.')) {
          "html" -> "text/html"
          "js", "mjs" -> "text/javascript"
          "css" -> "text/css"
          "json", "map" -> "application/json"
          "svg" -> "image/svg+xml"
          "woff", "woff2" -> "font/" + path.substringAfterLast('.')
          "wasm" -> "application/wasm"
          else -> android.webkit.MimeTypeMap.getSingleton()
            .getMimeTypeFromExtension(path.substringAfterLast('.')) ?: "application/octet-stream"
        }
        WebResourceResponse(mime, if (mime.startsWith("text/")) "UTF-8" else null,
          200, "OK", mapOf("Content-Security-Policy" to bundle.csp, "X-Content-Type-Options" to "nosniff"),
          context.assets.open("$ROOT$asset"))
      } catch (_: IOException) {
        null
      }
    }.build()

  val available: Boolean get() = manifest?.paths?.contains(DOCUMENT) == true

  fun isDocument(url: Uri): Boolean = isBundle(url) && manifest?.routes?.matches(url.encodedPath.orEmpty()) == true

  fun intercept(request: WebResourceRequest): WebResourceResponse {
    val url = request.url
    if (request.method == "GET" && isBundle(url)) {
      if (request.isForMainFrame && isDocument(url)) {
        loader.shouldInterceptRequest(Uri.parse("$REALM_ORIGIN$DOCUMENT"))?.let { return it }
      } else if (!request.isForMainFrame && url.encodedPath != DOCUMENT && manifest?.paths?.contains(url.encodedPath) == true) {
        loader.shouldInterceptRequest(url)?.let { return it }
      }
    }
    // Returning null on a miss would hand the request back to Chromium's network stack.
    return WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", emptyMap(), null)
  }

  private fun isBundle(url: Uri): Boolean =
    url.scheme == "https" && url.encodedAuthority == "appassets.androidplatform.net"
}
