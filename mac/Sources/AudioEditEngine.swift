// Master 1.90 Nebula: the audio editor's media work, AVFoundation only (no new audio library). Everything here runs off the main thread
// and can be cancelled: reading the waveform, exporting, and feeding playback. The original file is only ever READ.
//
// Playback and export are built from the SAME pieces, so they agree on the offsets, the order and the volume:
//   AEComposition.make: every audio track of the original, its KEPT ranges laid end to end (AudioEditCore AEExportPlan);
//   AEGain.apply: the volume on each sample, clipped at full scale and nothing else.
// Export writes a new M4A with the same tracks, channel counts and sample rates in its own workspace on the chosen folder's volume,
// outside that folder (AEWork), and moves it into place only when it is complete and checked. Tests: tests/audio-edit-media-test.sh (synthetic files, no sound device).
import AVFoundation
import Foundation

/// A cancel switch shared with a background job.
final class AECancel {
  private let lock = NSLock()
  private var flag = false
  func cancel() { lock.lock(); flag = true; lock.unlock() }
  var isCancelled: Bool { lock.lock(); defer { lock.unlock() }; return flag }
}

enum AEError: Error, Equatable { case cancelled, unreadable, failed(AEFailure) }

struct AETrackInfo: Equatable { var channels: Int; var sampleRate: Double; var bitsPerSecond: Double }
struct AEMediaInfo: Equatable {
  var duration: Double
  var tracks: [AETrackInfo]
  var bitsPerSecond: Double { tracks.reduce(0) { $0 + $1.bitsPerSecond } }
}

