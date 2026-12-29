// The switches of 1.94: which version turns the phone design on by itself, and that it is only ever on a phone.
import test from "node:test";
import assert from "node:assert/strict";
const g = globalThis as unknown as { __MASTER_VERSION__?: { name: string }; __psMobile?: boolean };
let n = 0;
async function on(name: string | undefined, phone: boolean) {
  if (name) g.__MASTER_VERSION__ = { name }; else delete g.__MASTER_VERSION__;
  if (phone) g.__psMobile = true; else delete g.__psMobile;
  return await import(`../src/gos/master/on.ts?${++n}`) as { MASTER: boolean; MASTER_GYM: boolean; from194: (s?: string) => boolean };
}
test("1.93 is off, 1.94 and later are on, on the phone", async () => {
  for (const [v, want] of [["V1.93", false], ["V1.9", false], ["V0.99", false], ["V1.94", true], ["V1.99", true], ["V2.00", true], ["V2.01", true], ["V10.00", true]] as const) assert.equal((await on(v, true)).MASTER, want, v);
});
test("never on the website or the Mac, whatever the version", async () => { for (const v of ["V1.94", "V2.00"]) assert.equal((await on(v, false)).MASTER, false); });
test("no version at all is off", async () => { assert.equal((await on(undefined, true)).MASTER, false); assert.equal((await on("", true)).MASTER, false); });
test("the new Gym comes with the phone design, and never without it", async () => {
  for (const [v, phone, want] of [["V1.94", true, true], ["V1.93", true, false], ["V2.00", true, true], ["V1.94", false, false], ["V1.93", false, false]] as const) assert.equal((await on(v, phone)).MASTER_GYM, want, `${v} ${phone}`);
});
// The Mac's two designs and the switch between them: tests/mac-switch.test.ts.
