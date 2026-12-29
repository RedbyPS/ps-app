import AVFoundation
import Foundation
// Run: bash tests/audio-edit-media-test.sh. The audio editor's media path (Sources/AudioEditEngine.swift, Master 1.90) on SYNTHETIC files
// written here the way Master writes an audio only take (MPEG 4 named .m4a, fragmented, track 1 "Me" mono, track 2 "Them" stereo, AAC
// 48 kHz). Every second of "Me" is its own tone, so the order of the new file can be heard by a test. Nothing plays: playback is
// rendered offline with no sound device. Every file lives in a temporary folder that is removed at the end.
setvbuf(stdout, nil, _IOLBF, 0)
// a hang is a failure, never a stuck run
DispatchQueue.global().asyncAfter(deadline: .now() + 420) { print("FAIL - the media test took over 7 minutes"); exit(2) }
var n = 0, bad = 0
func ok(_ name: String, _ c: Bool) { n += 1; if c { print("ok - \(name)") } else { bad += 1; print("FAIL - \(name)") } }
let dir = URL(fileURLWithPath: CommandLine.arguments[1])
let fm = FileManager.default

// ---------- making synthetic takes ----------
func tone(_ k: Int) -> Double { 300 + 100 * Double(k) }         // second k of "Me": 300 Hz, 400 Hz, ...
let them = 5_000.0                                               // "Them": one quiet high tone, never one of the tones above
func pcm(_ frames: [Float], channels: Int, rate: Double, at frame: Int64) -> CMSampleBuffer {
  var asbd = AudioStreamBasicDescription(mSampleRate: rate, mFormatID: kAudioFormatLinearPCM, mFormatFlags: kAudioFormatFlagIsFloat | kAudioFormatFlagIsPacked,
                                         mBytesPerPacket: UInt32(4 * channels), mFramesPerPacket: 1, mBytesPerFrame: UInt32(4 * channels),
                                         mChannelsPerFrame: UInt32(channels), mBitsPerChannel: 32, mReserved: 0)
  var fmt: CMAudioFormatDescription?
  CMAudioFormatDescriptionCreate(allocator: nil, asbd: &asbd, layoutSize: 0, layout: nil, magicCookieSize: 0, magicCookie: nil, extensions: nil, formatDescriptionOut: &fmt)
  let bytes = frames.count * 4
  var bb: CMBlockBuffer?
  CMBlockBufferCreateWithMemoryBlock(allocator: nil, memoryBlock: nil, blockLength: bytes, blockAllocator: nil, customBlockSource: nil, offsetToData: 0,
                                     dataLength: bytes, flags: kCMBlockBufferAssureMemoryNowFlag, blockBufferOut: &bb)
  frames.withUnsafeBytes { _ = CMBlockBufferReplaceDataBytes(with: $0.baseAddress!, blockBuffer: bb!, offsetIntoDestination: 0, dataLength: bytes) }
  var sb: CMSampleBuffer?
  CMAudioSampleBufferCreateReadyWithPacketDescriptions(allocator: nil, dataBuffer: bb!, formatDescription: fmt!, sampleCount: frames.count / channels,
                                                       presentationTimeStamp: CMTime(value: frame, timescale: CMTimeScale(rate)), packetDescriptions: nil, sampleBufferOut: &sb)
  return sb!
}
/// A take like Master writes: `me` mono and/or `them` stereo tracks, `secs` long.
func makeTake(_ name: String, secs: Int, me: Bool = true, themOn: Bool = true, rate: Double = 48_000, amp: Float = 0.25) -> URL {
  let url = dir.appendingPathComponent(name)
  try? fm.removeItem(at: url)
  let w = try! AVAssetWriter(outputURL: url, fileType: .mp4)
  w.movieFragmentInterval = CMTime(seconds: 10, preferredTimescale: 600)
  var inputs: [(AVAssetWriterInput, Int)] = []
  if me { inputs.append((AVAssetWriterInput(mediaType: .audio, outputSettings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: rate, AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 64_000]), 1)) }
  if themOn { inputs.append((AVAssetWriterInput(mediaType: .audio, outputSettings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: rate, AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: 128_000]), 2)) }
  for (i, _) in inputs { i.expectsMediaDataInRealTime = false; w.add(i) }
  w.startWriting(); w.startSession(atSourceTime: .zero)
  let block = Int(rate) / 10
  let total = Int64(secs) * Int64(rate)
  var f: Int64 = 0
  // the tracks are fed side by side, a tenth of a second each in turn (the writer interleaves them and waits for the slower one)
  while f < total {
    let k = Int(min(Int64(block), total - f))
    for (input, ch) in inputs {
      while !input.isReadyForMoreMediaData { Thread.sleep(forTimeInterval: 0.001) }
      var buf = [Float](repeating: 0, count: k * ch)
      for i in 0..<k {
        let t = Double(f + Int64(i)) / rate
        let v: Float = ch == 1 ? amp * Float(sin(2 * .pi * tone(Int(t)) * t)) : 0.05 * Float(sin(2 * .pi * them * t))
        for c in 0..<ch { buf[i * ch + c] = v }
      }
      input.append(pcm(buf, channels: ch, rate: rate, at: f))
    }
    f += Int64(k)
  }
  for (input, _) in inputs { input.markAsFinished() }
  let s = DispatchSemaphore(value: 0); w.finishWriting { s.signal() }; s.wait()
  precondition(w.status == .completed, "synthetic take failed: \(String(describing: w.error))")
  return url
}

