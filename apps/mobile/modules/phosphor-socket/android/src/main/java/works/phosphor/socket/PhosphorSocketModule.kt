package works.phosphor.socket

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener

// One Host stream per id. OkHttp's WebSocket handshake sends no Origin header, and
// the Host admits an Origin-less socket (apps/host/src/api/browser-origin.ts);
// React Native's WebSocketModule always adds one. A dedicated client: no cookie
// jar, no cache, redirects refused, and the platform's default TLS trust (no
// custom SSLSocketFactory, TrustManager or HostnameVerifier).
class PhosphorSocketModule : Module() {
  private val client: OkHttpClient by lazy {
    OkHttpClient.Builder()
      .connectTimeout(10, TimeUnit.SECONDS)
      .readTimeout(0, TimeUnit.MILLISECONDS)
      .followRedirects(false)
      .followSslRedirects(false)
      .retryOnConnectionFailure(false)
      .build()
  }
  private val sockets = ConcurrentHashMap<String, WebSocket>()
  private val limits = ConcurrentHashMap<String, Int>()

  override fun definition() = ModuleDefinition {
    Name("PhosphorSocket")
    Events("onOpen", "onMessage", "onClose", "onError")

    Function("connect") { id: String, url: String, maxMessageBytes: Int ->
      val target = url.replaceFirst("wss://", "https://").toHttpUrlOrNull()
      if (!url.startsWith("wss://") || target == null || target.username.isNotEmpty() ||
        target.password.isNotEmpty() || target.query != null || target.fragment != null ||
        sockets.containsKey(id)
      ) {
        sendEvent("onError", mapOf("id" to id))
        return@Function
      }
      limits[id] = maxMessageBytes
      val request = Request.Builder().url(target).build()
      sockets[id] = client.newWebSocket(request, Listener(id))
    }

    Function("send") { id: String, text: String ->
      val socket = sockets[id]
      if (socket == null || !socket.send(text)) sendEvent("onError", mapOf("id" to id))
    }

    Function("close") { id: String, code: Int, reason: String ->
      val socket = sockets[id] ?: return@Function
      val allowed = code == 1000 || code in 3000..4999
      if (!socket.close(if (allowed) code else 1000, reason)) socket.cancel()
    }

    Function("bufferedAmount") { id: String ->
      sockets[id]?.queueSize() ?: 0L
    }

    OnDestroy {
      for (socket in sockets.values) socket.cancel()
      sockets.clear()
      limits.clear()
    }
  }

  private inner class Listener(private val id: String) : WebSocketListener() {
    override fun onOpen(webSocket: WebSocket, response: Response) {
      sendEvent("onOpen", mapOf("id" to id))
    }

    override fun onMessage(webSocket: WebSocket, text: String) {
      val limit = limits[id] ?: 0
      // Over-size frames are refused in JS too; dropping the text here keeps a
      // hostile Host from pushing it across the bridge.
      if (text.length > limit) {
        sendEvent("onMessage", mapOf("id" to id, "binary" to true))
      } else {
        sendEvent("onMessage", mapOf("id" to id, "text" to text))
      }
    }

    override fun onMessage(webSocket: WebSocket, bytes: okio.ByteString) {
      sendEvent("onMessage", mapOf("id" to id, "binary" to true))
    }

    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
      webSocket.close(1000, null)
    }

    override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
      finish(code)
    }

    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
      finish(1006)
    }

    private fun finish(code: Int) {
      if (sockets.remove(id) == null) return
      limits.remove(id)
      sendEvent("onClose", mapOf("id" to id, "code" to code))
    }
  }
}
