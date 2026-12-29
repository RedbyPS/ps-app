// Small real pictures of panels, for the new Edit screen (views/EditNew.tsx): a panel's own element on this page is copied as it stands, with
// its words and colours, and shown smaller. A copy is only a picture: no script, no timer, nothing to click, no name the app looks for. A video or
// a drawing in it becomes one still frame. Panels are never built again for this.
const DROP = ["id", "name", "for", "data-slot", "data-pg", "data-park", "data-inner", "data-page", "data-key", "data-sec", "data-id", "data-wid", "data-tour", "autofocus", "contenteditable", "href", "tabindex"];
function still(from: Element, to: Element) {
  const a = from.querySelectorAll("canvas, video"), b = to.querySelectorAll("canvas, video");
  a.forEach((x, i) => { const y = b[i]; if (!y) return; const c = document.createElement("canvas"), r = x.getBoundingClientRect(); c.className = y.className; c.style.cssText = (y as HTMLElement).style.cssText;
    c.width = Math.min(640, x instanceof HTMLCanvasElement ? x.width : x instanceof HTMLVideoElement ? x.videoWidth : r.width) || 1; c.height = Math.max(1, Math.round(c.width * (x instanceof HTMLCanvasElement ? x.height / (x.width || 1) : x instanceof HTMLVideoElement ? x.videoHeight / (x.videoWidth || 1) : 1)) || 1);
    try { c.getContext("2d")?.drawImage(x as CanvasImageSource, 0, 0, c.width, c.height); } catch { /* nothing to draw yet */ } y.replaceWith(c); });
}
export function copyOf(el: Element): HTMLElement {
  const c = el.cloneNode(true) as HTMLElement;
  still(el, c);
  for (const e of [c, ...c.querySelectorAll<HTMLElement>("*")]) { for (const n of DROP) if (e.hasAttribute(n)) e.removeAttribute(n); if (e.style) { e.style.translate = ""; e.style.opacity = ""; e.style.willChange = ""; e.style.animation = "none"; e.style.transition = "none"; } }
  // Open pop-ups and menus are not the panel.
  c.querySelectorAll(".tm-pop, [role='dialog'], .tm-menu-pop, .gs-pop").forEach((e) => e.remove());
  return c;
}
/** What the panel with this id, or the one it is a copy of, draws right now (its slot's own children). */
export function drawnBy(id: string): HTMLElement[] {
  const kind = id.split(".")[0], ov = document.querySelector(".tm-overlay.ed-able");
  for (const q of [id, kind]) {
    const slot = ov?.querySelector<HTMLElement>(`[data-slot="${CSS.escape(q)}"]`), l = slot ? [...slot.children].filter((e): e is HTMLElement => e instanceof HTMLElement && !e.matches("style, script")) : [];
    if (l.length) return l;
  }
  // A panel this page does not draw by itself (Pomodoro, a part of the G Squad): the Add panel tray draws it once, out of sight.
  const host = document.querySelector<HTMLElement>(`.en-host > [data-host="${CSS.escape(kind)}"]`), h = host ? [...host.children].filter((e): e is HTMLElement => e instanceof HTMLElement && !e.matches("style, script")) : [];
  if (h.length) return h;
  const inner = ov?.querySelector<HTMLElement>(`[data-inner="${CSS.escape(kind)}"]`);
  return inner ? [...inner.children].filter((e): e is HTMLElement => e instanceof HTMLElement) : [];
}
/** The classes the list has now, so a copy is styled as the panel is. */
const listClass = () => (document.querySelector(".tm-overlay.ed-able")?.className ?? "tm-overlay").replace(/\b(ed-able|tm-paused|tm-hovermode)\b/g, "");
/** A box that styles its content as the list does and holds one panel at its natural size (or `w` wide). null: there is nothing to picture. */
export function panelBox(id: string, w?: number): HTMLElement | null {
  const l = drawnBy(id);
  if (!l.length) return null;
  const box = document.createElement("div"); box.className = `${listClass()} en-pic`; box.setAttribute("aria-hidden", "true"); box.inert = true;
  box.style.cssText = (document.querySelector<HTMLElement>(".tm-overlay.ed-able")?.style.cssText ?? "");
  const slot = document.createElement("div"); slot.className = "ed-slot ed-moved"; slot.style.width = w ? `${w}px` : "max-content";
  slot.append(...l.map(copyOf)); box.append(slot);
  return box;
}
const known = new Map<string, { w: number; h: number }>();
/** How big a panel is by itself, measured once from its picture. */
export function naturalSize(id: string, wide?: number): { w: number; h: number } {
  const kind = id.split(".")[0], was = known.get(kind);
  if (was) return was;
  const box = panelBox(id, wide);
  if (!box) return { w: wide ?? 180, h: 56 };
  box.style.position = "fixed"; box.style.left = "0"; box.style.top = "0"; box.style.visibility = "hidden"; document.body.append(box);
  // Its own box, or as far as its parts reach (some panels are only a holder).
  const top = box.firstElementChild!, own = [...top.children].map((e) => e.getBoundingClientRect()), deep = own.every((q) => q.width <= 4 || q.height <= 4), rs = (deep ? [...top.children].flatMap((c) => [...c.children]) : [...top.children]).map((e) => { const q = e.getBoundingClientRect(); return { left: q.left, top: q.top, width: q.width, height: q.height, right: q.left + Math.max(q.width, e.scrollWidth), bottom: q.bottom }; }).filter((q) => q.width > 4 && q.height > 4); box.remove();
  const r = { width: Math.max(0, ...rs.map((q) => q.right)) - Math.min(0, ...rs.map((q) => q.left)), height: Math.max(0, ...rs.map((q) => q.bottom)) - Math.min(0, ...rs.map((q) => q.top)) };
  const s = { w: Math.max(36, Math.min(420, Math.ceil(r.width) || 180)), h: Math.max(30, Math.min(520, Math.ceil(r.height) || 56)) };
  if (r.width > 4 && r.height > 4) known.set(kind, s); else return { w: 0, h: 0 };
  return s;
}
