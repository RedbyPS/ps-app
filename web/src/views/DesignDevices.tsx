// Settings, "New design": with more than one kind of device, one line for each, Mac, Phone, iPhone, with its own switch. This device's own
// line is its own switch; another one's goes into the account (core/designs.ts) and that device follows by itself.
import type { ReactNode } from "react";
import { COMMON_PLACE, DESIGN_KINDS, wordOf, type DesignKind } from "../core/designs";
import { cleanLinkDev } from "../core/linkhealth";
import { phoneDevs, settingsData } from "../core/select";
import type { Settings } from "../core/model";
import { myDesignKind } from "../designsync";
import { useVault } from "../ui/kit";
import { taskMapActions } from "./TaskMap";
import "./designdevices.css";

export const DW = { mac: "Mac", gos: "Phone", ios: "iPhone", neu: "New design", old: "Old design" } as const;
/** The kinds this account really has: this device, and the others that said a word and were seen lately. */
export function useDesignKinds(): DesignKind[] {
  const s = useVault(), me = myDesignKind(), st = settingsData(s);
  if (!COMMON_PLACE || !me || s.status !== "unlocked") return [];
  const has = new Set<DesignKind>([me, ...phoneDevs(s).map((p) => p.phone)]);
  for (const d of s.docs.values()) if ((d.kind as string) === "linkdev" && cleanLinkDev(d.data)?.kind === "mac") has.add("mac");
  return DESIGN_KINDS.filter((k) => k === me || (has.has(k) && !!wordOf(st.designs, k)));
}
export function DesignDevices({ kinds, on, set, sw, say }: { kinds: DesignKind[]; /** This device's own. */ on: boolean; set: (v: boolean) => void; sw: (on: boolean, set: (v: boolean) => void, label: string) => ReactNode; say?: string }) {
  const st = settingsData(useVault()), me = myDesignKind();
  return (
    <div className="dz">
      {kinds.map((k) => { const mine = k === me, now = mine ? on : wordOf(st.designs, k)?.v !== "old"; return (
        <div key={k} className="dz-line"><div className="dz-t"><b>{DW[k]}</b><span>{now ? DW.neu : DW.old}</span>{mine && say ? <span role="status">{say}</span> : null}</div>
          {sw(now, mine ? set : (v) => { void taskMapActions.looks({ designOp: { k, v: v ? "new" : "old" } } as unknown as Partial<Settings>); }, `${DW.neu}, ${DW[k]}`)}</div>); })}
    </div>
  );
}
