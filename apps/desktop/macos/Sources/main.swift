// AIIT menu-bar app (macOS): a view of the local agent-status.json, plus two ways to set AIIT up.
//
// - Employee client: with no enrolled agent on this Mac, a dialog takes the Setup Code from the portal (or server URL,
//   one-time enrollment token and optional CA certificate), enrolls, and runs the device agent as a per-user LaunchAgent
//   (Enrollment.swift). The token is passed to the agent in its environment and is never saved or logged.
// - Server launcher: the "Live Server" menu section starts, restarts and stops the local stack with
//   scripts/ensure-aiit-live.sh in the AIIT project folder, chosen once and kept in UserDefaults (ServerLauncher.swift).
// - Wi-Fi names: with Location permission, scans nearby Wi-Fi once a minute and writes wifi-scan.json for the agent
//   (WifiScanner.swift). Read-only; it never changes the network.
// - Otherwise never reads credentials, keys, tokens or cookies: it only parses agent-status.json (aggregate
//   posture, CPU/memory/disk %, alert summaries, portal URL).
// - Polls every 3 s; a missing, unreadable or > 60 s old file shows Grey / Offline.
// - Posts a native notification under the AIIT bundle when latestEvent.id changes (never for the
//   event already present at launch).
// - Touches "<status>.companion" each poll so the agent knows not to send its own fallback notification.
//
// - Local autostart (dev only): with --autostart <repoRoot> (or AIIT_AUTOSTART_ROOT) and a portal on 127.0.0.1 or
//   localhost, "Open Ask AIIT" / "View Device Health" first run <repoRoot>/scripts/ensure-aiit-live.sh when the
//   local stack is down. A remote corporate portal never triggers anything.
//
// Arguments: --status <path> --portal <url>   (defaults: ~/Library/Application Support/AIIT/agent-status.json)
//            --autostart <repoRoot>            (optional; or AIIT_AUTOSTART_ROOT)
//            --node-bin <path>                 (optional; passed to the script as AIIT_NODE_BIN)
//            --background                      (no setup dialog and no browser at launch)
//            --connect <url>                   (enroll without the dialog, for IT scripts: token in AIIT_ENROLLMENT_TOKEN,
//                                               optional --hostname <name> and --ca <file>)
//            --render-icon <dir>               (build step: writes the app icon PNGs, then exits)
//            --launch-link                     (prints the address "Open Ask AIIT" would open, then exits)
//            --ensure-agent                    (for IT scripts: starts or repairs this Mac's background agent, then exits)
//            --check                           (build step: parse the status file once, print posture, exit)
import AppKit
import UserNotifications

struct Metrics: Decodable { let cpuPercent: Double?; let memoryPercent: Double?; let diskPercent: Double?; let topCpuProcess: String?; let topMemoryProcess: String? }
struct Alert: Decodable { let id: String; let severity: String; let title: String; let summary: String; let openedAt: String }
struct Event: Decodable { let id: String; let kind: String; let title: String; let body: String; let at: String }
struct AgentStatus: Decodable {
  let version: Int; let posture: String; let hostname: String; let platform: String; let updatedAt: String; let portalUrl: String
  let metrics: Metrics; let activeAlerts: [Alert]; let latestEvent: Event?
}

enum Posture: String { case healthy = "HEALTHY", watching = "WATCHING", attention = "NEEDS_ATTENTION", offline = "OFFLINE"
  var color: NSColor {
    switch self {
    case .healthy: return NSColor.systemGreen
    case .watching: return NSColor.systemOrange
    case .attention: return NSColor.systemRed
    case .offline: return NSColor.systemGray
    }
  }
  var label: String {
    switch self { case .healthy: return "Healthy"; case .watching: return "Watching"; case .attention: return "Needs attention"; case .offline: return "Offline" }
  }
}

func argument(_ name: String) -> String? {
  let args = CommandLine.arguments
  guard let i = args.firstIndex(of: name), i + 1 < args.count else { return nil }
  return args[i + 1]
}