// ---------- reading back ----------
/// Decoded samples of a file, one track or all tracks mixed, mono, at `rate`.
func decode(_ url: URL, track: Int? = nil, rate: Double = 48_000) -> [Float] {
  let a = AVURLAsset(url: url)
  let tracks = a.tracks(withMediaType: .audio)
  let r = try! AVAssetReader(asset: a)
  let use = track.map { [tracks[$0]] } ?? tracks
  let o = AVAssetReaderAudioMixOutput(audioTracks: use, audioSettings: AESamples.lpcm(channels: 1, rate: rate))
  r.add(o); r.startReading()
  var out: [Float] = []
  while let sb = o.copyNextSampleBuffer() { AESamples.withFloats(sb) { out.append(contentsOf: $0) } }
  return out
}
func goertzel(_ x: ArraySlice<Float>, _ f: Double, _ rate: Double) -> Double {
  let k = 2 * cos(2 * .pi * f / rate); var s1 = 0.0, s2 = 0.0
  for v in x { let s0 = Double(v) + k * s1 - s2; s2 = s1; s1 = s0 }
  return s1 * s1 + s2 * s2 - k * s1 * s2
}
/// Which second of the original this moment of a decoded file came from (by its tone).
func secondAt(_ x: [Float], _ t: Double, rate: Double = 48_000, secs: Int = 12) -> Int {
  let c = Int(t * rate), h = Int(0.08 * rate)
  guard c - h >= 0, c + h <= x.count else { return -1 }
  let w = x[(c - h)..<(c + h)]
  return (0..<secs).max { goertzel(w, tone($0), rate) < goertzel(w, tone($1), rate) }!
}
func rms(_ x: [Float], _ t: Double, rate: Double = 48_000) -> Double {
  let c = Int(t * rate), h = Int(0.08 * rate)
  guard c - h >= 0, c + h <= x.count else { return 0 }
  return sqrt(x[(c - h)..<(c + h)].reduce(0.0) { $0 + Double($1) * Double($1) } / Double(2 * h))
}
func digest(_ u: URL) -> Data { (try? Data(contentsOf: u)) ?? Data() }
func leftovers() -> [String] { ((try? fm.contentsOfDirectory(atPath: dir.path)) ?? []).filter { $0.contains("master-saving") } }

// ---------- 1. the take ----------
let take = makeTake("2026-12-15 Design review.m4a", secs: 12)
let origBytes = digest(take)
let info = AEMedia.info(take)
ok("info: a Master style take opens, 12 s, two tracks (mono Me, stereo Them), 48 kHz",
   info.map { abs($0.duration - 12) < 0.1 && $0.tracks.map(\.channels) == [1, 2] && $0.tracks.allSatisfy { $0.sampleRate == 48_000 } } == true)
let peaks = try! AEWaveform.read(take, duration: info!.duration, cancel: AECancel())
ok("waveform: 100 buckets a second", abs(Double(peaks.mins.count) - 1200) <= 3)
ok("waveform: shows the loudness of the take", (peaks.maxs.max() ?? 0) > 0.2 && (peaks.maxs.max() ?? 0) < 0.4)
let stopEarly = AECancel(); stopEarly.cancel()
ok("waveform: cancel stops it", { do { _ = try AEWaveform.read(take, duration: 12, cancel: stopEarly); return false } catch AEError.cancelled { return true } catch { return false } }())

// ---------- 2. trim, two cuts and +6 dB, saved for real ----------
var m = AEModel(duration: info!.duration)
m.setTrimStart(1); m.setTrimEnd(11)
m.select(3, 4); m.removeSelection()
m.select(6, 7.5); m.removeSelection()
m.setGain(6)
ok("plan: three kept parts, 7.5 s", m.kept.map { [$0.start, $0.end] } == [[1, 3], [4, 6], [7.5, 11]] && abs(m.editedLength - 7.5) < 1e-9)
let dest = dir.appendingPathComponent("2026-12-15 Design review edited.m4a")
var progressSeen: [Double] = []
let saved = try? AEExport.run(original: take, info: info!, plan: m.exportPlan, to: dest, cancel: AECancel(), progress: { progressSeen.append($0) })
ok("export: saved where chosen", saved == dest && fm.fileExists(atPath: dest.path))
let out = AEMedia.info(dest)
ok("export: the new file is 7.5 s (cuts closed up)", out.map { abs($0.duration - 7.5) < 0.06 } == true)
ok("export: same tracks, channels and sample rate", out.map { $0.tracks.map(\.channels) == [1, 2] && $0.tracks.allSatisfy { $0.sampleRate == 48_000 } } == true)
ok("export: progress reached the end", progressSeen.last == 1)
ok("export: the original is untouched", digest(take) == origBytes)
ok("export: no hidden file left behind", leftovers().isEmpty)
let outMe = decode(dest, track: 0), origMe = decode(take, track: 0)
let expect: [(Double, Int)] = [(0.5, 1), (1.5, 2), (2.5, 4), (3.5, 5), (4.25, 7), (5.0, 8), (6.0, 9), (7.0, 10)]
let heard = expect.map { secondAt(outMe, $0.0) }
ok("export: the parts are in order and the removed ones are gone (heard \(heard))", heard == expect.map(\.1))
let ratio = rms(outMe, 6.0) / rms(origMe, 9.5)
ok("export: +6 dB is twice as loud (ratio \(String(format: "%.3f", ratio)))", abs(ratio - 1.995) < 0.12)
let outThem = decode(dest, track: 1)
ok("export: Them stays its own track", goertzel(outThem[48_000..<52_000], them, 48_000) > 100 * goertzel(outThem[48_000..<52_000], tone(4), 48_000))

// ---------- 3. playback agrees with the export ----------
let player = try! AEPlayer(url: take, plan: m.exportPlan, manual: true)
let played = try! player.renderOffline(from: 0, seconds: 7.4)
let mixOut = decode(dest)
let heardPlay = expect.filter { $0.0 < 7.2 }.map { secondAt(played, $0.0) }
ok("playback: the same parts in the same order as the saved file (heard \(heardPlay))", heardPlay == expect.filter { $0.0 < 7.2 }.map(\.1))
let agree = expect.filter { $0.0 < 7.2 }.map { rms(played, $0.0) / max(rms(mixOut, $0.0), 1e-9) }
ok("playback: the same loudness as the saved file (ratios \(agree.map { String(format: "%.2f", $0) }))", agree.allSatisfy { abs($0 - 1) < 0.12 })
let fromMid = try! AEPlayer(url: take, plan: m.exportPlan, manual: true).renderOffline(from: 2.0, seconds: 1.2)
ok("playback: scrubbing to 2.0 s of the new file plays the original's 4th second (across the first cut)", secondAt(fromMid, 0.5) == 4)
var quiet = m; quiet.setGain(0)
let played0 = try! AEPlayer(url: take, plan: quiet.exportPlan, manual: true).renderOffline(from: 0, seconds: 1.2)
let r0 = rms(played, 0.5) / max(rms(played0, 0.5), 1e-9)
ok("playback: the volume is applied the same way (+6 dB vs 0 dB ratio \(String(format: "%.3f", r0)))", abs(r0 - 1.995) < 0.12)

