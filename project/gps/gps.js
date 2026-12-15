/* RayTool 定位 — the floor layout on a phone, with "where am I" (user 2026-12-07: 基於現在的 layout 搞一個 gps 系統，
   手機上使用：可以設定我現在的點位，然後基於現在點位行動、旋轉).
   Indoors there is no satellite fix, so the position is dead reckoning from a point the user sets:
     - 設定位置: tap where you stand (or long-press anywhere, or 「我在這裏」 on an antenna / TestPoint card);
     - each step the motion sensor detects moves the dot one step length the way the phone faces;
     - the facing direction is the orientation sensor plus an offset found with 校準方向 (face something you can see,
       tap it on the plan); a later position fix offers to correct that offset and the step length.
   Two fingers zoom and turn the map; the compass button switches plan-up / heading-up (the map turns with you).
   Data: a .raytool project pack (the same file as 檔案 › 開啟全專案 in the Layout tool) or one floor JSON. It is read on
   the phone only and kept in this browser (IndexedDB) for offline use; nothing is uploaded.
   Coordinates are the floor model's (node x / y). The CAD underlay is placed with meta.cad_pdf_registration.pdf_to_canvas
   (as rf-tool.js paintVisiblePDF), TestPoints come from CAD mm with meta.coordinate_transform (as rf-scene.js), and
   metres per unit is meta.scale.
   Routes (user 2026-12-07: 自動尋路功能，電梯樓梯通往不同樓層): with the walk data of the GPS site pack, 導航到這裏 plans
   a route over the floor and through stairs and lifts (route.js), draws it, lists the steps, and at a stair or lift asks
   you to confirm the new floor (a browser cannot tell floors apart). Without walk data, a straight line as before.
   The project on the public site is encrypted (user: 加密，輸入密碼才載入; scripts/integration/gps-site-pack.cjs): the
   page asks for the password once, downloads and decrypts it on the phone and keeps it there.
   TestPoints recorded on site (user 2026-12-15: 標記哪個tp已經記錄過了): a TestPoint's card has 標記已記錄; marked ones are
   drawn green with a tick and the chips under the map count this floor. Kept on this phone only, by floor and name. */
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const VERSION = "2026-12-15"; // shown in the menu (index.html loads gps.js?v= the same, so a phone fetches the new file)
  const D2R = Math.PI / 180;
  const norm360 = (a) => ((a % 360) + 360) % 360;
  const norm180 = (a) => { a = norm360(a); return a > 180 ? a - 360 : a; };
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const DPR = () => Math.min(window.devicePixelRatio || 1, 3);
  const fmtM = (m) => (m < 10 ? m.toFixed(1) : String(Math.round(m))) + " m";
  const tick = () => new Promise((r) => setTimeout(r, 40));
  if (window.pdfjsLib) pdfjsLib.GlobalWorkerOptions.workerSrc = "../vendor/pdf.worker.min.js";

  const CABLE = { COX12: { color: "#5364bc", name: '1/2" coax' }, COX114: { color: "#c23e40", name: '1-1/4" coax' }, LCK: { color: "#16834a", name: "漏纜" } };
  const KIND = { antenna: "天線", device: "元件", source: "訊號源", termination: "終端", tp: "TestPoint", stair: "樓梯讀數", room: "房間", edge: "電纜" };
  const DEV = { DC6: "6 dB Coupler", DC10: "10 dB Coupler", DC15: "15 dB Coupler", SPL2: "2-way Splitter", SPL3: "3-way Splitter", SPL4: "4-way Splitter", POI: "POI" };
  const BANDS = ["400", "800", "1795", "1910"];
  const FLOORS = ["B4", "B3", "B2", "B1", "LG", "L1", "L1M", "L2", "L3", "L3M", "L4", "L4M1", "L4M2", "L5", "L5M1", "L5M2"];
  const rank = (f) => (FLOORS.includes(f) ? FLOORS.indexOf(f) : FLOORS.length);

  // ---------- settings kept on this phone ----------
  const store = {
    get(k, d) { try { const v = localStorage.getItem("raytool-gps." + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem("raytool-gps." + k, JSON.stringify(v)); } catch (e) {} },
  };
  const LAYERS = { under: 1, cable: 1, ant: 1, dev: 1, tp: 1, label: 1, trail: 1 };
  const CFG = Object.assign({ step: 0.7, sens: "mid", source: "compass" }, store.get("cfg", {}));
  CFG.layers = Object.assign({}, LAYERS, CFG.layers);
  CFG.route = Object.assign({ sz: false, noStairs: false, snap: true }, CFG.route);
  const saveCfg = () => store.set("cfg", CFG);
  const SENS = { low: 1.7, mid: 1.15, high: 0.75 }; // m/s² above the running mean that counts as a step

  // ---------- TestPoints recorded on site (user 2026-12-15) ----------
  // { floor: { TestPoint name: time marked } } for the open project (localStorage done.<project key>). By name, not by the
  // place in the list, so the marks stay when a newer copy of the project is loaded.
  let DONE = {};
  const doneAt = (f, name) => DONE[f]?.[name] || 0;
  function markTP(f, name, t) {
    const fl = DONE[f] || (DONE[f] = {});
    if (t) fl[name] = t; else delete fl[name];
    if (!Object.keys(fl).length) delete DONE[f];
    saveDone();
  }
  function saveDone() {
    store.set("done." + S.key, DONE);
    updateStat(); renderCard(); requestDraw();
    if (!$("#menu").hidden) syncMenu();
  }
  // TestPoints on floor f (every floor without f) and how many of them are marked
  function tpCount(f) {
    let n = 0, done = 0;
    const add = (fl, name) => { n++; if (doneAt(fl, name)) done++; };
    if (f && f === S.floor && S.G) { for (const t of S.G.marks) if (t.kind === "tp") add(f, t.label); }
    else for (const r of searchIndex()) if (r.kind === "tp" && (!f || r.f === f)) add(r.f, r.label);
    return { n, done };
  }
  const fmtWhen = (t) => { const d = new Date(t), p = (x) => String(x).padStart(2, "0"); return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };

  // ---------- state ----------
  const S = {
    pack: null, key: "", cached: false, floor: "", M: null, G: null, idx: null, results: [],
    pdf: null, page: null, base: null, detail: null, baseTask: null,
    view: { cx: 0, cy: 0, z: 1, r: 0 }, fitZ: 1, rotMode: "plan", rotTo: null, follow: false,
    pos: null, trail: [], leg: null, tracking: false, steps: 0, walked: 0,
    heading: null, manualHeading: null, off: { compass: null, gyro: null },
    mode: "", sel: null, target: null, arrived: false, guideT: 0,
    walk: null, site: null, route: null, routeT: 0, offN: 0, prompted: {}, stepsAll: false, calPending: null,
    hereF: null, // the floor you are on (looking at another floor, e.g. a search result, does not change it)
  };
  let W = innerWidth, H = innerHeight, AY = H / 2, SHEET_TOP = H;

  // ======================================================================
  // data: .raytool pack or one floor JSON
  // ======================================================================
  function lastIndexOfBytes(buf, str) {
    const pat = new TextEncoder().encode(str), n = pat.length;
    let i = buf.length - n;
    while (i >= 0) {
      i = buf.lastIndexOf(pat[0], i);
      if (i < 0) return -1;
      let k = 1;
      while (k < n && buf[i + k] === pat[k]) k++;
      if (k === n) return i;
      i--;
    }
    return -1;
  }
  const B64 = (() => {
    const t = new Uint8Array(256).fill(255), a = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    for (let i = 0; i < 64; i++) t[a.charCodeAt(i)] = i;
    t[45] = 62; t[95] = 63; // - _ (URL-safe)
    return t;
  })();
  // base64 bytes src[s, e) -> bytes, without making a JS string of them
  function decode64(src, s, e) {
    while (e > s && src[e - 1] === 61) e--;
    const n = e - s, out = new Uint8Array((n * 3) >> 2);
    let o = 0, i = s, bad = 0;
    for (const e4 = s + (n & ~3); i < e4; i += 4) {
      const a = B64[src[i]], b = B64[src[i + 1]], c = B64[src[i + 2]], d = B64[src[i + 3]];
      bad |= a | b | c | d;
      out[o++] = (a << 2) | (b >> 4); out[o++] = ((b & 15) << 4) | (c >> 2); out[o++] = ((c & 3) << 6) | d;
    }
    const r = e - i;
    if (r >= 2) {
      const a = B64[src[i]], b = B64[src[i + 1]];
      bad |= a | b; out[o++] = (a << 2) | (b >> 4);
      if (r === 3) { const c = B64[src[i + 2]]; bad |= c; out[o++] = ((b & 15) << 4) | (c >> 2); }
    }
    if (bad & 128) throw Error("底圖資料損壞");
    return o === out.length ? out : out.slice(0, o);
  }
  const fromB64 = (s) => { const raw = atob(s), out = new Uint8Array(raw.length); for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i); return out; };
  const isPDF = (b) => b && b.length > 4 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46;

  // A pack with drawings is ~80 MB of JSON, most of it the base64 PDF. The PDF strings are cut out of the bytes and decoded
  // straight to binary, and only the rest (the floor models) goes through JSON.parse, so a phone never holds the drawings
  // as giant strings. Anything unexpected falls back to a plain JSON.parse of the whole file.
  function parsePack(buf, fileName) {
    const td = new TextDecoder();
    let p = null, pdf = null, clean = null;
    try {
      const cuts = [];
      for (const key of ['"base64":"', '"clean_base64":"']) {
        const i = lastIndexOfBytes(buf, key);
        if (i >= 0) { const s = i + key.length, e = buf.indexOf(34, s); if (e >= s) cuts.push({ key, s, e }); }
      }
      cuts.sort((a, b) => a.s - b.s);
      if (cuts.length) {
        let text = "", at = 0;
        for (const c of cuts) { text += td.decode(buf.subarray(at, c.s)); at = c.e; }
        text += td.decode(buf.subarray(at));
        const q = JSON.parse(text);
        if (q?.underlay && q.underlay.base64 === "") {
          for (const c of cuts) {
            if (c.key === '"base64":"') pdf = decode64(buf, c.s, c.e);
            else if (q.underlay.clean_base64 === "") clean = decode64(buf, c.s, c.e);
          }
          p = q;
        }
      }
    } catch (e) { p = null; pdf = clean = null; }
    if (!p) {
      try { p = JSON.parse(td.decode(buf)); } catch (e) { throw Error("這個檔案不是 RayTool 專案檔（.raytool）或樓層 JSON。"); }
      if (p?.underlay?.base64) pdf = fromB64(p.underlay.base64);
      if (p?.underlay?.clean_base64) clean = fromB64(p.underlay.clean_base64);
    }
    const name = String(fileName || "").replace(/\.(raytool|json)$/i, "");
    if (p && !p.format && p.nodes && p.edges) return { name, catalog: { [p.meta?.floor || "L1"]: p }, underlay: {}, pdf: null };
    if (p?.format !== "raytool-project-pack/1" || !p.catalog || typeof p.catalog !== "object") throw Error("這個檔案不是 RayTool 專案檔（.raytool）或樓層 JSON。");
    for (const [f, m] of Object.entries(p.catalog)) if (!m?.nodes || !m?.edges) throw Error(`樓層 ${f} 不完整`);
    if (!Object.keys(p.catalog).length) throw Error("專案檔裏沒有樓層");
    const u = p.underlay || {}, bytes = isPDF(clean) ? clean : isPDF(pdf) ? pdf : null;
    return { name: p.name || name, catalog: p.catalog, underlay: { file: u.file || null, pages: u.pages || null, building_only: !!u.building_only }, pdf: bytes };
  }

  // ---------- this browser's copy (offline) ----------
  function idb() {
    return new Promise((ok, no) => {
      const r = indexedDB.open("RayTool-GPS", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("kv");
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    });
  }
  async function idbDo(mode, fn) {
    const db = await idb();
    return new Promise((ok, no) => {
      const tx = db.transaction("kv", mode), req = fn(tx.objectStore("kv"));
      tx.oncomplete = () => { db.close(); ok(req?.result); };
      tx.onerror = tx.onabort = () => { db.close(); no(tx.error || Error("IndexedDB")); };
    });
  }
  const idbGet = (k) => idbDo("readonly", (s) => s.get(k));
  const idbPut = (k, v) => idbDo("readwrite", (s) => s.put(v, k));
  const idbDel = (k) => idbDo("readwrite", (s) => s.delete(k));

  function keyOf(p) {
    const s = (p.name || "") + "|" + Object.keys(p.catalog).sort().join(",");
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  }

  // ======================================================================
  // the project on the public site, encrypted (scripts/integration/gps-site-pack.cjs): ../../gps/site.json says how,
  // site-1.bin … hold it. The key comes from the password (PBKDF2-SHA256); each 4 MiB piece is AES-GCM with its own IV.
  // Decrypted it is "RTGS1\0", the header's length (u32), the header (gzip JSON: floors, underlay pages, walk data) and
  // the CAD underlay PDF.
  // ======================================================================
  const SITE = new URL("../../gps/site.json", location.href);
  async function getSite(ms = 8000) {
    try {
      const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
      const r = await fetch(SITE, { cache: "no-cache", signal: ctl.signal });
      clearTimeout(t);
      if (!r.ok) return null;
      const j = await r.json();
      return j?.format === "raytool-gps-site/1" && Array.isArray(j.parts) ? j : null;
    } catch (e) { return null; }
  }
  const siteMB = (info) => Math.round(info.parts.reduce((a, q) => a + q.size, 0) / 1048576);
  async function siteKey(info, pw) {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
    const key = await crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: fromB64(info.kdf.salt), iterations: info.kdf.iterations },
      base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
    try {
      const t = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(info.check.iv) }, key, fromB64(info.check.data));
      return new TextDecoder().decode(t) === "raytool-gps-site" ? key : null;
    } catch (e) { return null; }
  }
  async function downloadSite(info, key, progress) {
    const C = info.chunk, E = C + 16, iv0 = fromB64(info.iv), total = info.size, n = Math.ceil(total / C);
    const encTotal = info.parts.reduce((a, q) => a + q.size, 0), buf = new Uint8Array(E);
    let hdr = null, pdf = null, L = -1, ci = 0, fill = 0, got = 0;
    // a decrypted piece: bytes [off, off + length) of the plain pack, copied straight into the header or the PDF
    const place = (plain, off) => {
      if (L < 0) {
        if (String.fromCharCode(...plain.subarray(0, 6)) !== "RTGS1\0") throw Error("專案資料的格式不對");
        L = new DataView(plain.buffer, plain.byteOffset, 10).getUint32(6, true);
        hdr = new Uint8Array(L); pdf = new Uint8Array(Math.max(0, total - 10 - L));
      }
      const a = off, b = off + plain.length, h0 = Math.max(a, 10), h1 = Math.min(b, 10 + L), p0 = Math.max(a, 10 + L), p1 = Math.min(b, total);
      if (h1 > h0) hdr.set(plain.subarray(h0 - a, h1 - a), h0 - 10);
      if (p1 > p0) pdf.set(plain.subarray(p0 - a, p1 - a), p0 - 10 - L);
    };
    const open = async (data) => {
      const iv = iv0.slice(), dv = new DataView(iv.buffer);
      dv.setUint32(8, (dv.getUint32(8) ^ ci) >>> 0);
      let plain;
      try { plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, data)); }
      catch (e) { throw Error("解密失敗：下載不完整，或者網上的資料剛更新了。請再試一次。"); }
      place(plain, ci * C); ci++;
    };
    for (const part of info.parts) {
      const r = await fetch(new URL(part.file, SITE), { cache: "no-cache" });
      if (!r.ok || !r.body) throw Error(`下載失敗（HTTP ${r.status}）`);
      const rd = r.body.getReader();
      for (;;) {
        const { done, value } = await rd.read();
        if (done) break;
        got += value.length; progress(got, encTotal);
        for (let o = 0; o < value.length;) {
          const k = Math.min(E - fill, value.length - o);
          buf.set(value.subarray(o, o + k), fill); fill += k; o += k;
          if (fill === E) { await open(buf); fill = 0; }
        }
      }
    }
    if (fill) await open(buf.subarray(0, fill));
    if (ci !== n || !hdr) throw Error("下載不完整，請在網絡好的地方再試一次。");
    const text = await new Response(new Blob([hdr]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
    const p = JSON.parse(text);
    if (p?.format !== "raytool-gps-pack/1" || !p.catalog) throw Error("專案資料的格式不對");
    return { name: p.name || "RayTool 專案", catalog: p.catalog, underlay: p.underlay || {}, pdf: isPDF(pdf) ? pdf : null, walk: p.walk || null, site: { version: info.version } };
  }
  // password -> key -> download -> this phone. Returns "pw" when the password is wrong, true when the project is open.
  async function loadSite(pw, info) {
    closeMenu();
    info = info || (await getSite());
    if (!info) { alert("連不到網上的專案資料。請連上網絡再試。"); return false; }
    if (!window.crypto?.subtle || typeof DecompressionStream === "undefined") { alert("這個瀏覽器太舊，不能載入專案資料。請用新版的 Chrome 或 Safari。"); return false; }
    busy("檢查密碼…");
    await tick();
    let key = null;
    try { key = await siteKey(info, pw); } catch (e) { key = null; }
    if (!key) { hideBusy(); return "pw"; }
    let p, shown = 0;
    try {
      p = await downloadSite(info, key, (got, tot) => {
        const now = performance.now();
        if (now - shown > 150 || got === tot) { shown = now; busy(`下載專案資料 ${(got / 1048576).toFixed(1)} / ${(tot / 1048576).toFixed(1)} MB…`); }
      });
    } catch (e) { hideBusy(); alert(e.message || String(e)); return false; }
    store.set("sitepw", pw);
    busy("開啟專案…");
    await tick();
    await usePack(p, true);
    $("#welcome").hidden = true;
    return true;
  }
  // a newer version on the site: with the password kept on this phone, else ask for it
  async function updateSite(info) {
    const pw = store.get("sitepw", "");
    if (pw) { const r = await loadSite(pw, info); if (r !== "pw") return; }
    showWelcome(true, "密碼已更改，請輸入新的密碼。");
  }

  async function openFile(f) {
    closeMenu();
    busy(`讀取 ${f.name}…`);
    let p;
    try {
      const buf = new Uint8Array(await f.arrayBuffer());
      busy("解讀專案檔…");
      await tick();
      p = parsePack(buf, f.name);
    } catch (e) { hideBusy(); alert(e.message || String(e)); return; }
    await usePack(p, true);
  }
  async function openDemo() {
    closeMenu();
    busy("載入示範專案…");
    try {
      const r = await fetch("demo.raytool", { cache: "no-cache" });
      if (!r.ok) throw Error("HTTP " + r.status);
      const p = parsePack(new Uint8Array(await r.arrayBuffer()), "demo.raytool");
      p.name = "示範專案";
      await usePack(p, true);
    } catch (e) { hideBusy(); alert("示範專案載入失敗：" + (e.message || e)); }
  }
  async function usePack(p, fresh) {
    try {
      if (fresh) {
        // stored before pdf.js takes the bytes (they move to its worker)
        busy("存到這部手機（離線用）…");
        try { await idbPut("pack", { v: 1, name: p.name, catalog: p.catalog, underlay: p.underlay, pdf: p.pdf, walk: p.walk || null, site: p.site || null, savedAt: Date.now() }); S.cached = true; }
        catch (e) { S.cached = false; toast("未能存到這部手機（空間不足？），下次要重新開啟檔案", null, 6000); }
      } else S.cached = true;
      if (S.pdf) { try { await S.pdf.destroy(); } catch (e) {} S.pdf = null; }
      releaseImages();
      S.pack = { name: p.name || "RayTool 專案", catalog: p.catalog, underlay: p.underlay || {} };
      S.key = keyOf(S.pack); S.idx = null; S.sel = null; S.target = null; S.route = null; S.floor = "";
      S.walk = /^raytool-gps-walk\/2$/.test(p.walk?.format || "") ? p.walk : null;
      S.site = p.site || null;
      walkToWorker();
      S.off = { compass: store.get("off2." + S.key, {}).compass ?? null, gyro: null };
      S.hereF = store.get("here." + S.key, null);
      const dn = store.get("done." + S.key, {});
      DONE = dn && typeof dn === "object" && !Array.isArray(dn) ? dn : {};
      SEN.hv = null;
      const bytes = p.pdf instanceof Uint8Array ? p.pdf : p.pdf ? new Uint8Array(p.pdf) : null;
      if (isPDF(bytes) && window.pdfjsLib) {
        busy("開啟底圖…");
        try { S.pdf = await pdfjsLib.getDocument({ data: bytes }).promise; } catch (e) { S.pdf = null; toast("底圖未能開啟：" + e.message, null, 6000); }
      }
      const fl = Object.keys(S.pack.catalog).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
      $("#floor").innerHTML = fl.map((f) => `<option value="${esc(f)}">${esc(f)}</option>`).join("");
      $("#welcome").hidden = true;
      hideBusy();
      const last = store.get("floor." + S.key, null);
      await openFloor(fl.includes(last) ? last : fl.includes("L1") ? "L1" : fl[0]);
    } finally { hideBusy(); }
  }

  // ======================================================================
  // one floor: geometry in model units
  // ======================================================================
  function transformOf(m) {
    const t = m.meta?.coordinate_transform;
    if (!t || !(t.canvas_per_mm > 0) || !t.lo || !t.hi) return null;
    return {
      w: (p) => [(p[0] - t.lo[0]) * t.canvas_per_mm + 100, (t.hi[1] - p[1]) * t.canvas_per_mm + 100],
      mm: (x, y) => [(x - 100) / t.canvas_per_mm + t.lo[0], t.hi[1] - (y - 100) / t.canvas_per_mm],
    };
  }
  function metresPerUnit(m) {
    const s = Number(m.meta?.scale), t = m.meta?.coordinate_transform;
    if (Number.isFinite(s) && s > 0) return s;
    if (t && t.canvas_per_mm > 0) return 1 / (t.canvas_per_mm * 1000);
    return null;
  }
  const shortName = (s) => {
    s = String(s || "");
    const m = s.match(/(ANT-[A-Z]*\d+[A-Z]?|CPL-\d+|SPL-\d+|POI-\d+|COX-\d+|LCK-[A-Z]*\d+|TP-?[A-Z]*-?\d+)$/i);
    return m ? m[1] : s.length > 18 ? "…" + s.slice(-16) : s;
  };
  const okPt = (p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);
  function marksOf(m, T) {
    const d = m.meta?.test_points, out = [];
    if (!d || !T) return out;
    // deleted ones are not shown (as rf-scene.js), nor counted as TestPoints still to record
    (d.tps || []).forEach((tp, i) => { if (!tp.deleted && okPt(tp.mm)) { const [x, y] = T.w(tp.mm); out.push({ kind: "tp", id: "tp:" + i, label: tp.name || tp.tp || "TP", x, y, bands: tp.bands || {} }); } });
    (d.stair_readings || []).forEach((sr, i) => { const p = okPt(sr.tip_mm) ? sr.tip_mm : sr.label_mm; if (!sr.deleted && okPt(p)) { const [x, y] = T.w(p); out.push({ kind: "stair", id: "sr:" + i, label: sr.stair_no || "Stair", x, y, bands: sr.bands || {}, text: sr.text || "" }); } });
    (d.rooms || []).forEach((r, i) => { const p = okPt(r.tip_mm) ? r.tip_mm : r.label_mm; if (!r.deleted && r.text && okPt(p)) { const [x, y] = T.w(p); out.push({ kind: "room", id: "room:" + i, label: r.text, x, y }); } });
    return out;
  }
  function prepare(m) {
    const T = transformOf(m), nodes = [], edges = [];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const grow = (x, y) => { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; };
    for (const n of Object.values(m.nodes || {})) {
      if (!Number.isFinite(n.x) || !Number.isFinite(n.y) || !["antenna", "device", "source", "termination"].includes(n.kind)) continue;
      nodes.push({ kind: n.kind, id: n.id, dev: n.dev || "", label: n.label || "", short: shortName(n.label || n.id), x: n.x, y: n.y });
      grow(n.x, n.y);
    }
    // sources and antennas are drawn last (on top)
    const order = { termination: 0, device: 1, antenna: 2, source: 3 };
    nodes.sort((a, b) => order[a.kind] - order[b.kind]);
    for (const e of Object.values(m.edges || {})) {
      const A = m.nodes?.[e.a], B = m.nodes?.[e.b];
      let pts = (e.pts || []).filter(okPt).map((p) => [p[0], p[1]]);
      if (pts.length < 2) pts = [A, B].filter((n) => n && Number.isFinite(n.x)).map((n) => [n.x, n.y]);
      if (pts.length < 2) continue;
      if (A && Number.isFinite(A.x)) pts[0] = [A.x, A.y];
      if (B && Number.isFinite(B.x)) pts[pts.length - 1] = [B.x, B.y];
      // layout_breaks: the drawing starts again at these points (rf-scene.js)
      const segs = [];
      let cur = [];
      pts.forEach((p, i) => { if (i && e.layout_breaks?.includes(i)) { if (cur.length > 1) segs.push(cur); cur = []; } cur.push(p); });
      if (cur.length > 1) segs.push(cur);
      let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity, len = 0;
      for (const s of segs) s.forEach((p, i) => {
        bx0 = Math.min(bx0, p[0]); by0 = Math.min(by0, p[1]); bx1 = Math.max(bx1, p[0]); by1 = Math.max(by1, p[1]);
        if (i) len += Math.hypot(p[0] - s[i - 1][0], p[1] - s[i - 1][1]);
      });
      // the point half way along (where a search result for the cable is shown)
      let half = len / 2, mid = segs[0][0];
      for (const s of segs) for (let i = 1; i < s.length && half >= 0; i++) {
        const l = Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]);
        if (half <= l) { const t = l ? half / l : 0; mid = [s[i - 1][0] + (s[i][0] - s[i - 1][0]) * t, s[i - 1][1] + (s[i][1] - s[i - 1][1]) * t]; }
        half -= l;
      }
      grow(bx0, by0); grow(bx1, by1);
      edges.push({ kind: "edge", id: e.id, label: e.label || "", cable: e.cable || "", color: CABLE[e.cable]?.color || "#8a6e55",
        dash: !!(e.review_only && !e.review_verified), segs, box: [bx0, by0, bx1, by1], len, x: mid[0], y: mid[1] });
    }
    const marks = marksOf(m, T);
    for (const t of marks) grow(t.x, t.y);
    return { T, mpu: metresPerUnit(m), nodes, edges, marks, net: x0 <= x1 ? [x0, y0, x1, y1] : null };
  }

  function releaseImages() {
    for (const k of ["base", "detail"]) {
      const im = S[k]?.img;
      if (im) { if (im.close) im.close(); else { im.width = 0; im.height = 0; } }
      S[k] = null;
    }
    try { S.baseTask?.cancel(); } catch (e) {}
    try { detailTask?.cancel(); } catch (e) {}
    S.page = null;
  }

  // carry: true = take your position along (the stair or lift you stand at, else the floor-to-floor matrix);
  // [x, y] = put it there (the stair or lift you came by, with the words in why)
  async function openFloor(f, carry = false, why = "") {
    if (!S.pack?.catalog[f]) return;
    const prev = { floor: S.floor, pos: S.pos, G: S.G };
    if (S.floor) savePos();
    S.floor = f; S.M = S.pack.catalog[f]; S.G = prepare(S.M);
    S.sel = null; S.trail = []; S.leg = null; S.arrived = false;
    $("#floor").value = f;
    store.set("floor." + S.key, f);
    let p = store.get("pos." + S.key, {})[f] || null, note = "";
    if (Array.isArray(carry)) { p = carry; note = why; }
    else if (carry && prev.pos && prev.floor && prev.floor !== f) {
      const c = carryPos(prev.floor, prev.pos, f, prev.G);
      if (c) { p = c.p; note = c.text; }
      else note = p ? `到了 ${f}：位置用這層上次的位置，請確認；不對就長按正確的位置` : `到了 ${f}：請在圖上點你現在的位置`;
    }
    S.pos = p ? { x: p[0], y: p[1] } : null;
    if (S.pos) { S.trail = [[S.pos.x, S.pos.y]]; S.leg = { from: [S.pos.x, S.pos.y], pred: [0, 0], steps: 0 }; }
    releaseImages();
    fitBox(S.G.net);
    if (S.pos) { centreOn(S.pos.x, S.pos.y, 6); setFollow(true); }
    if (note) { savePos(); toast(note, null, 6000); }
    if (carry && S.pos) markHere();
    if (carry && !S.pos) setMode("setpos");
    // navigating: the route goes on where you are on this floor (came by its stair or lift); otherwise plan again
    if (S.target) {
      const L = S.route?.ok && S.pos && S.G.mpu ? S.route.legs.find((q) => q.type === "walk" && q.f === f) : null;
      if (!L || RayRoute.project(L.pts, S.pos.x, S.pos.y).d * S.G.mpu > 10) planRoute(true);
    } else warmRoute(f);
    renderCard(); updateStat(); updateHeader(); requestDraw();
    await renderBase();
  }
  // your position on floor b when you go there from floor a: at the same stair or lift if you stand at one, else through
  // the floor-to-floor matrix of the walk data; without walk data in CAD mm, when that lands on the new floor's drawing
  // (some floors are drawn in another CAD frame)
  function carryPos(a, pos, b, Ga) {
    const W = S.walk;
    if (W && window.RayRoute) {
      const c = RayRoute.connectorAt(W, a, pos.x, pos.y, b);
      if (c) return { p: [c.o.x, c.o.y], text: `位置設在 ${c.name}（${b}），請確認` };
      const T = RayRoute.tf(W, a, b);
      if (T) return { p: RayRoute.apply(T, pos.x, pos.y), text: `位置按樓層對位帶到 ${b}，請確認；不對就長按正確的位置` };
    }
    if (Ga?.T && S.G.T && S.G.net) {
      const q = S.G.T.w(Ga.T.mm(pos.x, pos.y)), [x0, y0, x1, y1] = S.G.net, mx = (x1 - x0) * 0.1, my = (y1 - y0) * 0.1;
      if (q[0] > x0 - mx && q[0] < x1 + mx && q[1] > y0 - my && q[1] < y1 + my) return { p: q, text: `位置按 CAD 座標帶到 ${b}，請確認；不對就長按正確的位置` };
    }
    return null;
  }

  // ======================================================================
  // CAD underlay: one image of the page, and a sharper one of the area on screen when zoomed in
  // ======================================================================
  const MAX_SIDE = 4096, MAX_AREA = 9e6;
  let baseSeq = 0, detailT = 0, detailSeq = 0, detailTask = null;
  function pageOf(f, m) {
    const u = S.pack.underlay || {}, reg = m.meta?.cad_pdf_registration;
    if (!reg) return null;
    if (Number.isInteger(u.pages?.[f])) return u.pages[f];
    if (u.file && reg.bundle_source_file && u.file !== reg.bundle_source_file) return null;
    return Number.isInteger(reg.bundle_page_index) ? reg.bundle_page_index : null;
  }
  async function renderBase() {
    const seq = ++baseSeq, f = S.floor, m = S.M, pageNo = S.pdf && m ? pageOf(f, m) : null;
    if (!pageNo || pageNo > S.pdf.numPages) { updateHeader(); if (!S.G?.net) requestDraw(); return; }
    S.loadingBase = true; updateHeader();
    try {
      const page = await S.pdf.getPage(pageNo);
      if (seq !== baseSeq) return;
      const vp = page.getViewport({ scale: 1 }), F = m.meta.cad_pdf_registration.pdf_to_canvas || [1, 0, 0, 1, 0, 0];
      const cs = [[0, 0], [vp.width, 0], [0, vp.height], [vp.width, vp.height]].map(([x, y]) => [F[0] * x + F[2] * y + F[4], F[1] * x + F[3] * y + F[5]]);
      const x0 = Math.min(...cs.map((p) => p[0])), x1 = Math.max(...cs.map((p) => p[0])), y0 = Math.min(...cs.map((p) => p[1])), y1 = Math.max(...cs.map((p) => p[1]));
      const w = x1 - x0, h = y1 - y0, r = Math.min(MAX_SIDE / w, MAX_SIDE / h, Math.sqrt(MAX_AREA / (w * h)));
      const cv = document.createElement("canvas");
      cv.width = Math.max(1, Math.round(w * r)); cv.height = Math.max(1, Math.round(h * r));
      const ctx = cv.getContext("2d");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, cv.width, cv.height);
      const task = page.render({ canvasContext: ctx, viewport: vp, transform: [r * F[0], r * F[1], r * F[2], r * F[3], r * (F[4] - x0), r * (F[5] - y0)], background: "rgb(255,255,255)" });
      S.baseTask = task;
      await task.promise;
      if (seq !== baseSeq) { cv.width = cv.height = 0; return; }
      let img = cv;
      try { if (window.createImageBitmap) { img = await createImageBitmap(cv); cv.width = cv.height = 0; } } catch (e) { img = cv; }
      if (seq !== baseSeq) { if (img.close) img.close(); return; }
      S.page = { page, F, vp };
      S.base = { floor: f, img, x0, y0, w, h, r };
      if (!S.G.net) fitBox([x0, y0, x1, y1]);
      requestDraw(); scheduleDetail();
    } catch (e) {
      if (e?.name !== "RenderingCancelledException") toast("底圖：" + (e.message || e), null, 5000);
    } finally { if (seq === baseSeq) { S.loadingBase = false; updateHeader(); } }
  }
  function scheduleDetail() { clearTimeout(detailT); detailT = setTimeout(renderDetail, 320); }
  async function renderDetail() {
    const b = S.base, pg = S.page;
    if (!b || !pg || !CFG.layers.under || PT.size) return;
    const d = DPR(), need = S.view.z * d;
    if (need <= b.r * 1.2) { if (S.detail) { dropDetail(); requestDraw(); } return; }
    const cs = [[0, 0], [W, 0], [0, H], [W, H]].map(([x, y]) => toWorld(x, y));
    const vx0 = Math.min(...cs.map((p) => p[0])), vx1 = Math.max(...cs.map((p) => p[0])), vy0 = Math.min(...cs.map((p) => p[1])), vy1 = Math.max(...cs.map((p) => p[1]));
    const D = S.detail;
    if (D && D.floor === S.floor && D.r >= need * 0.9 && D.x0 <= Math.max(vx0, b.x0) && D.y0 <= Math.max(vy0, b.y0) && D.x0 + D.w >= Math.min(vx1, b.x0 + b.w) && D.y0 + D.h >= Math.min(vy1, b.y0 + b.h)) return;
    // a margin round the screen, so walking a little does not need a new render
    const limit = Math.min(MAX_AREA, W * H * d * d * 3);
    let x0, y0, x1, y1, r;
    for (const mg of [0.5, 0.2, 0]) {
      const mx = (vx1 - vx0) * mg, my = (vy1 - vy0) * mg;
      x0 = Math.max(b.x0, vx0 - mx); x1 = Math.min(b.x0 + b.w, vx1 + mx); y0 = Math.max(b.y0, vy0 - my); y1 = Math.min(b.y0 + b.h, vy1 + my);
      if (x1 <= x0 || y1 <= y0) return;
      r = Math.min(need, Math.sqrt(limit / ((x1 - x0) * (y1 - y0))));
      if (r >= need * 0.85) break;
    }
    if (r <= b.r * 1.1) return;
    const seq = ++detailSeq;
    try { detailTask?.cancel(); } catch (e) {}
    const cv = document.createElement("canvas");
    cv.width = Math.max(1, Math.ceil((x1 - x0) * r)); cv.height = Math.max(1, Math.ceil((y1 - y0) * r));
    const ctx = cv.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, cv.width, cv.height);
    const F = pg.F;
    detailTask = pg.page.render({ canvasContext: ctx, viewport: pg.vp, transform: [r * F[0], r * F[1], r * F[2], r * F[3], r * (F[4] - x0), r * (F[5] - y0)], background: "rgb(255,255,255)" });
    try { await detailTask.promise; } catch (e) { cv.width = cv.height = 0; return; }
    if (seq !== detailSeq || S.base !== b) { cv.width = cv.height = 0; return; }
    dropDetail();
    S.detail = { floor: S.floor, img: cv, x0, y0, w: cv.width / r, h: cv.height / r, r };
    requestDraw();
  }
  function dropDetail() { const im = S.detail?.img; if (im) { im.width = 0; im.height = 0; } S.detail = null; }

  // ======================================================================
  // view: screen = anchor + z · R(r) · (world − centre)
  // ======================================================================
  function toScreen(x, y) {
    const v = S.view, c = Math.cos(v.r), s = Math.sin(v.r), dx = (x - v.cx) * v.z, dy = (y - v.cy) * v.z;
    return [W / 2 + c * dx - s * dy, AY + s * dx + c * dy];
  }
  function toWorld(sx, sy) {
    const v = S.view, c = Math.cos(v.r), s = Math.sin(v.r), dx = sx - W / 2, dy = sy - AY;
    return [v.cx + (c * dx + s * dy) / v.z, v.cy + (-s * dx + c * dy) / v.z];
  }
  const ppm = () => (S.G?.mpu ? S.view.z / S.G.mpu : S.view.z); // screen px per metre
  function clampZoom(z) {
    const mpu = S.G?.mpu, max = mpu ? 400 * mpu : 60;
    return clamp(z, Math.min(S.fitZ * 0.25, max), max);
  }
  function fitBox(b) {
    if (!b) return;
    const [x0, y0, x1, y1] = b, top = $("#top").getBoundingClientRect().bottom, pad = 22;
    const w = Math.max(x1 - x0, 1), h = Math.max(y1 - y0, 1);
    S.view.z = S.fitZ = Math.max(1e-4, Math.min((W - 2 * pad - 56) / w, (SHEET_TOP - top - 2 * pad) / h));
    S.view.cx = (x0 + x1) / 2; S.view.cy = (y0 + y1) / 2;
    if (S.rotMode !== "heading") { S.view.r = 0; S.rotTo = null; if (S.rotMode === "free") setRotMode("plan"); }
    requestDraw(); scheduleDetail();
  }
  function centreOn(x, y, minPpm) {
    S.view.cx = x; S.view.cy = y;
    if (minPpm && S.G?.mpu && ppm() < minPpm) S.view.z = clampZoom(minPpm * S.G.mpu);
    requestDraw(); scheduleDetail();
  }
  function zoomAt(sx, sy, k) {
    const v = S.view, w = toWorld(sx, sy);
    v.z = clampZoom(v.z * k);
    if (!S.follow) {
      const p = toScreen(w[0], w[1]), c = Math.cos(v.r), s = Math.sin(v.r), dx = p[0] - sx, dy = p[1] - sy;
      v.cx += (c * dx + s * dy) / v.z; v.cy += (-s * dx + c * dy) / v.z;
    }
    requestDraw(); scheduleDetail();
  }
  function setFollow(on) {
    S.follow = !!on && !!S.pos;
    $("#followBtn").classList.toggle("on", S.follow);
    requestDraw();
  }
  function setRotMode(m) {
    S.rotMode = m;
    if (m === "plan") S.rotTo = 0;
    $("#rotTxt").textContent = m === "heading" ? "跟隨" : m === "free" ? "自由" : "圖紙";
    $("#rotBtn").classList.toggle("on", m === "heading");
    requestDraw();
  }

  // ======================================================================
  // drawing
  // ======================================================================
  let raf = 0, lastNeedle = null;
  function requestDraw() { if (!raf) raf = requestAnimationFrame(frame); }
  function frame() {
    raf = 0;
    let more = false;
    const v = S.view;
    if (S.follow && S.pos) {
      // heading-up: you sit lower on the screen, so more of the way ahead shows
      const u = S.rotMode === "heading" ? (SHEET_TOP - $("#top").getBoundingClientRect().bottom) * 0.2 : 0;
      const tx = S.pos.x - (Math.sin(v.r) * u) / v.z, ty = S.pos.y - (Math.cos(v.r) * u) / v.z, dx = tx - v.cx, dy = ty - v.cy;
      if (Math.hypot(dx, dy) * v.z > 0.4) { v.cx += dx * 0.25; v.cy += dy * 0.25; more = true; } else { v.cx = tx; v.cy = ty; }
    }
    if (S.rotMode === "heading" && S.heading != null) {
      const want = -S.heading * D2R, d = norm180((want - v.r) / D2R) * D2R;
      if (Math.abs(d) > 0.003) { v.r += d * 0.2; more = true; } else v.r = want;
    } else if (S.rotTo != null) {
      const d = norm180((S.rotTo - v.r) / D2R) * D2R;
      if (Math.abs(d) > 0.003) { v.r += d * 0.25; more = true; } else { v.r = S.rotTo; S.rotTo = null; }
    }
    draw();
    const nd = Math.round(v.r / D2R);
    if (nd !== lastNeedle) { lastNeedle = nd; $("#needle").style.transform = `rotate(${nd}deg)`; }
    if (more) requestDraw(); else if (S.moved) { S.moved = false; scheduleDetail(); }
    if (more) S.moved = true;
  }
  function viewBox(pad) {
    const cs = [[-pad, -pad], [W + pad, -pad], [-pad, H + pad], [W + pad, H + pad]].map(([x, y]) => toWorld(x, y));
    return [Math.min(...cs.map((p) => p[0])), Math.min(...cs.map((p) => p[1])), Math.max(...cs.map((p) => p[0])), Math.max(...cs.map((p) => p[1]))];
  }
  const overlaps = (a, b) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function glyph(ctx, n, x, y, small) {
    ctx.lineWidth = 2;
    if (n.kind === "antenna") {
      const col = n.dev === "Panel" ? "#2563ab" : "#bd3030", r = small ? 4.5 : 7.5;
      ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * Math.PI); ctx.fillStyle = "#fff"; ctx.fill(); ctx.strokeStyle = col; ctx.stroke();
      if (!small) { ctx.beginPath(); ctx.moveTo(x, y - 3.8); ctx.lineTo(x + 3.4, y + 2.6); ctx.lineTo(x - 3.4, y + 2.6); ctx.closePath(); ctx.fillStyle = col; ctx.fill(); }
    } else if (n.kind === "device") {
      const t = /^DC/.test(n.dev) ? "C" : /^SPL/.test(n.dev) ? "S" : n.dev === "POI" ? "P" : "", s = small ? 8 : 14;
      roundRect(ctx, x - s / 2, y - s / 2, s, s, 2.5); ctx.fillStyle = "#fff"; ctx.fill(); ctx.strokeStyle = "#2a3644"; ctx.stroke();
      if (!small && t) { ctx.fillStyle = "#2a3644"; ctx.font = "700 9.5px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(t, x, y + 0.5); ctx.textAlign = "left"; }
    } else if (n.kind === "source") {
      roundRect(ctx, x - 8, y - 8, 16, 16, 3); ctx.fillStyle = "#f2b233"; ctx.fill(); ctx.strokeStyle = "#7a5200"; ctx.stroke();
      ctx.fillStyle = "#3d2800"; ctx.font = "800 7px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("ORU", x, y + 0.5); ctx.textAlign = "left";
    } else if (n.kind === "termination") {
      ctx.beginPath(); ctx.arc(x, y, 2.6, 0, 2 * Math.PI); ctx.fillStyle = "#6b7280"; ctx.fill();
    }
  }
  // a TestPoint pin; done (recorded on site): a white tick instead of the dot
  function pin(ctx, x, y, col, done) {
    ctx.beginPath(); ctx.moveTo(x, y);
    ctx.bezierCurveTo(x - 7.5, y - 9, x - 7.5, y - 19, x, y - 19); ctx.bezierCurveTo(x + 7.5, y - 19, x + 7.5, y - 9, x, y);
    ctx.fillStyle = col; ctx.fill(); ctx.lineWidth = 1.3; ctx.strokeStyle = done ? "#14532d" : "#5c4500"; ctx.stroke();
    if (done) {
      ctx.beginPath(); ctx.moveTo(x - 3.4, y - 12.8); ctx.lineTo(x - 0.9, y - 10.2); ctx.lineTo(x + 3.6, y - 15.4);
      ctx.lineWidth = 2.2; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = "#fff"; ctx.stroke();
    } else { ctx.beginPath(); ctx.arc(x, y - 12.5, 2.6, 0, 2 * Math.PI); ctx.fillStyle = "#fff"; ctx.fill(); }
  }
  const DONE_COL = "#16a34a";
  const widths = new Map();
  function placeLabels(ctx, list) {
    ctx.font = "650 12.5px system-ui, -apple-system, sans-serif"; ctx.textBaseline = "middle"; ctx.lineJoin = "round"; ctx.textAlign = "left";
    const placed = [], h = 15;
    list.sort((a, b) => b.p - a.p);
    for (const L of list) {
      let w = widths.get(L.t);
      if (w == null) { w = ctx.measureText(L.t).width + 2; widths.set(L.t, w); }
      const o = L.off ?? 11, opts = L.off === 0 ? [[L.x - w / 2, L.y - h / 2]] : [[L.x + o, L.y - h / 2], [L.x - o - w, L.y - h / 2], [L.x - w / 2, L.y - o - h], [L.x - w / 2, L.y + o]];
      for (const [x, y] of opts) {
        const r = [x, y, x + w, y + h];
        if (!L.force && placed.some((q) => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1])) continue;
        placed.push(r);
        ctx.strokeStyle = "rgba(255,255,255,0.95)"; ctx.lineWidth = 4; ctx.strokeText(L.t, x + 1, y + h / 2);
        ctx.fillStyle = L.c; ctx.fillText(L.t, x + 1, y + h / 2);
        break;
      }
    }
  }
  function draw() {
    const cv = $("#map"), ctx = cv.getContext("2d"), d = DPR(), v = S.view, G = S.G, L = CFG.layers;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#dfe5eb"; ctx.fillRect(0, 0, cv.width, cv.height);
    if (!G) return;
    const c = Math.cos(v.r) * v.z, s = Math.sin(v.r) * v.z, px = 1 / v.z, vb = viewBox(40);
    ctx.setTransform(d * c, d * s, -d * s, d * c, d * (W / 2 - c * v.cx + s * v.cy), d * (AY - s * v.cx - c * v.cy));
    const B = S.base?.floor === S.floor ? S.base : null;
    if (B) {
      ctx.fillStyle = "#fff"; ctx.fillRect(B.x0, B.y0, B.w, B.h);
      if (L.under) {
        ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high"; ctx.globalAlpha = 0.9;
        ctx.drawImage(B.img, B.x0, B.y0, B.w, B.h);
        const D = S.detail;
        if (D && D.floor === S.floor) ctx.drawImage(D.img, D.x0, D.y0, D.w, D.h);
        ctx.globalAlpha = 1;
      }
    }
    ctx.lineJoin = "round"; ctx.lineCap = "round";
    if (L.cable) {
      for (const e of G.edges) {
        if (!overlaps(e.box, vb)) continue;
        const on = S.sel?.id === e.id;
        ctx.strokeStyle = e.color; ctx.lineWidth = (on ? 6 : 2.6) * px;
        ctx.setLineDash(e.dash ? [7 * px, 5 * px] : []);
        ctx.beginPath();
        for (const sg of e.segs) { ctx.moveTo(sg[0][0], sg[0][1]); for (let i = 1; i < sg.length; i++) ctx.lineTo(sg[i][0], sg[i][1]); }
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }
    if (L.trail && S.trail.length > 1) {
      ctx.strokeStyle = "rgba(31,111,235,0.75)"; ctx.lineWidth = 3 * px; ctx.setLineDash([1 * px, 6 * px]);
      ctx.beginPath(); S.trail.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke(); ctx.setLineDash([]);
    }
    const T = S.target && S.target.f === S.floor ? S.target : null, RT = S.route?.ok ? S.route : null, RN = RT ? routeNow() : null;
    if (RT) drawRoute(ctx, RT, RN, px);
    else if (T && S.pos) {
      ctx.strokeStyle = "rgba(229,72,77,0.9)"; ctx.lineWidth = 2.5 * px; ctx.setLineDash([8 * px, 6 * px]);
      ctx.beginPath(); ctx.moveTo(S.pos.x, S.pos.y); ctx.lineTo(T.x, T.y); ctx.stroke(); ctx.setLineDash([]);
    }

    // symbols and names: screen space, so they stay upright when the map turns
    ctx.setTransform(d, 0, 0, d, 0, 0);
    const k = ppm(), lab = [], inView = (x, y) => x > -30 && y > -30 && x < W + 30 && y < H + 30;
    if (L.ant || L.dev) for (const n of G.nodes) {
      if (n.kind === "antenna" ? !L.ant : !L.dev) continue;
      if ((n.kind === "device" && k < 1.2) || (n.kind === "termination" && k < 4)) continue;
      const [x, y] = toScreen(n.x, n.y);
      if (!inView(x, y)) continue;
      glyph(ctx, n, x, y, k < 2);
      const need = n.kind === "antenna" ? 3 : n.kind === "source" ? 1.5 : n.kind === "device" ? 6 : 1e9;
      if (L.label && k >= need) lab.push({ t: n.short, x, y, c: n.kind === "antenna" ? (n.dev === "Panel" ? "#1d4f8f" : "#9b1c1c") : n.kind === "source" ? "#6b4500" : "#273444", p: n.kind === "source" ? 4 : n.kind === "antenna" ? 3 : 1 });
    }
    for (const t of G.marks) {
      if (t.kind === "room") {
        if (!L.label || k < 0.8) continue;
        const [x, y] = toScreen(t.x, t.y);
        if (inView(x, y)) lab.push({ t: t.label, x, y, c: "#4b5563", p: 0, off: 0 });
        continue;
      }
      if (!L.tp || k < 0.6) continue;
      const [x, y] = toScreen(t.x, t.y);
      if (!inView(x, y)) continue;
      // zoomed out: a dot (a hundred pins would hide the floor); closer in: the pin. Recorded TestPoints: green with a tick
      const done = t.kind === "tp" && !!doneAt(S.floor, t.label), col = t.kind === "stair" ? "#22c55e" : done ? DONE_COL : "#f5c518";
      if (k < 3) { ctx.beginPath(); ctx.arc(x, y, 3.2, 0, 2 * Math.PI); ctx.fillStyle = col; ctx.fill(); ctx.lineWidth = 1; ctx.strokeStyle = done ? "#14532d" : "#5c4500"; ctx.stroke(); }
      else pin(ctx, x, y, col, done);
      if (L.label && k >= 3) lab.push({ t: shortName(t.label) + (done ? " ✓" : ""), x, y: y - 12, c: done ? "#15803d" : "#6b21a8", p: 2 });
    }
    // the stairs and lifts of the route on this floor
    if (RT) for (const L of RT.legs) {
      if (L.type === "walk") continue;
      const out = L.from === S.floor, inn = L.to === S.floor;
      if (!out && !inn) continue;
      const [x, y] = toScreen(...(out ? L.at : L.arrive));
      connGlyph(ctx, x, y, L.type, out);
      lab.push({ t: out ? `${L.name} ${L.up ? "↑" : "↓"} ${L.to}` : `${L.name}（由 ${L.from}）`, x, y, c: "#1d4ed8", p: 9, off: 16, force: out });
    }
    // selected item and target: a ring and the full name
    for (const [it, col] of [[S.sel?.f === S.floor ? S.sel : null, "#1f6feb"], [T, "#e5484d"]]) {
      if (!it) continue;
      const [x, y] = toScreen(it.x, it.y);
      ctx.beginPath(); ctx.arc(x, y, 15, 0, 2 * Math.PI); ctx.lineWidth = 3; ctx.strokeStyle = col; ctx.stroke();
      lab.push({ t: it.kind === "edge" ? it.label || "電纜" : it.label, x, y, c: col, p: 10, off: 18, force: true });
    }
    placeLabels(ctx, lab);
    drawMe(ctx);
    drawScale(ctx);
    const now = performance.now();
    if (now - S.guideT > 200) { S.guideT = now; updateGuide(); }
  }
  // the route on this floor: from where you are on it to its end; dashed where it crosses a wall of the drawing (no door
  // shown there); a thin dashed line from you to the route when you are off it
  function drawRoute(ctx, R, RN, px) {
    for (const L of R.legs) {
      if (L.type !== "walk" || L.f !== S.floor || L.pts.length < 2) continue;
      const act = RN?.L === L, pts = act ? [RN.pt, ...L.pts.slice(RN.seg + 1)] : L.pts, wall = act ? L.wall.slice(RN.seg) : L.wall;
      ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.strokeStyle = "rgba(255,255,255,0.95)"; ctx.lineWidth = 9 * px; ctx.stroke();
      ctx.strokeStyle = act ? "#1f6feb" : "rgba(31,111,235,0.55)"; ctx.lineWidth = 5 * px;
      let i = 1;
      while (i < pts.length) {
        const dash = !!wall[i - 1];
        ctx.setLineDash(dash ? [5 * px, 7 * px] : []);
        ctx.beginPath(); ctx.moveTo(pts[i - 1][0], pts[i - 1][1]);
        while (i < pts.length && !!wall[i - 1] === dash) { ctx.lineTo(pts[i][0], pts[i][1]); i++; }
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }
    if (RN?.L && S.pos && RN.off > 1.5) {
      ctx.strokeStyle = "rgba(31,111,235,0.8)"; ctx.lineWidth = 2 * px; ctx.setLineDash([3 * px, 5 * px]);
      ctx.beginPath(); ctx.moveTo(S.pos.x, S.pos.y); ctx.lineTo(RN.pt[0], RN.pt[1]); ctx.stroke(); ctx.setLineDash([]);
    }
  }
  // a stair (steps) or a lift (up and down arrows) in a blue square; lighter where you arrive
  function connGlyph(ctx, x, y, kind, strong) {
    roundRect(ctx, x - 11, y - 11, 22, 22, 5);
    ctx.fillStyle = strong ? "#1d4ed8" : "#93b4f5"; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = "#fff"; ctx.stroke();
    ctx.strokeStyle = ctx.fillStyle = "#fff"; ctx.lineWidth = 1.8; ctx.lineJoin = "round";
    if (kind === "lift") {
      ctx.beginPath(); ctx.moveTo(x, y - 8); ctx.lineTo(x + 5, y - 2); ctx.lineTo(x - 5, y - 2); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.moveTo(x, y + 8); ctx.lineTo(x + 5, y + 2); ctx.lineTo(x - 5, y + 2); ctx.closePath(); ctx.fill();
    } else {
      ctx.beginPath(); ctx.moveTo(x - 7, y + 6); ctx.lineTo(x - 3, y + 6); ctx.lineTo(x - 3, y + 2); ctx.lineTo(x + 1, y + 2);
      ctx.lineTo(x + 1, y - 2); ctx.lineTo(x + 5, y - 2); ctx.lineTo(x + 5, y - 6); ctx.lineTo(x + 7, y - 6); ctx.stroke();
    }
  }
  function drawMe(ctx) {
    if (!S.pos) return;
    const [x, y] = toScreen(S.pos.x, S.pos.y);
    if (S.heading != null) {
      const a = (S.heading + S.view.r / D2R - 90) * D2R, src = source(), cal = src ? calibrated(src) : S.manualHeading != null;
      const g = ctx.createRadialGradient(x, y, 6, x, y, 64);
      g.addColorStop(0, cal ? "rgba(31,111,235,0.6)" : "rgba(120,130,140,0.55)"); g.addColorStop(1, cal ? "rgba(31,111,235,0)" : "rgba(120,130,140,0)");
      ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, 64, a - 0.48, a + 0.48); ctx.closePath(); ctx.fillStyle = g; ctx.fill();
    }
    ctx.save(); ctx.shadowColor = "rgba(0,0,0,0.35)"; ctx.shadowBlur = 6;
    ctx.beginPath(); ctx.arc(x, y, 11, 0, 2 * Math.PI); ctx.fillStyle = "#fff"; ctx.fill(); ctx.restore();
    ctx.beginPath(); ctx.arc(x, y, 7.5, 0, 2 * Math.PI); ctx.fillStyle = S.tracking ? "#1f6feb" : "#64748b"; ctx.fill();
  }
  function drawScale(ctx) {
    if (!S.G?.mpu) return;
    const k = ppm(), want = 100 / k;
    let best = null;
    for (let e = -1; e < 5; e++) for (const m of [1, 2, 5]) { const v = m * 10 ** e; if (v <= want) best = v; }
    if (!best) return;
    const len = best * k, x = 14, y = SHEET_TOP - 16;
    ctx.lineWidth = 4; ctx.strokeStyle = "rgba(255,255,255,0.9)";
    ctx.beginPath(); ctx.moveTo(x, y - 5); ctx.lineTo(x, y); ctx.lineTo(x + len, y); ctx.lineTo(x + len, y - 5); ctx.stroke();
    ctx.lineWidth = 1.6; ctx.strokeStyle = "#1f2937"; ctx.stroke();
    ctx.font = "600 12px system-ui, sans-serif"; ctx.textBaseline = "alphabetic"; ctx.textAlign = "left";
    const t = best >= 1 ? best + " m" : best * 100 + " cm";
    ctx.lineWidth = 3.5; ctx.strokeStyle = "rgba(255,255,255,0.9)"; ctx.strokeText(t, x + len + 6, y + 1); ctx.fillStyle = "#1f2937"; ctx.fillText(t, x + len + 6, y + 1);
  }

  // ======================================================================
  // position, steps and heading
  // ======================================================================
  function markHere() { if (S.key && S.floor && S.pos && S.hereF !== S.floor) { S.hereF = S.floor; store.set("here." + S.key, S.floor); } }
  function savePos() {
    if (!S.key || !S.floor) return;
    const P = store.get("pos." + S.key, {});
    if (S.pos) P[S.floor] = [Math.round(S.pos.x * 100) / 100, Math.round(S.pos.y * 100) / 100]; else delete P[S.floor];
    store.set("pos." + S.key, P);
  }
  function setPosition(x, y, text, undoable) {
    const before = { pos: S.pos && { ...S.pos }, trail: S.trail.slice(), leg: S.leg && { ...S.leg, from: [...S.leg.from], pred: [...S.leg.pred] } };
    const sug = learn(x, y);
    S.pos = { x, y }; S.trail = [[x, y]]; S.leg = { from: [x, y], pred: [0, 0], steps: 0 }; S.arrived = false;
    savePos(); markHere(); setFollow(true); updateStat(); requestDraw();
    if (S.target) planRoute(true);
    if (sug) suggest(sug);
    else toast(text, undoable && before.pos ? { label: "復原", fn: () => { S.pos = before.pos; S.trail = before.trail; S.leg = before.leg; savePos(); updateStat(); requestDraw(); } } : null);
  }
  // after a walk, the place the user corrects to says how far off the direction and the step length were
  function learn(x, y) {
    const L = S.leg, mpu = S.G?.mpu;
    if (!L || !mpu || L.steps < 8) return null;
    const P = L.pred, A = [x - L.from[0], y - L.from[1]], lp = Math.hypot(P[0], P[1]) * mpu, la = Math.hypot(A[0], A[1]) * mpu;
    if (lp < 5 || la < 3) return null;
    const turn = norm180((Math.atan2(A[0], -A[1]) - Math.atan2(P[0], -P[1])) / D2R), ratio = la / lp;
    if (Math.abs(turn) < 5 && Math.abs(ratio - 1) < 0.08) return null;
    if (Math.abs(turn) > 60 || ratio < 0.5 || ratio > 1.6) return null; // too far off: a jump, not a drift
    return { turn, step: clamp(CFG.step * ratio, 0.4, 1.0) };
  }
  function suggest(s) {
    const parts = [];
    if (Math.abs(s.turn) >= 5) parts.push(`方向 ${s.turn > 0 ? "+" : ""}${Math.round(s.turn)}°`);
    if (Math.abs(s.step - CFG.step) >= 0.03) parts.push(`步長 ${s.step.toFixed(2)} m`);
    if (!parts.length) return toast("位置已修正");
    toast(`位置已修正。按剛才的路調整 ${parts.join("、")}？`, { label: "調整", fn: () => {
      if (Math.abs(s.turn) >= 5) turn(s.turn);
      CFG.step = +s.step.toFixed(2); saveCfg(); syncMenu(); toast("已調整方向和步長");
    } }, 10000);
  }
  function onStep(force) {
    if (!S.tracking && !force) return;
    S.steps++;
    const mpu = S.G?.mpu;
    if (S.pos && S.heading != null && mpu) {
      const dd = CFG.step / mpu, h = S.heading * D2R, dx = Math.sin(h) * dd, dy = -Math.cos(h) * dd;
      S.pos = { x: S.pos.x + dx, y: S.pos.y + dy };
      S.walked += CFG.step;
      if (S.leg) { S.leg.pred[0] += dx; S.leg.pred[1] += dy; S.leg.steps++; }
      if (CFG.route.snap) pullToRoute(h);
      S.trail.push([S.pos.x, S.pos.y]);
      if (S.trail.length > 3000) S.trail.splice(0, S.trail.length - 3000);
      savePos(); markHere(); checkRoute(); requestDraw();
    }
    updateStat();
  }

  // the way the user faces: screen "up" tipped away from the user (minus the screen normal), from the W3C
  // alpha/beta/gamma (R = Rz(α)·Rx(β)·Ry(γ), earth x east, y north, z up); works flat, tilted and upright, and in landscape
  function forward(a, b, g, scr) {
    const r = D2R, ca = Math.cos(a * r), sa = Math.sin(a * r), cb = Math.cos(b * r), sb = Math.sin(b * r), cg = Math.cos(g * r), sg = Math.sin(g * r);
    const X = [ca * cg - sa * sb * sg, sa * cg + ca * sb * sg], Y = [-sa * cb, ca * cb], Z = [ca * sg + sa * sb * cg, sa * sg - ca * sb * cg];
    const s = Math.sin(scr * r), c = Math.cos(scr * r), e = s * X[0] + c * Y[0] - Z[0], n = s * X[1] + c * Y[1] - Z[1];
    return norm360(Math.atan2(e, n) / r);
  }
  // how the page sits on the phone: 90 = turned anticlockwise (its top along the phone's right edge). window.orientation
  // first: iOS 16.4+ gives screen.orientation.angle the other way round in landscape (WebKit bug 254863)
  const screenAngle = () => {
    const o = Number(window.orientation);
    if (Number.isFinite(o)) return norm360(o);
    return screen.orientation && Number.isFinite(screen.orientation.angle) ? screen.orientation.angle : 0;
  };
  // where the phone's top points in the frame of alpha/beta/gamma, and how level it is (1 flat, 0 upright)
  function topOf(a, b) {
    const r = D2R, cb = Math.cos(b * r), e = -Math.sin(a * r) * cb, n = Math.cos(a * r) * cb;
    return { h: norm360(Math.atan2(e, n) / r), k: Math.hypot(e, n) };
  }
  const SEN = { abs: null, absT: 0, rel: null, relT: 0, motionT: 0, hv: null, src: null, hasAbsEvent: false };
  // the iPhone's compass frame, learnt anew each time 開始定位 is pressed (see iosFrame)
  const resetIOS = () => Object.assign(SEN, { icd: null, icdN: 0, top: null, topT: 0, flip: 0, sense: 0, agree: 0, against: 0, v: null, q: [], cmp: null, acc: null });
  resetIOS();
  function onOrient(e) {
    if (e.alpha == null) return;
    const ios = Number.isFinite(e.webkitCompassHeading), a = ios && SEN.flip ? norm360(-e.alpha) : e.alpha;
    const now = performance.now(), b = e.beta || 0, g = e.gamma || 0, h = forward(a, b, g, screenAngle());
    SEN.tilt = Math.acos(Math.max(-1, Math.min(1, Math.cos(b * D2R) * Math.cos(g * D2R)))) / D2R;
    if (ios) { SEN.ios = true; if (iosFrame(e, a, b, g, h, now)) return; } // alpha just mirrored: from the next reading
    else if (e.absolute === true && !SEN.hasAbsEvent) { SEN.abs = h; SEN.absT = now; }
    SEN.rel = h; SEN.relT = now;
    headingChanged();
  }
  // iPhone. webkitCompassHeading is where the TOP of the phone points (CoreLocation, portrait), so it means something
  // only while the phone lies flat or leans back toward you: held up in front of you the top points at the sky, and
  // tipped past upright it points behind you (user 2026-12-08, iPhone: 南北調轉了、沒法設定). The way you face is the
  // phone's whole rotation (alpha/beta/gamma: a gyro frame that starts anywhere; WebKit takes them from CoreMotion's
  // yaw / pitch / roll), and the compass only says how that frame sits against north (icd). It is learnt quickly at
  // first, then, once the gyro and the compass have been seen turning the same way, slowly: indoors, steel bends the
  // compass by tens of degrees from place to place (user 2026-12-08: 向右上走，顯示是向右下走); the gyro does not
  // care, and drifts only a little a minute.
  function iosFrame(e, a, b, g, h, now) {
    const t = topOf(a, b), dt = SEN.topT ? clamp((now - SEN.topT) / 1000, 1 / 60, 0.2) : 1 / 60;
    const turning = SEN.top != null && Math.abs(norm180(t.h - SEN.top)) / dt > 45; // the compass lags a turn
    SEN.top = t.h; SEN.topT = now;
    const c = e.webkitCompassHeading, acc = Number(e.webkitCompassAccuracy), cb = Math.cos(b * D2R);
    SEN.cmp = c >= 0 && !(acc < 0) ? c : null; SEN.acc = acc;
    // the compass is used with the top of the phone ahead of you and the screen facing up (tilted less than ~70°)
    if (SEN.cmp != null && cb > 0.3 && cb * Math.cos(g * D2R) > 0.3) {
      if (!SEN.sense && checkSense(t.h, c, now)) return true;
      const d = norm360(c - t.h);
      if (SEN.icd == null) SEN.icd = d;
      else if (!turning) {
        const tau = SEN.sense === 1 && SEN.icdN > 120 ? 60 : 0.5; // seconds
        const w = (1 - Math.exp(-dt / tau)) * Math.min(1, (cb - 0.3) / 0.4) * (acc > 15 ? 15 / acc : 1);
        SEN.icd = norm360(SEN.icd + norm180(d - SEN.icd) * w);
      }
      SEN.icdN++;
    }
    if (SEN.icd != null) { SEN.abs = norm360(h + SEN.icd); SEN.absT = now; }
    return false;
  }
  // The gyro frame and the compass must turn the same way. W3C alpha turns anticlockwise, and so does Safari's as far as
  // is known (CoreMotion's yaw); a phone turning it the other way would mirror the arrow (left and right kept, front and
  // back swapped). So each turn of the body is checked, from where both had settled before it (still for about half a
  // second: the compass lags a turn) to where both settle after it (30° and more by the gyro, 15° by the compass): two
  // more the same way and the gyro is trusted; three more the other way and alpha is mirrored (once; mirrored and still
  // wrong, it goes back and the compass leads)
  function checkSense(gh, c, now) {
    const q = SEN.q;
    q.push([gh, c]);
    if (q.length > 30) q.shift();
    if (q.length < 30) return false;
    let g0 = 0, g1 = 0, c0 = 0, c1 = 0;
    for (const [g, k] of q) {
      const x = norm180(g - gh), y = norm180(k - c);
      if (x < g0) g0 = x; if (x > g1) g1 = x; if (y < c0) c0 = y; if (y > c1) c1 = y;
    }
    if (g1 - g0 > 12 || c1 - c0 > 12) return false; // turning, or the compass still catching up
    const v = SEN.v;
    if (!v || now - v.t > 10000) { SEN.v = { t: now, g: gh, c }; return false; }
    const dg = norm180(gh - v.g), dc = norm180(c - v.c);
    if (Math.abs(dg) < 30 || Math.abs(dc) < 15 || Math.abs(dg) > 150 || Math.abs(dc) > 150) return false;
    SEN.v = { t: now, g: gh, c };
    if (Math.sign(dg) === Math.sign(dc)) SEN.agree++; else SEN.against++;
    if (SEN.agree - SEN.against >= 2) SEN.sense = 1;
    else if (SEN.against - SEN.agree >= 3) {
      const flip = SEN.flip ? 0 : 1;
      resetIOS(); SEN.flip = flip; if (!flip) SEN.sense = -1;
      S.off.gyro = null; SEN.hv = null; // the gyro heading has changed: line it up with the compass again
      return true;
    }
    return false;
  }
  function onAbs(e) {
    if (e.alpha == null) return;
    SEN.hasAbsEvent = true; SEN.abs = forward(e.alpha, e.beta || 0, e.gamma || 0, screenAngle()); SEN.absT = performance.now();
    headingChanged();
  }
  function source() {
    const now = performance.now(), absOk = SEN.abs != null && now - SEN.absT < 3000, relOk = SEN.rel != null && now - SEN.relT < 3000;
    if (CFG.source === "compass" && absOk) return "compass";
    if (relOk) return "gyro";
    return absOk ? "compass" : null;
  }
  const rawOf = (src) => (src === "compass" ? SEN.abs : src === "gyro" ? SEN.rel : null);
  const calibrated = (src) => !!src && S.off[src] != null;
  function headingChanged() {
    const src = source();
    if (!src) return;
    // calibrated before 開始定位 (no sensor then): that direction is the calibration, the newest one
    if (S.calPending != null) {
      S.off[src] = norm360(S.calPending - rawOf(src)); S.calPending = null;
      if (src === "compass") { store.set("off2." + S.key, { compass: S.off.compass }); S.off.gyro = null; }
    }
    // the gyro frame starts anywhere: line it up with a calibrated compass when there is one, and the other way round
    // (an iPhone held upright from the start has no compass yet; calibrated on the gyro, the compass then follows it)
    if (src === "gyro" && S.off.gyro == null && SEN.abs != null && S.off.compass != null) S.off.gyro = norm360(SEN.abs + S.off.compass - SEN.rel);
    if (src === "compass" && S.off.compass == null && SEN.rel != null && S.off.gyro != null) {
      S.off.compass = norm360(SEN.rel + S.off.gyro - SEN.abs); store.set("off2." + S.key, { compass: S.off.compass });
    }
    const h = norm360(rawOf(src) + (S.off[src] ?? 0)), x = Math.sin(h * D2R), y = Math.cos(h * D2R);
    if (!SEN.hv || SEN.src !== src) SEN.hv = [x, y]; else { SEN.hv[0] += (x - SEN.hv[0]) * 0.25; SEN.hv[1] += (y - SEN.hv[1]) * 0.25; }
    SEN.src = src;
    S.heading = norm360(Math.atan2(SEN.hv[0], SEN.hv[1]) / D2R);
    requestDraw();
    const st = src + calibrated(src);
    if (S.statSrc !== st) { S.statSrc = st; updateStat(); }
  }
  // turn the arrow by d degrees (calibration fine tune, keyboard, a correction the user accepts)
  function turn(d) {
    const src = source();
    if (src) {
      S.off[src] = norm360((S.off[src] ?? 0) + d);
      if (src === "compass") store.set("off2." + S.key, { compass: S.off.compass });
      SEN.hv = null; headingChanged();
    } else {
      S.manualHeading = norm360((S.manualHeading ?? 0) + d); S.heading = S.manualHeading; requestDraw();
      if (S.calPending != null) S.calPending = S.manualHeading;
    }
    updateStat();
  }
  // 校準方向: the user faces a place and taps it; the direction from the dot to it is where the phone points
  function calibrateToward(x, y) {
    if (!S.pos) { toast("先設定你的位置"); return; }
    const b = norm360(Math.atan2(x - S.pos.x, -(y - S.pos.y)) / D2R), src = source();
    if (src) {
      S.off[src] = norm360(b - rawOf(src));
      if (src === "compass") { store.set("off2." + S.key, { compass: S.off.compass }); S.off.gyro = null; }
      SEN.hv = null; headingChanged();
    } else { S.manualHeading = b; S.heading = b; S.calPending = b; }
    updateStat(); requestDraw();
    banner("方向已校準。藍色扇形和你面向的方向一致嗎？可以微調，或再點一次圖重新校準。",
      [["↺ 5°", () => turn(-5)], ["↻ 5°", () => turn(5)], ["前後對調", () => turn(180)], ["完成", () => setMode("")]]);
  }

  // steps from the accelerometer: the size of the acceleration, a light smoothing and a slow running mean; a rise above
  // the mean and a fall back is one step (at most about 3 a second)
  const STEP = { f: null, b: null, t: 0, high: false, last: 0 };
  function onMotion(e) {
    const a = e.accelerationIncludingGravity;
    if (!a || a.x == null) return;
    const t = performance.now(), dt = STEP.t ? Math.min(0.2, Math.max(0.001, (t - STEP.t) / 1000)) : 0.016;
    STEP.t = t; SEN.motionT = t;
    const g = Math.hypot(a.x, a.y || 0, a.z || 0);
    if (STEP.f == null) { STEP.f = STEP.b = g; return; }
    STEP.f += (g - STEP.f) * (1 - Math.exp(-dt / 0.06));
    STEP.b += (g - STEP.b) * (1 - Math.exp(-dt / 1.2));
    const v = STEP.f - STEP.b, thr = SENS[CFG.sens] || SENS.mid;
    if (!STEP.high) { if (v > thr) STEP.high = true; }
    else if (v < thr * 0.2) { STEP.high = false; if (t - STEP.last > 300) { STEP.last = t; onStep(); } }
  }
  let wake = null;
  async function keepAwake(on) {
    try {
      if (on && navigator.wakeLock && !wake) { wake = await navigator.wakeLock.request("screen"); wake.addEventListener("release", () => (wake = null)); }
      else if (!on && wake) { await wake.release(); wake = null; }
    } catch (e) {}
  }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && S.tracking) keepAwake(true); });
  async function startTracking() {
    // iOS: the permission has to be asked inside the tap, before anything else waits
    const asks = [];
    try {
      if (typeof DeviceMotionEvent !== "undefined" && typeof DeviceMotionEvent.requestPermission === "function") asks.push(DeviceMotionEvent.requestPermission());
      if (typeof DeviceOrientationEvent !== "undefined" && typeof DeviceOrientationEvent.requestPermission === "function") asks.push(DeviceOrientationEvent.requestPermission());
    } catch (e) {}
    if (asks.length) {
      try {
        // iOS answers granted / denied; recent Chrome can answer "prompt" when it does not ask: only a denial stops here
        // (no data at all is caught by the check below)
        const r = await Promise.all(asks);
        if (r.some((x) => x === "denied")) { toast("沒有「動作與方向」權限。請關閉這個分頁再打開，按「開始定位」時選「允許」。", null, 9000); return false; }
      } catch (e) { toast("未能取得動作與方向權限：" + (e.message || e), null, 7000); return false; }
    }
    addEventListener("devicemotion", onMotion);
    addEventListener("deviceorientation", onOrient);
    if ("ondeviceorientationabsolute" in window) addEventListener("deviceorientationabsolute", onAbs);
    S.tracking = true; STEP.f = null; S.steps = 0; S.walked = 0; resetIOS();
    keepAwake(true); updateTrack(); updateStat(); requestDraw();
    setTimeout(() => { if (S.tracking && !SEN.motionT) toast("收不到動作感應器的資料，這部裝置或瀏覽器可能不支援；可以長按地圖手動移動位置。", null, 8000); }, 2500);
    if (!S.pos && S.mode !== "setpos") { toast("在圖上點你現在站的位置"); setMode("setpos"); }
    return true;
  }
  function stopTracking() {
    removeEventListener("devicemotion", onMotion);
    removeEventListener("deviceorientation", onOrient);
    removeEventListener("deviceorientationabsolute", onAbs);
    S.tracking = false; SEN.abs = SEN.rel = null; SEN.hv = null; resetIOS(); S.heading = S.manualHeading;
    if (S.rotMode === "heading") setRotMode("plan");
    keepAwake(false); updateTrack(); updateStat(); requestDraw();
  }
  function updateTrack() {
    $("#track").classList.toggle("on", S.tracking); $("#track").classList.toggle("primary", !S.tracking);
    $("#trackTxt").textContent = S.tracking ? "停止定位" : "開始定位";
    $("#trackIcon").innerHTML = S.tracking ? '<path d="M8 5v14M16 5v14"/>' : '<path d="M8 5l11 7-11 7z"/>';
  }

  // ======================================================================
  // touch: one finger pans, two fingers zoom and turn, tap picks, long-press puts you there
  // ======================================================================
  const cv = $("#map"), PT = new Map();
  let G0 = null, lpTimer = 0, moved = false;
  function begin() {
    const ps = [...PT.values()], v = S.view, keep = { multi: G0?.multi || false, long: G0?.long || false };
    if (!ps.length) return;
    if (ps.length === 1) G0 = { ...keep, x: ps[0].x, y: ps[0].y, cx: v.cx, cy: v.cy };
    else {
      const [a, b] = ps, mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      G0 = { ...keep, multi: true, d: Math.hypot(b.x - a.x, b.y - a.y) || 1, ang: Math.atan2(b.y - a.y, b.x - a.x), z: v.z, r: v.r, w: toWorld(mx, my), rotating: false };
    }
  }
  function applyGesture() {
    const ps = [...PT.values()], v = S.view;
    if (!G0) return;
    if (ps.length === 1 && !G0.d) {
      const dx = ps[0].x - G0.x, dy = ps[0].y - G0.y, c = Math.cos(v.r), s = Math.sin(v.r);
      if (S.follow && Math.hypot(dx, dy) > 8) { setFollow(false); G0.cx = v.cx; G0.cy = v.cy; G0.x = ps[0].x; G0.y = ps[0].y; return; }
      v.cx = G0.cx - (c * dx + s * dy) / v.z; v.cy = G0.cy - (-s * dx + c * dy) / v.z;
    } else if (ps.length >= 2 && G0.d) {
      const [a, b] = ps, mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, dist = Math.hypot(b.x - a.x, b.y - a.y) || 1, ang = Math.atan2(b.y - a.y, b.x - a.x);
      v.z = clampZoom((G0.z * dist) / G0.d);
      const dr = norm180((ang - G0.ang) / D2R);
      if (!G0.rotating && Math.abs(dr) > 12) { G0.rotating = true; G0.ang = ang; G0.r = v.r; if (S.rotMode !== "free") setRotMode("free"); S.rotTo = null; }
      if (G0.rotating) v.r = G0.r + norm180((ang - G0.ang) / D2R) * D2R;
      if (!S.follow) {
        const c = Math.cos(v.r), s = Math.sin(v.r), dx = mx - W / 2, dy = my - AY;
        v.cx = G0.w[0] - (c * dx + s * dy) / v.z; v.cy = G0.w[1] - (-s * dx + c * dy) / v.z;
      }
    }
    requestDraw();
  }
  cv.addEventListener("pointerdown", (e) => {
    try { cv.setPointerCapture(e.pointerId); } catch (x) {}
    PT.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now() });
    if (PT.size === 1) { moved = false; G0 = null; clearTimeout(lpTimer); const x = e.clientX, y = e.clientY; lpTimer = setTimeout(() => longPress(x, y), 600); }
    else clearTimeout(lpTimer);
    begin();
  });
  cv.addEventListener("pointermove", (e) => {
    const p = PT.get(e.pointerId);
    if (!p) return;
    p.x = e.clientX; p.y = e.clientY;
    if (!moved && Math.hypot(p.x - p.sx, p.y - p.sy) > 8) { moved = true; clearTimeout(lpTimer); }
    if (moved || PT.size > 1) applyGesture();
  });
  const endPointer = (e) => {
    const p = PT.get(e.pointerId);
    if (!p) return;
    PT.delete(e.pointerId); clearTimeout(lpTimer);
    if (!PT.size && !moved && !G0?.multi && !G0?.long && e.type === "pointerup" && performance.now() - p.t < 600) tap(p.x, p.y);
    if (PT.size) begin(); else { G0 = null; scheduleDetail(); }
  };
  cv.addEventListener("pointerup", endPointer);
  cv.addEventListener("pointercancel", endPointer);
  cv.addEventListener("contextmenu", (e) => e.preventDefault());
  cv.addEventListener("wheel", (e) => { e.preventDefault(); zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
  document.addEventListener("gesturestart", (e) => e.preventDefault());
  function longPress(x, y) {
    if (moved || PT.size !== 1 || !S.G) return;
    if (G0) G0.long = true;
    navigator.vibrate?.(30);
    const w = toWorld(x, y);
    setMode("");
    setPosition(w[0], w[1], "位置已設在長按的地方", true);
  }
  function tap(x, y) {
    if (!S.G) return;
    const w = toWorld(x, y);
    if (S.mode === "setpos") { setMode(""); setPosition(w[0], w[1], "位置已設定", true); if (!S.tracking) toast("位置已設定。按「開始定位」，走路時位置會跟着移動。", null, 5000); return; }
    if (S.mode === "calib") { calibrateToward(w[0], w[1]); return; }
    const hit = pick(x, y);
    if (hit) { S.sel = { ...hit, f: S.floor }; S.target = S.target; }
    else S.sel = null;
    renderCard(); requestDraw();
  }
  // the same rules as draw(): what is not drawn at this zoom cannot be tapped
  const visible = (it, k = ppm()) => ({ antenna: CFG.layers.ant, device: CFG.layers.dev && k >= 1.2, source: CFG.layers.dev, termination: CFG.layers.dev && k >= 4,
    tp: CFG.layers.tp && k >= 0.6, stair: CFG.layers.tp && k >= 0.6, room: CFG.layers.label && k >= 0.8 })[it.kind];
  function segDist(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy, t = l ? clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l, 0, 1) : 0;
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
  }
  function pick(sx, sy) {
    const G = S.G;
    let best = null, bd = 26;
    const k = ppm(), pinUp = k >= 3 ? 11 : 0; // a pin's head sits above its point; a dot (zoomed out) on it
    for (const it of [...G.nodes, ...G.marks]) {
      if (!visible(it, k)) continue;
      const [x, y] = toScreen(it.x, it.y), dd = Math.hypot(x - sx, y - (it.kind === "tp" || it.kind === "stair" ? pinUp : 0) - sy);
      if (dd < bd) { bd = dd; best = it; }
    }
    if (best || !CFG.layers.cable) return best;
    const w = toWorld(sx, sy), tol = 14 / S.view.z, box = [w[0] - tol, w[1] - tol, w[0] + tol, w[1] + tol];
    let be = null, bdist = tol;
    for (const e of G.edges) {
      if (!overlaps(e.box, box)) continue;
      for (const sg of e.segs) for (let i = 1; i < sg.length; i++) { const dd = segDist(w, sg[i - 1], sg[i]); if (dd < bdist) { bdist = dd; be = e; } }
    }
    return be ? { ...be, x: w[0], y: w[1] } : null;
  }

  // ======================================================================
  // panels
  // ======================================================================
  const busy = (t) => { $("#busyText").textContent = t; $("#busy").hidden = false; };
  const hideBusy = () => { $("#busy").hidden = true; };
  let toastT = 0;
  function toast(text, action, ms) {
    const el = $("#toast"), b = $("#toastBtn");
    $("#toastText").textContent = text;
    if (action) { b.hidden = false; b.textContent = action.label; b.onclick = () => { el.hidden = true; action.fn(); }; } else b.hidden = true;
    el.hidden = false;
    clearTimeout(toastT);
    toastT = setTimeout(() => (el.hidden = true), ms || (action ? 7000 : 3500));
  }
  function banner(text, buttons) {
    const el = $("#banner");
    if (!text) { el.hidden = true; return; }
    $("#bannerText").textContent = text;
    const row = $("#bannerBtns");
    row.replaceChildren(...(buttons || []).map(([t, fn]) => { const b = document.createElement("button"); b.textContent = t; b.onclick = fn; return b; }));
    el.hidden = false;
  }
  function setMode(m) {
    S.mode = m;
    $("#setPos").classList.toggle("active", m === "setpos");
    $("#calib").classList.toggle("active", m === "calib");
    if (m === "setpos") banner("在圖上點你現在站的位置（之後也可以隨時長按地圖修正）", [["取消", () => setMode("")]]);
    else if (m === "calib") banner("人和手機一起面向一個看得見的地方（門口、柱、天線），手機平拿或豎起都可以，然後在圖上點它。", [["取消", () => setMode("")]]);
    else banner(null);
  }
  function updateStat() {
    const chips = [], src = source();
    chips.push(S.pos ? ["位置 ✓", "ok"] : ["位置 未設定", "warn"]);
    if (!S.tracking) chips.push(["定位 未開始", ""]);
    else if (!src) chips.push(S.manualHeading != null ? ["方向 手動", "ok"] : ["方向 等待感應器…", "warn"]);
    else chips.push(calibrated(src) ? [`方向 已校準（${src === "compass" ? "指南針" : "陀螺儀"}）`, "ok"] : ["方向 未校準", "warn"]);
    chips.push([`步數 ${S.steps} · ${fmtM(S.walked)}`, ""]);
    if (S.G) { const c = tpCount(S.floor); if (c.n) chips.push([`TP 已記錄 ${c.done}/${c.n}`, c.done === c.n ? "ok" : ""]); }
    if (S.G && !S.G.mpu) chips.push(["這層沒有比例，不能按步數移動", "warn"]);
    $("#stat").innerHTML = chips.map(([t, c]) => `<span class="chip ${c}">${esc(t)}</span>`).join("");
  }
  function updateHeader() {
    $("#projName").textContent = S.pack?.name || "RayTool 定位";
    const n = S.pack ? Object.keys(S.pack.catalog).length : 0;
    $("#projSub").textContent = !S.pack ? "未開啟專案" : S.loadingBase ? "載入底圖…" : `${n} 層${S.cached ? " · 已存在這部手機" : ""}${S.pdf ? "" : " · 沒有底圖"}`;
  }
  function relWords(a) {
    const side = a >= 0 ? "右" : "左", x = Math.abs(a);
    return x < 20 ? "前方" : x < 70 ? side + "前方" : x < 110 ? side + "方" : x < 160 ? side + "後方" : "後方";
  }
  function itemText(it) {
    const rows = [];
    let sub = KIND[it.kind] || it.kind;
    if (it.kind === "antenna") sub = "天線" + (it.dev ? " · " + it.dev : "");
    else if (it.kind === "device") sub = DEV[it.dev] || it.dev || "元件";
    else if (it.kind === "edge") { sub = "電纜 · " + (CABLE[it.cable]?.name || it.cable || ""); if (S.G?.mpu) rows.push(["圖上量度", "≈ " + fmtM(it.len * S.G.mpu)]); }
    if (it.kind === "tp" || it.kind === "stair") for (const b of BANDS) {
      const x = it.bands?.[b], t = x?.tags?.length ? x.tags.join(" / ") : Number.isFinite(x?.tag_dbm) ? x.tag_dbm + " dBm" : "";
      if (t) rows.push([b + " MHz", t]);
    }
    if (it.text) rows.push(["", it.text]);
    return { sub, rows };
  }
  function renderCard() {
    const el = $("#card"), it = S.sel, T = S.target;
    if (it) {
      const { sub, rows } = itemText(it), tp = it.kind === "tp", at = tp ? doneAt(it.f, it.label) : 0;
      el.innerHTML = `<button class="x" data-act="close" aria-label="關閉">✕</button><h3>${esc(it.label || (it.kind === "edge" ? "電纜" : it.id))}</h3>
        <div class="sub">${esc(sub)} · ${esc(it.f)}${at ? ` · <b class="doneTag">✓ 已記錄 ${esc(fmtWhen(at))}</b>` : ""}</div>
        ${rows.length ? `<div class="rows">${rows.map(([a, b]) => `<div><span>${esc(a)}</span><b>${esc(b)}</b></div>`).join("")}</div>` : ""}
        <div class="sub" id="gLine"></div>
        ${tp ? `<div class="btns"><button data-act="done"${at ? "" : ' class="ok"'}>${at ? "取消已記錄" : "✓ 標記已記錄"}</button></div>` : ""}
        <div class="btns"><button data-act="here">我在這裏</button><button class="primary" data-act="go">導航到這裏</button></div>`;
    } else if (T) {
      const R = S.route, RN = R?.ok ? routeNow() : null, next = RN?.next;
      const btns = R?.ok
        ? (next ? `<button class="primary" data-act="transfer">已到 ${esc(next.to)}</button>` : "") + `<button data-act="replan">重新計算路線</button>`
        : T.f !== S.floor ? `<button class="primary" data-act="floor">到 ${esc(T.f)}</button>` : "";
      el.innerHTML = `<button class="x" data-act="stop" aria-label="停止導航">✕</button>
        <div class="guide"><svg viewBox="-12 -12 24 24" id="gArrow"><path d="M0-11L8 9 0 4.5-8 9Z" fill="#3d8bfd"/></svg>
        <div><b id="gDist">–</b><div class="sub" id="gDir"></div></div></div>
        ${R?.ok ? `<ol class="steps${S.stepsAll ? " all" : ""}" id="gSteps" data-act="steps"${R.legs.length > 2 ? " data-more" : ""}>${stepsHtml(R, T)}</ol><div class="sub sum">${routeSum(R)}</div>`
          : R ? `<div class="sub warn">${esc(R.why)}；顯示直線方向。</div>` : !S.walk ? "" : !S.pos ? `<div class="sub warn">設定你的位置後會計算路線</div>` : ""}
        ${btns ? `<div class="btns">${btns}</div>` : ""}`;
    }
    el.hidden = !it && !T;
    S.guideT = 0;
    layoutSheet();
    updateGuide();
  }
  function stepsHtml(R, T) {
    return R.legs.map((L, i) => {
      if (L.type === "walk") {
        const to = esc(L.to.kind === "goal" ? shortName(T.label || "目標") : L.to.name);
        return `<li value="${i + 1}" data-leg="${i}">${esc(L.f)}：${L.m < 1.5 ? "在 " + to + " 旁" : `步行 ${fmtM(L.m)} 到 ${to}`}</li>`;
      }
      return `<li value="${i + 1}" data-leg="${i}">${L.type === "lift" ? "搭" : "經"}${esc(L.name)}${L.up ? "上" : "落"}到 <b>${esc(L.to)}</b></li>`;
    }).join("");
  }
  function routeSum(R) {
    const st = R.legs.filter((L) => L.type === "stair").reduce((a, L) => a + L.levels, 0), lf = R.legs.filter((L) => L.type === "lift").length;
    const wall = R.legs.some((L) => L.type === "walk" && L.wall.some(Boolean));
    return `共步行 ${fmtM(R.walk_m)}${st ? ` · 樓梯 ${st} 層` : ""}${lf ? ` · 電梯 ${lf} 程` : ""}${wall ? " · 虛線＝圖上沒畫門口" : ""}`;
  }
  // the route from where you are: the arrow points 6 m ahead along it; at its stair or lift, a prompt for the next floor
  function guideRoute() {
    const dist = $("#gDist"), dir = $("#gDir"), arrow = $("#gArrow"), RN = routeNow();
    if (!dist) return;
    if (!RN || RN.li < 0) {
      dist.textContent = "–"; dir.textContent = `路線不經 ${S.floor}，按「重新計算路線」`; if (arrow) arrow.style.opacity = 0.3;
      return;
    }
    const { L, next } = RN, mpu = S.G.mpu, brg = norm360(Math.atan2(RN.ahead[0] - S.pos.x, -(RN.ahead[1] - S.pos.y)) / D2R);
    const words = S.heading != null ? relWords(norm180(brg - S.heading)) : "";
    const end = next ? `${next.name}（${next.up ? "上" : "落"} ${next.to}）` : shortName(S.target.label || "目標");
    dist.textContent = fmtM(RN.left);
    dir.textContent = (words ? "往" + words + " · " : "") + "到 " + end + (RN.off > 6 ? " · 你不在路線上" : "");
    if (arrow) { arrow.style.opacity = 1; arrow.style.transform = `rotate(${brg + S.view.r / D2R}deg)`; }
    for (const li of document.querySelectorAll("#gSteps li")) { const k = +li.dataset.leg; li.classList.toggle("now", k === RN.li); li.classList.toggle("next", k === RN.li + 1); }
    if (next) {
      const near = RN.left < 5 || Math.hypot(S.pos.x - next.at[0], S.pos.y - next.at[1]) * mpu < 5;
      if (near && !S.prompted[RN.li]) {
        S.prompted[RN.li] = true; navigator.vibrate?.(60);
        banner(`到了 ${next.name}：${next.type === "lift" ? "搭電梯" : "行樓梯"}${next.up ? "上" : "落"}到 ${next.to}，到了按「已到 ${next.to}」。`,
          [[`已到 ${next.to}`, () => takeTransfer()], ["稍後", () => banner(null)]]);
      }
    } else if (RN.left < 2 && !S.arrived) arrivedAt(S.target);
  }
  // at the target; a TestPoint not marked yet: the message offers 標記已記錄
  function arrivedAt(t) {
    S.arrived = true; navigator.vibrate?.([80, 60, 80]);
    const name = shortName(t.label || "目標");
    if (t.kind === "tp" && t.f && !doneAt(t.f, t.label))
      toast("已到達 " + name, { label: "標記已記錄", fn: () => { markTP(t.f, t.label, Date.now()); toast(name + " 已記錄", { label: "復原", fn: () => markTP(t.f, t.label, 0) }, 5000); } }, 12000);
    else toast("已到達 " + name);
  }
  function updateGuide() {
    const t = S.sel || S.target;
    if (!t) return;
    if (!S.sel && S.route?.ok && S.pos) return guideRoute();
    const line = $("#gLine"), dist = $("#gDist"), dir = $("#gDir"), arrow = $("#gArrow");
    const say = (main, more) => { if (line) line.textContent = more ? main + " · " + more : main; if (dist) dist.textContent = main; if (dir) dir.textContent = more || ""; };
    if (t.f !== S.floor) { say("目標在 " + t.f, shortName(t.label)); if (arrow) arrow.style.opacity = 0.3; return; }
    if (!S.pos) { say("先設定你的位置", ""); return; }
    const dx = t.x - S.pos.x, dy = t.y - S.pos.y, dm = S.G?.mpu ? Math.hypot(dx, dy) * S.G.mpu : null, brg = norm360(Math.atan2(dx, -dy) / D2R);
    const words = S.heading != null ? relWords(norm180(brg - S.heading)) : "";
    if (line) line.textContent = (dm != null ? "距離 " + fmtM(dm) : "") + (words ? " · 在你" + words : "");
    if (dist) dist.textContent = dm != null ? fmtM(dm) : "–";
    if (dir) dir.textContent = (words ? "往" + words + " · " : "") + shortName(t.label || "目標");
    if (arrow) { arrow.style.opacity = 1; arrow.style.transform = `rotate(${brg + S.view.r / D2R}deg)`; }
    if (S.target === t && dm != null && dm < 1.5 && !S.arrived) arrivedAt(t);
  }
  $("#card").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-act]");
    if (!b) return;
    const a = b.dataset.act, it = S.sel;
    if (a === "close") S.sel = null;
    else if (a === "stop") { S.target = null; S.route = null; banner(null); }
    else if (a === "go" && it) {
      S.target = null; S.sel = null; S.arrived = false; S.route = null; banner(null);
      // looking at another floor than the one you are on: back to yours, the route starts where you are
      const hf = S.hereF;
      let opening = null; // the drawing of your floor comes while the route is planned
      if (hf && hf !== S.floor && S.pack.catalog[hf] && store.get("pos." + S.key, {})[hf]) { opening = openFloor(hf); toast(`由你所在的 ${hf} 出發`); }
      S.target = it;
      if (!S.pos) toast("先設定你的位置，才會顯示路線、距離和方向"); else { setFollow(true); if (S.walk) await startRoute(); }
      if (opening) await opening;
    }
    else if (a === "steps") { S.stepsAll = b.classList.toggle("all"); layoutSheet(); return; }
    else if (a === "transfer") { await takeTransfer(); return; }
    else if (a === "replan") { await startRoute(); return; }
    else if (a === "here" && it) { S.sel = null; setPosition(it.x, it.y, `位置已設在 ${shortName(it.label || "這裏")}`, true); }
    else if (a === "done" && it?.kind === "tp") {
      const was = doneAt(it.f, it.label), name = shortName(it.label);
      markTP(it.f, it.label, was ? 0 : Date.now());
      navigator.vibrate?.(was ? 20 : 40);
      toast(was ? `${name} 已取消「已記錄」` : `${name} 已記錄`, { label: "復原", fn: () => markTP(it.f, it.label, was) }, 5000);
      return;
    }
    else if (a === "floor" && S.target) { await openFloor(S.target.f, true); }
    renderCard(); requestDraw();
  });

  // ---------- route (route.js; planned in a worker so the map keeps moving, on this thread if there is none) ----------
  let RW = null, rwSeq = 0, planSeq = 0;
  const rwWait = new Map(), routeOpt = () => ({ sz: !!CFG.route.sz, noStairs: !!CFG.route.noStairs });
  function routeWorker() {
    if (RW !== null) return RW;
    try {
      RW = new Worker("route.js");
      RW.onmessage = (e) => { const f = rwWait.get(e.data?.id); if (f) { rwWait.delete(e.data.id); f(e.data.r); } };
      RW.onerror = (e) => { e.preventDefault?.(); RW = false; for (const f of rwWait.values()) f(null); rwWait.clear(); };
      if (S.walk) RW.postMessage({ walk: S.walk });
    } catch (e) { RW = false; }
    return RW;
  }
  function walkToWorker() { if (S.walk && RW) RW.postMessage({ walk: S.walk }); }
  function warmRoute(f) { if (S.walk && routeWorker()) RW.postMessage({ warm: f, opt: routeOpt() }); }
  function planAsync(start, goal, opt) {
    const here = () => { try { return RayRoute.plan(S.walk, start, goal, opt); } catch (e) { return { ok: false, why: "路線計算出錯（" + (e.message || e) + "）" }; } };
    const w = routeWorker();
    if (!w) return new Promise((ok) => setTimeout(() => ok(here()), 30));
    return new Promise((ok) => { const id = ++rwSeq; rwWait.set(id, (r) => ok(r || here())); w.postMessage({ id, plan: { start, goal, opt } }); });
  }
  // a route from where you are to the target; the old one stays on screen until the new one is ready
  async function planRoute(quiet) {
    const seq = ++planSeq, T = S.target;
    S.offN = 0;
    if (!T || !S.pos || !S.walk || !window.RayRoute) { S.route = null; renderCard(); requestDraw(); return; }
    const r = await planAsync({ f: S.floor, x: S.pos.x, y: S.pos.y }, { f: T.f, x: T.x, y: T.y }, routeOpt());
    if (seq !== planSeq || S.target !== T) return;
    S.route = r; S.routeT = performance.now(); S.prompted = {};
    if (!r.ok && !quiet) toast(r.why + "；顯示直線方向。", null, 6000);
    renderCard(); requestDraw();
  }
  async function startRoute() { busy("計算路線…"); try { await planRoute(); } finally { hideBusy(); } }
  // where you are on the route: its walking part on this floor, how far along, how far off, the point 6 m ahead
  function routeNow() {
    const R = S.route;
    if (!R?.ok || !S.pos || !S.G?.mpu) return null;
    const li = R.legs.findIndex((L) => L.type === "walk" && L.f === S.floor);
    if (li < 0) return { li: -1 };
    const L = R.legs[li], pr = RayRoute.project(L.pts, S.pos.x, S.pos.y), mpu = S.G.mpu;
    return { li, L, next: R.legs[li + 1] || null, off: pr.d * mpu, left: Math.max(0, (L.len - pr.s) * mpu), pt: pr.pt, seg: pr.seg,
      ahead: RayRoute.along(L.pts, Math.min(L.len, pr.s + 6 / mpu)).pt };
  }
  // walking along the route: pull the dot a little onto it each step (the compass drifts sideways), but not when you
  // walk across it or away from it
  function pullToRoute(h) {
    const RN = routeNow();
    if (!RN?.L || RN.off > 4 || RN.off < 0.05) return;
    const a = RN.L.pts[RN.seg], b = RN.L.pts[RN.seg + 1] || a, dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
    if (!l || Math.abs((Math.sin(h) * dx - Math.cos(h) * dy) / l) < Math.cos(35 * D2R)) return;
    S.pos = { x: S.pos.x + (RN.pt[0] - S.pos.x) * 0.35, y: S.pos.y + (RN.pt[1] - S.pos.y) * 0.35 };
  }
  // far off the route for a few steps: plan again from here
  function checkRoute() {
    const RN = S.route?.ok && S.target ? routeNow() : null;
    if (!RN?.L) return;
    if (RN.off <= 8) { S.offN = 0; return; }
    if (++S.offN >= 4 && performance.now() - S.routeT > 5000) {
      S.routeT = performance.now();
      planRoute(true).then(() => { if (S.route?.ok) toast("你離開了路線，已按你現在的位置重新計算"); });
    }
  }
  // at the stair or lift: on to the next floor, your position at the same stair or lift there
  async function takeTransfer() {
    banner(null);
    const next = routeNow()?.next;
    if (!next || next.type === "walk") return;
    await openFloor(next.to, next.arrive, `位置設在 ${next.name}（${next.to}）`);
  }

  // search: names on every floor
  function searchIndex() {
    if (S.idx) return S.idx;
    const out = [];
    for (const [f, m] of Object.entries(S.pack?.catalog || {})) {
      for (const n of Object.values(m.nodes || {})) if (n.label && ["antenna", "device", "source"].includes(n.kind)) out.push({ f, kind: n.kind, id: n.id, label: n.label });
      for (const e of Object.values(m.edges || {})) if (e.label) out.push({ f, kind: "edge", id: e.id, label: e.label });
      for (const t of marksOf(m, transformOf(m))) out.push({ f, kind: t.kind, id: t.id, label: t.label });
    }
    for (const r of out) r.U = r.label.toUpperCase();
    return (S.idx = out);
  }
  function runSearch() {
    const q = $("#q").value.trim().toUpperCase(), box = $("#results");
    if (!q || !S.pack) { box.hidden = true; box.innerHTML = ""; layoutSheet(); return; }
    const terms = q.split(/\s+/), order = { antenna: 0, tp: 1, source: 2, device: 3, stair: 4, room: 5, edge: 6 };
    S.results = searchIndex().filter((r) => terms.every((t) => r.U.includes(t)))
      .sort((a, b) => (a.f === S.floor ? 0 : 1) - (b.f === S.floor ? 0 : 1) || rank(a.f) - rank(b.f) || order[a.kind] - order[b.kind] || a.label.localeCompare(b.label))
      .slice(0, 40);
    box.innerHTML = S.results.length
      ? S.results.map((r, i) => `<button data-i="${i}"><span>${esc(r.label)}</span><small>${esc(KIND[r.kind] || r.kind)} · ${esc(r.f)}${r.kind === "tp" && doneAt(r.f, r.label) ? '<b class="doneTag"> · ✓ 已記錄</b>' : ""}</small></button>`).join("")
      : `<button disabled><span>找不到「${esc($("#q").value.trim())}」</span></button>`;
    box.hidden = false;
    layoutSheet();
  }
  $("#q").addEventListener("input", runSearch);
  $("#q").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("#results button[data-i]")?.click(); } });
  $("#results").addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-i]");
    if (!b) return;
    const r = S.results[+b.dataset.i];
    $("#q").value = ""; $("#results").hidden = true; $("#q").blur();
    if (r.f !== S.floor) await openFloor(r.f);
    const it = [...S.G.nodes, ...S.G.marks, ...S.G.edges].find((x) => x.id === r.id && (x.kind === r.kind || (r.kind === "edge" && x.kind === "edge")));
    if (!it) return;
    S.sel = { ...it, f: S.floor };
    setFollow(false); centreOn(it.x, it.y, 8);
    renderCard(); requestDraw();
  });

  // layout of the fixed panels: the map's centre is half way between the top bar and the bottom sheet
  function layoutSheet() {
    const top = $("#top").getBoundingClientRect().bottom, st = $("#sheet").getBoundingClientRect().top;
    SHEET_TOP = Number.isFinite(st) && st > top ? st : H;
    const ay = (top + SHEET_TOP) / 2;
    if (Number.isFinite(ay) && Math.abs(ay - AY) > 0.5) { const d = ay - AY, v = S.view; v.cx += (Math.sin(v.r) * d) / v.z; v.cy += (Math.cos(v.r) * d) / v.z; AY = ay; }
    document.documentElement.style.setProperty("--sheetH", Math.max(0, H - SHEET_TOP) + "px");
    requestDraw();
  }
  function resize() {
    const d = DPR();
    W = innerWidth; H = innerHeight;
    cv.width = Math.round(W * d); cv.height = Math.round(H * d);
    layoutSheet(); requestDraw(); scheduleDetail();
  }
  addEventListener("resize", resize);
  addEventListener("orientationchange", () => setTimeout(resize, 250));
  if (window.ResizeObserver) new ResizeObserver(() => layoutSheet()).observe($("#sheet"));

  // menu
  function syncMenu() {
    for (const c of document.querySelectorAll("[data-layer]")) c.checked = !!CFG.layers[c.dataset.layer];
    for (const c of document.querySelectorAll("[data-route]")) c.checked = !!CFG.route[c.dataset.route];
    $("#routeNote").textContent = S.walk ? `路線資料：${Object.keys(S.walk.floors || {}).length} 層（${S.walk.built || ""}）` : "這個專案沒有路線資料：導航只顯示直線方向。";
    $("#stepLen").value = CFG.step; $("#stepVal").textContent = CFG.step.toFixed(2) + " m";
    for (const b of document.querySelectorAll("[data-sens]")) b.classList.toggle("on", b.dataset.sens === CFG.sens);
    for (const b of document.querySelectorAll("[data-src]")) b.classList.toggle("on", b.dataset.src === CFG.source);
    const ver = $("#menuVer"); if (ver) ver.textContent = "版本 " + VERSION;
    $("#menuProj").textContent = S.pack ? `${S.pack.name} · ${Object.keys(S.pack.catalog).length} 層${S.cached ? " · 已存在這部手機" : ""}` : "未開啟專案";
    const cf = S.pack && S.floor ? tpCount(S.floor) : null, ca = S.pack ? tpCount() : null;
    $("#doneNote").textContent = ca ? `已記錄：${S.floor} ${cf.done} / ${cf.n} · 全部樓層 ${ca.done} / ${ca.n}` : "未開啟專案";
    $("#doneClearFloor").textContent = `清除 ${S.floor || "這層"} 的已記錄標記`;
    $("#doneClearFloor").disabled = !cf?.done; $("#doneClearAll").disabled = !ca?.done;
  }
  // what the sensors say, while the menu is open (to check the direction on the phone)
  let senT = 0;
  function senNote() {
    const el = $("#senNote"), src = source();
    if (!el) return;
    if (!S.tracking) { el.textContent = "感應器：未開始定位"; return; }
    if (!src) { el.textContent = "感應器：收不到方向資料"; return; }
    const ios = !SEN.ios ? "" : ` · iPhone 指南針 ${SEN.cmp != null ? Math.round(SEN.cmp) + "°" + (SEN.acc > 0 ? `（±${Math.round(SEN.acc)}°）` : "") : "沒有讀數"} · `
      + (SEN.flip ? "陀螺儀轉向相反，已改正" : SEN.sense === 1 ? "陀螺儀已核對，方向主要跟陀螺儀" : SEN.sense === -1 ? "陀螺儀和指南針對不上，跟指南針" : "轉身兩三次後核對陀螺儀");
    el.textContent = `感應器：${src === "compass" ? "指南針" : "陀螺儀"}${calibrated(src) ? "（已校準）" : "（未校準）"} · 方向 ${Math.round(S.heading ?? 0)}°`
      + (SEN.tilt != null ? ` · 手機離水平 ${Math.round(SEN.tilt)}°` : "") + ios;
  }
  const openMenu = () => { syncMenu(); senNote(); clearInterval(senT); senT = setInterval(senNote, 500); $("#menu").hidden = $("#menuBack").hidden = false; };
  function closeMenu() { clearInterval(senT); $("#menu").hidden = $("#menuBack").hidden = true; }
  $("#menuBtn").onclick = openMenu;
  $("#menuClose").onclick = closeMenu;
  $("#menuBack").onclick = closeMenu;
  for (const c of document.querySelectorAll("[data-layer]")) c.onchange = () => { CFG.layers[c.dataset.layer] = c.checked ? 1 : 0; saveCfg(); requestDraw(); scheduleDetail(); };
  $("#stepLen").oninput = (e) => { CFG.step = +e.target.value; $("#stepVal").textContent = CFG.step.toFixed(2) + " m"; saveCfg(); };
  for (const b of document.querySelectorAll("[data-sens]")) b.onclick = () => { CFG.sens = b.dataset.sens; saveCfg(); syncMenu(); };
  for (const b of document.querySelectorAll("[data-src]")) b.onclick = () => { CFG.source = b.dataset.src; saveCfg(); syncMenu(); SEN.hv = null; headingChanged(); updateStat(); };
  $("#clearTrail").onclick = () => { S.trail = S.pos ? [[S.pos.x, S.pos.y]] : []; closeMenu(); requestDraw(); };
  $("#doneClearFloor").onclick = () => {
    const f = S.floor, c = tpCount(f);
    if (!c.done || !confirm(`清除 ${f} 的 ${c.done} 個「已記錄」標記？`)) return;
    delete DONE[f]; saveDone();
  };
  $("#doneClearAll").onclick = () => {
    const c = tpCount();
    if (!c.done || !confirm(`清除全部樓層的 ${c.done} 個「已記錄」標記？`)) return;
    DONE = {}; saveDone();
  };
  for (const c of document.querySelectorAll("[data-route]")) c.onchange = () => {
    CFG.route[c.dataset.route] = c.checked; saveCfg();
    if (S.target && c.dataset.route !== "snap") planRoute();
  };
  $("#file").onchange = (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) openFile(f); };
  for (const id of ["#openBtn", "#wOpen"]) $(id).onclick = () => $("#file").click();
  for (const id of ["#demoBtn", "#wDemo"]) $(id).onclick = () => openDemo();
  $("#forgetBtn").onclick = async () => {
    if (!confirm("從這部手機移除已存的專案資料（樓層、底圖、位置、TestPoint 已記錄標記和密碼）？")) return;
    try { await idbDel("pack"); } catch (e) {}
    try { for (const k of Object.keys(localStorage)) if (/^raytool-gps\.((pos|floor|off2?|here|done)\.|sitepw$)/.test(k)) localStorage.removeItem(k); } catch (e) {}
    location.reload();
  };
  // the project on the site (password)
  let siteInfo = null;
  function gotSite(info) {
    siteInfo = info;
    $("#siteBox").hidden = !info; $("#siteBtn").hidden = !info;
    $("#wOpen").classList.toggle("primary", !info);
    if (info) $("#siteNote").textContent = `第一次下載約 ${siteMB(info)} MB（建議用 Wi-Fi）。資料經過加密，只在這部手機上解密和保存。`;
    if (info && S.site && info.version !== S.site.version)
      toast(`網上有新版本的專案資料（約 ${siteMB(info)} MB）`, { label: "更新", fn: () => updateSite(info) }, 15000);
  }
  function showWelcome(closable, msg) {
    closeMenu();
    $("#wClose").hidden = !(closable && S.pack);
    $("#pwMsg").textContent = msg || "";
    $("#welcome").hidden = false;
    if (!siteInfo) getSite().then(gotSite);
  }
  // not case sensitive; spaces and dashes do not count (as gps-site-pack.cjs)
  const normPw = (s) => String(s || "").normalize("NFC").toLowerCase().replace(/[\s-]+/g, "");
  $("#siteBox").onsubmit = async (e) => {
    e.preventDefault();
    const pw = normPw($("#pw").value);
    if (!pw) { $("#pwMsg").textContent = "請輸入密碼"; return; }
    $("#pwMsg").textContent = "";
    $("#pw").blur();
    const r = await loadSite(pw, siteInfo);
    if (r === "pw") { $("#pwMsg").textContent = "密碼不正確，請再試一次。"; $("#pw").select?.(); }
    else if (r) $("#pw").value = "";
  };
  $("#wClose").onclick = () => { $("#welcome").hidden = true; };
  $("#siteBtn").onclick = async () => {
    closeMenu();
    const pw = store.get("sitepw", "");
    if (!pw || !siteInfo) return showWelcome(true);
    if (!confirm(`下載最新的專案資料（約 ${siteMB(siteInfo)} MB）？`)) return;
    const r = await loadSite(pw, siteInfo);
    if (r === "pw") showWelcome(true, "密碼已更改，請輸入新的密碼。");
  };
  $("#floor").onchange = (e) => openFloor(e.target.value, true);

  // buttons
  $("#setPos").onclick = () => { if (S.G) setMode(S.mode === "setpos" ? "" : "setpos"); };
  $("#calib").onclick = async () => {
    if (!S.G) return;
    if (S.mode === "calib") return setMode("");
    if (!S.pos) { toast("先設定你現在的位置"); return setMode("setpos"); }
    if (!S.tracking && !(await startTracking())) return;
    setMode("calib");
  };
  $("#track").onclick = () => (S.tracking ? stopTracking() : startTracking());
  $("#rotBtn").onclick = () => {
    if (S.rotMode !== "plan") return setRotMode("plan");
    if (S.heading == null) { toast("先按「開始定位」，地圖才可以跟着你的方向轉"); return; }
    setRotMode("heading");
    if (S.pos) setFollow(true);
  };
  $("#followBtn").onclick = () => {
    if (!S.pos) { toast("先設定你的位置"); return; }
    setFollow(true);
    if (S.G?.mpu && ppm() < 5) S.view.z = clampZoom(5 * S.G.mpu);
    scheduleDetail();
  };
  $("#zoomIn").onclick = () => zoomAt(W / 2, AY, 1.6);
  $("#zoomOut").onclick = () => zoomAt(W / 2, AY, 1 / 1.6);
  // keyboard (testing on a computer): ↑ one step, ← → turn
  addEventListener("keydown", (e) => {
    if (e.target.closest?.("input, select, textarea") || !S.G) return;
    if (e.key === "ArrowUp") { e.preventDefault(); onStep(true); }
    else if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); turn(e.key === "ArrowLeft" ? -10 : 10); }
  });

  // offline: a service worker keeps this page and pdf.js (sw.js)
  function registerSW() {
    if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
    navigator.serviceWorker.register("sw.js").then(() => { $("#offlineNote").textContent = "離線：這頁已可在沒有網絡時打開（專案資料存在這部手機上）。"; }).catch(() => {});
  }

  // start: the project kept on this phone, or the first screen
  (async function start() {
    resize(); syncMenu(); updateStat(); updateTrack(); setRotMode("plan"); updateHeader();
    registerSW();
    const site = getSite();
    let rec = null;
    try { rec = await idbGet("pack"); } catch (e) {}
    if (rec?.catalog) {
      try { await usePack(rec, false); site.then(gotSite); return; } catch (e) { console.warn(e); }
    }
    showWelcome(false);
    site.then(gotSite);
  })();
  window.RayGPS = { S, CFG, SEN, toWorld, toScreen, forward, parsePack, onStep, setPosition, turn, openFloor, planRoute, routeNow, takeTransfer, requestDraw, doneAt, markTP, tpCount };
})();
