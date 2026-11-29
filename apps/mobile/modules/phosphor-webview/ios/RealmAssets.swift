import Foundation
import UniformTypeIdentifiers
import WebKit

final class RealmAssets: NSObject, WKURLSchemeHandler {
  static let scheme = "phosphor-app"
  static let host = "bundle"
  static let root = URL(string: "phosphor-app://bundle/")!
  // WKURLSchemeHandler never intercepts HTTP(S). Install WebKit's native resource
  // blocker before any load. The document CSP separately closes connect/worker/frame egress.
  static let rules = """
  [
    {"trigger":{"url-filter":".*"},"action":{"type":"block"}},
    {"trigger":{"url-filter":"^phosphor-app://bundle/"},"action":{"type":"ignore-previous-rules"}},
    {"trigger":{"url-filter":"^(blob:|data:)","resource-type":["image","media"]},"action":{"type":"ignore-previous-rules"}}
  ]
  """
  private static let id = "[A-Za-z0-9_-]{1,256}"
  private static let routes = "^(?:/|/index\\.html|/unavailable|/(lanes|new|inbox)(/\(id))?"
    + "|/new/\(id)/\(id)|/lanes/\(id)/\(id)(/(chat|files|changes|artifacts|subagents))?"
    + "|/pages/(machines|routines|skills|artifacts|archive|settings)(/\(id))?)$"
  private static let csp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
    + "img-src 'self' blob: data:; media-src 'self' blob:; font-src 'self'; connect-src 'none'; "
    + "base-uri 'none'; form-action 'none'; frame-src 'none'; worker-src 'none'"
  private let directory = Bundle.main.bundleURL.appendingPathComponent("phosphor-realm", isDirectory: true)
  private lazy var paths: Set<String> = {
    guard let bytes = try? Data(contentsOf: directory.appendingPathComponent("phosphor-assets.json")),
          let files = try? JSONDecoder().decode([String].self, from: bytes) else { return [] }
    return Set(files)
  }()
  var available: Bool { paths.contains("/index.html") }

  static func isDocument(_ url: URL) -> Bool {
    guard let path = bundlePath(url) else { return false }
    return path.range(of: routes, options: .regularExpression) != nil
  }

  private static func bundlePath(_ url: URL) -> String? {
    guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
          parts.scheme == scheme, parts.percentEncodedHost == host, parts.port == nil,
          parts.user == nil, parts.password == nil else { return nil }
    return parts.percentEncodedPath
  }

  func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
    guard let url = task.request.url, task.request.httpMethod == "GET",
          let path = Self.bundlePath(url) else { return refuse(task) }
    let asset = Self.isDocument(url) ? "/index.html" : path
    guard paths.contains(asset),
          let bytes = try? Data(contentsOf: directory.appendingPathComponent(String(asset.dropFirst())),
                                options: .mappedIfSafe),
          let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: [
            "Content-Type": Self.mime(asset),
            "Content-Security-Policy": Self.csp,
            "X-Content-Type-Options": "nosniff"
          ]) else { return refuse(task) }
    task.didReceive(response)
    task.didReceive(bytes)
    task.didFinish()
  }

  func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
    // All callbacks above are synchronous; there is no queued task to cancel.
  }

  private func refuse(_ task: WKURLSchemeTask) {
    task.didFailWithError(URLError(.resourceUnavailable))
  }

  private static func mime(_ path: String) -> String {
    let ext = (path as NSString).pathExtension
    switch ext {
    case "html": return "text/html; charset=utf-8"
    case "js", "mjs": return "text/javascript; charset=utf-8"
    case "css": return "text/css; charset=utf-8"
    case "woff", "woff2": return "font/\(ext)"
    case "wasm": return "application/wasm"
    default: return UTType(filenameExtension: ext)?.preferredMIMEType ?? "application/octet-stream"
    }
  }
}
