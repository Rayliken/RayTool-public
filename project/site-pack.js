/* Encrypted project on the public site (user 2026-12-11: public 那個幫我直接上傳現在樓層的資料，然後像 gps 那樣加密).
   It is the pack of the phone page: scripts/integration/gps-site-pack.cjs writes gps/site.json + gps/site-*.bin (AES-256-GCM
   per 4 MiB piece, key from the password by PBKDF2-SHA256, 600 000 rounds; nothing about the project in the clear).
   檔案 › 載入網上專案（密碼）… asks for the password, downloads and decrypts the pack in this browser and opens its floors
   with the CAD drawings, as 開啟全專案 does (ProjectStudio.openPack). The decrypted project stays in this browser
   (IndexedDB "RayTool-Site"), so a reload needs no password and no download; the password itself is not kept. A newer
   pack on the site is offered as an update. Nothing is uploaded. A copy of the tool with no gps/site.json beside it (the
   repository itself) shows none of this. */
(function () {
  "use strict";
  const q = (s) => document.querySelector(s);
  const SITE = new URL("../gps/site.json", location.href);
  const fromB64 = (s) => { const raw = atob(s), out = new Uint8Array(raw.length); for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i); return out; };
  const isPDF = (b) => b && b.length > 4 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46;
  // not case sensitive; spaces and dashes do not count (as gps-site-pack.cjs and the phone page)
  const normPw = (s) => String(s || "").normalize("NFC").toLowerCase().replace(/[\s-]+/g, "");
  const MB = (n) => (n / 1048576).toFixed(1);
  let info = null, busy = false;

  // ---- the site: site.json, the key, the pieces (the same reading as project/gps/gps.js)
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
  const siteMB = (i) => Math.round(i.parts.reduce((a, p) => a + p.size, 0) / 1048576);
  // the key, or null for a wrong password (site.json carries a short known text encrypted with it)
  async function siteKey(i, pw) {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
    const key = await crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: fromB64(i.kdf.salt), iterations: i.kdf.iterations },
      base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
    try {
      const t = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(i.check.iv) }, key, fromB64(i.check.data));
      return new TextDecoder().decode(t) === "raytool-gps-site" ? key : null;
    } catch (e) { return null; }
  }
  // plain pack: "RTGS1\0", the header's length (u32 LE), the header (gzip JSON: floors, underlay pages), the CAD underlay PDF
  async function download(i, key, progress) {
    const C = i.chunk, E = C + 16, iv0 = fromB64(i.iv), total = i.size, n = Math.ceil(total / C);
    const encTotal = i.parts.reduce((a, p) => a + p.size, 0), buf = new Uint8Array(E);
    let hdr = null, pdf = null, L = -1, ci = 0, fill = 0, got = 0;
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
    for (const part of i.parts) {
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
    if (ci !== n || !hdr) throw Error("下載不完整，請再試一次。");
    const text = await new Response(new Blob([hdr]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
    const p = JSON.parse(text);
    if (p?.format !== "raytool-gps-pack/1" || !p.catalog) throw Error("專案資料的格式不對");
    if (!isPDF(pdf)) throw Error("專案資料裏沒有 CAD 底圖");
    return { name: p.name || "RayTool project", built: p.built || i.built, catalog: p.catalog, underlay: p.underlay || {}, pdf };
  }

  // ---- this browser's copy (IndexedDB): { version, built, name, catalog, underlay, pdf: Blob }
  const DB = () => new Promise((ok, no) => {
    const r = indexedDB.open("RayTool-Site", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("pack");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
  async function cacheGet() {
    try {
      const d = await DB();
      return await new Promise((ok, no) => { const r = d.transaction("pack").objectStore("pack").get("current"); r.onsuccess = () => ok(r.result || null); r.onerror = () => no(r.error); });
    } catch (e) { return null; }
  }
  async function cachePut(rec) {
    try {
      const d = await DB();
      await new Promise((ok, no) => { const tx = d.transaction("pack", "readwrite"); tx.objectStore("pack").put(rec, "current"); tx.oncomplete = ok; tx.onerror = tx.onabort = () => no(tx.error); });
      return true;
    } catch (e) { console.warn("RayTool-Site:", e); return false; }
  }

  // ---- the pack as 開啟全專案 takes it; the PDF goes in as bytes, its base64 (for 儲存全專案（含底圖）, 75 MB of text) is
  // only made when that is used
  function toB64(b) { let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); }
  function underlay(meta, pdf) {
    let b64 = null;
    const u = { file: meta.file || null, pages: meta.pages || null, building_only: !!meta.building_only };
    Object.defineProperty(u, "base64", { get: () => (b64 ??= toB64(pdf)) });
    return u;
  }
  const pack = (c, pdf) => ({ format: "raytool-project-pack/1", name: c.name, catalog: structuredClone(c.catalog), view3d: null, underlay: underlay(c.underlay || {}, pdf) });
  const hasFloors = () => Object.values(ProjectStudio.catalog()).some((m) => m?.nodes && Object.keys(m.nodes).length);
  // what was opened: the tool's message line (#projectState is the autosave time)
  const state = (t) => { if (typeof window.msg === "function") window.msg(t); };

  // ---- the password box
  const say = (t) => (q("#siteMsg").textContent = t);
  const about = () => `這個網址有一個加密的專案：全部樓層和 CAD 底圖${info ? `（${info.built}，約 ${siteMB(info)} MB）` : ""}。輸入專案密碼，在這部電腦下載及解密；之後打開不用再輸入。`;
  function show(text) {
    if (!q("#sitePanel")) return;
    q("#siteText").textContent = text || about();
    say("");
    q("#sitePanel").hidden = false;
    setTimeout(() => q("#sitePw").focus(), 0);
  }
  function hide() { if (!busy) q("#sitePanel").hidden = true; }
  function setBusy(on) { busy = on; q("#siteGo").disabled = on; q("#sitePw").disabled = on; q("#siteCancel").disabled = on; }
  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    const pw = normPw(q("#sitePw").value);
    if (!pw) return say("請輸入密碼。");
    if (!window.crypto?.subtle || typeof DecompressionStream === "undefined") return say("這個瀏覽器太舊，不能載入。請用新版的 Chrome 或 Edge。");
    setBusy(true);
    try {
      info = (await getSite()) || info;
      if (!info) return say("連不到網上的專案資料，請連上網絡再試。");
      say("檢查密碼…");
      const key = await siteKey(info, pw).catch(() => null);
      if (!key) { setBusy(false); say("密碼不正確，請再試一次。"); q("#sitePw").select(); return; }
      if (hasFloors() && !confirm("載入網上專案會取代瀏覽器裏現有的樓層（本機修改會遺失）。\n\n需要保留的話，先按「檔案 › 儲存全專案」。\n\n繼續？")) return say("沒有載入。");
      let shown = 0;
      const c = await download(info, key, (got, tot) => {
        const now = performance.now();
        if (now - shown > 150 || got === tot) { shown = now; say(`下載 ${MB(got)} / ${MB(tot)} MB…`); }
      });
      say("開啟專案…");
      await ProjectStudio.openPack(pack(c, c.pdf), c.pdf);
      q("#sitePw").value = "";
      const kept = await cachePut({ version: info.version, built: c.built, name: c.name, catalog: c.catalog, underlay: c.underlay, pdf: new Blob([c.pdf], { type: "application/pdf" }) });
      setBusy(false);
      hide();
      q("#siteNote").hidden = true;
      state(`已載入網上專案（${c.built}）` + (kept ? "" : " · 這個瀏覽器不能保存副本，下次要再輸入密碼"));
    } catch (x) {
      say(x.message || String(x));
    } finally {
      setBusy(false);
    }
  }

  // ---- start: after the tool has restored this browser's work (index.html)
  async function attach(c, pdf) {
    await loadCADUnderlay(underlay(c.underlay || {}, pdf), pdf);
    await openReviewFloor(M.meta.floor);
  }
  function note(i) {
    q("#siteNoteText").textContent = `網上有新版本的專案資料（${i.built}）`;
    q("#siteNote").hidden = false;
  }
  async function start() {
    if (!q("#sitePanel")) return;
    const [cache, site] = await Promise.all([cacheGet(), getSite()]);
    info = site;
    if (info) q("#siteOpen").hidden = false;
    if (cache?.pdf && cache.catalog) {
      try {
        const pdf = new Uint8Array(await cache.pdf.arrayBuffer());
        if (!isPDF(pdf)) throw Error("the kept CAD drawings cannot be read");
        if (!hasFloors()) {
          // e.g. after 放棄本機修改: the project as it came from the site
          await ProjectStudio.openPack(pack(cache, pdf), pdf);
          state(`已開啟網上專案（${cache.built}，本機副本）`);
        } else if (!window.RFCADUnderlay?.base64 && M.meta.cad_pdf_registration?.bundle_source_file === cache.underlay?.file) {
          // this browser's own work on the project's floors: its drawings come from the kept copy
          await attach(cache, pdf);
        }
        q("#siteOpen").hidden = false;
      } catch (e) {
        console.warn("RayTool-Site:", e);
      }
      if (info && info.version !== cache.version) note(info);
      return;
    }
    if (info && !hasFloors()) show();
  }

  if (q("#sitePanel")) {
    q("#siteForm").onsubmit = submit;
    q("#siteCancel").onclick = hide;
    q("#sitePanel").addEventListener("keydown", (e) => { if (e.key === "Escape") hide(); });
    q("#siteOpen").onclick = () => { q(".fileMenu")?.removeAttribute("open"); show(); };
    q("#siteUpdate").onclick = () => {
      q("#siteNote").hidden = true;
      show(`網上有新版本的專案資料${info ? `（${info.built}）` : ""}。輸入專案密碼更新：瀏覽器裏的樓層會換成新版本；本機修改需要保留的話，先按「檔案 › 儲存全專案」。`);
    };
    q("#siteLater").onclick = () => (q("#siteNote").hidden = true);
  }
  window.RFSitePack = { start, show };
})();
