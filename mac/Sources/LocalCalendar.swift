// This Mac's own Calendar for the Meetings panel (7 Nov 2026). The developer's meetings come from his Google calendar
// through his own server; everyone else who uses the public Master gets theirs from the Calendar app on this Mac,
// through EventKit, read only. The main page asks ({type:"localCal", op:"read", ask, session}) when it is
// not the developer's account. Every answer echoes that opaque token.
// The page puts them in that person's own encrypted vault (the calendar record, only when something changed);
// nothing else leaves the Mac. Never a note's text: notes and the location are only searched for a call link.
// macOS asks for Calendar access once, only when the person switches Meetings from your Calendar on (the page sends
// ask:true only then, G Squad); refused, the page says so in plain
// words with a button to System Settings. Never on the developer's Master (Owner.red), never in a self test copy (no prompt
// may ever reach the developer's screen from a test), never on the main thread (the read runs on its own queue).
import AppKit
import EventKit

final class LocalCalendar {
  static let shared = LocalCalendar()

  /// Sends one JSON message to the main page (main.swift sets it).
  var toMain: ((String) -> Void)?

  private let test = ProcessInfo.processInfo.environment["PS_SELFTEST"] != nil
  private let queue = DispatchQueue(label: "com.cincee.ps.localcal", qos: .utility)
  private lazy var store = EKEventStore()   // making one never asks; only requestFullAccessToEvents does
  private var scope = CalReadScope()
  private var observers: [NSObjectProtocol] = []
  private var changeTimer: DispatchWorkItem?
  private var fetchWork: DispatchWorkItem?
  private var refreshAfterFetch = false

  static let days = 8                        // today plus the next 7 days
  static let maxEvents = 200

  /// From the authenticated main page's account announcement and native lock/navigation paths.
  func accountChanged(_ value: Any?) {
    if scope.accountChanged(value) { stopNativeWork() }
  }

  func ownerChanged() {
    scope.invalidate()
    stopNativeWork()
  }

  /// From the page (main thread). op "read" (ask: may show macOS's question once), "settings" (opens the
  /// Calendars pane of Privacy & Security).
  func handle(_ msg: [String: Any]) {
    let op = msg["op"] as? String ?? ""
    if op == "settings" {
      guard !test, let u = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars") else { return }
      NSWorkspace.shared.open(u)
      return
    }
    // The Calendar switch went off (G Squad): stop watching the Calendar app, so nothing is read again until the page
    // asks after it is switched back on. macOS is never asked from here; only a read with ask:true does that.
    if op == "off" {
      if scope.turnOff(msg["session"]) { stopNativeWork() }
      return
    }
    guard op == "read" else { return }
    // An older page accepts any untagged calendar data into whichever vault is open. Finish
    // its refresh with a status only. It must use the new bridge before Master can read Calendar.
    guard let raw = msg["session"] else { reply(["status": test ? "test" : "error"], token: nil); return }
    guard let token = CalReadScope.token(raw) else { return }
    if test { reply(["status": "test"], token: token); return }
    let previous = scope.session
    guard let session = scope.activate(token) else { return }
    if previous != session { stopNativeWork() }
    if Owner.red { reply(["status": "red"], token: session.token); return }
    read(ask: msg["ask"] as? Bool == true, session: session)
  }

  private static func access(ask: Bool = false) -> CalAccessCore.Decision {
    CalAccessCore.decide(status: EKEventStore.authorizationStatus(for: .event).rawValue, ask: ask)
  }

  private func read(ask: Bool, session: CalReadScope.Session, calendarChanged: Bool = false) {
    guard scope.session == session, !Owner.red else { return }
    let d = Self.access(ask: ask)
    switch d {
    case .read:
      if calendarChanged, scope.work?.kind == .fetch { refreshAfterFetch = true; return }
      fetch(session)
    case .askMacOS:
      var requesting = session
      if !observers.isEmpty || scope.work?.kind == .fetch {
        guard let renewed = scope.permissionChanged(session) else { return }
        stopNativeWork()
        requesting = renewed
      }
      guard let request = scope.begin(.permission, in: requesting) else { return }
      masterLog("Master calendar: asking macOS for Calendar access (Meetings panel)")
      let done: (Bool, Error?) -> Void = { [weak self] _, _ in
        DispatchQueue.main.async {
          guard let self, self.scope.finish(request) else { return }
          self.read(ask: false, session: request.session)
        }
      }
      if #available(macOS 14.0, *) { store.requestFullAccessToEvents(completion: done) }
      else { store.requestAccess(to: .event, completion: done) }
    case .off, .notAsked:
      permissionLost(d, session: session)
    }
  }

