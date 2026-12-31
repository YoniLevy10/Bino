import SwiftUI

/// First-paint shell matching the web `AppSplashScreen`: logo, Bino wordmark, centered bar.
struct BinoLaunchSplashView: View {
    var progress: Double

    var body: some View {
        VStack(spacing: 0) {
            Spacer(minLength: 0)

            VStack(spacing: 20) {
                Image("BinoMark")
                    .resizable()
                    .scaledToFit()
                    .frame(width: 80, height: 80)
                    .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                    .shadow(color: Color(red: 26 / 255, green: 26 / 255, blue: 46 / 255).opacity(0.08), radius: 16, y: 8)

                Text("Bino")
                    .font(.system(size: 28, weight: .semibold))
                    .tracking(2.2)
                    .foregroundStyle(Color(red: 26 / 255, green: 26 / 255, blue: 46 / 255))
            }

            Text(BinoL10n.t("splash.loading"))
                .font(.system(size: 11, weight: .medium))
                .tracking(3.1)
                .textCase(.uppercase)
                .foregroundStyle(Color(red: 0, green: 102 / 255, blue: 1))
                .padding(.top, 12)

            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule()
                        .fill(Color(red: 232 / 255, green: 232 / 255, blue: 237 / 255))
                    Capsule()
                        .fill(
                            LinearGradient(
                                colors: [
                                    Color(red: 0, green: 102 / 255, blue: 1),
                                    Color(red: 51 / 255, green: 153 / 255, blue: 1),
                                ],
                                startPoint: .leading,
                                endPoint: .trailing
                            )
                        )
                        .frame(width: max(8, geo.size.width * CGFloat(clampedProgress)))
                }
            }
            .frame(width: 192, height: 2)
            .padding(.top, 56)
            .environment(\.layoutDirection, .leftToRight)

            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(BinoColor.background)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(BinoL10n.t("splash.loading"))
        .accessibilityAddTraits(.updatesFrequently)
    }

    private var clampedProgress: Double {
        min(1, max(0.12, progress))
    }
}
