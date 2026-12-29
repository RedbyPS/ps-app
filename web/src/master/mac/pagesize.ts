// The size of the list's page, for places worked out from it (core/clearrail.ts), and where the menu of the new design ends.
import { useSyncExternalStore } from "react";
import { AIR } from "../../core/clearrail";
import { onRelayout, tucked } from "../../ui/relayout";
/** The menu's sheet: 22 to its left, 208 wide, 22 to its right (mac.css --mm-rail and .mm-sheet). */
export const RAIL_LINE = 22 + 208 + 22 + AIR;
let now = { w: typeof window === "undefined" ? 1440 : window.innerWidth, h: typeof window === "undefined" ? 900 : window.innerHeight };
const take = () => { if (!tucked() && (window.innerWidth !== now.w || window.innerHeight !== now.h)) now = { w: window.innerWidth, h: window.innerHeight }; };
export const pageSize = () => { if (typeof window !== "undefined") take(); return now; };
export const usePageSize = () => useSyncExternalStore((f) => onRelayout(() => { const was = now; take(); if (was !== now) f(); }), pageSize, pageSize);
