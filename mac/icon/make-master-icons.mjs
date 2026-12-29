#!/usr/bin/env node
// The Master icons (Master release, Dec 2026), for every build: the Mac app, the Android app, the phone web app and the website.
//
//   node icon/make-master-icons.mjs [--phone <phone folder>] [--web <web folder>] [--sheet <file.png>]
//
// Made from one picture, icon/master-source.png (the developer's chrome M, 1254 x 1254, kept byte for byte). It is only cropped,
// scaled and masked: the M is never redrawn or recoloured. Where a layer has to reach past the edge of the picture
// (Android's 108 dp canvas, the maskable web icon) the picture's own edge pixels carry on outwards, so there is no seam.
// The one flat shape, Android's monochrome layer, is the M's own outline taken out of the picture.
// Plain Node, no packages. The same picture gives the same files, byte for byte, every run.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync, inflateSync, crc32 as zcrc } from "node:zlib";

const HERE = dirname(fileURLToPath(import.meta.url));
const arg = (n, ...d) => {
  const i = process.argv.indexOf(n);
  if (i > 0) return resolve(process.argv[i + 1]);
  return d.map((x) => resolve(HERE, "../..", x)).find((p) => existsSync(p)) ?? null;
};

// ---- PNG, 8 bit RGB or RGBA, no interlace ----
const crc = zcrc ?? ((b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; });
function decode(buf) {
  let p = 8, w = 0, h = 0, ch = 0; const idat = [];
  while (p < buf.length) {
    const n = buf.readUInt32BE(p), t = buf.toString("latin1", p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + n);
    if (t === "IHDR") { w = d.readUInt32BE(0); h = d.readUInt32BE(4); if (d[8] !== 8 || d[12] !== 0 || ![2, 6].includes(d[9])) throw new Error("8 bit RGB or RGBA PNG only"); ch = d[9] === 6 ? 4 : 3; }
    if (t === "IDAT") idat.push(d);
    p += 12 + n;
  }
  const raw = inflateSync(Buffer.concat(idat)), st = w * ch, out = new Uint8Array(st * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (st + 1)], r = y * (st + 1) + 1, o = y * st;
    for (let x = 0; x < st; x++) {
      const a = x >= ch ? out[o + x - ch] : 0, b = y ? out[o + x - st] : 0, c = x >= ch && y ? out[o + x - st - ch] : 0;
      let v = raw[r + x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[o + x] = v;
    }
  }
  const px = new Float32Array(w * h * 4);
  for (let i = 0; i < w * h; i++) { for (let k = 0; k < 3; k++) px[i * 4 + k] = out[i * ch + k]; px[i * 4 + 3] = ch === 4 ? out[i * 4 + 3] : 255; }
  return { w, h, px };
}
function encode({ w, h, px }, alpha) {
  const ch = alpha ? 4 : 3, st = w * ch, raw = Buffer.alloc((st + 1) * h), row = new Uint8Array(st), prev = new Uint8Array(st);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) for (let k = 0; k < ch; k++) row[x * ch + k] = Math.max(0, Math.min(255, Math.round(px[(y * w + x) * 4 + k])));
    raw[y * (st + 1)] = 4;   // Paeth
    for (let x = 0; x < st; x++) {
      const a = x >= ch ? row[x - ch] : 0, b = prev[x], c = x >= ch ? prev[x - ch] : 0, q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c);
      raw[y * (st + 1) + 1 + x] = row[x] - (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
    }
    prev.set(row);
  }
  const chunk = (t, d) => { const o = Buffer.alloc(12 + d.length); o.writeUInt32BE(d.length, 0); o.write(t, 4, "latin1"); d.copy(o, 8); o.writeUInt32BE(crc(o.subarray(4, 8 + d.length)) >>> 0, 8 + d.length); return o; };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = alpha ? 6 : 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ih), chunk("sRGB", Buffer.from([0])), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

// ---- scaling: Lanczos 3, colours weighted by alpha; past the edge the edge pixel is used ----
const sinc = (x) => (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));
/** The square of `src` with its middle at cx, cy and `side` pixels wide (it may reach past the picture), as n x n.
 *  `edge`: how many pixels at the rim are left out when it reaches past (the source's last rows are a shade darker). */
