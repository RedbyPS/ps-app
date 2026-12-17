const canvas = document.querySelector('#flight');
const ctx = canvas.getContext('2d');
const again = document.querySelector('#again');
const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
const still = new URLSearchParams(location.search).get('frame');

const dimensions = { width: 1254, height: 1254 };
const pivot = { x: 612, y: 589 };
const departureEnd = 1530;
const previewReady = 1710;
const returnLength = 1400;
const clamp = (n) => Math.max(0, Math.min(1, n));
const smooth = (n) => { const t = clamp(n); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

let width = 0;
let height = 0;
let ratio = 1;
let layers;
let start = 0;
let readyAt;
let runId = 0;
let lastTime = 0;

function surface() {
  const layer = document.createElement('canvas');
  layer.width = dimensions.width;
  layer.height = dimensions.height;
  return layer;
}

function cut(source, shape) {
  const layer = surface();
  const pen = layer.getContext('2d');
  pen.clip(new Path2D(shape));
  pen.drawImage(source, 0, 0);
  return layer;
}

// Lift the white paper off the supplied pink backdrop. Every visible texel is from the logo.
function prepare(photo) {
  const paper = surface();
  const pen = paper.getContext('2d', { willReadFrequently: true });
  pen.drawImage(photo, 0, 0);
  const bitmap = pen.getImageData(0, 0, paper.width, paper.height);
  const pixels = bitmap.data;
  const backdrop = [230, 76, 122];
  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = smooth((pixels[i + 1] - pixels[i] * 0.43 + 3) / 24);
    if (alpha > 0 && alpha < 1) {
      for (let channel = 0; channel < 3; channel++) {
        pixels[i + channel] = (pixels[i + channel] - backdrop[channel] * (1 - alpha)) / alpha;
      }
    }
    pixels[i + 3] = Math.round(alpha * 255);
  }
  pen.putImageData(bitmap, 0, 0);

  return {
    paper,
    far: cut(paper, 'M 597 641 L 718 436 L 977 208 L 887 551 L 826 584 L 715 734 L 658 785 L 586 727 Z'),
    near: cut(paper, 'M 151 159 L 456 423 L 482 452 L 705 732 L 665 779 L 545 827 L 493 850 L 258 553 Z'),
    body: cut(paper, 'M 261 911 L 493 831 L 664 771 L 812 578 Q 830 559 852 551 L 917 524 Q 932 520 950 525 L 1068 558 L 1068 568 L 943 629 L 925 700 Q 894 795 863 839 Q 836 875 790 890 L 396 1014 L 260 927 Z'),
  };
}

function resize() {
  width = window.innerWidth;
  height = window.innerHeight;
  ratio = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  if (layers) paint(lastTime);
}

function wing(layer, x, y, fold, bank, perspective) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(bank * fold);
  ctx.scale(1 + fold * perspective, 1 - fold * 0.73);
  ctx.translate(-x, -y);
  ctx.drawImage(layer, 0, 0);
  ctx.restore();
}

function bird({ x, y, scale, yaw = 1, roll = 0, beat = 0, strength = 1 }) {
  const flap = (offset) => {
    const cosine = (1 - Math.cos(beat + offset)) * 0.5;
    return cosine ** 1.12 * strength;
  };
  const nearFold = flap(0);
  const farFold = flap(-0.13);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(roll);
  ctx.scale(scale * yaw, scale);
  ctx.translate(-pivot.x, -pivot.y);
  if (Math.max(nearFold, farFold) < 0.015) {
    ctx.drawImage(layers.paper, 0, 0);
  } else {
    wing(layers.far, 666, 732, farFold, 0.115, -0.078);
    wing(layers.near, 589, 796, nearFold, -0.09, 0.054);
    ctx.drawImage(layers.body, 0, 0);
  }
  ctx.restore();
}

