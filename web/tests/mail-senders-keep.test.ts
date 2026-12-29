// Run: node --experimental-strip-types tests/mail-senders-keep.test.ts
// Master 1.83 (Jan: "it looks like on every update it still removes the people I selected that I want to be seeing the emails
// from"). The people picked with Choose senders (Settings, Who emails me: Always notify me, or an address linked to a
// client) must survive an update, a restart, another device syncing and a copy from an older build with no list in it.
// Fictional data only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mailRulesOf, mailVerdict, mergeMailRules, ruleFor, setRule, type MailRules } from "../src/core/mailrules.ts";
import { changedSettings, mergeSettings, settingsWrite } from "../src/core/cardsync.ts";
import { mailPicked } from "../src/core/gmailtruth.ts";
import { mailCards, nextRemind } from "../src/core/mailcards.ts";
import type { Settings } from "../src/core/model.ts";

let n = 0;
const ok = (name: string, fn: () => unknown) => { fn(); n++; console.log("ok -", name); };
const T = Date.parse("2026-12-01T09:00:00Z");
const who = "partner@studio.example";
const picked: MailRules = setRule(setRule(undefined, who, "notify", T), "team.example", "notify", T + 1);
const own = new Set<string>(["me@example.test"]);

ok("a second, small settings record never hides the list (the email from a picked sender still pops up)", () => {
  // After an update a device that saved before its first download has a second settings record with no lists in it.
  const small = { id: "a0", ws: null, data: { whatsNewSeen: "1.82" } as Settings };
  const full = { id: "b1", ws: null, data: { mailRules: picked } as Settings };
  // What processMail read before Master 1.83: the first record only. It held no list, so the sender was "none".
  assert.equal(mailVerdict(who, null, [small, full][0].data.mailRules, own).why, "none", "the old reading drops the sender");
  // Now: every record joined.
  assert.equal(mailVerdict(who, null, mailRulesOf([small, full]), own).why, "notify");
  assert.equal(mailVerdict("ana@team.example", null, mailRulesOf([full, small]), own).why, "notify");
  // A workspace's record (never the owner's settings) is not read.
  assert.equal(mailRulesOf([{ ws: "w1", data: { mailRules: picked } }]), undefined);
});

ok("the vault reads the joined lists, never the first settings record's", () => {
  const v = readFileSync(new URL("../src/core/vault.ts", import.meta.url), "utf8");
  assert.doesNotMatch(v, /docs<Settings>\("settings"\)\[0\]\?\.data\.mailRules/);
  assert.match(v, /const rules = mailRulesOf\(docs<Settings>\("settings", null\)\)/);
});

ok("a copy from an older build with no list, or an empty one, never wipes the saved list", () => {
  const remote = { ownerName: "", mailRules: picked } as Settings;
  for (const local of [{ ownerName: "" }, { ownerName: "", mailRules: {} }, { ownerName: "", mailRules: { e: {} } }] as Settings[]) {
    // With what the device says it changed, with a lost list (restart), and with mailRules itself marked changed.
    for (const changed of [new Set(["whatsNewSeen"]), undefined, new Set(["mailRules"]), changedSettings(remote, local)]) {
      const out = mergeSettings(local, remote, changed, remote as unknown as Record<string, unknown>);
      assert.equal(ruleFor(out.mailRules, who), "notify", JSON.stringify([local, changed && [...changed]]));
      assert.equal(mailPicked([], out.mailRules), true);
    }
    // The other way round: the server holds the old copy, this device the list.
    assert.equal(ruleFor(mergeSettings(remote, local, new Set(["mailRules"])).mailRules, who), "notify");
  }
});

ok("two devices each adding someone keep both; a removal on one device sticks on both", () => {
  const mac = setRule(picked, "a@example.test", "notify", T + 10);
  const phone = setRule(picked, "b@example.test", "notify", T + 11);
  const both = mergeMailRules(mac, phone);
  assert.equal(ruleFor(both, "a@example.test"), "notify");
  assert.equal(ruleFor(both, "b@example.test"), "notify");
  const off = setRule(both, who, "off", T + 20);
  assert.equal(ruleFor(mergeMailRules(both, off), who), null);
  assert.equal(ruleFor(mergeMailRules(off, both), who), null);
});

