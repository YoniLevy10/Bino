import Foundation

/// Native strings follow the language chosen inside the web app (BINO_LOCALE cookie).
enum BinoL10n {
    static let supported = ["he", "en", "fr", "es", "ru"]
    private static let storageKey = "bino.ui.language"

    static var language: String {
        if let saved = UserDefaults.standard.string(forKey: storageKey), supported.contains(saved) { return saved }
        let device = Bundle.preferredLocalizations(from: supported, forPreferences: Locale.preferredLanguages).first ?? "he"
        return supported.contains(device) ? device : "he"
    }

    static var isRTL: Bool { language == "he" }

    @discardableResult
    static func adopt(_ code: String) -> Bool {
        guard supported.contains(code) else { return false }
        UserDefaults.standard.set(code, forKey: storageKey)
        return true
    }

    private static let bundles: [String: Bundle] = {
        var out: [String: Bundle] = [:]
        for code in supported {
            if let path = Bundle.main.path(forResource: code, ofType: "lproj"), let b = Bundle(path: path) { out[code] = b }
        }
        return out
    }()

    static func t(_ key: String) -> String {
        (bundles[language] ?? .main).localizedString(forKey: key, value: nil, table: nil)
    }
}
