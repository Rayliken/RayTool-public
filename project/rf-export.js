/* One-sheet vector exports. The original PDF is embedded, never rasterized. */
function completeSheetBounds() {
  if (window.RFCADUnderlay?.building_only && M.meta.cad_background_mode === 'clean' && !M.meta.reference_only && M.meta.coordinate_transform) {
    const t=M.meta.coordinate_transform, k=t.canvas_per_mm, w=(t.hi[0]-t.lo[0])*k, h=(t.hi[1]-t.lo[1])*k, pad=Math.max(w,h)*0.03;
    const x=Math.min(0,100-pad), y=Math.min(0,100-pad);
    return [x,y,Math.max(PAGE.w,100+w+pad)-x,Math.max(PAGE.h,100+h+pad)-y];
  }
  const points = [
    [0, 0],
    [PAGE.w, PAGE.h],
  ];
  if (pdfPage && VIS.background) {
    const v = pdfPage.getViewport({ scale: 1 }),
      f = M.meta.cad_pdf_registration?.pdf_to_canvas || [1, 0, 0, 1, 0, 0];
    for (const [x, y] of [
      [0, 0],
      [v.width, 0],
      [0, v.height],
      [v.width, v.height],
    ])
      points.push([f[0] * x + f[2] * y + f[4], f[1] * x + f[3] * y + f[5]]);
  }
  const x = Math.min(...points.map((p) => p[0])),
    y = Math.min(...points.map((p) => p[1]));
  return [
    x,
    y,
    Math.max(...points.map((p) => p[0])) - x,
    Math.max(...points.map((p) => p[1])) - y,
  ];
}
function fitCompleteSheet() {
  const [x, y, w, h] = completeSheetBounds(),
    stage = $("#stage"),
    z = Math.min((stage.clientWidth - 48) / w, (stage.clientHeight - 80) / h);
  view = {
    z,
    x: (stage.clientWidth - w * z) / 2 - x * z,
    y: 48 + (stage.clientHeight - 80 - h * z) / 2 - y * z,
  };
  applyView();
}
// Print sheet (window.LAYOUT_PRINT = { fit: true }; user 2026-12-03: 每層加上樓層的大標誌，字再放大一點): the sheet holds
// the floor's own drawing (cables, symbols, labels) instead of the whole CAD sheet, so it fills the paper and everything
// prints larger without coming closer together; a header band above it carries the floor name in large letters and the
// legend (moved there, so it covers nothing). The CAD underlay is clipped to the sheet as before.
function printBounds(root) {
  const holder = document.createElement("div");
  holder.style.cssText = "position:fixed;left:-100000px;visibility:hidden";
  const copy = document.importNode(root, true);
  holder.append(copy);
  document.body.append(holder);
  const lgCopy = copy.querySelector('[data-layer="legend"]');
  const lb = lgCopy ? RFLabels.bounds(copy, lgCopy) : null;
  lgCopy?.remove();
  const b = copy.getBBox();
  holder.remove();
  const pad = Math.max(b.width, b.height) * 0.015,
    lw = lb ? lb[2] - lb[0] : 0, lh = lb ? lb[3] - lb[1] : 0,
    head = Math.max(lh, b.width * 0.045) + pad,
    box = [b.x - pad, b.y - pad - head, b.width + 2 * pad, b.height + 2 * pad + head];
  const NS = "http://www.w3.org/2000/svg", doc = root.ownerDocument;
  // white header band (over the CAD underlay), the floor name, the legend at its right
  const band = doc.createElementNS(NS, "rect");
  for (const [k, v] of Object.entries({ x: box[0], y: box[1], width: box[2], height: head + pad * 0.5, fill: "white" })) band.setAttribute(k, v);
  root.append(band);
  const fs = head * 0.62, title = doc.createElementNS(NS, "text");
  for (const [k, v] of Object.entries({ x: box[0] + pad, y: box[1] + pad * 0.4 + head * 0.72, "font-size": fs, "font-weight": "700", fill: "#111", "data-print-title": "true" })) title.setAttribute(k, v);
  title.textContent = M.meta.floor || "";
  root.append(title);
  const lg = root.querySelector('[data-layer="legend"]');
  if (lg && lb) {
    const dx = box[0] + box[2] - pad - lw - lb[0], dy = box[1] + pad * 0.4 + (head - lh) / 2 - lb[1];
    lg.setAttribute("transform", `translate(${dx} ${dy}) ` + (lg.getAttribute("transform") || ""));
    root.append(lg);
  }
  return box;
}
function drawingBounds(root, base) {
  const holder = document.createElement("div");
  holder.style.cssText = "position:fixed;left:-100000px;visibility:hidden";
  const copy = document.importNode(root, true);
  holder.append(copy);
  document.body.append(holder);
  const b = copy.getBBox();
  holder.remove();
  const x = Math.min(base[0], b.x - 12),
    y = Math.min(base[1], b.y - 12),
    right = Math.max(base[0] + base[2], b.x + b.width + 12),
    bottom = Math.max(base[1] + base[3], b.y + b.height + 12);
  return [x, y, right - x, bottom - y];
}
// Vector PDF implementation is loaded below.
function multiply(a, b) {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}
function cleanPDFSVG(s) {
  const root = new DOMParser().parseFromString(
    s,
    "image/svg+xml",
  ).documentElement;
  root.querySelectorAll("[data-editor-overlay]").forEach((e) => e.remove());
  // jsPDF standard fonts are WinAnsi only: arrows and maths signs otherwise print as "!'" etc.
  const PDF_TEXT = { "→": "->", "←": "<-", "↔": "<->", "⇒": "=>", "≥": ">=", "≤": "<=", "−": "-", "≈": "~", "Ω": "ohm" };
  const walker = root.ownerDocument.createTreeWalker(root, 4);
  for (let n = walker.nextNode(); n; n = walker.nextNode())
    if (/[→←↔⇒≥≤−≈Ω]/.test(n.nodeValue)) n.nodeValue = n.nodeValue.replace(/[→←↔⇒≥≤−≈Ω]/g, (c) => PDF_TEXT[c]);
  for (const t of root.querySelectorAll("text")) {
    t.setAttribute("stroke", "none");
    t.removeAttribute("stroke-width");
  }
  // one embedded font for all PDF text (Chinese room names otherwise print as WinAnsi garbage, Latin as Times)
  if (window.RFPdfFonts) for (const t of [root, ...root.querySelectorAll("[font-family]")]) t.setAttribute("font-family", "NotoSansTC");
  return root;
}
// Noto Sans TC subset (vendor/fonts), loaded on the first PDF export only
let pdfFontsLoading = null;
function loadPdfFonts() {
  return (pdfFontsLoading ??= new Promise((resolve) => {
    if (window.RFPdfFonts) return resolve(true);
    const s = document.createElement("script");
    s.src = "vendor/fonts/noto-sans-tc-subset.js";
    s.onload = () => resolve(!!window.RFPdfFonts);
    s.onerror = () => resolve(false);
    document.head.append(s);
  }));
}
function registerPdfFonts(doc) {
  if (!window.RFPdfFonts) return;
  doc.addFileToVFS("NotoSansTC-Regular.ttf", window.RFPdfFonts.regular);
  doc.addFont("NotoSansTC-Regular.ttf", "NotoSansTC", "normal");
  doc.addFileToVFS("NotoSansTC-Bold.ttf", window.RFPdfFonts.bold);
  doc.addFont("NotoSansTC-Bold.ttf", "NotoSansTC", "bold");
}
async function svgPage(root, W, H, paper = "a0", viewport = null, footer = "") {
  if (await loadPdfFonts()) root.querySelectorAll?.("text").forEach((t) => t.setAttribute("font-family", "NotoSansTC"));
  const JP = jspdf.jsPDF,
    box = viewport || [0, 0, W, H],
    landscape = box[2] >= box[3],
    naturalScale = Math.min(1, 14000 / Math.max(box[2], box[3])),
    format =
      paper === "auto"
        ? [box[2] * naturalScale + 36, box[3] * naturalScale + 52]
        : paper,
    doc = new JP({
      orientation: landscape ? "landscape" : "portrait",
      unit: "pt",
      format,
      compress: true,
    }),
    pw = doc.internal.pageSize.getWidth(),
    ph = doc.internal.pageSize.getHeight(),
    margin = 18,
    footerH = footer ? 16 : 0,
    scale = Math.min(
      (pw - 2 * margin) / box[2],
      (ph - 2 * margin - footerH) / box[3],
    ),
    x = (pw - box[2] * scale) / 2,
    y = (ph - footerH - box[3] * scale) / 2;
  registerPdfFonts(doc);
  root = root.cloneNode(true);
  if (window.RFPdfFonts) root.setAttribute("font-family", "NotoSansTC");
  root.setAttribute("viewBox", box.join(" "));
  root.setAttribute("width", box[2]);
  root.setAttribute("height", box[3]);
  root.setAttribute("preserveAspectRatio", "xMinYMin meet");
  const ns = "http://www.w3.org/2000/svg",
    defs = document.createElementNS(ns, "defs"),
    clip = document.createElementNS(ns, "clipPath"),
    rect = document.createElementNS(ns, "rect"),
    group = document.createElementNS(ns, "g");
  clip.id = "sheetViewportClip";
  for (const [key, value] of Object.entries({
    x: box[0],
    y: box[1],
    width: box[2],
    height: box[3],
  }))
    rect.setAttribute(key, value);
  clip.append(rect);
  defs.append(clip);
  while (root.firstChild) group.append(root.firstChild);
  group.setAttribute("clip-path", "url(#sheetViewportClip)");
  root.append(defs, group);
  await doc.svg(root, { x, y, width: box[2] * scale, height: box[3] * scale });
  if (footer) {
    doc.setFontSize(8);
    doc.setTextColor(70, 80, 90);
    doc.text(footer, margin, ph - 12);
  }
  return {
    doc,
    bytes: doc.output("arraybuffer"),
    width: pw,
    height: ph,
    scale,
    x,
    y,
  };
}
let exportPdfSourceBytes=null, exportPdfSourceDoc=null;
async function activePdfSource(){if(exportPdfSourceBytes!==ACTIVE_PDF_BYTES){exportPdfSourceBytes=ACTIVE_PDF_BYTES;exportPdfSourceDoc=PDFLib.PDFDocument.load(ACTIVE_PDF_BYTES);}return exportPdfSourceDoc;}
async function exportLayoutPDFDrawing() {
  if(typeof syncLinkedSourcePowers==='function')syncLinkedSourcePowers();
  try {
    msg("Preparing vector layout PDF…");
    const l = visibleLayoutScene(),
      root = cleanPDFSVG(l.svg),
      box = window.LAYOUT_PRINT?.fit ? printBounds(root) : drawingBounds(root, completeSheetBounds()),
      r = await svgPage(root, l.width, l.height, "a0", box);
    let bytes = r.bytes;
    if (VIS.background && pdfPage && ACTIVE_PDF_BYTES) {
      const P = PDFLib,
        out = await P.PDFDocument.create(),
        source = await activePdfSource(),
        sourcePage = source.getPage(pageNum - 1),
        media = sourcePage.getMediaBox(),
        bg = await out.embedPage(
          sourcePage,
          {
            left: media.x,
            bottom: media.y,
            right: media.x + media.width,
            top: media.y + media.height,
          },
          [1, 0, 0, 1, 0, 0],
        ),
        overlay = await out.embedPdf(r.bytes),
        page = out.addPage([r.width, r.height]),
        frame = M.meta.cad_pdf_registration?.pdf_to_canvas || [
          1, 0, 0, 1, 0, 0,
        ],
        world2pdf = [
          r.scale,
          0,
          0,
          -r.scale,
          r.x - box[0] * r.scale,
          r.height - r.y + box[1] * r.scale,
        ],
        matrix = multiply(
          multiply(world2pdf, frame),
          pdfPage.getViewport({ scale: 1 }).transform,
        ),
        name = page.node.newXObject("CAD", bg.ref);
      page.pushOperators(
        P.pushGraphicsState(),
        P.rectangle(
          r.x,
          r.height - r.y - box[3] * r.scale,
          box[2] * r.scale,
          box[3] * r.scale,
        ),
        P.clip(),
        P.endPath(),
        P.concatTransformationMatrix(...matrix),
        P.setGraphicsState(
          page.node.newExtGState(
            "UnderlayOpacity",
            out.context.obj({
              Type: "ExtGState",
              ca: M.meta.background_opacity ?? 1,
              CA: M.meta.background_opacity ?? 1,
            }),
          ),
        ),
        P.drawObject(name),
        P.popGraphicsState(),
      );
      page.drawPage(overlay[0], {
        x: 0,
        y: 0,
        width: r.width,
        height: r.height,
      });
      out.setTitle((M.meta.floor || "RF") + " RF Layout");
      bytes = await out.save();
    }
    const today = new Date();
    const date = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, "0"), String(today.getDate()).padStart(2, "0")].join("");
    dl(new Blob([bytes], { type: "application/pdf" }), `${M.meta.floor} layout ${date}.pdf`);
    msg("Layout PDF saved — visible layers only, vector graphics");
  } catch (e) {
    msg("PDF export failed: " + e.message);
    console.error(e);
  }
}
async function exportLinePDFDrawing() {
  if(typeof syncLinkedSourcePowers==='function')syncLinkedSourcePowers();
  try {
    const t = buildToolTopology(),
      root = cleanPDFSVG(t.svg),
      box = drawingBounds(root, [0, 0, t.width, t.height]);
    msg("Preparing complete line diagram…");
    const r = await svgPage(
      root,
      t.width,
      t.height,
      "auto",
      box,
      (M.meta.floor || "") + " LINE DIAGRAM",
    );
    dl(
      new Blob([r.bytes], { type: "application/pdf" }),
      fname("Line Diagram", "pdf"),
    );
    msg("Line diagram saved — one complete vector PDF");
  } catch (e) {
    msg("PDF export failed: " + e.message);
    console.error(e);
  }
}

