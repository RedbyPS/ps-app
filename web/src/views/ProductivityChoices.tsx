import { useState } from "react";
import { PRODUCTIVITY, type ProductivityFeature } from "../core/productivity";
import { chooseProductivity } from "../productivityprefs";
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
