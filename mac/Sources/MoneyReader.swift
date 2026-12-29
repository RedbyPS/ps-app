import Foundation
import JavaScriptCore

// What the text means: the SAME file as the web side, core/currency.ts, run by macOS's own JavaScriptCore inside the app (build.sh bundles
// it as Resources/money.js). So the reading exists once, no page has to be awake, and there is nothing that could disagree by a digit.
// It has no page, no network and no files: a plain JSContext has none of them. One queue only.
final class MoneyReader {
  private let context: JSContext, reader: JSValue, setter: JSValue
  init?(script: String) {
    guard let c = JSContext() else { return nil }
    c.exceptionHandler = { _, _ in }   // never printed: an error's words could quote the text
    c.evaluateScript(script)
    guard let m = c.objectForKeyedSubscript("money"), let r = m.objectForKeyedSubscript("read"), r.isObject, let s = m.objectForKeyedSubscript("rates"), s.isObject else { return nil }
    context = c; reader = r; setter = s
  }
  func rates(_ json: String) -> Bool { setter.call(withArguments: [json])?.toBool() ?? false }
  func rates(_ t: MoneyTable) -> Bool { (try? JSONEncoder().encode(t)).map { rates(String(decoding: $0, as: UTF8.self)) } ?? false }
  func read(_ text: String, mine: [String], last: [String: String], turn: Bool) -> MoneySheet? {
    guard text.utf16.count <= 80, text.utf16.count > 1 else { return nil }
    let picks = last.sorted { $0.key < $1.key }.map { "\($0.key)=\($0.value)" }.joined(separator: ",")
    guard let v = reader.call(withArguments: [text, mine.joined(separator: ","), picks, turn]), v.isString, let s = v.toString() else { return nil }
    return try? JSONDecoder().decode(MoneySheet.self, from: Data(s.utf8))
  }
}
