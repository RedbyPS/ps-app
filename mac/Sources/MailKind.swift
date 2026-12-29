// Master 1.89: did a person write this email, or a machine? The real world part: Apple's on device model, the person's
// connected Claude or Codex, and the bridge to the page. The rules are in MailKindCore.swift (tests/mailkind-test.sh).
//
// Nothing here runs on the main thread except taking the message. Every model call has a time limit. No window, no
// sound, no focus: nothing shows, so nothing can appear over 1Password or Signal. A test copy (PS_SELFTEST) never asks
// a model. The log never holds a sender, a subject or a word of an email: only who decided, what, and how long it took.
// Gmail and Instantly are never touched: this only reads what the page hands over and answers the page.
import Foundation

/// Apple Intelligence on this Mac, through the existing FoundationModels path (AssistProviders.swift respond).
struct MailKindAppleProvider: AssistProvider {
  var via: AssistVia { .apple }
  var budget: TimeInterval { MailKindEngine.appleTimeout }
  func complete(_ r: AssistRequest, prompt: String, cancel: AssistCancel) throws -> String {
    try AssistAppleProvider.respond(instructions: MailKindPrompt.instructions, prompt: prompt, cancel: cancel)
  }
}

/// The person's own programs, run with the mail check's extra environment values (MailKindCloud.claudeEnv).
extension AssistProcess: MailKindExec {}

final class MailKindService {
  static let shared = MailKindService()
  private let test = ProcessInfo.processInfo.environment["PS_SELFTEST"] != nil
  private let line = MailKindLine()
  private let work = DispatchQueue(label: "ps.mailkind", qos: .utility)

  /// From main.swift's message switch: the main page's check of one new email (only with the vault open). `reply` takes
  /// the answer's JSON back to that page. True when the message was a check.
  @discardableResult func handle(_ type: String, _ msg: [String: Any], reply: @escaping (String) -> Void) -> Bool {
    guard type == MailKindWire.check else { return false }
    guard let item = MailKindWire.parse(msg) else { return true }
    if test { answer(item, item.rules, .rules, reply); return true }
    work.async { [self] in
      let next = line.add(item)
      for old in next.spill { answer(old, old.rules, .rules, reply) }
      for i in next.start { run(i, reply) }
    }
    return true
  }

  private func run(_ item: MailKindItem, _ reply: @escaping (String) -> Void) {
    let pick = AssistService.shared.pick
    let steps = MailKindEngine.steps(item, pick: pick, appleReady: AssistAppleProvider.whyNot() == nil, apple: MailKindAppleProvider(),
                                     cloud: AssistService.shared.linkedProvider(pick))
    let began = Date()
    MailKindRunner.run(item, steps: steps, cancel: AssistCancel()) { [self] kind, by in
      masterLog("Master mail kind: \(by.rawValue) said \(kind.rawValue) in \(Int(Date().timeIntervalSince(began) * 1000)) ms")
      answer(item, kind, by, reply)
      work.async { [self] in for i in line.finished() { run(i, reply) } }
    }
  }

  private func answer(_ item: MailKindItem, _ kind: MailKind, _ by: MailKindBy, _ reply: @escaping (String) -> Void) {
    guard let json = MailKindWire.json(MailKindWire.result(id: item.id, kind: kind, by: by)) else { return }
    DispatchQueue.main.async { reply(json) }
  }
}
