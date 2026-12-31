import SwiftUI
import WebKit

/// The game itself: the web build in the app's `web` folder, shown full screen.
struct GameView: UIViewRepresentable {
    static let scheme = "tracklab"

    func makeCoordinator() -> Bridge { Bridge() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(WebFiles(), forURLScheme: Self.scheme)
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.userContentController.add(context.coordinator, name: "haptics")
        config.userContentController.add(context.coordinator, name: "copy")
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        view.scrollView.isScrollEnabled = false
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.isOpaque = false
        view.backgroundColor = .clear
        #if DEBUG
        view.isInspectable = true
        #endif
        UIApplication.shared.isIdleTimerDisabled = true
        view.load(URLRequest(url: URL(string: "\(Self.scheme)://app/index.html")!))
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {}
}

/// Messages from the game, and links that belong in Safari.
final class Bridge: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
    private let haptics = Haptics()
    private var received = 0

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.name == "copy" {
            if let text = message.body as? String { UIPasteboard.general.string = text }
            return
        }
        guard let v = message.body as? [Double], v.count == 5 else { return }
        haptics.set(hum: v[0], humSharpness: v[1], thump: v[2], thumpSharpness: v[3], knock: v[4])
        #if DEBUG
        received += 1
        if received % 30 == 1 { NSLog("TrackLab haptics #%d %@", received, v.map { String(format: "%.2f", $0) }.joined(separator: " ")) }
        #endif
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url, url.scheme != GameView.scheme, url.scheme != "about" else { return decisionHandler(.allow) }
        if action.navigationType == .linkActivated { UIApplication.shared.open(url) }
        decisionHandler(.cancel)
    }

    // iOS may drop the web process in the background; start again rather than show a blank screen.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { haptics.quiet(); webView.reload() }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        #if DEBUG
        NSLog("TrackLab page loaded")
        // Used by the build check: drives off and turns hard so the tyres slide.
        guard ProcessInfo.processInfo.arguments.contains("-selftest") else { return }
        webView.evaluateJavaScript("""
        const wait = setInterval(() => { if (document.body.dataset.mode !== 'home') return; clearInterval(wait);
          document.getElementById('hdrive').click();
          for (const code of ['ArrowUp', 'ArrowLeft']) dispatchEvent(new KeyboardEvent('keydown', { code })); }, 200); 0
        """) { _, error in if let error { NSLog("TrackLab selftest failed: %@", "\(error)") } }
        #endif
    }
}

/// Serves the bundled files. Scripts loaded as modules don't run from file:// addresses.
final class WebFiles: NSObject, WKURLSchemeHandler {
    private let types = ["html": "text/html", "js": "text/javascript", "css": "text/css", "json": "application/json",
                         "jpg": "image/jpeg", "png": "image/png", "webp": "image/webp", "svg": "image/svg+xml", "woff2": "font/woff2", "woff": "font/woff"]

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, let base = Bundle.main.resourceURL?.appendingPathComponent("web", isDirectory: true).standardizedFileURL else { return }
        let file = base.appendingPathComponent(url.path == "/" || url.path.isEmpty ? "index.html" : url.path).standardizedFileURL
        guard file.path.hasPrefix(base.path + "/"), let data = try? Data(contentsOf: file),
              let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: [
                "Content-Type": types[file.pathExtension] ?? "application/octet-stream",
                "Content-Length": String(data.count), "Access-Control-Allow-Origin": "*",
              ])
        else { task.didFailWithError(URLError(.fileDoesNotExist)); NSLog("TrackLab missing %@", url.path); return }
        task.didReceive(response); task.didReceive(data); task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}
