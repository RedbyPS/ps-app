// Run: node --experimental-strip-types tests/overlaymail.test.ts
// Reply in the Tab list's email panel (src/core/overlaymail.ts, the developer 10 Nov 2026: "I still don't see the ability to
// reply to emails in the tab overlay"), with FICTIONAL clients, leads and mail. When the Reply button shows, the
// card ids it carries (the same as the pop up cards'), the lead rows the overlay gets, the one setup line the reply
// panel shows while sending is not set up, and the wiring from the overlay to the main page. Nothing here can send:
// Reply only opens the panel (hard rule 7: the developer writes and sends his own replies).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const O = await import("../src/core/overlaymail.ts");
const L = await import("../src/core/leadcards.ts");
const MC = await import("../src/core/mailcards.ts");
const MR = await import("../src/core/mailreply.ts");

let n = 0;
const ok = (name: string, fn: () => unknown) => { fn(); n++; console.log("ok -", name); };
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

// ---------- when the Reply button shows ----------
ok("Master on the Mac, the developer's account, a Gmail client email: Reply shows", () => {
  assert.equal(O.replyButtonShows({ mode: "ps", mail: true, cardId: "m:r1" }), true);
});
ok("Master on the Mac, the developer's account, a lead reply from Instantly: Reply shows", () => {
  assert.equal(O.replyButtonShows({ mode: "ps", mail: true, cardId: "n:e-123" }), true);
});
ok("the website's To-do page and the phone: no Reply (they cannot send; Open and Done stay)", () => {
  for (const mode of ["production", "development", "gos", "web"]) assert.equal(O.replyButtonShows({ mode, mail: true, cardId: "m:r1" }), false, mode);
});
ok("not the developer's account: no Reply (the email feeds are his)", () => {
  assert.equal(O.replyButtonShows({ mode: "ps", mail: false, cardId: "m:r1" }), false);
});
ok("an email Master cannot answer (no id, or an odd one): no Reply", () => {
  for (const cardId of [null, undefined, "", "c:chat", "m:", "m:has space", "x:r1", "m:" + "a".repeat(39)]) assert.equal(O.replyButtonShows({ mode: "ps", mail: true, cardId }), false, String(cardId));
});
ok("sending not set up yet still shows Reply (the panel says what to do instead of the button hiding)", () => {
  // replyButtonShows takes no sign in status at all: Gmail accounts 0 and no Instantly key change nothing here.
  assert.equal(O.replyButtonShows.length, 1);
  assert.equal(O.replyButtonShows({ mode: "ps", mail: true, cardId: "n:e1" }), true);
});

// ---------- the card ids: the same as the pop up cards ----------
ok("a Gmail row carries the card id the pop up card has, so the reply panel finds the same email", () => {
  const client = { id: "c1", ws: null, kind: "client", data: { name: "Northwind Silk", contactName: "Jane Doe", email: "jane@northwindsilk.example", ws: "w1", createdAt: "2026-10-01T00:00:00Z" } };
  for (const id of ["r1", "x".repeat(60)]) {
    const reply = { id, ws: null, kind: "reply", data: { clientId: "c1", account: "ann@example.com", threadId: "t1", msgIds: ["m"], from: "jane@northwindsilk.example",
      fromName: "Jane Doe", subject: "Homepage draft", snippet: "Hi Sam.", date: "2026-10-20T11:00:00.000Z", count: 1, handled: false } };
    const [card] = MC.mailCards([client, reply] as never, "2026-10-20T10:00:00.000Z");
    assert.equal(O.gmailCardId(id), card.id);
    assert.ok(O.cleanReplyCardId(O.gmailCardId(id)));
  }
});
ok("cleanReplyCardId: only m: and n: ids up to 40 characters", () => {
  assert.equal(O.cleanReplyCardId("m:r1"), "m:r1");
  assert.equal(O.cleanReplyCardId("n:abc-123_x"), "n:abc-123_x");
  for (const v of [1, null, {}, "c:x", "m:<b>", "n:" + "a".repeat(39), "javascript:alert(1)"]) assert.equal(O.cleanReplyCardId(v), null);
});