enum AEMedia {
  /// What the file holds. Unreadable, no audio track, or under a second: nil (the editor is not offered).
  static func info(_ url: URL) -> AEMediaInfo? {
    let asset = AVURLAsset(url: url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
    let tracks = asset.tracks(withMediaType: .audio)
    let d = asset.duration.seconds
    guard !tracks.isEmpty, d.isFinite, d >= 1 else { return nil }
    let infos: [AETrackInfo] = tracks.map { t in
      let asbd = (t.formatDescriptions.first as! CMAudioFormatDescription?).flatMap { CMAudioFormatDescriptionGetStreamBasicDescription($0)?.pointee }
      let bps = Double(t.estimatedDataRate)
      return AETrackInfo(channels: Int(asbd?.mChannelsPerFrame ?? 1), sampleRate: asbd?.mSampleRate ?? 48_000, bitsPerSecond: bps > 0 ? bps : 96_000)
    }
    return AEMediaInfo(duration: d, tracks: infos)
  }
}

enum AEComposition {
  /// Every audio track of the original, its kept ranges end to end from time zero.
  static func make(_ asset: AVAsset, _ plan: AEExportPlan) throws -> AVMutableComposition {
    let comp = AVMutableComposition()
    let scale: CMTimeScale = 48_000
    for src in asset.tracks(withMediaType: .audio) {
      guard let dst = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else { throw AEError.unreadable }
      var at = CMTime.zero
      for r in plan.ranges where r.length > 0 {
        let range = CMTimeRange(start: CMTime(seconds: r.start, preferredTimescale: scale), end: CMTime(seconds: r.end, preferredTimescale: scale))
        try dst.insertTimeRange(range, of: src, at: at)
        at = at + range.duration
      }
    }
    return comp
  }
}

// ---------- the waveform ----------
enum AEWaveform {
  /// Reads the whole file once, mixed to one channel, into peaks. `progress` (0 to 1) is called now and then on the caller's queue.
  static func read(_ url: URL, duration: Double, cancel: AECancel, progress: (Double) -> Void = { _ in }) throws -> AEPeaks {
    let asset = AVURLAsset(url: url)
    let tracks = asset.tracks(withMediaType: .audio)
    guard !tracks.isEmpty, let reader = try? AVAssetReader(asset: asset) else { throw AEError.unreadable }
    let rate = 12_000.0      // plenty for a picture of the sound, a quarter of the work
    let out = AVAssetReaderAudioMixOutput(audioTracks: tracks, audioSettings: [
      AVFormatIDKey: kAudioFormatLinearPCM, AVLinearPCMIsFloatKey: true, AVLinearPCMBitDepthKey: 32, AVLinearPCMIsNonInterleaved: false,
      AVLinearPCMIsBigEndianKey: false, AVNumberOfChannelsKey: 1, AVSampleRateKey: rate])
    out.alwaysCopiesSampleData = false
    guard reader.canAdd(out) else { throw AEError.unreadable }
    reader.add(out)
    guard reader.startReading() else { throw AEError.unreadable }
    var b = AEPeakBuilder(duration: duration, sampleRate: rate)
    var done = 0.0, lastTold = -1.0
    while let sb = out.copyNextSampleBuffer() {
      if cancel.isCancelled { reader.cancelReading(); throw AEError.cancelled }
      AESamples.withFloats(sb) { b.add($0) }
      done += Double(CMSampleBufferGetNumSamples(sb)) / rate
      let p = min(1, done / max(duration, 0.001))
      if p - lastTold >= 0.02 { lastTold = p; progress(p) }
    }
    if reader.status == .failed { throw AEError.unreadable }
    return b.finish()
  }
}

// ---------- samples ----------
enum AESamples {
  /// The Float samples of an interleaved LPCM buffer.
  static func withFloats(_ sb: CMSampleBuffer, _ body: (UnsafeBufferPointer<Float>) -> Void) {
    guard let bb = CMSampleBufferGetDataBuffer(sb) else { return }
    var len = 0, ptr: UnsafeMutablePointer<CChar>?
    if CMBlockBufferGetDataPointer(bb, atOffset: 0, lengthAtOffsetOut: nil, totalLengthOut: &len, dataPointerOut: &ptr) == kCMBlockBufferNoErr,
       let p = ptr, CMBlockBufferIsRangeContiguous(bb, atOffset: 0, length: len) {
      p.withMemoryRebound(to: Float.self, capacity: len / 4) { body(UnsafeBufferPointer(start: $0, count: len / 4)) }
      return
    }
    var data = [Float](repeating: 0, count: CMBlockBufferGetDataLength(bb) / 4)
    data.withUnsafeMutableBytes { raw in _ = CMBlockBufferCopyDataBytes(bb, atOffset: 0, dataLength: raw.count, destination: raw.baseAddress!) }
    data.withUnsafeBufferPointer { body($0) }
  }
  /// A copy of an interleaved Float LPCM buffer with the volume applied (the same AEGain.apply as playback). Gain 1: the same buffer.
  static func scaled(_ sb: CMSampleBuffer, gain: Float) -> CMSampleBuffer? {
    if gain == 1 { return sb }
    guard let bb = CMSampleBufferGetDataBuffer(sb) else { return nil }
    let len = CMBlockBufferGetDataLength(bb)
    var out: CMBlockBuffer?
    guard CMBlockBufferCreateWithMemoryBlock(allocator: nil, memoryBlock: nil, blockLength: len, blockAllocator: nil, customBlockSource: nil,
                                             offsetToData: 0, dataLength: len, flags: kCMBlockBufferAssureMemoryNowFlag, blockBufferOut: &out) == kCMBlockBufferNoErr,
          let nb = out else { return nil }
    var ptr: UnsafeMutablePointer<CChar>?
    guard CMBlockBufferGetDataPointer(nb, atOffset: 0, lengthAtOffsetOut: nil, totalLengthOut: nil, dataPointerOut: &ptr) == kCMBlockBufferNoErr, let p = ptr,
          CMBlockBufferCopyDataBytes(bb, atOffset: 0, dataLength: len, destination: p) == kCMBlockBufferNoErr else { return nil }
    p.withMemoryRebound(to: Float.self, capacity: len / 4) { f in for i in 0..<(len / 4) { f[i] = AEGain.apply(f[i], gain) } }
    var timing = [CMSampleTimingInfo](repeating: CMSampleTimingInfo(), count: 1)
    var count: CMItemCount = 0
    CMSampleBufferGetSampleTimingInfoArray(sb, entryCount: 1, arrayToFill: &timing, entriesNeededOut: &count)
    var res: CMSampleBuffer?
    let st: OSStatus = timing.withUnsafeBufferPointer { tp in
      CMSampleBufferCreateReady(allocator: nil, dataBuffer: nb, formatDescription: CMSampleBufferGetFormatDescription(sb),
                                sampleCount: CMSampleBufferGetNumSamples(sb), sampleTimingEntryCount: count > 0 ? 1 : 0, sampleTimingArray: count > 0 ? tp.baseAddress : nil,
                                sampleSizeEntryCount: 0, sampleSizeArray: nil, sampleBufferOut: &res)
    }
    guard st == noErr else { return nil }
    return res
  }
  static func lpcm(channels: Int, rate: Double, interleaved: Bool = true) -> [String: Any] {
    [AVFormatIDKey: kAudioFormatLinearPCM, AVLinearPCMIsFloatKey: true, AVLinearPCMBitDepthKey: 32, AVLinearPCMIsNonInterleaved: !interleaved,
     AVLinearPCMIsBigEndianKey: false, AVNumberOfChannelsKey: channels, AVSampleRateKey: rate]
  }
}

// ---------- export ----------
struct AEExportEnv {
  /// Free bytes on the volume of a folder (nil: unknown).
  var freeBytes: (URL) -> Int64? = { folder in
    (try? folder.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]))?.volumeAvailableCapacityForImportantUsage
  }
  var canWrite: (URL) -> Bool = { FileManager.default.isWritableFile(atPath: $0.path) }
  /// Test only: fail after this many buffers, to prove a partial export never reaches the destination.
  var failAfterBuffers: Int? = nil
  /// The one install (Gate 2 round 4 recheck 2): fclonefileat makes the new name in the destination folder Master holds open, as a clone
  /// of the checked render Master holds open, and fails with EEXIST if the name exists. It never replaces anything and needs no name in
  /// the workspace. 0 when done, else its errno. Tests stand in a volume without clones (ENOTSUP).
  var publishNoReplace: (Int32, Int32, String) -> Int32 = { src, toDir, name in fclonefileat(src, toDir, name, 0) == 0 ? 0 : errno }
  /// Where the export's workspace is made: a new folder macOS gives for this purpose on the same volume as `folder`, outside it
  /// (FileManager itemReplacementDirectory). Tests stand in one that cannot be had.
  var workspaceBase: (URL) throws -> URL = { folder in
    try FileManager.default.url(for: .itemReplacementDirectory, in: .userDomainMask, appropriateFor: folder, create: true)
  }
  /// Test only: the render file's path, once the workspace exists and before the writer is made.
  var onWork: (URL) -> Void = { _ in }
  /// Test only: after the render is checked and before it is installed.
  var beforeInstall: () -> Void = {}
  /// Test only: right after the new name is published, before run() returns.
  var afterPublish: () -> Void = {}
}

