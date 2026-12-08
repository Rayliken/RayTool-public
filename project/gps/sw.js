/* RayTool 定位: offline copy of the page (user 2026-12-07: 手機上可以 run 到 — in a building with no signal too).
   Network first, so a new version is used as soon as there is a connection; the cached copy when there is none.
   Only the GPS page's own files and pdf.js are handled; every other request (the Layout tool) goes to the network as usual.
   The project data is not here: the page keeps it in IndexedDB (the encrypted copy on the site, ../../gps/, is outside this
   folder and goes to the network). */
const CACHE = "raytool-gps-v3";
const CORE = ["./", "./index.html", "./gps.js", "./route.js", "./manifest.webmanifest", "./icon-192.png", "../vendor/pdf.min.js", "../vendor/pdf.worker.min.js"];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k.startsWith("raytool-gps-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});
self.addEventListener("fetch", (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  const here = new URL("./", self.location.href).pathname, vendor = new URL("../vendor/pdf.", self.location.href).pathname;
  if (!url.pathname.startsWith(here) && !url.pathname.startsWith(vendor)) return;
  const cached = () => caches.match(req, { ignoreSearch: true }).then((r) => r || (req.mode === "navigate" ? caches.match("./index.html") : undefined));
  // always asked of the server (a 304 when nothing changed), not the browser's own 10-minute copy: a new version is used
  // on the next load (user 2026-12-08: the phone still ran the old direction code after the fix was published)
  const net = fetch(req.mode === "navigate" ? new Request(req.url, { cache: "no-cache", credentials: "same-origin" }) : new Request(req, { cache: "no-cache" })).then((r) => {
    if (r.ok && r.type === "basic") { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
    return r;
  });
  // weak signal inside the building: after 4 s use the cached copy (the download carries on and refreshes the cache)
  e.respondWith(new Promise((resolve) => {
    let done = false;
    const give = (r) => { if (!done) { done = true; resolve(r); } };
    const t = setTimeout(() => cached().then((r) => r && give(r)), 4000);
    net.then((r) => { clearTimeout(t); give(r); }, () => { clearTimeout(t); cached().then((r) => give(r || Response.error())); });
  }));
});
