// Which Edit screen opens on the Mac: the one of 1.55 (false) or the new, calm one (views/EditNew.tsx). From 2.00 the new one comes with the new
// Mac design and goes with it: New design off, and the Edit screen is 1.55's again. VITE_MASTER_EDIT=old keeps the old one in a build.
// Nothing is saved here, and both write the same record.
import { useSyncExternalStore } from "react";
import { macDesign, onMacDesign } from "./master/mac/on";
const env = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};
const IN = env.MODE === "ps" && env.VITE_MASTER_EDIT !== "old";
export const newEdit = (): boolean => IN && macDesign();
export const useNewEdit = (): boolean => useSyncExternalStore(onMacDesign, newEdit);
