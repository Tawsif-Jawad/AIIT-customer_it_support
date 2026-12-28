// Employee client mode: one-time enrollment, then the device agent as a per-user LaunchAgent (no admin rights).
import AppKit
import Security

/// A checked server address.
struct ServerAddress {
  let origin: String
  let loopback: Bool

  init(_ text: String) throws {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let parts = URLComponents(string: trimmed), let scheme = parts.scheme?.lowercased(), ["http", "https"].contains(scheme),
          let host = parts.host?.lowercased(), !host.isEmpty, parts.user == nil, parts.password == nil, parts.query == nil, parts.fragment == nil,
          ["", "/", "/app"].contains(parts.path) else { throw SetupError("Enter the server address like https://aiit.company.com or https://192.168.1.20:8443.") }
    loopback = ["127.0.0.1", "localhost", "::1", "[::1]"].contains(host)
    guard scheme == "https" || loopback else { throw SetupError("The server address must start with https://. AIIT only uses http on this computer itself.") }
    let bracketed = host.contains(":") && !host.hasPrefix("[") ? "[\(host)]" : host
    origin = "\(scheme)://\(bracketed)" + (parts.port.map { ":\($0)" } ?? "")
  }

  /// The portal and the API share one address, except on the server itself, where the web app has its own port.
  var portal: URL {
    if loopback, origin.hasSuffix(":\(ServerLauncher.apiPort)") { return ServerLauncher.portal }
    return URL(string: origin + "/app")!
  }
}

/// Checked input of the setup dialog.
struct EnrollmentRequest {
  let address: ServerAddress
  let token: String
  let hostname: String
  let caPath: String
  /// A certificate that came with a Setup Code, instead of a file.
  let caPem: String?

  init(server: String, token: String, hostname: String, caPath: String, caPem: String? = nil) throws {
    address = try ServerAddress(server)
    self.caPem = caPem
    self.token = token.trimmingCharacters(in: .whitespacesAndNewlines)
    guard self.token.range(of: "^enr_[a-f0-9]{32,128}$", options: .regularExpression) != nil else {
      throw SetupError("The enrollment token starts with enr_. Copy it again from AIIT, or ask IT for a new one.")
    }
    self.hostname = hostname.trimmingCharacters(in: .whitespacesAndNewlines)
    guard self.hostname.range(of: "^[a-zA-Z0-9._-]{1,128}$", options: .regularExpression) != nil else {
      throw SetupError("The device name can contain only letters, digits, dots, hyphens and underscores.")
    }
    self.caPath = (caPath.trimmingCharacters(in: .whitespacesAndNewlines) as NSString).expandingTildeInPath
  }
}

enum ClientInstall {
  static let portalKey = "AIITPortalURL"
  // The overrides exist for testing next to a real installation.
  static let overridden = ProcessInfo.processInfo.environment["AIIT_SUPPORT_DIR"]
  static let launchctl = ProcessInfo.processInfo.environment["AIIT_LAUNCHCTL"] ?? "/bin/launchctl"
  static let label = ProcessInfo.processInfo.environment["AIIT_AGENT_LABEL"] ?? "com.upstra.aiit.agent"
  static let home = FileManager.default.homeDirectoryForCurrentUser.path
  static let support = overridden ?? home + "/Library/Application Support/AIIT"
  static let statusPath = support + "/agent-status.json"
  static let statePath = support + "/local-device-agent.json"
  static let caPath = support + "/server-ca.pem"
  static let agentDir = support + "/agent"
  static let nodeDir = support + "/node"
  static let logPath = overridden.map { $0 + "/agent.log" } ?? home + "/Library/Logs/AIIT/agent.log"
  static let plistPath = overridden.map { $0 + "/agent.plist" } ?? home + "/Library/LaunchAgents/\(label).plist"
  static var enrolled: Bool { FileManager.default.fileExists(atPath: statePath) }
  static var defaultHostname: String {
    // The same name Node reports, which is what IT sees in the enrollment command.
    var buffer = [CChar](repeating: 0, count: 256)
    return gethostname(&buffer, buffer.count - 1) == 0 ? String(cString: buffer) : "mac"
  }

