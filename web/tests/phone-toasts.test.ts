// The phone's short messages: clear of every button, and gone when he moves on.
import test from "node:test";
import assert from "node:assert/strict";
import { apart, movedOn } from "../src/ui/phonetoastrules.ts";
const m = { left: 20, right: 370, top: 700, bottom: 748 };
test("nothing under it: it stays where it is", () => { assert.equal(apart(m, [], 40), 700); assert.equal(apart(m, [{ left: 0, right: 390, top: 780, bottom: 840 }], 40), 700); });
test("over one button it goes above it", () => { const t = apart(m, [{ left: 18, right: 372, top: 704, bottom: 760 }], 40)!; assert.ok(t + 48 < 704); });
test("two buttons in a row, it passes both", () => { const t = apart(m, [{ left: 18, right: 372, top: 704, bottom: 760 }, { left: 18, right: 372, top: 640, bottom: 696 }], 40)!; assert.ok(t + 48 < 640); });
test("a button beside it does not count", () => assert.equal(apart(m, [{ left: 372, right: 390, top: 700, bottom: 748 }], 40), 700));
test("no room above: null", () => assert.equal(apart(m, [{ left: 0, right: 390, top: 60, bottom: 760 }], 40), null));
const a = { layers: [] as number[], page: "today" };
test("a question or sheet that opens takes it away, touched or not", () => assert.ok(movedOn(a, { layers: [1], page: "today" }, false)));
test("another page takes it away once he touched the screen", () => { assert.ok(movedOn(a, { layers: [], page: "inbox" }, true)); assert.ok(!movedOn(a, { layers: [], page: "inbox" }, false)); });
test("closing the sheet it came from keeps it, a later close does not", () => { assert.ok(!movedOn({ layers: [1], page: "today" }, a, false)); assert.ok(movedOn({ layers: [1], page: "today" }, a, true)); });
test("a touch alone changes nothing", () => assert.ok(!movedOn(a, { ...a }, true)));
test("a question that takes the place of a sheet counts as something new", () => assert.ok(movedOn({ layers: [1], page: "today" }, { layers: [2], page: "today" }, false)));
