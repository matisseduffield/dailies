import UIKit
import WebKit
import UserNotifications

/// Where the app's pages live and how they talk to it. App.swift fills one in.
struct ShellConfig {
    /// The object pages talk to: `window.<bridge>.postMessage(json)`.
    let bridge: String
    /// Where the bundled pages appear to live: app://<host><root>...
    let host: String
    let root: String
    /// The first page.
    let start: String
    let background: UIColor
}

/// Shows the app's own bundled pages in a web view and gives them a few things
/// a page can't do alone: the share sheet, haptics, notifications.
final class Shell: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    static let scheme = "app"
    static private(set) weak var current: Shell?

    let config: ShellConfig
    private(set) var web: WKWebView!
    /// The app is in front again.
    var onActive: () -> Void = {}
    /// Scripts to run before each page's own.
    var scripts: [String] = []
    /// Answers a page needs before it can carry on: `prompt('shell:<what>')`.
    var answer: (String) -> String? = { _ in nil }
    /// A message from a page that the shell itself doesn't handle.
    var other: (String, [String: Any]) -> Void = { _, _ in }
    /// A page to open once the one opening has loaded, so it has that one behind it.
    private var then: String?

    private var first: String?
    private let tick = UISelectionFeedbackGenerator()
    private let tap = UIImpactFeedbackGenerator(style: .light)
    private let note = UINotificationFeedbackGenerator()
    /// Continue with Apple or Google, while it is under way.
    private var signingIn: SignIn?

    init(config: ShellConfig) {
        self.config = config
        super.init(nibName: nil, bundle: nil)
        Shell.current = self
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    func url(_ path: String) -> URL { URL(string: "\(Shell.scheme)://\(config.host)\(path)")! }

    /// Opens a page of the app, now or as the first page if nothing is up yet.
    func show(_ path: String) {
        if isViewLoaded { web.load(URLRequest(url: url(path))) } else { first = path }
    }

    /// Opens a page, then another once it has loaded: a game with the home screen behind it.
    func show(_ path: String, then next: String) {
        then = next
        show(path)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        #if DEBUG
        DebugNotes.add("finished \(webView.url?.absoluteString ?? ""), app \(Shell.state)")
        #endif
        guard let next = then else { return }
        then = nil
        web.load(URLRequest(url: url(next)))
    }

    #if DEBUG
    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) { DebugNotes.add("committed \(webView.url?.absoluteString ?? ""), app \(Shell.state)") }
    #endif

    // MARK: Screen

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = config.background

        let setup = WKWebViewConfiguration()
        setup.setURLSchemeHandler(Pages(config: config), forURLScheme: Shell.scheme)
        setup.dataDetectorTypes = []
        let content = setup.userContentController
        content.add(self, name: "shell")
        let bridge = """
        (() => {
          const out = window.webkit.messageHandlers.shell;
          window.\(config.bridge) = { postMessage: s => out.postMessage(String(s)), onmessage: null };
        })();
        """
        pageScripts = [bridge, Shell.feel] + scripts
        addScripts(to: content)

        web = WKWebView(frame: view.bounds, configuration: setup)
        web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        web.navigationDelegate = self
        web.uiDelegate = self
        web.isOpaque = false
        web.backgroundColor = config.background
        web.scrollView.backgroundColor = config.background
        // The pages keep clear of the notch and home bar themselves.
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.allowsBackForwardNavigationGestures = true
        web.allowsLinkPreview = false
        #if DEBUG
        web.isInspectable = true
        #endif
        view.addSubview(web)
        #if DEBUG
        let asked = ProcessInfo.processInfo.arguments
        DebugNotes.add("view loaded, app \(Shell.state)")
        for second in 1...10 { DispatchQueue.main.asyncAfter(deadline: .now() + Double(second)) { [weak self] in
            DebugNotes.add("tick \(second): app \(Shell.state), in window \(self?.web.window != nil), loading \(self?.web.isLoading ?? false)")
        } }
        // -lateLoad: the first page waits until the app is in front.
        if asked.contains("-lateLoad") { held = URLRequest(url: url(first ?? config.start)) } else { web.load(URLRequest(url: url(first ?? config.start))) }
        #else
        web.load(URLRequest(url: url(first ?? config.start)))
        #endif

        // The phone's text size changed in Settings: pages from now on, and the one up.
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (shell: Shell, _: UITraitCollection) in
            shell.addScripts(to: shell.web.configuration.userContentController)
            shell.run(Shell.textSize())
        }

        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(resigned), name: UIApplication.willResignActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(active), name: UIApplication.didBecomeActiveNotification, object: nil)
    }

    private var pageScripts: [String] = []

    /// Every page's scripts, put in again whole when the text size or the kept storage changes.
    private func addScripts(to content: WKUserContentController) {
        content.removeAllUserScripts()
        var sources = [Shell.restore()] + pageScripts + [Shell.textSize()]
        #if DEBUG
        sources = Shell.watched(sources)
        #endif
        for source in sources where !source.isEmpty {
            content.addUserScript(WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
    }

    /// The phone's text size (Settings, Display & Brightness, Text Size), as the Android
    /// app follows its font size: the pages' text grows or shrinks with it and the layout
    /// stays. As a percentage of the usual size, the body text's 17 points.
    static func textSize() -> String {
        let body = UIFont.preferredFont(forTextStyle: .body).pointSize
        let percent = min(200, max(80, Int((body / 17 * 100).rounded())))
        return "document.documentElement.style.setProperty('-webkit-text-size-adjust', '\(percent)%');"
    }

    /// What makes the pages sit like an app: no pinch or double-tap zoom, no
    /// long-press menus or text selection outside fields, and nothing showing
    /// through behind the clock when a page scrolls.
    private static let feel = #"""
    (() => {
      const style = document.createElement('style');
      style.textContent =
        '*{-webkit-touch-callout:none}' +
        'body{-webkit-user-select:none;user-select:none}' +
        'input,textarea,[contenteditable]{-webkit-user-select:text;user-select:text}' +
        'a,img{-webkit-user-drag:none}' +
        'body::before{content:"";position:fixed;top:0;left:0;right:0;height:env(safe-area-inset-top,0px);background:inherit;z-index:9;pointer-events:none}';
      document.documentElement.appendChild(style);
      const fix = () => {
        const meta = document.querySelector('meta[name="viewport"]');
        if (meta && !/user-scalable/.test(meta.content)) meta.content += ',maximum-scale=1,user-scalable=no';
      };
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fix); else fix();
    })();
    """#

    #if DEBUG
    /// Debug builds only, for the simulator run (.github/workflows/ios.yml): each page notes
    /// that it started and what it had drawn a few seconds in (DebugNotes below).
    /// -emptyStorage starts every page with its storage emptied, as if iOS had cleared it,
    /// and -oldRestore puts the storage back the way the shell used to, asking with prompt().
    private static func watched(_ sources: [String]) -> [String] {
        let asked = ProcessInfo.processInfo.arguments
        var all = sources
        if asked.contains("-oldRestore") { all[0] = oldRestore }
        if asked.contains("-emptyStorage") { all.insert("try { localStorage.clear(); } catch (e) {}", at: 0) }
        // Which of the scripts a page gets through.
        return [tell] + all.enumerated().map { $1.isEmpty ? "" : $1 + ";(() => { try { window.webkit.messageHandlers.shell.postMessage(JSON.stringify({ type: 'log', text: 'script \($0) done' })); } catch (e) {} })();" }
    }

    private var held: URLRequest?
    static var state: String {
        switch UIApplication.shared.applicationState {
        case .active: return "active"
        case .inactive: return "inactive"
        default: return "background"
        }
    }

    private static let tell = #"""
    (() => {
      const out = window.webkit.messageHandlers.shell;
      const say = t => { try { out.postMessage(JSON.stringify({ type: 'log', text: String(t).slice(0, 400) })); } catch (e) {} };
      say('started ' + location.href);
      addEventListener('error', e => say('error: ' + e.message + ' ' + (e.filename || '') + ':' + e.lineno));
      addEventListener('unhandledrejection', e => say('rejection: ' + ((e.reason && e.reason.message) || e.reason)));
      addEventListener('DOMContentLoaded', () => say('loaded ' + location.href));
      setTimeout(() => {
        const games = document.getElementById('games');
        say('after 4s: ' + location.href + ', games ' + (games ? games.children.length : -1) + ', text ' + (document.body ? document.body.innerText.length : -1) + ', stored ' + localStorage.length);
      }, 4000);
    })();
    """#

    private static let oldRestore = #"""
    (() => {
      const say = t => { try { window.webkit.messageHandlers.shell.postMessage(JSON.stringify({ type: 'log', text: t })); } catch (e) {} };
      try {
        const n = localStorage.length;
        say('old restore: storage holds ' + n);
        if (!n) {
          const text = prompt('shell:storage');
          say('old restore: answered ' + (text === null ? 'nothing' : String(text).length + ' characters'));
          const s = JSON.parse(text || '{}'); for (const k in s) localStorage.setItem(k, s[k]);
        }
      } catch (e) { say('old restore: ' + e); }
    })();
    """#
    #endif

    @objc private func active() {
        #if DEBUG
        DebugNotes.add("app in front")
        if let first = held { held = nil; DebugNotes.add("late load"); web.load(first) }
        #endif
        onActive()
    }
    @objc private func resigned() {
        #if DEBUG
        DebugNotes.add("app left the front")
        #endif
        keepStorage()
    }

    // MARK: Messages

    /// To the page: arrives as `<bridge>.onmessage({ data: json })`.
    func send(_ message: [String: Any]) {
        guard isViewLoaded,
              let json = try? JSONSerialization.data(withJSONObject: message),
              let text = String(data: json, encoding: .utf8),
              let quoted = try? JSONSerialization.data(withJSONObject: text, options: .fragmentsAllowed),
              let literal = String(data: quoted, encoding: .utf8) else { return }
        run("(() => { const a = window.\(config.bridge); if (a && typeof a.onmessage === 'function') a.onmessage({ data: \(literal) }); })()")
    }

    /// Runs a line of script in the page.
    func run(_ script: String) {
        guard isViewLoaded else { return }
        web.evaluateJavaScript(script, completionHandler: nil)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        #if DEBUG
        // A page's note is kept whatever the web view says its address is at that moment.
        if let text = message.body as? String, text.hasPrefix("{\"type\":\"log\""),
           let data = text.data(using: .utf8), let msg = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] {
            return DebugNotes.add(msg["text"] as? String ?? "")
        }
        #endif
        // Only the app's own pages are ever the main frame: anything else opens in Safari.
        guard message.frameInfo.isMainFrame, web.url?.scheme == Shell.scheme,
              let text = message.body as? String, let data = text.data(using: .utf8),
              let msg = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let type = msg["type"] as? String else { return }
        switch type {
        case "hello":
            // The version is for the About page; whether notifications are allowed is for the reminder.
            Notices.allowed { [weak self] allowed in
                self?.send([
                    "type": "info",
                    "version": Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "",
                    "notifications": allowed,
                    // The ways into an account the app can do itself (email is always there).
                    "signIn": SignIn.providers,
                ])
            }
        case "share":
            let sheet = UIActivityViewController(activityItems: [msg["text"] as? String ?? ""], applicationActivities: nil)
            if let title = msg["title"] as? String { sheet.setValue(title, forKey: "subject") }
            sheet.popoverPresentationController?.sourceView = view
            sheet.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.maxY - 80, width: 1, height: 1)
            if presentedViewController == nil { present(sheet, animated: true) }
        case "haptic":
            // A light tap by default, a tick for a small change, and the phone's own "done" and "no".
            switch msg["kind"] as? String {
            case "tick": tick.selectionChanged()
            case "ok": note.notificationOccurred(.success)
            case "no": note.notificationOccurred(.error)
            default: tap.impactOccurred()
            }
        case "askNotifications":
            Notices.ask { [weak self] allowed in self?.send(["type": "notifications", "allowed": allowed]) }
        case "notify":
            Notices.replace(msg["items"] as? [[String: Any]] ?? [])
        case "rate":
            if let review = URL(string: "https://apps.apple.com/app/id6833403020?action=write-review") { UIApplication.shared.open(review) }
        case "review":
            // The page has seen real use: the App Store's own review sheet, if iOS shows it.
            StoreReview.ask(from: self)
        case "openSettings":
            if let settings = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(settings) }
        case "signIn":
            let signIn = SignIn(window: view.window)
            signingIn = signIn
            signIn.start(msg["provider"] as? String ?? "") { [weak self] answer in
                self?.send(answer)
                self?.signingIn = nil
            }
        case "theme":
            // Light or dark as picked in Settings; the bars and the page follow it.
            let mode = msg["mode"] as? String
            view.window?.overrideUserInterfaceStyle = mode == "light" ? .light : mode == "dark" ? .dark : .unspecified
        case "copy":
            if let text = msg["text"] as? String, !text.isEmpty, text.count <= 200 { UIPasteboard.general.string = text }
        default:
            other(type, msg)
        }
    }

    // MARK: Leaving the app's pages

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { return decisionHandler(.cancel) }
        if url.scheme == Shell.scheme || url.scheme == "about" { return decisionHandler(.allow) }
        if let frame = navigationAction.targetFrame, !frame.isMainFrame { return decisionHandler(.allow) }
        leave(to: url)
        decisionHandler(.cancel)
    }

    /// Opens a link outside the app. With no mail app set up, an email link
    /// would do nothing, so the page is told and shows the address to copy.
    private func leave(to url: URL) {
        UIApplication.shared.open(url) { [weak self] opened in
            guard !opened, url.scheme == "mailto", let self else { return }
            self.send(["type": "noMail"])
        }
    }

    /// iOS ended the page's process to free memory: start the page again.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        #if DEBUG
        DebugNotes.add("the page's process ended, starting it again")
        #endif
        if webView.url == nil { webView.load(URLRequest(url: url(config.start))) } else { webView.reload() }
    }

    // MARK: Answers for a page

    // The pages never ask for typed text this way, so prompt() is how one gets
    // an answer from the app without waiting for a message back.
    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        #if DEBUG
        DebugNotes.add("asked \(prompt), main frame \(frame.isMainFrame), address \(webView.url?.absoluteString ?? "none"), app \(Shell.state)")
        if prompt == "shell:storage" { return completionHandler(Shell.kept()) }
        #endif
        guard frame.isMainFrame, webView.url?.scheme == Shell.scheme, prompt.hasPrefix("shell:") else { return completionHandler(nil) }
        completionHandler(answer(String(prompt.dropFirst(6))))
    }

    // MARK: Keeping what the pages store

    // Pages keep their data in web storage, which iOS may clear when the phone
    // runs short of space. A copy goes in the app's own files, which are in the
    // phone's backup, and is put back if the storage is ever found empty.
    private static var storageFile: URL {
        let folder = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder.appendingPathComponent("storage.json")
    }

    // Put back by a page that finds its storage empty. The copy rides in the script
    // itself, so a page never waits on the app for it before it can start. It is data
    // only: handed over as one quoted string for JSON.parse, it can only become values.
    private static func restore() -> String {
        guard let saved = kept(),
              let quoted = try? JSONSerialization.data(withJSONObject: saved, options: .fragmentsAllowed),
              let literal = String(data: quoted, encoding: .utf8) else { return "" }
        return "(() => { try { if (!localStorage.length) { const s = JSON.parse(\(literal)); for (const k in s) localStorage.setItem(k, s[k]); } } catch (e) {} })();"
    }

    private static func kept() -> String? {
        guard let saved = try? String(contentsOf: storageFile, encoding: .utf8), saved.hasPrefix("{"), saved.count > 2 else { return nil }
        return saved
    }

    /// One of the app's own pages is up, or on its way.
    var onAppPage: Bool { isViewLoaded && web.url?.scheme == Shell.scheme }

    func keepStorage() {
        guard isViewLoaded, web.url?.scheme == Shell.scheme else { return }
        web.evaluateJavaScript("JSON.stringify(localStorage)") { [weak self] value, _ in
            guard let text = value as? String, text.hasPrefix("{"), let data = text.data(using: .utf8) else { return }
            // Empty storage never replaces a copy that has something in it.
            if text.count <= 2, Shell.kept() != nil { return }
            try? data.write(to: Shell.storageFile, options: .atomic)
            // The next page to start gets this copy, not the one from when the app opened.
            if let self { self.addScripts(to: self.web.configuration.userContentController) }
        }
    }
}

/// Serves the bundled web folder to the web view.
final class Pages: NSObject, WKURLSchemeHandler {
    private let config: ShellConfig
    private let folder: URL
    // The kinds of file in the bundled folder (see scripts/ios-bundle.mjs).
    private static let types = [
        "html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8", "css": "text/css; charset=utf-8",
        "png": "image/png", "woff2": "font/woff2", "txt": "text/plain; charset=utf-8",
    ]

    init(config: ShellConfig) {
        self.config = config
        folder = Bundle.main.resourceURL!.appendingPathComponent("web", isDirectory: true).standardizedFileURL
    }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, let file = file(for: url.path), let data = try? Data(contentsOf: file) else {
            return task.didFailWithError(URLError(.fileDoesNotExist))
        }
        let type = Pages.types[file.pathExtension.lowercased()] ?? "application/octet-stream"
        let headers = ["Content-Type": type, "Content-Length": String(data.count), "Cache-Control": "no-cache"]
        guard let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers) else {
            return task.didFailWithError(URLError(.badServerResponse))
        }
        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}

    private func file(for path: String) -> URL? {
        guard path.hasPrefix(config.root) else { return nil }
        var rest = String(path.dropFirst(config.root.count))
        if rest.isEmpty || rest.hasSuffix("/") { rest += "index.html" }
        let file = folder.appendingPathComponent(rest).standardizedFileURL
        var isFolder: ObjCBool = false
        if file.path.hasPrefix(folder.path + "/"), FileManager.default.fileExists(atPath: file.path, isDirectory: &isFolder), !isFolder.boolValue { return file }
        return nil
    }
}

#if DEBUG
/// Debug builds only: what the shell and its pages did, one line each, in Documents/page.log,
/// where the simulator run (.github/workflows/ios.yml) reads it.
enum DebugNotes {
    private static let file = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("page.log")
    private static let queue = DispatchQueue(label: "notes")

    static func add(_ text: String) {
        let line = String(format: "%.3f page: %@\n", Date().timeIntervalSince1970.truncatingRemainder(dividingBy: 1000), text)
        queue.async {
            guard let data = line.data(using: .utf8) else { return }
            if let handle = try? FileHandle(forWritingTo: file) { handle.seekToEndOfFile(); handle.write(data); try? handle.close() }
            else { try? data.write(to: file) }
        }
    }
}
#endif

/// Notifications the phone shows by itself at a set time. No server involved.
enum Notices {
    static func allowed(_ done: @escaping (Bool) -> Void) {
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            let status = settings.authorizationStatus
            DispatchQueue.main.async { done(status == .authorized || status == .provisional) }
        }
    }

    static func ask(_ done: @escaping (Bool) -> Void) {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { allowed, _ in
            DispatchQueue.main.async { done(allowed) }
        }
    }

    /// Swaps everything waiting for these: [{ id, at (ms), title, body }].
    /// iOS keeps at most 64 per app, so only the soonest go in.
    static func replace(_ items: [[String: Any]], limit: Int = 60) {
        let center = UNUserNotificationCenter.current()
        center.removeAllPendingNotificationRequests()
        let now = Date().timeIntervalSince1970 * 1000
        let due = items
            .compactMap { item -> (at: Double, item: [String: Any])? in
                guard let at = (item["at"] as? NSNumber)?.doubleValue, at > now else { return nil }
                return (at, item)
            }
            .sorted { $0.at < $1.at }
            .prefix(limit)
        for (at, item) in due {
            let content = UNMutableNotificationContent()
            content.title = item["title"] as? String ?? ""
            content.body = item["body"] as? String ?? ""
            content.sound = .default
            let when = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute, .second], from: Date(timeIntervalSince1970: at / 1000))
            let id = item["id"] as? String ?? String(Int(at))
            center.add(UNNotificationRequest(identifier: id, content: content, trigger: UNCalendarNotificationTrigger(dateMatching: when, repeats: false)))
        }
    }
}

@main
final class AppDelegate: UIResponder, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        App.launched()
        return true
    }

    func application(_ application: UIApplication, configurationForConnecting connectingSceneSession: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let scene = UISceneConfiguration(name: "Default", sessionRole: connectingSceneSession.role)
        scene.delegateClass = SceneDelegate.self
        return scene
    }

    // A reminder that comes due while the app is open isn't shown: they're already here.
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
        DispatchQueue.main.async { App.openedReminder() }
        completionHandler()
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let shell = Shell(config: App.config)
        App.setUp(shell)
        let window = UIWindow(windowScene: scene)
        window.backgroundColor = App.config.background
        window.rootViewController = shell
        window.makeKeyAndVisible()
        self.window = window
        // Opened by a group's invite link (Universal Links): the app wasn't running.
        if let link = connectionOptions.userActivities.first(where: { $0.activityType == NSUserActivityTypeBrowsingWeb })?.webpageURL { App.opened(link: link) }
        // Opened from the home screen widget.
        if let link = connectionOptions.urlContexts.first?.url { App.opened(link: link) }
    }

    // The home screen widget tapped while the app was running.
    func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
        if let link = contexts.first?.url { App.opened(link: link) }
    }

    // A group's invite link opened while the app was running, in front or behind.
    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        if userActivity.activityType == NSUserActivityTypeBrowsingWeb, let link = userActivity.webpageURL { App.opened(link: link) }
    }
}
