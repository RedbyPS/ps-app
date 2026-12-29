import { useEffect, useState, useSyncExternalStore } from "react";
import { GOS, MWEB } from "../gos/bridge";
import { saveSettings } from "../core/actions";
import { cleanMeetingTitleKeywords, MEETING_IDLE_CHOICES, MEETING_KEYWORD_LIMIT, MEETING_LEAD_CHOICES, meetingTiming, reminderAudio, reminderOn } from "../core/meetingreminder";
import { settingsData } from "../core/select";
import { meetPrefs } from "../meetwatch";
import { onWebMeetingChoice, setWebMeetingAutoOpen, webMeetingAutoOpen, type MeetingAutoOpen } from "../meetingweb";
import { MASTER_MAC, masterInOverlay, masterPost, masterSleepAccountNow } from "../master";
import { useVault } from "../ui/kit";
import { Choice, taskMapActions } from "./TaskMap";

type MacState = { supported: boolean; autoOpen: MeetingAutoOpen; customSound: boolean; error?: string };
let mac: MacState = { supported: false, autoOpen: "ask", customSound: false };
const listeners = new Set<() => void>();
const listenMac = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
if (typeof window !== "undefined") {
  (window as Window & { __psMeetingReminders?: (m: unknown) => void }).__psMeetingReminders = (m) => {
    if (!m || typeof m !== "object") return;
    const { supported, autoOpen, customSound, error } = m as Record<string, unknown>;
    mac = {
      supported: supported === true, autoOpen: autoOpen === "allow" || autoOpen === "never" ? autoOpen : "ask",
      customSound: customSound === true || typeof customSound === "string" && !!customSound,
      ...(typeof error === "string" ? { error } : {}),
    };
    listeners.forEach((f) => f());
  };
}

function MeetingTitleKeywords({ account, saved, overlay }: { account: string | null; saved: string; overlay: boolean }) {
  const [keywordDraft, setKeywordDraft] = useState<string | null>(null);
  const [keywordSaving, setKeywordSaving] = useState(false);
  const [keywordError, setKeywordError] = useState(false);
  const [request, setRequest] = useState<{ id: string; account: string; keywords: string[] } | null>(null);
  useEffect(() => {
    if (!request) return;
    const finish = (ok: boolean) => {
      setRequest(null);
      setKeywordError(!ok);
      if (ok) setKeywordDraft(null);
    };
    const receive = (event: Event) => {
      const ack = (event as CustomEvent<{ id: string; ok: boolean }>).detail;
      if (ack.id === request.id) finish(ack.ok === true);
    };
    window.addEventListener("master-meeting-keywords-saved", receive);
    const timer = window.setTimeout(() => finish(false), 20_000);
    masterPost({ type: "looks", patch: { meetingKeywordsOp: request } });
    return () => { window.removeEventListener("master-meeting-keywords-saved", receive); window.clearTimeout(timer); };
  }, [request]);
  const saving = keywordSaving || request !== null;
  async function saveKeywords() {
    if (!account || keywordDraft === null || saving) return;
    setKeywordError(false);
    const keywords = cleanMeetingTitleKeywords(keywordDraft.split("\n"));
    const next = keywords.join("\n");
    if (next === saved && !keywordError) { setKeywordDraft(null); return; }
    if (overlay) {
      if (masterSleepAccountNow() !== account) return;
      setRequest({ id: crypto.randomUUID(), account, keywords });
      return;
    }
    setKeywordSaving(true);
    try {
      await saveSettings({ meetingTitleKeywords: keywords }, account);
      setKeywordDraft(null);
    } catch {
      setKeywordError(true);
    } finally {
      setKeywordSaving(false);
    }
  }
  return <>
    <label>Meeting title keywords
      <textarea className="input" rows={3} value={keywordDraft ?? saved} disabled={!account || saving}
        onChange={(e) => setKeywordDraft(e.target.value)} placeholder="One word or phrase per line" />
    </label>
    <p>Preply is included. Add up to {MEETING_KEYWORD_LIMIT} more words or phrases that appear in the titles of meetings you want reminders for.</p>
    <div className="row wrap-ok">
      <button type="button" className="btn ghost sm" disabled={!account || saving || keywordDraft === null || (keywordDraft === saved && !keywordError)}
        onClick={() => void saveKeywords()}>{saving ? "Saving keywords…" : "Save keywords"}</button>
      {keywordError && <span role="status">Couldn’t save meeting keywords. Try again.</span>}
    </div>
  </>;
}