function curtain(alpha) {
  if (alpha <= 0) return;
  const wash = ctx.createRadialGradient(width * 0.45, height * 0.39, 0, width * 0.49, height * 0.49, Math.max(width, height) * 0.75);
  wash.addColorStop(0, '#eb587f');
  wash.addColorStop(0.7, '#e64a78');
  wash.addColorStop(1, '#d94372');
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

function shadow(x, y, scale, alpha) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(Math.max(1, scale * 270), Math.max(1, scale * 42));
  const fade = ctx.createRadialGradient(0, 0, 0.1, 0, 0, 1);
  fade.addColorStop(0, `rgba(91, 0, 43, ${alpha})`);
  fade.addColorStop(1, 'rgba(91, 0, 43, 0)');
  ctx.fillStyle = fade;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

function paint(time) {
  lastTime = time;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const shortEdge = Math.min(width, height);
  const small = shortEdge * 0.00052;
  const pulse = (time / 350) * 2 * Math.PI;
  const launchY = height * 0.48;
  const reveal = Math.max(departureEnd, readyAt ?? Infinity);

  if (reduce.matches && still === null) {
    const glow = 1 - smooth((time - (readyAt ?? Infinity)) / 240);
    curtain(glow);
    if (glow > 0) {
      ctx.save();
      ctx.globalAlpha = glow;
      bird({ x: width / 2, y: launchY, scale: small, strength: 0 });
      ctx.restore();
    }
    canvas.dataset.phase = glow > 0 ? 'waiting' : 'complete';
    return glow <= 0;
  }

  curtain(1 - smooth((time - reveal) / 285));
  if (time < departureEnd) {
    const flight = clamp((time - 625) / (departureEnd - 625));
    const travelled = flight ** 1.85;
    const turn = smooth((time - 610) / 240);
    const angle = Math.cos(turn * Math.PI);
    const yaw = Math.sign(angle) * Math.max(0.075, Math.abs(angle));
    const x = mix(width / 2, -shortEdge * 0.38, travelled);
    const y = launchY + shortEdge * (0.18 * travelled - 0.044 * Math.sin(Math.PI * flight)) - Math.sin(pulse) * shortEdge * 0.008;
    const scale = small * mix(1, 0.76, travelled);
    shadow(x - scale * 17, y + scale * 462, scale, 0.21 * (1 - travelled));
    bird({ x, y, scale, yaw, roll: -0.19 * turn + 0.1 * travelled, beat: pulse, strength: 0.72 });
    canvas.dataset.phase = time < 625 ? 'flapping' : 'departing';
    return false;
  }

  const returnStart = reveal + 120;
  if (time < returnStart) {
    canvas.dataset.phase = 'waiting';
    return false;
  }

  const sweep = clamp((time - returnStart) / returnLength);
  if (sweep < 1) {
    const near = shortEdge * 0.00103;
    const scale = near * (0.88 + 0.18 * Math.sin(Math.PI * sweep));
    const x = mix(-shortEdge * 0.64, width + shortEdge * 0.65, sweep);
    const y = height * 0.82 - shortEdge * 0.091 * Math.sin(Math.PI * sweep) - Math.sin(pulse) * shortEdge * 0.012;
    shadow(x + scale * 82, y + scale * 460, scale * 1.15, 0.31);
    bird({ x, y, scale, roll: -0.09 + 0.16 * sweep, beat: pulse * 0.85, strength: 0.58 });
  }
  canvas.dataset.phase = sweep < 1 ? 'foreground-flight' : 'complete';
  return sweep >= 1;
}

function complete() {
  document.body.classList.add('done');
  again.hidden = false;
}

function play() {
  const current = ++runId;
  document.body.classList.remove('done');
  again.hidden = true;
  readyAt = undefined;
  start = performance.now();
  const mockReady = reduce.matches ? 200 : previewReady;
  setTimeout(() => {
    if (current === runId && readyAt === undefined) readyAt = performance.now() - start;
  }, mockReady);
  function tick(now) {
    if (current !== runId) return;
    if (paint(Math.max(0, now - start))) complete();
    else requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}

// The standalone preview simulates startup. A native host can signal its own ready point.
window.addEventListener('vogel-app-ready', () => { readyAt ??= performance.now() - start; });
window.addEventListener('resize', resize);
again.addEventListener('click', play);

const photo = new Image();
photo.src = '/logo.png';
try {
  await photo.decode();
  layers = prepare(photo);
  canvas.classList.add('rendering');
  resize();
  if (still !== null && Number.isFinite(Number(still))) {
    readyAt = previewReady;
    if (paint(Math.max(0, Number(still)))) complete();
  } else {
    play();
  }
} catch (error) {
  canvas.hidden = true;
  document.body.classList.add('done');
  console.error(error);
}
