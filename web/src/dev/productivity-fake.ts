// DEV ONLY (Master 1.87 verify): the four productivity features in one of the account states the 1.87 release gate checks
// (~/Projects/ps-handover-notes/v187/verify). ?prod=fresh (no settings record at all), untouched (1.86, no productivity
// key), on186 (all four On, no 1.87 stamp), off186 (all four Off), on187 (all four On in 1.87, stamped, no Edit mode
// piece added), on187added (as on187, the synced Tab layout holds a Plan Today and a Smart views copy added on a Mac),
// on187plan (only the Plan Today copy), off187added (the copies synced, then all four switched Off in 1.87). No ?prod: the fictional data as it was. Never in a release build (dev/fake.ts is dev only).
import type { Doc } from "../core/model";

const IDS = ["plan-today", "map-blocks", "resume-context", "smart-views"] as const;
const all = <T,>(v: T) => Object.fromEntries(IDS.map((id) => [id, v]));

export function withProductivityState(docs: Doc[]): Doc[] {
  const want = typeof location !== "undefined" ? new URLSearchParams(location.search).get("prod") : null;
  if (!want) return docs;
  if (want === "fresh") return docs.filter((d) => d.kind !== "settings" && d.kind !== "tablayout");
  const copies = want === "on187added" || want === "off187added" ? ["plantoday.v187a1b2", "smartviews.v187c3d4"] : want === "on187plan" ? ["plantoday.v187a1b2"] : [];
  const layout: Doc[] = copies.length ? [{ id: "v187layout01", ws: null, kind: "tablayout", author: "dev", updatedAt: new Date().toISOString(),
    data: { pos: {}, hidden: [], at: "2026-12-09T00:00:00.000Z", extra: copies } }] : [];
  return [...layout, ...docs.filter((d) => d.kind !== "tablayout").map((d) => {
    if (d.kind !== "settings") return d;
    const { productivity: _p, productivitySet: _s, ...rest } = d.data as Record<string, unknown>;
    const on187 = want === "on187" || want === "on187added" || want === "on187plan";
    const extra = want === "on186" ? { productivity: all(true) } : want === "off186" ? { productivity: all(false) }
      : on187 ? { productivity: all(true), productivitySet: all("1.87") }
      : want === "off187added" ? { productivity: all(false), productivitySet: all("1.87") } : {};
    return { ...d, data: { ...rest, ...extra } } as Doc;
  })];
}
