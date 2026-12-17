import { useEffect, useState } from "react";
import { useVault } from "../ui/kit";
import { sfx } from "../ui/sfx";
import { settingsData } from "../core/select";
import { tipsOn } from "../core/offswitches";
import { useLowPower } from "../lowpower";
import { saveSettings } from "../core/actions";
import { ASSIST_WORDS as W, PICKS, PICK_NAME, assistPrefs, type AiPick } from "../core/assist";
import { LINK_WORDS } from "../core/assistlink";
import { canUndo, squadListText, type FrEntry, type SquadRow } from "../core/featreq";
import { groupById, type GroupId } from "../core/settingsindex";
import { toast } from "../ui/kit";
import { askProviderOffer, askStatus, assistOn, closeLink, decideProviderOffer, installBridge, installLeave, linkProvider, removeKey, requestList, setProviderModel, setProviderOrder, testProvider, undoRequest, useAssist, type ExternalAi, type ProviderModel } from "../assist";
import { Choice } from "./TaskMap";
import { SetRow } from "./SettingsScreen";
import type { RowProps } from "./SettingsScreen";
import "./assist.css";

function Seg({ on, set, label, ready = true }: { on: boolean; set: (v: boolean) => void; label: string; ready?: boolean }) {
  return (
    <div className={`tm-ed-seg${ready ? "" : " gs-notyet"}`} role="radiogroup" aria-label={label}>
      <Choice selected={ready && on} onPick={() => { if (ready) { sfx.hover(); set(true); } }}>On</Choice>
      <Choice selected={ready && !on} onPick={() => { if (ready) { sfx.hover(); set(false); } }}>Off</Choice>
    </div>
  );
}
const save = (patch: { on?: boolean; pop?: boolean }, cur: unknown) => void saveSettings({ assistant: { ...(cur && typeof cur === "object" ? cur : {}), ...patch } }).catch(() => {});

export function AssistOnRow({ e }: RowProps) {
  const v = useVault(), cur = settingsData(v).assistant;
  // PS 1.88 (review finding 7): Off also puts a Connect card still up back into the island.
  return <SetRow e={e} right={<Seg label={e.name} on={assistPrefs(cur).on} ready={v.status === "unlocked"} set={(on) => { save({ on }, cur); if (!on) closeLink(); }} />} />;
}
export function AssistPopRow({ e }: RowProps) {
  const v = useVault(), cur = settingsData(v).assistant;
  return <SetRow e={e} right={<Seg label={e.name} on={assistPrefs(cur).pop} ready={v.status === "unlocked"} set={(pop) => save({ pop }, cur)} />} />;
}

function ModelChoice({ pick, value }: { pick: ExternalAi; value: ProviderModel }) {
  const [model, setModel] = useState(value.model), [effort, setEffort] = useState(value.effort);
  return <form className="as-model" onSubmit={(e) => { e.preventDefault(); setProviderModel(pick, { model: model.trim(), effort }); }}>
    <label>Default model<input className="as-in" value={model} maxLength={96} placeholder="Provider default" onChange={(e) => setModel(e.currentTarget.value)} /></label>
    <label>Reasoning effort<select className="as-in" value={effort} onChange={(e) => setEffort(e.currentTarget.value)}>
      <option value="">Default</option><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option>
    </select></label>
    <button type="submit" className="as-sec" disabled={value.model === model.trim() && value.effort === effort}>Save model</button>
  </form>;
}

function Provider({ pick }: { pick: AiPick }) {
  const a = useAssist();
  useVault();   // re-drawn when the assistant's switch changes
  const on = assistOn();   // PS 1.88 (review finding 7): Link only while the assistant is On
  const prov = a.status?.providers[pick], chosen = (a.status?.pick ?? "apple") === pick;
  const profile = pick === "apple" ? null : a.status?.models?.[pick];
  return (
    <div className={`as-prov${chosen ? " on" : ""}`}>
      <div className="as-prov-h">
        <b>{PICK_NAME[pick]}</b>
        <span className={`as-pill${prov?.ready ? " ok" : ""}`}>{prov?.ready ? W.ready : W.notReady}</span>
        <button type="button" className="as-sec" onClick={() => { sfx.click(); testProvider(pick); }}>{W.test}</button>
        <button type="button" className="as-sec" aria-pressed={chosen} disabled={!prov?.ready}
          onClick={() => { sfx.click(); setProviderOrder(pick, !!a.status?.backup); }}>{chosen ? "Preferred" : "Use first"}</button>
      </div>
      {a.status?.tested?.pick === pick && <p className={`as-note${a.status.tested.ok ? " ok" : ""}`}>{a.status.tested.line}</p>}
      {pick !== "apple" && prov?.ready && <p className="as-note">{prov.how === "key" ? W.usesKey : pick === "claude" ? W.usesClaudeCli : W.usesCodexCli}</p>}
      {prov?.why && !prov.ready && <p className="as-note">{prov.why}</p>}
      {pick !== "apple" && <>
        <p className="as-note">{W.sendsTo[pick]}</p>
        <div className="as-acts">
          <button type="button" className="as-go" disabled={!on} onClick={() => { if (!on) return; sfx.click(); linkProvider(pick); }}>Link at the Island</button>
          {prov?.how === "key" && <button type="button" className="as-sec quiet" onClick={() => removeKey(pick)}>{W.remove}</button>}
        </div>
        {profile && <ModelChoice key={JSON.stringify(profile)} pick={pick} value={profile} />}
      </>}
    </div>
  );
}
export function AssistAiRow({ e }: RowProps) {
  const { status } = useAssist();
  useEffect(() => { askStatus(); }, []);
  const both = status?.providers.claude?.ready && status.providers.chatgpt?.ready;
  return <SetRow e={e} body={<div className="as-ai">
    {PICKS.map((p) => <Provider key={p} pick={p} />)}
    {both && status.pick !== "apple" && <label className="as-backup">
      <input type="checkbox" checked={!!status.backup} onChange={(e) => setProviderOrder(status.pick, e.currentTarget.checked)} />
      Use {status.pick === "claude" ? "Codex" : "Claude"} if {PICK_NAME[status.pick]} can’t answer
    </label>}
    <p className="as-note">If your selected AI can’t answer, Vogel can still search your settings locally. Custom models and effort levels depend on your provider.</p>
  </div>} open plain />;
}

