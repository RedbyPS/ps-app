import { useState } from "react";
import { saveResumeContext } from "../core/actions";
import { ACTION_MAX, SOURCE_MAX, openPrivateTodo, resumeContext, type ResumeContext } from "../core/resumecontext";
import { productivityOn } from "../core/productivity";
import { settingsData } from "../core/select";
import { masterInOverlay, masterPost, masterSleepAccountNow } from "../master";
import { useVault } from "../ui/kit";

function relay(account: string, task: string, value: ResumeContext | null, before: ResumeContext | null) {
  const id = crypto.randomUUID();
  return new Promise<void>((resolve, reject) => {
    const finish = (ok: boolean) => {
      window.clearTimeout(timer);
      window.removeEventListener("master-resume-context-saved", receive);
      if (ok && masterSleepAccountNow() === account) resolve(); else reject();
    };
    const receive = (e: Event) => {
      const result = (e as CustomEvent).detail;
      if (result?.id === id) finish(result.ok === true);
    };
    const timer = window.setTimeout(() => finish(false), 15_000);
    window.addEventListener("master-resume-context-saved", receive);
    masterPost({ type: "resumeContextWrite", id, account, task, value, before });
  });
}

export function ResumeContextEditor({ task }: { task: string }) {
  const s = useVault();
  const doc = s.docs.get(task);
  if (s.status !== "unlocked" || s.role !== "owner" || !openPrivateTodo(doc)) return null;
  const st = settingsData(s);
  if (!productivityOn(st, "resume-context") || st.privateMode) return null;
  const account = masterInOverlay() ? masterSleepAccountNow() : s.userId;
  return account ? <Fields key={JSON.stringify([account, task])} account={account} task={task} saved={resumeContext(doc.data.resumeContext)} /> : null;
}

function Fields({ account, task, saved }: { account: string; task: string; saved: ResumeContext | null }) {
  const [draft, setDraft] = useState<{ action: string; source: string; before: ResumeContext | null } | null>(null);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");
  const fields = draft ?? { action: saved?.action ?? "", source: saved?.source ?? "", before: saved };
  function change(key: "action" | "source", text: string) {
    setDraft({ ...fields, [key]: text });
    setStatus("");
  }
  async function save(remove = false) {
    const { action, source, before } = fields;
    const empty = remove || (!action.trim() && !source.trim());
    const value = empty ? null : resumeContext({ action, ...(source.trim() ? { source: source.trim() } : {}) });
    if (!empty && !value) { setStatus("Enter a next action and, optionally, a valid HTTPS link without sign-in details."); return; }
    setSaving(true);
    try {
      if (masterInOverlay()) await relay(account, task, value, before);
      else await saveResumeContext(account, task, value, before);
      setDraft(null);
      setStatus(value ? "Context saved." : "Context removed.");
    } catch { setStatus("Couldn’t save. Reopen the task to check its latest context."); }
    finally { setSaving(false); }
  }
  return <details onKeyDown={(e) => { if (e.key === "Enter") e.stopPropagation(); }}>
    <summary>Resume with context</summary>
    <fieldset disabled={saving} style={{ display: "grid", gap: 6, minWidth: 0, border: 0, padding: "8px 0" }}>
      <label>Next action<input className="input" maxLength={ACTION_MAX} value={fields.action}
        onChange={(e) => change("action", e.target.value)} /></label>
      <label>Source link (optional)<input className="input" type="url" placeholder="https://" autoComplete="off" spellCheck={false}
        maxLength={SOURCE_MAX} value={fields.source} onChange={(e) => change("source", e.target.value)} /></label>
      <div className="row wrap-ok">
        <button type="button" className="btn ghost sm" disabled={!draft} onClick={() => void save()}>{saving ? "Saving…" : "Save context"}</button>
        {saved && <button type="button" className="btn quiet sm" onClick={() => void save(true)}>Remove context</button>}
      </div>
      {status && <span role="status">{status}</span>}
    </fieldset>
  </details>;
}