  @discardableResult
  static func run(_ tool: String, _ arguments: [String]) -> (status: Int32, output: String) {
    let process = Process(), pipe = Pipe()
    process.executableURL = URL(fileURLWithPath: tool); process.arguments = arguments
    process.standardInput = FileHandle.nullDevice; process.standardOutput = pipe; process.standardError = FileHandle.nullDevice
    do { try process.run() } catch { return (-1, "") }
    let data = pipe.fileHandleForReading.readDataToEndOfFile()
    process.waitUntilExit()
    return (process.terminationStatus, String(decoding: data, as: UTF8.self))
  }

  /// Node runs the agent's TypeScript directly, so it must be the version AIIT is built for.
  static func supportedNode(_ path: String) -> Bool {
    guard FileManager.default.isExecutableFile(atPath: path) else { return false }
    let version = run(path, ["--version"]).output.trimmingCharacters(in: .whitespacesAndNewlines).dropFirst().split(separator: ".").compactMap { Int($0) }
    return version.count == 3 && version[0] == 26 && (version[1], version[2]) >= (8, 1)
  }

  static var architecture: String {
    #if arch(arm64)
    return "arm64"
    #else
    return "x64"
    #endif
  }

  static func replace(_ source: String, at target: String) throws {
    let fm = FileManager.default, staged = target + ".new"
    try? fm.removeItem(atPath: staged)
    try fm.copyItem(atPath: source, toPath: staged)
    if fm.fileExists(atPath: target) { try fm.removeItem(atPath: target) }
    try fm.moveItem(atPath: staged, toPath: target)
  }