/// Vector AIIT mark: a rounded shield with an "A", plus a live status dot.
func drawMark(size: CGFloat, dot: NSColor?, template: Bool) -> NSImage {
  let image = NSImage(size: NSSize(width: size, height: size), flipped: false) { rect in
    let inset = rect.insetBy(dx: size * 0.08, dy: size * 0.08)
    let shield = NSBezierPath(roundedRect: inset, xRadius: size * 0.24, yRadius: size * 0.24)
    (template ? NSColor.black : NSColor(calibratedRed: 0.16, green: 0.37, blue: 0.86, alpha: 1)).setFill()
    shield.fill()
    let a = NSBezierPath()
    a.lineWidth = size * 0.11
    a.lineCapStyle = .round
    a.lineJoinStyle = .round
    a.move(to: NSPoint(x: rect.midX - size * 0.2, y: rect.minY + size * 0.26))
    a.line(to: NSPoint(x: rect.midX, y: rect.maxY - size * 0.24))
    a.line(to: NSPoint(x: rect.midX + size * 0.2, y: rect.minY + size * 0.26))
    a.move(to: NSPoint(x: rect.midX - size * 0.11, y: rect.minY + size * 0.42))
    a.line(to: NSPoint(x: rect.midX + size * 0.11, y: rect.minY + size * 0.42))
    (template ? NSColor.clear : NSColor.white).setStroke()
    if template { NSGraphicsContext.current?.compositingOperation = .clear }
    a.stroke()
    NSGraphicsContext.current?.compositingOperation = .sourceOver
    if let dot = dot {
      let d = size * 0.42
      let circle = NSBezierPath(ovalIn: NSRect(x: rect.maxX - d, y: rect.minY, width: d, height: d))
      NSColor.windowBackgroundColor.setStroke(); circle.lineWidth = size * 0.08; circle.stroke()
      dot.setFill(); circle.fill()
    }
    return true
  }
  return image
}

func renderIcons(to dir: String) {
  let sizes: [(String, CGFloat)] = [("16x16", 16), ("16x16@2x", 32), ("32x32", 32), ("32x32@2x", 64), ("128x128", 128),
    ("128x128@2x", 256), ("256x256", 256), ("256x256@2x", 512), ("512x512", 512), ("512x512@2x", 1024)]
  try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
  for (name, px) in sizes {
    let image = drawMark(size: px, dot: nil, template: false)
    guard let tiff = image.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff), let png = rep.representation(using: .png, properties: [:]) else { continue }
    try? png.write(to: URL(fileURLWithPath: dir + "/icon_\(name).png"))
  }
}

final class Companion: NSObject, NSApplicationDelegate, UNUserNotificationCenterDelegate {
  let explicitStatusPath: String?
  let explicitPortal: String?
  let explicitRoot: String?
  let nodeBin: String?
  /// True for a plain double-click: the app may show setup and open the browser.
  let interactive: Bool
  /// Shown in the menu while something is being set up or started; nil when idle.
  var busy: String?
  var serverLive = false
  var serverCheckRunning = false
  /// Set when this app started the local stack, so Quit stops it again.
  var startedServer = false
  var lanOn = false
  /// The agent of an installed client reads the first file; the local server's agent may read the second.
  lazy var wifi = WifiScanner(files: { [weak self] in
    var files = [ClientInstall.support + "/wifi-scan.json"]
    if let root = self?.autostartRoot, ServerLauncher.isProject(root) { files.append(root + "/.data/wifi-scan.json") }
    return files
  })
  var item: NSStatusItem!
  var timer: Timer?
  var lastEventId: String?
  var firstRead = true
  var current: AgentStatus?
  let iso = ISO8601DateFormatter()

