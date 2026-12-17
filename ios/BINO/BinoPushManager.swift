import UIKit
import UserNotifications
import WebKit

/// APNs registration for the iOS shell. Tokens are uploaded after login via BinoNativeAPI.
@MainActor
final class BinoPushManager: NSObject, ObservableObject {
    static let shared = BinoPushManager()

    @Published private(set) var deviceTokenHex: String?
    @Published private(set) var authorizationStatus: UNAuthorizationStatus = .notDetermined

    /// Deep-link path from a notification tap (e.g. `/tickets?ticket=…`).
    @Published var pendingRoutePath: String?

    private var pendingUpload = false

    private override init() {
        super.init()
    }

    func configure() {
        UNUserNotificationCenter.current().delegate = self
        refreshAuthorizationStatus()
    }

    func requestAuthorizationAndRegister() {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .badge, .sound]) { granted, _ in
            Task { @MainActor in
                self.refreshAuthorizationStatus()
                if granted {
                    UIApplication.shared.registerForRemoteNotifications()
                }
            }
        }
    }

    func handleDeviceToken(_ deviceToken: Data) {
        let hex = deviceToken.map { String(format: "%02x", $0) }.joined()
        deviceTokenHex = hex
        if pendingUpload {
            Task { await self.uploadTokenIfPossible(webView: nil) }
        }
    }

    func handleRegistrationError(_ error: Error) {
        NSLog("[BINO] APNs registration failed: %@", error.localizedDescription)
    }

    /// Call after session cookies exist (dashboard load / sessionReady bridge).
    func uploadTokenIfPossible(webView: WKWebView?) async {
        pendingUpload = true
        guard let hex = deviceTokenHex else {
            requestAuthorizationAndRegister()
            return
        }
        if let webView {
            await BinoNativeAPI.syncCookies(from: webView)
        }
        let environment = AppConfig.apnsEnvironment
        let ok = await BinoNativeAPI.registerPushToken(hex, environment: environment)
        if ok {
            pendingUpload = false
        }
    }

    func clearBadge() {
        UNUserNotificationCenter.current().setBadgeCount(0)
    }

    func consumePendingRoute() -> String? {
        let path = pendingRoutePath
        pendingRoutePath = nil
        return path
    }

    private func refreshAuthorizationStatus() {
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            Task { @MainActor in
                self.authorizationStatus = settings.authorizationStatus
            }
        }
    }

    func routePath(from userInfo: [AnyHashable: Any]) -> String? {
        if let url = userInfo["url"] as? String, url.hasPrefix("/") {
            return url
        }
        if let aps = userInfo["aps"] as? [String: Any], let url = aps["url"] as? String, url.hasPrefix("/") {
            return url
        }
        return "/tickets"
    }
}

extension BinoPushManager: UNUserNotificationCenterDelegate {
    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .sound, .badge])
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let info = response.notification.request.content.userInfo
        Task { @MainActor in
            self.pendingRoutePath = self.routePath(from: info)
            self.clearBadge()
            completionHandler()
        }
    }
}