  /// Copies the agent out of the app, so it keeps working after the disk image is ejected or the app is moved.
  static func installFiles(nodeBin: String?) throws -> String {
    let fm = FileManager.default
    guard let resources = Bundle.main.resourcePath, fm.fileExists(atPath: resources + "/agent/apps/worker/src/agent-cli.ts") else {
      throw SetupError("This copy of AIIT does not contain the device agent. Ask IT for the installer (AIIT.dmg).")
    }
    try fm.createDirectory(atPath: support, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    try replace(resources + "/agent", at: agentDir)
    let bundled = resources + "/node/\(architecture)"
    if fm.fileExists(atPath: bundled + "/node") {
      try replace(bundled, at: nodeDir)
      if supportedNode(nodeDir + "/node") { return nodeDir + "/node" }
    }
    if let found = findNode(nodeBin) { return found }
    throw SetupError("This copy of AIIT was built without Node.js, and Node.js 26.8.1 was not found on this Mac. Ask IT for the full installer.")
  }

  static func findNode(_ nodeBin: String?) -> String? {
    let nvm = ((try? FileManager.default.contentsOfDirectory(atPath: home + "/.nvm/versions/node")) ?? []).map { home + "/.nvm/versions/node/\($0)/bin/node" }
    return ([nodeBin, "/opt/homebrew/bin/node", "/usr/local/bin/node"].compactMap { $0 } + nvm).first(where: supportedNode)
  }

  /// Saves a PEM copy of the certificate: Node reads PEM only, while .crt files are often DER.
  static func installCa(_ source: String) throws {
    guard let data = FileManager.default.contents(atPath: source), data.count < 1_000_000 else { throw SetupError("The CA certificate file could not be read.") }
    var pem = data
    if !String(decoding: data, as: UTF8.self).contains("-----BEGIN CERTIFICATE-----") {
      guard SecCertificateCreateWithData(nil, data as CFData) != nil else { throw SetupError("The CA certificate file is not a certificate (.pem, .crt or .cer).") }
      pem = Data("-----BEGIN CERTIFICATE-----\n\(data.base64EncodedString(options: [.lineLength64Characters, .endLineWithLineFeed]))\n-----END CERTIFICATE-----\n".utf8)
    }
    guard !String(decoding: pem, as: UTF8.self).contains("PRIVATE KEY") else { throw SetupError("That file contains a private key. Choose the CA certificate only.") }
    try pem.write(to: URL(fileURLWithPath: caPath), options: .atomic)
  }

  static func agentEnvironment(origin: String, loopback: Bool, ca: Bool) -> [String: String] {
    var env = ["AIIT_API_URL": origin, "AIIT_AGENT_STATE": statePath, "AIIT_AGENT_STATUS_FILE": statusPath, "PATH": "/usr/bin:/bin:/usr/sbin:/sbin"]
    if !loopback { env["AIIT_ALLOW_NON_LOOPBACK_AGENT"] = "true" }
    if ca { env["AIIT_AGENT_CA_FILE"] = caPath }
    return env
  }

  static func connect(_ request: EnrollmentRequest, nodeBin: String?) throws {
    guard !enrolled else { throw SetupError("This Mac is already connected. Use Disconnect This Mac first.") }
    let node = try installFiles(nodeBin: nodeBin)
    if let pem = request.caPem { try Data(pem.utf8).write(to: URL(fileURLWithPath: caPath), options: .atomic) }
    else if !request.caPath.isEmpty { try installCa(request.caPath) }
    let portal = request.address.portal.absoluteString
    let env = agentEnvironment(origin: request.address.origin, loopback: request.address.loopback, ca: request.caPem != nil || !request.caPath.isEmpty)
    try enroll(node: node, env: env.merging(["AIIT_ENROLLMENT_TOKEN": request.token, "AIIT_AGENT_HOSTNAME": request.hostname,
                                           "HOME": home, "TMPDIR": NSTemporaryDirectory()]) { $1 })
    UserDefaults.standard.set(portal, forKey: portalKey)
    try writeLaunchAgent(node: node, env: env.merging(["AIIT_PORTAL_URL": portal]) { $1 })
    try startAgent()
  }

  /// The AIIT server built into this app (server-defaults.json next to the agent), which lets the Mac join with no Setup Code.
  static var hasServerDefaults: Bool {
    Bundle.main.resourcePath.map { FileManager.default.fileExists(atPath: $0 + "/agent/server-defaults.json") } ?? false
  }

  /// Plug-and-play: the agent joins this Mac with the built-in server defaults, waiting for the CTO to assign its role, and
  /// launchd keeps it running. Returns the one-time link that opens AIIT signed in on this Mac.
  static func autoJoin(nodeBin: String?) throws -> URL {
    guard !enrolled else { throw SetupError("This Mac is already connected. Use Disconnect This Mac first.") }
    let node = try installFiles(nodeBin: nodeBin)
    let process = Process(), output = Pipe(), errors = Pipe(), done = DispatchSemaphore(value: 0)
    process.executableURL = URL(fileURLWithPath: node)
    process.arguments = [agentDir + "/apps/worker/src/agent-cli.ts", "--auto-enroll"]
    process.currentDirectoryURL = URL(fileURLWithPath: agentDir)
    process.environment = ["AIIT_AGENT_STATE": statePath, "HOME": home, "TMPDIR": NSTemporaryDirectory(), "PATH": "/usr/bin:/bin:/usr/sbin:/sbin"]
    process.standardInput = FileHandle.nullDevice; process.standardOutput = output; process.standardError = errors
    process.terminationHandler = { _ in done.signal() }
    do { try process.run() } catch { throw SetupError("The device agent could not be started.") }
    if done.wait(timeout: .now() + 45) == .timedOut {
      process.terminate(); process.waitUntilExit()
      // The answer can have been saved in the last moment: then this Mac is connected and only its agent has to start.
      guard enrolled, let portal = savedPortal else { throw SetupError("The AIIT server did not answer in time.") }
      try restoreLaunchAgent(nodeBin: nodeBin)
      try startAgent()
      return portal
    }
    let printed = output.fileHandleForReading.readDataToEndOfFile(), failure = String(decoding: errors.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
    guard process.terminationStatus == 0, let joined = try? JSONSerialization.jsonObject(with: printed) as? [String: Any],
          let api = joined["apiUrl"] as? String, let portal = joined["portalUrl"] as? String,
          let link = (joined["launchUrl"] as? String).flatMap(URL.init(string:)), ["http", "https"].contains(link.scheme ?? "") else {
      throw SetupError(explainJoin(failure))
    }
    let address = try ServerAddress(api)
    // The running agent reads the server's CA from a file; the join itself used the copy in the defaults.
    let defaults = (FileManager.default.contents(atPath: agentDir + "/server-defaults.json")).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
    let caPem = defaults?["caPem"] as? String
    if let pem = caPem { try Data(pem.utf8).write(to: URL(fileURLWithPath: caPath), options: .atomic) }
    UserDefaults.standard.set(portal, forKey: portalKey)
    try writeLaunchAgent(node: node, env: agentEnvironment(origin: address.origin, loopback: address.loopback, ca: caPem != nil)
      .merging(["AIIT_PORTAL_URL": portal]) { $1 })
    try startAgent()
    return link
  }

  static func explainJoin(_ output: String) -> String {
    guard let line = output.split(separator: "\n").last(where: { $0.contains("DEVICE_AUTO_ENROLL_FAILED") }),
          let event = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any] else { return explain(output) }
    switch event["code"] as? String ?? "" {
    case "AUTO_JOIN_DISABLED": return "Your AIIT server does not let computers join by themselves. Ask IT for a Setup Code."
    case "AUTO_JOIN_DENIED": return "Your AIIT server only lets computers on the office network join by themselves. Connect to the office network or VPN, or ask IT for a Setup Code."
    case "AUTO_JOIN_CONFLICT": return "A computer with this Mac's name is already connected to AIIT. Ask IT to remove the old one, or use a Setup Code."
    case "AUTO_JOIN_RATE_LIMITED", "AUTO_JOIN_PENDING_LIMIT": return "Too many computers are waiting to join AIIT right now. Try again later, or ask IT for a Setup Code."
    default: return explain(String(line))
    }
  }

  /// Runs the agent once with the token until it reports that its credentials are saved; launchd then runs it without the token.
  private static func enroll(node: String, env: [String: String]) throws {
    let process = Process(), pipe = Pipe(), done = DispatchSemaphore(value: 0), lock = NSLock()
    var output = ""
    process.executableURL = URL(fileURLWithPath: node)
    process.arguments = [agentDir + "/apps/worker/src/agent-cli.ts"]
    process.currentDirectoryURL = URL(fileURLWithPath: agentDir)
    process.environment = env
    process.standardInput = FileHandle.nullDevice; process.standardOutput = pipe; process.standardError = pipe
    pipe.fileHandleForReading.readabilityHandler = { handle in
      let data = handle.availableData
      lock.lock()
      output += String(decoding: data, as: UTF8.self)
      let finished = data.isEmpty || output.contains("\"DEVICE_AGENT_RUNNING\"")
      lock.unlock()
      if finished { handle.readabilityHandler = nil; done.signal() }
    }
    do { try process.run() } catch { throw SetupError("The device agent could not be started.") }
    _ = done.wait(timeout: .now() + 45)
    pipe.fileHandleForReading.readabilityHandler = nil
    if process.isRunning { process.terminate() }
    process.waitUntilExit()
    if enrolled { return }
    lock.lock(); let text = output; lock.unlock()
    throw SetupError(explain(text))
  }

  static func explain(_ output: String) -> String {
    for line in output.split(separator: "\n") {
      guard let event = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any], let error = event["error"] as? String else { continue }
      let lower = error.lowercased()
      if lower.contains("certificate") || lower.contains("altnames") {
        return "The server's certificate could not be verified. Ask IT for AIIT's CA certificate file, choose it under CA certificate, and check the server address.\n\n(\(error))"
      }
      if ["econnrefused", "enotfound", "ehostunreach", "etimedout", "timed out"].contains(where: { lower.contains($0) }) {
        return "The AIIT server did not answer. Check the server address and that this Mac is on the office network or VPN.\n\n(\(error))"
      }
      if error.contains("AGENT_ENROLLMENT_FAILED") {
        return "The server refused the enrollment. The token may be used or expired, or the device name may differ from the one IT entered.\n\n(\(error))"
      }
      return error
    }
    return "The AIIT server did not answer in time."
  }

