// Server launcher mode ("Live Server" in the menu): starts, restarts and stops the local AIIT stack through scripts/ensure-aiit-live.sh.
import AppKit

enum ServerLauncher {
  static let rootKey = "AIITServerRoot"
  static let webPort = ProcessInfo.processInfo.environment["WEB_PORT"].flatMap { Int($0) } ?? 3000
  static let apiPort = ProcessInfo.processInfo.environment["API_PORT"].flatMap { Int($0) } ?? 4000
  static let portal = URL(string: "http://127.0.0.1:\(webPort)/app")!

  static func isProject(_ root: String) -> Bool {
    ["scripts/ensure-aiit-live.sh", "scripts/dev-live-server.ts", "apps/api/src/main.ts"].allSatisfy { FileManager.default.fileExists(atPath: root + "/" + $0) }
  }

  static func live() -> Bool {
    Companion.reachable(portal.absoluteString, timeout: 2) && Companion.reachable("http://127.0.0.1:\(apiPort)/api/health", timeout: 2)
  }

  /// Written by scripts/lan-https-proxy.ts.
  static func lanDetails() -> (url: String, caFile: String)? {
    let path = ClientInstall.home + "/Library/Application Support/AIIT Server/lan-tls/current.json"
    guard let data = FileManager.default.contents(atPath: path), let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let url = json["url"] as? String, let ca = json["caFile"] as? String else { return nil }
    return (url, ca)
  }
}

extension Companion {
  /// Runs scripts/ensure-aiit-live.sh with an argument array (never a shell string). Returns the exit status.
  func runEnsureScript(_ extra: [String] = [], lan: Bool = false) -> Int32 {
    guard let root = autostartRoot else { return -1 }
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/bin/bash")
    process.arguments = [root + "/scripts/ensure-aiit-live.sh"] + extra
    process.currentDirectoryURL = URL(fileURLWithPath: root)
    var env = ProcessInfo.processInfo.environment
    if let nodeBin = nodeBin { env["AIIT_NODE_BIN"] = nodeBin }
    env["AIIT_START_TIMEOUT"] = "90"
    env["AIIT_LAN_HTTPS"] = lan ? "1" : "0"
    process.environment = env
    process.standardInput = FileHandle.nullDevice
    process.standardOutput = FileHandle.nullDevice
    process.standardError = FileHandle.nullDevice
    do { try process.run() } catch { return -1 }
    process.waitUntilExit()
    return process.terminationStatus
  }

  /// Keeps the Start / Stop item right without blocking the menu.
  func checkServer() {
    guard autostartRoot != nil, busy == nil, !serverCheckRunning else { return }
    serverCheckRunning = true
    DispatchQueue.global(qos: .utility).async {
      let live = ServerLauncher.live()
      DispatchQueue.main.async { self.serverLive = live; self.serverCheckRunning = false }
    }
  }

  func chooseRoot() -> Bool {
    let panel = NSOpenPanel()
    panel.canChooseDirectories = true; panel.canChooseFiles = false; panel.prompt = "Use This Folder"
    panel.message = "Choose the AIIT project folder (the one that contains apps, packages and scripts)"
    NSApp.activate(ignoringOtherApps: true)
    guard panel.runModal() == .OK, let root = panel.url?.path else { return false }
    guard ServerLauncher.isProject(root) else {
      showAlert("That is not the AIIT project folder", "Choose the folder that contains apps, packages and scripts.", style: .warning)
      return chooseRoot()
    }
    UserDefaults.standard.set(root, forKey: ServerLauncher.rootKey)
    return true
  }

  @objc func changeRoot(_ sender: Any?) { if chooseRoot() { refresh() } }
  @objc func startServer(_ sender: Any?) { startServer(opening: ServerLauncher.portal) }

