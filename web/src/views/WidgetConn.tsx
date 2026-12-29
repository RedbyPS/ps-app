// Settings > Claude widget (Master 1.91, local build: nothing deployed or registered). Mac only. Every switch is off until the
// person switches it on; read only unless they allow more. Rules and the ONE tool schema: core/widgetconn.ts. The part that
// runs: src/widgetconn.ts. The Mac's half: ps-mac WidgetConn.swift. Looks: taskapi.css (the AI task API's tokens).
// Every word here waits for approval (v191/widget-report.md, Words for approval).
import { useEffect, useState } from "react";
import { MASTER_MAC, masterPost, useMasterSettings } from "../master";
import { sfx } from "../ui/sfx";
import { useVault } from "../ui/kit";
import { settingsData } from "../core/select";
import { WIDGET_FIELDS, choosableLists, cleanWidgetConf, connectorUrl, type FieldId, type Via, type WidgetConf } from "../core/widgetconn";
import { newWidgetKey, revokeWidgetKey, setWidgetConf } from "../widgetconn";
import "./taskapi.css";

const STATE: Record<string, string> = { off: "Off", notSetUp: "Not set up", connecting: "Connecting", connected: "Connected", retrying: "Not connected", on: "On", error: "Not running" };

function Switch({ on, label, line, flip }: { on: boolean; label: string; line?: string; flip: () => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} className={`api-scope${on ? " on" : ""}`} onClick={() => { sfx.click(); flip(); }}>
      <span className="api-sw" aria-hidden="true"><i /></span>
      <span className="api-sl"><b>{label}</b>{line ? <em>{line}</em> : null}</span>
    </button>
  );
}

