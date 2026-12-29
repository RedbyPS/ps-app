// Asking the person's own AI on this Mac, the rules. No windows, no sounds, no Keychain, no network and no clock here, so
// tests/assist-test.sh checks all of it with fake providers and canned model output.
//
// A provider (Apple's on device model, the person's own Claude Code or Codex, or an Anthropic or OpenAI key) answers in plain
// JSON. The features that ask: a time for the next call (AssistProviders.swift meeting), the automated email check
// (MailKindCore.swift) and voice capture's split into tasks (VoiceCapture.swift).
//
// The Settings assistant (the chat bot, Master 1.65) was here too. It was removed on 23 Dec 2026 (the developer: "Remove the AI chat bot in
// the settings menu, it just doesn't work"). Its messages from an older page are ignored (AssistProviders.swift handle).
//
// Keys: only the Keychain, never a log line, never an answer, never the page.
import Foundation

enum AssistPick: String, CaseIterable { case apple, claude, chatgpt }
enum AssistVia: String { case apple, claude, chatgpt, simple }
enum AssistHow: String { case cli, key }

/// One question to a provider. The prompt goes beside it (AssistProvider.complete).
struct AssistRequest: Equatable {
  var id: String
}

// MARK: - the words (every fixed line the person can read; the test checks them for dashes and length)

enum AssistWords {
  static let appleOldMac = "Apple's on device AI needs macOS 26 or newer."
  static let appleNotEligible = "This Mac cannot run Apple Intelligence."
  static let appleOff = "Apple Intelligence is off. Turn it on in System Settings, Apple Intelligence and Siri."
  static let appleNotReady = "Apple's AI is still getting ready on this Mac."
  static let appleUnknown = "Apple's AI is not available right now."

  static let tooSlow = "That took too long. Try again."
  static let noReply = "It did not give a usable answer. Try again."
  static let cliMissingClaude = "Claude Code is not installed on this Mac."
  static let cliMissingCodex = "Codex is not installed on this Mac."
  static let noKey = "No key is saved yet."
  static let keyRejected = "The key was not accepted. Check it and try again."
  static let offline = "I could not reach the service. Check your internet."
  static let testOK = "Works."

  static var all: [String] {
    [appleOldMac, appleNotEligible, appleOff, appleNotReady, appleUnknown, tooSlow, noReply,
      cliMissingClaude, cliMissingCodex, noKey, keyRejected, offline, testOK]
  }
}

// MARK: - one door for every log line and every line the person can read

enum AssistRedact {
  /// Replaces every known key and anything shaped like an API key, so a key never reaches a log, an answer or a note.
  static func clean(_ s: String, secrets: [String] = []) -> String {
    var out = s
    for k in secrets where k.count >= 6 { out = out.replacingOccurrences(of: k, with: "[key]") }
    if let re = try? NSRegularExpression(pattern: "(sk-[A-Za-z0-9_\\-]{6,}|sk_[A-Za-z0-9_\\-]{6,}|Bearer\\s+[A-Za-z0-9._\\-]{8,})") {
      out = re.stringByReplacingMatches(in: out, range: NSRange(out.startIndex..., in: out), withTemplate: "[key]")
    }
    return String(out.prefix(300))
  }
}

// MARK: - reading a model's answer

