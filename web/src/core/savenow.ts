// Master 1.74: an edit made just before Master updates, reloads or quits is saved first (the developer, 22 Nov 2026: "when I make
// updates to my checklist, on update it sometimes deletes the updates I made recently"). Three things could still be lost
// when the page went away: text typed in an open box that was never left (most boxes save when you leave them), a save
// still waiting a moment to group fast typing (Notes), and a save on its way to storage (encrypting, then written).
// saveNow leaves the open box (its own save runs, as if you clicked away), runs every waiting save at once, then waits until
// every save has reached this device's storage (core/vault.ts settled), never longer than a few seconds.
// Who calls it: the Mac before it quits (an app update and its relaunch, the Hatch scene's restart, Quit) and before it
// reloads a page for a new web build (mac/Sources/main.swift, window.__psSaveNow), the Refresh button and the website's
// update note before they reload, the phone before it installs an update, and every page when it is hidden or closed
// (waiting saves only: the open box stays open). Tested in tests/savenow.test.ts.

type Flush = () => unknown;
/** "always": a save that waits (a debounce), run when the page hides too. "leave": something typed that is only saved
 *  when Master really goes away (a new mini task not yet added with Enter), never when the page merely hides. */
type When = "always" | "leave";
const waiting = new Map<Flush, When>();

/** A save that waits: saveNow can run it at once. Returns the call that takes it off again. */
export function holdEdit(flush: Flush, when: When = "always"): () => void {
  const f: Flush = () => flush();   // its own entry, even when the same function is held twice
  waiting.set(f, when);
  return () => { waiting.delete(f); failedBy.delete(f); };   // the editor let go of it
}

/** Web review closeout: an editor that hands its draft over (and empties its box) registers here instead. The draft taken is
 *  held by this registration until THAT draft's save is acknowledged; a refused save keeps it and every later save round
 *  tries it again (an empty box adds nothing and clears nothing). Only its acknowledged save, or the person's explicit
 *  discard, lets it go: the editor closing does not. `scope` names the account it was typed in; it is tried again only
 *  while that account is open. */
type Held<T> = { draft: T; submit: (d: T) => unknown; scope: string | null; scopeNow: () => string | null; busy: boolean; failed: boolean };
const heldDrafts = new Set<Held<unknown>>();
/** holdDraft's own flushes: their answer is tracked by the held draft itself (send), not as an editor's opaque answer. */
const draftFlushes = new Set<Flush>();
export function holdDraft<T>(take: () => T | null | undefined, submit: (d: T) => unknown, when: When = "always", scopeNow: () => string | null = () => null): (() => void) & { discard: () => void } {
  const mine = new Set<Held<T>>();
  const f: Flush = () => {
    const d = take();
    if (d === null || d === undefined) return;
    const h: Held<T> = { draft: d, submit, scope: scopeNow(), scopeNow, busy: false, failed: false };
    mine.add(h); heldDrafts.add(h as Held<unknown>);
    return send(h as Held<unknown>);
  };
  waiting.set(f, when); draftFlushes.add(f);
  const release = (() => { waiting.delete(f); draftFlushes.delete(f); }) as (() => void) & { discard: () => void };   // closing keeps what it handed over
  release.discard = () => { waiting.delete(f); draftFlushes.delete(f); for (const h of mine) heldDrafts.delete(h as Held<unknown>); mine.clear(); };   // the person discarded it
  return release;
}
/** Closeout 2: one hand over with no editor behind it (an Enter that empties its box, core/drafts.ts handDraft): held and
 *  tried again exactly like a holdDraft draft, until its own acknowledgement. */
