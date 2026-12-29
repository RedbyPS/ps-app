import Foundation
// Run: bash tests/assist-test.sh. Fake providers and canned model output; nothing real is ever called.
setvbuf(stdout, nil, _IONBF, 0)
var n = 0, bad = 0
func ok(_ name: String, _ c: Bool) { n += 1; if c { print("ok - \(name)") } else { bad += 1; print("FAIL - \(name)") } }

let KEY = "sk-ant-FICTIONAL0123456789abcdefXYZ"
func req() -> AssistRequest { AssistRequest(id: "r1") }

// ---- reading a model's text
ok("plain JSON", AssistCore.firstJSONObject("{\"a\":1}") != nil)
ok("JSON inside a code fence and chatter", AssistCore.firstJSONObject("Sure!\n```json\n{\"kind\":\"none\",\"say\":\"x\"}\n```\nDone") != nil)
ok("braces inside a string do not confuse it", (AssistCore.firstJSONObject("{\"say\":\"a } b { c\",\"kind\":\"none\"}")?["kind"] as? String) == "none")
ok("no JSON: nil", AssistCore.firstJSONObject("I cannot help with that.") == nil)
ok("broken JSON: nil", AssistCore.firstJSONObject("{\"kind\": ") == nil)
ok("an earlier broken brace does not hide a later object", (AssistCore.firstJSONObject("{ oops {\"kind\":\"none\"}")?["kind"] as? String) == "none")

// ---- the CLI and API output
let cliOK = Data("{\"type\":\"result\",\"subtype\":\"success\",\"is_error\":false,\"result\":\"{\\\"kind\\\":\\\"none\\\"}\",\"total_cost_usd\":0.01}".utf8)
ok("claude CLI json: the result text", AssistCore.claudeCLIText(cliOK) == "{\"kind\":\"none\"}")
ok("claude CLI json says error: nil", AssistCore.claudeCLIText(Data("{\"type\":\"result\",\"is_error\":true,\"result\":\"boom\"}".utf8)) == nil)
ok("claude CLI list of events: the last result", AssistCore.claudeCLIText(Data("[{\"type\":\"system\"},{\"type\":\"result\",\"is_error\":false,\"result\":\"hi\"}]".utf8)) == "hi")
ok("claude CLI garbage: nil", AssistCore.claudeCLIText(Data("not json".utf8)) == nil)
ok("claude CLI empty result: nil", AssistCore.claudeCLIText(Data("{\"type\":\"result\",\"is_error\":false,\"result\":\"\"}".utf8)) == nil)
ok("anthropic answer text", AssistCore.anthropicText(Data("{\"content\":[{\"type\":\"text\",\"text\":\"A\"},{\"type\":\"text\",\"text\":\"B\"}]}".utf8)) == "AB")
ok("anthropic garbage: nil", AssistCore.anthropicText(Data("{}".utf8)) == nil)
ok("openai answer text", AssistCore.openAIText(Data("{\"choices\":[{\"message\":{\"content\":\"Z\"}}]}".utf8)) == "Z")
ok("openai garbage: nil", AssistCore.openAIText(Data("{\"choices\":[]}".utf8)) == nil)

// ---- Apple's model, when it cannot run
ok("not available: Apple Intelligence off", AssistApple.whyNot("appleIntelligenceNotEnabled").contains("System Settings"))
ok("not available: every reason has its own plain line", Set(["oldMac", "deviceNotEligible", "appleIntelligenceNotEnabled", "modelNotReady", nil].map { AssistApple.whyNot($0) }).count == 5)
ok("not available: an old Mac says macOS 26", AssistApple.whyNot("oldMac").contains("macOS 26"))

