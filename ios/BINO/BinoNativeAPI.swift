import Foundation
import WebKit

/// Cookie-aware HTTPS calls to bino.casa from the native shell.
enum BinoNativeAPI {
    static let baseURL = URL(string: "https://bino.casa")!
    private static let nativeSession: URLSession = {
        let config = URLSessionConfiguration.default
        config.httpCookieStorage = .shared
        config.httpCookieAcceptPolicy = .always
        config.httpShouldSetCookies = true
        return URLSession(configuration: config)
    }()

    struct OpsTicket: Decodable, Identifiable {
        let id: String
        let ticket_number: Int
        let status: String
        let description: String
        let href: String

        enum CodingKeys: String, CodingKey {
            case id, ticket_number, status, description, href
        }

        init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            id = try container.decode(String.self, forKey: .id)
            if let number = try? container.decode(Int.self, forKey: .ticket_number) {
                ticket_number = number
            } else if let raw = try? container.decode(String.self, forKey: .ticket_number) {
                ticket_number = Int(raw) ?? 0
            } else {
                ticket_number = 0
            }
            status = (try? container.decode(String.self, forKey: .status)) ?? "NEW"
            description = (try? container.decode(String.self, forKey: .description)) ?? ""
            href = (try? container.decode(String.self, forKey: .href)) ?? "/tickets"
        }
    }

    struct OpsStripResponse: Decodable {
        let ok: Bool?
        let tickets: [OpsTicket]
    }

    static func syncCookies(from webView: WKWebView?) async {
        guard let store = webView?.configuration.websiteDataStore.httpCookieStore else { return }
        let cookies: [HTTPCookie] = await withCheckedContinuation { cont in
            store.getAllCookies { cont.resume(returning: $0) }
        }
        let storage = HTTPCookieStorage.shared
        for cookie in cookies where cookie.domain.contains("bino.casa") {
            storage.setCookie(cookie)
        }
    }

    static func registerPushToken(_ hexToken: String, environment: String) async -> Bool {
        var request = URLRequest(url: baseURL.appendingPathComponent("api/push/native/register"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let body: [String: String] = [
            "device_token": hexToken,
            "platform": "ios",
            "bundle_id": AppConfig.bundleID,
            "environment": environment,
        ]
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        do {
            let (_, response) = try await nativeSession.data(for: request)
            return (response as? HTTPURLResponse)?.statusCode == 200
        } catch {
            return false
        }
    }

    static func fetchOpsStrip() async -> [OpsTicket] {
        let url = baseURL.appendingPathComponent("api/native/ops-strip")
        do {
            let (data, response) = try await nativeSession.data(from: url)
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { return [] }
            let decoded = try JSONDecoder().decode(OpsStripResponse.self, from: data)
            return decoded.tickets
        } catch {
            return []
        }
    }

    static func uploadTicketPhoto(ticketId: String, jpegData: Data) async -> Bool {
        let boundary = "Boundary-\(UUID().uuidString)"
        var request = URLRequest(url: baseURL.appendingPathComponent("api/tickets/attachments"))
        request.httpMethod = "POST"
        request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")

        var body = Data()
        func append(_ string: String) {
            if let d = string.data(using: .utf8) { body.append(d) }
        }
        append("--\(boundary)\r\n")
        append("Content-Disposition: form-data; name=\"ticket_id\"\r\n\r\n")
        append("\(ticketId)\r\n")
        append("--\(boundary)\r\n")
        append("Content-Disposition: form-data; name=\"file\"; filename=\"bino-capture.jpg\"\r\n")
        append("Content-Type: image/jpeg\r\n\r\n")
        body.append(jpegData)
        append("\r\n--\(boundary)--\r\n")
        request.httpBody = body

        do {
            let (_, response) = try await nativeSession.data(for: request)
            return (response as? HTTPURLResponse)?.statusCode == 200
        } catch {
            return false
        }
    }
}