  private func permissionLost(_ decision: CalAccessCore.Decision, session: CalReadScope.Session) {
    guard let status = CalAccessCore.reply(decision), let current = scope.permissionChanged(session) else { return }
    stopNativeWork()
    reply(["status": status], token: current.token)
  }

  /// Reads the events on Master's own queue and hands the answer to the page on main.
  private func fetch(_ session: CalReadScope.Session) {
    watch(session)
    guard let request = scope.begin(.fetch, in: session) else { return }
    let eventStore = store
    let work = DispatchWorkItem { [weak self] in
      guard let self else { return }
      let msg = Self.access() == .read ? Self.snapshot(eventStore) : nil
      DispatchQueue.main.async {
        guard self.scope.finish(request) else { return }
        self.fetchWork = nil
        guard !Owner.red else { self.ownerChanged(); return }
        let access = Self.access()
        guard access == .read else { self.permissionLost(access, session: session); return }
        if self.refreshAfterFetch {
          self.refreshAfterFetch = false
          self.read(ask: false, session: session)
        } else {
          self.reply(msg ?? ["status": "error"], token: session.token)
        }
      }
    }
    fetchWork = work
    queue.async(execute: work)
  }

  private static func snapshot(_ store: EKEventStore) -> [String: Any] {
    let cal = Calendar.current
    let from = cal.startOfDay(for: Date())
    let to = cal.date(byAdding: .day, value: days, to: from) ?? from.addingTimeInterval(Double(days) * 86400)
    let pred = store.predicateForEvents(withStart: from, end: to, calendars: nil)
    let list = store.events(matching: pred).filter { $0.status != .canceled }
      .sorted { $0.startDate < $1.startDate }.prefix(maxEvents)
    let events = list.map { row($0) }
    // Include calendars with no upcoming events so they can be chosen in settings.
    let cals = CalPickCore.list(store.calendars(for: .event).compactMap { calInfo($0) })
    let iso = ISO8601DateFormatter()
    let fromISO = iso.string(from: from), toISO = iso.string(from: to)
    iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return ["status": "ok", "at": iso.string(from: Date()), "from": fromISO, "to": toISO, "events": events, "cals": cals]
  }

  /// One event in the same shape as the Google copy (core/model.ts CalEvent). No notes; its calendar only by identifier, name and colour.
  /// V1.55 (Edit mode overview): the ACCOUNT it comes from (the Calendar app's account name, for example "iCloud" or a
  /// Google address), so each Meetings panel can show one account. It goes only into this person's own vault.
  static func row(_ e: EKEvent) -> [String: Any] {
    let iso = ISO8601DateFormatter()
    let start = e.startDate.map { iso.string(from: $0) }
    // A repeating event's occurrences share one identifier: the start makes each one its own.
    let id = "mac:\(e.calendarItemIdentifier)@\(start ?? "")"
    var out: [String: Any] = ["id": String(id.prefix(300)), "title": String((e.title ?? "").prefix(300)), "allDay": e.isAllDay,
                              "start": start ?? NSNull(), "end": e.endDate.map { iso.string(from: $0) } ?? NSNull()]
    out["link"] = callLink(url: e.url?.absoluteString, location: e.location, notes: e.notes) ?? NSNull()
    out["place"] = e.location.map { String($0.prefix(300)) } ?? NSNull()
    let acct: String? = e.calendar?.source?.title
    out["acct"] = acct.map { String($0.prefix(80)) } ?? NSNull()
    // The calendar it is in (identifier, title, colour), for the "which calendars" choice (CalPickCore.swift).
    out.merge(CalPickCore.eventFields(id: e.calendar?.calendarIdentifier, name: e.calendar?.title, color: e.calendar.flatMap { colorHex($0) })) { a, _ in a }
    let organizer = e.organizer?.url.absoluteString.lowercased()
    out["attendees"] = (e.attendees ?? []).prefix(60).compactMap { p -> [String: Any]? in
      let u = p.url.absoluteString
      guard u.lowercased().hasPrefix("mailto:") else { return nil }
      let email = String(u.dropFirst(7)).removingPercentEncoding ?? String(u.dropFirst(7))
      guard email.contains("@") else { return nil }
      return ["email": String(email.prefix(200)), "name": p.name.map { String($0.prefix(120)) } ?? NSNull(), "rsvp": rsvp(p.participantStatus),
              "self": p.isCurrentUser, "organizer": organizer == u.lowercased()]
    }
    return out
  }