/// Where the Save dialog said to save, fixed the moment it returned: the path, and what was there then. The export never replaces
/// anything (Gate 2 round 3, fail closed): a taken name (a file, a folder, a link) is refused before anything is written, a name Master
/// cannot look at is refused too, and a new name is installed only while it is still free.
struct AEDest: Equatable {
  enum Name: Equatable { case free, taken, unknown }
  var url: URL
  var name: Name
  var existed: Bool { name == .taken }
  static func capture(_ chosen: URL) -> AEDest { let u = AESave.m4a(chosen); return AEDest(url: u, name: AEDest.look(u)) }
  /// lstat: nothing there (ENOENT) is free; anything there is taken; any other answer means the check could not run.
  static func look(_ u: URL) -> Name {
    var st = stat()
    if lstat(u.path, &st) == 0 { return .taken }
    return errno == ENOENT ? .free : .unknown
  }
}

/// Gate 2 round 4 finding 5 and its recheck (findings 2, 3): the export's own workspace, NOT in the chosen folder (which a sync client
/// may write to). macOS gives a new folder for this purpose on the destination's volume (itemReplacementDirectory); inside it the export
/// makes its own folder with mkdtemp (a name nothing had, mode 0700) and holds it open. It is made only once the original has opened,
/// just before the writer, and a workspace on another volume (or none at all) is refused with the existing words, never replaced by
/// the chosen folder. The render is written inside it. The checks and the install go through what Master holds open, never a path looked
/// up again: the render opened through its folder must be the file this export's writer made, the media check reads it with the path
/// confirmed to lead to that same file before and after, and the install publishes a clone of that open file under the new name in
/// the held destination folder (fclonefileat, never replacing). Once published, Master never touches the destination again. Cleanup stays
/// inside the workspace and removes only what this export made: the render while it is still the writer's file, then its own folders
/// if empty. A file that is not ours is never removed and never installed.
final class AEWork {
  static let fileName = "edit.m4a"
  let base: URL      // the folder macOS made for this export
  let dir: URL       // ours, inside it (mkdtemp)
  let file: URL
  private var baseFd: Int32 = -1, fd: Int32 = -1, destFd: Int32 = -1
  private let destName: String
  private var baseID: (dev: dev_t, ino: ino_t) = (0, 0), dirID: (dev: dev_t, ino: ino_t) = (0, 0)
  private var fileID: (dev: dev_t, ino: ino_t)?

  private static func id(_ st: stat) -> (dev: dev_t, ino: ino_t) { (st.st_dev, st.st_ino) }
  private static func posix(_ e: Int32) -> AEError { AEError.failed(AEExport.map(NSError(domain: NSPOSIXErrorDomain, code: Int(e)))) }

