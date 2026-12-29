// Run: node --experimental-strip-types tests/p1-vanish-small.test.ts
// P1 vanish (4 Dec 2026, the developer and Jan: "my priority one tasks seem to be disappearing"). The smaller ways an open Priority 1 task
// left the list with nobody asking, found beside the main cause (tests/p1-vanish-sync.test.ts). Each case shows the old rule
// losing the task first, then the fixed one keeping it. Pure modules, FICTIONAL tasks, a fixed clock: Wednesday 2 Dec 2026
// 10:00 Asia/Dubai (06:00 UTC).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { nlEditDue, nlOnAdd, nlPhrasesIn, nlStartFor, nlStartForText, nlTyped, parseTaskText, renamedDate, type NlOpts, type NlState, type ParsedTask } from "../src/core/nldates.ts";
import { setScheduledGate, setSchedWall, waitsForDay } from "../src/core/scheduled.ts";
import { landDayAt, type DayRule } from "../src/core/clientwork.ts";
import { moveLeftovers } from "../src/core/dimxmove.ts";
import type { DimxItem, Doc, Todo } from "../src/core/model.ts";

let n = 0, bad = 0;
const ok = (name: string, fn: () => void) => { try { fn(); n++; console.log("ok -", name); } catch (e) { bad++; console.log("FAIL -", name, "\n   ", (e as Error).message.split("\n")[0]); } };

const NOW = Date.UTC(2026, 11, 2, 6, 0);
const TZ = "Asia/Dubai";
const WALL = "2026-12-02";
const RULE: DayRule = { on: true, prefs: { mode: "daily", at: "12:00", days: Array(7).fill("12:00") }, tz: TZ, dayEndsHour: 15 };
const LAND = landDayAt(NOW, RULE);
const OPTS: NlOpts = { dayEndsHour: 15, numDates: true };   // the editor's options with "Hide tasks until their day" on
setScheduledGate(() => true);
setSchedWall(() => WALL);

/** views/NlDates.tsx useNlDates(title, { once, existing, dateOnly }) and the editor's Save (views/TaskMap.tsx ListTaskEditor),
 *  replayed without React: open the editor on `existing`, leave the name as `typed`, press Save. The saved `due`. */
function editorSave(start: NlState, typed: string, oldDue = ""): string {
  const parse = (t: string, s: NlState): ParsedTask | null => {
    const p = parseTaskText(t, NOW, TZ, { ...OPTS, keep: s.kept });
    return !p || !p.title || p.kind !== "once" || p.time ? null : p;
  };
  let ref = start;
  ref = nlTyped(ref, typed, parse(typed, ref));
  const p = parse(typed, ref);
  return nlEditDue(nlOnAdd(nlTyped(ref, typed, p), p), oldDue);
}
const before = (title: string) => nlStartFor(parseTaskText(title, NOW, TZ, OPTS));   // 1.80: the one phrase a parse picks
const fixed = (title: string) => nlStartForText(title, NOW, TZ, OPTS);                // fixed: every phrase in the name

// ---------- 1. the editor: Save with the name unchanged never schedules the task ----------
const TITLES = ["Friday deck for Monday", "Daily report Friday", "Move Monday call to Thursday", "Send 24.12 menu by Friday"];
for (const title of TITLES) {
  ok(`editor Save, name unchanged: "${title}" (1.80 scheduled it, out of Priority 1; fixed keeps no date)`, () => {
    const old = editorSave(before(title), title);
    assert.ok(old !== "" && waitsForDay({ type: "once", done: false, due: old }, LAND), `1.80 reproduced: it waited until ${old}`);
    assert.equal(editorSave(fixed(title), title), "");
  });
}
ok("editor control: a name with one date word stays as it is (both rules)", () => {
  assert.equal(editorSave(before("Prep Friday deck"), "Prep Friday deck"), "");
  assert.equal(editorSave(fixed("Prep Friday deck"), "Prep Friday deck"), "");
});
ok("editor control: a date typed NOW while editing is still offered and saved", () => {
  const due = editorSave(fixed("Prep the deck"), "Prep the deck Friday");
  assert.ok(due > WALL, `saved ${due}`);
});
ok("nlPhrasesIn finds every phrase in a name, and keeps the ones it was given", () => {
  const all = nlPhrasesIn("Move Monday call to Thursday", NOW, TZ, OPTS);
  assert.ok(all.some((x) => x.includes("monday")) && all.some((x) => x.includes("thursday")), JSON.stringify(all));
  assert.deepEqual(nlPhrasesIn("Plain words only", NOW, TZ, { ...OPTS, keep: ["x"] }), ["x"]);
});

// ---------- 2. a Dimension X rename (renamedDate) ----------
ok("Dimension X rename: 'Friday deck for Monday' to '... v2' no longer schedules Friday; a new date typed in a rename still does", () => {
  assert.equal(renamedDate("Friday deck for Monday", "Friday deck for Monday v2", NOW, TZ, OPTS), null);
  const p = renamedDate("Deck", "Deck Friday", NOW, TZ, OPTS);
  assert.ok(p && p.due && p.due > WALL);
});