  init(statusPath: String?, portal: String?, autostartRoot: String? = nil, nodeBin: String? = nil, interactive: Bool = false) {
    explicitStatusPath = statusPath; explicitPortal = portal
    explicitRoot = autostartRoot.flatMap { $0.isEmpty ? nil : $0 }; self.nodeBin = nodeBin.flatMap { $0.isEmpty ? nil : $0 }
    self.interactive = interactive
    iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
  }

  /// The AIIT project folder: --autostart, or the folder chosen for the Live Server.
  var autostartRoot: String? { explicitRoot ?? UserDefaults.standard.string(forKey: ServerLauncher.rootKey) }

  var statusPath: String {
    if let path = explicitStatusPath { return path }
    if !ClientInstall.enrolled, let root = autostartRoot { return root + "/.data/agent-status.json" }
    return ClientInstall.statusPath
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    item.button?.toolTip = "AIIT"
    let center = UNUserNotificationCenter.current()
    center.delegate = self
    center.requestAuthorization(options: [.alert, .sound]) { _, _ in }
    refresh()
    timer = Timer.scheduledTimer(withTimeInterval: 3, repeats: true) { [weak self] _ in self?.refresh() }
    NSApp.mainMenu = editMenu()
    wifi.start()
    if interactive { DispatchQueue.main.async { self.openedByUser() } }
  }

  /// A click on AIIT.app (Dock, Applications, Finder, Spotlight), at launch or while it is already running: the device agent
  /// of this Mac is started when it is not running, then AIIT opens signed in and pinned to this Mac (LaunchPolicy.swift).
  func openedByUser() {
    if busy != nil { return }
    switch LaunchPolicy.onOpen(enrolled: ClientInstall.enrolled, projectFolder: autostartRoot != nil, serverDefaults: ClientInstall.hasServerDefaults) {
    case .startAgentAndOpen: openPortal(nil)
    case .startServerAndOpen: startServer(opening: ServerLauncher.portal, signedIn: true)
    case .autoJoin: autoJoin()
    case .connect: connectDevice(nil)
    }
  }

  /// Plug-and-play first launch: no form and no sign-in. Falls back to the Setup Code window when the server says no.
  func autoJoin() {
    var link: URL?, failure: Error?
    runBusy("Connecting this Mac to AIIT…") { do { link = try ClientInstall.autoJoin(nodeBin: self.nodeBin) } catch { failure = error } } then: {
      if let link = link {
        NSWorkspace.shared.open(link)
        self.notifyText(id: "aiit-connected", title: "AIIT", body: "This Mac is connected. Ask AIIT and help requests work now; your IT team assigns your role.")
      } else if ClientInstall.enrolled {
        self.showAlert("AIIT is connected, but did not start", failure?.localizedDescription ?? "", style: .warning)
      } else {
        self.showAlert("AIIT could not connect this Mac by itself", (failure?.localizedDescription ?? "") + "\n\nYou can connect it with a Setup Code from IT instead.", style: .warning)
        self.connectDevice(nil)
      }
    }
  }

