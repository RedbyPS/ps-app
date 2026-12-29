// Master 1.88 Gate 2 round 3 (Astra 2): who says which unlock a queued Fitness write belongs to (fitness/store.ts queue).
// A leaf with no imports, so it is ready before any module that imports it runs, whatever order the page loads them in
// (store.ts, sync.ts, master.ts and sleepmode/lullaby.ts import each other). sleepmode/lullaby.ts fills it in as it loads.
export const fitLane: { session: () => string | null; log: (text: string) => void } = { session: () => null, log: () => {} };
