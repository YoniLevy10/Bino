import AuthenticationServices
import UIKit
import WebKit

@MainActor
final class BinoShellModel: NSObject, ObservableObject {
    @Published var uiLanguage = BinoL10n.language
    @Published var isLoading = true

    func syncLanguage(from webView: WKWebView) {
        let host = AppConfig.homeURL.host ?? ""
        webView.configuration.websiteDataStore.httpCookieStore.getAllCookies { cookies in
            guard let value = cookies.first(where: { $0.name == "BINO_LOCALE" && host.hasSuffix($0.domain.trimmingCharacters(in: CharacterSet(charactersIn: "."))) })?.value else { return }
            Task { @MainActor in
                if BinoL10n.adopt(value), self.uiLanguage != value { self.uiLanguage = value }
            }
        }
    }
    @Published var progress: Double = 0
    @Published var showLaunchSplash = true
    @Published var showOffline = false
    @Published var opsTickets: [BinoNativeAPI.OpsTicket] = []
    @Published var showCamera = false
    @Published var cameraTicketId: String?
    @Published var cameraStatusMessage: String?
    @Published var showTicketPicker = false
    @Published var currentPath = ""

    /// Product pages after login. Native push still registers here even without a top strip.
    private var isAuthenticatedProductPath: Bool {
        let path = currentPath
        if path.isEmpty || path == "/" || path.hasPrefix("/login") || path.hasPrefix("/auth") || path.hasPrefix("/signup")
            || path.hasPrefix("/privacy") || path.hasPrefix("/terms") {
            return false
        }
        return true
    }

    weak var webView: WKWebView?
    private var authSession: ASWebAuthenticationSession?
    private let oauthPresenter = OAuthPresenter()
    private var consumedAuthCodes = Set<String>()

    func attach(_ webView: WKWebView) {
        self.webView = webView
        oauthPresenter.anchorView = webView
    }

    private var started = false
    private var pendingURL: URL?
    private var printView: WKWebView?
    private var printLoader: PrintLoader?

    /// A link that cold-starts the app wins over the home page.
    func startInitialLoad() {
        started = true
        load(pendingURL ?? AppConfig.homeURL)
        pendingURL = nil
    }

    func load(_ url: URL) {
        showOffline = false
        isLoading = true
        guard started, let webView else {
            pendingURL = url
            return
        }
        webView.load(AppConfig.freshRequest(url))
    }

    @discardableResult
    func present(_ controller: UIViewController) -> Bool {
        guard let webView, var top = webView.window?.rootViewController else { return false }
        while let next = top.presentedViewController { top = next }
        guard !top.isBeingDismissed else { return false }
        if let popover = controller.popoverPresentationController {
            popover.sourceView = webView
            popover.sourceRect = CGRect(x: webView.bounds.midX, y: webView.bounds.midY, width: 0, height: 0)
            popover.permittedArrowDirections = []
        }
        top.present(controller, animated: true)
        return true
    }

