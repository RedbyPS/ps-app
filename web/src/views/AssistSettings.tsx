// Settings, AI task API, "Connect Claude or Codex", and the Tab list's offer to connect one (Mac only).
import { useEffect, useState } from "react";
import { useVault } from "../ui/kit";
import { sfx } from "../ui/sfx";
import { settingsData } from "../core/select";
import { tipsOn } from "../core/offswitches";
import { useLowPower } from "../lowpower";
import { AI_WORDS as W, PICKS, PICK_NAME, offerAllowed, type AiPick } from "../core/assist";
import { LINK_WORDS } from "../core/assistlink";
import { askProviderOffer, askStatus, decideProviderOffer, installBridge, installLeave, linkProvider, removeKey, setProviderModel, setProviderOrder, testProvider, useAssist, type ExternalAi, type ProviderModel } from "../assist";
import { SetRow } from "./SettingsScreen";
import type { RowProps } from "./SettingsScreen";
import "./assist.css";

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
          <button type="button" className="as-go" onClick={() => { sfx.click(); linkProvider(pick); }}>Link at the Island</button>
          {prov?.how === "key" && <button type="button" className="as-sec quiet" onClick={() => removeKey(pick)}>{W.remove}</button>}
        </div>
        {profile && <ModelChoice key={JSON.stringify(profile)} pick={pick} value={profile} />}
      </>}
    </div>
  );
}
export function AssistAiRow({ e }: RowProps) {
  const { status } = useAssist();
  useEffect(() => { const off = installBridge(); askStatus(); return off; }, []);
  const both = status?.providers.claude?.ready && status.providers.chatgpt?.ready;
  return <SetRow e={e} body={<div className="as-ai">
    {PICKS.map((p) => <Provider key={p} pick={p} />)}
    {both && status.pick !== "apple" && <label className="as-backup">
      <input type="checkbox" checked={!!status.backup} onChange={(e) => setProviderOrder(status.pick, e.currentTarget.checked)} />
      Use {status.pick === "claude" ? "Codex" : "Claude"} if {PICK_NAME[status.pick]} can’t answer
    </label>}
    <p className="as-note">{W.usedFor}</p>
  </div>} open plain />;
}

export function AssistLinkOffer({ active }: { active: boolean }) {
  const { offer } = useAssist();
  const prefs = settingsData(useVault());
  const power = useLowPower();
  const allowed = active && !power.on && offerAllowed(prefs.assistant) && tipsOn(prefs.tipsShow);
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
  // Master 1.87: Connect hands over to the island: the Mac lets this list animate out, then the island takes the key step by step.
  return <aside className="assist-link-offer" aria-label={LINK_WORDS.title}>
    <div className="as-link-copy"><span aria-hidden="true">✦</span><b>{LINK_WORDS.title}</b></div>
    <div className="as-link-actions">
      <button type="button" onClick={() => { sfx.click(); linkProvider(undefined, true); }}>{LINK_WORDS.connect}</button>
      <button type="button" onClick={() => { sfx.click(); decideProviderOffer(true); }}>{LINK_WORDS.later}</button>
      <button type="button" onClick={() => { sfx.click(); decideProviderOffer(false); }}>{LINK_WORDS.never}</button>
    </div>
  </aside>;
}