ok("a save made before the first download carries only its change, so it can never put an empty list over the real one", () => {
  const w = settingsWrite(null, { whatsNewSeen: "1.83" }, { ownerName: "", autoLockMin: 15, autoReset: "off", theme: "system" } as Settings, false);
  assert.equal("mailRules" in w.data, false);
  assert.deepEqual(w.changed, ["whatsNewSeen"]);
});

ok("the cards read the joined lists too: a newer small settings record never hides a picked sender, or lets a muted one through", () => {
  const since = "2026-12-01T00:00:00.000Z";
  const rec = (id: string, updatedAt: string, data: unknown) => ({ id, ws: null, kind: "settings", author: null, updatedAt, data });
  const mail = (id: string, from: string, clientId: string, extra: Record<string, unknown> = {}) => ({ id, ws: null, kind: "reply", author: null, updatedAt: null, data: {
    clientId, account: "me@example.test", threadId: "t-" + id, msgIds: ["m"], from, fromName: "Pat", subject: "Hello", snippet: "Hi.", date: "2026-12-02T10:00:00.000Z", count: 1, handled: false, ...extra } });
  const client = { id: "c1", ws: null, kind: "client", author: null, updatedAt: null, data: { name: "Studio North", email: "boss@client.example", ws: "w1", createdAt: "2026-10-01T00:00:00Z" } };
  const lists = setRule(picked, "boss@client.example", "mute", T + 2);
  const full = rec("b1", "2026-12-01T09:00:00.000Z", { mailRules: lists });
  // Every order and age of the small record, and a workspace's own record with other lists in it (never read).
  const other = { ...rec("w9", "2026-12-03T09:00:00.000Z", { mailRules: setRule(setRule(undefined, who, "mute", T + 50), "boss@client.example", "notify", T + 50) }), ws: "w1" };
  for (const at of ["2026-12-02T09:00:00.000Z", "2026-11-01T09:00:00.000Z"]) {
    const small = rec("a0", at, { whatsNewSeen: "1.82" });
    for (const all of [[small, full], [full, small], [other, small, full]]) {
      const docs = [...all, client, mail("r1", who, ""), mail("r2", "boss@client.example", "c1")] as never;
      assert.deepEqual(mailCards(docs, since).map((c) => c.replyId), ["r1"], `${at} ${all.map((d) => d.id)}`);
      const later = [...all, mail("r1", who, "", { remindAt: "2026-12-02T11:00:00.000Z", remindFor: "2026-12-02T10:00:00.000Z" })] as never;
      assert.equal(nextRemind(later, since, Date.parse("2026-12-02T10:30:00Z")), Date.parse("2026-12-02T11:00:00.000Z"));
    }
  }
  // A removal made on the small record (set later) sticks: the card goes.
  const off = rec("a0", "2026-12-02T09:00:00.000Z", { mailRules: setRule(undefined, who, "off", T + 60) });
  assert.equal(mailCards([off, full, mail("r1", who, "")] as never, since).length, 0);
  // No reader of the lists is left on a single settings record.
  const src = readFileSync(new URL("../src/core/mailcards.ts", import.meta.url), "utf8");
  assert.match(src, /return mailRulesOf\(/);
  assert.doesNotMatch(src, /\)\[0\];\s*return \(st\?\.data/);
});

const DASH = new RegExp("[" + String.fromCharCode(0x2013, 0x2014) + "]");
ok("no em or en dashes in the changed files", () => {
  for (const f of ["../src/core/mailcards.ts", "../src/core/mailrules.ts"]) assert.doesNotMatch(readFileSync(new URL(f, import.meta.url), "utf8"), DASH, f);
  assert.doesNotMatch(readFileSync(new URL(import.meta.url).pathname, "utf8"), DASH);
});

console.log(`mail-senders-keep: ${n} passed`);
