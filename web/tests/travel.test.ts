// Run: node --experimental-strip-types tests/travel.test.ts
// Master 1.80 Travel mode, the page's rules (core/travel.ts): the approved words, where the button lives (the row, the 1.80
// card for a layout moved before 1.80, placed, removed), written once, kept by older builds, and the Mac's state.
// FICTIONAL data only. The Mac's own rules and the restart helper's timer are tested in ps-mac tests/travel-test.sh.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ACTIVATED_WORDS, BUTTON_WORDS, CARD_WORDS, ISLAND_WORDS, NOTES, TRAVEL_SLOT, TRAVEL_TONES, WORDS, cardDue, decidedPlace, firstLook, helperMissing,
  longerNeedsAuth, minutesLabel, movedFromDefault, placeButton, removeButton, showButton, travelOf, travelPlace,
} from "../src/core/travel.ts";
import { SLOTS, carryUnknown, cleanLayout, emptyLayout, hideSlot, moveSlot, gallery, MAIN_PAGE, type TabLayout } from "../src/core/tablayout.ts";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("ok -", name); };
const AT = "2026-12-01T20:00:00.000Z";
const src = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");
const P = { x: 0.1, y: 0.9, w: 140, h: 38 };

// ---------- words ----------
ok("the approved words, exactly", () => {
  assert.equal(BUTTON_WORDS, "Travel mode");
  assert.equal(CARD_WORDS, "Meet Travel mode. Drag the button anywhere on your screen and let go. That is where it lives.");
  assert.equal(ACTIVATED_WORDS, "Travel mode activated");
  assert.equal(ISLAND_WORDS, "Maximum security mode has been engaged");
});
ok("no em or en dashes in any Travel mode words", () => {
  const all = [BUTTON_WORDS, CARD_WORDS, ACTIVATED_WORDS, ISLAND_WORDS, ...Object.values(NOTES),
    ...Object.values(WORDS).map((w) => (typeof w === "function" ? (w as (x: never) => string)(120 as never) : w))].join(" ");
  assert.ok(!/[\u2013\u2014]/.test(all));
  assert.ok(!/[\u2013\u2014]/.test(src("views/Travel.tsx")) && !/[\u2013\u2014]/.test(src("core/travel.ts")));
});
ok("the card shows the approved words as they are", () => {
  assert.ok(src("views/Travel.tsx").includes("{CARD_WORDS}"));
});
ok("explains that Instant Hotspot requires both radios", () => {
  assert.equal(WORDS.hotspot, "Instant Hotspot needs Wi-Fi and Bluetooth. Keep Bluetooth on to use it.");
  assert.ok(!/wi-fi and bluetooth off|all radios|every radio|complete silence/i.test(JSON.stringify(WORDS)));
});

// ---------- the slot ----------
ok("the button is the first thing in the bottom left row (before Campaign stats, Dimension X, Fitness)", () => {
  const ids = SLOTS.map((s) => s.id);
  assert.ok(ids.indexOf("travel") < ids.indexOf("dimx") && ids.indexOf("travel") < ids.indexOf("fitness") && ids.indexOf("travel") < ids.indexOf("campaigns"));
  const tm = src("views/TaskMap.tsx");
  const row = tm.indexOf('<div className="tm-xrow">');
  assert.ok(row > 0 && tm.indexOf('<Slot id="travel">', row) > row && tm.indexOf('<Slot id="travel">', row) < tm.indexOf('<Slot id="dimx">', row));
});
ok("Mac only: offered by Edit mode's gallery on a Mac, never on the website or the phone", () => {
  assert.ok(gallery(emptyLayout(), MAIN_PAGE, false, true).some((g) => g.kind === "travel"));
  assert.ok(!gallery(emptyLayout(), MAIN_PAGE, false, false).some((g) => g.kind === "travel"));
  assert.ok(src("views/Travel.tsx").includes("if (!MASTER_MAC || docked || travelPlace(layout) === \"card\") return null;"));
});
ok("not the developer only: every account gets it", () => {
  assert.ok(!SLOTS.find((s) => s.id === "travel")!.red);
});

// ---------- where it lives ----------
const fresh = emptyLayout();
const moved = moveSlot(emptyLayout(), "meetings", P, AT);
ok("a default layout: the button in its row, no card", () => {
  assert.equal(movedFromDefault(fresh), false);
  assert.equal(travelPlace(fresh), "row");
  assert.equal(cardDue(fresh), false);
});
ok("a layout moved before 1.80: no button forced in, the card instead", () => {
  assert.equal(movedFromDefault(moved), true);
  assert.equal(travelPlace(moved), "card");
  assert.equal(cardDue(moved), true);
});
ok("removed, resized, added or put on another page also counts as moved", () => {
  assert.ok(movedFromDefault(hideSlot(emptyLayout(), "fitness", AT)));
  assert.ok(movedFromDefault(cleanLayout({ pos: {}, hidden: [], at: AT, size: { dimx: 1.4 } })));
});
ok("the button's own place does not count as moved", () => {
  assert.equal(movedFromDefault(placeButton(fresh, P, AT)), false);
});
ok("first look: written once, row for a default layout, card for a moved one", () => {
  const a = firstLook(fresh, AT)!;
  assert.equal(a.cfg?.travel?.place, "row");
  assert.equal(firstLook(a, AT), null);
  const b = firstLook(moved, AT)!;
  assert.equal(b.cfg?.travel?.place, "card");
  assert.equal(firstLook(b, AT), null);
});
ok("moving something else after 1.80 never takes the button out of its row", () => {
  const a = moveSlot(firstLook(fresh, AT)!, "meetings", P, AT);
  assert.equal(movedFromDefault(a), true);
  assert.equal(travelPlace(a), "row");
  assert.equal(cardDue(a), false);
});
ok("the card's drop: it lives where it was let go, and the card is gone for good", () => {
  const a = placeButton(firstLook(moved, AT)!, P, AT);
  assert.deepEqual(a.pos.travel, P);
  assert.equal(travelPlace(a), "placed");
  assert.equal(cardDue(a), false);
});
ok("the card's Close or the menu's Remove: off the screen, no card again", () => {
  const a = removeButton(firstLook(moved, AT)!, AT);
  assert.equal(travelPlace(a), "removed");
  assert.equal(cardDue(a), false);
  const r = removeButton(firstLook(fresh, AT)!, AT);
  assert.equal(decidedPlace(r), "removed");
});
ok("Settings, Show the button: back at the bottom left, or back where it was placed", () => {
  const a = showButton(removeButton(firstLook(moved, AT)!, AT), AT);
  assert.equal(travelPlace(a), "row");
  const placed = placeButton(firstLook(moved, AT)!, P, AT);
  const b = showButton(removeButton(placed, AT), AT);
  assert.equal(travelPlace(b), "placed");
  assert.deepEqual(b.pos.travel, P);
});
ok("Reset in Edit mode: back to the row", () => {
  assert.equal(travelPlace(emptyLayout()), "row");
});