// ---- fake providers, timeouts and fallbacks
final class Fake: AssistProvider {
  var via: AssistVia
  var delay: TimeInterval
  var result: () throws -> String
  var calls = 0
  var sawCancel = false
  init(_ via: AssistVia, delay: TimeInterval = 0, _ r: @escaping () throws -> String) { self.via = via; self.delay = delay; result = r }
  func complete(_ r: AssistRequest, prompt: String, cancel: AssistCancel) throws -> String {
    calls += 1
    cancel.onCancel { self.sawCancel = true }
    if delay > 0 { Thread.sleep(forTimeInterval: delay) }
    return try result()
  }
}
let goodText = "{\"kind\":\"change\",\"settingId\":\"posture.on\",\"value\":true,\"say\":\"Turning it on.\"}"
func runIt(_ p: AssistProvider, timeout: TimeInterval = 0.4, cancel: AssistCancel = AssistCancel()) -> Result<String, AssistFailure>? {
  let sem = DispatchSemaphore(value: 0)
  var got: Result<String, AssistFailure>?; var count = 0
  AssistRunner.attempt(p, req(), prompt: "p", timeout: timeout, cancel: cancel, decode: { AssistCore.firstJSONObject($0)?["kind"] as? String }) { r in got = r; count += 1; sem.signal() }
  _ = sem.wait(timeout: .now() + 2)
  Thread.sleep(forTimeInterval: 0.05)
  if count > 1 { print("   called done \(count) times"); return nil }
  return got
}
ok("a good answer comes back once", runIt(Fake(.apple) { goodText }) == .success("change"))
ok("a provider that fails says so", runIt(Fake(.claude) { throw AssistFailure.failed }) == .failure(.failed))
ok("one that cannot run keeps its plain line", runIt(Fake(.apple) { throw AssistFailure.unavailable(AssistWords.appleOff) }) == .failure(.unavailable(AssistWords.appleOff)))
ok("an answer with no JSON is a failure", runIt(Fake(.claude) { "I think you should maybe look around." }) == .failure(.failed))
ok("an unexpected error is handled", runIt(Fake(.claude) { throw NSError(domain: "x", code: 1) }) == .failure(.failed))
let slow = Fake(.claude, delay: 1.2) { goodText }
let t0 = Date()
ok("a slow provider times out", runIt(slow, timeout: 0.3) == .failure(.timedOut))
ok("the timeout does not wait for the slow one", Date().timeIntervalSince(t0) < 1.0)
ok("a slow provider is told to stop (its process is killed)", slow.sawCancel)
let cc = AssistCancel(); cc.cancel()
let never = Fake(.apple) { goodText }
ok("a cancelled question is never asked", runIt(never, cancel: cc) == .failure(.cancelled) && never.calls == 0)
let highClaude = AssistModelProfile(model: "claude-opus-example", effort: "high")
ok("CLI gets selected model and effort", AssistCLI.claudeArgs(profile: highClaude).contains("claude-opus-example") && AssistCLI.claudeArgs(profile: highClaude).suffix(2) == ["--effort", "high"])
ok("an API key cannot be saved as model id", AssistModelProfile(model: "sk-example", effort: "extra").model == nil && AssistModelProfile(effort: "extra").effort == nil)

// ---- chain: a way that is not there hands over, a way that failed does not
let chain1 = AssistChain(parts: [Fake(.claude) { throw AssistFailure.unavailable("no cli") }, Fake(.claude) { goodText }])
ok("chain: the next way takes over when one is missing", (try? chain1.complete(req(), prompt: "p", cancel: AssistCancel())) == goodText)
let chain2 = AssistChain(parts: [Fake(.claude) { throw AssistFailure.failed }, Fake(.claude) { goodText }])
ok("chain: a way that ran and failed is not retried by the other", (try? chain2.complete(req(), prompt: "p", cancel: AssistCancel())) == nil)
let chain3 = AssistChain(parts: [Fake(.claude) { throw AssistFailure.unavailable("a") }, Fake(.claude) { throw AssistFailure.unavailable("b") }])
do { _ = try chain3.complete(req(), prompt: "p", cancel: AssistCancel()); ok("chain: all missing throws", false) } catch let f as AssistFailure { ok("chain: all missing throws the first line", f == .unavailable("a")) } catch { ok("chain", false) }