// ---------- lead replies in the panel ----------
const now = Date.parse("2026-11-10T12:00:00.000Z");
const iso = (agoMin: number) => new Date(now - agoMin * 60_000).toISOString();
const rep = (id: string, agoMin: number, x: Record<string, unknown> = {}) => ({ id, threadId: "t-" + id, from: "jane@northwindsilk.example", fromName: "Jane Doe",
  at: iso(agoMin), subject: "Re: Jane, I rebuilt your homepage", opening: "Hi the developer, this looks great. Can we talk on Tuesday?", campaignId: "camp1", url: "https://app.instantly.ai/app/unibox", ...x });
const st = { since: iso(24 * 60) };

ok("an open lead reply becomes a row: first name, company domain, subject, opening, Open in Instantly, card id", () => {
  const [r] = O.leadRows(L.leadCards({ replies: [rep("e1", 3)] }, st, now));
  assert.deepEqual(r, { cardId: "n:e1", who: "Jane", company: "northwindsilk.example", subject: "Re: Jane, I rebuilt your homepage",
    preview: "Hi the developer, this looks great. Can we talk on Tuesday?", at: iso(3), url: "https://app.instantly.ai/app/unibox" });
  assert.equal(O.replyButtonShows({ mode: "ps", mail: true, cardId: r.cardId }), true);
});
ok("a dismissed lead reply (the card's Dismiss, or Done in the panel) is not in the panel", () => {
  const cards = L.leadCards({ replies: [rep("e1", 3)] }, st, now);
  const next = L.leadAnswer(st, cards, "n:e1", "dismiss", now)!;
  assert.equal(O.leadRows(L.leadCards({ replies: [rep("e1", 3)] }, next, now)).length, 0);
});
ok("auto replies never get a row", () => {
  assert.equal(O.leadRows(L.leadCards({ replies: [rep("e2", 3, { opening: "I am out of the office until Monday." })] }, st, now)).length, 0);
});
ok("the overlay's copy of the lead rows is checked: odd rows and other links are dropped, at most 6", () => {
  const good = { cardId: "n:e1", who: "Jane", company: "northwindsilk.example", subject: "Re: hi", preview: "Hi", at: iso(1), url: "https://app.instantly.ai/app/unibox" };
  assert.deepEqual(O.cleanLeadRows([good]), [good]);
  assert.deepEqual(O.cleanLeadRows([{ ...good, url: "https://evil.example/" }, { ...good, cardId: "m:r1" }, { ...good, cardId: "n:bad id" }, null, "x"]), []);
  assert.equal(O.cleanLeadRows(Array.from({ length: 9 }, (_, i) => ({ ...good, cardId: `n:e${i}` }))).length, 6);
  assert.deepEqual(O.cleanLeadRows(null), []);
  assert.deepEqual(O.cleanLeadRows({}), []);
});
ok("client emails and lead replies together, newest first, at most 6", () => {
  const g = (id: string, ago: number) => ({ cardId: `m:${id}`, via: "gmail" as const, replyId: id, who: "Ann", company: null, subject: "s", preview: "", at: iso(ago), url: "https://mail.google.com/", count: 1 });
  const l = (id: string, ago: number) => ({ cardId: `n:${id}`, who: "Jo", company: null, subject: "s", preview: "", at: iso(ago), url: "https://app.instantly.ai/app/unibox" });
  const rows = O.mailRows([g("a", 10), g("b", 1)], [l("x", 5)]);
  assert.deepEqual(rows.map((r) => r.cardId), ["m:b", "n:x", "m:a"]);
  assert.equal(rows[1].via, "instantly");
  assert.equal(rows[1].replyId, undefined);   // Done on a lead row dismisses it (no reply record to mark handled)
  assert.equal(O.mailRows(Array.from({ length: 5 }, (_, i) => g("g" + i, i)), [l("y", 0), l("z", 9)]).length, 6);
});
ok("the mirror keeps the checked rows and tells the panel only on a real change", () => {
  let calls = 0;
  const off = O.leadMirror.subscribe(() => calls++);
  const row = { cardId: "n:e1", who: "Jane", company: null, subject: "", preview: "", at: iso(1), url: "https://app.instantly.ai/app/unibox" };
  O.setLeadMirror([row]); O.setLeadMirror([row]);
  assert.equal(calls, 1);
  assert.equal(O.leadMirror.get().length, 1);
  O.setLeadMirror(null);   // locked: the panel shows none
  assert.equal(O.leadMirror.get().length, 0);
  assert.equal(calls, 2);
  off();
});

