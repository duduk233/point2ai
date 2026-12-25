import AppKit
import Carbon
import Foundation

/// Same order as the CLI: POINT2AI_LANG first, then the language macOS shows its own menus in.
private let usesChinese = (ProcessInfo.processInfo.environment["POINT2AI_LANG"]
  ?? Locale.preferredLanguages.first ?? "").lowercased().hasPrefix("zh")

private func tr(_ zh: String, _ en: String) -> String { usesChinese ? zh : en }

struct HotkeySpec {
  let raw: String
  let normalized: String
  let symbol: String
  let modifiers: UInt32
  let keyCode: UInt32
}

struct LaunchConfig {
  var hotkey: String = ProcessInfo.processInfo.environment["POINT2AI_HOTKEY"] ?? "option+shift+a"
  var nodePath: String = "/opt/homebrew/bin/node"
  var cliPath: String = ""
  var port: Int = Int(ProcessInfo.processInfo.environment["POINT2AI_PORT"] ?? "4242") ?? 4242
  var pidFile: String = ""
  var noMenubar: Bool = false
  var checkHotkey: Bool = false
}

private let keyCodeTable: [String: (code: Int, label: String)] = [
  "a": (kVK_ANSI_A, "A"),
  "b": (kVK_ANSI_B, "B"),
  "c": (kVK_ANSI_C, "C"),
  "d": (kVK_ANSI_D, "D"),
  "e": (kVK_ANSI_E, "E"),
  "f": (kVK_ANSI_F, "F"),
  "g": (kVK_ANSI_G, "G"),
  "h": (kVK_ANSI_H, "H"),
  "i": (kVK_ANSI_I, "I"),
  "j": (kVK_ANSI_J, "J"),
  "k": (kVK_ANSI_K, "K"),
  "l": (kVK_ANSI_L, "L"),
  "m": (kVK_ANSI_M, "M"),
  "n": (kVK_ANSI_N, "N"),
  "o": (kVK_ANSI_O, "O"),
  "p": (kVK_ANSI_P, "P"),
  "q": (kVK_ANSI_Q, "Q"),
  "r": (kVK_ANSI_R, "R"),
  "s": (kVK_ANSI_S, "S"),
  "t": (kVK_ANSI_T, "T"),
  "u": (kVK_ANSI_U, "U"),
  "v": (kVK_ANSI_V, "V"),
  "w": (kVK_ANSI_W, "W"),
  "x": (kVK_ANSI_X, "X"),
  "y": (kVK_ANSI_Y, "Y"),
  "z": (kVK_ANSI_Z, "Z"),
  "0": (kVK_ANSI_0, "0"),
  "1": (kVK_ANSI_1, "1"),
  "2": (kVK_ANSI_2, "2"),
  "3": (kVK_ANSI_3, "3"),
  "4": (kVK_ANSI_4, "4"),
  "5": (kVK_ANSI_5, "5"),
  "6": (kVK_ANSI_6, "6"),
  "7": (kVK_ANSI_7, "7"),
  "8": (kVK_ANSI_8, "8"),
  "9": (kVK_ANSI_9, "9"),
  "f1": (kVK_F1, "F1"),
  "f2": (kVK_F2, "F2"),
  "f3": (kVK_F3, "F3"),
  "f4": (kVK_F4, "F4"),
  "f5": (kVK_F5, "F5"),
  "f6": (kVK_F6, "F6"),
  "f7": (kVK_F7, "F7"),
  "f8": (kVK_F8, "F8"),
  "f9": (kVK_F9, "F9"),
  "f10": (kVK_F10, "F10"),
  "f11": (kVK_F11, "F11"),
  "f12": (kVK_F12, "F12"),
  "space": (kVK_Space, "Space"),
]