  private static func writeLaunchAgent(node: String, env: [String: String]) throws {
    let fm = FileManager.default
    for path in [plistPath, logPath] { try fm.createDirectory(atPath: (path as NSString).deletingLastPathComponent, withIntermediateDirectories: true) }
    let plist: [String: Any] = ["Label": label, "ProgramArguments": [node, agentDir + "/apps/worker/src/agent-cli.ts"], "WorkingDirectory": agentDir,
      "EnvironmentVariables": env, "RunAtLoad": true, "KeepAlive": true, "ThrottleInterval": 30, "StandardErrorPath": logPath]
    try PropertyListSerialization.data(fromPropertyList: plist, format: .xml, options: 0).write(to: URL(fileURLWithPath: plistPath), options: .atomic)
  }

  /// Returns when the agent has really ended (launchd kills it after 20 s): a running agent saves its credential again, which
  /// would bring a disconnected Mac back.
  static func stopAgent() {
    run(launchctl, ["bootout", "gui/\(getuid())/\(label)"])
    let deadline = Date().addingTimeInterval(22)
    while run(launchctl, ["print", "gui/\(getuid())/\(label)"]).status == 0, Date() < deadline { Thread.sleep(forTimeInterval: 0.2) }
  }

  static func startAgent() throws {
    stopAgent()
    for _ in 0..<20 { // bootout finishes in the background, and bootstrap fails until it has
      if run(launchctl, ["bootstrap", "gui/\(getuid())", plistPath]).status == 0 { return }
      Thread.sleep(forTimeInterval: 0.5)
    }
    throw SetupError("This Mac is enrolled, but the background agent could not be started. Open AIIT again to retry.")
  }

