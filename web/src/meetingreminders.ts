import { sha256hex } from "./core/crypto";
import { lowPower } from "./core/lowpower";
import { calStatus } from "./core/calstatus";
import { localReminderAccess } from "./core/localcal";
import { localCalConnected } from "./calrefresh";
import { meetingCalendarEvents } from "./core/meetingselect";
import { macMeetingFire, meetingDismissExpires, meetingSignalMessages, phoneSleepPlan, readMeetingDismiss, readMeetingFire, reminderEvents, reminderPlan, type MeetingDismiss, type MeetingFire, type MeetingReminderPlan } from "./core/meetingreminder";
import { settingsData } from "./core/select";
import { put, remove, vaultStore, type Snapshot } from "./core/vault";
import { lullMeetUntil, lullQuiet, skipNow } from "./core/lullaby";
import { fitnessNow } from "./fitness/store";
import "./sleepmode/hush";

type Post = (message: object) => void;
const MAC_LEASE_MS = 90_000;
let native = false;
let adapter: ReturnType<typeof makeAdapter> | null = null;
export const hasNativeMeetingReminders = () => native;
export const refreshMeetingReminders = (force = false) => adapter?.refresh(force);
export const clearPhoneMeetingReminders = () => adapter?.clear();

export function meetingReminderMessage(message: Record<string, unknown>) {
  if (message.type === "meetingReminderReady" && message.version === 1) {
    native = true;
    adapter?.ready();
    return true;
  }
  if (message.type === "meetingReminderFired") { void adapter?.fire(message).catch(() => {}); return true; }
  if (message.type === "meetingReminderDismissed") { void adapter?.dismiss(message).catch(() => {}); return true; }
  return false;
}

const accountOf = (s: Snapshot) => s.status === "unlocked" && s.role === "owner" && s.userId !== "dev" ? s.userId : null;

/** The calendar events this device reminds from (the Mac's own calendar only with its access). */
export function meetingEventsFor(s: Snapshot, device: "mac" | "phone" | "web") {
  const st = settingsData(s);
  const includeLocal = device !== "mac" || localReminderAccess(st.macCalendar, localCalConnected());
  return accountOf(s) ? meetingCalendarEvents(s, includeLocal) : [];
}
export function currentMeetingPlan(s: Snapshot, now: number, device: "mac" | "phone" | "web", autoOpen = false): MeetingReminderPlan {
  const st = settingsData(s);
  const account = accountOf(s);
  const events = meetingEventsFor(s, device);
  // Master 1.88 Lullaby: the meetings answered "okay to miss" drop out while the sleep is open (D3), and every reminder
  // waits until the wake time (D4).
  const open = fitnessNow().prefs.sleepOpen;
  return reminderPlan(account, reminderEvents(events, st, now, skipNow(open, now)), st, device, now, autoOpen, !lowPower.asleep("alarms") && !lullQuiet(open, now));
}
/** Gate 2 round 2 (Astra 6): what the GrapheneOS phone's native layer keeps (core/meetingreminder.ts phoneSleepPlan). During
 *  a sleep the non skipped schedule stays in it with the wake time as its cutoff, so a phone whose web layer is closed
 *  still rings a meeting at or after the wake time. The page's own cards and the Mac keep currentMeetingPlan. */
export function nativePhonePlan(s: Snapshot, now: number) {
  const st = settingsData(s);
  const open = fitnessNow().prefs.sleepOpen;
  return phoneSleepPlan(accountOf(s), reminderEvents(meetingEventsFor(s, "phone"), st, now, skipNow(open, now)), st, now, !lowPower.asleep("alarms"), lullMeetUntil(open, now));
}

