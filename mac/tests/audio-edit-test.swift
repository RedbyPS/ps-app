import Foundation
// Run: bash tests/audio-edit-test.sh. The audio editor's rules (Sources/AudioEditCore.swift, Master 1.90). Pure values: no media, no window.
setvbuf(stdout, nil, _IOLBF, 0)
var n = 0, bad = 0
func ok(_ name: String, _ c: Bool) { n += 1; if c { print("ok - \(name)") } else { bad += 1; print("FAIL - \(name)") } }
func near(_ a: Double, _ b: Double, _ e: Double = 1e-6) -> Bool { abs(a - b) < e }
func ranges(_ m: AEModel) -> [[Double]] { m.kept.map { [$0.start, $0.end] } }

// ---------- trim ----------
var m = AEModel(duration: 100)
ok("fresh: everything kept, nothing edited", ranges(m) == [[0, 100]] && !m.edited && !m.canUndo)
m.setTrimStart(10); m.setTrimEnd(90)
ok("trim start and end", ranges(m) == [[10, 90]] && near(m.editedLength, 80) && m.edited)
ok("each trim outside a drag is one undo step", m.canUndo)
m.setTrimStart(95)
ok("trim never leaves less than a second", m.state.trimEnd - m.state.trimStart >= 1 - 1e-9)
m = AEModel(duration: 100)
m.beginDrag(); for t in stride(from: 0.0, through: 20, by: 2) { m.setTrimStart(t) }; m.endDrag()
ok("a whole drag is ONE undo step", m.state.trimStart == 20 && { var c = m; c.undo(); return c.state.trimStart == 0 && !c.canUndo }())
m.beginDrag(); m.endDrag()
ok("a drag that changed nothing adds no undo step", { var c = m; c.undo(); return !c.canUndo }())

// ---------- remove selections ----------
m = AEModel(duration: 100); m.setTrimStart(10); m.setTrimEnd(90)
m.select(30, 40); m.removeSelection()
ok("an inside selection becomes a removed part", ranges(m) == [[10, 30], [40, 90]] && near(m.editedLength, 70))
m.select(60, 70); m.removeSelection()
ok("several removed parts", ranges(m) == [[10, 30], [40, 60], [70, 90]] && near(m.editedLength, 60))
m.select(35, 65); m.removeSelection()
ok("overlapping removals merge", ranges(m) == [[10, 30], [70, 90]] && m.state.cuts.count == 1)
m.select(5, 20); m.removeSelection()
ok("a selection over the start becomes the new start", ranges(m) == [[20, 30], [70, 90]])
m.select(85, 99); m.removeSelection()
ok("a selection over the end becomes the new end", ranges(m) == [[20, 30], [70, 85]])
let before = m.state
m.select(0, 100); m.removeSelection()
ok("removing everything left is refused", m.state == before)
m.select(50, 50.01)
ok("a click (no width) is no selection", m.selection == nil)
m = AEModel(duration: 100); m.select(30, 40); m.removeSelection(); m.select(60, 70); m.removeSelection()
m.restoreCut(0)
ok("bring back one removed part", ranges(m) == [[0, 60], [70, 100]])

// ---------- undo, redo ----------
m = AEModel(duration: 100); m.select(30, 40); m.removeSelection(); m.setGain(6); m.setTrimEnd(80)
m.undo(); ok("undo the trim", ranges(m) == [[0, 30], [40, 100]] && m.state.gainDb == 6)
m.undo(); ok("undo the volume", m.state.gainDb == 0)
m.undo(); ok("undo the removal", ranges(m) == [[0, 100]] && !m.edited && !m.canUndo)
m.redo(); m.redo(); ok("redo twice", ranges(m) == [[0, 30], [40, 100]] && m.state.gainDb == 6 && m.canRedo)
m.select(50, 55); m.removeSelection(); ok("a new edit clears redo", !m.canRedo)
var deep = AEModel(duration: 1000); for i in 0..<250 { deep.setGain(i % 2 == 0 ? 1 : 2) }
var undone = 0; while deep.canUndo { deep.undo(); undone += 1 }
ok("undo is bounded (200 steps)", undone == AEModel.undoDepth)

