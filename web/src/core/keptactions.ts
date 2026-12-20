// 1.93 Grace: which actions the Kept versions screen offers for one kept version (design section 3, R5, R8). Pure.
import { KW } from "./keptwords.ts";
import type { KindClass } from "./keptkinds.ts";

export type KeptRowLike = {
  cls: KindClass; readable: boolean; deleted: boolean; parked: boolean; parkedDeletion: boolean;
  current: { state: "live" | "deleted" | "missing" | "unreadable" };
};
/** Which actions one kept version offers right now (pure; tests/keptscreen.test.ts). */
export function actionsFor(r: KeptRowLike): { putBack: boolean; copy: boolean; deleteAgain: boolean; keep: boolean; remove: boolean; removeLine: string | null; readOnly: boolean } {
  const readOnly = r.cls === "readonly" || !r.readable;
  const live = r.current.state === "live";
  const putBack = !readOnly && !r.deleted && live;   // web review r1 finding 5: a missing target offers no Put back
  const copy = !readOnly && !r.deleted && r.cls === "copyable";
  const deleteAgain = !readOnly && live && (r.deleted || r.parkedDeletion);
  const keep = r.parked;
  // Remove is always possible, except while the row it protects still waits: then the line names only what is available.
  const removeLine = r.parked ? (deleteAgain ? KW.firstDeleteAgain : putBack ? KW.firstPutBack : KW.firstKeep) : null;
  return { putBack, copy, deleteAgain, keep, remove: !r.parked, removeLine, readOnly };
}