// ---------- 4. saving: never over an existing file, the original, cancel, failures ----------
// Gate 2 round 3 (fail closed): the export only ever makes a NEW file. A taken name is refused before anything is written, the one
// install is an atomic rename that never replaces (RENAME_EXCL), and a volume without it is refused. Nothing at the destination is
// ever removed. A taken name shows the round 3 draft (failExists); an unsafe volume or a name Master cannot look at shows failOther.
func fails(_ f: () throws -> URL) -> AEError? { do { _ = try f(); return nil } catch let e as AEError { return e } catch { return .failed(.other("?")) } }
let old = dir.appendingPathComponent("old.m4a")
let oldBytes = Data("an older file the person picked in the Save dialog".utf8)
try! oldBytes.write(to: old)
var renderedOld = false
let tOld = AEDest.capture(old)   // the dialog returned with a name that is taken (macOS asked to replace it)
ok("an existing target at save time: refused before anything is rendered or written",
   tOld.existed && fails { try AEExport.run(original: take, info: info!, plan: m.exportPlan, to: tOld, cancel: AECancel(), progress: { _ in renderedOld = true }) } == .failed(.exists)
   && !renderedOld && (try? Data(contentsOf: old)) == oldBytes && leftovers().isEmpty)
ok("a taken name shows the round 3 draft words, exactly",
   AEWords.failure(.exists) == "Pick a new name. Master saves edits as a new file and never replaces one that is already there. Your edits are still here.")
// a name Master cannot look at (lstat answers neither "there" nor "not there"): refused with the existing words, nothing written
let closed = dir.appendingPathComponent("closed"); try! fm.createDirectory(at: closed, withIntermediateDirectories: true)
try! fm.setAttributes([.posixPermissions: 0o000], ofItemAtPath: closed.path)
let behind = closed.appendingPathComponent("x.m4a")
ok("a name the existence check cannot look at: refused with failOther",
   AEDest.capture(behind).name == .unknown && fails { try AEExport.run(original: take, info: info!, plan: m.exportPlan, to: behind, cancel: AECancel()) } == .failed(.other("name"))
   && AEWords.failure(.other("name")) == "Master could not save the file. Your edits are still here.")
try! fm.setAttributes([.posixPermissions: 0o755], ofItemAtPath: closed.path)
ok("the original's own name is refused, the original untouched",
   fails { try AEExport.run(original: take, info: info!, plan: m.exportPlan, to: take, cancel: AECancel()) } == .failed(.original) && digest(take) == origBytes)
let keep = dir.appendingPathComponent("keep.m4a")
let c1 = AECancel()
ok("cancel mid export: cancelled", fails { try AEExport.run(original: take, info: info!, plan: m.exportPlan, to: keep, cancel: c1, progress: { if $0 > 0.2 { c1.cancel() } }) } == .cancelled)
ok("cancel mid export: no file appears, nothing left behind", !fm.fileExists(atPath: keep.path) && leftovers().isEmpty)
var broken = AEExportEnv(); broken.failAfterBuffers = 5
let fresh = dir.appendingPathComponent("never.m4a")
ok("a failure in the middle: an error, no file appears, nothing left behind",
   fails { try AEExport.run(original: take, info: info!, plan: m.exportPlan, to: fresh, cancel: AECancel(), env: broken) } == .failed(.other("test"))
   && !fm.fileExists(atPath: fresh.path) && leftovers().isEmpty)
var full = AEExportEnv(); full.freeBytes = { _ in 10_000 }
ok("a full disk: refused before anything is written", fails { try AEExport.run(original: take, info: info!, plan: m.exportPlan, to: fresh, cancel: AECancel(), env: full) } == .failed(.noSpace) && !fm.fileExists(atPath: fresh.path))
let locked = dir.appendingPathComponent("locked"); try! fm.createDirectory(at: locked, withIntermediateDirectories: true)
try! fm.setAttributes([.posixPermissions: 0o555], ofItemAtPath: locked.path)
ok("a folder Master cannot write to: no access", fails { try AEExport.run(original: take, info: info!, plan: m.exportPlan, to: locked.appendingPathComponent("x.m4a"), cancel: AECancel()) } == .failed(.noAccess))
try! fm.setAttributes([.posixPermissions: 0o755], ofItemAtPath: locked.path)
// Another process saves at the chosen new name while the export runs (from the export's own progress, so it happens mid render).
let racy = dir.appendingPathComponent("racy.m4a")
let theirs = Data("someone else saved this here during the export".utf8)
let tNew = AEDest.capture(racy)   // the dialog returned with a new name: nothing there
var wroteTheirs = false
let rNew = fails { try AEExport.run(original: take, info: info!, plan: m.exportPlan, to: tNew, cancel: AECancel(),
                                    progress: { p in if p > 0.2, !wroteTheirs { wroteTheirs = true; try! theirs.write(to: racy) } }) }