// ---------- the reply panel when sending is not set up ----------
ok("not set up: the panel says, once, what to do (Gmail: Connect Gmail for sending; Instantly: Add Instantly key)", () => {
  assert.match(MR.sendSetupHint("gmail", false, true), /Connect Gmail for sending once/);
  assert.match(MR.sendSetupHint("instantly", false, true), /Add Instantly key once/);
  for (const v of ["gmail", "instantly"] as const) assert.doesNotMatch(MR.sendSetupHint(v, false, true), /[\u2013\u2014]/, "no em or en dashes");
});
ok("set up, the Mac not heard from yet, or the Mac's own problem line showing: no extra line", () => {
  assert.equal(MR.sendSetupHint("gmail", true, true), "");
  assert.equal(MR.sendSetupHint("gmail", false, false), "");
  assert.equal(MR.sendSetupHint("instantly", false, true, "The key was refused"), "");
});

ok("Proton (1.65): Send opens only once Bridge is linked on this Mac; a problem code comes along; an older Mac keeps Send open", () => {
  const base = { gmail: [{ account: "ana@example.com", connected: true }], instantly: { saved: false } };
  assert.deepEqual(MR.sendReady("proton", "me@example.com", { ...base, proton: { linked: false } }), { ready: false, problem: "" });
  assert.deepEqual(MR.sendReady("proton", "me@example.com", { ...base, proton: { linked: true } }), { ready: true, problem: "" });
  assert.deepEqual(MR.sendReady("proton", "me@example.com", { ...base, proton: { linked: true, problem: "bridgeDown" } }), { ready: true, problem: "bridgeDown" });
  assert.deepEqual(MR.sendReady("proton", "me@example.com", base), { ready: true, problem: "" }, "no proton field: as before");
  assert.deepEqual(MR.sendReady("proton", "me@example.com", null), { ready: false, problem: "" }, "the Mac not heard from yet");
  // the hint now has a way to show: not linked, no problem line
  const r = MR.sendReady("proton", "me@example.com", { ...base, proton: { linked: false } });
  assert.match(MR.sendSetupHint("proton", r.ready, true, r.problem), /Proton Mail is not linked on this Mac yet/);
});
ok("Gmail and Instantly readiness unchanged: the account (any case) must be connected, Instantly needs a saved key", () => {
  const st = { gmail: [{ account: "ana@example.com", connected: true }, { account: "bo@example.com", connected: false, problem: "Signed out" }], instantly: { saved: true, problem: "Key refused" } };
  assert.deepEqual(MR.sendReady("gmail", "ANA@example.com", st), { ready: true, problem: "" });
  assert.deepEqual(MR.sendReady("gmail", "bo@example.com", st), { ready: false, problem: "Signed out" });
  assert.deepEqual(MR.sendReady("gmail", "cy@example.com", st), { ready: false, problem: "" });
  assert.deepEqual(MR.sendReady("instantly", "x@example.com", st), { ready: true, problem: "Key refused" });
});
ok("the reply window uses sendReady and shows no Gmail or Instantly button for a Proton email", () => {
  const src = readFileSync(new URL("../src/views/ReplyWindow.tsx", import.meta.url), "utf8");
  assert.match(src, /sendReady\(ctx\.via, ctx\.account, status\)/);
  assert.match(src, /ctx\.via === "proton" \? null/);
});

