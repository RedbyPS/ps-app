import AppKit
import WebKit

// Master 1.87 release gate (verify): the four productivity features in the Mac's Tab list (web src/core/productivity.ts,
// views/TaskViews.tsx, views/SettingsGroups.tsx, core/tablayout.ts plantoday and smartviews). PS_SELFTEST_ONLY=productivity,
// with PS_SELFTEST_RED=1 (the developer's account) and =0 (a stranger's, the public G Squad rules). FICTIONAL data, the test copy's own
// state only (no vault, no network). The main page's part (saving a choice with its 1.87 stamp, saving an Edit mode layout) is
// stood in for here exactly as the real main page answers the overlay (master.ts productivityOp, layoutOp); the stamp rule itself
// is the web unit tests' job (tests/productivity.test.ts, tests/productivity-v187-verify.test.ts).
// STATES: fresh (no choice, no layout), untouched 1.86 (no productivity key), On 1.86 (all four true, no stamp), Off 1.86 (all
// four false). Each: the list's buttons, nothing popping up, Settings > Productivity (four rows, explainer, On or Off, the demo
// closed), Edit then Add panel (the two pieces offered only while On), Map (Block task time, Add event) and a task's editor
// (Next action). OPT IN: from Off, Settings On for Plan Today and Smart views puts no button on screen, Add panel offers it, a
// real click adds it, Off removes it and its tile. WHATSNEW: an update from 1.87, 1.86 and 1.85 shows only this build's own
// approved notes (none until approved) and records this version (see the WHATSNEW part below).
// Real mouse events into the parked overlay. Pictures: prod-<red|stranger>-*.png.
extension SelfTest {
  static func productivityCheck(_ a: App, _ dir: String, _ done: @escaping () -> Void) {
    let red = ProcessInfo.processInfo.environment["PS_SELFTEST_RED"] != "0"
    let who = red ? "red" : "stranger"
    let account = "fixture-account-187"
    var r: [(String, Bool)] = []
    var notes: [String] = []
    var evn = 1870
    let keep = a.lastState
    let iso = ISO8601DateFormatter().string(from: Date())
    let ids = ["plan-today", "map-blocks", "resume-context", "smart-views"]
    func later(_ t: Double, _ f: @escaping () -> Void) { DispatchQueue.main.asyncAfter(deadline: .now() + t, execute: f) }
    func js(_ s: String, _ f: @escaping (Any?) -> Void) { a.overlay.evaluateJavaScript(s) { v, _ in f(v) } }
    func obj(_ v: Any?) -> [String: Any] { (v as? String).flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] } ?? [:] }
    func win(_ x: Double, _ y: Double) -> NSPoint {
      let v = a.overlay!
      return v.convert(NSPoint(x: x, y: v.isFlipped ? y : v.bounds.height - y), to: nil)
    }
    func send(_ t: NSEvent.EventType, _ p: NSPoint) {
      evn += 1
      if let e = NSEvent.mouseEvent(with: t, location: p, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: a.panel.windowNumber,
                                    context: nil, eventNumber: evn, clickCount: 1, pressure: t == .leftMouseUp ? 0 : 1) { a.panel.sendEvent(e) }
    }
    func centre(_ sel: String) -> String {
      "(function(){var e=document.querySelector(\(String(reflecting: sel)));if(!e)return null;e.scrollIntoView&&e.scrollIntoView({block:'nearest'});var b=e.getBoundingClientRect();return [b.left+b.width/2,b.top+b.height/2]})()"
    }
    /// A real click (mouse down, up 80 ms later) on the element's centre, into the overlay window.
    func click(_ sel: String, _ f: @escaping (Bool) -> Void) {
      js(centre(sel)) { v in
        guard let xy = v as? [NSNumber], xy.count == 2 else { notes.append("no-target:\(sel)"); f(false); return }
        a.updateClickThrough(at: NSPoint(x: xy[0].doubleValue, y: xy[1].doubleValue))
        let p = win(xy[0].doubleValue, xy[1].doubleValue)
        send(.leftMouseDown, p); later(0.08) { send(.leftMouseUp, p); later(0.45) { f(true) } }
      }
    }
    func pic(_ name: String, _ f: @escaping () -> Void) { snap(a.overlay, "\(dir)/prod-\(who)-\(name).png", f) }
    func esc(_ f: @escaping () -> Void) {
      js("(function(){var t=document.activeElement||window;var e=new KeyboardEvent('keydown',{key:'Escape',code:'Escape',bubbles:true,cancelable:true});(t.dispatchEvent?t:window).dispatchEvent(e);return true})()") { _ in later(0.6, f) }
    }

    // ---------- the test state (the main page's part, stood in for) ----------
    func edit(_ f: (inout [String: Any], inout [[String: Any]]) -> Void) {
      guard let st = a.lastState, var j = try? JSONSerialization.jsonObject(with: Data(st.utf8)) as? [String: Any], var docs = j["docs"] as? [[String: Any]] else { return }
      f(&j, &docs)
      j["docs"] = docs
      a.lastState = (try? JSONSerialization.data(withJSONObject: j)).flatMap { String(data: $0, encoding: .utf8) }
      a.pushState()
    }
    func settings(_ f: (inout [String: Any]) -> Void) {
      edit { _, docs in
        guard let i = docs.firstIndex(where: { $0["kind"] as? String == "settings" }) else { return }
        var d = docs[i]["data"] as? [String: Any] ?? [:]
        f(&d)
        docs[i]["data"] = d
      }
    }
    let allOn: [String: Any] = Dictionary(uniqueKeysWithValues: ids.map { ($0, true as Any) })
    let allOff: [String: Any] = Dictionary(uniqueKeysWithValues: ids.map { ($0, false as Any) })
    /// One account state, from the self test's fictional state. The main page always tells the overlay its account.
    func setState(_ name: String) {
      a.lastState = keep
      edit { j, docs in
        j["sleepAccount"] = account
        j["lastSync"] = iso   // a signed in account has synced: the layout is in (core/tablayout.ts layoutReady), so Edit works
        docs.removeAll { $0["kind"] as? String == "tablayout" }
        guard let i = docs.firstIndex(where: { $0["kind"] as? String == "settings" }) else { return }
        var d = docs[i]["data"] as? [String: Any] ?? [:]
        d.removeValue(forKey: "productivity"); d.removeValue(forKey: "productivitySet")
        switch name {
        case "fresh": d = ["lastResetAt": iso, "workingOn": "t3"]   // a brand new account: nothing chosen, no layout
        case "on186": d["productivity"] = allOn                     // switched On in 1.86: no 1.87 stamp
        case "off186": d["productivity"] = allOff
        default: break                                              // untouched in 1.86: no productivity key
        }
        // Setup already seen (core/welcome.ts welcomeStep): every 1.86 account has it, and a fresh account's first run
        // welcome is the existing setup menu, not one of the four features, so it is kept out of the pop up checks.
        d["welcomeDone"] = iso
        docs[i]["data"] = d
        // Every account Master 1.80 or later has seen holds its Tab layout record with the Travel mode button's first look
        // written down (views/Travel.tsx TravelFirstLook, core/travel.ts firstLook: "row" for a default layout). A fresh
        // account gets the same on its first load. Without it, the first Edit mode save would show the 1.80 Travel card.
        if name != "fresh" {
          docs.append(["id": "v186layout01", "ws": NSNull(), "kind": "tablayout", "author": NSNull(), "updatedAt": iso,
                       "data": ["pos": [String: Any](), "hidden": [String](), "at": iso, "cfg": ["travel": ["place": "row"]]]])
        }
      }
    }
    var served = a.testRaw.count
    var ops: [String] = []
    /// The main page's answer to what the overlay sent since last time (master.ts): a productivity choice is saved with the
    /// 1.87 stamp (core/productivity.ts choicePatch) and acknowledged; an Edit mode layout is saved as the record.
    func serveMain() {
      let raws = Array(a.testRaw.suffix(from: min(served, a.testRaw.count)))
      served = a.testRaw.count
      for raw in raws {
        guard let m = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any], let patch = m["patch"] as? [String: Any] else { continue }
        if let op = patch["productivityOp"] as? [String: Any], let rid = op["id"] as? String, let ch = op["choice"] as? [String: Any],
           let f = ch["id"] as? String, let on = ch["on"] as? Bool {
          let mine = op["account"] as? String == account && ids.contains(f)
          if mine {
            settings { d in
              var p = d["productivity"] as? [String: Any] ?? [:]; p[f] = on; d["productivity"] = p
              var s = d["productivitySet"] as? [String: Any] ?? [:]; s[f] = "1.87"; d["productivitySet"] = s
            }
          }
          ops.append("productivity:\(f)=\(on)")
          let ack = (try? JSONSerialization.data(withJSONObject: ["type": "productivitySaved", "id": rid, "ok": mine])).flatMap { String(data: $0, encoding: .utf8) } ?? ""
          a.sendToOverlay(ack)
        }
        if let w = patch["layoutOp"] as? [String: Any], w["op"] as? String == "put", let lid = w["id"] as? String {
          edit { _, docs in
            docs.removeAll { $0["id"] as? String == lid }
            docs.append(["id": lid, "ws": NSNull(), "kind": "tablayout", "author": NSNull(), "updatedAt": iso, "data": w["data"] ?? [:]])
          }
          ops.append("layout:\(((w["data"] as? [String: Any])?["extra"] as? [String]) ?? [])")
        }
      }
    }

    // ---------- what is on screen ----------
    /// The list is really on screen with its tasks: every "nothing there" check below needs this first, so a list that
    /// never drew (a blank page, no state) can never pass as "no button".
    func drawn(_ s: [String: Any]) -> Bool { s["ov"] as? Bool == true && (s["rows"] as? Int ?? 0) > 0 }
    let listJS = """
      (function(){var ov=document.querySelector('.tm-overlay:not(.tm-docked)');
      var vis=function(e){if(!e||e.closest('.ed-hidden'))return false;var b=e.getBoundingClientRect(),cs=getComputedStyle(e);return b.width>0&&b.height>0&&cs.visibility!=='hidden'&&cs.display!=='none'&&!!e.offsetParent};
      var btn=function(t){return [].filter.call(ov?ov.querySelectorAll('button'):[],function(b){return b.textContent.trim()===t&&vis(b)}).length};
      var pops=[].filter.call(document.querySelectorAll('[role=dialog],dialog[open],.wn-card,[class*=productivity-intro],.productivity-demo'),vis).map(function(e){return (e.getAttribute('aria-label')||String(e.className)).slice(0,50)});
      return JSON.stringify({ov:!!ov,rows:[].filter.call(ov?ov.querySelectorAll('.tm-row'):[],vis).length,plan:btn('Plan today'),views:btn('Smart views'),bar:!!(ov&&ov.querySelector('.tv-bar')&&vis(ov.querySelector('.tv-bar'))),pops:pops,
        intro:document.querySelectorAll('[class*=productivity-intro]').length,wn:!!document.querySelector('.wn-card')})})()
      """
    let settingsJS = """
      (function(){var ids=\(String(reflecting: ids.joined(separator: ",")));return JSON.stringify({open:!!document.querySelector('.gs-layer'),rows:ids.split(',').map(function(id){
        var e=document.querySelector('.gs-layer [data-set="'+id+'"]');if(!e)return {id:id,row:false};var rs=e.querySelectorAll('[role=radiogroup] [role=radio]');
        return {id:id,row:true,text:e.textContent,on:rs[0]&&rs[0].getAttribute('aria-checked'),off:rs[1]&&rs[1].getAttribute('aria-checked'),demo:!!e.querySelector('.productivity-demo-stage'),watch:!!e.querySelector('.productivity-demo-open')}})})})()
      """
    let tilesJS = "JSON.stringify({gal:!!document.querySelector('.ov-gal'),tiles:[].map.call(document.querySelectorAll('.ov-gal .ov-tile .ov-tile-n'),function(t){return t.textContent})})"
    let mapJS = "(function(){var w=document.querySelector('.sp-win');return JSON.stringify({win:!!w,day:!!(w&&[].some.call(w.querySelectorAll('.tabs .tab'),function(t){return t.textContent==='Day'&&t.getAttribute('aria-selected')==='true'})),block:!!w&&w.textContent.indexOf('Block task time')>=0,event:!!w&&w.textContent.indexOf('Add event')>=0})})()"
    let editorJS = "(function(){var e=document.querySelector('.tm-overlay:not(.tm-docked) .tm-editor');return JSON.stringify({open:!!e,next:!!e&&e.textContent.indexOf('Next action')>=0,source:!!e&&e.textContent.indexOf('Source link')>=0})})()"
    let explain = [
      "plan-today": ["Plan Today compares the time estimates", "Edit, then Add panel, then Plan Today", "For example, with 3 hours left"],
      "map-blocks": ["Map time blocks lets you put task time", "choose Block task time or Add event", "For example, block 10:00 to 11:30"],
      "resume-context": ["Resume with Context keeps a short next step", "fill in Next action", "For example, before lunch"],
      "smart-views": ["Pinned smart views saves task filters", "Edit, then Add panel, then Smart views", "For example, pin a view of Priority 1"],
    ]

    // ---------- the steps, one after another ----------
    var steps: [(@escaping () -> Void) -> Void] = []
    func step(_ f: @escaping (@escaping () -> Void) -> Void) { steps.append(f) }
    func run(_ i: Int) { if i >= steps.count { finish(); return }; let s = steps[i]; s({ later(0.2) { run(i + 1) } }) }

    func openSettings(_ f: @escaping () -> Void) {
      js("window.__psOpenSettings && window.__psOpenSettings('productivity')") { _ in later(1.4, f) }
    }
    func closeSettings(_ f: @escaping () -> Void) {
      esc { js("!!document.querySelector('.gs-layer')") { v in if (v as? Bool) == true { esc { later(0.6, f) } } else { later(0.4, f) } } }
    }
    func gallery(_ f: @escaping ([String]) -> Void) {
      click(".tm-overlay:not(.tm-docked) .ed-corner .ed-btn") { _ in
        later(0.8) {
          click(".ov-bar .ov-add") { _ in
            later(0.6) { js(tilesJS) { v in f((obj(v)["tiles"] as? [String]) ?? []) } }
          }
        }
      }
    }
    func leaveEdit(_ f: @escaping () -> Void) {
      // Done, then make sure the overview really closed (it glides home first): a click during the glide can miss.
      func done(_ tries: Int) {
        click(".ov-bar .ed-done") { _ in
          later(0.9) {
            js("!!document.querySelector('.ov-bar')") { v in
              if (v as? Bool) == true && tries < 3 { done(tries + 1) } else { a.showOverlay(); later(1.0, f) }
            }
          }
        }
      }
      js("(function(){var b=document.querySelector('.ov-gal .ov-gal-head .ed-btn');if(b)b.click();return true})()") { _ in later(0.6) { done(1) } }
    }

    for st in ["fresh", "untouched", "on186", "off186"] {
      let on = st == "on186"
      step { next in
        setState(st)
        later(2.2) {
          js(listJS) { v in
            let s = obj(v)
            r.append(("\(st)-list-drawn-with-tasks", drawn(s)))
            r.append(("\(st)-plan-button-\(on ? "shown" : "hidden")", drawn(s) && (s["plan"] as? Int ?? -1) == (on ? 1 : 0)))
            r.append(("\(st)-views-button-\(on ? "shown" : "hidden")", drawn(s) && (s["views"] as? Int ?? -1) == (on ? 1 : 0)))
            r.append(("\(st)-nothing-pops-up", drawn(s) && (s["pops"] as? [String] ?? ["?"]).isEmpty && (s["intro"] as? Int ?? 1) == 0))
            notes.append("\(st).list=\(s["plan"] ?? "nil")/\(s["views"] ?? "nil")/pops=\(s["pops"] ?? "nil")")
            pic("\(st)-list", next)
          }
        }
      }
      step { next in
        openSettings {
          js(settingsJS) { v in
            let s = obj(v), rows = s["rows"] as? [[String: Any]] ?? []
            r.append(("\(st)-settings-four-rows", rows.count == 4 && rows.allSatisfy { $0["row"] as? Bool == true }))
            r.append(("\(st)-settings-explainers", rows.allSatisfy { row in
              let t = row["text"] as? String ?? "", id = row["id"] as? String ?? ""
              return (explain[id] ?? ["?"]).allSatisfy { t.contains($0) } && t.contains("When off.") && t.contains("Watch how it works")
            }))
            r.append(("\(st)-settings-\(on ? "on" : "off")", rows.allSatisfy { ($0["on"] as? String) == (on ? "true" : "false") && ($0["off"] as? String) == (on ? "false" : "true") }))
            r.append(("\(st)-demo-closed", rows.allSatisfy { $0["demo"] as? Bool == false && $0["watch"] as? Bool == true }))
            pic("\(st)-settings") { closeSettings(next) }
          }
        }
      }
      step { next in
        gallery { tiles in
          r.append(("\(st)-gallery-has-tiles", tiles.count > 10))
          r.append(("\(st)-gallery-plan-\(on ? "offered" : "absent")", tiles.count > 10 && tiles.contains("Plan Today") == on))
          r.append(("\(st)-gallery-views-\(on ? "offered" : "absent")", tiles.count > 10 && tiles.contains("Smart views") == on))
          notes.append("\(st).tiles=\(tiles.count)")
          pic("\(st)-gallery") { leaveEdit(next) }
        }
      }
      step { next in
        click(".tm-overlay:not(.tm-docked) .sp-pill") { _ in
          later(1.5) {
            js("(function(){var b=[].filter.call(document.querySelectorAll('.sp-win .tabs .tab'),function(x){return x.textContent==='Day'})[0];if(b)b.classList.add('pv-day');return !!b})()") { _ in
              click(".sp-win .tabs .tab.pv-day") { _ in
                later(1.0) {
                  js(mapJS) { v in
                    let s = obj(v)
                    r.append(("\(st)-map-day-open", s["win"] as? Bool == true && s["day"] as? Bool == true))
                    r.append(("\(st)-map-block-time-\(on ? "shown" : "hidden")", s["win"] as? Bool == true && s["day"] as? Bool == true && (s["block"] as? Bool) == on))
                    r.append(("\(st)-map-add-event-\(on ? "shown" : "hidden")", s["win"] as? Bool == true && s["day"] as? Bool == true && (s["event"] as? Bool) == on))
                    pic("\(st)-map") { a.escKey(); later(1.2) { a.showOverlay(); later(1.0, next) } }
                  }
                }
              }
            }
          }
        }
      }
      step { next in
        click(".tm-overlay:not(.tm-docked) .tm-row[data-id=\"t4\"] .tm-edit") { _ in
          later(0.8) {
            js(editorJS) { v in
              let s = obj(v)
              r.append(("\(st)-editor-open", s["open"] as? Bool == true))
              r.append(("\(st)-editor-next-action-\(on ? "shown" : "hidden")", s["open"] as? Bool == true && (s["next"] as? Bool) == on && (s["source"] as? Bool) == on))
              pic("\(st)-editor") {
                js("(function(){var i=document.querySelector('.tm-editor input');if(i)i.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));return true})()") { _ in
                  later(0.6) { a.showOverlay(); later(0.8, next) }
                }
              }
            }
          }
        }
      }
    }

    // ---------- OPT IN (1.87): from Off, each button feature ----------
    for (fid, label, tile) in [("plan-today", "Plan today", "Plan Today"), ("smart-views", "Smart views", "Smart views")] {
      let k = fid == "plan-today" ? "plan" : "views", other = fid == "plan-today" ? "Smart views" : "Plan Today"
      step { next in
        if fid == "plan-today" { setState("off186") }
        later(1.6) {
          openSettings {
            served = a.testRaw.count
            click(".gs-layer [data-set=\"\(fid)\"] [role=radiogroup] [role=radio]:nth-child(1)") { okc in
              later(0.5) {
                serveMain()
                later(1.0) {
                  js(settingsJS) { v in
                    let row = ((obj(v)["rows"] as? [[String: Any]]) ?? []).first { $0["id"] as? String == fid } ?? [:]
                    r.append(("optin-\(k)-settings-click-saves", okc && ops.contains("productivity:\(fid)=true")))
                    r.append(("optin-\(k)-settings-shows-on", row["on"] as? String == "true"))
                    pic("optin-\(k)-settings-on") {
                      closeSettings {
                        js(listJS) { v in
                          let s = obj(v)
                          r.append(("optin-\(k)-on-puts-no-button", drawn(s) && (s[k] as? Int ?? -1) == 0))
                          r.append(("optin-\(k)-nothing-pops-up", drawn(s) && (s["pops"] as? [String] ?? ["?"]).isEmpty))
                          pic("optin-\(k)-on-list", next)
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
      step { next in
        gallery { tiles in
          r.append(("optin-\(k)-gallery-offers-it", tiles.contains(tile)))
          if fid == "plan-today" { r.append(("optin-plan-gallery-not-views-yet", tiles.count > 10 && !tiles.contains(other))) }
          pic("optin-\(k)-gallery") {
            served = a.testRaw.count
            js("(function(){var t=[].filter.call(document.querySelectorAll('.ov-gal .ov-tile'),function(x){return x.querySelector('.ov-tile-n').textContent===\(String(reflecting: tile))})[0];if(t)t.classList.add('pv-add');return !!t})()") { _ in
              click(".ov-gal .ov-tile.pv-add") { added in
                later(0.8) {
                  serveMain()
                  js(listJS) { v in
                    r.append(("optin-\(k)-add-draws-it", added && (obj(v)[k] as? Int ?? 0) >= 1))
                    pic("optin-\(k)-added-edit") { leaveEdit(next) }
                  }
                }
              }
            }
          }
        }
      }
      step { next in
        serveMain()
        later(0.6) {
          js(listJS) { v in
            let s = obj(v)
            r.append(("optin-\(k)-button-after-done", (s[k] as? Int ?? 0) == 1))
            notes.append("optin.\(k).ops=\(ops.suffix(3))")
            pic("optin-\(k)-added-list", next)
          }
        }
      }
    }
    for (fid, label, tile) in [("plan-today", "Plan today", "Plan Today"), ("smart-views", "Smart views", "Smart views")] {
      let k = fid == "plan-today" ? "plan" : "views"
      _ = label
      step { next in
        openSettings {
          served = a.testRaw.count
          click(".gs-layer [data-set=\"\(fid)\"] [role=radiogroup] [role=radio]:nth-child(2)") { okc in
            later(0.5) {
              serveMain()
              later(1.0) {
                r.append(("optout-\(k)-settings-click-saves", okc && ops.contains("productivity:\(fid)=false")))
                closeSettings {
                  js(listJS) { v in
                    r.append(("optout-\(k)-removes-button", drawn(obj(v)) && (obj(v)[k] as? Int ?? -1) == 0))
                    pic("optout-\(k)-list") {
                      gallery { tiles in
                        r.append(("optout-\(k)-gone-from-gallery", tiles.count > 10 && !tiles.contains(tile)))
                        pic("optout-\(k)-gallery") { leaveEdit(next) }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
    // The record kept the copies (a later On in 1.87 brings them back through the same layout).
    step { next in
      let st = a.lastState ?? ""
      r.append(("optout-layout-keeps-copies", st.contains("plantoday.") && st.contains("smartviews.")))
      next()
    }

    // ---------- nothing offered by itself: no intro messages, no preview window ----------
    step { next in
      let intro = a.testLog.filter { $0.hasPrefix("productivity:intro") }
      r.append(("no-intro-messages", intro.isEmpty))
      let wins = NSApp.windows.filter { String(describing: type(of: $0)).lowercased().contains("productivity") || ($0.title.lowercased().contains("productivity")) }
      r.append(("no-preview-window", wins.isEmpty))
      notes.append("windows=\(NSApp.windows.count)")
      next()
    }

    // ---------- WHATSNEW: an update to this build from 1.87, 1.86 and 1.85 ----------
    // Master 1.88 (ps-version.json listFrom "1.88"): an update from 1.85, 1.86 or 1.87 lists ONLY this build's own approved
    // notes, never an older version's lines. Whether those notes are approved yet is read from the web files this test
    // copy runs (the What's new record vite.config.ts bundles: its notes stay empty until the developer approves the words), so the
    // checks hold before and after approval. Approved: the panel shows those lines and nothing older, and Got it records
    // the version. Not approved: no panel at all (no older notes either), and the version is recorded as handled at once
    // (views/WhatsNew.tsx). Either way this device's marker and the synced one (a looks patch) say this version.
    var wn: [(String, Bool)] = []
    let cur = runningWebVersion()
    let approved = bundledNotes(cur)
    // Older versions' lines (1.86 and 1.87, ps-notes.json), and any version heading other than this one.
    let oldLines = ["See what fits before the end of your day", "Reserve time for a task or add an event in Map", "Pick up a task with the next step you wrote down",
                    "Keep useful task filters within reach", "stay off until you turn them on in Settings", "paste your key, then choose which one it is",
                    "add rain, snow or lightning", "Every tick now plays the tick sound", "show your last, quickest and average time", "third snooze of the evening"]
    let curTag = cur.replacingOccurrences(of: ".", with: "")
    notes.append("whatsnew.build=\(cur) approved=\(approved.map { "\($0.count) lines" } ?? "no record found")")
    for from in ["1.87", "1.86", "1.85"] {
      step { next in
        setState("untouched")
        edit { j, docs in
          j["lastSync"] = iso
          if let i = docs.firstIndex(where: { $0["kind"] as? String == "settings" }) {
            var d = docs[i]["data"] as? [String: Any] ?? [:]; d["whatsNewSeen"] = from; docs[i]["data"] = d
          }
        }
        let raw0 = a.testRaw.count
        js("(function(){try{localStorage.setItem('ps.whatsNewSeen',\(String(reflecting: from)));localStorage.setItem('ps.deviceRan','1')}catch(e){};return (window.__psVersion||'')})()") { _ in
          a.overlay.reload()
          later(4.0) {
            a.overlay.evaluateJavaScript("document.querySelector('.nt-min') && document.querySelector('.nt-min').click()", completionHandler: nil)
            a.showOverlay()
            later(5.0) {
              js("(function(){var c=document.querySelector('.wn-card');return JSON.stringify({wn:!!c,title:c?(c.querySelector('#wn-title')||c).textContent.slice(0,80):'',text:c?c.textContent:''})})()") { v in
                let s = obj(v)
                let tag = from.replacingOccurrences(of: ".", with: "")
                let shown = s["wn"] as? Bool == true
                let title = s["title"] as? String ?? "", text = s["text"] as? String ?? ""
                let heads = Set((try? NSRegularExpression(pattern: #"V\d+\.\d+"#)).map { rx in
                  rx.matches(in: text, range: NSRange(text.startIndex..., in: text)).compactMap { Range($0.range, in: text).map { String(text[$0]) } }
                } ?? [])
                let own = approved ?? []
                wn.append(("from-\(tag)-panel-only-if-approved", approved != nil && shown == !own.isEmpty && (!shown || title.contains("V\(cur)"))))
                wn.append(("from-\(tag)-only-\(curTag)-lines", !oldLines.contains { text.contains($0) } && heads.subtracting(["V\(cur)"]).isEmpty
                           && own.allSatisfy { !shown || text.contains(String($0.prefix(40))) }))
                notes.append("whatsnew.from\(from)=\(shown) \(title) heads=\(heads.sorted())")
                if shown { print("WHATSNEW PANEL (from \(from)):", text.prefix(900)) }
                pic("whatsnew-from-\(from)") {
                  js("(function(){var b=document.querySelector('.wn-card button');if(b)b.click();return !!b})()") { _ in
                    later(1.5) {
                      js("(function(){var s=null;try{s=localStorage.getItem('ps.whatsNewSeen')}catch(e){};return JSON.stringify({seen:s,wn:!!document.querySelector('.wn-card')})})()") { v2 in
                        let t = obj(v2)
                        // Recorded as handled (views/WhatsNew.tsx record): this device's own marker, and the synced one
                        // sent to the main page as a looks patch.
                        let sentRaw = a.testRaw.suffix(from: min(raw0, a.testRaw.count)).filter { $0.contains("whatsNewSeen") }
                        let sent = sentRaw.contains { $0.contains("\"type\":\"looks\"") && $0.contains("\"whatsNewSeen\":\"\(cur)\"") }
                        wn.append(("from-\(tag)-records-\(curTag)", t["wn"] as? Bool == false && t["seen"] as? String == cur && sent))
                        notes.append("whatsnew.from\(from).seen=\(t["seen"] ?? "nil") sent=\(sent) raws=\(sentRaw.map { $0.prefix(120) })")
                        next()
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }

    func finish() {
      print("PRODUCTIVITY 187 CHECK (\(who)):", r.map { "\($0.0)=\($0.1 ? "ok" : "FAIL")" }.joined(separator: " "))
      print("WHATSNEW CHECK (\(who)):", wn.map { "\($0.0)=\($0.1 ? "ok" : "FAIL")" }.joined(separator: " "))
      print("PRODUCTIVITY 187 NOTES:", notes.joined(separator: " | "))
      a.lastState = keep; a.pushState()
      later(0.6, done)
    }
    // What the overlay holds before the first step: a blank overlay makes every check below meaningless, so say so.
    a.overlay.evaluateJavaScript("JSON.stringify({href:location.href,ready:document.readyState,root:(document.getElementById('root')||{innerHTML:''}).innerHTML.length,min:!!document.querySelector('.nt-min'),list:!!document.querySelector('.tm-overlay'),vw:innerWidth,vh:innerHeight})") { v, e in
      print("PRODUCTIVITY 187 START:", (v as? String) ?? "error \(String(describing: e))", "state=\(keep != nil)", "frame=\(a.panel.frame)", "visible=\(a.panel.isVisible)")
      run(0)
    }
  }

  /// The version of the web files this test copy runs (their ps-version.json, written by build.sh), else the app's own.
  static func runningWebVersion() -> String {
    if let d = FileManager.default.contents(atPath: webRoot().appendingPathComponent("ps-version.json").path),
       let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any], let v = j["version"] as? String, !v.isEmpty { return v }
    return Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
  }

  /// This build's own What's new lines as the web files carry them (vite.config.ts psWhatsNew: version, keyword, notes,
  /// the notes empty until the developer approved those exact words): [] not approved, nil when no record for `version` is found.
  static func bundledNotes(_ version: String) -> [String]? {
    let dir = webRoot().appendingPathComponent("assets", isDirectory: true)
    let v = NSRegularExpression.escapedPattern(for: version)
    let str = #""(?:[^"\\]|\\.)*""#
    guard !version.isEmpty, let rx = try? NSRegularExpression(pattern: #"\{"?version"?:""# + v + #"","?keyword"?:"# + str + #","?notes"?:(\[(?:[^\]"]|"# + str + #")*\])"#),
          let files = try? FileManager.default.contentsOfDirectory(atPath: dir.path) else { return nil }
    for f in files.sorted() where f.hasSuffix(".js") {
      guard let s = try? String(contentsOf: dir.appendingPathComponent(f), encoding: .utf8),
            let m = rx.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)), let r = Range(m.range(at: 1), in: s),
            let arr = try? JSONSerialization.jsonObject(with: Data(s[r].utf8)) as? [String] else { continue }
      return arr
    }
    return nil
  }
}