    private func shareFile(filename: String, base64: String) {
        guard let data = Data(base64Encoded: base64) else { return }
        let cleaned = (filename as NSString).lastPathComponent
            .replacingOccurrences(of: ":", with: "-")
            .trimmingCharacters(in: CharacterSet(charactersIn: ". "))
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("bino-share", isDirectory: true)
        try? FileManager.default.removeItem(at: folder)
        let file = folder.appendingPathComponent(cleaned.isEmpty || cleaned == "/" ? "bino-file" : cleaned)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try data.write(to: file, options: .atomic)
        } catch { return }
        let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        sheet.completionWithItemsHandler = { _, _, _, _ in try? FileManager.default.removeItem(at: folder) }
        present(sheet)
    }

    private func printHTML(_ html: String) {
        let configuration = WKWebViewConfiguration()
        configuration.defaultWebpagePreferences.allowsContentJavaScript = false
        let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 800, height: 1100), configuration: configuration)
        let loader = PrintLoader { [weak self] view in
            guard let self else { return }
            let controller = UIPrintInteractionController.shared
            let info = UIPrintInfo(dictionary: nil)
            info.outputType = .general
            info.jobName = view.title?.isEmpty == false ? view.title! : "BINO"
            controller.printInfo = info
            controller.printFormatter = view.viewPrintFormatter()
            controller.present(animated: true) { [weak self] _, _, _ in
                self?.printView = nil
                self?.printLoader = nil
            }
        }
        view.navigationDelegate = loader
        printView = view
        printLoader = loader
        view.loadHTMLString(html, baseURL: AppConfig.homeURL)
    }

    func reload() {
        showOffline = false
        if webView?.url == nil {
            load(AppConfig.homeURL)
        } else {
            if let current = webView?.url {
                webView?.load(AppConfig.freshRequest(current))
            } else {
                webView?.reload()
            }
        }
    }

    func navigateToPath(_ path: String) {
        guard let url = AppConfig.absoluteURL(path: path) else { return }
        load(url)
    }

    func noteProgress(_ value: Double) {
        progress = value
        if value < 1 {
            isLoading = true
        }
    }

    func noteURL(_ url: URL?) {
        currentPath = url?.path ?? ""
    }

    func noteFinished() {
        isLoading = false
        progress = 1
        showLaunchSplash = false
        showOffline = false
        noteURL(webView?.url)
        if currentPath.isEmpty, let url = webView?.url {
            noteURL(url)
        }
        applyPendingNotificationRouteIfNeeded()
        if isAuthenticatedProductPath {
            Task {
                await BinoPushManager.shared.uploadTokenIfPossible(webView: webView)
            }
        } else {
            opsTickets = []
        }
    }

    func noteFailed(_ error: Error) {
        let nsError = error as NSError
        if nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorCancelled {
            return
        }
        isLoading = false
        showLaunchSplash = false
        if webView?.url == nil {
            showOffline = true
        }
    }

    func handleScriptMessage(_ body: Any) {
        guard let payload = body as? [String: Any],
              let type = payload["type"] as? String else { return }

        switch type {
        case "oauth":
            guard let urlString = payload["url"] as? String,
                  let url = URL(string: urlString) else { return }
            beginOAuth(url: url)
        case "mailConnect":
            guard let urlString = payload["url"] as? String,
                  let url = URL(string: urlString) else { return }
            beginMailConnect(url: url)
        case "shareFile":
            guard let filename = payload["filename"] as? String,
                  let base64 = payload["base64"] as? String else { return }
            shareFile(filename: filename, base64: base64)
        case "printHtml":
            guard let html = payload["html"] as? String else { return }
            printHTML(html)
        case "registerPush", "sessionReady":
            Task {
                await BinoPushManager.shared.uploadTokenIfPossible(webView: webView)
                await refreshOpsStrip()
            }
        case "capturePhoto":
            let ticketId = (payload["ticketId"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
            if let ticketId, !ticketId.isEmpty {
                beginCamera(ticketId: ticketId)
            } else {
                beginCameraForSelectedOrPrompt()
            }
        default:
            break
        }
    }

    func beginOAuth(url: URL) {
        guard AppConfig.isAllowedOAuthStart(url) else { return }
        authSession?.cancel()
        let callback: ASWebAuthenticationSession.Callback = AppConfig.authorizeURLUsesNativeScheme(url)
            ? .customScheme(AppConfig.nativeScheme)
            : .https(host: AppConfig.authCallbackHost, path: AppConfig.authCallbackPath)
        let session = ASWebAuthenticationSession(url: url, callback: callback) { [weak self] callbackURL, error in
            Task { @MainActor in
                guard let self else { return }
                self.authSession = nil
                if let callbackURL {
                    self.handleOpenURL(callbackURL)
                    return
                }
                if Self.isCancellation(error) {
                    self.load(AppConfig.loginURL)
                }
            }
        }
        session.presentationContextProvider = oauthPresenter
        session.prefersEphemeralWebBrowserSession = false
        oauthPresenter.anchorView = webView
        authSession = session
        if !session.start() {
            authSession = nil
            load(url)
        }
    }

    func beginMailConnect(url: URL) {
        guard AppConfig.isAllowedMailConnectStart(url) else {
            load(AppConfig.mailConnectReturnURL(from: nil))
            return
        }
        authSession?.cancel()
        let session = ASWebAuthenticationSession(url: url, callback: .customScheme(AppConfig.nativeScheme)) { [weak self] callbackURL, _ in
            Task { @MainActor in
                guard let self else { return }
                self.authSession = nil
                self.load(AppConfig.mailConnectReturnURL(from: callbackURL))
            }
        }
        session.presentationContextProvider = oauthPresenter
        session.prefersEphemeralWebBrowserSession = false
        oauthPresenter.anchorView = webView
        authSession = session
        if !session.start() {
            authSession = nil
            UIApplication.shared.open(url)
        }
    }

    func handleOpenURL(_ url: URL) {
        if let inApp = AppConfig.inAppURL(fromOpenURL: url) {
            if inApp.path == AppConfig.authCallbackPath || inApp.path.hasPrefix(AppConfig.authCallbackPath + "/") {
                loadCallbackOnce(inApp)
            } else {
                load(inApp)
            }
            return
        }
    }

    func applyPendingNotificationRouteIfNeeded() {
        guard let path = BinoPushManager.shared.consumePendingRoute() else { return }
        navigateToPath(path)
    }

    func refreshOpsStrip() async {
        await BinoNativeAPI.syncCookies(from: webView)
        let tickets = await BinoNativeAPI.fetchOpsStrip()
        opsTickets = tickets
    }

    func beginCameraForSelectedOrPrompt() {
        if let first = opsTickets.first {
            beginCamera(ticketId: first.id)
            return
        }
        Task {
            await refreshOpsStrip()
            if let first = opsTickets.first {
                beginCamera(ticketId: first.id)
            } else {
                showTicketPicker = true
                cameraStatusMessage = BinoL10n.t("camera.noTickets")
            }
        }
    }

    func beginCamera(ticketId: String) {
        cameraTicketId = ticketId
        cameraStatusMessage = nil
        showCamera = true
    }

    func handleCapturedImage(_ image: UIImage) {
        showCamera = false
        guard let ticketId = cameraTicketId else { return }
        guard let data = image.jpegData(compressionQuality: 0.82) else {
            cameraStatusMessage = BinoL10n.t("camera.saveFailed")
            return
        }
        Task {
            await BinoNativeAPI.syncCookies(from: webView)
            let ok = await BinoNativeAPI.uploadTicketPhoto(ticketId: ticketId, jpegData: data)
            cameraStatusMessage = ok ? BinoL10n.t("camera.attached") : BinoL10n.t("camera.uploadFailed")
            if ok {
                navigateToPath("/tickets?ticket=\(ticketId)")
            }
        }
    }

    func cancelCamera() {
        showCamera = false
        cameraTicketId = nil
    }

    private func loadCallbackOnce(_ url: URL) {
        if let code = URLComponents(url: url, resolvingAgainstBaseURL: false)?
            .queryItems?
            .first(where: { $0.name == "code" })?
            .value {
            if consumedAuthCodes.contains(code) { return }
            consumedAuthCodes.insert(code)
        }
        load(url)
    }

    private static func isCancellation(_ error: Error?) -> Bool {
        let nsError = error as NSError?
        return nsError?.domain == ASWebAuthenticationSessionErrorDomain
            && nsError?.code == ASWebAuthenticationSessionError.canceledLogin.rawValue
    }
}

final class PrintLoader: NSObject, WKNavigationDelegate {
    private var onLoad: ((WKWebView) -> Void)?

    init(onLoad: @escaping (WKWebView) -> Void) {
        self.onLoad = onLoad
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        onLoad?(webView)
        onLoad = nil
    }
}

final class OAuthPresenter: NSObject, ASWebAuthenticationPresentationContextProviding {
    weak var anchorView: UIView?

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        if let window = anchorView?.window {
            return window
        }
        let scene = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .first { $0.activationState == .foregroundActive }
        return scene?.windows.first { $0.isKeyWindow } ?? ASPresentationAnchor()
    }
}
