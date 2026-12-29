// Master Intelligence, the main page's half (Master 1.91): core/intelpage.ts is the logic (tested with every dependency faked); this
// file only wires it to the real vault, the Mac and the clock. ps-mac draws the card and the evidence view (the bridge contract,
// core/intelbridge.ts, version 1).
//  - Looked for only after a click here (core/intelhook.ts): a tick by a click, or Working on chosen by a click. Never after a sync,
//    the Task API, a widget, a routine, an undo, an import, a page load or a Yes.
//  - Nothing is stored on this device: the cooldowns live in memory and go on a lock, a sign out or another account. No AI, no
//    network, no telemetry.
import { vaultStore } from "./core/vault";
import { settingsData } from "./core/select";
import { setIntelHooks } from "./core/intelhook";
import { intelOn } from "./core/timesave";
import { swapWorkingOn } from "./core/actions";
import { overdueZone } from "./core/overdue";
import { dndMutes } from "./core/dnd";
import { shortHash } from "./core/meetalerts";
import { startBreakChecked } from "./pomodoro";
import { todayISO } from "./ui/kit";
import { createIntelPage } from "./core/intelpage";

let page: ReturnType<typeof createIntelPage> | null = null;

/** From PS on the Mac. True when the message was this one. */
export function intelMessage(m: { type?: string }): boolean {
  return page ? page.message(m) : m.type === "intelAnswer";
}

/** Starts listening for the clicks (main page, inside Master on the Mac only). */
export function startIntel(post: (m: object) => void) {
  // 6e4fdf62 kept cooldowns in localStorage ("ps.intel.seen.<hash>"); nothing is kept there any more, and an old one goes.
  try { for (let i = localStorage.length - 1; i >= 0; i--) { const k = localStorage.key(i); if (k?.startsWith("ps.intel.seen.")) localStorage.removeItem(k); } } catch { /* storage off */ }
  const st = () => settingsData(vaultStore.get());
  page = createIntelPage({
    view: () => { const s = vaultStore.get(); return { status: s.status, role: s.role, userId: s.userId, docs: s.docs, st: settingsData(s) }; },
    enabled: () => { const s = vaultStore.get(); return s.status === "unlocked" && intelOn(s); },
    dnd: (now) => dndMutes(st().dnd, "island", now),
    tz: () => overdueZone(st().tmHomeTz),
    now: () => Date.now(),
    today: () => todayISO(),
    acctHash: (a) => shortHash(a),
    post,
    later: (f, ms) => setTimeout(f, ms),
    cancelLater: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    focus: swapWorkingOn,
    startBreak: startBreakChecked,
  });
  const p = page;
  setIntelHooks({ tick: p.tick, work: p.work });
  vaultStore.subscribe(() => p.changed());
}