// ---------- the record survives ----------
ok("the place is only kept for the Travel button, and only row or card", () => {
  const c = cleanLayout({ pos: {}, hidden: [], at: AT, cfg: { travel: { place: "card" }, dimx: { place: "row" } } });
  assert.deepEqual(c.cfg, { travel: { place: "card" } });
  assert.equal(cleanLayout({ pos: {}, hidden: [], at: AT, cfg: { travel: { place: "sky" } } }).cfg, undefined);
});
ok("keepunknown: a save by this build keeps a newer build's own settings on the button", () => {
  const stored = { pos: { travel: P }, hidden: [], at: AT, cfg: { travel: { place: "card", glow: true } } };
  const next = moveSlot(cleanLayout(stored), "meetings", P, AT);
  const out = carryUnknown(stored, next) as TabLayout & { cfg: Record<string, Record<string, unknown>> };
  assert.deepEqual(out.pos.travel, P);
  assert.equal(out.cfg.travel.place, "card");
  assert.equal(out.cfg.travel.glow, true);
});
ok("keepunknown: an older build (no Travel slot) keeps the button's place, removal and choice", () => {
  // What an older build does: its cleaner drops ids it does not know; carryUnknown puts back what it could not show.
  // Simulated with an id this build does not know either, carried the same way ("travelx" stands in for "travel").
  const stored = { pos: { travelx: P }, hidden: ["travelx"], at: AT, cfg: { travelx: { place: "card" } } };
  const out = carryUnknown(stored, moveSlot(cleanLayout(stored), "meetings", P, AT)) as TabLayout & { cfg: Record<string, Record<string, unknown>> };
  assert.deepEqual(out.pos.travelx, P);
  assert.ok(out.hidden.includes("travelx"));
  assert.equal(out.cfg.travelx.place, "card");
});
ok("the slot id passes the layout's id check", () => {
  assert.ok(cleanLayout({ pos: { [TRAVEL_SLOT]: P }, hidden: [], at: AT }).pos.travel);
});

// ---------- the Mac's state ----------
ok("the Mac's state read safely", () => {
  assert.equal(travelOf(null).on, false);
  const s = travelOf({ on: true, since: 1764600000, minutes: 240, wifi: true, bluetooth: false, radios: { wifi: "off", bluetooth: "weird" }, helper: "on", note: "protected" });
  assert.deepEqual([s.on, s.since, s.minutes, s.bluetooth, s.radios.wifi, s.radios.bluetooth, s.note], [true, 1764600000, 240, false, "off", "unknown", "protected"]);
  assert.equal(travelOf({ on: true, minutes: 5 }).minutes, 120);
  assert.equal(travelOf({ on: true, note: "<script>" }).note, null);
  assert.equal(travelOf({ on: false, since: 5 }).since, null);
});
ok("the restart helper missing is said; unknown is not", () => {
  assert.ok(helperMissing(travelOf({ helper: "off" })));
  assert.ok(helperMissing(travelOf({ helper: "approve" })));
  assert.ok(!helperMissing(travelOf({ helper: "on" })) && !helperMissing(travelOf({})));
});
ok("a longer time while on asks for the password; shorter or while off does not", () => {
  assert.ok(longerNeedsAuth(true, 120, 240));
  assert.ok(!longerNeedsAuth(true, 120, 60) && !longerNeedsAuth(false, 120, 720));
});
ok("time labels", () => {
  assert.deepEqual([30, 60, 120, 240, 90].map(minutesLabel), ["30 min", "1 hour", "2 hours", "4 hours", "1 h 30 min"]);
});
ok("sounds are short and quiet", () => {
  for (const tones of Object.values(TRAVEL_TONES)) for (const t of tones) assert.ok(t.dur <= 1.3 && t.peak <= 0.2);
});
ok("the page never switches anything itself: only asks the Mac", () => {
  const v = src("views/Travel.tsx");
  for (const t of ["travel:on", "travel:off", "travel:prefs", "travel:radio", "travel:get", "travel:sfx"]) assert.ok(v.includes(`"${t}"`), t);
  assert.ok(!/navigator\.bluetooth|wifi\s*=/.test(v));
  assert.ok(!/type: "travel:prefs", wifi/.test(v));
  assert.equal(travelOf({ on: false }).bluetooth, false);
  assert.equal(travelOf({ on: false }).wifi, false);
});

console.log(`travel: ${n} passed`);
