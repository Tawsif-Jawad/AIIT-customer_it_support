// The one-line Setup Code from the AIIT portal. Same rules as packages/shared/src/device-onboarding.ts.
// It contains the one-time enrollment token: it stays in memory and is never saved or logged.
import Foundation
import Security

struct SetupError: LocalizedError { let message: String; init(_ message: String) { self.message = message }; var errorDescription: String? { message } }

struct SetupCode {
  static let prefix = "AIIT-CONNECT:v1:"
  let server: String
  let token: String
  let hostname: String
  let caPem: String?

  private struct Contents: Decodable { let v: Int; let server: String; let token: String; let hostname: String; let caPem: String? }

  /// Chat and mail programs wrap long lines, so spaces and line breaks are ignored.
  static func compact(_ text: String) -> String { text.replacingOccurrences(of: "\\s+", with: "", options: .regularExpression) }

  init(_ text: String) throws {
    let code = SetupCode.compact(text)
    guard code.hasPrefix(SetupCode.prefix) else { throw SetupError("This is not an AIIT Setup Code. It starts with \(SetupCode.prefix)") }
    let body = String(code.dropFirst(SetupCode.prefix.count))
    let incomplete = SetupError("The Setup Code is incomplete. Copy it again from AIIT.")
    guard code.utf8.count <= 32_000, SetupCode.matches(body, "^[A-Za-z0-9_-]+\\z"), body.count % 4 != 1 else { throw incomplete }
    let base64 = body.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    guard let data = Data(base64Encoded: base64 + String(repeating: "=", count: (4 - body.count % 4) % 4)),
          String(data: data, encoding: .utf8) != nil, // JSONDecoder alone repairs invalid bytes
          let contents = try? JSONDecoder().decode(Contents.self, from: data) else { throw incomplete }
    guard contents.v == 1 else { throw SetupError("This Setup Code was made for another version of AIIT.") }
    guard SetupCode.matches(contents.server, "^https?://[^/?#@\\s]+/?\\z"), let parts = URLComponents(string: contents.server), let host = parts.host,
          parts.scheme == "https" || ["127.0.0.1", "localhost", "::1", "[::1]"].contains(host.lowercased()) else {
      throw SetupError("The server address in a Setup Code must start with https://.")
    }
    guard SetupCode.matches(contents.token, "^enr_[a-f0-9]{32,128}\\z") else { throw SetupError("The Setup Code has no valid enrollment token.") }
    guard SetupCode.matches(contents.hostname, "^[a-zA-Z0-9._-]{1,128}\\z") else { throw SetupError("The Setup Code has no valid device name.") }
    server = contents.server; token = contents.token; hostname = contents.hostname
    caPem = try contents.caPem.map(SetupCode.publicCertificates)
  }

  private static func matches(_ text: String, _ pattern: String) -> Bool { text.range(of: pattern, options: .regularExpression) != nil }

  /// Accepts public certificates and nothing else.
  private static func publicCertificates(_ text: String) throws -> String {
    guard !text.contains("PRIVATE KEY") else { throw SetupError("The Setup Code contains a private key. Only a public certificate is allowed.") }
    let invalid = SetupError("The certificate in the Setup Code is not valid.")
    let begin = "-----BEGIN CERTIFICATE-----", end = "-----END CERTIFICATE-----"
    let pem = text.replacingOccurrences(of: "\r\n", with: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
    guard matches(pem, "^(?:\(begin)[A-Za-z0-9+/=\\s]+\(end)\\s*)+\\z") else { throw invalid }
    for block in pem.components(separatedBy: begin).dropFirst() {
      guard let der = Data(base64Encoded: compact(block.components(separatedBy: end)[0])), SecCertificateCreateWithData(nil, der as CFData) != nil else { throw invalid }
    }
    return pem + "\n"
  }
}
