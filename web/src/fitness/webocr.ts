// Master 1.80 Gym scan on the iPhone web app: the label reader inside the page. The GOS phone app reads labels with
// Tesseract on the phone (ps-gos GymScan.kt). Here the same engine (tesseract.js, Tesseract compiled to WebAssembly,
// Apache 2.0) reads with the SAME German and English "fast" models, in a Web Worker so the screen never stalls, and the
// same search (scan-read.ts). Every file comes from this site (/client/ocr/, written by vite.config.ts ocrFiles): no CDN,
// no other server. The picture stays in this page's memory, is read, and is dropped: never saved, never sent anywhere.
// The website build only: the Mac app and the GOS app never load this file (src/gos/gymscan.ts).
import type { ScanAnswer } from "../gos/gymscan";
import { meanConf, searchLabel, type ReadLine } from "./scan-read.ts";

/** Where vite.config.ts puts the reader's files. Versioned folders, so the service worker can keep them forever. */
export const OCR_ROOT = "/client/ocr/";
const ENGINE = `${OCR_ROOT}t7/`;
const MODELS = `${OCR_ROOT}fast1/`;
const IDLE_MS = 90_000;      // as the phone: the reader's memory goes after 90 s without a scan
const START_MS = 45_000;     // the first start fetches about 6 MB once; after that the service worker has it
const BUDGET_MS = 12_000;    // as the phone: time the search may use

type Tess = import("tesseract.js").Worker;
let worker: Promise<Tess> | null = null;
let busy = false;
let idle: ReturnType<typeof setTimeout> | null = null;

/** This browser can run the reader (WebAssembly and workers). */
export const webOcrOk = () => typeof WebAssembly === "object" && typeof Worker === "function" && typeof document !== "undefined";

function start(): Promise<Tess> {
  if (worker) return worker;
  const p = (async () => {
    const T = await import("tesseract.js");
    const make = T.createWorker(["deu", "eng"], T.OEM.LSTM_ONLY, {
      workerPath: `${ENGINE}worker.min.js`, corePath: `${ENGINE}core`, langPath: MODELS,
      workerBlobURL: false,          // a blob: worker is not allowed by the page's policy (worker-src 'self')
      cacheMethod: "none",           // the service worker keeps the models; nothing extra in this browser's storage
      gzip: true, logger: () => {}, errorHandler: () => {},
    });
    let t: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, no) => { t = setTimeout(() => no(new Error("start timeout")), START_MS); });
    const w = await Promise.race([make, late]).finally(() => clearTimeout(t));
    await w.setParameters({ tessedit_pageseg_mode: T.PSM.SPARSE_TEXT, user_defined_dpi: "300" });
    return w;
  })();
  worker = p;
  p.catch(() => { if (worker === p) worker = null; });
  return p;
}
function later() {
  if (idle) clearTimeout(idle);
  idle = setTimeout(() => { const w = worker; worker = null; idle = null; void w?.then((x) => x.terminate()).catch(() => {}); }, IDLE_MS);
}

/** Load the reader ahead (when the Scan screen opens), so the first read is quick. */
export function webOcrWarm() { if (webOcrOk()) { void start().catch(() => {}); later(); } }

async function picture(url: string): Promise<HTMLImageElement | null> {
  if (!/^data:image\/(jpeg|png|webp);base64,/.test(url) || url.length > 8_000_000) return null;
  const im = new Image();
  im.src = url;
  try { await im.decode(); } catch { return null; }
  return im.naturalWidth >= 8 && im.naturalHeight >= 8 ? im : null;
}

/** The picture turned, scaled and tilted for one try (as the phone's reshape): corners a tilt leaves empty are white,
 *  and no side is over 2400 px. */
export function shapeSize(w: number, h: number, turn: number, scale: number, tilt: number) {
  const k = Math.max(w, h) * scale > 2400 ? 2400 / Math.max(w, h) : scale;
  const a = ((turn + tilt) * Math.PI) / 180;
  const c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  return { k, a, cw: Math.max(1, Math.round(w * k * c + h * k * s)), ch: Math.max(1, Math.round(w * k * s + h * k * c)) };
}
function shape(im: HTMLImageElement, turn: number, scale: number, tilt: number): HTMLCanvasElement {
  const w = im.naturalWidth, h = im.naturalHeight;
  const { k, a, cw, ch } = shapeSize(w, h, turn, scale, tilt);
  const c = document.createElement("canvas");
  c.width = cw; c.height = ch;
  const x = c.getContext("2d")!;
  x.fillStyle = "#fff"; x.fillRect(0, 0, cw, ch);
  x.translate(cw / 2, ch / 2); x.rotate(a);
  x.imageSmoothingQuality = "high";
  x.drawImage(im, (-w * k) / 2, (-h * k) / 2, w * k, h * k);
  return c;
}

type Block = { paragraphs?: { lines?: { text?: string; confidence?: number; bbox?: { y0: number; y1: number } }[] }[] };
/** The reader's answer as lines: text, how sure, box height. */
export function linesOf(blocks: Block[] | null | undefined): ReadLine[] {
  const out: ReadLine[] = [];
  for (const b of blocks ?? []) for (const p of b.paragraphs ?? []) for (const l of p.lines ?? []) {
    const text = String(l.text ?? "").replace(/\s+/g, " ").trim();
    if (text) out.push({ text, conf: Number(l.confidence ?? 0), h: Math.max(0, (l.bbox?.y1 ?? 0) - (l.bbox?.y0 ?? 0)) });
  }
  return out;
}

/** Read the text in one picture (a data: URL, as the phone's reader takes it). The same answers as the phone. */
export async function webOcrRead(img: string): Promise<ScanAnswer> {
  if (busy) return { error: "busy" };
  busy = true;
  if (idle) { clearTimeout(idle); idle = null; }
  try {
    let w: Tess;
    try { w = await start(); } catch { return { error: "model" }; }
    const im = await picture(img);
    if (!im) return { error: "image" };
    const t0 = performance.now();
    const found = await searchLabel(() => performance.now() - t0 < BUDGET_MS, async (turn, scale, tilt) => {
      const c = shape(im, turn, scale, tilt);
      try {
        const r = await w.recognize(c, {}, { blocks: true, text: false });
        return linesOf(r.data.blocks as Block[] | null);
      } finally { c.width = c.height = 0; }
    });
    im.src = "";
    return { text: found.text, conf: meanConf(found.best), title: found.title ?? "", turn: found.best?.turn ?? 0 };
  } catch {
    return { error: "failed" };
  } finally {
    busy = false;
    later();
  }
}