  private static var savedServer: LaunchPolicy.SavedServer? {
    let fm = FileManager.default
    return LaunchPolicy.savedServer(credential: fm.contents(atPath: statePath), defaults: Bundle.main.resourcePath.flatMap { fm.contents(atPath: $0 + "/agent/server-defaults.json") })
  }

  /// The portal of the server this Mac is enrolled with, for a setup that ended before the address was saved.
  static var savedPortal: URL? {
    guard let server = savedServer else { return nil }
    return server.portal.flatMap(URL.init(string:)) ?? (try? ServerAddress(server.origin))?.portal
  }

  /// A setup that was interrupted after the credential was saved (AIIT or the Mac was shut down) left no background agent, and
  /// the one-time Setup Code is already used. Everything needed is in the saved credential.
  static func restoreLaunchAgent(nodeBin: String?) throws {
    let fm = FileManager.default
    guard enrolled, !fm.fileExists(atPath: plistPath), let server = savedServer, let portal = savedPortal else { return }
    let address = try ServerAddress(server.origin), node = try installFiles(nodeBin: nodeBin)
    if !fm.fileExists(atPath: caPath), let pem = server.caPem { try Data(pem.utf8).write(to: URL(fileURLWithPath: caPath), options: .atomic) }
    try writeLaunchAgent(node: node, env: agentEnvironment(origin: address.origin, loopback: address.loopback, ca: fm.fileExists(atPath: caPath))
      .merging(["AIIT_PORTAL_URL": portal.absoluteString]) { $1 })
  }

  /// At each click on AIIT: installs the agent files of a newer app version, starts the agent if it is not loaded, and wakes
  /// it at once when it is loaded but not running (crashed and waiting out launchd's throttle), so this Mac comes online now.
  /// Also replaces a Node.js that was removed or updated since. When the files cannot be replaced, the installed agent runs on.
  static func ensureAgentRunning(nodeBin: String?) {
    let fm = FileManager.default
    try? restoreLaunchAgent(nodeBin: nodeBin)
    guard var plist = try? savedLaunchAgent() else { return }
    let shipped = Bundle.main.resourcePath.flatMap { fm.contents(atPath: $0 + "/agent/build-id") }
    let newer = shipped != nil && shipped != fm.contents(atPath: agentDir + "/build-id")
    let service = run(launchctl, ["print", "gui/\(getuid())/\(label)"])
    var updated = false
    if newer || !supportedNode((plist["ProgramArguments"] as? [String])?.first ?? ""), let node = try? installFiles(nodeBin: nodeBin) {
      plist["ProgramArguments"] = [node, agentDir + "/apps/worker/src/agent-cli.ts"]
      updated = (try? PropertyListSerialization.data(fromPropertyList: plist, format: .xml, options: 0).write(to: URL(fileURLWithPath: plistPath), options: .atomic)) != nil
    }
    switch LaunchPolicy.agentAction(newerFiles: updated, loaded: service.status == 0, launchctlPrint: service.output) {
    case .bootstrap: try? startAgent()
    case .kickstart: run(launchctl, ["kickstart", "gui/\(getuid())/\(label)"])
    case .none: break
    }
  }