ok("a new name taken by another file during the export: refused by the no-replace rename", !tNew.existed && wroteTheirs && rNew == .failed(.exists))
ok("that file's bytes survive, nothing of ours left behind", (try? Data(contentsOf: racy)) == theirs && leftovers().isEmpty)
// A volume without the no-replace install (round 3 finding 9; since recheck 2 the install is a clone, fclonefileat). Before, Master claimed the name with an exclusive create and copied into it;
// another writer could rename its finished file over that placeholder, and when Master's copy then failed, Master unlinked THEIR file by name.
// Now there is no placeholder and no copy: such a volume is refused, and nothing at the name is ever removed.
var noExcl = AEExportEnv(); var renameAsked = 0
noExcl.publishNoReplace = { _, _, _ in renameAsked += 1; return ENOTSUP }
let shared = dir.appendingPathComponent("shared volume.m4a")
let sharedBytes = Data("another writer's finished file, renamed into this name during the export".utf8)
var renamedOver = false
let rVol = fails { try AEExport.run(original: take, info: info!, plan: m.exportPlan, to: AEDest.capture(shared), cancel: AECancel(), env: noExcl,
                                    progress: { p in if p > 0.2, !renamedOver { renamedOver = true
                                      let theirTmp = dir.appendingPathComponent("their.tmp"); try! sharedBytes.write(to: theirTmp)
                                      _ = rename(theirTmp.path, shared.path) } }) }   // the other writer renames over the name
ok("a volume without the no-replace clone: refused with the existing words", rVol == .failed(.other("volume")) && renameAsked == 1
   && AEWords.failure(.other("volume")) == "Master could not save the file. Your edits are still here.")
ok("another writer renamed over the name during the export, then Master's save failed: their file survives", renamedOver && (try? Data(contentsOf: shared)) == sharedBytes && leftovers().isEmpty)
var noExclEmpty = AEExportEnv(); noExclEmpty.publishNoReplace = { _, _, _ in EINVAL }
let plain = dir.appendingPathComponent("plain.m4a")
ok("a volume without it and no other writer: refused, no file appears (no copying fallback)",
   fails { try AEExport.run(original: take, info: info!, plan: m.exportPlan, to: plain, cancel: AECancel(), env: noExclEmpty) } == .failed(.other("volume"))
   && !fm.fileExists(atPath: plain.path) && leftovers().isEmpty)
let fresh2 = dir.appendingPathComponent("fresh2.m4a")
let rFresh = try? AEExport.run(original: take, info: info!, plan: m.exportPlan, to: AEDest.capture(fresh2), cancel: AECancel())
ok("a new name left alone: installed", rFresh == fresh2 && AEMedia.info(fresh2) != nil && leftovers().isEmpty)
ok("errors from macOS map to the right words", AEExport.map(NSError(domain: NSCocoaErrorDomain, code: NSFileWriteOutOfSpaceError)) == .noSpace
   && AEExport.map(NSError(domain: NSPOSIXErrorDomain, code: Int(EACCES))) == .noAccess
   && AEExport.map(NSError(domain: AVFoundationErrorDomain, code: AVError.diskFull.rawValue)) == .noSpace)

// ---------- 4b. Gate 2 round 4 finding 5: the export cleans up only what it made ----------
// Before, the export wrote to a sibling ".<name>.master-saving-<8 hex>.m4a" and removed that PATHNAME on every failure, even before it had
// made anything there, so another writer's file at that name was deleted. Now each export makes its own new hidden folder (mkdtemp,
// mode 0700) only once the original has opened, renders inside it, and removes only the render file its writer made (by identity)
// and then its own folder if empty. Each case has its own folder so the listings are exact.
func listing(_ f: URL) -> [String: Data] {
  var out: [String: Data] = [:]
  for name in (try? fm.subpathsOfDirectory(atPath: f.path)) ?? [] {
    var isDir: ObjCBool = false
    let p = f.appendingPathComponent(name).path
    _ = fm.fileExists(atPath: p, isDirectory: &isDir)
    out[name] = isDir.boolValue ? Data("<folder>".utf8) : ((try? Data(contentsOf: URL(fileURLWithPath: p))) ?? Data("<unreadable>".utf8))
  }
  return out
}
func caseDir(_ name: String) -> URL { let u = dir.appendingPathComponent(name); try! fm.createDirectory(at: u, withIntermediateDirectories: true); return u }
// (a) another writer's file put at the export's render pathname while it renders: their file survives, and is never installed.
let replacement = Data("another writer's file, put at the export's render pathname during the export".utf8)
func modeOf(_ u: URL) -> Int? { ((try? fm.attributesOfItem(atPath: u.path))?[.posixPermissions] as? NSNumber)?.intValue }
func devOf(_ u: URL) -> dev_t? { var st = stat(); return lstat(u.path, &st) == 0 ? st.st_dev : nil }
/// Removes what a test left in a workspace on purpose (another writer's file kept there), so the run leaves nothing behind.
func clearWorkspace(_ render: URL?) {
  guard let render else { return }
  let work = render.deletingLastPathComponent(), base = work.deletingLastPathComponent()
  try? fm.removeItem(at: work); try? fm.removeItem(at: work.appendingPathExtension("moved")); rmdir(base.path)
}
func replacedMidExport(_ folder: String, env: AEExportEnv) -> (result: AEError?, at: String?, mode: Int?, dest: URL, render: URL?) {
  let f = caseDir(folder), dest = f.appendingPathComponent("cut.m4a")
  var replacedAt: String?, workMode: Int?, render: URL?
  var e = env; e.onWork = { render = $0 }
  let r = fails { try AEExport.run(original: take, info: info!, plan: m.exportPlan, to: dest, cancel: AECancel(), env: e, progress: { _ in
    guard replacedAt == nil, let target = render else { return }
    workMode = modeOf(target.deletingLastPathComponent())
    let theirTmp = target.deletingLastPathComponent().appendingPathComponent("their.part"); try! replacement.write(to: theirTmp)
    if rename(theirTmp.path, target.path) == 0 { replacedAt = target.path }
  }) }
  return (r, replacedAt, workMode, dest, render)
}
var failMid = AEExportEnv(); failMid.failAfterBuffers = 60   // well after the first progress report (about 30 come before it)
let ra = replacedMidExport("r4 replaced, render fails", env: failMid)
ok("r4 finding 5: the render is replaced by another writer's file mid export, then the render fails (\(String(describing: ra.result)))",
   ra.at != nil && ra.result == .failed(.other("test")) && !fm.fileExists(atPath: ra.dest.path))