// ---------- volume ----------
ok("volume range -12 to +12, 0 at first", AEGain.range == -12...12 && AEModel(duration: 1).state.gainDb == 0)
m = AEModel(duration: 10); m.setGain(40); ok("volume is clamped", m.state.gainDb == 12)
ok("0 dB is exactly 1", AEGain.linear(0) == 1)
ok("+6 dB about doubles, -6 dB about halves", abs(AEGain.linear(6) - 1.9953) < 1e-3 && abs(AEGain.linear(-6) - 0.5012) < 1e-3)
ok("volume words: a real minus sign", AEGain.text(0) == "0 dB" && AEGain.text(6) == "+6 dB" && AEGain.text(-6) == "\u{2212}6 dB")
ok("louder is clipped at full scale only", AEGain.apply(0.8, 2) == 1 && AEGain.apply(-0.8, 2) == -1 && AEGain.apply(0.25, 2) == 0.5)

// ---------- time mapping: what you hear is what is saved ----------
m = AEModel(duration: 100); m.setTrimStart(10); m.setTrimEnd(90); m.select(30, 40); m.removeSelection(); m.select(60, 70); m.removeSelection()
ok("original to new file time", m.editedTime(10) == 0 && m.editedTime(29.5) == 19.5 && m.editedTime(40) == 20 && m.editedTime(70) == 40)
ok("a removed moment has no place in the new file", m.editedTime(35) == nil && m.editedTime(5) == nil && m.editedTime(95) == nil)
var roundTrip = true
for e in stride(from: 0.0, to: 60, by: 0.37) { if let back = m.editedTime(m.originalTime(e)), near(back, e, 1e-9) {} else { roundTrip = false } }
ok("new file time to original and back, everywhere", roundTrip)
ok("playing jumps over removed parts", m.nextKept(35) == 40 && m.nextKept(29) == 29 && m.nextKept(5) == 10 && m.nextKept(95) == nil)
m.setHead(33); ok("scrubbing into a removed part lands after it", m.head == 40)
m.setHead(29); m.moveHead(by: 2); ok("the arrow keys step over a removed part", near(m.head, 41))
m.setHead(41); m.moveHead(by: -2); ok("and back over it", near(m.head, 29))
m.setHead(20); m.extendSelection(by: 15); ok("Shift arrow selects from the playhead, across a cut by new file time", m.selection.map { near($0.start, 20) && near($0.end, 45) } == true)
ok("the export plan is the kept list and the volume", m.exportPlan.ranges == m.kept && m.exportPlan.gainDb == 0 && near(m.exportPlan.length, 60))

// ---------- zoom ----------
m = AEModel(duration: 3600); m.setHead(1800)
m.zoom(by: 2, around: m.head); ok("zoom in halves the view around the playhead", near(m.view.length, 1800) && m.view.contains(1800))
for _ in 0..<40 { m.zoom(by: 2, around: m.head) }
ok("zoom in stops at 2 seconds", near(m.view.length, 2) && !m.canZoomIn)
for _ in 0..<40 { m.zoom(by: 0.5, around: m.head) }
ok("zoom out stops at the whole file", near(m.view.length, 3600) && m.view.start == 0 && !m.canZoomOut)
m.zoom(by: 4, around: 3599); ok("zooming at the very end stays inside the file", m.view.end <= 3600 + 1e-9 && m.view.start >= 0)
m.showAll(); ok("show all", m.view == AERange(start: 0, end: 3600))
m.zoom(by: 10, around: 600)
ok("points and times map both ways", near(m.time(atX: m.x(at: 610, width: 820), width: 820), 610))

// ---------- peaks: long takes stay small ----------
ok("peaks: 100 a second for a short take", AEPeaks.bucketsPerSecond(duration: 60) == 100)
ok("peaks: an 8 hour take stays under 2 million buckets", 8 * 3600 * AEPeaks.bucketsPerSecond(duration: 8 * 3600) <= Double(AEPeaks.maxBuckets) + 1)
var pb = AEPeakBuilder(duration: 2, sampleRate: 1000)
let ramp = (0..<2000).map { Float($0 % 100) / 100 - 0.5 }
ramp.withUnsafeBufferPointer { pb.add($0) }
let pk = pb.finish()
ok("peaks: one bucket per 10 ms", pk.mins.count == 200 && near(pk.duration, 2))
let cols = pk.columns(AERange(start: 0, end: 2), width: 20)
ok("peaks: columns hold the min and max under them", cols.count == 20 && cols.allSatisfy { $0.0 <= -0.49 && $0.1 >= 0.48 })
ok("peaks: a zoomed view draws more detail from the same buckets", pk.columns(AERange(start: 0, end: 0.1), width: 10).count == 10)