// ---- keys: the Keychain store, the request, the failures; a key is never in an answer, a note or a log
final class FakeKeys: AssistKeyStore {
  var d: [AssistPick: String] = [:]
  func read(_ p: AssistPick) -> String? { d[p] }
  @discardableResult func write(_ p: AssistPick, _ k: String) -> Bool { d[p] = k; return true }
  func remove(_ p: AssistPick) { d[p] = nil }
}
struct FakeHTTP: AssistHTTP {
  var status = 200
  var body = Data("{\"content\":[{\"type\":\"text\",\"text\":\"\(goodText.replacingOccurrences(of: "\"", with: "\\\""))\"}]}".utf8)
  var fail = false
  var seen: ((AssistHTTPRequest) -> Void)? = nil
  func post(_ r: AssistHTTPRequest, timeout: TimeInterval) throws -> (status: Int, data: Data) {
    seen?(r)
    if fail { throw NSError(domain: "net", code: -1009) }
    return (status, body)
  }
}
ok("a key: trimmed and accepted", AssistKey.clean("  \(KEY)\n") == KEY)
ok("a key: too short", AssistKey.clean("abc") == nil)
ok("a key: spaces inside", AssistKey.clean("sk-ant-aaaaaaaaaa bbbbbbbbbbbbbb") == nil)
ok("a key: odd characters", AssistKey.clean("sk-ant-aaaaaaaaaaaaaaaaaa\"; rm") == nil)
ok("a key: far too long", AssistKey.clean(String(repeating: "a", count: 500)) == nil)
let keys = FakeKeys()
let noKey = AssistKeyProvider(pick: .claude, keys: keys, http: FakeHTTP())
do { _ = try noKey.complete(req(), prompt: "p", cancel: AssistCancel()); ok("no key: throws", false) } catch let f as AssistFailure { ok("no key: unavailable with its plain line", f == .unavailable(AssistWords.noKey)) } catch { ok("no key", false) }
keys.write(.claude, KEY)
var seenReq: AssistHTTPRequest?
var h = FakeHTTP(); h.seen = { seenReq = $0 }
let withKey = AssistKeyProvider(pick: .claude, keys: keys, http: h)
ok("anthropic key: answers", (try? withKey.complete(req(), prompt: "hello prompt", cancel: AssistCancel())) == goodText)
ok("the key travels only in a header, never in the body", seenReq?.headers["x-api-key"] == KEY && !(String(data: seenReq!.body, encoding: .utf8) ?? "").contains(KEY))
ok("the request goes to Anthropic and carries only the prompt", seenReq?.url.host == "api.anthropic.com" && (String(data: seenReq!.body, encoding: .utf8) ?? "").contains("hello prompt"))
keys.write(.chatgpt, "sk-FICTIONALopenai0123456789abcdef")
var seenReq2: AssistHTTPRequest?
var h2 = FakeHTTP(body: Data("{\"choices\":[{\"message\":{\"content\":\"\(goodText.replacingOccurrences(of: "\"", with: "\\\""))\"}}]}".utf8)); h2.seen = { seenReq2 = $0 }
ok("openai key: answers", (try? AssistKeyProvider(pick: .chatgpt, keys: keys, http: h2).complete(req(), prompt: "p", cancel: AssistCancel())) == goodText)
ok("openai: key in the Authorization header only, to OpenAI", seenReq2?.headers["authorization"] == "Bearer sk-FICTIONALopenai0123456789abcdef" && seenReq2?.url.host == "api.openai.com" && !(String(data: seenReq2!.body, encoding: .utf8) ?? "").contains("FICTIONALopenai"))
do { _ = try AssistKeyProvider(pick: .claude, keys: keys, http: FakeHTTP(status: 401, body: Data("{\"error\":\"bad key \(KEY)\"}".utf8))).complete(req(), prompt: "p", cancel: AssistCancel()); ok("401 throws", false) }
catch let f as AssistFailure { ok("a rejected key: plain line that never holds the key or the server's words", f == .unavailable(AssistWords.keyRejected) && !AssistWords.keyRejected.contains(KEY)) } catch { ok("401", false) }
do { var off = FakeHTTP(); off.fail = true; _ = try AssistKeyProvider(pick: .claude, keys: keys, http: off).complete(req(), prompt: "p", cancel: AssistCancel()); ok("offline throws", false) }
catch let f as AssistFailure { ok("offline: plain line", f == .unavailable(AssistWords.offline)) } catch { ok("offline", false) }
do { _ = try AssistKeyProvider(pick: .claude, keys: keys, http: FakeHTTP(status: 500, body: Data("oops".utf8))).complete(req(), prompt: "p", cancel: AssistCancel()); ok("500 throws", false) }
catch let f as AssistFailure { ok("a server error is a plain failure", f == .failed) } catch { ok("500", false) }
keys.remove(.claude)
ok("Remove deletes the key", keys.read(.claude) == nil)
ok("redact: a known key", !AssistRedact.clean("failed with \(KEY) today", secrets: [KEY]).contains("FICTIONAL"))
ok("redact: anything shaped like a key, even unknown", !AssistRedact.clean("saw sk-proj-abc123DEF456ghi789 in text").contains("abc123"))
ok("redact: a bearer token", !AssistRedact.clean("Authorization: Bearer abcdef123456.xyz").contains("abcdef123456"))
ok("redact: ordinary text stays", AssistRedact.clean("Master link: test claude ok") == "Master link: test claude ok")
let st = AssistStatus.json([.claude: AssistProviderStatus(ready: true, how: .key, why: nil), .apple: AssistProviderStatus(ready: false, how: nil, why: "x")], pick: .claude, tested: (.claude, true, "Works."))
let stText = String(data: (try? JSONSerialization.data(withJSONObject: st)) ?? Data(), encoding: .utf8) ?? ""
ok("status shows ready or not, never a key", !stText.contains("sk-") && stText.contains("\"ready\"") && (st["pick"] as? String) == "claude")