export function handOff<T>(draft: T, submit: (d: T) => unknown, scopeNow: () => string | null = () => null): Promise<unknown> {
  const h: Held<T> = { draft, submit, scope: scopeNow(), scopeNow, busy: false, failed: false };
  heldDrafts.add(h as Held<unknown>);
  return send(h as Held<unknown>);
}
/** Closeout 2: a save whose box keeps its text until it answers (views/project/bits.tsx ListEditor): not saved meanwhile. */
export function trackAck<T>(p: Promise<T>): Promise<T> {
  pendingAcks.add(p);
  const off = () => { pendingAcks.delete(p); };
  p.then(off, off);
  return p;
}
/** The vault opened again (an unlock, a covered vault resumed): every held draft of that account is tried again now. */
export function retryHeldDrafts(): number { return retryHeld().length; }
function send(h: Held<unknown>): Promise<unknown> {
  h.busy = true;
  let r: unknown;
  try { r = h.submit(h.draft); } catch (e) { r = Promise.reject(e); }
  const p = Promise.resolve(r);
  pendingAcks.add(p);
  p.then(() => { heldDrafts.delete(h); }, () => { h.failed = true; }).finally(() => { h.busy = false; pendingAcks.delete(p); });
  return p;
}
/** Every held draft not on its way: tried again (only in the account it was typed in). */
function retryHeld(): Promise<unknown>[] {
  const out: Promise<unknown>[] = [];
  for (const h of [...heldDrafts]) {
    if (h.busy) continue;
    let same = false;
    try { same = h.scopeNow() === h.scope; } catch { same = false; }
    if (same) out.push(send(h));
  }
  return out;
}

/** Every waiting save, at once (leaving: the "leave" ones too). A failing one never stops the others. */
export function flushWaiting(leaving = false): number {
  return flushWaitingAll(leaving).n;
}
/** 1.93 Grace (native review 2): every waiting save, at once, with what each returned (a promise is its acknowledgement:
 *  the live editor's own save, e.g. a mini task awaiting Enter, has reached the vault's queue when it settles). */
function flushWaitingAll(leaving: boolean): { n: number; acks: Promise<unknown>[]; failed: boolean } {
  let n = 0, failed = false;
  const acks: Promise<unknown>[] = retryHeld();
  for (const [f, when] of [...waiting]) {
    if (when === "leave" && !leaving) continue;
    try { const r = f(); if (r && typeof (r as Promise<unknown>).then === "function") acks.push(draftFlushes.has(f) ? r as Promise<unknown> : track(f, r as Promise<unknown>)); n++; }   // nothing new handed over never clears a failure
    catch { failed = true; failedBy.add(f); /* that one is not saved (it stays unsaved until it saves), the rest still save */ }
  }
  return { n, acks, failed };
}
/** Web review round 3: every editor flush's answer still outstanding, from any round (a save, a seal, a page hiding), kept
 *  until it settles. An editor hands its draft to its first flush; while that answer is outstanding nothing on this page is
 *  saved, whatever a later round (with nothing new to hand over) answers. */
const pendingAcks = new Set<Promise<unknown>>();
/** Editors whose latest flush failed (its answer rejected or it threw): their draft is not saved until a later flush of the
 *  same editor answers well, or the editor lets go of it (holdEdit's release: closed, or the draft deliberately discarded). */
const failedBy = new Set<Flush>();
const latest = new Map<Flush, Promise<unknown>>();
function track(f: Flush, p: Promise<unknown>): Promise<unknown> {
  pendingAcks.add(p);
  latest.set(f, p);
  const done = (ok: boolean) => {
    pendingAcks.delete(p);
    if (latest.get(f) !== p) return;   // an older answer never overrides a newer one
    latest.delete(f);
    if (!ok && waiting.has(f)) failedBy.add(f);   // closeout: cleared only when the editor lets go of it (holdDraft for handed over drafts)
  };
  p.then(() => done(true), () => done(false));
  return p;
}
/** Editor flushes not known saved on this page: answers still outstanding, plus editors whose latest flush failed. */
export const pendingFlushes = () => pendingAcks.size + failedBy.size + heldHere();
/** Held drafts of the account open now (another account's wait, unsent, for its own account to open again). */
function heldHere(): number {
  let n = 0;
  // Unknown (nothing open, an error) counts as here: only another open account's draft is left out.
  for (const h of heldDrafts) { let now: string | null = null; try { now = h.scopeNow(); } catch { now = null; } if (h.busy || now === null || now === h.scope) n++; }
  return n;
}
/** Waits (at most maxMs) for every outstanding editor flush answer, this round's and earlier ones; true when all settled well. */
async function awaitAcks(maxMs: number): Promise<boolean> {
  const all = [...pendingAcks];
  if (!all.length) return pendingFlushes() === 0;
  const settled = await Promise.race([Promise.allSettled(all).then((r) => r.every((x) => x.status === "fulfilled")), new Promise<boolean>((r) => setTimeout(() => r(false), maxMs))]);
  return settled && pendingFlushes() === 0;
}

// ---------- 1.93 Grace: the native final check (native review 2) ----------
/** Frozen: new input is held (nothing typed or clicked reaches an editor, nothing is unmounted) and new vault writes wait,
 *  so the page's answer stays true between the native app's last check and what it does next. */