// ---------- 3. Dimension X tidy (core/dimxmove.ts moveLeftovers) never deletes the copy that was written last ----------
const task = (id: string, data: Partial<Todo>, extra: Partial<Doc<Todo>> = {}): Doc<Todo> =>
  ({ id, ws: null, kind: "todo", author: null, updatedAt: null, data: { title: "Call the fictional printer", type: "once", done: false, order: 0, p1: true, ...data } as Todo, ...extra });
const card = (id: string, createdAt: string): DimxItem => ({ id, text: "Call the fictional printer", zone: "act", createdAt } as DimxItem);
ok("tidy: a P1 task put back by Undo (old createdAt, written after the card) stays; the card goes", () => {
  const r = moveLeftovers([card("t1", "2026-12-02T05:00:00.000Z")], [task("t1", { createdAt: "2026-11-30T08:00:00.000Z" }, { updatedAt: "2026-12-02T05:10:00.000000+00:00" })]);
  assert.deepEqual(r.tasks, [], "1.80 deleted the task here");
  assert.deepEqual(r.dimx, []);
});
ok("tidy: a task with a write still on its way is never deleted", () => {
  const r = moveLeftovers([card("t1", "2026-12-02T05:00:00.000Z")], [task("t1", { createdAt: "2026-11-30T08:00:00.000Z" }, { pending: true })]);
  assert.deepEqual(r.tasks, []);
});
ok("tidy control: a real half done move to Ideas (the task last written before the card) still takes the task away", () => {
  const r = moveLeftovers([card("t1", "2026-12-02T05:00:00.000Z")], [task("t1", { createdAt: "2026-11-30T08:00:00.000Z" }, { updatedAt: "2026-12-01T09:00:00.000000+00:00" })]);
  assert.deepEqual(r.tasks, ["t1"]);
});
ok("tidy control: an older card that came back (another device's old settings) is dropped, the task stays", () => {
  const r = moveLeftovers([card("t1", "2026-11-29T05:00:00.000Z")], [task("t1", { createdAt: "2026-12-01T08:00:00.000Z" }, { updatedAt: "2026-12-01T08:00:01.000000+00:00" })]);
  assert.deepEqual(r.tasks, []); assert.deepEqual(r.dimx, []);
});

// ---------- 4. the screens ----------
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
ok("editor: Priority 1 changes on Save only when the switch was flipped in this editor", () => {
  const v = read("src/views/TaskMap.tsx");
  assert.ok(v.includes("const [p1Start] = useState(!!t.p1);"));
  assert.ok(v.includes("ranked && type === \"once\" && p1 && !p1Start && !t.p1"));
  assert.ok(v.includes("ranked && type === \"once\" && !p1 && ((p1Start && !!t.p1) || (pPicked !== null && pPicked !== startP))"));
  assert.ok(v.includes("const [title, setTitle] = useState(t.title);"));
});
ok("editor: it seeds every phrase of the old name (nlStartForText)", () => {
  assert.ok(read("src/views/NlDates.tsx").includes("opts.existing ? nlStartForText(opts.existing, Date.now(), tz, parseOpts)"));
});
ok("Add task Undo: takes back only a task still as it was added (not one made P1, renamed or ticked since)", () => {
  const v = read("src/views/TaskMap.tsx");
  assert.ok(/pushUndoAction\(`add:\$\{x\}`, `Added \$\{v\}`, \(\) => \{\s*const now = savedTodo\(x\);\s*if \(now && \(!!now\.p1 !== p1At \|\| now\.title !== v \|\| !!now\.done\)\) return;\s*void taskMapActions\.remove\(x\);/.test(v));
});
// Master 1.92: a repeating task keeps any priority number (tests/repeat-priority-v192.test.ts), so it keeps the one it had.
ok("CRM Tasks column: 'Make it an Every day task too' keeps its priority, like the editor's copy", () => {
  const v = read("src/clients/Tasks.tsx");
  assert.ok(!v.includes("onMakeDaily={() => void editClientTodo(remTask, { ...repeatPatch(ALL_WEEKDAYS, day), priority: null"));
  assert.ok(v.includes("priority: was, doOn: null, deadline: null"));
});
ok("no em or en dashes in the touched files", () => {
  for (const f of ["src/core/vault.ts", "src/core/keepedits.ts", "src/core/nldates.ts", "src/core/dimxmove.ts", "src/views/TaskMap.tsx", "src/views/NlDates.tsx", "src/clients/Tasks.tsx", "src/core/actions.ts", "src/squad/p1engine.ts", "src/duewatch.ts"])
    assert.ok(!/[\u2013\u2014]/.test(read(f)), f);
});

console.log(`${n} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