  /// `signedIn` opens the portal as this Mac's owner; "Start Live Server" itself opens the normal sign-in for IT.
  func startServer(opening url: URL, signedIn: Bool = false) {
    if busy != nil { return }
    if let root = autostartRoot, !ServerLauncher.isProject(root) {
      guard explicitRoot == nil else { showAlert("AIIT was not found", "There is no AIIT project in \(root).", style: .warning); return }
      UserDefaults.standard.removeObject(forKey: ServerLauncher.rootKey) // the folder was moved: ask again
    }
    guard autostartRoot != nil || chooseRoot() else { return }
    var status: Int32 = 0
    runBusy("Starting Live Server…") {
      // A click on AIIT also brings back a stopped local agent of a server that is already live (the script starts only
      // what is missing), so this Mac is online when AIIT opens. Quit stops the server only when this app started it.
      let live = ServerLauncher.live()
      if live && !signedIn { return }
      if !live { self.startedServer = true }
      status = self.runEnsureScript()
    } then: {
      self.serverLive = status == 0
      self.refresh()
      if status == 0 { if signedIn { self.openSignedIn(url) } else { NSWorkspace.shared.open(url) } } else {
        self.showAlert("The Live Server did not start", "See \(self.autostartRoot ?? "")/.data/logs/server.log. If this is a new copy of the project, its packages must be installed first (npm install).", style: .warning)
      }
    }
  }

  /// Puts code changes live. Also takes over a server that was started somewhere else.
  @objc func restartServer(_ sender: Any?) {
    if busy != nil { return }
    var status: Int32 = 0, live = false
    runBusy("Restarting Live Server…") {
      status = self.runEnsureScript(["--restart"], lan: self.lanOn)
      live = ServerLauncher.live()
    } then: {
      if status == 0 || status == 3 { self.startedServer = true }
      if status == 3 { self.lanOn = false }
      self.serverLive = live
      self.refresh()
      let root = self.autostartRoot ?? ""
      switch status {
      case 0: self.notifyText(id: "aiit-live-restarted-\(Date().timeIntervalSince1970)", title: "AIIT", body: "The Live Server restarted and is running.")
      case 3: self.showAlert("Network sharing stopped", "The Live Server restarted, but network sharing did not. See \(root)/.data/logs/lan.log.", style: .warning)
      case 4: self.showAlert("The Live Server was not restarted", "Another program uses port \(ServerLauncher.apiPort) or \(ServerLauncher.webPort). Quit that program and try again.", style: .warning)
      default: self.startedServer = true; self.showAlert("The Live Server did not restart", "See \(root)/.data/logs/server.log.", style: .warning)
      }
    }
  }

  @objc func stopServer(_ sender: Any?) {
    var stillLive = false
    runBusy("Stopping Live Server…") { _ = self.runEnsureScript(["--stop"]); stillLive = ServerLauncher.live() } then: {
      self.startedServer = false; self.lanOn = false; self.serverLive = stillLive
      self.refresh()
      if stillLive { self.showAlert("The Live Server is still running", "It was started somewhere else, such as a Terminal window. Stop it there, or choose Restart Live Server and then Stop Live Server.") }
    }
  }

  /// Off at every launch on purpose: the choice belongs to the network this Mac is on now.
  @objc func toggleLan(_ sender: Any?) {
    if lanOn {
      runBusy("Stopping network sharing…") { _ = self.runEnsureScript(["--stop-lan"]) } then: { self.lanOn = false; self.refresh() }
      return
    }
    guard showAlert("Share AIIT on the local network?", "Other computers on this network can then open AIIT over HTTPS.\n\nWhile AIIT uses its test sign-in, anyone on the network can sign in as any account, including the CTO, without a password. Do this only on a network you trust.",
                    buttons: ["Cancel", "Share"], style: .warning) == 1 else { return }
    var status: Int32 = 0
    runBusy("Starting network sharing…") {
      if !ServerLauncher.live() { self.startedServer = true }
      status = self.runEnsureScript(lan: true)
    } then: {
      self.lanOn = status == 0
      self.refresh()
      guard status == 0, let lan = ServerLauncher.lanDetails() else {
        self.showAlert("Network sharing did not start", "See \(self.autostartRoot ?? "")/.data/logs/lan.log.", style: .warning); return
      }
      if self.showAlert("AIIT is shared at \(lan.url)", "To connect a computer, open Terminal & Automation in AIIT, generate an enrollment token and send its Setup Code. It includes this address and the certificate.\n\nFor manual setup, employees enter this address and choose the CA certificate file ca.pem. Give them only ca.pem, never the key files next to it.",
                        buttons: ["OK", "Show ca.pem in Finder"]) == 1 {
        NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: lan.caFile)])
      }
    }
  }
}