func parseHotkey(_ raw: String) -> HotkeySpec? {
  let tokens = raw
    .split(separator: "+")
    .map { $0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
    .filter { !$0.isEmpty }
  guard tokens.count >= 2 else { return nil }

  var mods: UInt32 = 0
  var hasCmd = false
  var hasCtrl = false
  var hasOpt = false
  var hasShift = false
  var keyEntry: (code: Int, label: String)? = nil

  for token in tokens {
    switch token {
    case "cmd", "command", "meta", "super":
      mods |= UInt32(cmdKey)
      hasCmd = true
    case "option", "opt", "alt":
      mods |= UInt32(optionKey)
      hasOpt = true
    case "shift":
      mods |= UInt32(shiftKey)
      hasShift = true
    case "ctrl", "control":
      mods |= UInt32(controlKey)
      hasCtrl = true
    default:
      if keyEntry != nil { return nil }
      guard let found = keyCodeTable[token] else { return nil }
      keyEntry = found
    }
  }

  guard mods != 0, let key = keyEntry else { return nil }

  var normParts: [String] = []
  var sym = ""
  if hasCtrl { normParts.append("Ctrl"); sym += "⌃" }
  if hasOpt { normParts.append("Option"); sym += "⌥" }
  if hasShift { normParts.append("Shift"); sym += "⇧" }
  if hasCmd { normParts.append("Cmd"); sym += "⌘" }
  normParts.append(key.label)
  sym += key.label

  return HotkeySpec(
    raw: raw,
    normalized: normParts.joined(separator: "+"),
    symbol: sym,
    modifiers: mods,
    keyCode: UInt32(key.code)
  )
}

func parseArgs() -> LaunchConfig {
  var cfg = LaunchConfig()
  let args = CommandLine.arguments
  var i = 1
  while i < args.count {
    let arg = args[i]
    switch arg {
    case "--hotkey":
      if i + 1 < args.count { cfg.hotkey = args[i + 1]; i += 1 }
    case "--node":
      if i + 1 < args.count { cfg.nodePath = args[i + 1]; i += 1 }
    case "--cli":
      if i + 1 < args.count { cfg.cliPath = args[i + 1]; i += 1 }
    case "--port":
      if i + 1 < args.count, let p = Int(args[i + 1]), p > 0, p <= 65535 {
        cfg.port = p
        i += 1
      }
    case "--pid-file":
      if i + 1 < args.count { cfg.pidFile = args[i + 1]; i += 1 }
    case "--no-menubar":
      cfg.noMenubar = true
    case "--check-hotkey":
      cfg.checkHotkey = true
    default:
      break
    }
    i += 1
  }

  if cfg.pidFile.isEmpty {
    let home = ProcessInfo.processInfo.environment["POINT2AI_HOME"]
      ?? (FileManager.default.homeDirectoryForCurrentUser.path + "/.point2ai")
    cfg.pidFile = home + "/hotkey.pid"
  }
  return cfg
}

@MainActor
final class HotkeyApp: NSObject, NSApplicationDelegate {
  private let config: LaunchConfig
  private let hotkeySpec: HotkeySpec
  private var statusItem: NSStatusItem?
  private var hotKeyRef: EventHotKeyRef?
  private var eventHandlerRef: EventHandlerRef?
  private var isCapturing = false
  private var sigTermSource: DispatchSourceSignal?
  private var sigIntSource: DispatchSourceSignal?

  init(config: LaunchConfig, hotkeySpec: HotkeySpec) {
    self.config = config
    self.hotkeySpec = hotkeySpec
    super.init()
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    writePidFile()
    setupSignalHandlers()
    if !config.noMenubar {
      setupStatusBar()
    }
    registerGlobalHotkey()
  }

  func applicationWillTerminate(_ notification: Notification) {
    cleanup()
  }

  private func setupSignalHandlers() {
    signal(SIGTERM, SIG_IGN)
    signal(SIGINT, SIG_IGN)

    let term = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
    term.setEventHandler {
      NSApp.terminate(nil)
    }
    term.resume()
    sigTermSource = term

    let int = DispatchSource.makeSignalSource(signal: SIGINT, queue: .main)
    int.setEventHandler {
      NSApp.terminate(nil)
    }
    int.resume()
    sigIntSource = int
  }

  private func setupStatusBar() {
    let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    if let button = item.button {
      if let img = NSImage(systemSymbolName: "viewfinder", accessibilityDescription: "point2ai") {
        img.isTemplate = true
        button.image = img
      } else {
        button.title = "P2A"
      }
      button.toolTip = tr("point2ai · 全局截屏批注 (\(hotkeySpec.symbol))", "point2ai · Capture and annotate (\(hotkeySpec.symbol))")
    }

    let menu = NSMenu()
    let captureItem = NSMenuItem(
      title: tr("截屏并批注 (\(hotkeySpec.symbol))", "Capture and annotate (\(hotkeySpec.symbol))"),
      action: #selector(handleMenuCapture),
      keyEquivalent: ""
    )
    captureItem.target = self
    menu.addItem(captureItem)

    let workbenchItem = NSMenuItem(
      title: tr("打开工作台", "Open workbench"),
      action: #selector(handleOpenWorkbench),
      keyEquivalent: ""
    )
    workbenchItem.target = self
    menu.addItem(workbenchItem)

    let canvasItem = NSMenuItem(
      title: tr("打开图像画布", "Open image canvas"),
      action: #selector(handleOpenCanvas),
      keyEquivalent: ""
    )
    canvasItem.target = self
    menu.addItem(canvasItem)

    menu.addItem(NSMenuItem.separator())

    let hintItem = NSMenuItem(
      title: tr("全局热键：\(hotkeySpec.normalized) (\(hotkeySpec.symbol))", "Hotkey: \(hotkeySpec.normalized) (\(hotkeySpec.symbol))"),
      action: nil,
      keyEquivalent: ""
    )
    hintItem.isEnabled = false
    menu.addItem(hintItem)

    let quitItem = NSMenuItem(
      title: tr("退出 point2ai 热键", "Quit point2ai hotkey"),
      action: #selector(handleQuit),
      keyEquivalent: "q"
    )
    quitItem.target = self
    menu.addItem(quitItem)

    item.menu = menu
    statusItem = item
  }

  private func registerGlobalHotkey() {
    var eventType = EventTypeSpec(
      eventClass: OSType(kEventClassKeyboard),
      eventKind: UInt32(kEventHotKeyPressed)
    )
    let userData = Unmanaged.passUnretained(self).toOpaque()
    let callback: EventHandlerUPP = { _, eventRef, userData in
      guard let userData, let eventRef else { return OSStatus(eventNotHandledErr) }
      var hotKeyID = EventHotKeyID()
      let status = GetEventParameter(
        eventRef,
        EventParamName(kEventParamDirectObject),
        EventParamType(typeEventHotKeyID),
        nil,
        MemoryLayout<EventHotKeyID>.size,
        nil,
        &hotKeyID
      )
      if status == noErr && hotKeyID.id == 1 {
        let app = Unmanaged<HotkeyApp>.fromOpaque(userData).takeUnretainedValue()
        DispatchQueue.main.async {
          app.triggerCapture()
        }
        return noErr
      }
      return OSStatus(eventNotHandledErr)
    }

    let installStatus = InstallEventHandler(
      GetApplicationEventTarget(),
      callback,
      1,
      &eventType,
      userData,
      &eventHandlerRef
    )
    if installStatus != noErr {
      fputs("point2ai-hotkey: failed to install event handler (\(installStatus))\n", stderr)
      NSApp.terminate(nil)
      return
    }

    let hotKeyID = EventHotKeyID(signature: OSType(0x50324148), id: 1) // 'P2AH'
    let regStatus = RegisterEventHotKey(
      hotkeySpec.keyCode,
      hotkeySpec.modifiers,
      hotKeyID,
      GetApplicationEventTarget(),
      0,
      &hotKeyRef
    )
    if regStatus != noErr {
      fputs("point2ai-hotkey: failed to register hotkey \(hotkeySpec.normalized) (\(regStatus))\n", stderr)
      NSApp.terminate(nil)
    }
  }

  @objc private func handleMenuCapture() {
    triggerCapture()
  }

  @objc private func handleOpenWorkbench() {
    openCli(["annotate", "--port", String(config.port)], fallbackUrl: "http://127.0.0.1:\(config.port)/")
  }

  @objc private func handleOpenCanvas() {
    openCli(["annotate", "--port", String(config.port)], fallbackUrl: "http://127.0.0.1:\(config.port)/annotate")
  }

  @objc private func handleQuit() {
    NSApp.terminate(nil)
  }

  private func openCli(_ args: [String], fallbackUrl: String) {
    if !config.cliPath.isEmpty, FileManager.default.isExecutableFile(atPath: config.nodePath) {
      let proc = Process()
      proc.executableURL = URL(fileURLWithPath: config.nodePath)
      proc.arguments = [config.cliPath] + args
      if fallbackUrl.hasSuffix("/") {
        if let url = URL(string: fallbackUrl) {
          NSWorkspace.shared.open(url)
          return
        }
      }
      try? proc.run()
      return
    }
    if let url = URL(string: fallbackUrl) {
      NSWorkspace.shared.open(url)
    }
  }

  func triggerCapture() {
    guard !isCapturing else { return }
    guard !config.cliPath.isEmpty else {
      fputs("point2ai-hotkey: --cli path is required to capture\n", stderr)
      return
    }
    isCapturing = true
    let nodePath = config.nodePath
    let cliPath = config.cliPath
    let port = String(config.port)

    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      let proc = Process()
      proc.executableURL = URL(fileURLWithPath: nodePath)
      proc.arguments = [cliPath, "capture", "--app", "--port", port]
      var env = ProcessInfo.processInfo.environment
      let extraPath = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
      env["PATH"] = env["PATH"].map { "\($0):\(extraPath)" } ?? extraPath
      proc.environment = env

      do {
        try proc.run()
        proc.waitUntilExit()
      } catch {
        fputs("point2ai-hotkey: capture failed: \(error)\n", stderr)
      }

      DispatchQueue.main.async {
        self?.isCapturing = false
      }
    }
  }

  private func writePidFile() {
    let dir = (config.pidFile as NSString).deletingLastPathComponent
    try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
    let payload: [String: Any] = [
      "pid": ProcessInfo.processInfo.processIdentifier,
      "hotkey": hotkeySpec.normalized,
      "symbol": hotkeySpec.symbol,
      "port": config.port,
      "startedAt": ISO8601DateFormatter().string(from: Date()),
    ]
    if let data = try? JSONSerialization.data(withJSONObject: payload, options: [.prettyPrinted]) {
      try? data.write(to: URL(fileURLWithPath: config.pidFile), options: .atomic)
    }
  }

  private func cleanup() {
    if let ref = hotKeyRef {
      UnregisterEventHotKey(ref)
      hotKeyRef = nil
    }
    if let handler = eventHandlerRef {
      RemoveEventHandler(handler)
      eventHandlerRef = nil
    }
    if !config.pidFile.isEmpty {
      try? FileManager.default.removeItem(atPath: config.pidFile)
    }
  }
}

let cfg = parseArgs()
guard let spec = parseHotkey(cfg.hotkey) else {
  fputs("Invalid hotkey: \(cfg.hotkey). Example: option+shift+a\n", stderr)
  exit(1)
}

if cfg.checkHotkey {
  print("\(spec.normalized) (\(spec.symbol))")
  exit(0)
}

MainActor.assumeIsolated {
  let app = NSApplication.shared
  app.setActivationPolicy(.accessory)
  let delegate = HotkeyApp(config: cfg, hotkeySpec: spec)
  app.delegate = delegate
  app.run()
}
