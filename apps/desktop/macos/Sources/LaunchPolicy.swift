// What a click on AIIT.app does, and how the device agent is brought up first. Pure decisions with no AppKit, so
// tests/desktop-launch.test.ts compiles this file on its own and runs it.
import Foundation

enum LaunchPolicy {
  enum OpenAction: String { case startAgentAndOpen, startServerAndOpen, autoJoin, connect }
  enum AgentAction: String { case none, bootstrap, kickstart }

  /// A click on AIIT.app (first launch or reopen from the Dock, Applications, Finder or Spotlight).
  /// - An enrolled Mac: start its agent when needed, then open AIIT signed in and pinned to this Mac.
  /// - The AIIT project folder on this Mac (server or developer): bring the local stack and its agent up, then the same.
  /// - Otherwise connect this Mac: by itself with an installer's server defaults, or with a Setup Code.
  static func onOpen(enrolled: Bool, projectFolder: Bool, serverDefaults: Bool) -> OpenAction {
    if enrolled { return .startAgentAndOpen }
    if projectFolder { return .startServerAndOpen }
    return serverDefaults ? .autoJoin : .connect
  }

  /// The installed LaunchAgent, from `launchctl print gui/<uid>/<label>` (status 0 when loaded).
  /// New agent files or an unloaded agent: bootstrap it. Loaded but not running (it exited and launchd waits out its
  /// throttle before KeepAlive starts it again): kickstart it now. Running: nothing.
  static func agentAction(newerFiles: Bool, loaded: Bool, launchctlPrint: String) -> AgentAction {
    if newerFiles || !loaded { return .bootstrap }
    return launchctlPrint.range(of: #"(?m)^\s*state = running\s*$"#, options: .regularExpression) != nil ? .none : .kickstart
  }

  struct SavedServer: Equatable { let origin: String; let portal: String?; let caPem: String? }

  /// The server this Mac is enrolled with, from its saved credential. The portal address and certificate come from the
  /// installer's server defaults, and only when those are for the same server.
  static func savedServer(credential: Data?, defaults: Data?) -> SavedServer? {
    func object(_ data: Data?) -> [String: Any]? { data.flatMap { (try? JSONSerialization.jsonObject(with: $0)) as? [String: Any] } }
    guard let origin = originOf(object(credential)?["apiBaseUrl"] as? String) else { return nil }
    guard let built = object(defaults), originOf(built["apiUrl"] as? String) == origin else { return SavedServer(origin: origin, portal: nil, caPem: nil) }
    return SavedServer(origin: origin, portal: built["portalUrl"] as? String, caPem: built["caPem"] as? String)
  }

  private static func originOf(_ address: String?) -> String? {
    guard let address = address, let parts = URLComponents(string: address), let scheme = parts.scheme?.lowercased(), ["http", "https"].contains(scheme),
          let host = parts.host?.lowercased(), !host.isEmpty else { return nil }
    return "\(scheme)://\(host)" + (parts.port.map { ":\($0)" } ?? "")
  }
}
