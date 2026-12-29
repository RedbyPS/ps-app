// The snowy start-up scene off the page's own thread, so the app loading behind it can never make it stutter (src/boot/snow.ts).
import "./snow-scene.js";

let player = null, box = [1, 1, 1];
// GrapheneOS: the first frame is drawn under the phone's own start screen and waits there, on the same picture, until that is gone ("go").
let held = null;
const frame = self.requestAnimationFrame?.bind(self);
self.requestAnimationFrame = frame && ((f) => { if (!held) return frame(f); held.push(f); return 0; });
const say = (type, more) => self.postMessage({ type, ...more });
const picture = async (url) => createImageBitmap(await (await fetch(url)).blob(), { premultiplyAlpha: "none", colorSpaceConversion: "none" });

self.onmessage = async ({ data: m }) => {
  if (m.type === "start") {
    box = m.box; if (m.hold) held = [];
    if (m.clear) self.SnowScene.TIME.phoneClear = m.clear;
    try {
      if (typeof requestAnimationFrame !== "function") throw new Error("no frames in a worker");
      const [logo, matte] = await Promise.all([picture(m.logo), picture(m.matte)]);
      player = self.SnowScene.play(m.canvas, {
        logo, matte, make: self.NewYearScene?.create, first: m.first, mode: m.mode, phone: true, cover: m.cover, auto: false, splash: m.splash, size: () => box,
        shown: () => { logo.close(); matte.close(); say("shown"); },
        clearing: () => say("clearing"), fading: (seconds) => say("fading", { seconds }), done: (stats) => { say("done", { stats }); setTimeout(() => self.close(), 500); },
      });
      for (const f of early.splice(0)) f();
    } catch (e) { say("error", { why: String(e?.message ?? e) }); self.close(); }
    return;
  }
  if (m.type === "go") { const h = held; held = null; h?.forEach((f) => frame(f)); return; }
  const go = () => { if (m.type === "box") { box = m.box; player.resize(); } else player[m.type]?.(); };   // ready, skip, stop, light
  if (player) go(); else early.push(go);
};
const early = [];