  private static func savedLaunchAgent() throws -> [String: Any] {
    guard let data = FileManager.default.contents(atPath: plistPath),
          let plist = (try? PropertyListSerialization.propertyList(from: data, format: nil)) as? [String: Any] else {
      throw SetupError("The background agent is not set up on this Mac. Use Disconnect This Mac, then connect again with a new Setup Code.")
    }
    return plist
  }

  static var serverAddress: String? { ((try? savedLaunchAgent())?["EnvironmentVariables"] as? [String: String])?["AIIT_API_URL"] }

  /// The same AIIT server at a new address: the saved enrollment and certificate stay as they are.
  static func changeServer(_ address: ServerAddress, nodeBin: String?) throws {
    try restoreLaunchAgent(nodeBin: nodeBin)
    var plist = try savedLaunchAgent()
    var env = plist["EnvironmentVariables"] as? [String: String] ?? [:]
    env["AIIT_API_URL"] = address.origin
    env["AIIT_PORTAL_URL"] = address.portal.absoluteString
    env["AIIT_ALLOW_NON_LOOPBACK_AGENT"] = address.loopback ? nil : "true"
    plist["EnvironmentVariables"] = env
    try PropertyListSerialization.data(fromPropertyList: plist, format: .xml, options: 0).write(to: URL(fileURLWithPath: plistPath), options: .atomic)
    UserDefaults.standard.set(address.portal.absoluteString, forKey: portalKey)
    try startAgent()
  }

  /// A one-time link that opens the portal signed in as this Mac's owner, made by the device agent with its saved credential.
  /// `localRoot` is the AIIT project folder when its own development agent is the one to use. Nil when there is no link.
  static func launchLink(portal: URL, localRoot: String?, nodeBin: String?) -> URL? {
    let fm = FileManager.default
    var env: [String: String], node: String?, folder: String
    if let root = localRoot {
      folder = root; node = findNode(nodeBin)
      env = ["AIIT_API_URL": "http://127.0.0.1:\(ServerLauncher.apiPort)", "AIIT_AGENT_STATE": root + "/.data/local-device-agent.json"]
    } else {
      guard let plist = try? savedLaunchAgent() else { return nil }
      folder = agentDir; node = (plist["ProgramArguments"] as? [String])?.first
      env = plist["EnvironmentVariables"] as? [String: String] ?? [:]
    }
    // An older agent without this command would start a second agent instead.
    guard let tool = node, let state = env["AIIT_AGENT_STATE"], fm.fileExists(atPath: state),
          fm.fileExists(atPath: folder + "/apps/worker/src/device-launch.ts") else { return nil }
    env["AIIT_PORTAL_URL"] = portal.absoluteString
    let process = Process(), pipe = Pipe(), done = DispatchSemaphore(value: 0)
    process.executableURL = URL(fileURLWithPath: tool)
    process.arguments = [folder + "/apps/worker/src/agent-cli.ts", "--launch-url"] + (portal.fragment.map { ["--hash", $0] } ?? [])
    process.currentDirectoryURL = URL(fileURLWithPath: folder)
    process.environment = env
    process.standardInput = FileHandle.nullDevice; process.standardOutput = pipe; process.standardError = FileHandle.nullDevice
    process.terminationHandler = { _ in done.signal() }
    do { try process.run() } catch { return nil }
    if done.wait(timeout: .now() + 8) == .timedOut { process.terminate(); return nil }
    let text = String(decoding: pipe.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
    guard let link = URL(string: text), ["http", "https"].contains(link.scheme ?? "") else { return nil }
    return link
  }

  static func restartAgent(nodeBin: String?) throws {
    try restoreLaunchAgent(nodeBin: nodeBin)
    _ = try savedLaunchAgent()
    try startAgent()
  }

  static func disconnect() {
    stopAgent()
    for path in [plistPath, statePath, statePath + ".telemetry-buffer.json", statePath + ".lock", statusPath, caPath] { try? FileManager.default.removeItem(atPath: path) }
    UserDefaults.standard.removeObject(forKey: portalKey)
  }
}

/// The setup dialog: a Setup Code on top, and below it the same details as separate fields for manual setup.
final class SetupForm: NSObject {
  static let caFromCode = "From the Setup Code"
  let code = NSTextField(), hint = NSTextField(labelWithString: " ")
  let pasteboard: NSPasteboard
  private var usedCode: String?
  private var codeCa: String?
  let server = NSTextField(), token = NSTextField(), hostname = NSTextField(), ca = NSTextField()
  let view: NSView