export function AssistLinkOffer({ active }: { active: boolean }) {
  const { offer } = useAssist();
  const prefs = settingsData(useVault());
  const power = useLowPower();
  const allowed = active && !power.on && assistOn() && tipsOn(prefs.tipsShow);
  useEffect(() => {
    if (!allowed) return;
    const disconnect = installBridge(), leave = installLeave();
    askProviderOffer();
    return () => { disconnect(); leave(); };
  }, [allowed]);
  useEffect(() => {
    if (!allowed || !offer?.retryAt) return;
    const timer = window.setTimeout(askProviderOffer, Math.max(1, offer.retryAt - Date.now() + 50));
    return () => window.clearTimeout(timer);
  }, [allowed, offer?.retryAt]);
  if (!allowed || !offer?.show) return null;
  // PS 1.87: Connect hands over to the island: the Mac lets this list animate out, then the island takes the key step by step.
  return <aside className="assist-link-offer" aria-label={LINK_WORDS.title}>
    <div className="as-link-copy"><span aria-hidden="true">✦</span><b>{LINK_WORDS.title}</b></div>
    <div className="as-link-actions">
      <button type="button" onClick={() => { sfx.click(); linkProvider(undefined, true); }}>{LINK_WORDS.connect}</button>
      <button type="button" onClick={() => { sfx.click(); decideProviderOffer(true); }}>{LINK_WORDS.later}</button>
      <button type="button" onClick={() => { sfx.click(); decideProviderOffer(false); }}>{LINK_WORDS.never}</button>
    </div>
  </aside>;
}

const STATE_WORD: Record<FrEntry["state"], string> = { held: "Sending in a moment", sent: "Sent", waiting: "Waiting for the squad update", undone: "Taken back", kept: "Saved on this device" };
// The squad's list lives only in this page's memory: read on a click, then only what changed since. Nothing polls.
let squadList: SquadRow[] = [], squadSince: string | null = null;
export function AssistRequestsRow({ e }: RowProps) {
  useAssist();
  const [squad, setSquad] = useState<"closed" | "loading" | "open" | "missing" | "nosquad" | "error">("closed");
  const [rows, setRows] = useState<SquadRow[]>(squadList);
  const list = requestList().filter((x) => x.state !== "undone").slice(-8).reverse();
  const label = (part: string) => groupById(part as GroupId).label;
  const load = async () => {
    setSquad("loading");
    try {
      const [{ squadRecNow }, { pullRequests }] = await Promise.all([import("../squad/engine"), import("../squad/featreqhub")]);
      const rec = squadRecNow();
      if (!rec) { setSquad("nosquad"); return; }
      const r = await pullRequests(rec, squadList, squadSince);
      if (r === "missing") { setSquad("missing"); return; }
      squadList = r.list; squadSince = r.since; setRows(r.list); setSquad("open");
    } catch { setSquad("error"); }
  };
  const copy = async () => { try { await navigator.clipboard.writeText(squadListText(rows, label)); toast(W.frCopied); } catch { toast(W.frCopyFail); } };
  return (
    <SetRow e={e} body={
      <div className="as-reqs">
        {list.length ? (
          <ul className="as-req">
            {list.map((x) => (
              <li key={x.req.id}><span>{x.req.text}</span>
                {canUndo(x) ? <button type="button" className="as-sec quiet" onClick={() => void undoRequest(x.req.id)}>{W.frUndo}</button> : <em className="as-note">{STATE_WORD[x.state]}</em>}
              </li>
            ))}
          </ul>
        ) : <p className="as-note">{W.frRowLine}</p>}
        <div className="as-acts">
          <button type="button" className="as-sec" disabled={squad === "loading"} onClick={() => { sfx.click(); void load(); }}>{squad === "open" ? W.frRefresh : W.frSquad}</button>
          {squad === "open" && rows.length > 0 && <button type="button" className="as-sec quiet" onClick={() => void copy()}>{W.frCopy}</button>}
        </div>
        {squad === "missing" && <p className="as-note">{W.frSquadMissing}</p>}
        {squad === "nosquad" && <p className="as-note">{W.frNoSquad}</p>}
        {squad === "error" && <p className="as-note">{W.frSquadError}</p>}
        {squad === "open" && (rows.length ? (
          <ul className="as-req squad">
            {rows.slice(0, 40).map((r) => <li key={r.id}><span>{r.text}</span><em className="as-note">{r.part ? label(r.part) : W.title}{r.mine ? `, ${W.frYours}` : ""}</em></li>)}
          </ul>
        ) : <p className="as-note">{W.frSquadEmpty}</p>)}
      </div>
    } open plain />
  );
}