  /// AIIT.app clicked again while it runs, also when it was started in the background at login: same as a first click.
  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
    if NSApp.modalWindow != nil { return true }
    openedByUser()
    return false
  }

  func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
    guard startedServer || lanOn else { return .terminateNow }
    let arguments = startedServer ? ["--stop"] : ["--stop-lan"]
    DispatchQueue.global(qos: .userInitiated).async {
      _ = self.runEnsureScript(arguments)
      DispatchQueue.main.async { NSApp.reply(toApplicationShouldTerminate: true) }
    }
    return .terminateLater
  }

  func applicationWillTerminate(_ notification: Notification) {
    try? FileManager.default.removeItem(atPath: statusPath + ".companion")
  }

  /// Runs work off the main thread while the menu shows what is happening.
  func runBusy(_ text: String, _ work: @escaping () -> Void, then: @escaping () -> Void) {
    busy = text; refresh()
    DispatchQueue.global(qos: .userInitiated).async {
      work()
      DispatchQueue.main.async { self.busy = nil; self.refresh(); then() }
    }
  }

  func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                              withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
    completionHandler([.banner, .sound])
  }

  func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
    openPortal(nil); completionHandler()
  }

  func readStatus() -> AgentStatus? {
    guard let data = FileManager.default.contents(atPath: statusPath), data.count < 64_000 else { return nil }
    guard let status = try? JSONDecoder().decode(AgentStatus.self, from: data), status.version == 1 else { return nil }
    return status
  }

  func posture(_ status: AgentStatus?) -> Posture {
    guard let status = status, let updated = iso.date(from: status.updatedAt) ?? ISO8601DateFormatter().date(from: status.updatedAt),
          Date().timeIntervalSince(updated) <= 60 else { return .offline }
    return Posture(rawValue: status.posture) ?? .offline
  }

  func refresh() {
    // Heartbeat for the agent: "a companion is showing notifications".
    let marker = statusPath + ".companion"
    if !FileManager.default.fileExists(atPath: marker) {
      FileManager.default.createFile(atPath: marker, contents: Data(), attributes: [.posixPermissions: 0o600])
    } else { try? FileManager.default.setAttributes([.modificationDate: Date()], ofItemAtPath: marker) }

    current = readStatus()
    checkServer()
    let p = posture(current)
    let image = drawMark(size: 18, dot: busy != nil ? NSColor.systemOrange : p.color, template: false)
    image.isTemplate = false
    item.button?.image = image
    item.button?.toolTip = busy.map { "AIIT • \($0)" } ?? "AIIT • \(p.label)"
    item.menu = buildMenu(p)

    if let event = current?.latestEvent {
      if firstRead { lastEventId = event.id } // never replay an old event at launch
      else if event.id != lastEventId { lastEventId = event.id; notify(event) }
    }
    firstRead = false
  }

  func headline(_ p: Posture) -> String {
    if let busy = busy { return "AIIT • \(busy)" }
    guard p != .offline, let s = current else { return "AIIT • Offline" }
    if let alert = s.activeAlerts.first {
      var text = "AIIT • \(alert.title)"
      if alert.title.lowercased().contains("cpu"), let cpu = s.metrics.cpuPercent { text += " (\(Int(cpu))%)" }
      if alert.title.lowercased().contains("memory"), let mem = s.metrics.memoryPercent { text += " (\(Int(mem))%)" }
      if alert.title.lowercased().contains("cpu"), let proc = s.metrics.topCpuProcess { text += " — \(proc)" }
      else if alert.title.lowercased().contains("memory"), let proc = s.metrics.topMemoryProcess { text += " — \(proc)" }
      return text
    }
    return "AIIT • \(p.label)"
  }

  func buildMenu(_ p: Posture) -> NSMenu {
    let menu = NSMenu()
    menu.autoenablesItems = false
    let head = NSMenuItem(title: headline(p), action: nil, keyEquivalent: "")
    head.attributedTitle = NSAttributedString(string: headline(p), attributes: [.font: NSFont.boldSystemFont(ofSize: 13)])
    menu.addItem(head)
    let fmt: (Double?) -> String = { $0.map { "\(Int($0.rounded()))%" } ?? "—" }
    let m = current?.metrics
    let metrics = busy != nil ? "This can take a minute." : p == .offline ? "Waiting for the AIIT agent…" : "CPU \(fmt(m?.cpuPercent)) • Memory \(fmt(m?.memoryPercent)) • Disk \(fmt(m?.diskPercent))"
    menu.addItem(NSMenuItem(title: metrics, action: nil, keyEquivalent: ""))
    for alert in (current?.activeAlerts ?? []).prefix(3) where p != .offline {
      let row = NSMenuItem(title: "• \(alert.title)", action: nil, keyEquivalent: "")
      row.toolTip = alert.summary
      menu.addItem(row)
    }
    menu.addItem(.separator())
    let ask = NSMenuItem(title: "Open Ask AIIT", action: #selector(openPortal(_:)), keyEquivalent: "o"); ask.target = self; menu.addItem(ask)
    let health = NSMenuItem(title: "View Device Health", action: #selector(openHealth(_:)), keyEquivalent: "h"); health.target = self; menu.addItem(health)
    menu.addItem(.separator())
    func add(_ title: String, _ action: Selector) -> NSMenuItem {
      let entry = NSMenuItem(title: title, action: action, keyEquivalent: ""); entry.target = self; menu.addItem(entry); return entry
    }
    if ClientInstall.enrolled {
      _ = add("Change Server Address…", #selector(changeServerAddress(_:)))
      _ = add("Restart AIIT Agent", #selector(restartAgent(_:)))
    }
    _ = ClientInstall.enrolled ? add("Disconnect This Mac…", #selector(disconnectDevice(_:))) : add("Connect This Mac to AIIT…", #selector(connectDevice(_:)))
    if !wifi.authorized { _ = add("Enable Wi-Fi Names (Location)…", #selector(enableWifiNames(_:))) }
    menu.addItem(.separator())
    let live = NSMenuItem(title: serverLive ? "Live Server: Running" : "Live Server: Stopped", action: nil, keyEquivalent: "")
    live.isEnabled = false; menu.addItem(live)
    if serverLive {
      _ = add("Restart Live Server", #selector(restartServer(_:)))
      _ = add("Stop Live Server", #selector(stopServer(_:)))
    } else { _ = add("Start Live Server", #selector(startServer(_:))) }
    if autostartRoot != nil {
      add("Share on Local Network (HTTPS)", #selector(toggleLan(_:))).state = lanOn ? .on : .off
      if explicitRoot == nil { _ = add("Choose AIIT Project Folder…", #selector(changeRoot(_:))) }
    }
    if busy != nil { for entry in menu.items { entry.isEnabled = false } }
    menu.addItem(.separator())
    let quit = NSMenuItem(title: "Quit AIIT", action: #selector(quit(_:)), keyEquivalent: "q"); quit.target = self; menu.addItem(quit)
    return menu
  }

  func portal() -> URL {
    let raw = current?.portalUrl ?? explicitPortal ?? (ClientInstall.enrolled ? UserDefaults.standard.string(forKey: ClientInstall.portalKey) ?? ClientInstall.savedPortal?.absoluteString : nil) ?? ""
    if let url = URL(string: raw), let scheme = url.scheme, ["http", "https"].contains(scheme) { return url }
    return ServerLauncher.portal
  }

  @objc func openPortal(_ sender: Any?) { openWithAutostart(url: portal()) }
  @objc func openHealth(_ sender: Any?) {
    var c = URLComponents(url: portal(), resolvingAgainstBaseURL: false)
    c?.fragment = "dashboard"
    openWithAutostart(url: c?.url ?? portal())
  }

  /// Autostart only for a local portal and only when a repo root was given; a remote portal is never touched.
  var autostartEnabled: Bool {
    guard autostartRoot != nil, let host = portal().host?.lowercased() else { return false }
    return host == "127.0.0.1" || host == "localhost"
  }

  /// One GET with a short timeout; true on HTTP 200 (redirects followed).
  static func reachable(_ raw: String, timeout: TimeInterval = 0.5) -> Bool {
    guard let url = URL(string: raw) else { return false }
    var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
    request.httpMethod = "GET"
    let done = DispatchSemaphore(value: 0)
    var ok = false
    let task = URLSession.shared.dataTask(with: request) { _, response, _ in
      ok = (response as? HTTPURLResponse)?.statusCode == 200; done.signal()
    }
    task.resume()
    if done.wait(timeout: .now() + timeout + 0.2) == .timedOut { task.cancel(); return false }
    return ok
  }

  func openWithAutostart(url: URL) {
    if busy != nil { return }
    guard autostartEnabled else { openSignedIn(url); return }
    startServer(opening: url, signedIn: true)
  }

  /// Opens the portal signed in as this computer's owner and pinned to this Mac, or the plain address when no link can be made
  /// (sign-in page). The installed agent is started first when it is not running, so this Mac is online when the page asks.
  func openSignedIn(_ url: URL) {
    if busy != nil { return }
    let localRoot = explicitRoot != nil || !ClientInstall.enrolled ? autostartRoot : nil
    var target = url
    runBusy("Opening AIIT…") {
      if localRoot == nil && ClientInstall.enrolled { ClientInstall.ensureAgentRunning(nodeBin: self.nodeBin) }
      target = ClientInstall.launchLink(portal: url, localRoot: localRoot, nodeBin: self.nodeBin) ?? url
    } then: {
      NSWorkspace.shared.open(target)
    }
  }

  @objc func enableWifiNames(_ sender: Any?) { wifi.enable() }
  @objc func quit(_ sender: Any?) { NSApp.terminate(nil) }

  func notifyText(id: String, title: String, body: String) {
    let content = UNMutableNotificationContent()
    content.title = title; content.body = body; content.sound = .default
    UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: id, content: content, trigger: nil)) { _ in }
  }

  func notify(_ event: Event) {
    let content = UNMutableNotificationContent()
    content.title = String(event.title.prefix(120))
    content.body = String(event.body.prefix(240))
    content.sound = event.kind == "opened" ? .default : nil
    let request = UNNotificationRequest(identifier: event.id, content: content, trigger: nil)
    UNUserNotificationCenter.current().add(request) { _ in }
  }
}

if let dir = argument("--render-icon") { renderIcons(to: dir); exit(0) }
let environment = ProcessInfo.processInfo.environment
let statusArgument = argument("--status") ?? environment["AIIT_AGENT_STATUS_FILE"]
let portal = argument("--portal") ?? environment["AIIT_PORTAL_URL"]
if CommandLine.arguments.contains("--check") {
  // Build verification: parse the status file once and print the effective posture (no UI).
  let c = Companion(statusPath: statusArgument, portal: portal)
  c.current = c.readStatus()
  print("AIIT companion check: posture=\(c.posture(c.current).rawValue) status=\(c.statusPath)")
  exit(0)
}
let nodeBin = argument("--node-bin")
if CommandLine.arguments.contains("--launch-link") {
  let c = Companion(statusPath: statusArgument, portal: portal)
  c.current = c.readStatus()
  let root = argument("--autostart") ?? environment["AIIT_AUTOSTART_ROOT"]
  print((ClientInstall.launchLink(portal: c.portal(), localRoot: root, nodeBin: nodeBin) ?? c.portal()).absoluteString)
  exit(0)
}
if CommandLine.arguments.contains("--ensure-agent") {
  guard ClientInstall.enrolled else { FileHandle.standardError.write(Data("AIIT: this Mac is not connected yet.\n".utf8)); exit(1) }
  ClientInstall.ensureAgentRunning(nodeBin: nodeBin)
  exit(0)
}
if let server = argument("--connect") {
  do {
    let request = try EnrollmentRequest(server: server, token: environment["AIIT_ENROLLMENT_TOKEN"] ?? "",
                                        hostname: argument("--hostname") ?? ClientInstall.defaultHostname, caPath: argument("--ca") ?? "")
    try ClientInstall.connect(request, nodeBin: nodeBin)
    print("AIIT connected: \(request.address.portal.absoluteString)"); exit(0)
  } catch { FileHandle.standardError.write(Data("AIIT connect failed: \(error.localizedDescription)\n".utf8)); exit(1) }
}
let autostartRoot = argument("--autostart") ?? environment["AIIT_AUTOSTART_ROOT"]
let app = NSApplication.shared
let delegate = Companion(statusPath: statusArgument, portal: portal, autostartRoot: autostartRoot, nodeBin: nodeBin,
                         interactive: statusArgument == nil && autostartRoot == nil && !CommandLine.arguments.contains("--background"))
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