ok("r4 finding 5: that file survives the failed export, byte for byte", ra.at.map { (try? Data(contentsOf: URL(fileURLWithPath: $0))) == replacement } == true)
ok("r4 finding 5: the export rendered inside its own new folder, mode 0700", ra.mode == 0o700)
clearWorkspace(ra.render)
let rb = replacedMidExport("r4 replaced, render completes", env: AEExportEnv())
ok("r4 finding 5: replaced mid export and the render completes: refused (not our file), nothing installed, their file survives",
   rb.at != nil && rb.result == .failed(.other("check")) && !fm.fileExists(atPath: rb.dest.path)
   && rb.at.map { (try? Data(contentsOf: URL(fileURLWithPath: $0))) == replacement } == true)
clearWorkspace(rb.render)

// ---------- 4b2. Gate 2 round 4 recheck findings 2 and 3: a workspace outside the chosen folder, checked and installed through held folders ----------
// The workspace is a new folder macOS gives on the destination's volume (itemReplacementDirectory), never the chosen folder, with the
// export's own mkdtemp folder (0700) inside. The render opened through that held folder must be the writer's own file; the media
// check reads that open file; the rename goes from the held folder to the held destination folder; the installed name must then be
// that same file. Anything another writer puts at the work name is never removed and never installed.
let rcDir = caseDir("r4 recheck")
let rcBefore = listing(rcDir)
var seenRender: URL?
var watch = AEExportEnv(); watch.onWork = { seenRender = $0 }
let rcDest = rcDir.appendingPathComponent("ok.m4a")
func real(_ u: URL) -> String? { guard let r = realpath(u.path, nil) else { return nil }; defer { free(r) }; return String(cString: r) }
var wsMode: Int?, wsDev: dev_t?, wsReal: String?
let rcOK = try? AEExport.run(original: take, info: info!, plan: m.exportPlan, to: rcDest, cancel: AECancel(), env: watch, progress: { _ in
  if wsMode == nil, let r = seenRender { wsMode = modeOf(r.deletingLastPathComponent()); wsDev = devOf(r.deletingLastPathComponent()); wsReal = real(r.deletingLastPathComponent()) } })
ok("r4 recheck: the render is written outside the chosen folder, on its volume, in a 0700 folder of its own, and installed",
   rcOK == rcDest && wsReal != nil && real(rcDir).map { !wsReal!.hasPrefix($0 + "/") } == true
   && wsMode == 0o700 && wsDev != nil && wsDev == devOf(rcDir) && AEMedia.info(rcDest).map { abs($0.duration - 7.5) < 0.06 } == true)
ok("r4 recheck: after it, the workspace is gone and the chosen folder holds only the new file",
   seenRender.map { !fm.fileExists(atPath: $0.deletingLastPathComponent().path) && !fm.fileExists(atPath: $0.deletingLastPathComponent().deletingLastPathComponent().path) } == true
   && Set(listing(rcDir).keys) == Set(rcBefore.keys).union(["ok.m4a"]))
// (d) an entry added at the work name before the writer makes its file
let addDest = rcDir.appendingPathComponent("added.m4a")
var addEnv = AEExportEnv(); var addedAt: URL?
addEnv.onWork = { u in addedAt = u; try! replacement.write(to: u) }
let rAdd = fails { try AEExport.run(original: take, info: info!, plan: m.exportPlan, to: addDest, cancel: AECancel(), env: addEnv) }
ok("r4 recheck: an entry another writer added at the work name first: the export fails (\(String(describing: rAdd))), nothing installed, their file survives",
   rAdd != nil && !fm.fileExists(atPath: addDest.path) && addedAt.map { (try? Data(contentsOf: $0)) == replacement } == true)
clearWorkspace(addedAt)
// ---------- Gate 2 round 4 recheck 2: the install is a clone of the checked open file, and the destination is never touched after ----------
// Before, Master renamed the work entry to the chosen name, then checked the installed name and, if it was another file, renamed THAT back
// into its workspace: a sync client's newer file saved at the chosen name in between was taken out of the person's folder. Now the
// install publishes a clone of the checked open render (fclonefileat, never replacing) and nothing at the destination is touched again.
// (a) the install succeeds and the destination is replaced right after: the replacement stays at the chosen name, untouched
let newerDest = rcDir.appendingPathComponent("replaced after.m4a")
let newer = Data("a sync client's newer file, saved at the chosen name right after Master published".utf8)
var newerEnv = AEExportEnv(); var newerRender: URL?
newerEnv.onWork = { newerRender = $0 }
newerEnv.afterPublish = { let t = rcDir.appendingPathComponent(".sync-part"); try! newer.write(to: t); _ = rename(t.path, newerDest.path) }
let rNewer = fails { try AEExport.run(original: take, info: info!, plan: m.exportPlan, to: newerDest, cancel: AECancel(), env: newerEnv) }
ok("r4 recheck 2 (a): published, then the destination replaced by another writer: the export succeeds and leaves their file alone",
   rNewer == nil && (try? Data(contentsOf: newerDest)) == newer)
ok("r4 recheck 2 (a): and the workspace holds nothing of theirs (nothing was moved out of the chosen folder)",
   newerRender.map { !fm.fileExists(atPath: $0.deletingLastPathComponent().path) } == true)
clearWorkspace(newerRender)
// (b) the work entry swapped after the check: what appears at the chosen name is the checked render (the clone is of the open file)
let afterDest = rcDir.appendingPathComponent("after check.m4a")
var afterEnv = AEExportEnv(); var afterRender: URL?
afterEnv.onWork = { afterRender = $0 }
afterEnv.beforeInstall = { if let r = afterRender { let t = r.deletingLastPathComponent().appendingPathComponent("their.part"); try! replacement.write(to: t); _ = rename(t.path, r.path) } }
let rAfter = try? AEExport.run(original: take, info: info!, plan: m.exportPlan, to: afterDest, cancel: AECancel(), env: afterEnv)
ok("r4 recheck 2 (b): the work entry swapped after the check: the checked render is what appears, never their file",
   rAfter == afterDest && (try? Data(contentsOf: afterDest)) != replacement && AEMedia.info(afterDest).map { abs($0.duration - 7.5) < 0.06 } == true)