  init(pasteboard: NSPasteboard = .general) {
    self.pasteboard = pasteboard
    code.placeholderString = SetupCode.prefix + "…"
    server.placeholderString = "https://aiit.company.com"; token.placeholderString = "enr_…"; ca.placeholderString = "Only if IT gave you a file"
    hostname.stringValue = ClientInstall.defaultHostname
    let browse = NSButton(title: "Browse…", target: nil, action: nil)
    let caRow = NSStackView(views: [ca, browse])
    let paste = NSButton(title: "Paste & Connect", target: nil, action: nil)
    let codeRow = NSStackView(views: [code, paste])
    hint.textColor = .secondaryLabelColor; hint.font = .systemFont(ofSize: NSFont.smallSystemFontSize)
    let manual = NSTextField(labelWithString: "Or enter the details yourself:")
    let rows: [(String, NSView)] = [("Setup Code (recommended)", codeRow), ("", hint), ("", manual), ("Server URL", server), ("Enrollment token", token), ("Device name", hostname), ("CA certificate (optional)", caRow)]
    let grid = NSGridView(views: rows.map { [NSTextField(labelWithString: $0.0), $0.1] })
    grid.column(at: 0).xPlacement = .trailing
    grid.rowAlignment = .firstBaseline
    grid.rowSpacing = 8
    for field in [code, server, token, hostname, ca] { field.usesSingleLineMode = true; field.cell?.isScrollable = true }
    for field in [codeRow, hint, server, token, hostname, caRow] as [NSView] { field.widthAnchor.constraint(equalToConstant: 300).isActive = true }
    grid.frame = NSRect(origin: .zero, size: grid.fittingSize)
    view = grid
    super.init()
    code.nextKeyView = server; server.nextKeyView = token; token.nextKeyView = hostname; hostname.nextKeyView = ca
    browse.target = self; browse.action = #selector(chooseCa(_:))
    paste.target = self; paste.action = #selector(pasteAndConnect(_:))
    if let found = codeOnPasteboard() {
      code.stringValue = found
      hint.stringValue = "Found on the clipboard. Click Connect."
    }
  }

  private func codeOnPasteboard() -> String? {
    guard let text = pasteboard.string(forType: .string).map(SetupCode.compact), text.hasPrefix(SetupCode.prefix) else { return nil }
    return text
  }

  /// Same as Connect, with the code from the clipboard.
  @objc func pasteAndConnect(_ sender: Any?) {
    if let found = codeOnPasteboard() { code.stringValue = found }
    guard !code.stringValue.isEmpty else { hint.stringValue = "Copy the Setup Code in AIIT first, then click again."; return }
    NSApp.stopModal(withCode: .alertFirstButtonReturn)
  }

  /// Moves a Setup Code into the separate fields, so they can be corrected if the connection fails.
  func request() throws -> EnrollmentRequest {
    if !code.stringValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      let setup = try SetupCode(code.stringValue)
      server.stringValue = setup.server; token.stringValue = setup.token; hostname.stringValue = setup.hostname
      codeCa = setup.caPem; ca.stringValue = setup.caPem == nil ? "" : SetupForm.caFromCode
      usedCode = SetupCode.compact(code.stringValue); code.stringValue = ""; hint.stringValue = " "
    }
    let fromCode = codeCa != nil && ca.stringValue == SetupForm.caFromCode
    return try EnrollmentRequest(server: server.stringValue, token: token.stringValue, hostname: hostname.stringValue,
                                 caPath: fromCode ? "" : ca.stringValue, caPem: fromCode ? codeCa : nil)
  }

  /// After connecting, the used code has no reason to stay on the clipboard.
  func clearUsedCode() {
    if let used = usedCode, codeOnPasteboard() == used { pasteboard.clearContents() }
    usedCode = nil
  }

  @objc func chooseCa(_ sender: Any?) {
    let panel = NSOpenPanel()
    panel.message = "Choose the CA certificate from IT (.pem, .crt or .cer)"
    if panel.runModal() == .OK, let url = panel.url { ca.stringValue = url.path }
  }
}

