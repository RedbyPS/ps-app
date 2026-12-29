// The corner cards in both Mac designs (2.00, Sources/MacLookCards.swift): the page inside Toast.swift, taken out word for word,
// in ONE muted headless Brave with a throwaway profile and no network. Fictional cards. Master is never started.
//   node tests/mac-look-cards-test.mjs <out dir> [<older Sources folder, to prove off is that page>]
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const OUT = process.argv[2], OLD = process.argv[3], SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "Sources");
mkdirSync(OUT, { recursive: true });
let passed = 0, failed = 0;
const ok = (n, good, more = "") => { if (good) { passed++; console.log("ok - " + n); } else { failed++; console.log("FAIL - " + n, more); } };

// ---------- out of the Swift files ----------
const raw = (dir, file, name) => { const m = new RegExp(`static let ${name} = #"""\\n([\\s\\S]*?)\\n *"""#`).exec(readFileSync(join(dir, file + ".swift"), "utf8")); if (!m) throw new Error(`${file}.${name} not found`); return m[1]; };
const pageOf = (dir) => raw(dir, "Toast", "page").replace(/\\#\((\w+)\.(css|js)\)/g, (_m, f, n) => raw(dir, f, n));
const notesOf = (dir) => raw(dir, "NotesCard", "page");
const page = pageOf(SRC), notes = notesOf(SRC), iconCss = raw(SRC, "MacLookCards", "iconCss"),
  oldIcons = process.env.ICONS === "old" || /static let oldIconColours = true/.test(readFileSync(join(SRC, "MacLookCards.swift"), "utf8")),   // ICONS=old: with the old icon colours, before the developer has answered
  css = raw(SRC, "MacLookCards", "css") + (oldIcons ? iconCss : ""), code = raw(SRC, "MacLookCards", "code"), notesCss = raw(SRC, "MacLookCards", "notesCss");
const notesCode = /static func notesJs[\s\S]*?#"([\s\S]*?)"# \+/.exec(readFileSync(join(SRC, "MacLookCards.swift"), "utf8"))[1];
const js = (on, play, lay = "window.__note.reveal(false)") => code.replaceAll("LAY()", lay) + `(${on},${play},${JSON.stringify(css)})`;
const notesJs = (on, play) => notesCode + `(${on},${play},${JSON.stringify(notesCss)})`;
if (OLD) ok("off: the cards' page and the notes page are the older version's, byte for byte", pageOf(OLD) === page && notesOf(OLD) === notes);
ok("no long dashes, no comments in the look", !/[–—]|\/\*/.test(css + notesCss + code));

// ---------- Brave ----------
const profile = mkdtempSync(join(tmpdir(), "mac-look-")), PORT = 9471;
const brave = spawn("/Applications/Brave Browser.app/Contents/MacOS/Brave Browser", ["--headless=new", "--mute-audio", `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, "--remote-allow-origins=*", "--use-mock-keychain",
  "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-sync", "--disable-background-networking", "--disable-component-update", "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
let log = ""; brave.stderr.on("data", (d) => { log += d; });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const done = async (code) => { try { brave.kill(); } catch { /* gone */ } await sleep(500); rmSync(profile, { recursive: true, force: true, maxRetries: 5 }); process.exit(code); };
try {
  let url; for (let i = 0; i < 80 && !url; i++) { try { url = (await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl; } catch { await sleep(200); } }
  if (!url) throw new Error("Brave did not start: " + log.slice(0, 600));
  const ws = new WebSocket(url); await new Promise((r) => ws.addEventListener("open", r, { once: true }));
  let seq = 0; const waits = new Map(), errors = [];
  ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id) { const w = waits.get(m.id); waits.delete(m.id); m.error ? w[1](new Error(JSON.stringify(m.error))) : w[0](m.result); } else if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); });
  const send = (method, params = {}, sessionId) => new Promise((a, b) => { const id = ++seq; waits.set(id, [a, b]); ws.send(JSON.stringify({ id, method, params, sessionId })); });
  const { targetId } = await send("Target.createTarget", { url: "about:blank" }), { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const S = (m, p) => send(m, p, sessionId);
  await S("Page.enable"); await S("Runtime.enable"); await S("Emulation.setFocusEmulationEnabled", { enabled: true });
  const ev = async (x) => { const r = await S("Runtime.evaluate", { expression: x, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception?.description || r.exceptionDetails.text) + "\n in " + x.slice(0, 200)); return r.result.value; };
  const motion = (calm) => S("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: calm ? "reduce" : "no-preference" }] });
  const open = async (html, h = 900, w = 392) => { await S("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 2, mobile: false });
    await S("Page.navigate", { url: "about:blank" }); await sleep(40);   // a fresh page: no timer of the last one runs on
    await S("Page.setDocumentContent", { frameId: (await S("Page.getFrameTree")).frameTree.frame.id, html });
    await ev(`window.__posts=[];window.webkit={messageHandlers:{note:{postMessage(s){__posts.push(JSON.parse(s))}},notes:{postMessage(s){__posts.push(JSON.parse(s))}}}};document.documentElement.style.background='#33383f';0`); };
  const shot = async (file, h) => { const { data } = await S("Page.captureScreenshot", { format: "png", ...(h ? { clip: { x: 0, y: 0, width: 392, height: h, scale: 1 } } : {}) }); if (file) writeFileSync(join(OUT, file + ".png"), Buffer.from(data, "base64")); return data; };
  // The same picture again, soon: a busy Mac repaints late, so it is asked for up to 3 s. What is really left behind stays, and fails.
  const again = async (file, want) => { for (let i = 0; ; i++) { if (await shot(file) === want) return true; if (i === 12) return false; await sleep(250); } };
  // A picture that has settled: two in a row the same.
  const settled = async (file) => { let a = await shot(file); for (let i = 0; i < 12; i++) { await sleep(120); const b = await shot(file); if (a === b) break; a = b; } return a; };
  const add = (c) => ev(`window.__note.add(${JSON.stringify(c)});0`);

  // ---------- every kind of card ----------
  const at = new Date(Date.now() - 4 * 6e4).toISOString(), soon = new Date(Date.now() + 10 * 6e4 + 9e3).toISOString(), rem = { start: 15, step: 5, min: 5, max: 240 };
  const K = {
    soon: { id: "x:1", kind: "meet", tone: "soon", title: "Bakery menu review", sub: "Starts in 10 minutes", callAt: soon, join: "https://meet.google.com/", body: "With Nora Finch" },
    mail: { id: "m:1", kind: "meet", tone: "mail", icon: "mail", title: "Nora Finch", sub: "The menu, one small change", body: "This looks lovely. Could the cinnamon buns move to the top of the page?", at, url: "https://mail.google.com/", reply: true, dismiss: true, sticky: true, remind: rem },
    whatsapp: { id: "m:2", kind: "meet", tone: "mail", icon: "whatsapp", title: "Owen", sub: "WhatsApp", body: "Can we start in March?", at, reply: true, dismiss: true, sticky: true, remind: rem },
    lead: { id: "n:1", kind: "meet", tone: "lead", icon: "reply", title: "Lena replied in Instantly", sub: "Quick question", body: "Sounds interesting, can you send more details?", at, url: "https://app.instantly.ai/", dismiss: true, sticky: true, remind: rem },
    done: { id: "c:1", kind: "meet", tone: "done", icon: "done", title: "Bakery launch", sub: "Claude finished", at, dismiss: true, sticky: true, life: 600, remind: { start: 2, step: 1, min: 1, max: 240 } },
    ai: { id: "ai:1", kind: "meet", tone: "ai", icon: "ai", title: "The menu page is ready", sub: "Claude", body: "I moved the buns to the top.\nThe opening hours are in the footer.\nThe newsletter waits for Nora.\nThe photos come on Thursday.", at, dismiss: true, markDone: true, sticky: true, remind: rem },
    squad: { id: "g:1", kind: "meet", tone: "squad", icon: "chat", title: "Iris", sub: "The squad", body: "Who is in on Friday?", at, dismiss: true, reply: true, sticky: true },
    booked: { id: "b:1", kind: "meet", tone: "booked", title: "Portfolio feedback with Iris", sub: "Booked", callAt: soon, body: "Tomorrow at 11:00" },
    msg: { id: "b:2", kind: "meet", tone: "msg", title: "Owen wrote about the call", sub: "Can we move it?", callAt: soon, url: "https://mail.google.com/", sticky: true },
    "soon-warn": { id: "b:3", kind: "meet", tone: "soon-warn", title: "Tidewater weekly call", sub: "Not accepted yet", callAt: soon, sticky: true },
    cancel: { id: "b:4", kind: "meet", tone: "cancel", title: "Tidewater weekly call", sub: "Cancelled", callAt: soon, url: "https://mail.google.com/", sticky: true },
    declined: { id: "b:5", kind: "meet", tone: "declined", title: "Owen declined", sub: "Tidewater weekly call", sticky: true },
    ok: { id: "w:1", kind: "meet", tone: "ok", icon: "wifi", title: "Back online", sub: "After 2 minutes" },
    warn: { id: "w:2", kind: "meet", tone: "warn", icon: "globe", title: "The internet is slow", sub: "Under 1 Mbps", sticky: true },
    bad: { id: "w:3", kind: "meet", tone: "bad", icon: "plug", title: "No internet", sub: "Since a minute", sticky: true },
    info: { id: "w:4", kind: "meet", tone: "info", icon: "swap", title: "New network", sub: "Studio" },
    plain: { title: "Calendar refreshed: 12 events" },
    plainmail: { title: "Jane just sent an email", sub: "Homepage draft", body: "Loved the draft! Can we move the banner up a little?", url: "https://mail.google.com/" },
    question: { id: "eod", sticky: true, title: "Shall I end my day now?", sub: "Friday is still open", body: "End my day saves what you ticked and resets the list. You can undo it.", actions: [{ id: "end", label: "End my day" }, { id: "snooze", label: "Not yet" }] },
    pill: { id: "pv:1", title: "New notification", sub: "Private mode is on", pill: true, sticky: true },
  };
  const fits = `(function(){var c=document.querySelector('#list>.card').getBoundingClientRect(),bad=[];document.querySelectorAll('#list>.card *').forEach(function(e){if(e.closest('.was')||!e.offsetParent)return;var r=e.getBoundingClientRect();if(r.width&&(r.right>c.right+1||r.bottom>c.bottom+1||r.left<c.left-1))bad.push(e.className||e.tagName)});return bad.join(',')})()`;
  await motion(true);   // stills: no card is caught half way in
  let same = 0; const heights = {};
  for (const [name, c] of Object.entries(K)) {
    await open(page, 330); await add(c); await sleep(660);
    if (name === "ai") { await ev("window.__note.reveal(false);0"); await sleep(660); }   // 1.94 adds Read more after it laid the card out: laid out once more, as any next card does
    if (name === "done") await ev("document.querySelectorAll('.bul,.ago').forEach(function(e){e.style.visibility='hidden'});0");   // its dot shrinks as its time runs, whatever the design
    const before = await settled(name + "-old"), h0 = await ev("document.querySelector('#list>.card').offsetHeight");
    await ev(js(true, true)); await sleep(30); await shot(name + "-new");
    const h1 = await ev("document.querySelector('#list>.card').offsetHeight"), out = await ev(fits); heights[name] = [h0, h1];
    ok(`${name}: everything is inside the card in the new design`, out === "", out);
    await ev(js(false, true)); await sleep(660);   // the list itself shrinks a moment after its cards (Toast.swift layout)
    let back = await shot(name + "-back"); for (let i = 0; i < 12 && back !== before; i++) { await sleep(250); back = await shot(name + "-back"); }   // a repaint can still be on its way
    if (back === before && !(await ev("document.getElementById('mm')"))) same++; else ok(`${name}: off again is the same picture`, false);
  }
  ok(`off again is the same picture, pixel for pixel (${same} kinds)`, same === Object.keys(K).length);
  console.log("heights old, new:", JSON.stringify(heights));

  // The icons: with the old colours each kind has its own again, readable on its floor; without them they are all the design's one.
  { const seen = new Set(), low = []; for (const k of ["soon", "mail", "lead", "done", "ai", "squad", "booked", "bad", "warn"]) { await open(page, 330); await add(K[k]); const ic = "(function(){var g=getComputedStyle(document.querySelector('.ic'));return g.color+' '+g.backgroundColor})()", was = await ev(ic); await ev(js(true, false, ""));
      const [c, f] = JSON.parse(await ev("JSON.stringify([getComputedStyle(document.querySelector('.ic')).color,getComputedStyle(document.querySelector('.card')).backgroundColor])"));
      const lum = (x) => { const v = x.match(/[\d.]+/g).slice(0, 3).map((n) => { n /= 255; return n <= .03928 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4; }); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; }, r = (Math.max(lum(c), lum(f)) + .05) / (Math.min(lum(c), lum(f)) + .05);
      if (r < 4.5) low.push(`${k} ${r.toFixed(1)}`); { const is = await ev(ic); if (oldIcons && is !== was) low.push(`${k} was ${was} is ${is}`); }; seen.add(c); }
    ok(oldIcons ? "the icons have their old colours, all readable" : "the icons have the design's colours, all readable", !low.length && (oldIcons ? seen.size >= 7 : seen.size === 2), JSON.stringify([low, [...seen]])); }

  // ---------- private mode ----------
  await open(page, 330); await add(K.mail); await ev("window.__note.privacy(true);0"); await ev(js(true, true)); await sleep(30); await shot("private-new");
  ok("private mode: still the pill, nothing said", await ev("getComputedStyle(document.querySelector('.card>.in')).display") === "none");

  // ---------- his own colours still win ----------
  const L = { c: "#1fe0ff", top: "#103a44", bot: "#0b1a1e", icBg: "#14525f", ic: "#a5f3ff", sub: "#b6f5ff", rem: "#17606f", remHi: "#1c7486", line: "#7fe9fb", btn: "#1fe0ff", ink: "#04181c" };
  for (const first of ["look", "design"]) {
    await open(page, 900); const look = `window.__note.look(${JSON.stringify({ mail: L, other: L })});0`;
    if (first === "look") await ev(look); await ev(js(true, false, "")); for (const k of ["mail", "plainmail", "soon"]) await add(K[k]); if (first === "design") await ev(look); await sleep(300);
    const g = (sel, p) => ev(`getComputedStyle(document.querySelector('${sel}')).${p}`);
    ok(`his colours win (${first} first)`, (await g(".t-mail", "backgroundImage")).includes("gradient") && await g(".t-mail .sub", "color") === "rgb(182, 245, 255)" && await g(".t-mail .ic", "backgroundColor") === "rgb(20, 82, 95)" && await g(".t-mail .acts button.rem", "backgroundColor") === "rgb(23, 96, 111)"
      && await g(".card:not(.meet) .dot", "backgroundColor") === "rgb(31, 224, 255)" && (await g(".card:not(.meet)", "backgroundImage")).includes("gradient"));
    ok(`a kind he left alone is new (${first} first)`, await g(".t-soon", "backgroundColor") === "rgb(28, 9, 10)" && await g(".t-soon", "backgroundImage") === "none");
    if (first === "look") await shot("own-colours-new");
  }

  // ---------- the change itself, with work in progress ----------
  await motion(false);
  await open(page, 1500); await ev("window.__note.max(1500);0");
  for (const k of ["done", "mail", "plainmail", "squad"]) await add(K[k]);
  await sleep(900);
  await ev(`document.querySelector('.t-squad .rep').click();0`);
  await ev(`(function(){var t=document.querySelector('.t-squad textarea');t.focus();t.value='I am in on Fri';t.setSelectionRange(2,5);window.__els=[].slice.call(document.querySelectorAll('#list>.card'));window.__ta=t;__posts.length=0})()`);
  await sleep(700);
  const state = `JSON.stringify({els:[].slice.call(document.querySelectorAll('#list>.card')).every(function(e,i){return e===__els[i]})&&document.querySelectorAll('#list>.card').length===__els.length,ta:document.querySelector('.t-squad textarea')===__ta&&__ta.value,sel:[__ta.selectionStart,__ta.selectionEnd],focus:document.activeElement===__ta,was:document.querySelectorAll('.was').length,left:document.querySelectorAll('#mmturn').length,style:__els.map(function(e){return e.style.height}).join('')})`;
  const want = JSON.stringify({ els: true, ta: "I am in on Fri", sel: [2, 5], focus: true, was: 0, left: 0, style: "" });
  const still = "document.querySelectorAll('.when,.ago,.life,.bul').forEach(function(e){e.style.visibility='hidden'});0";
  await ev(still);
  const y = `JSON.stringify(__els.map(function(e){var r=e.getBoundingClientRect();return [Math.round(r.top),Math.round(r.height)]}).sort(function(a,b){return a[0]-b[0]}))`;
  const y0 = await ev(y), pic0 = await settled("work-old");
  // Frame by frame: every animation held at the same moment.
  let first = "";
  const frames = async (tag, on) => {
    await ev(`(function(){var P=['color','backgroundColor','backgroundImage','borderTopColor','borderTopWidth','borderTopLeftRadius','fontSize','fontWeight','paddingLeft','paddingTop','marginLeft','minHeight','display'];window.__look=__els.map(function(c){return [c].concat([].slice.call(c.querySelectorAll('*'))).map(function(e){var s=getComputedStyle(e),o={};P.forEach(function(p){o[p]=s[p]});return o})})})()`);
    // The pictures take longer than the change: its own end waits until they are taken.
    await ev(`window.__st=window.__st||window.setTimeout;window.setTimeout=function(f,t){if(t===220){window.__later=f;return 0}return __st.apply(window,arguments)};0`);
    await ev(js(on, true)); const marks = [];
    for (const t of [0, 50, 100, 150, 199]) { await ev(`document.getAnimations().forEach(function(a){if(/mmwas|height|transform|opacity|top|color/.test(a.animationName||a.transitionProperty||'')){a.pause();a.currentTime=${t}}});0`); await shot(`frame-${tag}-${String(t).padStart(3, "0")}`); marks.push(JSON.parse(await ev(y)));
      if (!t) first = await ev(`(function(){var bad=[],P=['color','backgroundColor','backgroundImage','borderTopColor','borderTopWidth','borderTopLeftRadius','fontSize','fontWeight','paddingLeft','paddingTop','marginLeft','minHeight','display'];document.querySelectorAll('.was').forEach(function(w){var all=[w.firstChild].concat([].slice.call(w.firstChild.querySelectorAll('*'))),was=__look[__els.indexOf(w.parentNode)];all.forEach(function(e,i){var c=getComputedStyle(e);P.forEach(function(p){if(c[p]!==was[i][p])bad.push((e.className||e.tagName)+' '+p+' '+was[i][p]+' > '+c[p])})})});return bad.slice(0,8).join('; ')})()`); }
    await ev("window.setTimeout=__st;document.getAnimations().forEach(function(a){if(a.playState==='paused')a.finish()});__later();0");
    return marks;
  };
  const m1 = await frames("to-new", true);
  await sleep(350); const s1 = await ev(state); ok("to new: the typed words, the cursor, the keyboard and every card stay", s1 === want, s1);
  const y1 = JSON.parse(await ev(y));
  ok("to new: at the first moment every card still looks as it did", first === "", first);
  ok("to new: it starts where it was", JSON.stringify(m1[0]) === y0, JSON.stringify([m1[0], y0]));
  ok("to new: every card moves one way only, to its place", y1.every((e, i) => [0, 1].every((k) => { const v = [...m1.map((f) => f[i][k]), e[k]]; return v.every((x, j) => !j || x >= v[j - 1] - 1) || v.every((x, j) => !j || x <= v[j - 1] + 1); })), JSON.stringify([m1, y1]));
  ok("to new: no card covers another at any moment", [...m1, y1].every((f) => f.every((e, i) => !i || e[0] >= f[i - 1][0] + f[i - 1][1])), JSON.stringify(m1));
  await shot("work-new");
  const m2 = await frames("to-old", false);
  await sleep(350); const s2 = await ev(state); ok("back to old: the same", s2 === want, s2);
  ok("to old: at the first moment every card still looks new", first === "", first);
  ok("back to old: every card is where it was", await ev(y) === y0 && JSON.stringify(m2[0]) === JSON.stringify(y1));
  await sleep(700); ok("back to old: the same picture, pixel for pixel", await again("work-back", pic0));
  const p = await ev("JSON.stringify(__posts)"); ok("nothing was answered, closed, opened or typed over: only sizes were sent", JSON.parse(p).every((x) => x.type === "size"), p);

  // Fast and many: twenty times, some in the middle of the last change.
  for (let i = 0; i < 20; i++) { await ev(js(i % 2 === 0, true)); await sleep([5, 60, 130, 260][i % 4]); }
  await sleep(1000); const s3 = await ev(state); ok("twenty changes, some half way: nothing lost, nothing left behind", s3 === want && !(await ev("!!document.getElementById('mm')")), s3);
  ok("twenty changes: the same picture", await again("work-twenty", pic0));
  await ev(js(false, true)); await ev(js(true, true)); await ev(js(true, true)); await sleep(300); ok("the same word twice changes nothing", (await ev("document.querySelectorAll('#mm').length")) === 1 && await ev(state) === want);
  // A new card in the middle of a change.
  await ev(js(false, true)); await sleep(80); await add(K.question); await sleep(1300);
  ok("a card that arrives in the middle lands right", await ev(`(function(){var r=[].map.call(document.querySelectorAll('#list>.card'),function(c){var b=c.getBoundingClientRect();return [b.top,b.bottom]}).sort(function(a,b){return a[0]-b[0]});for(var i=1;i<r.length;i++)if(Math.abs(r[i][0]-r[i-1][1]-10)>1.5)return false;return r.length===5})()`));

  // The remind time being typed, and a card's own time.
  await open(page, 700); await add(K.mail); await sleep(800); await ev(`document.querySelector('.rv').click();var i=document.querySelector('input.rt');i.focus();i.value='1h3';i.setSelectionRange(3,3);window.__i=i;__posts.length=0;0`);
  await ev(js(true, true)); await sleep(400); { const r = await ev("JSON.stringify([document.querySelector('input.rt')===__i,__i.value,document.activeElement===__i,__i.selectionStart,__posts.filter(function(p){return p.type!=='size'}),document.querySelectorAll('input').length])"); ok("a remind time half typed stays", r === '[true,"1h3",true,3,[],1]', r); }
  await open(page, 700); await add({ ...K.ai, life: 20 }); await sleep(900); const l0 = await ev("window.__note.lives()[0].left"); await ev(js(true, true)); await sleep(300); const l1 = await ev("window.__note.lives()[0].left");
  ok("a card's own time runs on", l1 < l0 && l0 - l1 < .06, `${l0} ${l1}`);

  // A shut stack: only the newest and "+N"; then under the island and above it.
  for (const [name, mode] of [["corner", "{on:false}"], ["island", "{on:true,up:false,ix:196,iw:330}"], ["above", "{on:true,up:true,ix:196,iw:330}"]]) {
    await open(page, 420); await ev(`window.__note.mode(${mode});window.__note.stack(true);0`); await add(K.mail); await add(K.soon); await sleep(1100);
    const k0 = await ev("JSON.stringify(window.__note.stk())"); await ev(js(true, true)); await sleep(1000); const k1 = await ev("JSON.stringify(window.__note.stk())");
    const cut = (s) => { const { badgeTop, badgeBottom, ...r } = JSON.parse(s); return JSON.stringify(r); };
    ok(`a shut stack stays shut (${name})`, cut(k0) === cut(k1) && JSON.parse(k1).shut && JSON.parse(k1).badge === "+1", k0 + k1); await shot(`stack-${name}-new`);
  }
  await motion(true); await open(page, 700); await add(K.soon); await sleep(60); await ev(js(true, true)); ok("Reduce Motion: at once, nothing laid over it", (await ev("document.querySelectorAll('.was').length+document.getAnimations().length")) === 0);
  await motion(false); await open(page, 300); await ev(js(true, false, "")); ok("a page that just opened is new before its first card, and sends nothing", await ev("!!document.getElementById('mm')&&__posts.length===0"));

  // ---------- the meeting notes card ----------
  await motion(true); await open(notes, 260, 340); await ev(`window.__notes.set({id:'nc:1',title:'Bakery menu review',items:[{id:'a',text:'Ask about the opening hours'},{id:'b',text:'Photos on Thursday',every:true}],snooze:[5,15,30]});0`); await sleep(60);
  const n0 = await settled("notes-old"), nh = await ev("document.getElementById('card').offsetHeight"); await ev(notesJs(true, true)); await sleep(30); await shot("notes-new");
  ok("the notes card keeps its size", await ev("document.getElementById('card').offsetHeight") === nh); await ev(notesJs(false, true)); await sleep(300); ok("the notes card: off again is the same picture", await again("notes-back", n0));
  ok("no error on any page", errors.length === 0, errors.join("\n"));
} catch (e) { failed++; console.log("FAIL - stopped:", e.stack || e, "\nBrave said:", log.slice(-1500)); }
console.log(`mac-look-cards-test: ${passed} passed, ${failed} failed`);
await done(failed ? 1 : 0);