// ---- CLI providers with a fake program runner
final class FakeExec: AssistExec {
  var present: Set<String>
  var status: Int32 = 0
  var out = Data()
  var seenArgs: [String] = [], seenStdin = Data(), ranWith = ""
  init(present: Set<String>) { self.present = present }
  func find(_ name: String) -> String? { present.contains(name) ? "/fake/\(name)" : nil }
  func run(_ exe: String, args: [String], stdin: Data, timeout: TimeInterval, cancel: AssistCancel) throws -> AssistExecResult {
    ranWith = exe; seenArgs = args; seenStdin = stdin
    return AssistExecResult(status: status, out: out)
  }
}
let logins = FakeExec(present: ["claude", "codex"])
logins.out = Data(#"{"loggedIn":false}"#.utf8)
ok("an installed but signed-out Claude does not link", !AssistCLI.hasLogin(.claude, exec: logins))
logins.out = Data(#"{"loggedIn":true}"#.utf8)
ok("Claude checks sign-in through its structured local status", AssistCLI.hasLogin(.claude, exec: logins) && logins.seenArgs == ["auth", "status", "--json"])
logins.status = 1
ok("an installed but signed-out Codex does not link", !AssistCLI.hasLogin(.chatgpt, exec: logins))
logins.status = 0
ok("Codex checks its local login before linking", AssistCLI.hasLogin(.chatgpt, exec: logins) && logins.seenArgs == ["login", "status"])
let fx = FakeExec(present: ["claude"])
fx.out = Data("{\"type\":\"result\",\"is_error\":false,\"result\":\"\(goodText.replacingOccurrences(of: "\"", with: "\\\""))\"}".utf8)
let cprov = AssistClaudeCLIProvider(exec: fx)
ok("claude CLI: answers from the JSON output", (try? cprov.complete(req(), prompt: "the prompt", cancel: AssistCancel())) == goodText)
ok("claude CLI: headless, no tools, nothing saved", fx.seenArgs.contains("-p") && fx.seenArgs.contains("--output-format") && fx.seenArgs.contains("json") && fx.seenArgs.contains("--no-session-persistence") && fx.seenArgs.contains("--strict-mcp-config") && fx.seenArgs.contains("--disable-slash-commands"))
ok("claude CLI: tools switched off with an empty list", { if let i = fx.seenArgs.firstIndex(of: "--tools") { return fx.seenArgs[i + 1] == "" } else { return false } }())
ok("claude CLI: the prompt goes on stdin, not the command line", String(data: fx.seenStdin, encoding: .utf8) == "the prompt" && !fx.seenArgs.contains("the prompt"))
fx.status = 1
ok("claude CLI: a failing exit is a failure", (try? cprov.complete(req(), prompt: "p", cancel: AssistCancel())) == nil)
fx.status = 0; fx.out = Data("garbage".utf8)
ok("claude CLI: unparseable output is a failure", (try? cprov.complete(req(), prompt: "p", cancel: AssistCancel())) == nil)
do { _ = try AssistClaudeCLIProvider(exec: FakeExec(present: [])).complete(req(), prompt: "p", cancel: AssistCancel()); ok("no claude: throws", false) } catch let f as AssistFailure { ok("not installed: the plain line", f == .unavailable(AssistWords.cliMissingClaude)) } catch { ok("x", false) }
var fileData: Data? = Data(goodText.utf8); var cleaned = 0
let cx = FakeExec(present: ["codex"])
let codex = AssistCodexCLIProvider(exec: cx, scratch: { ("/fake/out.txt", { fileData }, { cleaned += 1 }) })
ok("codex: reads the last message file", (try? codex.complete(req(), prompt: "p", cancel: AssistCancel())) == goodText && cleaned == 1)
ok("codex: non interactive, read only, nothing saved, prompt on stdin", cx.seenArgs.first == "exec" && cx.seenArgs.contains("read-only") && cx.seenArgs.contains("--ephemeral") && cx.seenArgs.last == "-" && cx.seenArgs.contains("/fake/out.txt"))
fileData = nil; cx.out = Data(goodText.utf8)
ok("codex: no file, JSON on its output is used", (try? codex.complete(req(), prompt: "p", cancel: AssistCancel())) == goodText)
fileData = nil; cx.out = Data("nothing useful".utf8)
ok("codex: nothing usable is a failure (and the scratch is cleaned)", (try? codex.complete(req(), prompt: "p", cancel: AssistCancel())) == nil && cleaned == 3)
do { _ = try AssistCodexCLIProvider(exec: FakeExec(present: []), scratch: { ("", { nil }, {}) }).complete(req(), prompt: "p", cancel: AssistCancel()); ok("no codex: throws", false) } catch let f as AssistFailure { ok("codex not installed: the plain line", f == .unavailable(AssistWords.cliMissingCodex)) } catch { ok("x", false) }

