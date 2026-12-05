import AudioToolbox
import CoreAudio
import Foundation

/// Sleep and meeting sounds share one output override. Clients book and stop on main. The output
/// queue owns all device reads/writes, including the restore that must precede the next capture.
final class AlarmOutputLease {
  enum Owner: Int { case meeting, sleepPreview, sleepAlarm }
  enum PlaybackReadiness { case ready, quietOrUnverified, outputChanged }

  struct Route: Equatable {
    let id: AudioObjectID
    let uid: String
  }
  struct Level {
    var volume: Float?
    var muted: Bool?
    var isKnownQuiet: Bool { muted == true || volume == 0 }
  }
  private struct Adjustment {
    var levelApplied = false
    var playback: PlaybackReadiness = .ready
  }
  struct Backend {
    let route: () -> Route?
    let level: (Route) -> Level
    let setVolume: (Route, Float) -> Bool
    let setMute: (Route, Bool) -> Bool
  }

  static let shared = AlarmOutputLease(backend: ProcessInfo.processInfo.environment["PS_SELFTEST"] == nil ? hardware : silent)
  private let backend: Backend
  private let queue = DispatchQueue(label: "ps.alarm-output", qos: .userInitiated)
  private let ownershipLock = NSLock()
  private var desired: UUID?
  private var current: (token: UUID, owner: Owner, stop: () -> Void)?
  private var quitting = false
  // Accessed on queue only.
  private var applied: (token: UUID, route: Route, before: Level, expected: Level)?
  private var routeWatch: (token: UUID, timer: DispatchSourceTimer)?

  init(backend: Backend) { self.backend = backend }

  @discardableResult
  func acquire(owner: Owner, volume: Float?, onPreempt: @escaping () -> Void = {},
               completion: @escaping (UUID, Bool) -> Void) -> UUID? {
    acquire(owner: owner, volume: volume, volumeWhenSilent: nil, onPreempt: onPreempt) { token, result in
      completion(token, result.levelApplied)
    }
  }

  /// Only an idle meeting alarm requires a confirmed override of a known quiet output.
  func acquireIdleMeeting(onPreempt: @escaping () -> Void = {},
                          completion: @escaping (UUID, PlaybackReadiness) -> Void) -> UUID? {
    acquire(owner: .meeting, volume: 1, volumeWhenSilent: 0.5, onPreempt: onPreempt) { token, result in
      completion(token, result.playback)
    }
  }

  private func acquire(owner: Owner, volume: Float?, volumeWhenSilent: Float?, onPreempt: @escaping () -> Void,
                       completion: @escaping (UUID, Adjustment) -> Void) -> UUID? {
    guard !quitting else { return nil }
    if let current, current.owner.rawValue >= owner.rawValue { return nil }
    let previous = current
    let token = UUID()
    current = (token, owner, onPreempt)
    setDesired(token)
    // The old callback cannot release the new owner's token, even if it synchronously calls release.
    previous?.stop()
    queue.async { [self] in
      if let previous { restore(previous.token) }
      guard isDesired(token) else { return }
      let route = backend.route()
      var result = Adjustment()
      if let route, let volume { result = apply(volume, volumeWhenSilent: volumeWhenSilent, route: route, token: token) }
      if volumeWhenSilent != nil, backend.route() != route { result.playback = .outputChanged }
      watchRoute(token, route: route, owner: owner, volume: volume)
      let response = result
      DispatchQueue.main.async { [weak self] in
        if self?.current?.token == token { completion(token, response) }
      }
    }
    return token
  }

  func release(_ token: UUID) {
    guard current?.token == token else { return }
    current = nil
    setDesired(nil)
    queue.async { [self] in restore(token) }
  }

  private func setDesired(_ token: UUID?) {
    ownershipLock.lock()
    desired = token
    ownershipLock.unlock()
  }

  private func isDesired(_ token: UUID) -> Bool {
    ownershipLock.lock()
    defer { ownershipLock.unlock() }
    return desired == token
  }

  private func watchRoute(_ token: UUID, route: Route?, owner: Owner, volume: Float?) {
    let timer = DispatchSource.makeTimerSource(queue: queue)
    timer.schedule(deadline: .now() + .milliseconds(250), repeating: .milliseconds(250), leeway: .milliseconds(40))
    timer.setEventHandler { [weak self] in
      guard let self, self.isDesired(token) else { return }
      let next = self.backend.route()
      guard route != next else { return }
      if owner == .sleepAlarm {
        // A wake alarm should keep playing if headphones disconnect. Rebase the volume
        // override only after restoring the old output and capturing the new one.
        self.restore(token)
        if let volume, let next { _ = self.apply(volume, route: next, token: token) }
        self.watchRoute(token, route: next, owner: owner, volume: volume)
        return
      }
      self.routeWatch?.timer.cancel()
      self.routeWatch = nil
      DispatchQueue.main.async { [weak self] in
        guard let self, let current = self.current, current.token == token else { return }
        // Stop playback, then restore the original output only, even if it is no longer default.
        current.stop()
        self.release(token)
      }
    }
    routeWatch = (token, timer)
    timer.resume()
  }

  /// Included in normal app termination. A process killed by the OS cannot run its restore.
  func finishOnExit(_ completion: @escaping () -> Void) {
    quitting = true
    if let current {
      current.stop()
      release(current.token)
    }
    queue.async { DispatchQueue.main.async { completion() } }
  }