ok("Proton send problems read as words in the waiting list; a lost answer never says Not sent", () => {
  const row = (error?: string, via: "proton" | "gmail" = "proton") => ({ id: "j1", cardId: "p:k1", via, account: "me@example.com", to: "ana@example.com", toName: null, subject: "Re: hi", sendAt: 0, state: "failed" as const, error });
  assert.match(MR.rowText(row("Proton: bridgeDown")), /^Not sent: Proton Mail Bridge is not running/);
  const lost = MR.rowText(row("Proton: maybeSent"));
  assert.match(lost, /It may have gone/); assert.doesNotMatch(lost, /Not sent/);
  assert.equal(MR.rowText(row("Proton: someNewCode")), "Not sent: Proton: someNewCode", "an unknown code stays as the Mac said it");
  assert.equal(MR.rowText(row("Proton: bridgeDown", "gmail")), "Not sent: Proton: bridgeDown", "only Proton rows are read this way");
  assert.equal(MR.rowText(row(undefined)), "Not sent");
});

// ---------- wiring (source checks: the overlay holds no vault, the main page opens the panel) ----------
ok("the email panel has the Reply button, gated by replyRoute, before Open and Done", () => {
  const t = src("src/views/TaskMap.tsx");
  const panel = t.slice(t.indexOf("function ClientMail("), t.indexOf("// ---------- upcoming meetings"));
  assert.match(panel, /replyRoute\(\{ mode: import\.meta\.env\.MODE, mail, cardId: r\.cardId, boxOn: inline, protonOn \}\)/);
  assert.match(panel, /taskMapActions\.replyOpen\(r\.cardId\)/);
  assert.ok(panel.indexOf(">Reply<") < panel.indexOf(">Open<") && panel.indexOf(">Open<") < panel.indexOf(">Done<"));
  assert.match(t, /\(mailOnSnap\(s\) \|\| waOnSnap\(s\)\) && <Slot id="mail">\{mailOnSnap\(s\) && <ClientMail s=\{s\} mail \/>\}/);   // WhatsApp (Master 1.60) rides in the same place
});
ok("the overlay posts Reply and a lead's Done to the main page as a looks patch (Master relays looks from the overlay)", () => {
  const p = src("src/views/MasterApp.tsx");
  assert.match(p, /taskMapActions\.replyOpen = async \(cardId\) => masterPost\(\{ type: "looks", patch: \{ replyOpen: cardId \} \}\)/);
  assert.match(p, /taskMapActions\.leadDone = async \(cardId\) => masterPost\(\{ type: "looks", patch: \{ leadDone: cardId \} \}\)/);
});
ok("the main page opens the panel for a checked id, dismisses only n: ids on Done, and mirrors lead rows for the developer only", () => {
  const s = src("src/master.ts");
  assert.match(s, /const id = cleanReplyCardId\(patch\.replyOpen\); if \(id\) openReplyFor\(id\);/);
  assert.match(s, /cleanReplyCardId\(patch\.leadDone\); if \(id && id\.startsWith\("n:"\)\) mailCardMessage/);
  assert.match(s, /const leads = unlocked && mailOnSnap\(s\) \? leadRowsBoth\(/);
  assert.match(s, /setLeadMirror\(st\.unlocked \? st\.leads : null\)/);
});
ok("the card's Reply and the panel's Reply go the same way, and nothing in it sends", () => {
  const e = src("src/replyengine.ts");
  assert.match(e, /m\.action === "reply" && typeof m\.id === "string"\) \{ openReplyFor\(m\.id\); return true; \}/);
  const fn = e.slice(e.indexOf("export function openReplyFor("), e.indexOf("/** Settings' \"Reply from Master\" row"));
  assert.match(fn, /type: "reply:open"/);
  assert.doesNotMatch(fn, /reply:queue|reply:send|fetch\(/);
});
ok("the pop up cards keep their Reply on the Mac (mailcards.ts reply: true in Master mode)", () => {
  const m = src("src/mailcards.ts");
  assert.match(m, /const REPLY = import\.meta\.env\.MODE === "ps" \? \{ reply: true \} : \{\};/);
  assert.equal((m.match(/\.\.\.REPLY/g) || []).length, 3);   // client email, lead and WhatsApp cards;
});
ok("the Reply window route is still there after the V1.44 web app merge", () => {
  const a = src("src/App.tsx");
  assert.match(a, /if \(MASTER_MAC && p === "\/reply-window"\) return "reply-window";/);
  assert.match(a, /if \(r === "reply-window"\) \{ startReplyWindow\(\); return <ReplyWindow \/>; \}/);
});
ok("the reply panel shows the setup line under From", () => {
  const w = src("src/views/ReplyWindow.tsx");
  assert.match(w, /const setupHint = ctx \? sendSetupHint\(ctx\.via, ready, !!status, problem\) : "";/);
  assert.match(w, /\{setupHint && <div className="rw-hint rw-hint-row rw-setup" role="note">\{setupHint\}<\/div>\}/);
});

// ---------- Master 1.65: the panel's Reply opens the same reply window the pop up cards open ----------
const R = (o: Partial<Parameters<typeof O.replyRoute>[0]>) => O.replyRoute({ mode: "ps", mail: true, cardId: "m:r1", boxOn: true, protonOn: false, ...o });
ok("Mac: Gmail, Instantly and Proton rows all open the reply window, even with the small box switched on", () => {
  assert.equal(R({}), "window");
  assert.equal(R({ cardId: "n:abc" }), "window");
  assert.equal(R({ cardId: "p:k1", protonOn: true }), "window");
  assert.equal(R({ boxOn: false }), "window");
});
ok("Mac: a Proton row with the Proton switch off, or a bad card id, has no Reply", () => {
  assert.equal(R({ cardId: "p:k1", protonOn: false }), "none");
  assert.equal(R({ cardId: "x:1" }), "none");
  assert.equal(R({ cardId: null }), "none");
});
ok("website and phone: the small box in the row when it is on, otherwise no Reply; never a window, never Proton", () => {
  assert.equal(R({ mode: "production" }), "box");
  assert.equal(R({ mode: "production", boxOn: false }), "none");
  assert.equal(R({ mode: "production", cardId: "p:k1", protonOn: true }), "none");
});
ok("Client emails off on the Mac: Gmail and Instantly rows keep the old rule (no window)", () => {
  assert.equal(R({ mail: false }), "box");
  assert.equal(R({ mail: false, boxOn: false }), "none");
});
ok("a Proton email becomes the same reply context as Gmail: from, to, quote, via proton, no thread", () => {
  const c = MR.ctxFromProton("p:k1", { from: "jane@northwind.example", fromName: "Jane Doe", subject: "Draft", snippet: "Hello", date: "2026-11-17T10:00:00Z" }, "Me@Example.com");
  assert.equal(c?.via, "proton");
  assert.equal(c?.account, "me@example.com");
  assert.equal(c?.to, "jane@northwind.example");
  assert.equal(c?.threadId, null);
  assert.equal(c?.quote.text, "Hello");
  assert.equal(MR.ctxFromProton("p:k1", { from: "jane@northwind.example", fromName: null, subject: "", snippet: "", date: "" }, ""), null);
});
ok("the panel sends the click to the reply window (replyOpen), and the window still sends only on its own Send", () => {
  const t = src("src/views/TaskMap.tsx");
  assert.match(t, /const route = replyRoute\(/);
  assert.match(t, /taskMapActions\.replyOpen\(r\.cardId\)/);
  assert.ok(O.cleanReplyCardId("p:k1"));
});

console.log(`\n${n} checks passed`);
