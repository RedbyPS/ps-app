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
    /// Master 1.88 Lullaby: every output device (with its uid) Master may mute for a Lullaby sleep. Empty: none known.
    var outputs: () -> [Route] = { [] }
    /// Master 1.88 Gate 2 finding 11: calls back (any queue) whenever the list of devices changes, until the returned
    /// cancel is called. Nil: this backend cannot watch.
    var watchOutputs: (@escaping () -> Void) -> (() -> Void)? = { _ in nil }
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
  /// Master 1.88 Lullaby: work waiting for the output to be free (main thread).
  private var idleWaiters: [() -> Void] = []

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
    // Master 1.88: Lullaby's mute or restore that waited for this sound runs after its restore, in order on the queue.
    let waiting = idleWaiters
    idleWaiters = []
    for w in waiting { queue.async(execute: w) }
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

  // MARK: Master 1.88 Lullaby (LullSystem.swift, the rules in LullCore.swift)
  // Every output is muted while a Lullaby sleep is open and its own level from before is put back after. The reads and
  // writes run on this queue and only while no alarm or meeting sound holds the output (a wake alarm rings through the
  // mute: its own restore puts the mute back first, then Lullaby's restore runs, so the two never undo each other).

  /// One output's level as read: nil volume or mute when the device has none.
  struct Kept: Equatable {
    let uid: String
    let volume: Float?
    let muted: Bool?
  }

  /// Runs `work` on the output queue once no sound holds the output (at once when none does). Main thread.
  private func whenIdle(_ work: @escaping () -> Void) {
    dispatchPrecondition(condition: .onQueue(.main))
    if current == nil { queue.async(execute: work) } else { idleWaiters.append(work) }
  }

  /// Every output and its level now. `done` on main.
  func lullRead(_ done: @escaping ([Kept]) -> Void) {
    whenIdle { [self] in
      let list = backend.outputs().map { r -> Kept in let l = backend.level(r); return Kept(uid: r.uid, volume: l.volume, muted: l.muted) }
      DispatchQueue.main.async { done(list) }
    }
  }

  /// Mutes these outputs (volume 0 on one whose mute cannot be set). `done` on main with the uids that are now silent.
  func lullMute(_ uids: [String], done: @escaping ([String]) -> Void) {
    whenIdle { [self] in
      var ok: [String] = []
      for r in backend.outputs() where uids.contains(r.uid) {
        let l = backend.level(r)
        if l.muted == true || (l.muted != nil && backend.setMute(r, true)) { ok.append(r.uid); continue }
        if l.volume != nil, backend.setVolume(r, 0) { ok.append(r.uid) }
      }
      DispatchQueue.main.async { done(ok) }
    }
  }

  /// Gate 2 finding 11: what a restore confirmed on one output, per property (true: that kept value is back, read back
  /// from the device, or there was none to put back).
  struct Restored: Equatable {
    let uid: String
    let volume: Bool
    let muted: Bool
  }
  /// Puts each kept level back exactly on the output with its uid: the volume first, then the mute (an unmute never
  /// comes at a louder level than the one kept, so it waits while the volume is not confirmed back). `done` on main with
  /// what each output that is there confirmed; an output not there is not listed (it waits for its return). Round 2
  /// finding 10: confirmed means read back matching; a readback that says nothing (the output went before it) is not,
  /// so that property stays kept and is tried again when the output is back.
  func lullRestore(_ kept: [Kept], done: @escaping ([Restored]) -> Void) {
    whenIdle { [self] in
      var out: [Restored] = []
      for r in backend.outputs() {
        guard let k = kept.first(where: { $0.uid == r.uid }) else { continue }
        var volume = true, muted = true
        if let v = k.volume, v.isFinite {
          let want = min(1, max(0, v))
          let ok: (Float?) -> Bool = { $0.map { abs($0 - want) < 0.01 } ?? false }
          volume = ok(backend.level(r).volume) || (backend.setVolume(r, want) && ok(backend.level(r).volume))
        }
        if let m = k.muted {
          muted = false
          if volume || m { muted = backend.level(r).muted == m || (backend.setMute(r, m) && backend.level(r).muted == m) }
        }
        out.append(Restored(uid: r.uid, volume: volume, muted: muted))
      }
      DispatchQueue.main.async { done(out) }
    }
  }
  /// Gate 2 finding 11: hears the device list change (a kept output coming back late) while `on`. Main thread.
  private var outputsWatch: (() -> Void)?
  func lullWatchOutputs(_ on: Bool, changed: @escaping () -> Void) {
    dispatchPrecondition(condition: .onQueue(.main))
    if on, outputsWatch == nil {
      outputsWatch = backend.watchOutputs { DispatchQueue.main.async(execute: changed) }
    } else if !on, let cancel = outputsWatch {
      cancel(); outputsWatch = nil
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
    },
    outputs: {
      // Master 1.88 Lullaby: every device with an output stream (never a private aggregate: macOS does not list those).
      var a = address(kAudioHardwarePropertyDevices, scope: kAudioObjectPropertyScopeGlobal)
      var size: UInt32 = 0
      guard AudioObjectGetPropertyDataSize(AudioObjectID(kAudioObjectSystemObject), &a, 0, nil, &size) == noErr, size > 0 else { return [] }
      var ids = [AudioObjectID](repeating: kAudioObjectUnknown, count: Int(size) / MemoryLayout<AudioObjectID>.size)
      guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &a, 0, nil, &size, &ids) == noErr else { return [] }
      return ids.compactMap { id -> Route? in
        var s = address(kAudioDevicePropertyStreams)
        var n: UInt32 = 0
        guard id != kAudioObjectUnknown, AudioObjectGetPropertyDataSize(id, &s, 0, nil, &n) == noErr, n > 0, let uid = uid(id) else { return nil }
        return Route(id: id, uid: uid)
      }
    },
    watchOutputs: { changed in
      // Master 1.88 Gate 2 finding 11: the device list, while a kept level waits for its output to come back.
      var a = address(kAudioHardwarePropertyDevices, scope: kAudioObjectPropertyScopeGlobal)
      let q = DispatchQueue(label: "ps.lull.outputs", qos: .utility)
      let block: AudioObjectPropertyListenerBlock = { _, _ in changed() }
      guard AudioObjectAddPropertyListenerBlock(AudioObjectID(kAudioObjectSystemObject), &a, q, block) == noErr else { return nil }
      return {
        var a = address(kAudioHardwarePropertyDevices, scope: kAudioObjectPropertyScopeGlobal)
        _ = AudioObjectRemovePropertyListenerBlock(AudioObjectID(kAudioObjectSystemObject), &a, q, block)
      }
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