async function signalId(kind: "meetfire" | "meetdismiss", account: string, id: string) {
  const hash = await sha256hex(`ps:${kind}:1:${account}:${id}`);
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

export function meetingSignals(s: Snapshot, now: number) {
  const fires: MeetingFire[] = [], dismissals: MeetingDismiss[] = [];
  const expired: string[] = [];
  let nextExpiry = Infinity;
  const account = accountOf(s);
  if (!account) return { fires, dismissals, expired, nextExpiry };
  for (const d of s.docs.values()) {
    if (d.ws !== null || d.author !== account) continue;
    if (d.kind === "meetfire") {
      const fire = readMeetingFire(d.data, now);
      if (fire) {
        if (!d.pending) fires.push(fire);
        nextExpiry = Math.min(nextExpiry, fire.expiresAt);
      } else if (((d.data as Partial<MeetingFire> | null)?.expiresAt ?? Infinity) <= now) expired.push(d.id);
    } else if (d.kind === "meetdismiss") {
      const ack = readMeetingDismiss(d.data, now);
      if (ack) {
        if (!d.pending) dismissals.push(ack);
        nextExpiry = Math.min(nextExpiry, meetingDismissExpires(ack.start));
      } else if (meetingDismissExpires((d.data as Partial<MeetingDismiss> | null)?.start ?? Infinity) <= now) expired.push(d.id);
    }
  }
  return { fires, dismissals, expired, nextExpiry };
}

export async function writeMeetingDismiss(account: string, ack: MeetingDismiss, device: "mac" | "phone" | "web") {
  const now = Date.now();
  const s = vaultStore.get();
  if (accountOf(s) !== account || !readMeetingDismiss(ack, now)) return false;
  const plan = currentMeetingPlan(s, now, device);
  if (ack.dismissedAt < ack.start - plan.idleLeadMinutes * 60_000 - 30_000) return false;
  if (!plan.events.some((e) => e.id === ack.id && e.start === ack.start)) return false;
  const id = await signalId("meetdismiss", account, ack.id);
  const current = vaultStore.get();
  if (accountOf(current) !== account || Date.now() >= meetingDismissExpires(ack.start)) return false;
  const previous = current.docs.get(id);
  if (!previous || previous.pending) await put("meetdismiss", ack, { id, ws: null, expectedAccount: account });
  return accountOf(vaultStore.get()) === account;
}

function makeAdapter(device: "mac" | "phone", post: Post, visible: () => boolean) {
  let lastAccount: string | null = null;
  let lastPlan = "";
  let lastPosted = 0;
  let lastSenderPlan: MeetingReminderPlan | null = null;
  let timer = 0;
  let boundary = 0;
  const sending = new Set<string>();
  const handed = new Map<string, number>();
  const pruning = new Set<string>();
  const dismissing = new Set<string>();
  // A Forget/revoke can precede JS clearing its session. Ignore the old account until it locks.
  let forgotten: string | null = null;

  function clear() {
    forgotten = accountOf(vaultStore.get());
    lastAccount = null;
    lastPlan = "";
    handed.clear();
    window.clearTimeout(boundary);
    post({ type: "meetingReminderClear", version: 1 });
  }
  function ready() {
    handed.clear();
    refresh(true);
  }

  function refresh(force = false) {
    const s = vaultStore.get();
    const account = accountOf(s);
    if (!account) forgotten = null;
    if (account && account === forgotten) return;
    if (account && lastAccount && lastAccount !== account) {
      post({ type: "meetingReminderClear", version: 1 });
      handed.clear();
    }
    if (account) lastAccount = account;
    const now = Date.now();
    const plan = currentMeetingPlan(s, now, device);
    lastSenderPlan = plan;
    if (!account) handed.clear();
    // A normal phone lock keeps only the sealed schedule. A headless sync can briefly open that same account.
    const message = device === "phone" && !account ? { type: "meetingReminderLocked", version: 1 } : device === "phone" ? nativePhonePlan(s, now) : plan;
    const json = JSON.stringify(message);
    // The Mac refuses stale plans. Renew the in-memory lease without asking a calendar or the vault server.
    const lease = device === "mac" && native && plan.enabled && plan.events.length > 0;
    const renew = lease && now - lastPosted >= MAC_LEASE_MS;
    if (force || renew || json !== lastPlan) { lastPlan = json; lastPosted = now; post(message); }
    window.clearTimeout(boundary);
    if (!account) return;

    let next = plan.dndUntil || Infinity;
    if (lease) next = Math.min(next, lastPosted + MAC_LEASE_MS);
    const signals = meetingSignals(s, now);
    for (const [key, expiresAt] of handed) if (expiresAt <= now) handed.delete(key);
    if (native) {
      const messages = meetingSignalMessages(plan, device === "phone" ? signals.fires : [], signals.dismissals, !visible());
      for (const m of messages) {
        const key = `${m.type}:${m.id}:${m.start}`;
        if (handed.has(key)) continue;
        handed.set(key, m.type === "meetingReminderFire" ? m.expiresAt : meetingDismissExpires(m.start));
        post(m);
      }
    }
    if (device === "mac") {
      next = Math.min(next, signals.nextExpiry);
      for (const id of signals.expired) {
        if (pruning.has(id)) continue;
        pruning.add(id);
        void remove(id, account).catch(() => {}).finally(() => pruning.delete(id));
      }
    }
    if (Number.isFinite(next)) boundary = window.setTimeout(refresh, Math.min(2 ** 31 - 1, Math.max(0, next - now + 50)));
  }

  const later = () => {
    if (!accountOf(vaultStore.get())) { window.clearTimeout(timer); timer = 0; refresh(); return; }
    if (!timer) timer = window.setTimeout(() => { timer = 0; refresh(); }, 120);
  };
  vaultStore.subscribe(later);
  lowPower.subscribe(later);
  if (device === "mac") calStatus.subscribe(later);

  async function fire(message: Record<string, unknown>) {
    if (device !== "mac" || !native || !lastSenderPlan) return;
    const s = vaultStore.get(), account = accountOf(s), now = Date.now();
    if (!account || s.local || lastSenderPlan.account !== account) return;
    const event = macMeetingFire(message, currentMeetingPlan(s, now, "mac"), now);
    if (!event || sending.has(event.id) || !lastSenderPlan.events.some((e) => e.id === event.id && e.start === event.start)) return;
    sending.add(event.id);
    try {
      const [id, ackId] = await Promise.all([signalId("meetfire", account, event.id), signalId("meetdismiss", account, event.id)]);
      const current = vaultStore.get();
      // Both the pre-encryption and the vault write bind the originating account.
      if (accountOf(current) !== account || current.docs.has(id) || current.docs.has(ackId) || Date.now() >= event.expiresAt) return;
      await put("meetfire", event, { id, ws: null, expectedAccount: account });
    } finally { sending.delete(event.id); }
  }

  async function dismiss(m: Record<string, unknown>) {
    const account = accountOf(vaultStore.get());
    if (!native || !account || m.version !== 1 || m.account !== account || account === forgotten) return;
    const ack = readMeetingDismiss({ ...m, dismissedAt: typeof m.dismissedAt === "number" ? Math.floor(m.dismissedAt) : null }, Date.now());
    if (!ack || dismissing.has(ack.id)) return;
    dismissing.add(ack.id);
    try {
      if (!(await writeMeetingDismiss(account, ack, device))) return;
      // A native queued dismissal is cleared only after the vault persisted its encrypted copy.
      refresh();
      post({ type: "meetingReminderDismiss", version: 1, account, ...ack });
    } finally { dismissing.delete(ack.id); }
  }
  return { clear, ready, refresh, fire, dismiss };
}

export function startMeetingReminders(device: "mac" | "phone", post: Post, visible = () => true) {
  if (adapter) return;
  adapter = makeAdapter(device, post, visible);
  adapter.refresh();
}