ok("r4 recheck 2 (b): and their file in the workspace is not removed (not ours)", afterRender.map { (try? Data(contentsOf: $0)) == replacement } == true)
clearWorkspace(afterRender)
// the same swap inside the publish step itself, just before the clone
let swapDest = rcDir.appendingPathComponent("swap.m4a")
var swapEnv = AEExportEnv(); var swapRender: URL?; var swapCalls = 0
swapEnv.onWork = { swapRender = $0 }
swapEnv.publishNoReplace = { src, toDir, name in
  swapCalls += 1
  if let r = swapRender { let t = r.deletingLastPathComponent().appendingPathComponent("their.part"); try! replacement.write(to: t); _ = rename(t.path, r.path) }
  return fclonefileat(src, toDir, name, 0) == 0 ? 0 : errno
}
let rSwap = try? AEExport.run(original: take, info: info!, plan: m.exportPlan, to: swapDest, cancel: AECancel(), env: swapEnv)
ok("r4 recheck 2 (b): swapped inside the publish step: still the checked render, published once",
   rSwap == swapDest && swapCalls == 1 && (try? Data(contentsOf: swapDest)) != replacement && AEMedia.info(swapDest).map { abs($0.duration - 7.5) < 0.06 } == true)
clearWorkspace(swapRender)
// (c) a taken name at publish time: failExists (A44), and their file stays as it is
let takenDest = rcDir.appendingPathComponent("taken at publish.m4a")
let takenBytes = Data("another writer saved at the chosen name before Master published".utf8)
var takenEnv = AEExportEnv()
takenEnv.beforeInstall = { try! takenBytes.write(to: takenDest) }
ok("r4 recheck 2 (c): a name taken before the publish: failExists, their file untouched",
   fails { try AEExport.run(original: take, info: info!, plan: m.exportPlan, to: takenDest, cancel: AECancel(), env: takenEnv) } == .failed(.exists)
   && (try? Data(contentsOf: takenDest)) == takenBytes
   && AEWords.failure(.exists) == "Pick a new name. Master saves edits as a new file and never replaces one that is already there. Your edits are still here.")
// (d) a volume without clones: failOther, nothing created at the destination, no fallback
let noCloneDest = rcDir.appendingPathComponent("no clone.m4a")
var noClone = AEExportEnv(); var noCloneRender: URL?
noClone.onWork = { noCloneRender = $0 }
noClone.publishNoReplace = { _, _, _ in ENOTSUP }
let noCloneBefore = listing(rcDir)
ok("r4 recheck 2 (d): no clones on the volume: failOther, nothing created at the destination, the workspace removed",
   fails { try AEExport.run(original: take, info: info!, plan: m.exportPlan, to: noCloneDest, cancel: AECancel(), env: noClone) } == .failed(.other("volume"))
   && listing(rcDir) == noCloneBefore && noCloneRender.map { !fm.fileExists(atPath: $0.deletingLastPathComponent().path) } == true)
var otherErr = AEExportEnv(); otherErr.publishNoReplace = { _, _, _ in EIO }
ok("r4 recheck 2 (d): any other publish failure: failOther, nothing created",
   fails { try AEExport.run(original: take, info: info!, plan: m.exportPlan, to: noCloneDest, cancel: AECancel(), env: otherErr) } == .failed(.other("publish \(EIO)"))
   && listing(rcDir) == noCloneBefore)
// (g) the work folder itself replaced by path between the check and the install: the install still goes through the held folder,
// so what is installed is the file that was checked, and the folder now at that path (and its file) are left alone
let dirDest = rcDir.appendingPathComponent("folder swap.m4a")
var dirEnv = AEExportEnv(); var dirRender: URL?
dirEnv.onWork = { dirRender = $0 }
dirEnv.beforeInstall = {
  guard let r = dirRender else { return }
  let w = r.deletingLastPathComponent()
  _ = rename(w.path, w.appendingPathExtension("moved").path)
  try! fm.createDirectory(at: w, withIntermediateDirectories: false); try! replacement.write(to: r)
}
let rDir = try? AEExport.run(original: take, info: info!, plan: m.exportPlan, to: dirDest, cancel: AECancel(), env: dirEnv)
ok("r4 recheck: the work folder replaced by path after the check: the checked render is what is installed",
   rDir == dirDest && AEMedia.info(dirDest).map { abs($0.duration - 7.5) < 0.06 } == true && (try? Data(contentsOf: dirDest)) != replacement)
ok("r4 recheck: and the folder now at that path, with its file, is left alone", dirRender.map { (try? Data(contentsOf: $0)) == replacement } == true)
clearWorkspace(dirRender)
// (h) no workspace on the destination's volume: refused with the existing words, no fallback into the chosen folder
let noWsDest = rcDir.appendingPathComponent("no workspace.m4a")
var noWs = AEExportEnv(); noWs.workspaceBase = { _ in throw NSError(domain: NSCocoaErrorDomain, code: NSFileWriteUnknownError) }
let noWsBefore = listing(rcDir)
ok("r4 recheck: no workspace to be had: refused with failOther, and nothing is written in the chosen folder",
   fails { try AEExport.run(original: take, info: info!, plan: m.exportPlan, to: noWsDest, cancel: AECancel(), env: noWs) } == .failed(.other("workspace"))
   && AEWords.failure(.other("workspace")) == "Master could not save the file. Your edits are still here." && listing(rcDir) == noWsBefore)