extension Companion {
  /// A menu-bar app has no menus of its own, and without an Edit menu Cmd+V does nothing in the setup dialog.
  func editMenu() -> NSMenu {
    let main = NSMenu(), entry = NSMenuItem(), edit = NSMenu(title: "Edit")
    edit.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
    edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
    edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
    edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
    entry.submenu = edit; main.addItem(NSMenuItem()); main.addItem(entry)
    return main
  }

  /// Returns the index of the button that was pressed.
  @discardableResult
  func showAlert(_ title: String, _ text: String, buttons: [String] = ["OK"], accessory: NSView? = nil, style: NSAlert.Style = .informational) -> Int {
    let alert = NSAlert()
    alert.messageText = title; alert.informativeText = text; alert.alertStyle = style; alert.accessoryView = accessory
    for button in buttons { alert.addButton(withTitle: button) }
    NSApp.activate(ignoringOtherApps: true)
    return alert.runModal().rawValue - NSApplication.ModalResponse.alertFirstButtonReturn.rawValue
  }

  @objc func connectDevice(_ sender: Any?) { promptForConnection(SetupForm()) }

  func promptForConnection(_ form: SetupForm) {
    let choice = showAlert("Connect this Mac to AIIT", "Paste the Setup Code from your IT team. Everything else is filled in for you.",
                           buttons: ["Connect", "Not Now", "Run the Server on This Mac…"], accessory: form.view)
    if choice == 2 { startServer(nil); return }
    guard choice == 0 else { return }
    do {
      let request = try form.request()
      var failure: Error?
      runBusy("Connecting…") { do { try ClientInstall.connect(request, nodeBin: self.nodeBin) } catch { failure = error } } then: {
        if let failure = failure {
          self.showAlert("AIIT could not connect", failure.localizedDescription, style: .warning)
          if !ClientInstall.enrolled { self.promptForConnection(form) }
        } else {
          form.clearUsedCode()
          self.openSignedIn(request.address.portal)
          self.notifyText(id: "aiit-connected", title: "AIIT", body: "This Mac is connected. AIIT stays in the menu bar.")
        }
      }
    } catch {
      showAlert("Check the details", error.localizedDescription, style: .warning)
      promptForConnection(form)
    }
  }

  @objc func changeServerAddress(_ sender: Any?) { promptForAddress(ClientInstall.serverAddress ?? "https://") }

  func promptForAddress(_ text: String) {
    let field = NSTextField(string: text)
    field.frame = NSRect(x: 0, y: 0, width: 320, height: 24); field.placeholderString = "https://aiit.company.com"
    guard showAlert("Change Server Address", "Use this when your AIIT server has moved to a new address. This Mac stays connected as the same device. For a different AIIT server, disconnect this Mac and use a new Setup Code.",
                    buttons: ["Change", "Cancel"], accessory: field) == 0 else { return }
    do {
      let address = try ServerAddress(field.stringValue)
      runAgentChange("Changing the server address…", done: "AIIT now connects to \(address.origin).") { try ClientInstall.changeServer(address, nodeBin: self.nodeBin) }
    } catch {
      showAlert("Check the address", error.localizedDescription, style: .warning)
      promptForAddress(field.stringValue)
    }
  }

  @objc func restartAgent(_ sender: Any?) { runAgentChange("Restarting the AIIT agent…", done: "The AIIT agent restarted.") { try ClientInstall.restartAgent(nodeBin: self.nodeBin) } }

  private func runAgentChange(_ text: String, done: String, _ work: @escaping () throws -> Void) {
    var failure: Error?
    runBusy(text) { do { try work() } catch { failure = error } } then: {
      if let failure = failure { self.showAlert("The AIIT agent was not restarted", failure.localizedDescription, style: .warning) }
      else { self.notifyText(id: "aiit-agent-changed", title: "AIIT", body: done) }
    }
  }

  @objc func disconnectDevice(_ sender: Any?) {
    guard showAlert("Disconnect this Mac from AIIT?", "The device agent stops and its saved credential is deleted. To connect again you need a new Setup Code from IT.",
                    buttons: ["Cancel", "Disconnect"], style: .warning) == 1 else { return }
    runBusy("Disconnecting…") { ClientInstall.disconnect() } then: {}
  }
}