/** Native review round 2: the freeze has owners (tokens); the page stays frozen while any owner holds it, and a release
 *  removes only its own token. While __psSaveNow runs, the drafts that existed before the freeze flush through the gate
 *  (new input stays held at the page). */
const owners = new Set<string>();
let frozen = false, thaw: (() => void) | null = null, thawed: Promise<void> = Promise.resolve(), flushing = 0;
export const isFrozen = () => frozen && flushing === 0;
/** A write waits here while the page is frozen (core/vault.ts putRecord and removeRecord). */
export const freezeGate = (): Promise<void> => isFrozen() ? thawed : Promise.resolve();
export const frozenBy = (token: string) => owners.has(token);
export function freezeFor(token: string, on: boolean): boolean {
  if (on) owners.add(token); else owners.delete(token);
  const now = owners.size > 0;
  if (now !== frozen) {
    frozen = now;
    if (now) thawed = new Promise<void>((r) => { thaw = r; });
    else { thaw?.(); thaw = null; }
  }
  return owners.has(token);
}
/** One owner, for this page's own uses and the tests. */
export function setFrozen(on: boolean) { freezeFor("page", on); }
/** Other things on a page that are not saved anywhere (the Reply window's unsent message): while one says true, the page
 *  is not saved and __psSaveNow answers false (its own Close question stays as it is). */
const unsavedSources = new Set<() => boolean>();
export function holdUnsaved(f: () => boolean): () => void { unsavedSources.add(f); return () => { unsavedSources.delete(f); }; }
const anyUnsavedSource = () => { for (const f of unsavedSources) { try { if (f()) return true; } catch { return true; } } return false; };

export type SaveNowDeps = {
  /** Leaves the box being typed in (its blur handler saves it). */
  leaveBox?: () => void;
  /** Resolves true once every save reached storage, false when it gave up (core/vault.ts settled). */
  settle: (maxMs: number) => Promise<boolean>;
};

/** Saves everything now. True when it all reached storage in time. */
/** Review round 2 (auto lock): the sealing half of the save round, for a page about to lock itself: every live editor's
 *  waiting edit is asked for and its answer awaited (as for quit); false when one fails, does not answer in time, or an
 *  unsaved source (an unsent message) holds. Writes it starts pass a freeze. */
export async function sealRound(maxMs = 3000): Promise<boolean> {
  flushing++;
  try {
    const { failed } = flushWaitingAll(true);
    try { leaveOpenBox((globalThis as { document?: { activeElement: unknown } }).document); } catch { /* no page */ }
    await Promise.resolve();
    const acked = await awaitAcks(maxMs);   // this round's answers and every earlier one still outstanding
    return acked && !failed && !anyUnsavedSource();
  } finally { flushing--; }
}
export async function saveNow(deps: SaveNowDeps, maxMs = 3000): Promise<boolean> {
  flushing++;
  try { return await saveNowInner(deps, maxMs); } finally { flushing--; }
}
async function saveNowInner(deps: SaveNowDeps, maxMs: number): Promise<boolean> {
  // First, while a box being typed in still holds its words: each live editor's flush is asked for and its answer awaited
  // (1.93 Grace: never inferred from an unmount).
  const { acks, failed } = flushWaitingAll(true);
  try { deps.leaveBox?.(); } catch { /* no box */ }
  await Promise.resolve();   // a blur handler's own save starts in the same turn; this lets a chained one start too
  const end = Date.now() + maxMs;
  void acks;
  const acked = await awaitAcks(maxMs);   // every editor answer outstanding, not only this round's
  let ok = false;
  try { ok = await deps.settle(Math.max(0, end - Date.now())); } catch { ok = false; }
  return ok && acked && pendingFlushes() === 0 && !failed && !anyUnsavedSource();
}

/** The page's open box, left: an input, a text area or an editable area loses focus, so its own save runs. */
export function leaveOpenBox(doc: { activeElement: unknown } | undefined) {
  const a = doc?.activeElement as { blur?: () => void; tagName?: string; isContentEditable?: boolean } | null | undefined;
  if (!a || typeof a.blur !== "function") return;
  if (a.isContentEditable || a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.tagName === "SELECT") a.blur();
}

