/* Conventional RF single-line diagrams. Rendering never rewires the project. */
(function (host) {
  "use strict";
  const C =
    host.RFCore ||
    (typeof require === "function" ? require("./rf-core.js") : null);
  const esc = (v) =>
    String(v ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&apos;",
        })[c],
    );
  function signature(m) {
    return JSON.stringify([
      Object.values(m.nodes)
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((n) => [
          n.id,
          n.kind,
          n.dev || "",
          Object.entries(n.ports || {}).sort((a, b) =>
            a[0].localeCompare(b[0]),
          ),
        ]),
      Object.values(m.edges)
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((e) => [e.id, e.a, e.b]),
    ]);
  }
  function text(x, y, lines, opts = {}) {
    if (!lines.length) return "";
    const size = opts.size || 11,
      anchor = opts.anchor || "middle";
    return `<text x="${x}" y="${y}" font-size="${size}" fill="${opts.color || "#153b71"}" text-anchor="${anchor}" ${opts.attrs || ""}>${lines.map((s, i) => `<tspan x="${x}" dy="${i ? size * 1.25 : 0}">${esc(s)}</tspan>`).join("")}</text>`;
  }
  function path(points, attrs = "") {
    return `<path d="M ${points.map((p) => p.join(" ")).join(" L ")}" fill="none" ${attrs}/>`;
  }
  function labels(m, n) {
    return C.labels(m, n).filter(Boolean);
  }
  function shortName(n) {
    const s = n.label || n.id;
    return s.replace(/^PRJ-RS-[A-Z0-9>]+-[HL]-/, "");
  }
  function lengthText(m, e) {
    const l = C.lengthInfo(m, e);
    return l.value == null ? "LENGTH ?" : l.value.toFixed(0) + " m";
  }
  // H and L names of the same item on one line: PRJ-RS-B2-H-ANT-A042 + PRJ-RS-B2-L-ANT-A042 -> PRJ-RS-B2-[H/L]-ANT-A042
  // (user 2026-11-26: line diagram 不重要的信息都不要顯示)
  function hl(names) {
    const out = [],
      seen = new Map();
    for (const s of names) {
      const q = String(s).match(/^(PRJ-RS-[A-Z0-9>]+)-([HL])-(.+)$/);
      if (!q) {
        out.push(s);
        continue;
      }
      const k = q[1] + "|" + q[3];
      if (seen.has(k)) out[seen.get(k)] = `${q[1]}-[H/L]-${q[3]}`;
      else {
        seen.set(k, out.length);
        out.push(s);
      }
    }
    return out;
  }
  // feed captions without the working notes ("Link 68 (arrival)", "feed port pending", "(S1)")
  function cleanFeed(s) {
    return String(s || "")
      .replace(/\s*·\s*[A-Z0-9]+ Link \d+/g, "")
      .replace(/\s*\((?:arrival|reference)\)/gi, "")
      .replace(/\s*feed port pending/gi, "")
      .replace(/\s*\(S\d+\)/g, "")
      .trim();
  }
  // text width estimate (Arial capitals and digits), used to reserve room for the labels before anything is drawn
  // half height of a device box: 3-way (and more) splitters are taller, so their outputs are 20 apart
  const halfH = (n) => (/^SPL[3-9]/.test(n?.dev || "") ? 25 : 17);
  const textWidth = (lines, size) =>
    Math.max(0, ...lines.map((s) => String(s).length * size * 0.62));
  // Automatic placement: every leaf (antenna, leaky cable end, cable to another floor) has its own row and its label
  // to its right, where nothing else is drawn; the rows, columns and margins are made big enough for the labels at the
  // current label size, so labels stay next to what they name (user 2026-11-26: 字顯示不全、亂飄).
  function autoPlacement(m, a, G) {
    const P = {},
      frames = [],
      FS = G.FS,
      groups = [];
    for (const root of a.roots) {
      const ids = a.order.filter((k) => a.owner[k] === root),
        rows = {},
        leaves = [],
        ordered = (id) => {
          const ks = [...(a.kids[id] || [])];
          // under a splitter or joint, an output that ends right there (an antenna, a cable end) comes first: it runs
          // level, and the branches go down from it, instead of a long run down past them all (user 2026-11-26)
          if (!/^DC/.test(a.nodes[id].dev || "")) ks.sort((x, y) => ((a.kids[x] || []).length ? 1 : 0) - ((a.kids[y] || []).length ? 1 : 0));
          if (/^DC/.test(a.nodes[id].dev || ""))
            ks.sort(
              (x, y) =>
                (a.nodes[id].ports?.[a.pe[x]?.id] === "THRU" ? 0 : 1) -
                (a.nodes[id].ports?.[a.pe[y]?.id] === "THRU" ? 0 : 1),
            );
          return ks;
        };
      (function walk(id) {
        const ks = ordered(id), n = a.nodes[id];
        // a coupler with no THRU output gets a row of its own above its outputs (before: the row above, which can be
        // another branch's leaf, so the two were drawn on top of each other)
        if (ks.length && /^DC/.test(n.dev || "") && !ks.some((k) => n.ports?.[a.pe[k]?.id] === "THRU")) leaves.push(id);
        if (!ks.length) leaves.push(id);
        else ks.forEach(walk);
      })(root);
      leaves.forEach((id, i) => (rows[id] = i));
      function row(id) {
        const ks = ordered(id),
          v = ks.map(row),
          n = a.nodes[id];
        if (rows[id] !== undefined) return rows[id];
        if (/^DC/.test(n.dev || "")) {
          const t = ks.findIndex((k) => n.ports?.[a.pe[k]?.id] === "THRU");
          return (rows[id] = t >= 0 ? v[t] : Math.min(...v) - 1);
        }
        // splitters and joints sit in the middle of their outputs (the user's splitter: outputs fanned evenly up and down)
        return (rows[id] = v.reduce((t, y) => t + y, 0) / (v.length || 1));
      }
      row(root);
      // column widths: a column is as wide as the text on the cables that end in it needs (most are short: the coax
      // names are hidden), so a long coupler chain stays compact
      const depthMax = Math.max(...ids.map((k) => a.depth[k])),
        colW = Array.from({ length: depthMax + 1 }, () => (m.meta?.tool_settings?.line_labels?.portRoles !== false ? Math.max(92, 70 + 3 * FS) : 92));
      for (const k of ids) {
        const ll = G.mid[a.pe[k]?.id];
        if (ll && a.depth[k] > 0) colW[a.depth[k]] = Math.max(colW[a.depth[k]], textWidth(ll, FS) + 100);
      }
      const X = colW.map((_, d) => colW.slice(1, d + 1).reduce((t, v) => t + v, 0));
      // row spacing: what each row draws above and below its line (antenna symbol, labels, device box and dB value),
      // with its x extent; two rows are as far apart as the things that would otherwise touch need. Rows between
      // leaves (a splitter between its outputs) are interpolated.
      const LH = 1.25 * FS,
        block = (n, c) => [c - ((n - 1) * LH) / 2 - 0.45 * FS - 2, c + ((n - 1) * LH) / 2 + 0.6 * FS + 2],
        rMin = Math.floor(Math.min(...ids.map((k) => rows[k]))),
        rMax = Math.ceil(Math.max(...ids.map((k) => rows[k]))),
        ext = Array.from({ length: rMax - rMin + 1 }, () => []),
        put = (r, x0, x1, top, bottom) => {
          if (Number.isInteger(r)) return ext[r - rMin]?.push([x0, x1, -top, bottom]);
          // a node between two rows (a splitter in the middle of its outputs): counted in both, at the least row pitch
          const i = Math.floor(r), f = r - i;
          ext[i - rMin]?.push([x0, x1, -(top + f * 30), bottom + f * 30]);
          ext[i + 1 - rMin]?.push([x0, x1, -(top - (1 - f) * 30), bottom - (1 - f) * 30]);
        };
      for (const k of ids) {
        const n = a.nodes[k], r = rows[k], x = X[a.depth[k]], sd = G.side[k];
        if (n.kind === "antenna") put(r, x - 10, x + 10, -30, 2);
        if (n.kind === "device") {
          const hb = halfH(n) + 2;
          put(r, x - 27, x + 27, -hb, hb);
          put(r, x - 3 * FS, x + 3 * FS, -hb - 4 - 1.25 * FS, 0);
          if (n.dummy_loads?.COUPLED) put(r, x - 10, x + 10, 0, 30);
        }
        if (n.kind === "source") {
          const b = block(G.src[k].length, 0);
          put(r, x - 14 - textWidth(G.src[k], 1.1 * FS), x - 10, b[0] * 1.1, b[1] * 1.1);
        }
        if (sd) {
          const b = block(sd.lines.length, sd.antenna ? -0.45 * FS : 0);
          put(r, x + 10, x + 16 + textWidth(sd.lines, FS), b[0], b[1]);
        }
        const ml = G.mid[a.pe[k]?.id];
        if (ml && a.depth[k] > 0) put(r, x - colW[a.depth[k]], x, -0.45 * FS - (ml.length - 1) * LH - FS - 2, 2);
        // the cable coming in level from the parent's column
        if (a.depth[k] > 0) put(r, x - colW[a.depth[k]], x, -3, 3);
      }
      const Y = [0];
      for (let i = 1; i < ext.length; i++) {
        let need = 30;
        for (let j = i - 1; j >= Math.max(0, i - 3); j--) {
          const span = Y[i - 1] - Y[j];
          for (const p of ext[j])
            for (const q of ext[i])
              if (p[0] < q[1] + 4 && q[0] < p[1] + 4) need = Math.max(need, p[3] + q[2] + 4 - span);
        }
        Y[i] = Y[i - 1] + need;
      }
      const yOf = (r) => {
        const t = r - rMin, i = Math.max(0, Math.min(Y.length - 1, Math.floor(t))), f = t - i;
        return i + 1 < Y.length ? Y[i] + f * (Y[i + 1] - Y[i]) : Y[i] + f * 40;
      };
      const rowH = [Math.max(40, ...ext[0].map((p) => p[2])) * 2, Math.max(40, ...ext[ext.length - 1].map((p) => p[3])) * 2],
        low = Math.min(...ids.map((k) => yOf(rows[k]))),
        high = Math.max(...ids.map((k) => yOf(rows[k]))),
        left = Math.max(70, ...ids.map((k) => (G.src[k] ? textWidth(G.src[k], FS * 1.1) + 40 : 0))),
        top = 30 + Math.max(36, 0.6 * rowH[0]) + (a.nodeComponent[root].sources.length ? 0 : 1.6 * FS),
        right = Math.max(
          ...ids.map((k) => left + X[a.depth[k]] + (G.side[k] ? 24 + textWidth(G.side[k].lines, FS) : 70)),
        ),
        w = right + 30,
        h = high - low + top + 30 + 0.6 * rowH[rowH.length - 1];
      groups.push({ root, ids, rows, yOf, X, low, w, h, left, top, comp: a.nodeComponent[root] });
    }
    // shelf width: G.shelfWidth when given (the A3 print tries a few, to split the floor well), else one or two groups
    const groupWidths = groups.map((g) => g.w).sort((a, b) => b - a),
      W = G.shelfWidth
        ? Math.max(G.shelfWidth, groupWidths[0] + 90)
        : m.meta?.line_panel_columns === 2 && groupWidths.length > 1
          ? groupWidths[0] + groupWidths[1] + 140
          : Math.max(1200, ...groups.map((g) => g.w + 90)),
      placed = [],
      y0 = 90 + 2.2 * FS;
    groups.sort(
      (x, y) =>
        (x.comp.sources.length ? 0 : 1) - (y.comp.sources.length ? 0 : 1) ||
        y.h - x.h || y.w - x.w,
    );
    // groups on shelves (rows of groups, left to right): between two shelves and between two groups of a shelf nothing
    // crosses, so the A3 print can cut there (user 2026-11-26: 一個樓層可以適當分割)
    // Small groups (a stair feed with one cable) are stacked in columns next to the large ones instead of filling
    // shelves of their own, so a sheet is not spent on a row of small boxes.
    const big = groups.filter((g) => g.h >= 260 || groups.length < 3),
      small = groups.filter((g) => !big.includes(g)),
      colH = Math.max(600, ...big.map((g) => g.h)),
      blocks = big.map((g) => ({ w: g.w, h: g.h, items: [{ g, dy: 0 }] }));
    for (const g of small) {
      let c = blocks.at(-1);
      if (!c?.column || c.h + 24 + g.h > colH) blocks.push((c = { w: 0, h: -24, items: [], column: true }));
      c.items.push({ g, dy: c.h + 24 });
      c.h += 24 + g.h;
      c.w = Math.max(c.w, g.w);
    }
    let shelfX = 45, shelfY = y0, shelfH = 0;
    for (const blk of blocks) {
      if (shelfX > 45 && shelfX + blk.w > W - 44) {
        shelfY += shelfH + 40;
        shelfX = 45;
        shelfH = 0;
      }
      const bx = shelfX;
      shelfX += blk.w + 40;
      shelfH = Math.max(shelfH, blk.h);
      for (const { g, dy } of blk.items) {
      const best = { x: bx, y: shelfY + dy };
      placed.push({ x: best.x, y: best.y, w: g.w, h: g.h });
      for (const id of g.ids)
        P[id] = {
          x: best.x + g.left + g.X[a.depth[id]],
          y: best.y + g.top + g.yOf(g.rows[id]) - g.low,
        };
      frames.push({
        comp: g.comp,
        root: g.root,
        ids: g.ids,
        left: best.x,
        right: best.x + g.w,
        top: best.y,
        bottom: best.y + g.h,
      });
      }
    }
    return {
      positions: P,
      frames,
      width: W,
      height: Math.max(700, ...placed.map((r) => r.y + r.h)) + 55,
      mode: "compact RF schematic",
    };
  }

  function render(m, opt = {}) {
    // label size: the tool's label size (9 = normal); text sizes and the spacing of the automatic layout follow it
    const K = (Number(opt.font ?? m.meta?.tool_settings?.label_size) || 9) / 9,
      FS = 10 * K;
    m = C.lineModel(m);
    // stair pass-through drawings (feed port + cable + end, stair_pass: true) belong to the Layout only: not RF networks
    if (Object.values(m.nodes).some((n) => n.stair_pass))
      m = { ...m, nodes: Object.fromEntries(Object.entries(m.nodes).filter(([, n]) => !n.stair_pass)), edges: Object.fromEntries(Object.entries(m.edges).filter(([, e]) => !e.stair_pass)) };
    const rxWarnings=host.RFDesign?host.RFDesign.warnings(m):{};
    if (m.meta?.line_hide_unused_junctions) {
      const wired = new Set(Object.values(m.edges).flatMap(e => [e.a,e.b]));
      m = {...m, nodes:Object.fromEntries(Object.entries(m.nodes).filter(([id,n]) =>
        n.kind !== "junction" || wired.has(id) || String(n.label || "").trim()
      ))};
    }
    const a = C.analyze(m),
      issues = C.issues(m),
      explicit =
        m.meta?.diagram_layout?.signature === signature(m) &&
        Object.values(m.nodes).every((n) => n.diagram_placement),
      scale = explicit ? 2.7 : 1,
      visibility = m.meta?.tool_settings?.line_labels || {};
    const treeEdge = (e) =>
      (a.par[e.b] === e.a && a.pe[e.b]?.id === e.id) ||
      (a.par[e.a] === e.b && a.pe[e.a]?.id === e.id);
    // The text lines of one cable, after the 標籤顯示 menu (tool_settings.line_labels): names (H and L on one line), length,
    // stair code and From / To, destination. Coax names and all lengths start hidden (user 2026-11-18 / 2026-11-24).
    function edgeLines(e, isTree, compact = false) {
      const L = C.lengthInfo(m, e),
        names = e.label ? hl(labels(m, e)) : [];
      let ll = compact
        ? [L.value == null ? "? m" : L.value.toFixed(0) + " m"]
        : [...names, lengthText(m, e)];
      if (e.cad_sections?.length > 1 && !compact)
        ll = e.cad_sections
          .map((v) => (v.ids?.[0] || e.id).replace("-H-", "-[H/L]-") + " · " + v.cad_m + " m")
          .concat([(L.is_reserve ? "SELECTED " : "TOTAL ") + lengthText(m, e)]);
      if (!isTree) ll.push("NON-TREE / CHECK");
      if (explicit && e.diagram_placement?.length_xy) ll = [...names, lengthText(m, e)];
      // A zero-length symbol link represents the terminal jumper counted in the antenna field.
      if (e.direct_symbol_link && L.value === 0) {
        const ant = [a.nodes[e.a], a.nodes[e.b]].find((n) => n?.kind === "antenna");
        if (ant) {
          const jumper = C.parseLength(ant.jumper ?? 2);
          ll = [...names, jumper == null ? "Jumper pending" : `${jumper} m jumper`];
        }
      }
      if (e.diagram_only) ll = e.handoff_reference ? [...names] : [];
      if (e.route_status === "INHERITED_STAIR_REFERENCE") ll = [...names, `${e.reference_reserve_m ?? 100} m`];
      // Stair cables: stair no. / From-To (no "Stair Excel F2 = 56 m" line, user 2026-11-18)
      const stairLines = e.stair_annotation?.lines?.length
        ? e.stair_annotation.lines.filter((l) => !/^Stair Excel\b/i.test(l))
        : e.stair?.from || e.stair?.to
          ? [`From ${e.stair.from || "?"} to ${e.stair.to || "?"}`]
          : [];
      ll.push(...stairLines);
      const showNames = visibility["name" + e.cable] !== false,
        showLengths = visibility["length" + e.cable] !== false;
      ll = ll.flatMap((line) => {
        const value = String(line);
        if (/^From\s/.test(value) || stairLines.includes(value)) return visibility.stairs === false ? [] : [value];
        const section = value.match(/^(.*?)\s*·\s*(\d+(?:\.\d+)?)\s*m$/);
        if (section && showNames && showLengths) return [value];
        if (section) return [showNames ? section[1] : "", showLengths ? section[2] + " m" : ""].filter(Boolean);
        const isLength = /^(?:\d+(?:\.\d+)?\s*m\b|\?\s*m|LENGTH\b|Jumper\b|SELECTED\b|TOTAL\b)/i.test(value);
        return (isLength ? showLengths : showNames) ? [value] : [];
      });
      // destinations, without the ones that only repeat the stair line ("To LG / LT6D" under "LT6D · From L2 to LG") or
      // name this floor's own antennas
      if (e.line_destination && visibility.ports !== false) {
        const said = ll.join(" ").toUpperCase(), floor = String(m.meta?.floor || "").toUpperCase();
        ll.push(
          ...String(e.line_destination)
            .split("\n")
            .map(cleanFeed)
            .filter(Boolean)
            .filter((d) => d.toUpperCase() !== `TO ${floor} ANTENNAS` && d.toUpperCase() !== `TO ${floor} ANTENNA`)
            .filter((d) => !d.split(/\s*[\/·]\s*/).every((t) => said.includes(t.toUpperCase()))),
        );
      }
      return ll;
    }
    const sourceLines = (n) => [
      C.sourceType(n) + " · " + cleanFeed(n.label || n.id),
      ...(visibility.stairs === false
        ? []
        : (n.feed_annotation?.lines || []).filter((l) => /^(ORU:|Via )/.test(l)).map(cleanFeed)),
    ];
    // where each label goes: a leaf's label to its right (antenna names; for any other leaf the cable's own text), the
    // other cables' text along their longest run
    const G = { FS, side: {}, mid: {}, src: {}, shelfWidth: Number(opt.shelfWidth) || 0 };
    for (const n of Object.values(a.nodes)) {
      if (n.kind === "source") G.src[n.id] = sourceLines(n);
      const pe = a.pe[n.id];
      if ((a.kids[n.id] || []).length || !pe) continue;
      if (n.kind === "antenna") G.side[n.id] = { lines: hl(labels(m, n)).length ? hl(labels(m, n)) : [(n.dev || "") + " antenna"], antenna: true };
      else if (n.kind !== "device" && n.kind !== "source") {
        // the cable's text, and the end's own name where it says where the cable goes ("To B1", "Spare") or the cable
        // shows nothing else (a riser coax with its name hidden would otherwise end in nothing); ids like B1_MAIN dropped
        const ll = edgeLines(pe, true),
          end = cleanFeed(n.label).split(/\s*\/\s*/).filter((t) => t && !/_/.test(t)).join(" / ");
        if (end && (/^(To|Spare)\b/i.test(end) || !ll.length) && !ll.join(" ").toUpperCase().includes(end.toUpperCase())) ll.push(end);
        if (ll.length) G.side[n.id] = { lines: ll, edge: pe.id };
      }
    }
    const sideEdge = new Set(Object.values(G.side).map((v) => v.edge).filter(Boolean));
    for (const e of a.edges)
      if (!sideEdge.has(e.id)) {
        const ll = edgeLines(e, treeEdge(e));
        if (ll.length) G.mid[e.id] = ll;
      }
    let s;
    if (explicit) {
      const P = {};
      for (const n of Object.values(m.nodes))
        P[n.id] = { x: n.x * scale + 180, y: n.y * scale + 200 };
      const frames = a.components
        .filter((c) => c.sources.length)
        .map((comp) => ({
          comp,
          top: Math.min(...comp.nodes.map((k) => P[k].y)) - 160,
          bottom: Math.max(...comp.nodes.map((k) => P[k].y)) + 120,
        }));
      s = {
        positions: P,
        frames,
        width: Math.max(1400, ...Object.values(P).map((p) => p.x + 340)),
        height: Math.max(850, ...Object.values(P).map((p) => p.y + 180)),
        mode: "reference line-diagram placement",
      };
    } else s = autoPlacement(m, a, G);
    const P = s.positions,
      W = s.width,
      diagramH = s.height,
      H = s.height + 215,
      portAnchors = {},
      geometry = {},
      body = [],
      edgeRecords = [];
    function point(p) {
      return [p[0] * scale + 180, p[1] * scale + 200];
    }
    function local(n, eid) {
      const p = P[n.id];
      if (explicit) {
        const pp = n.diagram_placement.ports?.[eid];
        if (pp) return point(pp);
      }
      const role = n.ports?.[eid],
        incoming = a.pe[n.id]?.id === eid;
      if (n.kind === "source") return [p.x + 28, p.y];
      if (n.kind === "antenna") return [p.x, p.y];
      if (n.kind === "device") {
        if (role === "IN" || (!role && incoming)) return [p.x - 25, p.y];
        if (/^DC/.test(n.dev || "") && role === "COUPLED") {
          const peer = a.adj[n.id].find((v) => v.edge.id === eid)?.node;
          return [p.x, p.y + (P[peer]?.y > p.y ? 17 : -17)];
        }
        if (/^DC/.test(n.dev || "") && role === "THRU") return [p.x + 25, p.y];
        const outs = a.adj[n.id]
            .filter(
              (v) =>
                n.ports?.[v.edge.id] !== "IN" &&
                !(a.pe[n.id]?.id === v.edge.id && !n.ports?.[v.edge.id]),
            )
            .sort(
              (x, y) =>
                P[x.node].y - P[y.node].y || x.edge.id.localeCompare(y.edge.id),
            ),
          index = outs.findIndex((v) => v.edge.id === eid),
          // automatic layout: the first output is on the device's own row, so it leaves from the middle and the others
          // below it (no step in the level run); reference placement: spread around the middle as before
          // outputs fanned evenly; 3 or more outputs on a taller box (20 apart), so OUT1 / OUT2 / OUT3 do not overlap
          dy = outs.length < 2 ? 0 : ((index - (outs.length - 1) / 2) * (outs.length > 2 ? 20 : 12) * 2) / (outs.length - 1);
        return [p.x + 25, p.y + dy];
      }
      return [p.x, p.y];
    }
    for (const n of Object.values(a.nodes)) {
      portAnchors[n.id] = {};
      for (const e of a.adj[n.id])
        portAnchors[n.id][e.edge.id] = local(n, e.edge.id);
    }
    // Each actual model edge is drawn separately, with the actual component port at both ends.
    for (const e of a.edges) {
      let from = e.a,
        to = e.b,
        isTree = a.par[e.b] === e.a && a.pe[e.b]?.id === e.id;
      if (!isTree && a.par[e.a] === e.b && a.pe[e.a]?.id === e.id) {
        from = e.b;
        to = e.a;
        isTree = true;
      }
      const v = portAnchors[from][e.id],
        w = portAnchors[to][e.id],
        up = a.nodes[from],
        role = up.ports?.[e.id];
      let pts;
      if (explicit && e.diagram_placement?.pts?.length)
        pts = (
          from === e.a
            ? e.diagram_placement.pts
            : e.diagram_placement.pts.slice().reverse()
        ).map(point);
      else if (!isTree) {
        const lane = Math.max(v[0], w[0]) + 80 + (edgeRecords.length % 6) * 14;
        pts = [v, [lane, v[1]], [lane, w[1]], w];
      } else if (Math.abs(v[1] - w[1]) < 0.1) pts = [v, w];
      else if (role === "COUPLED") pts = [v, [v[0], w[1]], w];
      else if (up.kind === "device" && /^SPL/.test(up.dev || "")) {
        // splitter outputs going the same way (two up, or two down) turn at their own x, so their vertical runs do not
        // lie on top of each other: going up, the lower port turns further right; going down, the upper port does
        const dir = (o) => Math.sign((portAnchors[o.node]?.[o.edge.id]?.[1] ?? 0) - portAnchors[from][o.edge.id][1]),
          mine = Math.sign(w[1] - v[1]),
          same = a.adj[from]
            .filter((o) => o.edge.id !== a.pe[from]?.id && up.ports?.[o.edge.id] !== "IN" && dir(o) === mine)
            .sort((p, q) => (portAnchors[from][p.edge.id][1] - portAnchors[from][q.edge.id][1]) * (mine < 0 ? 1 : -1)),
          rank = Math.max(0, same.findIndex((o) => o.edge.id === e.id)),
          // turning right of the port names
          x = v[0] + (m.meta?.tool_settings?.line_labels?.portRoles !== false ? 44 : 32) + rank * 20;
        pts = [v, [x, v[1]], [x, w[1]], w];
      } else if (!explicit && w[0] > v[0] + 40) {
        // other branches turn just after the parent, so the run into an antenna or a leaf comes in level, from the left
        const x = v[0] + 24;
        pts = [v, [x, v[1]], [x, w[1]], w];
      } else pts = [v, [w[0], v[1]], w];
      // Attach endpoints to symbols, including direct symbol-to-symbol links.
      if (pts.length < 2) pts = [v, w];
      pts[0] = v;
      pts[pts.length - 1] = w;
      let review =
          !isTree ||
          e.review_only ||
          e.identity_status === "candidate" ||
          (e.route_status === "legacy_only" && !e.cad_confirmed),
        col =
          e.cable === "UNRESOLVED"
            ? "#8a6e55"
            : e.cable === "LCK"
              ? "#16854a"
              : e.cable === "COX114"
                ? "#d22e34"
                : "#205eb0";
      if (!isTree) col = "#bd3a26";
      const segments = pts
          .slice(1)
          .map((p, i) => ({
            a: pts[i],
            b: p,
            len: Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]),
          })),
        long = segments.sort((a, b) => b.len - a.len)[0] || {
          a: v,
          b: w,
          len: 0,
        },
        mid = [(long.a[0] + long.b[0]) / 2, (long.a[1] + long.b[1]) / 2],
        vertical = Math.abs(long.a[0] - long.b[0]) < 2;
      // Short symbol links retain an accessible label without covering the symbols.
      const compact = explicit && long.len < 75,
        side = !explicit && G.side[to]?.edge === e.id,
        ll = explicit ? edgeLines(e, isTree, compact) : side ? G.side[to].lines : G.mid[e.id] || [],
        size = explicit ? 8.5 * K : FS,
        lh = size * 1.25;
      let tx, ty, anchor, home;
      if (explicit && e.diagram_placement?.length_xy) {
        [tx, ty] = point(e.diagram_placement.length_xy);
        anchor = "start";
      } else if (side) {
        // a leaf's cable (leaky cable end, cable to another floor): the text to the right of the end, centred on it
        const q = P[to];
        tx = q.x + 16;
        ty = q.y - ((ll.length - 1) * lh) / 2 + size * 0.35;
        anchor = "start";
        home = [tx - 2, q.y];
      } else if (vertical) {
        tx = mid[0] + 0.8 * size;
        ty = mid[1] - ((ll.length - 1) * lh) / 2 + size * 0.35;
        anchor = "start";
        home = [mid[0], mid[1]];
      } else {
        tx = mid[0];
        ty = mid[1] - 0.45 * size - (ll.length - 1) * lh;
        anchor = "middle";
        home = [mid[0], mid[1]];
      }
      const refColors = explicit ? e.diagram_placement?.colors : [];
      if (refColors?.length) col = refColors[0];
      const attrs = `stroke="${col}" stroke-width="1.6" stroke-linejoin="round" ${!e.review_verified && (!isTree || e.route_status === "proposed_gap" || e.cable === "UNRESOLVED") ? 'stroke-dasharray="7 4"' : ""}`;
      body.push(
        `<g data-edge-id="${esc(e.id)}" data-from="${esc(from)}" data-to="${esc(to)}" data-from-port="${esc(up.ports?.[e.id] || "")}" data-to-port="${esc(a.nodes[to].ports?.[e.id] || "")}"><title>${esc((e.label || e.id) + " | " + lengthText(m, e) + (review ? " | REVIEW" : ""))}</title>${
          refColors?.length === pts.length - 1
            ? pts
                .slice(1)
                .map((v, i) =>
                  path(
                    [pts[i], v],
                    `stroke="${refColors[i]}" stroke-width="1.6"`,
                  ),
                )
                .join("")
            : path(pts, attrs)
        }${text(tx, ty, ll, { size, anchor, color: review ? "#98611f" : "#153b71", attrs: `data-e="${esc(e.id)}" ${home ? `data-keep-place="true" data-anchor="${home[0].toFixed(1)},${home[1].toFixed(1)}"` : ""} ${e.line_destination ? 'data-destination-label="true"' : ""} style="cursor:pointer"` })}</g>`,
      );
      edgeRecords.push({
        id: e.id,
        from,
        to,
        from_port: up.ports?.[e.id] || null,
        to_port: a.nodes[to].ports?.[e.id] || null,
        pts,
      });
      geometry[e.id] = pts;
    }
    for (const [id, n] of Object.entries(a.nodes)) {
      const p = P[id],
        bad = issues.some((x) => x.item === id),
        ink =
          n.kind === "antenna"
            ? n.dev === "Panel"
              ? "#1D4ED8"
              : n.dev === "Dome"
                ? "#DC2626"
                : bad
                  ? "#a33b22"
                  : "#111"
            : bad
              ? "#a33b22"
              : "#111",
        dd = n.diagram_placement,
        parts = [];
      const leaky = a.pe[id]?.cable === "LCK" && !(a.kids[id] || []).length;
      if (explicit && dd?.paths?.length) {
        for (const pp of dd.paths)
          parts.push(path(pp.map(point), `stroke="${ink}" stroke-width="1.2"`));
      } else if (n.kind === "source")
        parts.push(
          path(
            [
              [p.x - (explicit ? 28 : 8), p.y],
              [p.x + (explicit ? 0 : 28), p.y],
            ],
            'stroke="#111" stroke-width="1.7"',
          ),
          path(
            [
              [p.x + (explicit ? -8 : 20), p.y - 5],
              [p.x + (explicit ? 0 : 28), p.y],
              [p.x + (explicit ? -8 : 20), p.y + 5],
            ],
            'stroke="#111" stroke-width="1.3"',
          ),
        );
      else if (n.kind === "antenna") {
        const z = explicit ? 1 : 0.6;
        parts.push(
          path(
            [
              [p.x, p.y],
              [p.x, p.y - 35 * z],
            ],
            `stroke="${ink}" stroke-width="1.4"`,
          ),
          path(
            [
              [p.x - 13 * z, p.y - 46 * z],
              [p.x, p.y - 35 * z],
              [p.x + 13 * z, p.y - 46 * z],
            ],
            `stroke="${ink}" stroke-width="1.4"`,
          ),
          path(
            [
              [p.x, p.y - 35 * z],
              [p.x, p.y - 49 * z],
            ],
            `stroke="${ink}" stroke-width="1.4"`,
          ),
        );
      }
      else if (n.kind === "device") {
        const hh = halfH(n);
        parts.push(
          `<rect x="${p.x - 25}" y="${p.y - hh}" width="50" height="${2 * hh}" fill="white" stroke="${ink}" stroke-width="1.2"/>`,
        );
        if (/^DC/.test(n.dev || ""))
          parts.push(
            path(
              [
                [p.x - 25, p.y],
                [p.x + 25, p.y],
              ],
              `stroke="${ink}" stroke-width="1.2"`,
            ),
            path(
              [
                [
                  p.x - 12,
                  p.y +
                    (Object.values(portAnchors[id]).some((q) => q[1] > p.y + 5)
                      ? 5
                      : -5),
                ],
                [
                  p.x,
                  p.y +
                    (Object.values(portAnchors[id]).some((q) => q[1] > p.y + 5)
                      ? 5
                      : -5),
                ],
                [
                  p.x,
                  p.y +
                    (Object.values(portAnchors[id]).some((q) => q[1] > p.y + 5)
                      ? 17
                      : -17),
                ],
              ],
              `stroke="${ink}" stroke-width="1.2"`,
            ),
          );
        else if (/^SPL/.test(n.dev || "")) {
          parts.push(
            path(
              [
                [p.x - 25, p.y],
                [p.x - 8, p.y],
              ],
              `stroke="${ink}" stroke-width="1.2"`,
            ),
          );
          for (const v of a.adj[id].filter(
            (v) => n.ports?.[v.edge.id] !== "IN",
          )) {
            const q = portAnchors[id][v.edge.id];
            parts.push(
              path([[p.x - 8, p.y], q], `stroke="${ink}" stroke-width="1.2"`),
            );
          }
        } else
          parts.push(
            text(p.x, p.y + 4, [n.dev || "?"], { size: 11, color: ink }),
          );
      } else if (n.connection_type==='ADAPTER') {
        parts.push(`<rect data-adapter="true" x="${p.x-6}" y="${p.y-4}" width="12" height="8" fill="white" stroke="#53606a"/><path d="M${p.x-2} ${p.y-4}V${p.y+4}M${p.x+2} ${p.y-4}V${p.y+4}" stroke="#53606a"/>`);
      } else if (leaky) {
        parts.push(
          path(
            [
              [p.x - 10, p.y],
              [p.x + 10, p.y],
            ],
            `stroke="#16854a" stroke-width="2"`,
          ),
        );
      } else if (a.adj[id].length > 2)
        parts.push(
          `<path d="M${p.x} ${p.y - 7}l7 7 -7 7 -7 -7Z" fill="#fff0dc" stroke="#a33b22"/><text x="${p.x + 10}" y="${p.y - 8}" font-size="9" fill="#a33b22">PASSIVE ?</text>`,
        );
      else
        parts.push(`<circle cx="${p.x}" cy="${p.y}" r="1.6" fill="${ink}"/>`);
      let labelXY =
          explicit && dd?.label_xy ? point(dd.label_xy) : [p.x, p.y - 71],
        anchor = explicit && dd?.label_xy ? "start" : "middle";
      if (n.kind === "antenna" && explicit)
        parts.push(
          text(labelXY[0], labelXY[1], [n.dev + " antenna", ...labels(m, n)], {
            size: 8.5 * K,
            anchor,
            color: ink,
            attrs: `data-n="${esc(id)}" style="cursor:pointer"`,
          }),
        );
      else if (n.kind === "antenna") {
        // the antenna's name (H and L on one line) to its right; the symbol colour and the legend give the type
        const ll = G.side[id]?.lines || hl(labels(m, n)),
          y = p.y - 0.45 * FS - ((ll.length - 1) * FS * 1.25) / 2 + FS * 0.35;
        parts.push(
          text(p.x + 13, y, ll, {
            size: FS,
            anchor: "start",
            color: ink,
            attrs: `data-n="${esc(id)}" data-keep-place="true" data-anchor="${p.x + 11},${(p.y - 0.45 * FS).toFixed(1)}" style="cursor:pointer"`,
          }),
        );
      }
      else if (n.kind === "source" && explicit)
        parts.push(
          text(p.x - 15, p.y - 30 - 13 * (visibility.stairs === false ? 0 : (n.feed_annotation?.lines?.length || 0)), [C.sourceType(n) + " · " + (n.label || id), ...(visibility.stairs === false ? [] : n.feed_annotation?.lines || [])], {
            size: 12 * K,
            anchor: "start",
            color: "#111",
            attrs: `data-n="${esc(id)}" style="cursor:pointer"`,
          }),
        );
      else if (n.kind === "source") {
        // ORU / feed: name and ORU (and the riser it comes by) to the left of the arrow, in the margin kept for it
        const ll = G.src[id], sz = FS * 1.1, lh = sz * 1.25;
        parts.push(
          // left-aligned from the estimated width (the PDF font measures differently, so a right-aligned label can run
          // into the arrow)
          text(p.x - 14 - textWidth(ll, sz), p.y - ((ll.length - 1) * lh) / 2 + sz * 0.35, ll, {
            size: sz,
            anchor: "start",
            color: "#111",
            attrs: `data-n="${esc(id)}" data-keep-place="true" data-anchor="${(p.x - 12 - textWidth(ll, sz)).toFixed(1)},${p.y}" style="cursor:pointer"`,
          }),
        );
      }
      else if (n.kind === "device") {
        let center =
            explicit && dd?.body_center ? point(dd.body_center) : [p.x, p.y],
          value =
            explicit && dd?.value_xy
              ? point(dd.value_xy)
              : // above the symbol (the coupled branch leaves downwards), below it when a port leaves from its top
                Object.values(portAnchors[id]).some((q) => q[1] < p.y - halfH(n) + 1)
                ? [center[0], center[1] + halfH(n) + 4 + 0.8 * FS]
                : [center[0], center[1] - halfH(n) - 4 - 0.25 * FS];
        // dummy loads sitting on a port (no cable): small "DL" box at that port (user 2026-11-24)
        for (const [slot, dl] of Object.entries(n.dummy_loads || {})) {
          const [bx, by] = slot === "COUPLED" ? [center[0], center[1] + 22] : slot === "THRU" ? [center[0] + 34, center[1]] : [center[0] + 34, center[1] + (Number(slot.slice(3)) - 1.5) * 12];
          parts.push(`<g data-dummy-load="${esc(slot)}" stroke="#4b5563" stroke-width="1"><title>${esc(dl.label || "Dummy load")}</title><path d="M${slot === "COUPLED" ? center[0] : center[0] + 20},${slot === "COUPLED" ? center[1] + 10 : by}L${slot === "COUPLED" ? bx : bx - 8},${slot === "COUPLED" ? by - 5 : by}" fill="none"/><rect x="${bx - 8}" y="${by - 5}" width="16" height="10" rx="1.5" fill="#e5e7eb"/><text x="${bx}" y="${by + 3.2}" text-anchor="middle" font-size="8" font-weight="700" fill="#111827" stroke="none">DL</text></g>`);
        }
        const model = /^DC(?:\d+|_PENDING)$/.test(n.dev || "")
          ? (n.dev === "DC_PENDING" ? "?" : n.dev.slice(2)) + " dB"
          : n.dev === "SPL2"
            ? "3.2 dB"
            : n.dev === "SPL3"
              ? "5.4 dB"
              : n.dev === "PASSIVE_UNKNOWN"
                ? "PASSIVE ?"
                : n.dev || "DEVICE ?";
        parts.push(
          text(
            value[0],
            value[1],
            [model],
            {
              size: explicit ? 10 * K : FS,
              anchor: explicit && dd?.value_xy ? "start" : "middle",
              color: "#527b17",
              attrs: `data-n="${esc(id)}" data-keep-place="true" data-anchor="${value[0].toFixed(1)},${(value[1] - 0.35 * FS).toFixed(1)}" style="cursor:pointer"`,
            },
          ),
        );
        if (visibility.portRoles !== false) for (const v of a.adj[id]) {
          const role = host.RFPlan?.assignments(m, n)?.[v.edge.id] || n.port_slots?.[v.edge.id] || n.ports?.[v.edge.id] || "?",
            q = portAnchors[id][v.edge.id];
          const dx = q[0] - center[0],
            dy = q[1] - center[1],
            vertical = Math.abs(dy) > Math.abs(dx);
          let x = q[0] + (vertical ? 8 : dx < 0 ? -6 : 6),
            y = q[1] + (vertical ? (dy < 0 ? -7 : 14) : -8);
          parts.push(
            text(x, y, [role], {
              size: 7 * K,
              anchor: vertical ? "start" : dx < 0 ? "end" : "start",
              color: "#527b17",
              attrs: `data-port="${esc(role)}" data-port-edge="${esc(v.edge.id)}"`,
            }),
          );
        }
      }
      if (explicit && n.review?.includes("absent from legacy"))
        parts.push(
          text(p.x, p.y + 28, ["CAD ONLY / UNCONNECTED"], {
            size: 11,
            color: "#a33b22",
          }),
        );
      if (n.kind === "missing")
        parts.push(
          text(p.x, p.y - 12, ["MISSING NODE " + id], { color: "#a33b22" }),
        );
      const warning=rxWarnings['node:'+id]||rxWarnings['edge:'+(a.pe[id]?.id||'')];
      if(warning)parts.push(`<g data-rx-warning="true"><circle cx="${p.x}" cy="${p.y}" r="18" fill="none" stroke="#c7202b" stroke-width="2"/>${text(p.x+20,p.y+24,[`RX ${warning.received_dbm.toFixed(1)} dBm / ${warning.frequency_mhz} MHz`],{size:10,anchor:'start',color:'#ba1626',attrs:`data-rf-label="true" data-label-key="rx:${esc(id)}" data-anchor="${p.x},${p.y}"`})}</g>`);
      body.push(
        `<g data-node-id="${esc(id)}" data-symbol="${esc(n.kind === "device" ? (/^DC/.test(n.dev || "") ? "coupler" : /^SPL/.test(n.dev || "") ? "splitter" : "equipment") : n.kind === "antenna" ? "antenna" : n.kind === "source" ? "source" : leaky ? "lcx" : "junction")}"><title>${esc((n.label || id) + " | " + (n.dev || n.kind) + (bad ? " | CHECK" : ""))}</title>${parts.join("")}</g>`,
      );
    }
    const header = [
      `<svg xmlns="http://www.w3.org/2000/svg" id="rfTopologySVG" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="Arial,Helvetica,sans-serif"><rect width="${W}" height="${H}" fill="white"/><rect x="20" y="20" width="${W - 40}" height="${H - 40}" fill="none" stroke="#333" stroke-width="1"/>`,
      // title only (user 2026-11-25: 只留一個 B2 LINE DIAGRAM)
      text(
        55,
        34 + 22 * K,
        [
          `${m.meta?.floor || ""} LINE DIAGRAM${m.meta?.reference_only ? " — REFERENCE REVIEW" : ""}`.trim(),
        ],
        { size: 22 * K, anchor: "start", color: "#111", attrs: 'data-diagram-title="true"' },
      ),
    ];
    for (const f of s.frames) {
      const name = f.comp.sources.length
        ? f.comp.sources.map((k) => C.sourceType(a.nodes[k]) + " · " + (a.nodes[k].label || k)).join(" / ")
        : "UNFED — " + f.comp.nodes.join(", ") + " (double-click to locate)";
      header.push(
        `<rect x="${f.left ?? 45}" y="${f.top}" width="${f.right != null ? f.right - f.left : W - 90}" height="${f.bottom - f.top}" fill="none" stroke="#aaa" stroke-dasharray="8 5"/>`,
        // the frame caption repeats the ORU label: only kept where it says something is wrong (unfed, joined sources)
        (explicit || !f.comp.sources.length || f.comp.sources.length > 1) && text(
          (f.left ?? 45) + 20,
          f.top + 6 + 1.4 * 12 * K,
          [
            name +
              (f.comp.sources.length > 1 ? " — JOINED SOURCES / HOLD" : ""),
          ],
          {
            size: 12 * K,
            anchor: "start",
            color: "#111",
            attrs: 'data-source-caption="true"' + (!f.comp.sources.length ? ` data-node-id="${esc(f.comp.nodes[0])}" style="cursor:pointer"` : ''),
          },
        ),
      );
    }
    const original =
        host.RFOriginal ||
        (typeof require === "function" ? require("./rf-original.js") : null),
      legend = original.legend(45, diagramH + 6, {
        reference_colors: explicit,
      });
    const svg =
      header.filter(Boolean).join("") +
      body.join("") +
      '<g data-legend="true">' +
      legend.svg +
      "</g>" +
      "" +
      (explicit
        ? text(
            270,
            diagramH + 58,
            [
              "Reference wire colors are preserved; cable classes still require current CAD reconciliation.",
            ],
            { size: 10, anchor: "start", color: "#a45b24" },
          )
        : "") +
      "</svg>";
    return {
      svg,
      width: W,
      height: H,
      nodeCount: Object.keys(a.nodes).length,
      edgeCount: a.edges.length,
      sourceCount: Object.values(m.nodes).filter((n) => n.kind === "source")
        .length,
      components: a.components.length,
      issues,
      positions: P,
      portAnchors,
      edgeRecords,
      placementMode: s.mode,
      frames: s.frames,
    };
  }
  const api = { render, signature };
  host.RFLine = api;
  if (typeof module !== "undefined") module.exports = api;
})(typeof globalThis === "undefined" ? this : globalThis);
