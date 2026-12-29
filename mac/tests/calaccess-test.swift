// Offline test for Sources/CalAccessCore.swift (Master 1.72, Jan: "Calendar access is off" while it was on). Plain numbers for
// EKAuthorizationStatus (0 not decided, 1 restricted, 2 denied, 3 full access / authorized, 4 add only). No EventKit, no
// app, no permission prompt.
//   bash tests/calaccess-test.sh
import Foundation

var fails = 0, count = 0
func check(_ name: String, _ ok: Bool, _ info: String = "") { count += 1; print("\(name)=\(ok ? "ok" : "FAIL")\(info.isEmpty || ok ? "" : " (\(info))")"); if !ok { fails += 1 } }
typealias D = CalAccessCore.Decision
let decide = CalAccessCore.decide

// Full access (macOS 14 fullAccess, and authorized before it: the same number) reads, asked or not.
check("full-reads", decide(3, false) == D.read && decide(3, true) == D.read)
// Really off: denied, restricted, add only. The only ones that say "denied" (Calendar access is off, Open settings).
for raw in [1, 2, 4] {
  check("off-\(raw)", decide(raw, false) == D.off && decide(raw, true) == D.off && CalAccessCore.reply(D.off) == "denied")
}
// Jan's case: not decided (a new signature or a privacy reset) is never "off", even after Master asked once before.
check("undecided-quiet", decide(0, false) == D.notAsked && CalAccessCore.reply(D.notAsked) == "ask")
check("undecided-click-asks", decide(0, true) == D.askMacOS && CalAccessCore.reply(D.askMacOS) == nil)
// A status a newer macOS adds: never "off", and never a read that could empty the meetings.
check("unknown-quiet", decide(9, false) == D.notAsked && decide(-1, true) == D.notAsked)
check("read-no-reply", CalAccessCore.reply(D.read) == nil)
// Nothing but 1, 2 and 4 can ever say "denied".
let saysOff = (-2...12).filter { CalAccessCore.reply(decide($0, false)) == "denied" || CalAccessCore.reply(decide($0, true)) == "denied" }
check("only-real-off", saysOff == [1, 2, 4], "\(saysOff)")

let first = "5BB408E2-984E-4F74-A5CC-8635D028CE93"
let second = "DE90A43D-4E36-4193-AD04-2C5B76BE52DD"
let third = "FF9785B4-CC8A-4C05-AB9E-91E9C1A45A14"
var scope = CalReadScope()
check("opaque-token-kept-verbatim", CalReadScope.token(first) == first)
check("missing-or-invalid-token-refused", CalReadScope.token(nil) == nil && CalReadScope.token("") == nil
  && CalReadScope.token("has\nspace") == nil && CalReadScope.token(String(repeating: "a", count: 129)) == nil)
check("locked-scope-cannot-start", scope.activate(first) == nil && scope.work == nil)
check("overlay-placeholder-cannot-unlock", !scope.accountChanged("ps-overlay") && scope.account == nil)
check("first-account-opens-scope", scope.accountChanged("owner-a"))
let a = scope.activate(first)!
let permission = scope.begin(.permission, in: a)!
check("one-reader-per-token", scope.activate(first) == a && scope.begin(.fetch, in: a) == nil)
let b = scope.activate(second)!
let fetch = scope.begin(.fetch, in: b)!
check("new-token-is-current-before-old-permission-completes", b.token == second && scope.work == fetch)
check("stale-permission-cannot-release-new-reader", !scope.finish(permission) && scope.work == fetch)
check("scheduled-watch-from-old-token-cannot-start", scope.begin(.fetch, in: a) == nil)
check("stale-tagged-off-cannot-stop-new-token", !scope.turnOff(first) && scope.work == fetch)
let revoked = scope.permissionChanged(b)!
check("permission-loss-keeps-status-token-and-changes-generation", revoked != b && revoked.token == second)
check("revocation-discards-in-flight-fetch", !scope.finish(fetch) && scope.work == nil)
check("revocation-rejects-delayed-watch", scope.begin(.fetch, in: b) == nil)
let retry = scope.begin(.fetch, in: revoked)!
check("old-fetch-does-not-alter-restored-read", !scope.finish(fetch) && scope.work == retry)
check("valid-fetch-releases-only-itself", scope.finish(retry) && scope.work == nil && !scope.finish(retry))
let refreshed = scope.begin(.fetch, in: revoked)!
check("finished-fetch-cannot-release-next-fetch-for-same-token", !scope.finish(retry) && scope.work == refreshed)
check("off-clears-session-and-work", scope.turnOff(nil) && scope.session == nil && scope.work == nil)
check("off-blocks-retired-token-and-its-completion", scope.activate(second) == nil && !scope.finish(refreshed))
let c = scope.activate(third)!
let oldOwner = scope.begin(.fetch, in: c)!
check("same-owner-announcement-keeps-reader", !scope.accountChanged("owner-a") && scope.work == oldOwner)
check("owner-switch-drops-data-and-old-token", scope.accountChanged("owner-b") && scope.activate(third) == nil && !scope.finish(oldOwner))
let next = scope.activate(UUID().uuidString)!
let another = scope.begin(.permission, in: next)!
check("lock-invalidates-future-permission-completion", scope.accountChanged(nil) && !scope.finish(another) && scope.activate(UUID().uuidString) == nil)

print("calaccess: \(count - fails) of \(count) ok")
exit(fails == 0 ? 0 : 1)
