import AuthenticationServices
import UIKit
import WebKit

@MainActor
final class BinoShellModel: NSObject, ObservableObject {
    @Published var isLoading = true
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
        if path.isEmpty || path == "/" || path.hasPrefix("/login") || path.hasPrefix("/auth")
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

    func load(_ url: URL) {
        showOffline = false
        isLoading = true
        webView?.load(AppConfig.freshRequest(url))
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
                cameraStatusMessage = "אין תקלות פתוחות לצירוף תמונה. פתחו תקלה ואז צלמו."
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
            cameraStatusMessage = "שמירת התמונה נכשלה"
            return
        }
        Task {
            await BinoNativeAPI.syncCookies(from: webView)
            let ok = await BinoNativeAPI.uploadTicketPhoto(ticketId: ticketId, jpegData: data)
            cameraStatusMessage = ok ? "התמונה צורפה לתקלה" : "העלאת התמונה נכשלה — בדקו התחברות"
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