function cut(src, cx, cy, side, n, edge = side > src.w ? 14 : 0) {
  const s = side / n, f = Math.max(1, s), R = 3 * f;
  const taps = (c0, len) => Array.from({ length: n }, (_, i) => {
    const c = c0 - side / 2 + (i + 0.5) * s - 0.5, w = []; let sum = 0;
    for (let j = Math.ceil(c - R); j <= c + R; j++) { const v = sinc((j - c) / f) * sinc((j - c) / f / 3); w.push([Math.max(edge, Math.min(len - 1 - edge, j)), v]); sum += v; }
    return w.map(([j, v]) => [j, v / sum]);
  });
  const tx = taps(cx, src.w), ty = taps(cy, src.h), rows = new Map(), px = new Float32Array(n * n * 4);
  const row = (y) => {
    let r = rows.get(y); if (r) return r;
    r = new Float32Array(n * 4);
    for (let x = 0; x < n; x++) for (const [j, v] of tx[x]) { const q = (y * src.w + j) * 4, a = src.px[q + 3] / 255 * v; for (let k = 0; k < 3; k++) r[x * 4 + k] += src.px[q + k] * a; r[x * 4 + 3] += a; }
    rows.set(y, r); return r;
  };
  for (let y = 0; y < n; y++) {
    for (const [j, v] of ty[y]) { const r = row(j); for (let x = 0; x < n * 4; x++) px[y * n * 4 + x] += r[x] * v; }
    for (let x = 0; x < n; x++) { const q = (y * n + x) * 4, a = px[q + 3]; for (let k = 0; k < 3; k++) px[q + k] = a > 1e-4 ? Math.max(0, Math.min(255, px[q + k] / a)) : 0; px[q + 3] = Math.max(0, Math.min(255, a * 255)); }
  }
  return { w: n, h: n, px };
}
/** Rounded corners (a soft one pixel edge), radius as a share of the side. */
function rounded(im, share) {
  const n = im.w, r = n * share, out = { ...im, px: im.px.slice() };
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const dx = Math.max(r - x - 0.5, x + 0.5 - (n - r), 0), dy = Math.max(r - y - 0.5, y + 0.5 - (n - r), 0);
    out.px[(y * n + x) * 4 + 3] *= Math.max(0, Math.min(1, r - Math.hypot(dx, dy) + 0.5));
  }
  return out;
}

const srcFile = join(HERE, "master-source.png");
if (!existsSync(srcFile)) { console.error("make-master-icons: no icon/master-source.png here (the finished icons are in the repo, the picture is not)"); process.exit(1); }
const src = decode(readFileSync(srcFile));
if (src.w !== 1254 || src.h !== 1254) throw new Error(`master-source.png is ${src.w} x ${src.h}, expected 1254 x 1254`);

