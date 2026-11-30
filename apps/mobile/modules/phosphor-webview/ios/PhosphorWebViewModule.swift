import ExpoModulesCore
import WebKit

public class PhosphorWebViewModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PhosphorWebView")
    // Owner change: the previous owner's page storage goes before the next document loads.
    AsyncFunction("clearStorage") { (promise: Promise) in
      WKWebsiteDataStore.default().removeData(
        ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(),
        modifiedSince: Date(timeIntervalSince1970: 0)
      ) {
        promise.resolve(nil)
      }
    }.runOnQueue(.main)
    View(PhosphorWebView.self) {
      Events("onRealmMessage", "onRealmState", "onRealmTheme")
      AsyncFunction("send") { (view: PhosphorWebView, text: String, promise: Promise) in
        view.send(text, promise: promise)
      }
    }
  }
}

final class PhosphorWebView: ExpoView, WKNavigationDelegate, WKScriptMessageHandler {
  private let onRealmMessage = EventDispatcher()
  private let onRealmState = EventDispatcher()
  private let onRealmTheme = EventDispatcher()
  private let assets = RealmAssets()
  private var web: WKWebView?
  private var started = false
  private var connected = false

  override func didMoveToWindow() {
    super.didMoveToWindow()
    guard window != nil, !started else { return }
    started = true
    paintTheme(light: false)
    guard assets.available, let store = WKContentRuleListStore.default() else {
      onRealmState(["state": "unavailable"])
      return
    }
    store.compileContentRuleList(forIdentifier: "phosphor-realm-v1", encodedContentRuleList: RealmAssets.rules) { [weak self] rules, _ in
      DispatchQueue.main.async {
        guard let self, let rules else {
          self?.onRealmState(["state": "unavailable"])
          return
        }
        self.attach(rules)
      }
    }
  }

  private func attach(_ rules: WKContentRuleList) {
    let config = WKWebViewConfiguration()
    config.setURLSchemeHandler(assets, forURLScheme: RealmAssets.scheme)
    config.preferences.javaScriptCanOpenWindowsAutomatically = false
    config.userContentController.add(rules)
    // Content controllers retain handlers; the relay does not retain this view.
    config.userContentController.add(WeakRealmHandler(self), name: "PhosphorRealm")
    let view = WKWebView(frame: bounds, configuration: config)
    view.isInspectable = false
    view.isOpaque = false
    view.backgroundColor = .clear
    view.scrollView.backgroundColor = .clear
    view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.navigationDelegate = self
    web = view
    addSubview(view)
    view.load(URLRequest(url: RealmAssets.root))
  }

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    let frame = message.frameInfo
    let origin = frame.securityOrigin
    guard message.webView === web, frame.isMainFrame,
          origin.`protocol` == RealmAssets.scheme, origin.host == RealmAssets.host, origin.port == 0,
          let text = message.body as? String else { return }
    if text == "realm-theme:dark" || text == "realm-theme:light" {
      let light = text == "realm-theme:light"
      paintTheme(light: light)
      onRealmTheme(["theme": light ? "light" : "dark"])
      return
    }
    guard text.utf8.count <= 64 * 1024 else {
      onRealmMessage(["tooLarge": true])
      return
    }
    connected = true
    onRealmMessage(["text": text])
  }

  private func paintTheme(light: Bool) {
    // Match --px-bg where WKWebView exposes its backing surface before paint.
    let rgb: (CGFloat, CGFloat, CGFloat) = light ? (247, 247, 248) : (30, 28, 24)
    let color = UIColor(red: rgb.0 / 255, green: rgb.1 / 255, blue: rgb.2 / 255, alpha: 1)
    backgroundColor = color
    if #available(iOS 15.0, *) { web?.underPageBackgroundColor = color }
  }

  func send(_ text: String, promise: Promise) {
    guard let web, connected, text.utf8.count <= 64 * 1024 else {
      promise.resolve(false)
      return
    }
    // Constant source and a structured argument; data is never interpolated into code.
    web.callAsyncJavaScript("window.dispatchEvent(new MessageEvent('phosphor-realm', {data: text}))",
                            arguments: ["text": text], in: nil, in: .page) { result in
      switch result {
      case .success: promise.resolve(true)
      case .failure: promise.resolve(false)
      }
    }
  }

  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
               decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    let allowed = action.targetFrame?.isMainFrame == true && action.request.httpMethod == "GET"
      && action.request.url.map(assets.isDocument) == true && !action.shouldPerformDownload
    decisionHandler(allowed ? .allow : .cancel)
  }

  func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
    connected = false
    onRealmState(["state": "loading"])
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    connected = false
    onRealmState(["state": "terminated"])
  }
}

private final class WeakRealmHandler: NSObject, WKScriptMessageHandler {
  weak var target: PhosphorWebView?
  init(_ target: PhosphorWebView) { self.target = target }

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    target?.userContentController(controller, didReceive: message)
  }
}