export function WidgetConnSettings() {
  const ps = useMasterSettings();
  const mac = ps?.widgetConn;
  const v = useVault();
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const [flash, setFlash] = useState<string | null>(null);
  const [sure, setSure] = useState<string | null>(null);
  useEffect(() => { if (!flash) return; const t = setTimeout(() => setFlash(null), 4000); return () => clearTimeout(t); }, [flash]);
  useEffect(() => { if (!sure) return; const t = setTimeout(() => setSure(null), 5000); return () => clearTimeout(t); }, [sure]);

  if (!MASTER_MAC) return <p className="api-soft">The Claude widget connector runs in Master on your Mac: open Settings there.</p>;
  if (v.status !== "unlocked" || v.role !== "owner") return <p className="api-soft">Unlock Master to set this up.</p>;
  const st = settingsData(v);
  const c: WidgetConf = cleanWidgetConf(st.widgetConn);
  const lists = choosableLists({ settings: () => st });
  const set = (p: Partial<Omit<WidgetConf, "creds">>) => { void setWidgetConf(p); };
  const toggleList = (id: string) => set({ lists: c.lists.includes(id) ? c.lists.filter((x) => x !== id) : [...c.lists, id] });
  const toggleField = (id: FieldId) => set({ fields: c.fields.includes(id) ? c.fields.filter((x) => x !== id) : [...c.fields, id] });
  const mint = (via: Via) => { sfx.click(); newWidgetKey(via); setFlash(via); };
  const address = connectorUrl(mac?.relayUrl ?? null, c.room);
  const keysOf = (via: Via) => c.creds.filter((k) => k.via === via);

  return (
    <div className="api-wrap">
      <p className="api-intro">Lets a <b>Claude widget</b> on your phone, or Claude on this Mac, read the lists you choose. Read only unless you allow more. Off until you switch it on.</p>

      <div className="api-top">
        <button type="button" role="switch" aria-checked={c.on} className={`api-sw big${c.on ? " on" : ""}`} onClick={() => { sfx.click(); set({ on: !c.on }); }}>
          <i aria-hidden="true" /><span>{c.on ? "Connector on" : "Connector off"}</span>
        </button>
      </div>

      <section className="api-card" aria-label="Which lists">
        <h4>Which lists</h4>
        <div className="api-scopes">
          {lists.map((l) => <Switch key={l.id} on={c.lists.includes(l.id)} label={l.name} flip={() => toggleList(l.id)} />)}
        </div>
        <p className="api-soft">Only the lists you choose. A new list is never added by itself.</p>
      </section>

      <section className="api-card" aria-label="Which details">
        <h4>Which details</h4>
        <div className="api-scopes">
          {WIDGET_FIELDS.map((f) => <Switch key={f.id} on={c.fields.includes(f.id)} label={f.label} flip={() => toggleField(f.id)} />)}
        </div>
      </section>

      <section className="api-card" aria-label="What it may change">
        <h4>What it may change</h4>
        <div className="api-scopes">
          <Switch on={c.addInbox} label="Add to AI Inbox" line="Add a new task to your AI Inbox." flip={() => set({ addInbox: !c.addInbox })} />
          <Switch on={c.markDone} label="Mark done" line="Mark a task on a chosen list done." flip={() => set({ markDone: !c.markDone })} />
        </div>
        <p className="api-note" role="note">It can never delete or edit a task. Anything switched on here, Claude can do without asking you first.</p>
      </section>

      <section className="api-card" aria-label="Phone widget">
        <Switch on={c.relay} label="Phone widget" line="Through your own relay. Claude reaches it over the internet." flip={() => set({ relay: !c.relay })} />
        {c.relay ? <>
          <div className="api-row">
            <span className={`api-pill${mac?.relay === "connected" ? " good" : mac?.relay === "retrying" ? " bad" : ""}`} role="status">{STATE[mac?.relay ?? "off"] ?? "Off"}</span>
          </div>
          <label className="api-soft" htmlFor="wc-url">Relay address</label>
          <div className="api-row">
            <input id="wc-url" className="input" inputMode="url" placeholder="https://" value={url || (mac?.relayUrl ?? "")} onChange={(e) => setUrl(e.target.value)} />
            <button type="button" className="btn quiet sm" onClick={() => { sfx.click(); if (!/^https:\/\//i.test(url)) { setFlash("url"); return; } masterPost({ type: "widget:relaySet", url }); setUrl(""); }}>Save</button>
            {mac?.relayUrl ? <button type="button" className="btn quiet sm" onClick={() => { sfx.click(); masterPost({ type: "widget:relaySet", url: "" }); }}>Remove</button> : null}
          </div>
          {flash === "url" ? <span className="api-bad">This must start with https://</span> : null}
          <label className="api-soft" htmlFor="wc-key">Relay key</label>
          <div className="api-row">
            <input id="wc-key" className="input" type="password" autoComplete="off" placeholder="Paste the relay key" value={key} onChange={(e) => setKey(e.target.value)} />
            <button type="button" className="btn quiet sm" onClick={() => { sfx.click(); masterPost({ type: "widget:relayKey", key }); setKey(""); }}>Save</button>
            {mac?.relayKeySaved ? <button type="button" className="btn quiet sm" onClick={() => { sfx.click(); masterPost({ type: "widget:relayKeyRemove" }); }}>Remove</button> : null}
          </div>
          <p className="api-soft">{mac?.relayKeySaved ? "Saved on this Mac." : "Not set on this Mac yet."}</p>
          {address ? <p className="api-soft">Connector address: <code className="api-url">{address}</code></p> : null}
          <Keys via="relay" list={keysOf("relay")} mint={mint} flash={flash} sure={sure} setSure={setSure} />
        </> : null}
      </section>

      <section className="api-card" aria-label="Claude on this Mac">
        <Switch on={c.local} label="Claude on this Mac" line="For Claude Desktop and Claude Code. The connector runs on this Mac. Claude may send the task details you choose to Anthropic." flip={() => set({ local: !c.local })} />
        {c.local ? <>
          <div className="api-row">
            <span className={`api-pill${mac?.local === "on" ? " good" : mac?.local === "error" ? " bad" : ""}`} role="status">{STATE[mac?.local ?? "off"] ?? "Off"}</span>
            {mac?.localError ? <span className="api-bad">{mac.localError}</span> : null}
          </div>
          <Keys via="local" list={keysOf("local")} mint={mint} flash={flash} sure={sure} setSure={setSure} />
        </> : null}
      </section>

      <p className="api-note" role="note">Locked, signed out or offline: nothing answers. Keys belong to this account only, and are separate from the AI task API key.</p>
    </div>
  );
}

function Keys({ via, list, mint, flash, sure, setSure }: { via: Via; list: { id: string; tail: string; made: number }[]; mint: (v: Via) => void; flash: string | null; sure: string | null; setSure: (s: string | null) => void }) {
  return (
    <div className="api-scopes">
      {list.map((k) => (
        <div key={k.id} className="api-row">
          <code className="api-key">{`psw_${"•".repeat(12)}${k.tail}`}</code>
          <span className="api-soft">{new Date(k.made).toLocaleDateString()}</span>
          <button type="button" className={`btn quiet sm${sure === k.id ? " danger" : ""}`} onClick={() => {
            sfx.click();
            if (sure !== k.id) { setSure(k.id); return; }
            setSure(null); void revokeWidgetKey(k.id);
          }}>{sure === k.id ? "Sure? It stops working now" : "Revoke"}</button>
        </div>
      ))}
      <div className="api-row">
        <button type="button" className="btn quiet sm" onClick={() => mint(via)}>{via === "relay" ? "New phone key" : "New key for this Mac"}</button>
        {flash === via ? <span className="api-soft">Copied. Paste it into Claude now: it is not shown again.</span> : null}
      </div>
    </div>
  );
}
