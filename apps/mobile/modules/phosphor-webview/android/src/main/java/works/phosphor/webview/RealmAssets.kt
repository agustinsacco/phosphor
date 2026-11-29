package works.phosphor.webview

import android.content.Context
import android.net.Uri
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import androidx.webkit.WebViewAssetLoader
import org.json.JSONArray
import java.io.IOException

internal const val REALM_ORIGIN = "https://appassets.androidplatform.net"
internal const val MAX_ENVELOPE = 64 * 1024
private const val ROOT = "phosphor-realm"
private const val DOCUMENT = "/index.html"
private const val CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' blob: data:; media-src 'self' blob:; font-src 'self'; connect-src 'none'; " +
  "base-uri 'none'; form-action 'none'; frame-src 'none'; worker-src 'none'"

private const val ID = "[A-Za-z0-9_-]{1,256}"
private val ROUTE = Regex("/|/index\\.html|/unavailable|/(lanes|new|inbox)(/$ID)?" +
  "|/new/$ID/$ID|/lanes/$ID/$ID(/(chat|files|changes|artifacts|subagents))?" +
  "|/pages/(machines|routines|skills|artifacts|archive|settings)(/$ID)?")

internal class RealmAssets(context: Context) {
  private val paths: Set<String> = try {
    val json = context.assets.open("$ROOT/phosphor-assets.json").bufferedReader().use { JSONArray(it.readText()) }
    (0 until json.length()).mapTo(mutableSetOf()) { json.getString(it) }
  } catch (_: IOException) {
    emptySet()
  }

  private val loader = WebViewAssetLoader.Builder()
    .addPathHandler("/") { path ->
      val asset = "/$path"
      if (asset !in paths) return@addPathHandler null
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
          200, "OK", mapOf("Content-Security-Policy" to CSP, "X-Content-Type-Options" to "nosniff"),
          context.assets.open("$ROOT$asset"))
      } catch (_: IOException) {
        null
      }
    }.build()

  val available: Boolean get() = DOCUMENT in paths

  fun isDocument(url: Uri): Boolean = isBundle(url) && ROUTE.matches(url.encodedPath.orEmpty())

  fun intercept(request: WebResourceRequest): WebResourceResponse {
    val url = request.url
    if (request.method == "GET" && isBundle(url)) {
      if (request.isForMainFrame && isDocument(url)) {
        loader.shouldInterceptRequest(Uri.parse("$REALM_ORIGIN$DOCUMENT"))?.let { return it }
      } else if (!request.isForMainFrame && url.encodedPath != DOCUMENT && url.encodedPath in paths) {
        loader.shouldInterceptRequest(url)?.let { return it }
      }
    }
    // Returning null on a miss would hand the request back to Chromium's network stack.
    return WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", emptyMap(), null)
  }

  private fun isBundle(url: Uri): Boolean =
    url.scheme == "https" && url.encodedAuthority == "appassets.androidplatform.net"
}
