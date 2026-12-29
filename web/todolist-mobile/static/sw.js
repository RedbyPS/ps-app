// G Squad (the mobile web app at /todolist-mobile/): keeps the app itself on the phone so it opens offline.
// It never caches API traffic: your list is kept separately, encrypted, by the app (the same as the website).
// scripts/postbuild.mjs fills in the cache name (this build's fingerprint) and the files this build needs, so an
// update arrives as a new cache. Keep the previous build's chunks for pages that are still open.
const CACHE = "__PSM_CACHE__";
const FILES = __PSM_FILES__;
const SHELL = "/todolist-mobile/";
const OCR = "psocr-1";   // Versioned reader files survive app updates.
const NAV_WAIT_MS = 1500;
const isCode = (path) => /\.(js|css)$/.test(path);
const codeResponse = (path, r) => (path.endsWith(".css") ? /^text\/css\b/i : /(?:java|ecma)script\b/i).test(r.headers.get("content-type") || "");

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const shell = await fetch(new Request(SHELL, { cache: "reload" }));
    // The HTML may already be from a newer deploy than this worker. Keep the previous worker in that case.
    if (!shell.ok || !(await shell.clone().text()).includes(`<meta name="psm-build" content="${CACHE}"`)) throw new Error("Mobile shell does not match this build");
    const cache = await caches.open(CACHE);
    await Promise.all(FILES.filter((f) => f !== SHELL).map(async (f) => {
      const req = new Request(f, { cache: "reload" });
      if (!isCode(f)) { await cache.add(req).catch(() => {}); return; }
      const r = await fetch(req);
      if (!r.ok || !codeResponse(f, r)) throw new Error(`Missing app asset: ${f}`);
      await cache.put(req, r);
    }));
    // Publish the offline shell only after every code and style file needed by it is on disk.
    await cache.put(SHELL, shell);
    await self.skipWaiting();
  })());
});
self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    const older = (await caches.keys()).filter((k) => k.startsWith("psm-") && k !== CACHE).reverse();
    let keptPrevious = false;
    for (const key of older) {
      if (!keptPrevious && await (await caches.open(key)).match(SHELL)) keptPrevious = true;
      else await caches.delete(key);
    }
    await self.clients.claim();
  })());
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;   // Supabase and anything else: straight through
  if (req.mode === "navigate") {
    if (!url.pathname.startsWith(SHELL)) return;
    // A fast network can open the newest page. Offline fallbacks stay pinned to the installed build's full set of files.
    const saved = () => caches.open(CACHE).then((c) => c.match(SHELL));
    const net = fetch(req).then(async (r) => r.ok && (r.headers.get("content-type") || "").startsWith("text/html") ? r : (await saved()) || r);
    e.respondWith(new Promise((done) => {
      let settled = false;
      const t = setTimeout(() => saved().then((hit) => { if (hit && !settled) { settled = true; done(hit); } }), NAV_WAIT_MS);
      net.then((r) => { clearTimeout(t); if (!settled) { settled = true; done(r); } }, () => {
        clearTimeout(t);
        saved().then((hit) => { if (!settled) { settled = true; done(hit || Response.error()); } });
      });
    }));
    return;
  }
  // Master 1.80: the Gym scan reader (/client/ocr/, versioned folders that never change): kept the first time it is used,
  // so a scan at the gym with no signal still works. About 6 MB, so it is not fetched up front.
  if (url.pathname.startsWith("/client/ocr/")) {
    e.respondWith(caches.open(OCR).then((c) => c.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).then((r) => {
      if (r.ok) e.waitUntil(c.put(req, r.clone()).catch(() => {}));
      return r;
    }))));
    return;
  }
  // The app's hashed files never change: from the cache first. Its icons and manifest too.
  if (url.pathname.startsWith("/client/assets/") || (url.pathname.startsWith(SHELL) && !url.pathname.endsWith("/sw.js"))) {
    e.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const opts = { ignoreSearch: true };
      const hit = (await cache.match(req, opts)) || (await caches.match(req, opts));
      const code = isCode(url.pathname);
      if (hit && (!code || codeResponse(url.pathname, hit))) return hit;
      const r = await fetch(req);
      if (r.ok && url.pathname.startsWith("/client/assets/") && (!code || codeResponse(url.pathname, r))) {
        e.waitUntil(cache.put(req, r.clone()).catch(() => {}));
      }
      return r;
    })());
  }
});

// 1.60 Reminders while the app is closed (Web Push, iOS 16.4+). The push carries only {t:"rem", id, at}; the words come from a
// small copy this phone keeps itself (IndexedDB psm-rem, written by the app), never from the server.
function remWords() {
  return new Promise((ok) => {
    try {
      const q = indexedDB.open("psm-rem", 1);
      q.onupgradeneeded = () => q.result.createObjectStore("kv");
      q.onerror = () => ok({});
      q.onsuccess = () => { const g = q.result.transaction("kv").objectStore("kv").get("words"); g.onsuccess = () => ok(g.result || {}); g.onerror = () => ok({}); };
    } catch (e) { ok({}); }
  });
}
self.addEventListener("push", (e) => {
  let d = null;
  try { d = e.data ? e.data.json() : null; } catch (x) { d = null; }
  if (!d || d.t !== "rem" || typeof d.id !== "string" || !/^[a-z0-9]{1,16}$/.test(d.id)) return;
  e.waitUntil(remWords().then((w) => {
    const x = w[d.id] || {};
    // iOS needs every push to show something. Same tag: a repeat replaces the one before.
    return self.registration.showNotification(x.pill || "Reminder", { body: x.text || "Open Master to answer.", tag: "rem:" + d.id, renotify: true, data: { id: d.id } });
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const id = (e.notification.data && e.notification.data.id) || "";
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    for (const c of list) if (c.url.indexOf(SHELL) >= 0 && "focus" in c) return c.focus();
    return self.clients.openWindow(SHELL + (id ? "?rem=" + encodeURIComponent(id) : ""));
  }));
});
