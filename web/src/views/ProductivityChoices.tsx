import { useState } from "react";
import { PRODUCTIVITY, PRODUCTIVITY_IDS, type ProductivityFeature } from "../core/productivity";
import { settingsData } from "../core/select";
import { chooseProductivity, productivityAccount } from "../productivityprefs";
import { useVault } from "../ui/kit";
import { ProductivityDemo } from "./ProductivityDemo";
import "./productivity.css";

export function ProductivityChoice({ id, account, selected }: {
  id: ProductivityFeature;
  account: string;
  selected?: boolean;
}) {
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const feature = PRODUCTIVITY[id];
  const save = async (on: boolean) => {
    setSaving(true);
    setFailed(false);
    try { await chooseProductivity(account, { id, on }); }
    catch { setFailed(true); }
    finally { setSaving(false); }
  };
  return <div className="productivity-choice">
    <p>{feature.how}</p>
    <ProductivityDemo key={String(selected)} feature={id} />
    <p><strong>When off.</strong> {feature.off}</p>
    <div className="productivity-buttons" role="group" aria-label={feature.name}>
      <button type="button" className="tm-ed-chip" disabled={saving || selected === true} aria-pressed={selected === true}
        aria-label={`${feature.name} On`} onClick={() => void save(true)}>On</button>
      <button type="button" className="tm-ed-chip" disabled={saving || selected === false} aria-pressed={selected === false}
        aria-label={`${feature.name} Off`} onClick={() => void save(false)}>Off</button>
    </div>
    {failed && <p role="alert">Could not save this choice. Try again.</p>}
  </div>;
}

export function ProductivitySetup() {
  const s = useVault();
  const account = productivityAccount(s);
  return account ? <ProductivitySetupForAccount key={account} account={account} /> : null;
}

function ProductivitySetupForAccount({ account }: { account: string }) {
  const s = useVault();
  const [expanded, setExpanded] = useState(false);
  const choices = settingsData(s).productivity;
  const unanswered = PRODUCTIVITY_IDS.filter((id) => typeof choices?.[id] !== "boolean");
  if (!unanswered.length) return null;
  return <details className="productivity-setup" onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary>Choose your new productivity features</summary>
    {expanded && <><p>Each feature starts off. You can change these choices in Settings under Productivity.</p>
      <div className="productivity-options">
      {unanswered.map((id) => <section key={id} aria-label={PRODUCTIVITY[id].name}>
        <h3>{PRODUCTIVITY[id].name}</h3>
        <p>{PRODUCTIVITY[id].summary}</p>
        <ProductivityChoice id={id} account={account} />
      </section>)}
      </div>
    </>}
  </details>;
}
