// AIIT menu-bar companion (macOS). Thin, read-only view of the local agent-status.json.
//
// - Never reads credentials, keys, tokens or cookies: it only parses agent-status.json (aggregate
//   posture, CPU/memory/disk %, alert summaries, portal URL).
// - Polls every 3 s; a missing, unreadable or > 60 s old file shows Grey / Offline.
// - Posts a native notification under the AIIT bundle when latestEvent.id changes (never for the
//   event already present at launch).
// - Touches "<status>.companion" each poll so the agent knows not to send its own fallback notification.
//
// - Local autostart (dev only): with --autostart <repoRoot> (or AIIT_AUTOSTART_ROOT) and a portal on 127.0.0.1 or
//   localhost, "Open Ask AIIT" / "View Device Health" first run <repoRoot>/scripts/ensure-aiit-live.sh when the
//   local stack is down. A remote corporate portal never triggers anything: the companion stays read-only.
//
// Arguments: --status <path> --portal <url>   (defaults: ~/Library/Application Support/AIIT/agent-status.json)
//            --autostart <repoRoot>            (optional; or AIIT_AUTOSTART_ROOT)
//            --node-bin <path>                 (optional; passed to the script as AIIT_NODE_BIN)
//            --render-icon <dir>               (build step: writes the app icon PNGs, then exits)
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
  let statusPath: String
  let defaultPortal: String
  let autostartRoot: String?
  let nodeBin: String?
  var startingServer = false
  var item: NSStatusItem!
  var timer: Timer?
  var lastEventId: String?
  var firstRead = true
  var current: AgentStatus?
  let iso = ISO8601DateFormatter()

  init(statusPath: String, portal: String, autostartRoot: String? = nil, nodeBin: String? = nil) {
    self.statusPath = statusPath; self.defaultPortal = portal
    self.autostartRoot = autostartRoot.flatMap { $0.isEmpty ? nil : $0 }; self.nodeBin = nodeBin.flatMap { $0.isEmpty ? nil : $0 }
    iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    item.button?.toolTip = "AIIT"
    let center = UNUserNotificationCenter.current()
    center.delegate = self
    center.requestAuthorization(options: [.alert, .sound]) { _, _ in }
    refresh()
    timer = Timer.scheduledTimer(withTimeInterval: 3, repeats: true) { [weak self] _ in self?.refresh() }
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
    let p = posture(current)
    let image = drawMark(size: 18, dot: startingServer ? NSColor.systemOrange : p.color, template: false)
    image.isTemplate = false
    item.button?.image = image
    item.button?.toolTip = startingServer ? "AIIT • Starting server…" : "AIIT • \(p.label)"
    item.menu = buildMenu(p)

    if let event = current?.latestEvent {
      if firstRead { lastEventId = event.id } // never replay an old event at launch
      else if event.id != lastEventId { lastEventId = event.id; notify(event) }
    }
    firstRead = false
  }

  func headline(_ p: Posture) -> String {
    if startingServer { return "AIIT • Starting server…" }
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
    let metrics = startingServer ? "Bringing the local AIIT server live…" : p == .offline ? "Waiting for the AIIT agent…" : "CPU \(fmt(m?.cpuPercent)) • Memory \(fmt(m?.memoryPercent)) • Disk \(fmt(m?.diskPercent))"
    menu.addItem(NSMenuItem(title: metrics, action: nil, keyEquivalent: ""))
    for alert in (current?.activeAlerts ?? []).prefix(3) where p != .offline {
      let row = NSMenuItem(title: "• \(alert.title)", action: nil, keyEquivalent: "")
      row.toolTip = alert.summary
      menu.addItem(row)
    }
    menu.addItem(.separator())
    let ask = NSMenuItem(title: "Open Ask AIIT", action: #selector(openPortal(_:)), keyEquivalent: "o"); ask.target = self; menu.addItem(ask)
    let health = NSMenuItem(title: "View Device Health", action: #selector(openHealth(_:)), keyEquivalent: "h"); health.target = self; menu.addItem(health)
    ask.isEnabled = !startingServer; health.isEnabled = !startingServer
    menu.addItem(.separator())
    if autostartRoot != nil {
      let stop = NSMenuItem(title: "Stop Local Server", action: #selector(stopLocalServer(_:)), keyEquivalent: "")
      stop.target = self; stop.isEnabled = !startingServer; menu.addItem(stop)
    }
    let quit = NSMenuItem(title: "Quit AIIT Companion", action: #selector(quit(_:)), keyEquivalent: "q"); quit.target = self; menu.addItem(quit)
    return menu
  }

  func portal() -> URL {
    let raw = current?.portalUrl ?? defaultPortal
    if let url = URL(string: raw), let scheme = url.scheme, ["http", "https"].contains(scheme) { return url }
    return URL(string: "http://127.0.0.1:3000/app")!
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

  /// Runs scripts/ensure-aiit-live.sh with an argument array (never a shell string). Returns the exit status.
  func runEnsureScript(_ extra: [String]) -> Int32 {
    guard let root = autostartRoot else { return -1 }
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/bin/bash")
    process.arguments = [root + "/scripts/ensure-aiit-live.sh"] + extra
    process.currentDirectoryURL = URL(fileURLWithPath: root)
    var env = ProcessInfo.processInfo.environment
    if let nodeBin = nodeBin { env["AIIT_NODE_BIN"] = nodeBin }
    process.environment = env
    process.standardInput = FileHandle.nullDevice
    process.standardOutput = FileHandle.nullDevice
    process.standardError = FileHandle.nullDevice
    do { try process.run() } catch { return -1 }
    process.waitUntilExit()
    return process.terminationStatus
  }

  func openWithAutostart(url: URL) {
    if startingServer { return }
    let autostart = autostartEnabled
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      guard let self = self else { return }
      let live = Companion.reachable("http://127.0.0.1:3000") && Companion.reachable("http://127.0.0.1:4000/api/health")
      if live || !autostart {
        DispatchQueue.main.async { NSWorkspace.shared.open(url) }
        return
      }
      DispatchQueue.main.async { self.startingServer = true; self.refresh() }
      let status = self.runEnsureScript([])
      DispatchQueue.main.async {
        self.startingServer = false
        self.refresh()
        if status == 0 { NSWorkspace.shared.open(url) }
        else { self.notifyText(id: "aiit-autostart-failed-\(Date().timeIntervalSince1970)", title: "AIIT", body: "AIIT server failed to start — check .data/logs/server.log") }
      }
    }
  }

  @objc func stopLocalServer(_ sender: Any?) {
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      _ = self?.runEnsureScript(["--stop"])
      DispatchQueue.main.async { self?.refresh() }
    }
  }
  @objc func quit(_ sender: Any?) {
    try? FileManager.default.removeItem(atPath: statusPath + ".companion")
    NSApp.terminate(nil)
  }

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
let home = FileManager.default.homeDirectoryForCurrentUser.path
let statusPath = argument("--status") ?? ProcessInfo.processInfo.environment["AIIT_AGENT_STATUS_FILE"] ?? home + "/Library/Application Support/AIIT/agent-status.json"
let portal = argument("--portal") ?? ProcessInfo.processInfo.environment["AIIT_PORTAL_URL"] ?? "http://127.0.0.1:3000/app"
if argument("--check") != nil || CommandLine.arguments.contains("--check") {
  // Build verification: parse the status file once and print the effective posture (no UI).
  let c = Companion(statusPath: statusPath, portal: portal)
  c.current = c.readStatus()
  print("AIIT companion check: posture=\(c.posture(c.current).rawValue) status=\(statusPath)")
  exit(0)
}
let autostartRoot = argument("--autostart") ?? ProcessInfo.processInfo.environment["AIIT_AUTOSTART_ROOT"]
let nodeBin = argument("--node-bin")
let app = NSApplication.shared
let delegate = Companion(statusPath: statusPath, portal: portal, autostartRoot: autostartRoot, nodeBin: nodeBin)
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