enum AssistCore {
  /// The first complete {...} in a text (handles ```json fences and chatter around it, braces inside strings).
  static func firstJSONObject(_ text: String) -> [String: Any]? {
    let chars = Array(text.unicodeScalars)
    var i = 0
    while i < chars.count {
      guard chars[i] == "{" else { i += 1; continue }
      var depth = 0, inStr = false, esc = false, j = i
      while j < chars.count {
        let c = chars[j]
        if inStr { if esc { esc = false } else if c == "\\" { esc = true } else if c == "\"" { inStr = false } }
        else if c == "\"" { inStr = true }
        else if c == "{" { depth += 1 }
        else if c == "}" { depth -= 1; if depth == 0 { break } }
        j += 1
      }
      if depth == 0, j < chars.count {
        var s = String.UnicodeScalarView(); s.append(contentsOf: chars[i...j])
        if let d = String(s).data(using: .utf8), let o = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any] { return o }
      }
      i += 1
    }
    return nil
  }

  /// `claude -p --output-format json` prints one result object ({"type":"result","is_error":false,"result":"..."}), or a list
  /// of events whose last "result" one counts. Returns the model's text, nil when it says error or there is no result.
  static func claudeCLIText(_ data: Data) -> String? {
    guard let any = try? JSONSerialization.jsonObject(with: data) else { return nil }
    func fromObject(_ o: [String: Any]) -> String? {
      guard (o["type"] as? String) == nil || (o["type"] as? String) == "result" else { return nil }
      if (o["is_error"] as? Bool) == true { return nil }
      if let s = o["result"] as? String, !s.isEmpty { return s }
      return nil
    }
    if let o = any as? [String: Any] { return fromObject(o) }
    if let a = any as? [Any] { for e in a.reversed() { if let o = e as? [String: Any], (o["type"] as? String) == "result" { return fromObject(o) } } }
    return nil
  }

  /// Anthropic Messages answer: the text blocks joined.
  static func anthropicText(_ data: Data) -> String? {
    guard let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any], let c = o["content"] as? [[String: Any]] else { return nil }
    let t = c.compactMap { ($0["type"] as? String) == "text" ? $0["text"] as? String : nil }.joined()
    return t.isEmpty ? nil : t
  }
  /// OpenAI chat answer: the first choice's message.
  static func openAIText(_ data: Data) -> String? {
    guard let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any], let ch = o["choices"] as? [[String: Any]],
          let m = ch.first?["message"] as? [String: Any], let t = m["content"] as? String, !t.isEmpty else { return nil }
    return t
  }
}

// MARK: - providers and the run (timeouts, fallbacks, cancel)

enum AssistFailure: Error, Equatable {
  case unavailable(String)    // a plain line: why it cannot run at all (shown)
  case failed                 // ran but gave no usable answer
  case timedOut
  case cancelled
}

/// Stops a run: a provider checks it, and a process provider kills its process.
final class AssistCancel {
  private let lock = NSLock()
  private var flag = false
  private var hooks: [() -> Void] = []
  var isCancelled: Bool { lock.lock(); defer { lock.unlock() }; return flag }
  func onCancel(_ f: @escaping () -> Void) {
    lock.lock(); let now = flag; if !now { hooks.append(f) }; lock.unlock()
    if now { f() }
  }
  func cancel() {
    lock.lock(); let already = flag; flag = true; let h = hooks; hooks = []; lock.unlock()
    if !already { h.forEach { $0() } }
  }
}

/// One way to get an answer. `complete` runs off the main thread and returns the model's text (JSON inside), or throws.
protocol AssistProvider {
  var via: AssistVia { get }
  /// How long this way may take before the run moves on (a person's own command line tool starts slower than an API).
  var budget: TimeInterval { get }
  func complete(_ r: AssistRequest, prompt: String, cancel: AssistCancel) throws -> String
}
extension AssistProvider { var budget: TimeInterval { 25 } }
/// Apple's on device model answers fast or not at all.
enum AssistBudget { static let apple: TimeInterval = 20 }

enum AssistRunner {
  /// Runs `provider` off the main thread; `done` is called ONCE, on a background queue, with the answer or the failure.
  /// A provider that never returns costs only its own thread; the answer is already sent when the time is up.
  static func attempt<Value>(_ provider: AssistProvider, _ r: AssistRequest, prompt: String, timeout: TimeInterval, cancel: AssistCancel,
                             decode: @escaping (String) -> Value?, done: @escaping (Result<Value, AssistFailure>) -> Void) {
    let lock = NSLock()
    var finished = false
    // This try's own stop switch: the person's cancel stops it, and so does its own timeout, without stopping the next try.
    let own = AssistCancel()
    cancel.onCancel { own.cancel() }
    func finish(_ res: Result<Value, AssistFailure>) {
      lock.lock(); if finished { lock.unlock(); return }; finished = true; lock.unlock()
      own.cancel()   // a late provider stops (its process is killed)
      done(res)
    }
    let q = DispatchQueue(label: "ps.assist.\(provider.via.rawValue)", qos: .userInitiated)
    q.async {
      if cancel.isCancelled { finish(.failure(.cancelled)); return }
      do {
        let text = try provider.complete(r, prompt: prompt, cancel: own)
        if cancel.isCancelled { finish(.failure(.cancelled)); return }
        if let p = decode(text) { finish(.success(p)) } else { finish(.failure(.failed)) }
      } catch let f as AssistFailure { finish(.failure(f)) }
      catch { finish(.failure(.failed)) }
    }
    DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + timeout) { finish(.failure(.timedOut)) }
  }
}
