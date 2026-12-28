import Foundation

enum AppConfig {
    static let bundleID = "casa.bino.app"
    static let nativeScheme = "bino"
    static let userAgentToken = "BinoIOS/1.0"
    static let authCallbackHost = "bino.casa"
    static let authCallbackPath = "/auth/callback"

    static let homeURL = URL(string: "https://bino.casa/dashboard")!
    static let loginURL = URL(string: "https://bino.casa/login")!

    static func freshRequest(_ url: URL) -> URLRequest {
        URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30)
    }

    /// Matches server APNS_PRODUCTION: Debug → sandbox, Release → production.
    static var apnsEnvironment: String {
        #if DEBUG
        return "sandbox"
        #else
        return "production"
        #endif
    }

    enum NavigationDecision {
        case allow
        case openExternally
        case startOAuth
        case deliverToApp
    }

    static func decide(url: URL, mainFrame: Bool) -> NavigationDecision {
        let scheme = url.scheme?.lowercased() ?? ""
        if scheme == "about" || scheme == "blob" || scheme == "data" {
            return .allow
        }
        if scheme == nativeScheme {
            return .deliverToApp
        }
        if ["tel", "mailto", "sms", "whatsapp"].contains(scheme) {
            return .openExternally
        }
        if scheme != "http" && scheme != "https" {
            return mainFrame ? .openExternally : .allow
        }
        if !mainFrame {
            return .allow
        }
        if isOAuthNavigation(url) {
            return .startOAuth
        }
        if let host = url.host?.lowercased(), isFirstPartyHost(host) {
            return .allow
        }
        return .openExternally
    }

    static func isOAuthNavigation(_ url: URL) -> Bool {
        guard isAllowedOAuthStart(url) else { return false }
        let host = url.host?.lowercased() ?? ""
        if host == "accounts.google.com" || host == "appleid.apple.com" { return true }
        return url.path.contains("/auth/v1/authorize")
    }

    static func isAllowedOAuthStart(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == "https", let host = url.host?.lowercased() else { return false }
        if host == "accounts.google.com" || host == "appleid.apple.com" { return true }
        return host == "supabase.co" || host.hasSuffix(".supabase.co")
    }

    static let automationPath = "/automation"

    /// Mailbox connection starts only on Composio's hosted connect page.
    static func isAllowedMailConnectStart(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == "https", let host = url.host?.lowercased() else { return false }
        return host == "composio.dev" || host.hasSuffix(".composio.dev")
    }

    /// `bino://automation?mailbox=<id>` → `https://bino.casa/automation?mailbox=<id>`
    static func mailConnectReturnURL(from callback: URL?) -> URL {
        var components = URLComponents()
        components.scheme = "https"
        components.host = authCallbackHost
        components.path = automationPath
        if let callback,
           callback.scheme?.lowercased() == nativeScheme,
           callback.host?.lowercased() == "automation",
           let mailbox = URLComponents(url: callback, resolvingAgainstBaseURL: false)?
               .queryItems?.first(where: { $0.name == "mailbox" })?.value,
           UUID(uuidString: mailbox) != nil {
            components.queryItems = [URLQueryItem(name: "mailbox", value: mailbox)]
        }
        return components.url ?? homeURL
    }

    static func isFirstPartyHost(_ host: String) -> Bool {
        let value = host.lowercased()
        if value == "bino.casa" || value == "www.bino.casa" { return true }
        return value == "supabase.co" || value.hasSuffix(".supabase.co")
    }

    static func authorizeURLUsesNativeScheme(_ url: URL) -> Bool {
        guard let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems else { return false }
        for item in items where item.name == "redirect_to" || item.name == "redirect_uri" {
            let value = item.value ?? ""
            if value.hasPrefix("\(nativeScheme)://") { return true }
        }
        return false
    }

    /// Absolute https URL for a first-party path (`/tickets?ticket=…`).
    static func absoluteURL(path: String) -> URL? {
        var normalized = path.trimmingCharacters(in: .whitespacesAndNewlines)
        if normalized.isEmpty { return homeURL }
        if normalized.hasPrefix("https://") || normalized.hasPrefix("http://") {
            return URL(string: normalized).flatMap { isFirstPartyHost($0.host ?? "") ? $0 : nil }
        }
        if !normalized.hasPrefix("/") { normalized = "/" + normalized }
        return URL(string: "https://\(authCallbackHost)\(normalized)")
    }

    /// Universal Link / https product URL → load in-app (not Safari).
    static func inAppURL(fromOpenURL url: URL) -> URL? {
        let scheme = url.scheme?.lowercased() ?? ""
        if scheme == nativeScheme {
            if let auth = httpsCallback(fromNative: url) { return auth }
            var components = URLComponents()
            components.scheme = "https"
            components.host = authCallbackHost
            let host = url.host ?? ""
            let path = url.path
            if host.isEmpty {
                components.path = path.isEmpty ? "/" : path
            } else {
                components.path = "/" + host + (path == "/" ? "" : path)
            }
            components.percentEncodedQuery = url.query
            return components.url
        }
        if scheme == "https", let host = url.host?.lowercased(), isFirstPartyHost(host) {
            return url
        }
        return nil
    }

    /// `bino://auth/callback?code=&next=` → `https://bino.casa/auth/callback?...`
    static func httpsCallback(fromNative url: URL) -> URL? {
        guard url.scheme?.lowercased() == nativeScheme else { return nil }
        let host = (url.host ?? "").lowercased()
        let path = url.path
        let isAuthHost = host == "auth"
        let isAuthPath = path == authCallbackPath || path.hasPrefix(authCallbackPath + "/")
        let isBareAuth = host.isEmpty && (path.isEmpty || path == "/" || isAuthPath)
        guard isAuthHost || isAuthPath || isBareAuth else { return nil }

        var components = URLComponents()
        components.scheme = "https"
        components.host = authCallbackHost
        if isAuthHost {
            components.path = "/auth" + (path.isEmpty ? "/callback" : path)
        } else if isAuthPath {
            components.path = path
        } else {
            components.path = authCallbackPath
        }
        components.percentEncodedQuery = url.query
        guard let resolved = components.url, resolved.host == authCallbackHost else { return nil }
        if resolved.path != authCallbackPath && !resolved.path.hasPrefix(authCallbackPath + "/") {
            return nil
        }
        return resolved
    }
}
