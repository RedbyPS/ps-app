// System adapters, replaced with stand-ins in the Sleep screen unit test. The power and brightness operations run
// on the power queue. The shared AlarmOutputLease owns Sleep's temporary output volume, while Soundboard still uses
// the volume accessors here on its own queue.
import Cocoa

enum SleepHW {
  /// The web files' assets folder: the clock's bundled fonts are there (the same files the page uses).
  static func fontDir() -> URL? { webRoot().appendingPathComponent("assets", isDirectory: true) }
  static func volume() -> (volume: Float, muted: Bool)? { CoreAudioMix().master() }
  static func setVolume(_ v: Float, muted: Bool) { CoreAudioMix().setMaster(volume: max(0, min(1, v)), muted: muted) }
  static func screenLocked() -> Bool { RemoteCommand.screenLocked() }
  /// Documented macOS display sleep. macOS applies it to connected displays and owns any ensuing lock.
  static func sleepDisplays(_ done: @escaping (Bool) -> Void) {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/usr/bin/pmset")
    process.arguments = ["displaysleepnow"]
    process.standardOutput = FileHandle.nullDevice
    process.standardError = FileHandle.nullDevice
    process.terminationHandler = { done($0.terminationStatus == 0) }
    do { try process.run() }
    catch { done(false) }
  }
  static func setQuiet(_ quiet: Bool, done: @escaping (Bool) -> Void) {
    DND.shared.setSleepQuiet(quiet)
    if quiet {
      Sfx.shared.stopForSleep()
      Reminders.shared.stopForSleep()
      Soundboard.shared.stopRing("sleep")
    }
    Mixer.shared.setSleepQuiet(quiet, done: done)
  }
  static func brightness(_ d: CGDirectDisplayID) -> Float? { TorchLightBrightness.read(d) }
  @discardableResult static func setBrightness(_ d: CGDirectDisplayID, _ v: Float) -> Bool { TorchLightBrightness.write(d, v) }
}