// (i) a workspace inside the chosen folder (a volume's own temporary folder when its root is chosen): refused the same way
var inside = AEExportEnv(); inside.workspaceBase = { folder in let u = folder.appendingPathComponent(".ws"); try fm.createDirectory(at: u, withIntermediateDirectories: false); return u }
ok("r4 recheck: a workspace inside the chosen folder is refused with failOther, and removed",
   fails { try AEExport.run(original: take, info: info!, plan: m.exportPlan, to: noWsDest, cancel: AECancel(), env: inside) } == .failed(.other("workspace"))
   && listing(rcDir) == noWsBefore)

// (b) files already there under what used to be the temporary name (and one shaped like a work folder) survive a failed export and a
// successful one, untouched; the export's own folder is gone after each.
let r4b = caseDir("r4 pre-existing")
let r4bDest = r4b.appendingPathComponent("cut.m4a")
for id in ["0123abcd", "deadbeef", "ffffffff"] { try! Data("a file that was here first: \(id)".utf8).write(to: r4b.appendingPathComponent(".cut.master-saving-\(id).m4a")) }
let lookAlike = r4b.appendingPathComponent(".cut.master-saving-AAAAAAAA"); try! fm.createDirectory(at: lookAlike, withIntermediateDirectories: true)
try! Data("someone else's folder with that shape".utf8).write(to: lookAlike.appendingPathComponent(AEWork.fileName))
let r4bBefore = listing(r4b)
var failEarly = AEExportEnv(); failEarly.failAfterBuffers = 5
ok("r4 finding 5: files already at the old temporary names survive a failed export, and nothing of the export is left",
   fails { try AEExport.run(original: take, info: info!, plan: m.exportPlan, to: r4bDest, cancel: AECancel(), env: failEarly) } == .failed(.other("test"))
   && listing(r4b) == r4bBefore)
let r4bOK = try? AEExport.run(original: take, info: info!, plan: m.exportPlan, to: r4bDest, cancel: AECancel())
var r4bAfter = listing(r4b); r4bAfter.removeValue(forKey: "cut.m4a")
ok("r4 finding 5: and a successful export beside them installs only the new file", r4bOK == r4bDest && AEMedia.info(r4bDest) != nil && r4bAfter == r4bBefore)
// (c) the original does not open (not audio, or gone): the export fails before any writer exists and the folder is exactly as it was.
let r4c = caseDir("r4 failed open")
for id in ["0123abcd", "9abcdef0"] { try! Data("a file that was here first: \(id)".utf8).write(to: r4c.appendingPathComponent(".cut.master-saving-\(id).m4a")) }
let notAudio = dir.appendingPathComponent("r4 not audio.m4a"); try! Data(repeating: 9, count: 4096).write(to: notAudio)
let gone = dir.appendingPathComponent("r4 gone.m4a")
let r4cBefore = listing(r4c)
ok("r4 finding 5: an original that does not open fails before the writer, and the folder is exactly as it was (nothing made, nothing deleted)",
   fails { try AEExport.run(original: notAudio, info: info!, plan: m.exportPlan, to: r4c.appendingPathComponent("cut.m4a"), cancel: AECancel()) } == .unreadable
   && fails { try AEExport.run(original: gone, info: info!, plan: m.exportPlan, to: r4c.appendingPathComponent("cut.m4a"), cancel: AECancel()) } == .unreadable
   && listing(r4c) == r4cBefore)
ok("r4 finding 5: a failed open still shows the existing words (failOther)", AEWords.failure(.other("?")) == "Master could not save the file. Your edits are still here.")

// ---------- 4c. Gate 2 round 4 finding 6: playback goes silent at once and never waits on a stalled read ----------
// The reviewer's case: the feed is inside a read of the take (a stalled recording volume) when the gate closes. Stopping used to
// wait for the feed on the calling (main) thread. Offline manual rendering only: no sound device.
let sp = try! AEPlayer(url: take, plan: m.exportPlan, manual: true)
try! sp.play(from: 0)
let stallIn = DispatchSemaphore(value: 0), stallOut = DispatchSemaphore(value: 0)
var stalledOnce = false   // feed only
sp.beforeRead = { if !stalledOnce { stalledOnce = true; stallIn.signal(); stallOut.wait() } }
DispatchQueue.global().asyncAfter(deadline: .now() + 3) { stallOut.signal() }   // the volume answers after 3 s whatever happens
let rbuf = AVAudioPCMBuffer(pcmFormat: sp.engine.manualRenderingFormat, frameCapacity: sp.engine.manualRenderingMaximumFrameCount)!
func renderRMS(_ frames: Int) -> Double {
  var sum = 0.0, count = 0
  while count < frames {
    guard (try? sp.engine.renderOffline(AVAudioFrameCount(min(4096, frames - count)), to: rbuf)) == .success, let ch = rbuf.floatChannelData else { break }
    for i in 0..<Int(rbuf.frameLength) { let v = Double(ch[0][i]); sum += v * v }
    count += Int(rbuf.frameLength)
  }
  return count > 0 ? sqrt(sum / Double(count)) : 0
}
var stalledNow = false
for _ in 0..<40 where !stalledNow { _ = renderRMS(4096); stalledNow = stallIn.wait(timeout: .now() + 0.05) == .success }   // playing uses buffers up: the feed refills and stalls
ok("r4 finding 6: the feed is stalled inside a read of the take while playing", stalledNow && sp.playing)
let tStop = Date()
sp.stop()
let tookStop = Date().timeIntervalSince(tStop)
ok("r4 finding 6: stop returns without waiting for the stalled read (\(String(format: "%.3f", tookStop)) s)", tookStop < 0.5)
ok("r4 finding 6: and playback is silent at once (nothing queued plays on)", !sp.playing && !sp.node.isPlaying && renderRMS(9600) < 1e-6)
stallOut.signal()
sp.update(m.exportPlan)   // after the feed: the read returned and the queued cleanup ran there
ok("r4 finding 6: the decoder is cleaned up on the feed once the read returns", sp.nextBuffer() == nil)
sp.beforeRead = {}
try! sp.play(from: 1)
ok("r4 finding 6: a later play opens after that cleanup and sounds", renderRMS(9600) > 0.01)
sp.stop(); sp.engine.stop()