// ---- status: ready or not
ok("status: the command found is ready as cli", AssistStatus.claudeOrChatGPT(.claude, prefer: nil, cliFound: true, keySaved: false) == AssistProviderStatus(ready: true, how: .cli, why: nil))
ok("status: only a key is ready as key", AssistStatus.claudeOrChatGPT(.chatgpt, prefer: nil, cliFound: false, keySaved: true).how == .key)
ok("status: the preferred way wins when both are there", AssistStatus.claudeOrChatGPT(.claude, prefer: .key, cliFound: true, keySaved: true).how == .key)
ok("status: neither is not ready, with a plain line", { let s = AssistStatus.claudeOrChatGPT(.claude, prefer: nil, cliFound: false, keySaved: false); return !s.ready && (s.why ?? "").contains("Claude Code") }())
ok("status: the preferred way missing falls to the other", AssistStatus.claudeOrChatGPT(.claude, prefer: .key, cliFound: true, keySaved: false).how == .cli)

// ---- time budgets, the claude flags
ok("claude runs headless with no tools, a small model and our own system prompt", AssistCLI.claudeArgs.contains("-p") && AssistCLI.claudeArgs.contains("--system-prompt") && AssistCLI.claudeArgs.contains("haiku") && AssistCLI.claudeArgs.contains("--strict-mcp-config") && AssistCLI.claudeArgs.contains("--no-session-persistence"))
ok("claude reads only the empty folder's settings", { let a = AssistCLI.claudeArgs; if let i = a.firstIndex(of: "--setting-sources") { return a[i + 1] == "local" }; return false }())
ok("the prompt is never on the command line", !AssistCLI.claudeArgs.joined().contains("posture") && !AssistCLI.codexArgs(out: "/tmp/x").joined().contains("posture"))
ok("codex runs read only and saves nothing", AssistCLI.codexArgs(out: "/o").contains("read-only") && AssistCLI.codexArgs(out: "/o").contains("--ephemeral") && AssistCLI.codexArgs(out: "/o").last == "-")
let fk = FakeKeys(), fh = FakeHTTP(status: 200, body: Data())
ok("time budgets: a key 25, a command line tool 45, Apple 20", AssistKeyProvider(pick: .claude, keys: fk, http: fh).budget == 25 && AssistClaudeCLIProvider(exec: FakeExec(present: [])).budget == 45 && AssistBudget.apple == 20)
ok("the whole chain ends before the page gives up (75 s)", max(AssistClaudeCLIProvider(exec: FakeExec(present: [])).budget, AssistKeyProvider(pick: .claude, keys: fk, http: fh).budget) + AssistBudget.apple < 75)
ok("a chain takes its longest part's time", AssistChain(parts: [AssistKeyProvider(pick: .claude, keys: fk, http: fh), AssistClaudeCLIProvider(exec: FakeExec(present: []))]).budget == 45)

// ---- every fixed word: no em or en dashes, short
ok("no dashes in any fixed line", AssistWords.all.allSatisfy { !$0.contains("\u{2014}") && !$0.contains("\u{2013}") })
ok("no line still talks about the chat bot's simple version", AssistWords.all.allSatisfy { !$0.lowercased().contains("simple") && !$0.lowercased().contains("setting for that") })
ok("every fixed line is short and plain", AssistWords.all.allSatisfy { $0.count <= 140 && !$0.isEmpty })
ok("no line mentions 1Password or Signal", AssistWords.all.allSatisfy { !$0.lowercased().contains("1password") && !$0.lowercased().contains("signal") })

print("\(n - bad)/\(n) passed")
exit(bad == 0 ? 0 : 1)