// ---- the M's own outline: everything the dark red ground does not reach from the edges (the light on the floor, from row FLOOR down, is ground too) ----
const N = src.w, FLOOR = 1007, dark = (i) => i >= FLOOR * src.w || (src.px[i * 4 + 1] < 40 && src.px[i * 4] < 105), ground = new Uint8Array(N * N), todo = [];
for (let i = 0; i < N; i++) for (const j of [i, i * N, (N - 1) * N + i, i * N + N - 1]) if (!ground[j]) { ground[j] = 1; todo.push(j); }
while (todo.length) {
  const i = todo.pop(), x = i % N, y = (i / N) | 0;
  for (const j of [x ? i - 1 : -1, x < N - 1 ? i + 1 : -1, y ? i - N : -1, y < N - 1 ? i + N : -1]) if (j >= 0 && !ground[j] && dark(j)) { ground[j] = 1; todo.push(j); }
}
// The red light along the bottom curves is a hair line apart from the M: close gaps of up to 9 px there, and only there
// (the inner corners stay as sharp as they are), then keep the one big piece.
const SMOOTH = 13, FEET = 720, disc = []; for (let y = -9; y <= 9; y++) for (let x = -9; x <= 9; x++) if (x * x + y * y <= 81) disc.push(y * N + x);
const grow = (m, v) => { const o = m.slice(); for (let i = N * FEET; i < N * (N - 30); i++) if (m[i] === v && (m[i - 1] !== v || m[i + 1] !== v || m[i - N] !== v || m[i + N] !== v)) for (const d of disc) o[i + d] = v; return o; };
const closed = grow(grow(ground, 0), 1), piece = new Uint8Array(N * N);
for (let i = 0; i < N * N; i++) if (i < N * (FEET + 12) || i >= N * FLOOR || !ground[i]) closed[i] = ground[i];
{ const st = [600 * N + 280]; piece[st[0]] = 1; while (st.length) { const i = st.pop(); for (const j of [i - 1, i + 1, i - N, i + N]) if (!piece[j] && !closed[j]) { piece[j] = 1; st.push(j); } } }
let x0 = N, x1 = 0, y0 = N, y1 = 0;
for (let i = 0; i < N * N; i++) if (piece[i]) { const x = i % N, y = (i / N) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
const CX = (x0 + x1 + 1) / 2, CY = (y0 + y1 + 1) / 2;
let R = 0; for (let i = 0; i < N * N; i++) if (piece[i]) R = Math.max(R, Math.hypot(i % N + 0.5 - CX, ((i / N) | 0) + 0.5 - CY));
// The picture's soft rim and the glow make that edge step by a few pixels: smooth it with a wide blur (three box passes)
// and cut at one half, so the outline runs in clean curves along the same line. The straight outer sides stay straight.
const shape = { w: N, h: N, px: new Float32Array(N * N * 4).fill(255) };
{
  let m = Float32Array.from(piece), t = new Float32Array(N * N);
  const box = (from, to, r, step, line) => { for (let l = 0; l < N; l++) { let sum = 0; const o = l * line; for (let i = -r; i <= r; i++) sum += from[o + Math.max(0, i) * step]; for (let i = 0; i < N; i++) { to[o + i * step] = sum / (2 * r + 1); sum += from[o + Math.min(N - 1, i + r + 1) * step] - from[o + Math.max(0, i - r) * step]; } } };
  for (let k = 0; k < 3; k++) { box(m, t, SMOOTH, 1, N); box(t, m, SMOOTH, N, 1); }
  for (let i = 0; i < N * N; i++) shape.px[i * 4 + 3] = 255 * Math.max(0, Math.min(1, (m[i] - 0.5) * SMOOTH + 0.5));
}
let g = [0, 0, 0]; for (let i = 0; i < N; i++) for (const j of [i, i * N, i * N + N - 1]) for (let k = 0; k < 3; k++) g[k] += src.px[j * 4 + k] / (3 * N);
const GROUND = "#" + g.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("").toUpperCase();
console.log(`the M: ${x0},${y0} to ${x1},${y1}, middle ${CX},${CY}, reaches ${R.toFixed(1)} px from it; ground ${GROUND}`);

const FULL = [N / 2, N / 2, N];
const TIGHT = [CX, CY, 980];             // small sizes: the same picture, cropped closer, so the M is 89 % of the width
const SAFE = (share) => [CX, CY, R / (share / 2)];   // the whole M inside a circle of `share` of the canvas
const put = (f, im, alpha = false) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, encode(im, alpha)); console.log("  " + f); };

// ---- Mac ----
put(join(HERE, "icon-1024.png"), cut(src, ...FULL, 1024));
put(join(HERE, "icon-small-1024.png"), cut(src, ...TIGHT, 1024));   // build.sh: the 16 and 32 pixel entries
put(join(HERE, "hatch-1024.png"), rounded(cut(src, ...FULL, 1024), 0.2237), true);   // the Hatch scenes and the update card
// ---- phone web app and website ----
const WEB = arg("--web", "web", "web"), PHONE = arg("--phone", "ps-gos", "phone");
if (WEB) {
  for (const d of ["todolist-mobile/static", "public"]) {
    for (const n of [180, 192, 512]) put(join(WEB, d, `icon-master-${n}.png`), cut(src, ...FULL, n));
    put(join(WEB, d, "icon-master-32.png"), cut(src, ...TIGHT, 32));   // the browser tab
    put(join(WEB, d, "icon-master-maskable-512.png"), cut(src, ...SAFE(0.78), 512));   // inside the 80 % safe circle
  }
  put(join(WEB, "src/assets/master-icon.png"), cut(src, ...FULL, 168));
}
// ---- Android: 108 dp layers, the M inside the 66 dp safe circle ----
if (PHONE) for (const [d, n] of [["mdpi", 108], ["hdpi", 162], ["xhdpi", 216], ["xxhdpi", 324], ["xxxhdpi", 432]]) {
  put(join(PHONE, `app/src/main/res/mipmap-${d}/ic_master_front.png`), cut(src, ...SAFE(64 / 108), n));
  put(join(PHONE, `app/src/main/res/mipmap-${d}/ic_master_mono.png`), cut(shape, ...SAFE(64 / 108), n), true);
}

