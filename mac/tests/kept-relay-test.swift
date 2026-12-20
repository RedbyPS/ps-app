// Tests for Sources/KeptRelayCore.swift (1.93 Grace). Pure values, plus a read only check of main.swift.
import Foundation

var failed = 0, passed = 0
func check(_ ok: Bool, _ name: String) { if ok { passed += 1; print("ok -", name) } else { failed += 1; print("FAIL -", name) } }
func r(_ type: String, overlay: Bool = false, main: Bool = false, unlocked: Bool = true, test: Bool = false, bytes: Int = 100, top: Bool = true) -> KeptRelayCore.Route? {
  KeptRelayCore.route(type: type, fromOverlay: overlay, fromMain: main, unlocked: unlocked, selfTest: test, bytes: bytes, mainFrame: top)
}

check(r("kept:request", overlay: true) == .toMain, "a request from the Tab list goes to the main page")
check(r("kept:reply", main: true) == .toOverlay, "a reply from the main page goes to the Tab list")
check(r("kept:request", main: true) == nil, "a request from the main page goes nowhere")
check(r("kept:reply", overlay: true) == nil, "a reply from the Tab list goes nowhere")
check(r("kept:request") == nil && r("kept:reply") == nil, "from any other page (Second Computer, Reply window): nowhere")
check(r("kept:request", overlay: true, main: true) == nil, "a sender that claims both: nowhere")
check(r("kept:request", overlay: true, unlocked: false) == nil && r("kept:reply", main: true, unlocked: false) == nil, "a locked vault: nothing passes")
check(r("kept:request", overlay: true, test: true) == nil && r("kept:reply", main: true, test: true) == nil, "a test copy: nothing passes")
check(r("kept:request", overlay: true, bytes: 64 * 1024) == .toMain && r("kept:reply", main: true, bytes: 64 * 1024) == .toOverlay, "64 KB exactly passes")
check(r("kept:request", overlay: true, bytes: 64 * 1024 + 1) == nil && r("kept:reply", main: true, bytes: 64 * 1024 + 1) == nil, "one byte more: nothing")
check(r("kept:request", overlay: true, top: false) == nil && r("kept:reply", main: true, top: false) == nil, "from a sub frame: nothing (round 2)")
check(KeptRelayCore.route(type: "kept:request", fromOverlay: true, fromMain: false, unlocked: true, selfTest: false, bytes: 1) == nil, "no frame given: nothing")
check(r("kept:other", overlay: true) == nil && r("crm:request", overlay: true) == nil, "only the two kept: types")

if let dir = ProcessInfo.processInfo.environment["PS_MAC_DIR"], let main = try? String(contentsOfFile: dir + "/Sources/main.swift", encoding: .utf8) {
  let crm = main.range(of: "case \"crm:reply\" where fromMain && vaultUnlocked && !selfTest:")
  let kept = main.range(of: "case \"kept:request\", \"kept:reply\":")
  check(crm != nil && kept != nil && crm!.lowerBound < kept!.lowerBound, "wired next to the Clients relay")
  let body = kept.map { String(main[$0.lowerBound...].prefix(600)) } ?? ""
  check(body.contains("KeptRelayCore.route(type: type, fromOverlay: fromOverlay, fromMain: message.webView === main, unlocked: vaultUnlocked,")
        && body.contains("selfTest: selfTest, bytes: text.utf8.count, mainFrame: message.frameInfo.isMainFrame)"), "main.swift passes the real sender, frame, lock state, test flag and size")
  check(body.contains("case .toMain?: sendToMain(text)") && body.contains("case .toOverlay?: sendToOverlay(text)") && body.contains("case nil: break"),
        "the text is passed on unchanged, or dropped")
  check(main.components(separatedBy: "\"kept:request\"").count == 2 && main.components(separatedBy: "\"kept:reply\"").count == 2, "no other kept: handling")
} else { check(false, "main.swift could be read (PS_MAC_DIR)") }

print("\(passed) passed, \(failed) failed")
exit(failed == 0 ? 0 : 1)