// ---------- saving ----------
let orig = URL(fileURLWithPath: "/Users/x/Movies/PS Recordings/2026-12-15 Design review.m4a")
ok("suggested name", AESave.suggestedName(for: orig) == "2026-12-15 Design review edited.m4a")
ok("the original itself is refused", AESave.isOriginal(URL(fileURLWithPath: "/Users/x/Movies/PS Recordings/./2026-12-15 Design review.m4a"), orig))
ok("another name is fine", !AESave.isOriginal(URL(fileURLWithPath: "/Users/x/Movies/PS Recordings/2026-12-15 Design review edited.m4a"), orig))
let dest = URL(fileURLWithPath: "/Users/x/Desktop/cut.m4a")
ok("r4 recheck: the export's workspace is never the chosen folder or inside it (paths compared without case)",
   AESave.isOutside("/private/var/folders/x/T/TemporaryItems/NSIRD_MASTER_a/master-export-12345678", of: "/Users/x/Desktop")
   && AESave.isOutside("/Users/x/Desktop2/w", of: "/Users/x/Desktop") && AESave.isOutside("/Users/x/w", of: "/Users/x/Desktop/")
   && !AESave.isOutside("/Users/x/Desktop", of: "/Users/x/Desktop") && !AESave.isOutside("/Users/x/Desktop/.TemporaryItems/w", of: "/Users/x/Desktop")
   && !AESave.isOutside("/Volumes/USB/.TemporaryItems/folders.501/TemporaryItems/NSIRD_MASTER_a/master-export-1", of: "/Volumes/USB")
   && !AESave.isOutside("/Users/x/desktop/w", of: "/Users/x/Desktop") && !AESave.isOutside("/Volumes/USB/w", of: "/"))
ok("always an .m4a", AESave.m4a(URL(fileURLWithPath: "/a/b")).pathExtension == "m4a" && AESave.m4a(dest) == dest)
ok("room needed grows with length", AESave.bytesNeeded(seconds: 3600, bitsPerSecond: 128_000) > 60_000_000)

// ---------- words ----------
ok("words: every editor word has no dashes", !AEWords.all.joined().contains { $0 == "\u{2013}" || $0 == "\u{2014}" })
ok("words: failures say the edits are still there", [AEFailure.noSpace, .noAccess, .other("x"), .exists].allSatisfy { AEWords.failure($0).hasSuffix("Your edits are still here.") })
ok("spoken times", AETime.spoken(724) == "12 minutes 4 seconds" && AETime.spoken(3600) == "1 hour" && AETime.text(3723) == "1:02:03" && AETime.text(4) == "0:04")

// ---------- when the editor opens by itself ----------
ok("opens: an audio take, its own file, a stop the person chose", AEOpen.auto(audioOnly: true, fileMatches: true, deliberate: true, privateOn: false, protectedFront: false))
ok("never for a video take", !AEOpen.auto(audioOnly: false, fileMatches: true, deliberate: true, privateOn: false, protectedFront: false))
ok("never after an automatic stop (Test recording, writer failure, disk stop, the gate)", !AEOpen.auto(audioOnly: true, fileMatches: true, deliberate: false, privateOn: false, protectedFront: false))
ok("never in private mode", !AEOpen.auto(audioOnly: true, fileMatches: true, deliberate: true, privateOn: true, protectedFront: false))
ok("never over a protected app", !AEOpen.auto(audioOnly: true, fileMatches: true, deliberate: true, privateOn: false, protectedFront: true))
ok("never for some other file", !AEOpen.auto(audioOnly: true, fileMatches: false, deliberate: true, privateOn: false, protectedFront: false))
ok("every saved audio take is kept for Edit later; a video take is not", AEOpen.remember(audioOnly: true, fileMatches: true) && !AEOpen.remember(audioOnly: false, fileMatches: true))

ok("words: round 3 draft for a taken name, exactly, and only for that", AEWords.failExists == "Pick a new name. Master saves edits as a new file and never replaces one that is already there. Your edits are still here." && AEWords.failure(.exists) == AEWords.failExists && AEWords.failure(.other("volume")) == AEWords.failOther && AEWords.all.contains(AEWords.failExists))
print(bad == 0 ? "\(n) of \(n) passed" : "\(bad) of \(n) FAILED")
exit(bad == 0 ? 0 : 1)
