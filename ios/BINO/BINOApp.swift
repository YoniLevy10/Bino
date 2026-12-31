import SwiftUI
import UIKit

final class BinoAppDelegate: NSObject, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        BinoPushManager.shared.configure()
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        Task { @MainActor in
            BinoPushManager.shared.handleDeviceToken(deviceToken)
        }
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        Task { @MainActor in
            BinoPushManager.shared.handleRegistrationError(error)
        }
    }
}

@main
struct BINOApp: App {
    @UIApplicationDelegateAdaptor(BinoAppDelegate.self) private var appDelegate
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            BinoRootView()
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active {
                Task { @MainActor in
                    BinoPushManager.shared.clearBadge()
                }
            }
        }
    }
}

struct BinoRootView: View {
    @StateObject private var model = BinoShellModel()
    @ObservedObject private var push = BinoPushManager.shared

    var body: some View {
        VStack(spacing: 0) {
            ZStack(alignment: .top) {
                BinoWebRepresentable(model: model)
                    .background(BinoColor.background)

                if model.isLoading && !model.showLaunchSplash {
                    ProgressView(value: model.progress)
                        .progressViewStyle(.linear)
                        .tint(BinoColor.blue)
                        .frame(height: 3)
                }

                if model.showLaunchSplash {
                    BinoLaunchSplashView(progress: model.progress)
                        .transition(.opacity)
                }

                if model.showOffline {
                    offlineOverlay
                }

                if let message = model.cameraStatusMessage {
                    Text(message)
                        .font(.footnote.weight(.medium))
                        .padding(.horizontal, 12)
                        .padding(.vertical, 8)
                        .background(.ultraThinMaterial)
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                        .padding(.top, 12)
                        .onTapGesture { model.cameraStatusMessage = nil }
                }
            }
        }
        .environment(\.layoutDirection, model.uiLanguage == "he" ? .rightToLeft : .leftToRight)
        .onOpenURL { model.handleOpenURL($0) }
        .onAppear {
            BinoPushManager.shared.requestAuthorizationAndRegister()
        }
        .onChange(of: push.pendingRoutePath) { _, path in
            if path != nil {
                model.applyPendingNotificationRouteIfNeeded()
            }
        }
        .fullScreenCover(isPresented: $model.showCamera) {
            BinoCameraCaptureView(
                onImage: { model.handleCapturedImage($0) },
                onCancel: { model.cancelCamera() }
            )
            .ignoresSafeArea()
        }
    }

    private var offlineOverlay: some View {
        VStack(spacing: 16) {
            Text(BinoL10n.t("offline.title"))
                .font(.title2.weight(.semibold))
            Text(BinoL10n.t("offline.body"))
                .font(.body)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            Button(BinoL10n.t("offline.retry")) {
                model.load(AppConfig.homeURL)
            }
            .buttonStyle(.borderedProminent)
            .tint(BinoColor.blue)
        }
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(BinoColor.background)
    }
}

enum BinoColor {
    static let background = Color(red: 249 / 255, green: 249 / 255, blue: 251 / 255)
    static let blue = Color(red: 0, green: 122 / 255, blue: 1)
}