// ---------- 4d. Gate 2 round 4 recheck finding 4: the 50 ms position timer never waits on the feed ----------
// The editor reads AEPlayer.position from a 50 ms timer on the main run loop while playing. With the feed stalled inside a read of the
// take, a tick used to wait for the feed, and the gate change queued behind it could not hide the editor until the volume answered.
// Here: the feed stalls, a timer tick on the main run loop reads the position, and the gate change queued at that tick runs at once.
let tp = try! AEPlayer(url: take, plan: m.exportPlan, manual: true)
try! tp.play(from: 2)
let tIn = DispatchSemaphore(value: 0), tOut = DispatchSemaphore(value: 0)
var tStalledOnce = false   // feed only
tp.beforeRead = { if !tStalledOnce { tStalledOnce = true; tIn.signal(); tOut.wait() } }
DispatchQueue.global().asyncAfter(deadline: .now() + 3) { tOut.signal() }   // the volume answers after 3 s whatever happens
let tbuf = AVAudioPCMBuffer(pcmFormat: tp.engine.manualRenderingFormat, frameCapacity: tp.engine.manualRenderingMaximumFrameCount)!
var tStalled = false
for _ in 0..<40 where !tStalled { _ = try? tp.engine.renderOffline(4096, to: tbuf); tStalled = tIn.wait(timeout: .now() + 0.05) == .success }
ok("r4 recheck finding 4: the feed is stalled inside a read of the take while playing", tStalled && tp.playing)
var ticks = 0, tickAt: Date?, gateAt: Date?, heads: [Double] = []
let timer = Timer(timeInterval: 0.05, repeats: true) { _ in
  ticks += 1
  if tickAt == nil {
    tickAt = Date()
    DispatchQueue.main.async { tp.stop(); gateAt = Date() }   // the gate closes right after this tick: hide, then silence
  }
  heads.append(tp.position)   // what the editor's tick reads
}
RunLoop.main.add(timer, forMode: .common)
let tLimit = Date().addingTimeInterval(5)
while gateAt == nil && Date() < tLimit { _ = RunLoop.main.run(mode: .default, before: Date().addingTimeInterval(0.01)) }
timer.invalidate()
let gateDelay: Double = { if let a = tickAt, let b = gateAt { return b.timeIntervalSince(a) }; return 99 }()
ok("r4 recheck finding 4: a timer tick reads the position without waiting, and the gate change after it runs at once (\(String(format: "%.3f", gateDelay)) s)",
   ticks >= 1 && gateDelay < 0.25 && heads.first.map { $0 >= 2 && $0 < 3 } == true)
ok("r4 recheck finding 4: the position after the stop still reads at once, from the snapshot", { let t0 = Date(); let p = tp.position; return Date().timeIntervalSince(t0) < 0.05 && p >= 2 && p < 3 }())
tOut.signal()
tp.beforeRead = {}
tp.update(m.exportPlan); tp.engine.stop()

// ---------- 5. older takes and odd files ----------
let micOnly = makeTake("mic only.m4a", secs: 4, themOn: false, rate: 44_100)
let mi = AEMedia.info(micOnly)
ok("an older mic only take at 44.1 kHz opens", mi.map { $0.tracks.map(\.channels) == [1] && $0.tracks[0].sampleRate == 44_100 } == true)
var mm = AEModel(duration: mi!.duration); mm.setTrimStart(1)
let mo = try? AEExport.run(original: micOnly, info: mi!, plan: mm.exportPlan, to: dir.appendingPathComponent("mic edited.m4a"), cancel: AECancel())
ok("and saves with one mono track at 44.1 kHz", mo.flatMap(AEMedia.info).map { $0.tracks.map(\.channels) == [1] && $0.tracks[0].sampleRate == 44_100 && abs($0.duration - 3) < 0.06 } == true)
let themOnly = makeTake("them only.m4a", secs: 3, me: false)
ok("a computer sound only take opens with its one stereo track", AEMedia.info(themOnly)?.tracks.map(\.channels) == [2])
ok("a take under a second is not offered for editing", AEMedia.info(makeTake("short.m4a", secs: 0)) == nil)
let junk = dir.appendingPathComponent("junk.m4a"); try! Data(repeating: 7, count: 4096).write(to: junk)
ok("a file that is not audio is not offered for editing", AEMedia.info(junk) == nil)

// ---------- 6. a long take ----------
let longSecs = Int(ProcessInfo.processInfo.environment["AE_LONG_SECS"] ?? "600")!
let t0 = Date()
let longTake = makeTake("long.m4a", secs: longSecs, themOn: false)
let made = Date().timeIntervalSince(t0)
let li = AEMedia.info(longTake)!
let t1 = Date()
let lp = try! AEWaveform.read(longTake, duration: li.duration, cancel: AECancel())
let readSecs = Date().timeIntervalSince(t1)
ok("long take (\(longSecs) s, made in \(Int(made)) s): waveform in \(String(format: "%.1f", readSecs)) s with bounded peaks (\(lp.mins.count))",
   lp.mins.count <= Int(li.duration * AEPeaks.bucketsPerSecond(duration: li.duration)) + 3 && readSecs < 60)
let d = li.duration
var lm = AEModel(duration: d); lm.select(d * 0.1, d * 0.2); lm.removeSelection(); lm.setTrimEnd(d * 0.95)
let t2 = Date()
let lo = try? AEExport.run(original: longTake, info: li, plan: lm.exportPlan, to: dir.appendingPathComponent("long edited.m4a"), cancel: AECancel())
ok("long take: export of a cut and a trim in \(Int(Date().timeIntervalSince(t2))) s has the right length",
   lo.flatMap(AEMedia.info).map { abs($0.duration - d * 0.85) < 0.1 } == true)

print(bad == 0 ? "\(n) of \(n) passed" : "\(bad) of \(n) FAILED")
exit(bad == 0 ? 0 : 1)