  private func apply(_ volume: Float, volumeWhenSilent: Float? = nil, route: Route, token: UUID) -> Adjustment {
    guard volume.isFinite else { return Adjustment() }
    let before = backend.level(route)
    guard isDesired(token), backend.route() == route else { return Adjustment(playback: .outputChanged) }
    guard let old = before.volume else {
      return Adjustment(playback: before.isKnownQuiet ? .quietOrUnverified : .ready)
    }
    let requested = before.muted == true || old == 0 ? volumeWhenSilent ?? volume : volume
    guard requested.isFinite else { return Adjustment(playback: .quietOrUnverified) }
    let target = min(1, max(0, requested))
    let changedVolume = !Self.same(old, target)
    let setVolume = !changedVolume || backend.setVolume(route, target)
    // A muted meeting alarm may lift mute only after the device confirms the lower level.
    let verifyUnmute = volumeWhenSilent != nil && before.muted == true
    let staged = verifyUnmute && setVolume ? backend.level(route) : nil
    let confirmed = staged?.volume.map { Self.same($0, target) } == true
    let canUnmute = !verifyUnmute || (confirmed && staged?.muted == true && isDesired(token) && backend.route() == route)
    let didUnmute = before.muted == true && canUnmute && backend.setMute(route, false)
    let after = backend.level(route)
    let expectedVolume: Float?
    if changedVolume && volumeWhenSilent != nil {
      // A successful write with no immediate readback can still be restored if our target is visible later.
      let readback = [staged?.volume, after.volume].compactMap { $0 }.first { !Self.same($0, old) }
      expectedVolume = readback ?? (setVolume ? target : nil)
    } else {
      expectedVolume = changedVolume && setVolume ? after.volume : nil
    }
    let expected = Level(volume: expectedVolume, muted: didUnmute && (verifyUnmute || after.muted == false) ? false : nil)
    applied = (token, route, before, expected)
    let levelApplied = after.volume.map { Self.same($0, target) } == true && after.muted != true
    let safeOverride = levelApplied && (before.muted != true || after.muted == false)
    let blocked = after.isKnownQuiet || (before.isKnownQuiet && !safeOverride)
    return Adjustment(levelApplied: levelApplied, playback: blocked ? .quietOrUnverified : .ready)
  }

  private func restore(_ token: UUID) {
    if let watch = routeWatch, watch.token == token {
      watch.timer.cancel()
      routeWatch = nil
    }
    guard let applied, applied.token == token else { return }
    self.applied = nil
    let latest = backend.level(applied.route)
    // Compare each property independently. A user adjustment while the alarm rings wins.
    if let original = applied.before.muted, let expected = applied.expected.muted, latest.muted == expected {
      _ = backend.setMute(applied.route, original)
    }
    if let original = applied.before.volume, let expected = applied.expected.volume,
       let live = latest.volume, Self.same(live, expected) {
      _ = backend.setVolume(applied.route, original)
    }
  }

  private static func same(_ a: Float, _ b: Float) -> Bool { abs(a - b) < 0.001 }

  private static let silent = Backend(route: { nil }, level: { _ in Level() },
                                      setVolume: { _, _ in false }, setMute: { _, _ in false })

  private static let hardware = Backend(
    route: {
      var property = address(kAudioHardwarePropertyDefaultOutputDevice, scope: kAudioObjectPropertyScopeGlobal)
      var id = kAudioObjectUnknown
      var size = UInt32(MemoryLayout<AudioObjectID>.size)
      guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &property, 0, nil, &size, &id) == noErr,
            id != kAudioObjectUnknown, let uid = uid(id) else { return nil }
      return Route(id: id, uid: uid)
    },
    level: { route in
      guard uid(route.id) == route.uid else { return Level() }
      var volume = Float32(0)
      var mute = UInt32(0)
      let gotVolume = read(route.id, kAudioHardwareServiceDeviceProperty_VirtualMainVolume, &volume)
      let gotMute = read(route.id, kAudioDevicePropertyMute, &mute)
      return Level(volume: gotVolume ? volume : nil, muted: gotMute ? mute != 0 : nil)
    },
    setVolume: { route, value in
      guard uid(route.id) == route.uid else { return false }
      var value = value
      return write(route.id, kAudioHardwareServiceDeviceProperty_VirtualMainVolume, &value)
    },
    setMute: { route, value in
      guard uid(route.id) == route.uid else { return false }
      var value: UInt32 = value ? 1 : 0
      return write(route.id, kAudioDevicePropertyMute, &value)
    })

  private static func address(_ selector: AudioObjectPropertySelector,
                              scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeOutput) -> AudioObjectPropertyAddress {
    AudioObjectPropertyAddress(mSelector: selector, mScope: scope, mElement: kAudioObjectPropertyElementMain)
  }

  private static func uid(_ device: AudioObjectID) -> String? {
    var a = address(kAudioDevicePropertyDeviceUID, scope: kAudioObjectPropertyScopeGlobal)
    var uid: Unmanaged<CFString>?
    var size = UInt32(MemoryLayout.size(ofValue: uid))
    guard AudioObjectGetPropertyData(device, &a, 0, nil, &size, &uid) == noErr, let uid else { return nil }
    return uid.takeRetainedValue() as String
  }

  private static func read<T>(_ id: AudioObjectID, _ selector: AudioObjectPropertySelector, _ value: inout T) -> Bool {
    var a = address(selector)
    var size = UInt32(MemoryLayout<T>.size)
    return withUnsafeMutablePointer(to: &value) { AudioObjectGetPropertyData(id, &a, 0, nil, &size, $0) == noErr }
  }

  private static func write<T>(_ id: AudioObjectID, _ selector: AudioObjectPropertySelector, _ value: inout T) -> Bool {
    var a = address(selector)
    var settable: DarwinBoolean = false
    guard AudioObjectIsPropertySettable(id, &a, &settable) == noErr, settable.boolValue else { return false }
    return withUnsafePointer(to: &value) { AudioObjectSetPropertyData(id, &a, 0, nil, UInt32(MemoryLayout<T>.size), $0) == noErr }
  }
}
