/** Browser permission is a per-profile, per-account choice and contains no calendar data. */
export type MeetingAutoOpen = "ask" | "never" | "allow";
const key = (account: string) => `ps.meetingAutoOpen:${account}`;
const changed = new EventTarget();

export function webMeetingAutoOpen(account: string | null): MeetingAutoOpen {
  if (!account) return "ask";
  try {
    const value = localStorage.getItem(key(account));
    return value === "allow" || value === "never" ? value : "ask";
  } catch { return "ask"; }
}

export function setWebMeetingAutoOpen(account: string, choice: MeetingAutoOpen) {
  try {
    if (choice === "ask") localStorage.removeItem(key(account));
    else localStorage.setItem(key(account), choice);
    changed.dispatchEvent(new Event("change"));
  } catch { /* a browser that blocks storage cannot opt in */ }
}

export function onWebMeetingChoice(fn: () => void) {
  changed.addEventListener("change", fn);
  window.addEventListener("storage", fn);
  return () => {
    changed.removeEventListener("change", fn);
    window.removeEventListener("storage", fn);
  };
}