  /// One calendar for the page's list: its identifier, name, colour and account.
  static func calInfo(_ c: EKCalendar) -> [String: Any]? {
    CalPickCore.info(id: c.calendarIdentifier, name: c.title, color: colorHex(c), acct: c.source?.title)
  }
  /// A calendar's colour as "#rrggbb" (nil when it has none that can be read).
  static func colorHex(_ c: EKCalendar) -> String? {
    guard let cg = c.cgColor, let ns = NSColor(cgColor: cg)?.usingColorSpace(.sRGB) else { return nil }
    return CalPickCore.hex(r: Double(ns.redComponent), g: Double(ns.greenComponent), b: Double(ns.blueComponent))
  }

  /// Google's words for an answer, so the meeting alerts read both copies the same way.
  static func rsvp(_ s: EKParticipantStatus) -> String {
    switch s {
    case .accepted, .completed, .delegated, .inProcess: return "accepted"
    case .declined: return "declined"
    case .tentative: return "tentative"
    default: return "needsAction"
    }
  }

  /// The call's link: the event's own URL when it is one, else the first video call link in the location or notes.
  static func callLink(url: String?, location: String?, notes: String?) -> String? {
    if let u = url, u.hasPrefix("https://") { return String(u.prefix(500)) }
    let hay = [location, notes].compactMap { $0 }.joined(separator: "\n")
    guard !hay.isEmpty, let re = try? NSRegularExpression(pattern: #"https://[A-Za-z0-9.-]*(meet\.google\.com|zoom\.us|teams\.microsoft\.com|teams\.live\.com|whereby\.com|facetime\.apple\.com|webex\.com)[^\s<>"')]*"#) else { return nil }
    let r = NSRange(hay.startIndex..., in: hay)
    guard let m = re.firstMatch(in: hay, range: r), let rr = Range(m.range, in: hay) else { return nil }
    return String(hay[rr].prefix(500))
  }

  /// Once allowed: a change in the Calendar app (a new, moved or cancelled event) reads again, 2 s after the last one.
  private func watch(_ session: CalReadScope.Session) {
    guard observers.isEmpty else { return }
    let center = NotificationCenter.default
    observers.append(center.addObserver(forName: .EKEventStoreChanged, object: store, queue: .main) { [weak self] _ in
      guard let self, self.scope.session == session, !Owner.red else { return }
      let access = Self.access()
      guard access == .read else { self.permissionLost(access, session: session); return }
      self.changeTimer?.cancel()
      let w = DispatchWorkItem { [weak self] in
        guard let self, self.scope.session == session else { return }
        self.changeTimer = nil
        self.read(ask: false, session: session, calendarChanged: true)
      }
      self.changeTimer = w
      DispatchQueue.main.asyncAfter(deadline: .now() + 2, execute: w)
    })
    observers.append(center.addObserver(forName: NSApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
      guard let self, self.scope.session == session, !Owner.red else { return }
      let access = Self.access()
      if access != .read { self.permissionLost(access, session: session) }
    })
  }

  private func stopNativeWork() {
    changeTimer?.cancel(); changeTimer = nil
    fetchWork?.cancel(); fetchWork = nil
    refreshAfterFetch = false
    observers.forEach { NotificationCenter.default.removeObserver($0) }
    observers.removeAll()
  }

  private func reply(_ m: [String: Any], token: String?) {
    var msg = m
    msg["type"] = "localCal"
    if let token { msg["session"] = token }
    guard let d = try? JSONSerialization.data(withJSONObject: msg), let j = String(data: d, encoding: .utf8) else { return }
    toMain?(j)
  }
}