// Line diagram on A3 sheets (user 2026-11-25: 適合 A3 打印，一個樓層可以適當分割，切成兩頁三頁這樣): the floor's diagram goes
// on 1 to 3 A3 sheets (a 4th only when 3 still print the labels too small, e.g. L4 with four large groups). A cut
// never goes through text or a symbol: between groups (nothing crosses), or between two rows
// of one large group, where at most 4 cables cross; those get a "→ sheet N" mark on both sides (user 2026-11-26).
// The split giving the largest print scale wins (each further sheet must gain at least 25%).
const A3_ITEMS = "text,path,circle,polygon,polyline,line,rect";
function lineA3Plan(root, maxSheets, enough = Infinity) {
    const holder = document.createElement("div");
    holder.style.cssText = "position:fixed;left:-100000px;visibility:hidden";
    const copy = document.importNode(root, true); holder.append(copy); document.body.append(holder);
    const content = [], wires = [], index = [], wireEls = new Map();
    for (const [k, el] of [...copy.querySelectorAll(A3_ITEMS)].entries()) {
      // (white symbol boxes are content; only the page background and the frames are not)
      if (el.closest("defs") || (el.tagName === "rect" && !el.closest("[data-node-id]") && (el.getAttribute("fill") === "white" || el.getAttribute("stroke-dasharray") || el.getAttribute("fill") === "none"))) continue;
      // cables: kept as their straight runs, which a cut may cross
      if (el.tagName === "path" && el.parentNode.hasAttribute?.("data-edge-id")) {
        const p = (el.getAttribute("d").match(/-?[\d.]+(?:e-?\d+)?[ ,]-?[\d.]+(?:e-?\d+)?/g) || []).map((v) => v.split(/[ ,]/).map(Number));
        const seg = [];
        for (let i = 1; i < p.length; i++) seg.push([p[i - 1][0], p[i - 1][1], p[i][0], p[i][1]]);
        wires.push(...seg);
        wireEls.set(k, seg);
        continue;
      }
      // measured with the element's own transform: a label moved off its place (translate) is cut where it is drawn,
      // not where it started (user 2026-11-26: 字有些會顯示不全)
      try { const q = el.getBBox(); if (q.width || q.height) { content.push(RFLabels.bounds(copy, el)); index.push(k); } } catch (e) {}
    }
    // the groups (dashed frames): a cut through a group must leave a real part of it (20%) on each side
    const frames = [...copy.querySelectorAll("rect[stroke-dasharray]")].filter((r) => !r.closest("[data-node-id],[data-edge-id]")).map((r) => { const q = r.getBBox(); return [q.x, q.y, q.x + q.width, q.y + q.height]; });
    holder.remove();
    const frameOf = content.map((q) => frames.findIndex((f) => (q[0] + q[2]) / 2 >= f[0] && (q[0] + q[2]) / 2 <= f[2] && (q[1] + q[3]) / 2 >= f[1] && (q[1] + q[3]) / 2 <= f[3]));
    const frameSize = frames.map((_, i) => frameOf.filter((v) => v === i).length);
    const fair = (items, axis, c) => {
      const n = new Map();
      for (const q of items) { const f = frameOf[content.indexOf(q)]; if (f < 0) continue; const side = (axis ? q[1] + q[3] : q[0] + q[2]) / 2 <= c ? 0 : 1; const v = n.get(f) || [0, 0]; v[side]++; n.set(f, v); }
      return [...n].every(([f, v]) => !v[0] || !v[1] || Math.min(...v) >= 0.2 * frameSize[f]);
    };
    const pad = 30, PW = 1190.55 - 36, PH = 841.89 - 52;
    const bbox = (bs, rg) => [Math.max(rg[0], Math.min(...bs.map((q) => q[0])) - pad), Math.max(rg[1], Math.min(...bs.map((q) => q[1])) - pad), Math.min(rg[2], Math.max(...bs.map((q) => q[2])) + pad), Math.min(rg[3], Math.max(...bs.map((q) => q[3])) + pad)];
    // print scale of one part on an A3 sheet (landscape or portrait, whichever fits better)
    const fit = (b) => { const w = b[2] - b[0], h = b[3] - b[1]; return Math.max(Math.min(PW / w, PH / h), Math.min(PH / w, PW / h)); };
    // cables of a region crossing the line at c
    const crossing = (rg, axis, c) => wires.filter((w) => (axis ? Math.min(w[1], w[3]) < c && Math.max(w[1], w[3]) > c && w[0] > rg[0] && w[0] < rg[2] : Math.min(w[0], w[2]) < c && Math.max(w[0], w[2]) > c && w[1] > rg[1] && w[1] < rg[3])).length;
    // cut positions along one axis where no text or symbol crosses (between groups, or between two rows) and at most 4
    // cables cross
    const gaps = (items, axis, rg) => {
      const iv = items.map((q) => (axis ? [q[1], q[3]] : [q[0], q[2]])).sort((u, v) => u[0] - v[0]), out = [];
      let end = iv[0][1];
      for (const [s0, s1] of iv.slice(1)) {
        if (s0 > end + 5) { const c = (end + s0) / 2, n = crossing(rg, axis, c); if (n <= 4 && (!n || fair(items, axis, c))) out.push({ c, n }); }
        end = Math.max(end, s1);
      }
      return out;
    };
    // the best way to put these items on k sheets: one sheet, or cut once (across or along) and share the sheets out
    // between the two sides, which may be cut again the other way. Every sheet must carry a real part of the diagram
    // (at least 15% of what is drawn): the title alone is not a sheet. A cut that crosses cables counts 12% less per cable.
    const minPart = content.length * 0.15, memo = new Map();
    const plan = (items, k, rg) => {
      const key = k + ':' + rg.join(',');
      if (memo.has(key)) return memo.get(key);
      let best = items.length >= minPart ? { parts: [bbox(items, rg)] } : null;
      if (best) best.scale = best.score = fit(best.parts[0]);
      if (k >= 2) for (const axis of [0, 1]) for (const { c, n } of gaps(items, axis, rg)) {
        const mid = (q) => (axis ? q[1] + q[3] : q[0] + q[2]) / 2;
        const lo = items.filter((q) => mid(q) <= c), hi = items.filter((q) => mid(q) > c);
        const rlo = axis ? [rg[0], rg[1], rg[2], c] : [rg[0], rg[1], c, rg[3]], rhi = axis ? [rg[0], c, rg[2], rg[3]] : [c, rg[1], rg[2], rg[3]];
        for (let k1 = 1; k1 < k; k1++) {
          const p = plan(lo, k1, rlo), q = plan(hi, k - k1, rhi);
          if (!p || !q) continue;
          const sc = Math.min(p.scale, q.scale), score = Math.min(p.score, q.score) * (1 - 0.12 * n);
          if (!best || score > best.score) best = { parts: [...p.parts, ...q.parts], scale: sc, score };
        }
      }
      memo.set(key, best);
      return best;
    };
    const all = [-1e9, -1e9, 1e9, 1e9];
    // a further sheet only while the print is still too small (scale below `enough`), for at least 25% larger print
    let best = plan(content, 1, all);
    for (let k = 2; k <= maxSheets && best.scale < enough; k++) { const p = plan(content, k, all); if (p && p.scale > best.scale * 1.25) best = p; }
    // which sheet each text and symbol is printed on (each sheet hides what belongs to another one)
    const at = (q, b) => (q[0] + q[2]) / 2 >= b[0] && (q[0] + q[2]) / 2 <= b[2] && (q[1] + q[3]) / 2 >= b[1] && (q[1] + q[3]) / 2 <= b[3];
    best.owner = new Map(index.map((k, i) => [k, best.parts.findIndex((b) => at(content[i], b))]));
    // a cable is printed on the sheets it runs through
    const meets = (w, b) => Math.max(w[0], w[2]) >= b[0] && Math.min(w[0], w[2]) <= b[2] && Math.max(w[1], w[3]) >= b[1] && Math.min(w[1], w[3]) <= b[3];
    best.wireSheets = new Map([...wireEls].map(([k, seg]) => [k, best.parts.map((b, i) => seg.some((w) => meets(w, b)) ? i : -1).filter((i) => i >= 0)]));
    // "→ sheet N" where a cable leaves a sheet for another one
    const inside = (b, x, y) => x >= b[0] - 0.5 && x <= b[2] + 0.5 && y >= b[1] - 0.5 && y <= b[3] + 0.5;
    best.marks = best.parts.map(() => []);
    for (const w of wires)
      best.parts.forEach((b, i) => {
        for (const [ax, ay, bx, by] of [[w[0], w[1], w[2], w[3]], [w[2], w[3], w[0], w[1]]]) {
          if (!inside(b, ax, ay) || inside(b, bx, by)) continue;
          const j = best.parts.findIndex((q, k) => k !== i && inside(q, bx, by));
          if (j < 0) continue;
          // where the run meets the sheet's edge
          const t = Math.min(...[bx < b[0] ? (b[0] - ax) / (bx - ax) : bx > b[2] ? (b[2] - ax) / (bx - ax) : 1, by < b[1] ? (b[1] - ay) / (by - ay) : by > b[3] ? (b[3] - ay) / (by - ay) : 1]);
          best.marks[i].push({ x: ax + (bx - ax) * t, y: ay + (by - ay) * t, dx: Math.sign(bx - ax), dy: Math.sign(by - ay), to: j + 1 });
        }
      });
    return best;
}
// labels are drawn larger for the print when the sheets allow (about 5 pt on paper; label size 9 to 14, so the symbols
// stay in proportion): the layout and the split are planned again with each label size tried
async function exportLinePDFA3Drawing(maxSheets = 4, targetPt = 5) {
  if(typeof syncLinkedSourcePowers==='function')syncLinkedSourcePowers();
  const font0 = UI.font;
  try {
    msg("Preparing A3 line diagram…");
    // the layout is spaced for its labels (rf-line.js), so a larger label size also spreads the drawing: the print size
    // is found in a few passes from the normal size 9 (label text is 10/9 of the label size)
    // "enough": the print scale at which this label size, raised as far as 14 if need be, gives about targetPt (the
    // drawing grows with its labels, so text grows about as the 0.8th power of the label size). Sheets are only added
    // while a plan is not enough; between plans, fewer sheets win once they are enough.
    const enough = () => targetPt / Math.pow(14 / UI.font, 0.8) / ((UI.font * 10) / 9);
    const better = (p, q) => {
      const e = enough(), pe = p.scale >= e, qe = q.scale >= e;
      if (pe !== qe) return pe;
      if (pe && p.parts.length !== q.parts.length) return p.parts.length < q.parts.length;
      return p.scale > q.scale * 1.02;
    };
    UI.font = 9;
    window.LINE_SHELF_W = null;
    let t = buildToolTopology(), root = cleanPDFSVG(t.svg), best = lineA3Plan(root, maxSheets, enough());
    // the groups' arrangement: a few shelf widths (one, two, three groups side by side) are tried and the best kept
    const ws = t.frames.map((f) => f.right - f.left).sort((a, b) => b - a);
    let chosenW = null;
    for (const W of [ws[0] + 90, ws[0] + ws[1] + 130, ws[0] + ws[1] + ws[2] + 170].filter(Number.isFinite)) {
      window.LINE_SHELF_W = W;
      const t2 = buildToolTopology(), r2 = cleanPDFSVG(t2.svg), b2 = lineA3Plan(r2, maxSheets, enough());
      if (better(b2, best)) { t = t2; root = r2; best = b2; chosenW = W; }
    }
    window.LINE_SHELF_W = chosenW;
    // then the label size for about targetPt (9 to 14) with that number of sheets; one sheet more (from size 9 again)
    // only if the largest size still prints below 85% of targetPt
    let k = best.parts.length;
    for (;;) {
      for (let pass = 0; pass < 3; pass++) {
        const pt = (UI.font * 10 / 9) * best.scale, F = Math.min(14, Math.max(9, UI.font * targetPt / pt));
        if (Math.abs(F - UI.font) < 0.4) break;
        UI.font = F; t = buildToolTopology(); root = cleanPDFSVG(t.svg); best = lineA3Plan(root, k);
      }
      if ((UI.font * 10 / 9) * best.scale >= targetPt * 0.85 || k >= maxSheets) break;
      k++; UI.font = 9; t = buildToolTopology(); root = cleanPDFSVG(t.svg); best = lineA3Plan(root, k);
    }
    const P = PDFLib, out = await P.PDFDocument.create(), floor = M.meta.floor || "", n = best.parts.length;
    const fs = (UI.font * 10) / 9;
    for (const [i, b] of best.parts.entries()) {
      // what belongs to another sheet is hidden; a cable cut by the sheet's edge runs on into a narrow band outside it,
      // where "↓ sheet N" says where it goes on
      const sheet = root.cloneNode(true), q = [...b];
      for (const [k, el] of [...sheet.querySelectorAll(A3_ITEMS)].entries())
        if ((best.owner.has(k) && best.owner.get(k) !== i) || (best.wireSheets.has(k) && !best.wireSheets.get(k).includes(i))) el.remove();
      // the dashed group frames are left out of the print: a group cut over two sheets would show stray frame edges
      sheet.querySelectorAll('rect[stroke-dasharray]').forEach((r) => !r.closest("[data-node-id],[data-edge-id]") && r.remove());
      for (const k of best.marks[i]) {
        const g = sheet.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "text");
        const x = k.dx > 0 ? b[2] + 4 : k.dx < 0 ? b[0] - 4 : k.x + 4, y = k.dy > 0 ? b[3] + 1.1 * fs : k.dy < 0 ? b[1] - 0.5 * fs : k.y - 3;
        g.setAttribute("x", x); g.setAttribute("y", y); g.setAttribute("font-size", fs); g.setAttribute("fill", "#c2410c");
        g.setAttribute("text-anchor", k.dx < 0 ? "end" : "start"); g.setAttribute("data-sheet-link", k.to);
        g.textContent = "cont. sheet " + k.to;
        sheet.append(g);
        if (k.dy > 0) q[3] = Math.max(q[3], b[3] + 1.6 * fs);
        if (k.dy < 0) q[1] = Math.min(q[1], b[1] - 1.6 * fs);
        if (k.dx > 0) q[2] = Math.max(q[2], b[2] + 6 * fs);
        if (k.dx < 0) q[0] = Math.min(q[0], b[0] - 6 * fs);
      }
      const pg = await svgPage(sheet, t.width, t.height, "a3", [q[0], q[1], q[2] - q[0], q[3] - q[1]], n > 1 ? `${floor} LINE DIAGRAM   ·   sheet ${i + 1} / ${n}` : `${floor} LINE DIAGRAM`);
      const src = await P.PDFDocument.load(pg.bytes), [p] = await out.copyPages(src, [0]);
      out.addPage(p);
    }
    const bytes = await out.save();
    dl(new Blob([bytes], { type: "application/pdf" }), fname("Line Diagram A3", "pdf"));
    msg(`Line diagram saved — ${n} A3 sheet(s), print scale ${best.scale.toFixed(3)}`);
    return { sheets: n, scale: best.scale, label_size: UI.font };
  } catch (e) {
    msg("PDF export failed: " + e.message);
    console.error(e);
  } finally {
    window.LINE_SHELF_W = null;
    if (UI.font !== font0) { UI.font = font0; saveViewSettings(); }
  }
}
async function exportLinePDFA3() { return withoutRxMarks(exportLinePDFA3Drawing); }

// user 2026-11-18: delivered Layout / Line Diagram PDFs carry no "below -85 dBm" marks (RX circles, TestPoint red frames);
// the on-screen switch is left as it was
async function withoutRxMarks(fn) {
  const was = VIS.rxWarnings;
  VIS.rxWarnings = 0; SCENE_KEY = "";
  try { return await fn(); } finally { VIS.rxWarnings = was; SCENE_KEY = ""; draw(); }
}
async function exportLayoutPDF() { return withoutRxMarks(exportLayoutPDFDrawing); }
async function exportLinePDF() { return withoutRxMarks(exportLinePDFDrawing); }
