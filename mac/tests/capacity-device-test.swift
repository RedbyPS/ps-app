// Tests for Sources/CapacityDeviceCore.swift (Master capacity, device disk). Pure values, the reader with a fake clock and
// a fake read (never the real disk), plus a read only check of main.swift.
import Foundation

var failed = 0, passed = 0
func check(_ ok: Bool, _ name: String) { if ok { passed += 1; print("ok -", name) } else { failed += 1; print("FAIL -", name) } }
func r(_ type: String = "capacity:device", overlay: Bool = false, main: Bool = false, unlocked: Bool = true, test: Bool = false, bytes: Int = 40, top: Bool = true) -> CapacityDeviceCore.Reply? {
  CapacityDeviceCore.route(type: type, fromOverlay: overlay, fromMain: main, unlocked: unlocked, selfTest: test, bytes: bytes, mainFrame: top)
}
func obj(_ s: String) -> [String: Any] { (try? JSONSerialization.jsonObject(with: Data(s.utf8))) as? [String: Any] ?? [:] }

// MARK: guards (the Kept versions relay's)
check(r(overlay: true) == .toOverlay, "a question from the Tab list is answered to the Tab list")
check(r(main: true) == .toMain, "a question from the main page is answered to the main page")
check(r() == nil, "from any other page (Second Computer, Reply window): no answer")
check(r(overlay: true, main: true) == nil, "a sender that claims both: no answer")
check(r(overlay: true, unlocked: false) == nil && r(main: true, unlocked: false) == nil, "a locked vault: no answer")
check(r(overlay: true, test: true) == nil && r(main: true, test: true) == nil, "a test copy: no answer")
check(r(overlay: true, top: false) == nil && r(main: true, top: false) == nil, "from a sub frame: no answer")
check(CapacityDeviceCore.route(type: "capacity:device", fromOverlay: true, fromMain: false, unlocked: true, selfTest: false, bytes: 1) == nil, "no frame given: no answer")
check(r(overlay: true, bytes: 256) == .toOverlay && r(overlay: true, bytes: 257) == nil, "256 bytes passes, one more does not")
check(r("capacity:device:reply", main: true) == nil && r("capacity:other", overlay: true) == nil && r("kept:request", overlay: true) == nil,
      "only the one request type (a page cannot send itself a reply)")

// MARK: reading
let t0 = Date(timeIntervalSince1970: 1_800_000_000)
let good = CapacityDeviceCore.reading(available: 5_000_000_000, total: 500_000_000_000, at: t0)
check(good == CapacityDeviceCore.Reading(available: 5_000_000_000, total: 500_000_000_000, asOf: 1_800_000_000_000), "bytes kept as bytes, asOf in milliseconds")
check(CapacityDeviceCore.reading(available: nil, total: 10, at: t0) == nil && CapacityDeviceCore.reading(available: 1, total: nil, at: t0) == nil, "a missing value: no reading")
check(CapacityDeviceCore.reading(available: 0, total: 0, at: t0) == nil, "a zero total: no reading")
check(CapacityDeviceCore.reading(available: -1, total: 10, at: t0) == nil, "negative free space: no reading")
check(CapacityDeviceCore.reading(available: 11, total: 10, at: t0) == nil, "more free than total: no reading")
check(CapacityDeviceCore.reading(available: 0, total: 10, at: t0)?.available == 0 && CapacityDeviceCore.reading(available: 10, total: 10, at: t0)?.available == 10, "0 and full are real readings")

// MARK: cache window
check(!CapacityDeviceCore.fresh(readAt: nil, ok: true, now: t0), "never read: not fresh")
check(CapacityDeviceCore.fresh(readAt: t0, ok: true, now: t0.addingTimeInterval(30 * 60 - 1)), "a good read holds just under 30 minutes")
check(!CapacityDeviceCore.fresh(readAt: t0, ok: true, now: t0.addingTimeInterval(30 * 60)), "at 30 minutes it is read again")
check(CapacityDeviceCore.fresh(readAt: t0, ok: false, now: t0.addingTimeInterval(59)) && !CapacityDeviceCore.fresh(readAt: t0, ok: false, now: t0.addingTimeInterval(60)),
      "a failed read is tried again after a minute, not sooner")
check(!CapacityDeviceCore.fresh(readAt: t0, ok: true, now: t0.addingTimeInterval(-1)), "a clock that went back: read again")

// MARK: reply shape
let rep = obj(CapacityDeviceCore.replyJSON(good))
check(Set(rep.keys) == ["type", "available", "total", "asOf"], "the answer has exactly type, available, total, asOf")
check(rep["type"] as? String == "capacity:device:reply", "the answer's type")
check((rep["available"] as? NSNumber)?.int64Value == 5_000_000_000 && (rep["total"] as? NSNumber)?.int64Value == 500_000_000_000
      && (rep["asOf"] as? NSNumber)?.doubleValue == 1_800_000_000_000, "the numbers arrive whole")
let none = obj(CapacityDeviceCore.replyJSON(nil))
check(Set(none.keys) == ["type", "available", "total", "asOf"] && none["available"] is NSNull && none["total"] is NSNull && none["asOf"] is NSNull,
      "could not say: the same three keys, all null")
