// Master 1.80 Gym scan sounds (src/fitness/Scan.tsx): made of tones on the fly (ui/sfx.ts toneSfx), no sound files. Short and
// soft, so they sit under gym music: a shutter as the label is taken, a bright rising pair when it is found, a low soft
// note when nothing matches, a small chord when the exercise goes in. Pure data: tests/fitness-scansound.test.ts.
import type { EditTone } from "../core/editsounds";

export type ScanSound = "shutter" | "found" | "miss" | "added";

export const SCAN_TONES: Record<ScanSound, readonly EditTone[]> = {
  // a camera click: a short noise snap and a tiny high tick
  shutter: [
    { f: 3200, to: 1400, dur: 0.05, peak: 0.16, wave: 3, at: 0 },
    { f: 2100, dur: 0.025, peak: 0.08, wave: 1, at: 0.045 },
  ],
  // found: two bright notes up (E6, B6)
  found: [
    { f: 1318.5, dur: 0.09, peak: 0.14, wave: 0, at: 0 },
    { f: 1975.5, dur: 0.16, peak: 0.12, wave: 0, at: 0.08 },
  ],
  // nothing found: one soft falling note
  miss: [{ f: 392, to: 300, dur: 0.18, peak: 0.12, wave: 1, at: 0 }],
  // added: a soft major chord that blooms (C6, E6, G6)
  added: [
    { f: 1046.5, dur: 0.22, peak: 0.1, wave: 0, at: 0 },
    { f: 1318.5, dur: 0.22, peak: 0.08, wave: 0, at: 0.05 },
    { f: 1568, dur: 0.3, peak: 0.08, wave: 0, at: 0.1 },
  ],
};
