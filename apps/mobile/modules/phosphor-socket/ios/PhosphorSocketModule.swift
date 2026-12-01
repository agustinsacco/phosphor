import ExpoModulesCore
import Foundation

// One Host stream per id. The request carries no Origin header: the Host admits
// an Origin-less socket (apps/host/src/api/browser-origin.ts) and React Native's
// own WebSocket always adds one. TLS uses the system's default trust evaluation:
// this file implements no authentication-challenge delegate, so no certificate
// or host exception is possible. State lives on one serial queue.
public final class PhosphorSocketModule: Module {
  private let queue = DispatchQueue(label: "works.phosphor.socket")
  private var sockets: [String: URLSessionWebSocketTask] = [:]
  private var ids: [Int: String] = [:]
  private var buffered: [String: Int] = [:]
  private var sessionStarted = false
  private lazy var session: URLSession = {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpShouldSetCookies = false
    configuration.httpCookieAcceptPolicy = .never
    configuration.httpCookieStorage = nil
    configuration.urlCredentialStorage = nil
    configuration.urlCache = nil
    configuration.waitsForConnectivity = false
    configuration.timeoutIntervalForRequest = 10
    configuration.tlsMinimumSupportedProtocolVersion = .TLSv12
    let delegateQueue = OperationQueue()
    delegateQueue.underlyingQueue = queue
    delegateQueue.maxConcurrentOperationCount = 1
    return URLSession(
      configuration: configuration, delegate: SocketDelegate(owner: self), delegateQueue: delegateQueue)
  }()

  public func definition() -> ModuleDefinition {
    Name("PhosphorSocket")
    Events("onOpen", "onMessage", "onClose", "onError")

    Function("connect") { (id: String, url: String, maxMessageBytes: Int) in
      guard let target = URL(string: url), target.scheme == "wss", target.user == nil,
        target.password == nil, target.query == nil, target.fragment == nil
      else {
        self.sendEvent("onError", ["id": id])
        return
      }
      self.queue.async {
        guard self.sockets[id] == nil else { return }
        self.sessionStarted = true
        let task = self.session.webSocketTask(with: URLRequest(url: target))
        task.maximumMessageSize = max(1024, maxMessageBytes)
        self.sockets[id] = task
        self.ids[task.taskIdentifier] = id
        self.buffered[id] = 0
        task.resume()
      }
    }

    Function("send") { (id: String, text: String) in
      self.queue.async {
        guard let task = self.sockets[id] else { return }
        let bytes = text.utf8.count
        self.buffered[id, default: 0] += bytes
        task.send(.string(text)) { error in
          self.queue.async {
            if let current = self.buffered[id] { self.buffered[id] = max(0, current - bytes) }
            if error != nil { self.sendEvent("onError", ["id": id]) }
          }
        }
      }
    }

    Function("close") { (id: String, code: Int, reason: String) in
      self.queue.async {
        guard let task = self.sockets[id] else { return }
        // Imported NS_ENUM: application codes (4000-4999) keep their raw value.
        let closeCode = URLSessionWebSocketTask.CloseCode(rawValue: code) ?? .normalClosure
        task.cancel(with: closeCode, reason: reason.data(using: .utf8))
      }
    }

    Function("bufferedAmount") { (id: String) -> Int in
      return self.queue.sync { self.buffered[id] ?? 0 }
    }

    OnDestroy {
      self.queue.async {
        for task in self.sockets.values { task.cancel(with: .goingAway, reason: nil) }
        if self.sessionStarted { self.session.invalidateAndCancel() }
        self.sockets.removeAll()
        self.ids.removeAll()
        self.buffered.removeAll()
      }
    }
  }

  fileprivate func opened(_ task: URLSessionWebSocketTask) {
    guard let id = ids[task.taskIdentifier] else { return }
    sendEvent("onOpen", ["id": id])
    receive(task, id: id)
  }

  private func receive(_ task: URLSessionWebSocketTask, id: String) {
    task.receive { [weak self] result in
      guard let self else { return }
      self.queue.async {
        guard self.sockets[id] === task else { return }
        switch result {
        case .success(.string(let text)):
          self.sendEvent("onMessage", ["id": id, "text": text])
          self.receive(task, id: id)
        case .success:
          self.sendEvent("onMessage", ["id": id, "binary": true])
          self.receive(task, id: id)
        case .failure:
          // didCompleteWithError or didCloseWith reports the end.
          break
        }
      }
    }
  }

  fileprivate func finished(_ task: URLSessionTask, code: Int) {
    guard let id = ids.removeValue(forKey: task.taskIdentifier) else { return }
    sockets.removeValue(forKey: id)
    buffered.removeValue(forKey: id)
    sendEvent("onClose", ["id": id, "code": code])
  }
}

private final class SocketDelegate: NSObject, URLSessionWebSocketDelegate {
  private weak var owner: PhosphorSocketModule?
  init(owner: PhosphorSocketModule) { self.owner = owner }

  func urlSession(
    _ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol protocol: String?
  ) {
    owner?.opened(webSocketTask)
  }

  func urlSession(
    _ session: URLSession, webSocketTask: URLSessionWebSocketTask,
    didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?
  ) {
    owner?.finished(webSocketTask, code: closeCode.rawValue)
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    owner?.finished(task, code: 1006)
  }

  // Redirects are refused: a Host stream is dialled at the enrolled endpoint only.
  func urlSession(
    _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }
}
