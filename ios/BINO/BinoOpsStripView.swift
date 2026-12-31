import SwiftUI

/// Minimal native home/ticket strip so the binary is not only a full-screen WKWebView (4.2).
struct BinoOpsStripView: View {
    @ObservedObject var model: BinoShellModel

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                stripButton(title: BinoL10n.t("ops.dashboard"), systemImage: "house.fill") {
                    model.navigateToPath("/dashboard")
                }
                stripButton(title: BinoL10n.t("ops.tickets"), systemImage: "wrench.and.screwdriver.fill") {
                    model.navigateToPath("/tickets")
                    Task { await model.refreshOpsStrip() }
                }
                stripButton(title: BinoL10n.t("ops.camera"), systemImage: "camera.fill") {
                    model.beginCameraForSelectedOrPrompt()
                }
                Spacer(minLength: 0)
                if model.opsTickets.isEmpty == false {
                    Text(String(format: BinoL10n.t("ops.openCount"), model.opsTickets.count))
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            LinearGradient(
                colors: [
                    Color(red: 249 / 255, green: 249 / 255, blue: 251 / 255),
                    Color(red: 236 / 255, green: 240 / 255, blue: 248 / 255),
                ],
                startPoint: .top,
                endPoint: .bottom
            )
        )
        .overlay(alignment: .bottom) {
            Rectangle()
                .fill(Color.black.opacity(0.06))
                .frame(height: 1)
        }
    }

    private func stripButton(title: String, systemImage: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 5) {
                Image(systemName: systemImage)
                    .font(.caption.weight(.semibold))
                Text(title)
                    .font(.caption.weight(.semibold))
                    .lineLimit(1)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .background(BinoColor.blue.opacity(0.12))
            .foregroundStyle(BinoColor.blue)
            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
    }
}
