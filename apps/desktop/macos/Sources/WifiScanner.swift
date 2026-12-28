// Nearby Wi-Fi names and signal for the device agent. macOS shows network names only to an app with Location permission,
// which the background agent cannot have, so this app scans with CoreWLAN and leaves the result in wifi-scan.json.
// Read-only: it never joins, leaves or changes a network, never reads the Mac's position, and never reads a BSSID.
import AppKit
import CoreLocation
import CoreWLAN

struct WifiNetwork: Encodable {
  let ssid: String; let signalDbm: Int; let signalPercent: Int; let band: String; let channel: Int?
  let security: String; let secured: Bool; var connected: Bool

  enum CodingKeys: String, CodingKey { case ssid, signalDbm, signalPercent, band, channel, security, secured, connected }
  func encode(to encoder: Encoder) throws {
    var c = encoder.container(keyedBy: CodingKeys.self)
    try c.encode(ssid, forKey: .ssid); try c.encode(signalDbm, forKey: .signalDbm); try c.encode(signalPercent, forKey: .signalPercent)
    try c.encode(band, forKey: .band); try c.encode(channel, forKey: .channel) // null, not a missing key
    try c.encode(security, forKey: .security); try c.encode(secured, forKey: .secured); try c.encode(connected, forKey: .connected)
  }
}

struct WifiScanFile: Encodable { let version = 1; let updatedAt: String; let locationAuthorized: Bool; let networks: [WifiNetwork] }

final class WifiScanner: NSObject, CLLocationManagerDelegate {
  static let interval: TimeInterval = 60
  static let maxNetworks = 10
  private let manager = CLLocationManager()
  private let queue = DispatchQueue(label: "com.upstra.aiit.wifi-scan", qos: .utility)
  private let files: () -> [String]
  private var timer: Timer?
  private var scanning = false
  private var scanAgain = false

  /// `files` is asked on the main thread before each scan, because the server folder can change while the app runs.
  init(files: @escaping () -> [String]) { self.files = files; super.init() }

  var status: CLAuthorizationStatus { manager.authorizationStatus }
  /// Covers "always" and "while using the app".
  var authorized: Bool { status.rawValue >= CLAuthorizationStatus.authorizedAlways.rawValue }

  func start() {
    manager.delegate = self // also reports the current permission right away
    if status == .notDetermined { manager.requestWhenInUseAuthorization() }
    let timer = Timer(timeInterval: Self.interval, repeats: true) { [weak self] _ in self?.scan() }
    timer.tolerance = 5
    RunLoop.main.add(timer, forMode: .common)
    self.timer = timer
    scan()
  }

  /// The menu item. macOS asks only once, so after a "no" the only way back is System Settings.
  func enable() {
    NSApp.activate(ignoringOtherApps: true)
    if status == .notDetermined { manager.requestWhenInUseAuthorization() }
    else if !authorized, let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_LocationServices") { NSWorkspace.shared.open(url) }
    scan()
  }

  func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) { scan() }

  /// Main thread only. A request during a scan runs once more afterwards, so a new permission is never missed.
  func scan() {
    if scanning { scanAgain = true; return }
    scanning = true
    let allowed = authorized, targets = files()
    queue.async {
      // Without permission every name is missing: an empty list makes the agent use its own macOS report instead.
      // A failed scan leaves the last file alone; the agent ignores it once it is 3 minutes old.
      if let networks = allowed ? Self.scanNetworks() : [] {
        let file = WifiScanFile(updatedAt: ISO8601DateFormatter().string(from: Date()), locationAuthorized: allowed, networks: networks)
        if let data = try? JSONEncoder().encode(file) { for target in targets { Self.write(data, to: target) } }
      }
      DispatchQueue.main.async {
        self.scanning = false
        if self.scanAgain { self.scanAgain = false; self.scan() }
      }
    }
  }

  static func scanNetworks() -> [WifiNetwork]? {
    guard let interface = CWWiFiClient.shared().interface(), let found = try? interface.scanForNetworks(withName: nil) else { return nil }
    let current = interface.ssid()
    return rank(found.compactMap { network in
      guard let ssid = network.ssid, !ssid.isEmpty else { return nil } // hidden network
      return describe(ssid: ssid, dbm: network.rssiValue, channel: network.wlanChannel, security: securityName(network.supportsSecurity), connected: ssid == current)
    })
  }

  static func describe(ssid: String, dbm: Int, channel: CWChannel?, security: String, connected: Bool) -> WifiNetwork? {
    guard dbm < 0, dbm >= -120 else { return nil } // 0 means "no reading"
    let band: String
    switch channel?.channelBand {
    case .band2GHz: band = "2.4 GHz"
    case .band5GHz: band = "5 GHz"
    case .band6GHz: band = "6 GHz"
    default: band = "unknown"
    }
    return WifiNetwork(ssid: ssid, signalDbm: dbm, signalPercent: max(0, min(100, 2 * (dbm + 100))), band: band,
                       channel: channel?.channelNumber, security: security, secured: security.hasPrefix("WPA"), connected: connected)
  }

  /// "WPA2/WPA3 Personal", built from the single modes: CoreWLAN also says yes to the mixed ones for a plain WPA2 network.
  static func securityName(_ supports: (CWSecurity) -> Bool) -> String {
    let families: [(String, [(CWSecurity, String)])] = [
      ("Personal", [(.wpaPersonal, "WPA"), (.wpa2Personal, "WPA2"), (.wpa3Personal, "WPA3")]),
      ("Enterprise", [(.wpaEnterprise, "WPA"), (.wpa2Enterprise, "WPA2"), (.wpa3Enterprise, "WPA3")]),
    ]
    for (family, modes) in families {
      let names = modes.filter { supports($0.0) }.map { $0.1 }
      if !names.isEmpty { return names.joined(separator: "/") + " " + family }
    }
    if supports(.WEP) || supports(.dynamicWEP) { return "WEP" }
    return supports(.none) ? "Open" : "Unknown"
  }

  /// One entry per name with its strongest signal, strongest first, at most 10, always including the connected network.
  static func rank(_ found: [WifiNetwork]) -> [WifiNetwork] {
    var best: [String: WifiNetwork] = [:]
    for network in found {
      guard let known = best[network.ssid] else { best[network.ssid] = network; continue }
      var strongest = network.signalDbm > known.signalDbm ? network : known
      strongest.connected = network.connected || known.connected
      best[network.ssid] = strongest
    }
    let sorted = best.values.sorted { ($0.signalDbm, $1.ssid) > ($1.signalDbm, $0.ssid) }
    var top = Array(sorted.prefix(maxNetworks))
    if let current = sorted.first(where: { $0.connected }), !top.contains(where: { $0.connected }) { top[top.count - 1] = current }
    return top
  }

  /// Readable only by this user from the first byte, then moved into place in one step.
  static func write(_ data: Data, to path: String) {
    let fm = FileManager.default
    try? fm.createDirectory(atPath: (path as NSString).deletingLastPathComponent, withIntermediateDirectories: true)
    let temporary = path + ".\(getpid()).tmp"
    guard fm.createFile(atPath: temporary, contents: data, attributes: [.posixPermissions: 0o600]) else { return }
    if rename(temporary, path) != 0 { unlink(temporary) }
  }
}
