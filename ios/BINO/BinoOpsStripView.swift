import SwiftUI

/// Minimal native home/ticket strip so the binary is not only a full-screen WKWebView (4.2).
struct BinoOpsStripView: View {
    @ObservedObject var model: BinoShellModel

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                stripButton(title: "דשבורד", systemImage: "house.fill") {
                    model.navigateToPath("/dashboard")
                }
                stripButton(title: "תקלות", systemImage: "wrench.and.screwdriver.fill") {
                    model.navigateToPath("/tickets")
                    Task { await model.refreshOpsStrip() }
                }
                stripButton(title: "צלם", systemImage: "camera.fill") {
                    model.beginCameraForSelectedOrPrompt()
                }
                Spacer(minLength: 0)
                if model.opsTickets.isEmpty == false {
                    Text("\(model.opsTickets.count) פתוחות")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)

            if !model.opsTickets.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(model.opsTickets) { ticket in
                            Button {
                                model.navigateToPath(ticket.href)
                            } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text("#\(ticket.ticket_number)")
                                        .font(.caption.weight(.bold))
                                    Text(ticket.description.isEmpty ? ticket.status : ticket.description)
                                        .font(.caption2)
                                        .lineLimit(1)
                                        .foregroundStyle(.secondary)
                                }
                                .padding(.horizontal, 10)
                                .padding(.vertical, 6)
                                .background(Color.white.opacity(0.85))
                                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(.horizontal, 12)
                    .padding(.bottom, 8)
                }
            }
        }
        .background(
            LinearGradient(
                colors: [
                    Color(red: 249 / 255, green: 249 / 255, blue: 251 / 255),
                    Color(red: 236 / 255, green: 240 / 255, blue: 248 / 255),
                ],
                startPoint: .top,
                endPoint: .bottom
            )
            .shadow(color: .black.opacity(0.06), radius: 4, y: 2)
        )
    }

    private func stripButton(title: String, systemImage: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Label(title, systemImage: systemImage)
                .font(.caption.weight(.semibold))
                .padding(.horizontal, 10)
                .padding(.vertical, 7)
                .background(BinoColor.blue.opacity(0.12))
                .foregroundStyle(BinoColor.blue)
                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        }
        .buttonStyle(.plain)
    }
}