  init(beside dest: URL, env: AEExportEnv) throws {
    destName = dest.lastPathComponent
    let folder = dest.deletingLastPathComponent()
    guard let b = try? env.workspaceBase(folder) else { throw AEError.failed(.other("workspace")) }   // no workspace: refused, no fallback
    base = b
    var tpl = Array(base.appendingPathComponent("master-export-XXXXXXXX").path.utf8CString)
    let made = tpl.withUnsafeMutableBufferPointer { mkdtemp($0.baseAddress!) != nil ? 0 : errno }
    let path = tpl.withUnsafeBufferPointer { String(cString: $0.baseAddress!) }
    dir = URL(fileURLWithPath: path, isDirectory: true)
    file = dir.appendingPathComponent(AEWork.fileName)
    var bs = stat(), ds = stat(), fs = stat(), ws = stat()
    baseFd = open(base.path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
    if baseFd >= 0, fstat(baseFd, &bs) == 0 { baseID = AEWork.id(bs) } else { baseFd = closed(baseFd) }
    guard made == 0 else { let e = made; cleanUp(); throw AEWork.posix(e) }
    fd = open(path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
    if fd >= 0, fstat(fd, &ds) == 0 { dirID = AEWork.id(ds) } else { fd = closed(fd) }
    destFd = open(folder.path, O_RDONLY | O_DIRECTORY | O_CLOEXEC)
    if destFd >= 0, fstat(destFd, &fs) != 0 { destFd = closed(destFd) }
    // our folder is the one mkdtemp made inside the held base, outside the chosen folder, and on the destination's volume
    guard baseFd >= 0, fd >= 0, destFd >= 0,
          fstatat(baseFd, dir.lastPathComponent, &ws, AT_SYMLINK_NOFOLLOW) == 0, AEWork.id(ws) == dirID,
          let real = realpath(path, nil), let realFolder = realpath(folder.path, nil) else { cleanUp(); throw AEError.failed(.other("workspace")) }
    let outside = AESave.isOutside(String(cString: real), of: String(cString: realFolder))
    free(real); free(realFolder)
    guard outside else { cleanUp(); throw AEError.failed(.other("workspace")) }
    guard bs.st_dev == fs.st_dev, ds.st_dev == fs.st_dev else { cleanUp(); throw AEError.failed(.other("volume")) }
  }
  deinit { cleanUp() }
  private func closed(_ f: Int32) -> Int32 { if f >= 0 { close(f) }; return -1 }

  private func look() -> (dev: dev_t, ino: ino_t)? {
    var st = stat()
    guard fd >= 0, fstatat(fd, AEWork.fileName, &st, AT_SYMLINK_NOFOLLOW) == 0, (st.st_mode & S_IFMT) == S_IFREG else { return nil }
    return AEWork.id(st)
  }
  /// The render file as our writer made it, seen right after its writing started (a file put there later never becomes ours).
  func remember() { if fileID == nil { fileID = look() } }
  /// The render file in our folder is still the one our writer made.
  var isOurs: Bool { guard let a = fileID, let b = look() else { return false }; return a == b }

  /// Checks the finished render and installs it at the chosen name (see the type's note). Throws the existing failures: a name taken
  /// meanwhile is failExists, anything else failOther.
  func install(expect info: AEMediaInfo, length: Double, cancel: AECancel, env: AEExportEnv) throws {
    guard let mine = fileID else { throw AEError.failed(.other("check")) }
    let rfd = openat(fd, AEWork.fileName, O_RDONLY | O_NOFOLLOW | O_CLOEXEC)
    guard rfd >= 0 else { throw AEError.failed(.other("check")) }
    defer { close(rfd) }
    var rs = stat()
    guard fstat(rfd, &rs) == 0, AEWork.id(rs) == mine else { throw AEError.failed(.other("check")) }   // not the file our writer made
    // AVFoundation reads by path only, so the path must lead to this same held file both before and after the media check
    let same: () -> Bool = { [file] in var p = stat(); return stat(file.path, &p) == 0 && AEWork.id(p) == mine }
    guard same(), let got = AEMedia.info(file), same(), got.tracks.count == info.tracks.count, abs(got.duration - length) < 0.25
    else { throw AEError.failed(.other("check")) }
    if cancel.isCancelled { throw AEError.cancelled }
    env.beforeInstall()
    // published from the checked open file itself, so a name swapped in the workspace meanwhile is never what appears; a taken name is
    // failExists, anything else (no clones on this volume included) failOther, with no rename or copy to fall back on
    let e = env.publishNoReplace(rfd, destFd, destName)
    if e == EEXIST { throw AEError.failed(.exists) }   // the name was taken during the export
    if e == ENOTSUP || e == EXDEV || e == EINVAL { throw AEError.failed(.other("volume")) }
    if e != 0 { throw AEError.failed(.other("publish \(e)")) }
    env.afterPublish()   // from here on the destination is the person's: nothing there is looked at, moved, renamed or removed again
  }

  /// Removes what this export made, inside its workspace, and nothing else. Safe to call more than once.
  func cleanUp() {
    if fd >= 0, isOurs { unlinkat(fd, AEWork.fileName, 0) }
    var st = stat()
    if baseFd >= 0, fd >= 0, fstatat(baseFd, dir.lastPathComponent, &st, AT_SYMLINK_NOFOLLOW) == 0, AEWork.id(st) == dirID {
      unlinkat(baseFd, dir.lastPathComponent, AT_REMOVEDIR)   // ours, only if empty
    }
    if baseFd >= 0, lstat(base.path, &st) == 0, AEWork.id(st) == baseID { rmdir(base.path) }   // the folder macOS made for us, only if empty
    fd = closed(fd); baseFd = closed(baseFd); destFd = closed(destFd)
  }
}

enum AEExport {
  /// The same, for a path looked at now (the tests; the editor captures it when the Save dialog returns).
  static func run(original: URL, info: AEMediaInfo, plan: AEExportPlan, to chosen: URL, cancel: AECancel, env: AEExportEnv = AEExportEnv(),
                  progress: @escaping (Double) -> Void = { _ in }) throws -> URL {
    try run(original: original, info: info, plan: plan, to: AEDest.capture(chosen), cancel: cancel, env: env, progress: progress)
  }
  /// Writes the edit of `original` to `target` (chosen in the macOS Save dialog) as a NEW file. The original is never written and no
  /// existing file is ever replaced: a taken name is refused before anything is written. On any failure or cancel nothing is left
  /// behind and the destination is as it was.
  static func run(original: URL, info: AEMediaInfo, plan: AEExportPlan, to target: AEDest, cancel: AECancel, env: AEExportEnv = AEExportEnv(),
                  progress: @escaping (Double) -> Void = { _ in }) throws -> URL {
    let dest = target.url
    if AESave.isOriginal(dest, original) { throw AEError.failed(.original) }
    let now = AEDest.look(dest)
    if target.name == .taken || now == .taken { throw AEError.failed(.exists) }   // never over a file that is there
    if target.name == .unknown || now == .unknown { throw AEError.failed(.other("name")) }   // the check could not run: refused
    let folder = dest.deletingLastPathComponent()
    guard env.canWrite(folder) else { throw AEError.failed(.noAccess) }
    if let free = env.freeBytes(folder), free < AESave.bytesNeeded(seconds: plan.length, bitsPerSecond: info.bitsPerSecond) { throw AEError.failed(.noSpace) }
    var work: AEWork?   // made by write() once the original opened; cleanUp removes only what this export made
    defer { work?.cleanUp() }
    do {
      try write(original: original, info: info, plan: plan, beside: dest, work: &work, cancel: cancel, env: env, progress: progress)
    } catch let e as AEError { throw e } catch { throw AEError.failed(map(error)) }
    // checked, then published under its new name by one clone that fails if the name was taken meanwhile: it never replaces anything
    // and never removes anything at the destination. A volume without clones is refused: there is no rename or copying fallback
    // (AEWork.install: still our writer's file, it opens, the same tracks and the expected length).
    guard let w = work else { throw AEError.failed(.other("check")) }
    try w.install(expect: info, length: plan.length, cancel: cancel, env: env)
    return dest
  }

  static func map(_ e: Error) -> AEFailure {
    let ns = e as NSError
    if ns.domain == NSCocoaErrorDomain, [NSFileWriteOutOfSpaceError].contains(ns.code) { return .noSpace }
    if ns.domain == NSCocoaErrorDomain, [NSFileWriteNoPermissionError, NSFileWriteVolumeReadOnlyError, NSFileReadNoPermissionError].contains(ns.code) { return .noAccess }
    if ns.domain == NSPOSIXErrorDomain, ns.code == Int(ENOSPC) { return .noSpace }
    if ns.domain == NSPOSIXErrorDomain, [Int(EACCES), Int(EPERM), Int(EROFS)].contains(ns.code) { return .noAccess }
    if ns.domain == AVFoundationErrorDomain, ns.code == AVError.diskFull.rawValue { return .noSpace }
    if let u = ns.userInfo[NSUnderlyingErrorKey] as? Error { return map(u) }
    return .other("\(ns.domain) \(ns.code)")
  }

  private static func write(original: URL, info: AEMediaInfo, plan: AEExportPlan, beside dest: URL, work: inout AEWork?, cancel: AECancel,
                            env: AEExportEnv, progress: @escaping (Double) -> Void) throws {
    let asset = AVURLAsset(url: original, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
    let comp = try AEComposition.make(asset, plan)
    guard !comp.tracks(withMediaType: .audio).isEmpty else { throw AEError.unreadable }   // the original did not open: nothing made
    let reader = try AVAssetReader(asset: comp)
    let own = try AEWork(beside: dest, env: env)   // the export's own workspace, outside the chosen folder, on its volume
    work = own
    env.onWork(own.file)
    let writer = try AVAssetWriter(outputURL: own.file, fileType: .m4a)
    var pairs: [(AVAssetReaderTrackOutput, AVAssetWriterInput)] = []
    for (i, t) in comp.tracks(withMediaType: .audio).enumerated() {
      let ti = info.tracks.indices.contains(i) ? info.tracks[i] : AETrackInfo(channels: 1, sampleRate: 48_000, bitsPerSecond: 96_000)
      let o = AVAssetReaderTrackOutput(track: t, outputSettings: AESamples.lpcm(channels: ti.channels, rate: ti.sampleRate))
      o.alwaysCopiesSampleData = false
      guard reader.canAdd(o) else { throw AEError.unreadable }
      reader.add(o)
      let bps = min(320_000, max(32_000, (ti.bitsPerSecond / 1000).rounded() * 1000))
      let w = AVAssetWriterInput(mediaType: .audio, outputSettings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: ti.sampleRate,
                                                                     AVNumberOfChannelsKey: ti.channels, AVEncoderBitRateKey: bps])
      w.expectsMediaDataInRealTime = false
      guard writer.canAdd(w) else { throw AEError.failed(.other("writer")) }
      writer.add(w)
      pairs.append((o, w))
    }
    guard reader.startReading() else { throw AEError.unreadable }
    guard writer.startWriting() else { throw writer.error.map { AEError.failed(map($0)) } ?? AEError.failed(.other("start")) }
    own.remember()
    writer.startSession(atSourceTime: .zero)
    let total = max(plan.length, 0.001), gain = plan.gain
    let group = DispatchGroup(), lock = NSLock()
    var failed: AEError?, buffers = 0
    let progressLock = NSLock(); var lastP = 0.0
    for (i, (o, w)) in pairs.enumerated() {
      group.enter()
      let q = DispatchQueue(label: "ps.audioedit.export.\(i)")
      var finished = false
      w.requestMediaDataWhenReady(on: q) {
        while w.isReadyForMoreMediaData && !finished {
          lock.lock(); let stop = failed != nil; lock.unlock()
          if cancel.isCancelled || stop {
            finished = true; w.markAsFinished(); group.leave(); return
          }
          guard let sb = o.copyNextSampleBuffer() else { finished = true; w.markAsFinished(); group.leave(); return }
          lock.lock(); buffers += 1; let n = buffers; lock.unlock()
          if let k = env.failAfterBuffers, n > k { lock.lock(); failed = .failed(.other("test")); lock.unlock(); continue }
          guard let out = AESamples.scaled(sb, gain: gain), w.append(out) else {
            lock.lock(); if failed == nil { failed = writer.error.map { .failed(map($0)) } ?? .failed(.other("append")) }; lock.unlock(); continue
          }
          if i == 0 {
            let p = CMSampleBufferGetPresentationTimeStamp(sb).seconds / total
            progressLock.lock(); if p - lastP >= 0.02 { lastP = p; progressLock.unlock(); progress(min(1, p)) } else { progressLock.unlock() }
          }
        }
      }
    }
    group.wait()
    if cancel.isCancelled { reader.cancelReading(); end(writer); throw AEError.cancelled }
    if let f = failed { reader.cancelReading(); end(writer); throw f }
    if reader.status == .failed { end(writer); throw AEError.unreadable }
    let done = DispatchSemaphore(value: 0)
    writer.finishWriting { done.signal() }
    done.wait()
    guard writer.status == .completed else { throw writer.error.map { AEError.failed(map($0)) } ?? AEError.failed(.other("finish")) }
    progress(1)
  }

  /// Ends a render that will not be installed WITHOUT cancelWriting, which removes whatever file is at the output path by its name
  /// (Gate 2 round 4 finding 5). Every input is already marked finished; the partial file is closed as it is, and run()'s AEWork
  /// removes it only if it is still the one this export's writer made.
  private static func end(_ writer: AVAssetWriter) {
    guard writer.status == .writing else { return }
    let done = DispatchSemaphore(value: 0)
    writer.finishWriting { done.signal() }
    done.wait()
  }
}

// ---------- playback: the same composition and gain, fed to AVAudioEngine a little at a time ----------
/// Plays the edit from a point in the NEW file's time. Never plays in the background: the editor stops it when it closes, and when a
/// recording starts. Buffers are made on a serial queue, at most `ahead` waiting, so a long take costs no more memory than a short one.
final class AEPlayer {
  static let chunk: AVAudioFrameCount = 4800      // 0.1 s at 48 kHz
  static let ahead = 6
  let engine = AVAudioEngine()
  let node = AVAudioPlayerNode()
  let format: AVAudioFormat
  private let url: URL
  private let feed = DispatchQueue(label: "ps.audioedit.play")
  private var plan: AEExportPlan
  private var generation = 0
  /// Where the current play started, in the new file's time: written on the feed, read by the editor's 50 ms position timer on the main
  /// thread under its own small lock, never by waiting for the feed (Gate 2 round 4 recheck finding 4: a read stalled on the recording
  /// volume must never hold the main thread, so a privacy change can always hide the editor at once).
  private let startLock = NSLock()
  private var startSnapshot = 0.0
  private var startEdited: Double {
    get { startLock.lock(); defer { startLock.unlock() }; return startSnapshot }
    set { startLock.lock(); startSnapshot = newValue; startLock.unlock() }
  }
  private var reader: AVAssetReader?
  private var output: AVAssetReaderAudioMixOutput?
  private var queued = 0
  private var ended = false
  private(set) var playing = false
  var onEnded: () -> Void = {}
  /// Test only: runs on the feed just before each read of the original (tests/audio-edit-media-test.sh stalls it like a slow volume).
  var beforeRead: () -> Void = {}

  init(url: URL, plan: AEExportPlan, rate: Double = 48_000, manual: Bool = false) throws {
    self.url = url; self.plan = plan
    guard let f = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: rate, channels: 2, interleaved: false) else { throw AEError.unreadable }
    format = f
    engine.attach(node)
    if manual { try engine.enableManualRenderingMode(.offline, format: f, maximumFrameCount: 4096) }
    engine.connect(node, to: engine.mainMixerNode, format: f)
  }

  /// The edit changed (a cut, a trim, the volume): the next play uses it.
  func update(_ p: AEExportPlan) { feed.sync { plan = p } }

  /// Starts playing at `edited` seconds into the new file.
  func play(from edited: Double) throws {
    stop()
    if !engine.isRunning { try engine.start() }
    try feed.sync { try open(at: edited) }
    feed.sync { fill() }
    node.play(); playing = true
  }
  /// Silent at once and never waits (Gate 2 round 4 finding 6): the decoder's cleanup is queued on the feed, which may still be inside a
  /// read of a stalled volume, and runs there when that read returns. It is queued before the node stops, so the buffers the stop
  /// releases see the new generation and ask for nothing more. A later play() opens only after it (the same serial queue).
  func stop() {
    feed.async { [self] in generation += 1; reader?.cancelReading(); reader = nil; output = nil; queued = 0; ended = false }
    node.stop(); playing = false
  }
  func shutDown() { stop(); engine.stop() }

  /// Where it is now, in the new file's time.
  var position: Double {
    guard playing, let nt = node.lastRenderTime, let pt = node.playerTime(forNodeTime: nt) else { return startEdited }
    return startEdited + Double(pt.sampleTime) / pt.sampleRate
  }

  private func open(at edited: Double) throws {   // on feed
    let asset = AVURLAsset(url: url)
    let comp = try AEComposition.make(asset, plan)
    let r = try AVAssetReader(asset: comp)
    let start = CMTime(seconds: max(0, min(edited, plan.length)), preferredTimescale: 48_000)
    r.timeRange = CMTimeRange(start: start, end: comp.duration)
    let o = AVAssetReaderAudioMixOutput(audioTracks: comp.tracks(withMediaType: .audio), audioSettings: AESamples.lpcm(channels: 2, rate: format.sampleRate, interleaved: false))
    guard r.canAdd(o) else { throw AEError.unreadable }
    r.add(o)
    guard r.startReading() else { throw AEError.unreadable }
    reader = r; output = o; startEdited = start.seconds; queued = 0; ended = false
  }
  /// Keeps up to `ahead` buffers waiting. Each finished buffer asks for the next.
  private func fill() {   // on feed
    let gen = generation
    while queued < AEPlayer.ahead, !ended {
      guard let buf = nextBuffer() else {
        ended = true
        node.scheduleBuffer(AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 1)!, completionCallbackType: .dataPlayedBack) { [weak self] _ in
          guard let self else { return }
          self.feed.async { if self.generation == gen { DispatchQueue.main.async { self.playing = false; self.onEnded() } } }
        }
        return
      }
      queued += 1
      node.scheduleBuffer(buf, completionCallbackType: .dataConsumed) { [weak self] _ in
        guard let self else { return }
        self.feed.async { guard self.generation == gen else { return }; self.queued -= 1; self.fill() }
      }
    }
  }
  /// The next decoded piece with the volume on it (AEGain.apply, the same as export).
  func nextBuffer() -> AVAudioPCMBuffer? {   // on feed (or the test's own thread with manual rendering)
    guard let o = output else { return nil }
    beforeRead()
    guard let sb = o.copyNextSampleBuffer() else { return nil }
    let n = AVAudioFrameCount(CMSampleBufferGetNumSamples(sb))
    guard n > 0, let pcm = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: n) else { return nil }
    pcm.frameLength = n
    guard CMSampleBufferCopyPCMDataIntoAudioBufferList(sb, at: 0, frameCount: Int32(n), into: pcm.mutableAudioBufferList) == noErr else { return nil }
    let g = plan.gain
    if g != 1, let ch = pcm.floatChannelData {
      for c in 0..<Int(format.channelCount) { for i in 0..<Int(n) { ch[c][i] = AEGain.apply(ch[c][i], g) } }
    }
    return pcm
  }

  /// Test only: renders `seconds` of the edit from `edited` with no sound device (offline manual rendering), mixed to mono.
  func renderOffline(from edited: Double, seconds: Double) throws -> [Float] {
    try feed.sync { try open(at: edited) }
    try engine.start()
    node.play()
    var out: [Float] = []
    let want = Int(seconds * format.sampleRate)
    let buf = AVAudioPCMBuffer(pcmFormat: engine.manualRenderingFormat, frameCapacity: engine.manualRenderingMaximumFrameCount)!
    var scheduled = 0, drained = false
    while out.count < want {
      let frames = min(Int(engine.manualRenderingMaximumFrameCount), want - out.count)
      // always more scheduled than the next render needs, so the node never plays silence in the middle
      while !drained, scheduled < out.count + frames {
        if let b = feed.sync(execute: { nextBuffer() }) { node.scheduleBuffer(b, completionHandler: nil); scheduled += Int(b.frameLength) } else { drained = true }
      }
      let st = try engine.renderOffline(AVAudioFrameCount(frames), to: buf)
      guard st == .success, let ch = buf.floatChannelData else { break }
      let k = Int(buf.frameLength), cc = Int(buf.format.channelCount)
      for i in 0..<k { var s: Float = 0; for c in 0..<cc { s += ch[c][i] }; out.append(s / Float(cc)) }
      if drained && out.count >= scheduled { break }
    }
    node.stop(); engine.stop()
    return out
  }
}

