// Backgrounds per device (Master 1.65): this device tells the account it exists, so Settings, Looks can list it by name
// (core/devicebg.ts). One tiny encrypted record, written when new, changed, or once a day: nothing polls. Only on the page
// that holds the vault (the website, the Mac's main page, the phone), only signed in and unlocked, only with the feature on.
import { docs, put, remove, vaultStore } from "./core/vault";
import { beatDevice } from "./core/actions";
import { uaName } from "./core/devicebg";
import { deviceBgOn, thisDevId, thisKind } from "./devicebgnow";
import { beatDue, cleanLinkDev, linkDevRecord, staleLinkDevs } from "./core/linkhealth";
import { setLinkIdentity } from "./core/linkwatch";
import { startLinkPhone } from "./linkphone";

let hint = "";
/** The phone app gives its model name ("Pixel 8") for a better default name than "Android phone". */
let recheck: (() => void) | null = null;
export function setDeviceNameHint(name: string) { if (name === hint) return; hint = name; recheck?.(); linkNamed(); }   // a name that arrives later (the Mac) is written too

// ---------- Master 1.89 link: "last seen syncing" (core/linkhealth.ts) ----------
// Each Mac and phone keeps one tiny encrypted record (kind "linkdev": its kind, its name, when it last synced while in
// use), so the other device can say "Phone seen 2 h ago" even when the two were never open at the same time. Written
// when new, and after that at most once an hour and only if the device was used since: nothing polls, and an idle Mac
// writes nothing. A browser tab writes none (it says hello on the live channel instead, core/linkwatch.ts).
let usedAt = Date.now(), linkBusy = false, linkTimer: number | undefined;
const used = () => { usedAt = Date.now(); };
const devName = () => hint || uaName(thisKind(), typeof navigator === "undefined" ? "" : navigator.userAgent);
/** The link engine knows this device by the id it keeps in its own storage, from the start (not a new one each run). */
function linkNamed() { try { setLinkIdentity(thisDevId(), devName()); } catch { /* no storage: a name for this run */ } }
async function linkBeat(): Promise<void> {
  const s = vaultStore.get();
  if (linkBusy || s.status !== "unlocked" || s.role !== "owner" || s.local || !s.lastSync || !s.online || s.userId === "ps-overlay" || s.userId === "dev") return;
  const kind = thisKind(), dev = thisDevId(), name = devName();
  setLinkIdentity(dev, name);
  if (kind === "web") return;
  const mine = docs<unknown>("linkdev", null).filter((d) => cleanLinkDev(d.data)?.dev === dev);
  const prev = mine.map((d) => cleanLinkDev(d.data)!).sort((a, b) => Date.parse(b.seen) - Date.parse(a.seen))[0] ?? null;
  // Used: a touch, a key or a click here, the page in front, or a change saved from here since the last record.
  const active = Math.max(usedAt, document.visibilityState === "visible" && import.meta.env.MODE !== "ps" ? Date.now() : 0);
  if (!beatDue(prev, { kind, name }, active, Date.now())) return;
  linkBusy = true;
  try {
    // The record as stored, patched (review M13): a field a newer build added is kept.
    await put("linkdev", linkDevRecord(mine[0]?.data, { dev, kind, name: name.slice(0, 40), seen: new Date().toISOString() }), { id: mine[0]?.id, ws: null });
    for (const d of mine.slice(1)) await remove(d.id).catch(() => {});   // a second copy from two writes at once
    for (const id of staleLinkDevs(docs<unknown>("linkdev", null).map((d) => ({ id: d.id, data: d.data })), Date.now())) await remove(id).catch(() => {});
  } catch { /* the next sync tries again */ }
  finally { linkBusy = false; }
}
/** After a sync (never in the middle of one), a moment later so the first download is in. */
function linkBeatSoon() {
  if (linkTimer !== undefined) return;
  linkTimer = window.setTimeout(() => { linkTimer = undefined; void linkBeat(); }, 3000);
}
let linkStarted = false, lastSeenSync: string | null = null, lastWaiting = 0;
function startLinkBeat() {
  if (linkStarted) return;
  linkStarted = true;
  linkNamed();
  ["pointerdown", "keydown", "touchstart"].forEach((e) => window.addEventListener(e, used, { passive: true }));
  vaultStore.subscribe(() => {
    const s = vaultStore.get();
    if (s.status !== "unlocked") { lastSeenSync = null; lastWaiting = 0; return; }
    // A change made here counts as use (the Mac's page has no clicks of its own: the Tab list is another page). Never
    // this record's own write, or every beat would call the device used and the next hour would write again.
    if (s.pendingCount > lastWaiting && !linkBusy) used();
    lastWaiting = s.pendingCount;
    if (s.lastSync && s.lastSync !== lastSeenSync) { lastSeenSync = s.lastSync; linkBeatSoon(); }
  });
  startLinkPhone();   // the phone shell's own live link (contract-189 live:state), where there is one
}

let started = false, timer: number | undefined, done = "", doneAt = 0;
export function startDeviceBeat(): void {
  if (started) return;
  started = true;
  startLinkBeat();   // Master 1.89 link
  const check = () => {
    const s = vaultStore.get();
    if (s.status !== "unlocked" || s.role !== "owner" || !s.lastSync || !deviceBgOn() || document.visibilityState === "hidden") return;
    const kind = thisKind(), name = hint || uaName(kind, typeof navigator === "undefined" ? "" : navigator.userAgent);
    const key = `${kind}|${name}`;
    if ((key === done && Date.now() - doneAt < 20 * 3600e3) || timer !== undefined) return;   // beatDevice itself writes only when due
    // After the first sync, so an older record of this device is known and not written twice.
    timer = window.setTimeout(() => {
      timer = undefined;
      void beatDevice({ dev: thisDevId(), kind, name }).then(() => { done = key; doneAt = Date.now(); }).catch(() => {});
    }, 4000);
  };
  recheck = check;
  vaultStore.subscribe(check);
  document.addEventListener("visibilitychange", check);
  check();
}
