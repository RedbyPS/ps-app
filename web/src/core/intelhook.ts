// Master Intelligence (Master 1.91): the two clicks that may bring a suggestion, reported by core/actions.ts and heard by src/intel.ts.
// Only a click in Master on this device reports: a tick made by a click (the Tab list, the island, the task map), and Working on chosen
// by a click. Never a sync from another device, the Task API, a widget, a routine, an undo, an import or a page load: those paths
// do not call these. Nothing here waits or throws back into the click.
type Fn = (id: string) => void;
let onTick: Fn | null = null, onWork: Fn | null = null;
export function setIntelHooks(h: { tick: Fn; work: Fn } | null) { onTick = h?.tick ?? null; onWork = h?.work ?? null; }
export function humanTick(id: string) { try { onTick?.(id); } catch { /* never back into the click */ } }
export function humanWork(id: string) { try { onWork?.(id); } catch { /* never back into the click */ } }