// ---------- when the editor may come on screen (Gate 2 round 2) ----------
/// Private mode or a protected app (1Password, Signal) in front: no editor, in EVERY build (audio-editor-contract.md section 4). The
/// shared build lets the island stay over a protected app (BuildRules islandOverProtected); that exception is the island's alone and
/// never the editor's. Every presentation asks here just before it is drawn: the open after a take saved, the Saved card's Edit, the
/// menu's Edit last recording, and bringing an open editor to the front. The file is inspected off the main thread first; a gate that
/// closes meanwhile cancels that presentation for good, and the gate is asked again at the moment it would be drawn. Main thread.
final class AEOpener {
  var privateOn: () -> Bool = { true }
  var protectedFront: () -> Bool = { true }
  var inspect: (URL) -> AEMediaInfo? = { AEMedia.info($0) }
  var background: (@escaping () -> Void) -> Void = { DispatchQueue.global(qos: .userInitiated).async(execute: $0) }
  var main: (@escaping () -> Void) -> Void = { DispatchQueue.main.async(execute: $0) }
  private var ticket = 0
  var gateOpen: Bool { !privateOn() && !protectedFront() }
  /// The editor on screen, or still growing out of the island: its window's hide (Gate 2 round 3). Set when it is presented.
  var hideShown: (() -> Void)?
  /// Private mode or the app in front changed (main.swift Protected.onChange, the PrivateHold watcher): a closed gate cancels every
  /// presentation still waiting for its file, and the editor already presented hides at once (the panel and the island's morph
  /// ordered out, the morph cancelled, playback stopped; its edits are kept, and Edit or the menu brings it back).
  func gateChanged() {
    guard !gateOpen else { return }
    ticket &+= 1
    hideShown?()
  }
  /// The presentation being drawn now (read when `present` runs).
  var current: Int { ticket }
  /// Just before the island's morph reveals the editor's content: still that presentation, and the gate open now.
  func mayReveal(_ t: Int) -> Bool { t == ticket && gateOpen }
  /// Inspects `url` off the main thread, then hands it to `present` only if, at that moment, it is still the newest open, no gate
  /// closed meanwhile, and private mode and the protected front are both off. Unreadable and `quietIfUnreadable`: nothing.
  func open(_ url: URL, quietIfUnreadable: Bool, present: @escaping (AEMediaInfo?) -> Void) {
    guard gateOpen else { return }
    ticket &+= 1
    let t = ticket, inspect = self.inspect, main = self.main
    background { [weak self] in
      let info = inspect(url)
      main {
        guard let self, t == self.ticket, self.gateOpen else { return }
        if info == nil && quietIfUnreadable { return }
        present(info)
      }
    }
  }
  /// An editor already open comes to the front only while the gate is open.
  func front(_ bring: () -> Void) { if gateOpen { bring() } }
}