export function MeetingReminderSettings() {
  const s = useVault();
  const st = settingsData(s);
  const timing = meetingTiming(st);
  const macPrefs = useSyncExternalStore(listenMac, () => mac);
  const choice = useSyncExternalStore(onWebMeetingChoice, () => webMeetingAutoOpen(s.userId));
  useEffect(() => { if (MASTER_MAC) masterPost({ type: "meetingReminders:get" }); }, []);
  const overlay = MASTER_MAC && masterInOverlay();
  const account = s.status === "unlocked" && s.role === "owner" ? (overlay ? masterSleepAccountNow() : s.userId) : null;
  const set = (k: "soon" | "sSoon", on: boolean) => {
    if (MASTER_MAC && document.documentElement.classList.contains("ps-overlay")) masterPost({ type: "meetPrefs", prefs: { [k]: on } });
    else if (s.userId) void saveSettings((cur) => ({ meetAlerts: { ...meetPrefs(cur ?? st), [k]: on } }), s.userId);
  };
  const toggle = (label: string, checked: boolean, change: (on: boolean) => void) => (
    <label><input type="checkbox" checked={checked} onChange={(e) => change(e.target.checked)} /> {label}</label>
  );
  const opens = MASTER_MAC ? macPrefs.autoOpen : choice;
  return (
    <div className="gs-meet meeting-reminder-settings">
      {toggle("Show meeting reminders", reminderOn(st), (on) => set("soon", on))}
      {toggle("Play meeting reminder sounds", reminderAudio(st), (on) => set("sSoon", on))}
      <MeetingTitleKeywords key={account} account={account} saved={account ? cleanMeetingTitleKeywords(st.meetingTitleKeywords).join("\n") : ""} overlay={overlay} />
      <label>{MASTER_MAC ? "Heads-up volume" : "Meeting reminder volume"} <select value={st.meetingReminderVolume ?? st.tmSound ?? 40}
        onChange={(e) => void taskMapActions.looks({ meetingReminderVolume: Number(e.target.value) })}>
        {[...new Set([0, 20, 40, 60, 80, 100, st.meetingReminderVolume ?? st.tmSound ?? 40])].sort((a, b) => a - b)
          .map((v) => <option key={v} value={v}>{v}%</option>)}
      </select></label>
      {MASTER_MAC && <>
        <p>If Mac output is muted or at zero, the idle alarm raises it to about 50% and unmutes it. An unmuted output above zero rings at full volume.
          Your original volume and mute state return when the alarm ends. The alarm stays silent if Master is muted, meeting reminder sounds are off, or Heads-up volume is 0%.</p>
        <label>Minutes without input before the Mac is idle <select value={timing.idleMinutes}
          onChange={(e) => void taskMapActions.looks({ meetingIdleMinutes: Number(e.target.value) })}>
          {MEETING_IDLE_CHOICES.map((n) => <option key={n} value={n}>{n} min</option>)}
        </select></label>
        <label>Minutes before a meeting to ring when idle <select value={timing.idleLeadMinutes}
          onChange={(e) => void taskMapActions.looks({ meetingIdleLeadMinutes: Number(e.target.value) })}>
          {MEETING_LEAD_CHOICES.map((n) => <option key={n} value={n}>{n} min</option>)}
        </select></label>
        <p>While you are active on the Mac, the Dynamic Island reminds you two minutes before the meeting.</p>
      </>}
      {(MASTER_MAC || GOS || MWEB) && toggle("Ring on linked phones when the idle Mac rings", timing.linkedPhoneAlarm,
        (on) => void taskMapActions.looks({ meetingLinkedPhoneAlarm: on }))}
      {GOS && toggle("Two-minute heads-up on this phone", timing.phoneHeadsUp,
        (on) => void taskMapActions.looks({ meetingPhoneHeadsUp: on }))}
      {GOS && <p>Linked ringing uses Background checks and Instant notifications. Allow notifications and full-screen alerts for the alarm screen.</p>}
      {MWEB && <p>Meeting alerts and sound work while the app is visible. Your browser may need a tap to allow sound.</p>}
      {!GOS && (!MASTER_MAC || macPrefs.supported) && <>
        <span>Automatically open supported video links {MASTER_MAC ? "on this Mac" : "in this browser"}</span>
        <div className="tm-ed-seg" role="radiogroup" aria-label="Automatically open video links">
          {(["ask", "never", "allow"] as const).map((value) => <Choice key={value} selected={opens === value} onPick={() => {
            if (MASTER_MAC) masterPost({ type: "meetingReminders:autoOpen", choice: value });
            else if (s.userId) setWebMeetingAutoOpen(s.userId, value);
          }}>{value === "ask" ? "Ask first" : value === "never" ? "Off" : "On"}</Choice>)}
        </div>
        {!MASTER_MAC && <p>Pop-up settings may block automatic opening. Join stays available on every reminder with a link.</p>}
      </>}
      {MASTER_MAC && macPrefs.supported && <div className="row wrap-ok">
        <button type="button" className="btn ghost sm" onClick={() => masterPost({ type: "meetingReminders:sound", op: "choose" })}>{macPrefs.customSound ? "Change alarm sound" : "Choose an alarm sound"}</button>
        {macPrefs.customSound && <button type="button" className="btn quiet sm" onClick={() => masterPost({ type: "meetingReminders:sound", op: "clear" })}>Use default sound</button>}
      </div>}
      {macPrefs.error && <p role="status">{macPrefs.error}</p>}
    </div>
  );
}