// ---- contact sheet ----
const sheet = arg("--sheet");
if (sheet) {
  const W = 1500, H = 1180, S = { w: W, h: H, px: new Float32Array(W * H * 4).fill(255) };
  const fill = (x, y, w, h, c) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) for (let k = 0; k < 3; k++) S.px[(j * W + i) * 4 + k] = c[k]; };
  const draw = (im, x, y, zoom = 1, tint) => { for (let j = 0; j < im.h * zoom; j++) for (let i = 0; i < im.w * zoom; i++) { const q = (((j / zoom) | 0) * im.w + ((i / zoom) | 0)) * 4, t = ((y + j) * W + x + i) * 4, a = im.px[q + 3] / 255; for (let k = 0; k < 3; k++) S.px[t + k] = S.px[t + k] * (1 - a) + (tint ? tint[k] : im.px[q + k]) * a; } };
  const LIGHT = [236, 236, 240], DARK = [28, 28, 32];
  fill(0, 0, W, H, [250, 250, 252]); fill(0, 0, W, 420, LIGHT); fill(750, 0, 750, 420, DARK);
  // row 1: Mac, as macOS masks it, on light and on dark: 256, 128, 64, then 32 and 16 (tight crop), each at its real size
  for (const x of [20, 770]) { let p = x; for (const n of [256, 128, 64]) { draw(rounded(cut(src, ...FULL, n), 0.2237), p, 40); p += n + 24; } for (const n of [32, 16]) { draw(rounded(cut(src, ...TIGHT, n), 0.2237), p, 40); p += n + 24; }
    // 16 and 32 px enlarged: whole picture, then tight crop
    p = x; for (const [c, n, z] of [[FULL, 16, 5], [TIGHT, 16, 5], [FULL, 32, 3], [TIGHT, 32, 3]]) { draw(rounded(cut(src, ...c, n), 0.2237), p, 310, z); p += n * z + 24; } }
  // row 2: Android at 192 px: circle, squircle, rounded square of the 72 dp window; themed (light, dark); then the raw layer with its circle
  const front = cut(src, ...SAFE(64 / 108), 324), mono = cut(shape, ...SAFE(64 / 108), 324);
  const win = (im) => { const o = { w: 216, h: 216, px: new Float32Array(216 * 216 * 4) }; for (let y = 0; y < 216; y++) for (let x = 0; x < 216; x++) for (let k = 0; k < 4; k++) o.px[(y * 216 + x) * 4 + k] = im.px[((y + 54) * 324 + x + 54) * 4 + k]; return o; };
  draw(rounded(win(front), 0.5), 20, 450); draw(rounded(win(front), 0.35), 256, 450); draw(rounded(win(front), 0.18), 492, 450);
  const disc = (c) => rounded({ w: 216, h: 216, px: new Float32Array(216 * 216 * 4).map((_, i) => (i % 4 === 3 ? 255 : c[i % 4])) }, 0.5);
  draw(disc([214, 226, 255]), 728, 450); draw(win(mono), 728, 450, 1, [24, 48, 110]); draw(disc([44, 54, 78]), 964, 450); draw(win(mono), 964, 450, 1, [200, 215, 255]);
  draw(front, 1170, 440, 1);
  // small round: 48 and 36 px, as in a notification shade
  for (const [i, n] of [[0, 48], [1, 36]]) { const o = cut({ w: 216, h: 216, px: win(front).px }, 108, 108, 216, n); draw(rounded(o, 0.5), 20 + i * 70, 690); }
  // row 3: phone web app 180 (iOS corners), 192, maskable in a circle, browser tab 32 and 16, sign in mark 84
  draw(rounded(cut(src, ...FULL, 180), 0.225), 20, 790); draw(cut(src, ...FULL, 192), 230, 790);
  const mk = cut(src, ...SAFE(0.78), 256); draw(rounded(mk, 0.5), 450, 790); draw(mk, 730, 790);
  fill(1020, 790, 440, 60, [222, 225, 230]); draw(cut(src, ...TIGHT, 32), 1036, 804); draw(cut(src, ...TIGHT, 16), 1090, 812); draw(rounded(cut(src, ...FULL, 84), 0.22), 1020, 880);
  writeFileSync(sheet, encode(S, false)); console.log("  " + sheet);
  // the flat shape on its own, enlarged: as a themed icon, and laid half see through over the picture it was taken from
  const n = 760, A = { w: 2 * n + 60, h: n + 40, px: new Float32Array((2 * n + 60) * (n + 40) * 4).fill(255) }, big = cut(shape, CX, CY, 1000, n), pic = cut(src, CX, CY, 1000, n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) for (let k = 0; k < 3; k++) {
    const q = (y * n + x) * 4, a = big.px[q + 3] / 255, l = ((y + 20) * A.w + x + 20) * 4, r = l + (n + 20) * 4;
    A.px[l + k] = [214, 226, 255][k] * (1 - a) + [24, 48, 110][k] * a;
    A.px[r + k] = pic.px[q + k] * (1 - a * 0.55) + [60, 200, 120][k] * a * 0.55;
  }
  const f = sheet.replace(/\.png$/, "-flat.png"); writeFileSync(f, encode(A, false)); console.log("  " + f);
}