type Win = {
  __psSaveNow?: () => Promise<boolean>;
  /** 1.93 Grace (design section 4 and R6): true only when nothing on this page is missing from this device's disk. */
  __psAllSaved?: (token?: string) => boolean;
  /** 1.93 Grace (native review round 2): __psFreeze(token, on) holds new input and new writes for that owner (nothing
   *  unmounted); the page stays frozen while any owner holds it; returns whether the caller's token holds after the call. */
  __psFreeze?: (token: string | boolean, on?: boolean) => boolean;
  /** 1.93 Grace (design R6): grows with every local edit on this page; a preflight is valid only while it is unchanged. */
  __psEditGen?: () => number;
  addEventListener: (t: string, f: (e: { preventDefault?: () => void; returnValue?: unknown }) => void) => void;
};
type Doc = { activeElement: unknown; visibilityState?: string; addEventListener: (t: string, f: () => void) => void };
/** Once per page: window.__psSaveNow for the Mac, and the waiting saves run when the page is hidden or closed. */
/** unsaved (capture closeout, 19 Dec 2026): true while an edit has not reached this device's storage (a save that failed
 *  is kept in memory and tried again on the next save). Closing or reloading the page then asks first, with the browser's
 *  own leave question (no words of ours). */
export function installSaveNow(win: Win, doc: Doc, settle: SaveNowDeps["settle"], unsaved?: () => boolean, editGen?: () => number) {
  if (win.__psSaveNow) return;
  // 1.93 Grace page hooks (the native Mac app asks them before quitting, reloading or updating): synchronous, no side effects.
  // With a token, the answer is also false when that owner's freeze no longer holds (the caller's final check is stale).
  win.__psAllSaved = (token?: string) => { try { return (token === undefined || owners.has(token)) && pendingFlushes() === 0 && !(unsaved ? unsaved() : false) && !anyUnsavedSource(); } catch { return false; } };
  win.__psFreeze = (token: string | boolean, on?: boolean) => {
    const t = typeof token === "string" ? token : "native", o = typeof token === "boolean" ? token : on === true;   // __psFreeze(true) is owner "native"
    const held = freezeFor(t, o);
    if (o) holdInput(doc);
    return held;
  };
  win.__psEditGen = () => { try { return editGen ? editGen() : 0; } catch { return -1; } };
  // One at a time: a second ask while one runs (the Mac's update save and its auto reload save both ask the Tab list, a
  // double click) waits for the first. Running the waiting saves twice adds a half typed mini task twice, because the box
  // only reads its emptied text on its next render.
  let running: Promise<boolean> | null = null;
  win.__psSaveNow = () => running || (running = saveNow({ leaveBox: () => leaveOpenBox(doc), settle }).finally(() => { running = null; }));
  win.addEventListener("pagehide", () => { flushWaiting(); });
  if (unsaved) win.addEventListener("beforeunload", (e) => {
    flushWaiting();
    if (!unsaved()) return;
    e.preventDefault?.();
    e.returnValue = "";   // older browsers need this set to show their own leave question
  });
  doc.addEventListener("visibilitychange", () => { if (doc.visibilityState === "hidden") flushWaiting(); });
}
/** While frozen, every key, pointer, paste and drop is stopped before it reaches the page (capture phase); nothing unmounts. */
let inputHeld = false;
function holdInput(doc: Doc) {
  if (inputHeld) return;
  inputHeld = true;
  const stop = (e: { preventDefault?: () => void; stopPropagation?: () => void; stopImmediatePropagation?: () => void }) => { if (!frozen) return; e.preventDefault?.(); e.stopImmediatePropagation?.(); e.stopPropagation?.(); };
  const d = doc as unknown as { addEventListener: (t: string, f: (e: never) => void, o?: unknown) => void };
  for (const t of ["keydown", "keypress", "beforeinput", "input", "paste", "drop", "pointerdown", "mousedown", "click", "touchstart"]) d.addEventListener(t, stop as never, { capture: true });
}
/** saveNow on this page, before a reload or an update the page starts itself. */
export function saveBeforeLeaving(win: Win | undefined, maxMs = 3000): Promise<boolean> {
  // 1.93 Grace (design section 4): a page without the hook, an error or a timeout is unknown, never permission.
  if (!win?.__psSaveNow) return Promise.resolve(false);
  return Promise.race([win.__psSaveNow().then((v) => v === true, () => false), new Promise<boolean>((r) => setTimeout(() => r(false), maxMs + 500))]);
}