check(CapacityDeviceCore.replyJSON(good).utf8.count < 160, "the answer is small")

// MARK: the reader (fake clock, fake read)
func pump() { for _ in 0..<50 { RunLoop.main.run(until: Date().addingTimeInterval(0.01)) } }
let dev = CapacityDevice()
var clock = t0, reads = 0, readMain: Bool? = nil, folders: [String] = []
var answer: (available: Int64?, total: Int?) = (4_000, 10_000)
dev.now = { clock }
dev.folder = { URL(fileURLWithPath: "/fake/Application Support") }
dev.read = { url in reads += 1; readMain = Thread.isMainThread; folders.append(url.path); return answer }
var got: [String] = [], onMain = true
let ask = { dev.request { got.append($0); onMain = onMain && Thread.isMainThread } }
ask(); ask(); ask(); pump()
check(reads == 1 && got.count == 3, "three questions while one read runs: one read, three answers")
check(readMain == false, "the read runs off the main thread")
check(onMain, "answers arrive on the main thread")
check(folders == ["/fake/Application Support"], "only the Application Support folder's volume is read")
check(obj(got[0])["available"] as? Int == 4_000 && obj(got[0])["total"] as? Int == 10_000, "the answer carries the read")
clock = t0.addingTimeInterval(29 * 60); answer = (1, 10_000); got = []; ask(); pump()
check(reads == 1 && obj(got.first ?? "")["available"] as? Int == 4_000, "inside 30 minutes: the kept answer, no new read")
clock = t0.addingTimeInterval(30 * 60); got = []; ask(); pump()
check(reads == 2 && obj(got.first ?? "")["available"] as? Int == 1, "after 30 minutes: one new read")
clock = t0.addingTimeInterval(61 * 60); answer = (nil, nil); got = []; ask(); pump()
check(reads == 3 && obj(got.first ?? "")["available"] is NSNull, "a failed read answers null, never an old number")
clock = clock.addingTimeInterval(30); got = []; ask(); pump()
check(reads == 3 && obj(got.first ?? "")["total"] is NSNull, "within a minute of a failure: no new read")
clock = clock.addingTimeInterval(31); answer = (7, 10_000); got = []; ask(); pump()
check(reads == 4 && obj(got.first ?? "")["available"] as? Int == 7, "a minute after a failure: read again")
let noFolder = CapacityDevice(); var noReads = 0
noFolder.folder = { nil }; noFolder.read = { _ in noReads += 1; return (1, 2) }
var nf = ""; noFolder.request { nf = $0 }; pump()
check(noReads == 0 && obj(nf)["available"] is NSNull, "no Application Support folder: nothing read, null answer")

// MARK: source checks
if let dir = ProcessInfo.processInfo.environment["PS_MAC_DIR"],
   let main = try? String(contentsOfFile: dir + "/Sources/main.swift", encoding: .utf8),
   let core = try? String(contentsOfFile: dir + "/Sources/CapacityDeviceCore.swift", encoding: .utf8) {
  let kept = main.range(of: "case \"kept:request\", \"kept:reply\":")
  let cap = main.range(of: "case \"capacity:device\":")
  check(kept != nil && cap != nil && kept!.lowerBound < cap!.lowerBound, "wired next to the Kept versions relay")
  let body = cap.map { String(main[$0.lowerBound...].prefix(900)) } ?? ""
  check(body.contains("CapacityDeviceCore.route(type: type, fromOverlay: fromOverlay, fromMain: message.webView === main, unlocked: vaultUnlocked,")
        && body.contains("selfTest: selfTest, bytes: text.utf8.count, mainFrame: message.frameInfo.isMainFrame)"), "main.swift passes the real sender, frame, lock state, test flag and size")
  check(body.contains("guard let self, self.vaultUnlocked, !self.selfTest else { return }"), "locked while reading: the answer is dropped")
  check(body.contains("if to == .toOverlay { self.sendToOverlay(json) } else { self.sendToMain(json) }"), "the answer goes only to the page that asked")
  check(main.components(separatedBy: "\"capacity:device\"").count == 2 && !main.contains("capacity:device:reply"), "no other capacity handling in main.swift")
  // One volume, two keys, no listing, no permission.
  check(!core.contains("mountedVolumeURLs") && !core.contains("volumeURL") && !core.contains("statfs") && !core.contains("getmntinfo")
        && !core.contains("enumerator") && !core.contains("contentsOfDirectory"), "never lists volumes or folders")
  check(core.contains(".volumeAvailableCapacityForImportantUsageKey, .volumeTotalCapacityKey") && core.contains(".applicationSupportDirectory, in: .userDomainMask"),
        "the two volume keys on Application Support")
  check(!core.contains("1Password") || core.contains("Nothing here looks at 1Password or Signal"), "1Password and Signal untouched")
  if let ent = try? String(contentsOfFile: dir + "/ps.entitlements", encoding: .utf8) {
    check(ent.components(separatedBy: "<key>").count == 4, "no new entitlement (still the three)")
  } else { check(false, "ps.entitlements could be read") }
} else { check(false, "sources could be read (PS_MAC_DIR)") }

print("\(passed) passed, \(failed) failed")
exit(failed == 0 ? 0 : 1)
