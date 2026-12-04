/* Plan-view geometry shared by drawing, hit testing and exports.
 * Survey coordinates and cable lengths are never changed for symbol clearance. */
(function (host) {
  "use strict";
  const esc = (s) =>
    String(s ?? "").replace(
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
  function at(m, id) {
    return Object.values(m.edges || {}).filter((e) => e.a === id || e.b === id);
  }
  function direction(n, e) {
    const ps = e.a === n.id ? e.pts : [...(e.pts || [])].reverse();
    for (const p of ps || []) {
      const x = p[0] - n.x,
        y = p[1] - n.y,
        l = Math.hypot(x, y);
      if (l > 0.001) return [x / l, y / l];
    }
    return [-1, 0];
  }
  function angle(m, n) {
    if (Number.isFinite(n.layout_rotation))
      return (n.layout_rotation * Math.PI) / 180;
    const e = at(m, n.id).find((e) => n.ports?.[e.id] === "IN");
    if (!e) return 0;
    const d = direction(n, e);
    return (Math.round(Math.atan2(-d[1], -d[0]) / (Math.PI / 2)) * Math.PI) / 2;
  }
  // Symbols that would overlap are drawn apart (user 2026-11-24: component 盡量不要重疊要整潔). Only the drawing moves:
  // survey xy and cable lengths stay; a dashed leader joins the symbol to its survey point (glyph "displaced").
  // Offsets are recomputed per symbol scale k, so they follow the 符號大小 setting.
  const RADIUS = (n) => (n.kind === "device" ? 14 : n.kind === "source" ? 7.5 : n.kind === "antenna" ? 5.5 : n.connection_type === "ADAPTER" ? 4 : 0);
  const declutterCache = new WeakMap();
  function declutter(m, k) {
    // cheap signature (numbers only): node count and coordinate sums; recomputed only when something moved
    let h1 = 0, h2 = 0, cnt = 0;
    for (const id in m.nodes || {}) { const n = m.nodes[id]; cnt++; h1 += n.x * 1.000013 + n.y * 0.999931; h2 += (n.x * 31 + n.y * 17) * (cnt % 7 + 1); }
    const sig = k + "|" + cnt + "|" + h1.toFixed(3) + "|" + h2.toFixed(3);
    const c = declutterCache.get(m);
    if (c && c.sig === sig) return c.off;
    const ns = Object.values(m.nodes || {}).filter((n) => RADIUS(n) && !n.stair_pass && m.meta?.layout_declutter !== false);
    const P = new Map(ns.map((n) => [n.id, [...base(m, n, k)]])), off = {};
    for (let it = 0; it < 40; it++) {
      let moved = false;
      for (let i = 0; i < ns.length; i++)
        for (let j = i + 1; j < ns.length; j++) {
          const A = ns[i], B = ns[j], pa = P.get(A.id), pb = P.get(B.id),
            need = (RADIUS(A) + RADIUS(B) + 2) * k;
          let dx = pb[0] - pa[0], dy = pb[1] - pa[1], d = Math.hypot(dx, dy);
          if (d >= need) continue;
          if (d < 1e-6) { const t = ((i * 7 + j * 13) % 24) * Math.PI / 12; dx = Math.cos(t); dy = Math.sin(t); d = 1e-6; } else { dx /= d; dy /= d; }
          // antennas and sources stay where they are as far as possible; devices and adapters give way
          const wa = A.kind === "antenna" || A.kind === "source" ? 0.15 : 1, wb = B.kind === "antenna" || B.kind === "source" ? 0.15 : 1,
            push = (need - d) / 2 * 0.6, sa = (push * 2 * wa) / (wa + wb), sb = (push * 2 * wb) / (wa + wb);
          pa[0] -= dx * sa; pa[1] -= dy * sa; pb[0] += dx * sb; pb[1] += dy * sb; moved = true;
        }
      if (!moved) break;
    }
    for (const n of ns) { const p = P.get(n.id), b = base(m, n, k); if (Math.hypot(p[0] - b[0], p[1] - b[1]) > 0.05 * k) off[n.id] = [p[0] - b[0], p[1] - b[1]]; }
    declutterCache.set(m, { sig, off });
    return off;
  }
  function position(m, n, k = 1) {
    const p = base(m, n, k), o = RADIUS(n) ? declutter(m, k)[n.id] : null;
    return o ? [p[0] + o[0], p[1] + o[1]] : p;
  }
  function base(m, n, k = 1) {
    if (
      n.kind === "device" &&
      at(m, n.id).some(
        (e) =>
          e.direct_symbol_link &&
          m.nodes[e.a === n.id ? e.b : e.a]?.kind === "antenna" &&
          Math.hypot(
            m.nodes[e.a === n.id ? e.b : e.a].x - n.x,
            m.nodes[e.a === n.id ? e.b : e.a].y - n.y,
          ) < 0.01,
      )
    ) {
      const a = angle(m, n);
      return [n.x - Math.sin(a) * 30 * k, n.y + Math.cos(a) * 30 * k];
    }
    return [n.x, n.y];
  }
  function points(m, e, k = 1) {
    const p = (e.pts || []).map((v) => [...v]);
    if (p.length) {
      for (const end of ["a", "b"]) {
        const n = m.nodes[e[end]];
        if (!n) continue;
        const port =
          n.kind === "device"
            ? ports(m, n, k).find((p) => p.edge === e.id)
            : null;
        p[end === "a" ? 0 : p.length - 1] = port
          ? [port.x, port.y]
          : position(m, n, k);
      }
      // a symbol drawn away from its survey point (declutter) or a port off its centre: the bends right by the survey
      // point would send the cable back there and round again (user 2026-12-01: 點位混亂); they are left out, so the
      // cable runs from the drawn port to its next real bend
      for (const end of ["a", "b"]) {
        const n = m.nodes[e[end]];
        if (!n || p.length < 3) continue;
        const i0 = end === "a" ? 0 : p.length - 1, step = end === "a" ? 1 : -1,
          moved = Math.hypot(p[i0][0] - n.x, p[i0][1] - n.y), r = moved + (RADIUS(n) || 4) * k;
        if (moved < 0.05 * k) continue;
        let i = i0 + step;
        while (p.length > 2 && i > 0 && i < p.length - 1 && Math.hypot(p[i][0] - n.x, p[i][1] - n.y) < r) {
          p.splice(i, 1);
          if (end === "b") i += step;
        }
        // the run from the drawn port to the next kept bend stays square: a bend is put in, turning the way the cable
        // goes on (so a cable that goes on downwards first runs across to its line, then down)
        const j = end === "a" ? 1 : p.length - 2, nx = end === "a" ? 2 : p.length - 3;
        const a0 = p[i0], b0 = p[j], c0 = p[nx];
        if (a0 && b0 && Math.abs(a0[0] - b0[0]) > 0.5 * k && Math.abs(a0[1] - b0[1]) > 0.5 * k) {
          const vertical = c0 ? Math.abs(c0[0] - b0[0]) < Math.abs(c0[1] - b0[1]) : Math.abs(a0[0] - b0[0]) < Math.abs(a0[1] - b0[1]);
          p.splice(end === "a" ? 1 : p.length - 1, 0, vertical ? [b0[0], a0[1]] : [a0[0], b0[1]]);
        }
      }
    }
    return p;
  }
  function coupledSide(m, n, k = 1) {
    const e = at(m, n.id).find((e) => n.ports?.[e.id] === "COUPLED");
    if (!e) return 1;
    const c = position(m, n, k),
      ps = e.pts,
      p = e.a === n.id ? ps : [...ps].reverse(),
      q = p.find((q) => Math.hypot(q[0] - c[0], q[1] - c[1]) > 0.001);
    if (!q) return 1;
    const a = angle(m, n);
    return -(q[0] - c[0]) * Math.sin(a) + (q[1] - c[1]) * Math.cos(a) < 0
      ? -1
      : 1;
  }
  function slots(n) {
    if (/^DC(?:\d+|_PENDING)$/.test(n.dev || ""))
      return [
        { slot: "IN", role: "IN", x: -11, y: 0 },
        { slot: "THRU", role: "THRU", x: 11, y: 0 },
        { slot: "COUPLED", role: "COUPLED", x: 0, y: 11 },
      ];
    const count = { SPL2: 2, SPL3: 3, POI: 1 }[n.dev];
    return count
      ? [
          { slot: "IN", role: "IN", x: -11, y: 0 },
          ...Array.from({ length: count }, (_, i) => ({
            slot: "OUT" + (i + 1),
            role: "OUT",
            x: 11,
            y: (i - (count - 1) / 2) * 11,
          })),
        ]
      : [];
  }
  function assignments(m, n) {
    const es = at(m, n.id),
      used = new Set(Object.keys(n.dummy_loads || {})),   // ports with a dummy load on them (no cable)
      out = {};
    for (const e of es) {
      const s = slots(n).find(
        (s) =>
          s.slot === n.port_slots?.[e.id] &&
          s.role === n.ports?.[e.id] &&
          !used.has(s.slot),
      );
      if (s) {
        out[e.id] = s.slot;
        used.add(s.slot);
      }
    }
    for (const e of es)
      if (!out[e.id]) {
        const s = slots(n).find(
          (s) => s.role === n.ports?.[e.id] && !used.has(s.slot),
        );
        if (s) {
          out[e.id] = s.slot;
          used.add(s.slot);
        }
      }
    return out;
  }
  function ports(m, n, k = 1, portK = k) {
    const p = position(m, n, k),
      a = angle(m, n),
      taken = assignments(m, n);
    return slots(n).map((v) => {
      const s = {
        ...v,
        y: v.role === "COUPLED" ? v.y * coupledSide(m, n, k) : v.y,
      };
      return {
        ...s,
        x: p[0] + (Math.cos(a) * s.x - Math.sin(a) * s.y) * portK,
        y: p[1] + (Math.sin(a) * s.x + Math.cos(a) * s.y) * portK,
        edge: Object.keys(taken).find((e) => taken[e] === s.slot) || null,
      };
    });
  }
  function name(n) {
    return /^DC(?:\d+|_PENDING)$/.test(n.dev || "")
      ? (n.dev === "DC_PENDING" ? "?" : n.dev.slice(2)) + " dB coupler"
      : {
          SPL2: "2-way splitter · 3.2 dB",
          SPL3: "3-way splitter · 5.4 dB",
          POI: "POI",
          PASSIVE_UNKNOWN: "Passive type / dB pending",
        }[n.dev] ||
          n.dev ||
          n.kind;
  }
  function glyph(m, n, k = 1) {
    const [x, y] = position(m, n, k),
      col =
        n.kind === "antenna"
          ? n.dev === "Panel"
            ? "#2563ab"
            : "#cf3434"
          : "#263c4c",
      w = 15 * k,
      h = 9 * k,
      r = 4.6 * k,
      a = (angle(m, n) * 180) / Math.PI;
    let shape = "";
    // a stair pass-through feed port is a FEED even when its From-floor cable is unknown (no upstream node)
    const st = n.kind === "source" ? (n.stair_pass ? "FEED" : host.RFCore.sourceType(n)) : "";
    if (n.kind === "source")
      // FEED (stair feed port): half the height of an ORU, its word bold and readable inside the box (user 2026-12-01:
      // feed 這個符號縮小一點；feed 那個字太模糊)
      shape = st === "FEED"
        ? `<rect x="${x - 6.2 * k}" y="${y - 3.3 * k}" width="${12.4 * k}" height="${6.6 * k}" rx="${1.4 * k}" fill="#d8efff" stroke="#526577"/><text x="${x}" y="${y + 1.5 * k}" text-anchor="middle" font-size="${4.3 * k}" font-weight="700" fill="#14181b" stroke="none">${st}</text>`
        : `<rect x="${x - 6 * k}" y="${y - 6 * k}" width="${12 * k}" height="${12 * k}" rx="${2 * k}" fill="${st === "ORU" ? "#f0b429" : "#eeeeee"}" stroke="#526577"/><text x="${x}" y="${y + 3 * k}" text-anchor="middle" font-size="${5 * k}" fill="#14181b">${st}</text>`;
    else if (n.kind === "antenna") {
      if (n.dev === "Yagi")
        shape = `<path d="M${x - r * 1.1},${y}H${x + r * 1.1}M${x - r * 0.5},${y - r * 0.8}V${y + r * 0.8}M${x + r * 0.1},${y - r * 0.6}V${y + r * 0.6}M${x + r * 0.7},${y - r * 0.42}V${y + r * 0.42}"/>`;
      else
        shape =
          (n.dev === "Panel"
            ? `<rect x="${x - r}" y="${y - r}" width="${2 * r}" height="${2 * r}" fill="white"/>`
            : `<circle cx="${x}" cy="${y}" r="${r}" fill="white"/>`) +
          `<path data-antenna-detail="true" d="M${x - r * 0.58},${y + r * 0.46}L${x},${y - r * 0.62}L${x + r * 0.58},${y + r * 0.46}Z"/>`;
    } else if (n.kind === "device") {
      if (n.dev === "PASSIVE_UNKNOWN")
        shape = `<path d="M${x},${y - 6 * k}L${x + 6 * k},${y}L${x},${y + 6 * k}L${x - 6 * k},${y}Z" stroke-dasharray="${2 * k} ${k}"/><text x="${x}" y="${y + 3 * k}" font-size="${8 * k}" text-anchor="middle" fill="${col}" stroke="none">?</text>`;
      else {
        const inner = /^DC/.test(n.dev)
          ? `M${-w * 0.18},${(coupledSide(m, n, k) * h) / 2}V0H${w * 0.2}`
          : n.dev === "POI"
            ? `M${-w * 0.2},0H${w * 0.2}M0,${-h * 0.3}V${h * 0.3}`
            : `M${-w / 2},0H${-w * 0.12}M${w / 2},${-h / 2}L${-w * 0.12},0L${w / 2},${h / 2}`;
        shape = `<g transform="translate(${x} ${y}) rotate(${a})"><rect x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" fill="white"/><path data-component-detail="true" d="${inner}"/></g>`;
      }
    } else if(n.connection_type==='ADAPTER')shape=`<rect data-adapter="true" x="${x-3*k}" y="${y-2*k}" width="${6*k}" height="${4*k}" fill="white"/><path d="M${x-k},${y-2*k}V${y+2*k}M${x+k},${y-2*k}V${y+2*k}"/>`;
    else shape = `<circle cx="${x}" cy="${y}" r="${1.7 * k}" fill="${col}"/>`;
    const displaced =
      Math.hypot(x - n.x, y - n.y) > 0.01
        ? `<path data-survey-leader="true" d="M${n.x},${n.y}L${x},${y}" stroke="#748596" stroke-dasharray="${2 * k} ${2 * k}" stroke-width="${0.5 * k}"/><circle cx="${n.x}" cy="${n.y}" r="${1.4 * k}" fill="#748596"/>`
        : "";
    let marks = "";
    if (n.kind === "device")
      for (const p of ports(m, n, k)) {
        const color = {
            IN: "#a76300",
            THRU: "#125aba",
            COUPLED: "#a41d82",
            OUT: "#08734e",
          }[p.role],
          size = 2.4 * k;
        const marker =
          p.role === "IN"
            ? `<path d="M${p.x - size},${p.y - size}L${p.x + size},${p.y}L${p.x - size},${p.y + size}Z"/>`
            : p.role === "COUPLED"
              ? `<path d="M${p.x},${p.y - size}L${p.x + size},${p.y}L${p.x},${p.y + size}L${p.x - size},${p.y}Z"/>`
              : `<rect x="${p.x - size}" y="${p.y - size}" width="${2 * size}" height="${2 * size}"/>`;
        // port name pushed outward from the symbol centre, and the first few units of the cable on this port drawn in the
        // port's colour, so each cable is seen to land on its port (user 2026-11-24: 哪條線是走哪個 port)
        const c0 = position(m, n, k), ul = Math.hypot(p.x - c0[0], p.y - c0[1]) || 1, ux = (p.x - c0[0]) / ul, uy = (p.y - c0[1]) / ul,
          tx = p.x + ux * 5.5 * k,
          ty = p.y + uy * 5.5 * k + 1.6 * k,
          anchor = ux > 0.35 ? "start" : ux < -0.35 ? "end" : "middle";
        if (p.edge && m.edges?.[p.edge]) {
          const e = m.edges[p.edge], ps = points(m, e, k), seq = e.a === n.id ? ps : [...ps].reverse(),
            q = seq.find((v) => Math.hypot(v[0] - p.x, v[1] - p.y) > 0.5 * k);
          if (q) { const L = Math.hypot(q[0] - p.x, q[1] - p.y), s2 = Math.min(L, 7 * k);
            marks += `<path data-port-stub="${p.slot}" pointer-events="none" d="M${p.x},${p.y}L${p.x + (q[0] - p.x) / L * s2},${p.y + (q[1] - p.y) / L * s2}" stroke="${color}" stroke-width="${1.6 * k}" stroke-linecap="round" opacity="0.9"/>`; }
        }
        // dummy load on this port: a short stub and a small "DL" box, in grey
        const dl = n.dummy_loads?.[p.slot];
        if (dl) {
          const c = position(m, n, k), ux = (p.x - c[0]) / (Math.hypot(p.x - c[0], p.y - c[1]) || 1), uy = (p.y - c[1]) / (Math.hypot(p.x - c[0], p.y - c[1]) || 1),
            bx = p.x + ux * 7 * k, by = p.y + uy * 7 * k;
          marks += `<g data-dummy-load="${p.slot}" stroke="#4b5563" stroke-width="${0.7 * k}"><title>${esc(dl.label || "Dummy load")}</title><path d="M${p.x},${p.y}L${bx - ux * 3 * k},${by - uy * 3 * k}"/><rect x="${bx - 3.4 * k}" y="${by - 2.2 * k}" width="${6.8 * k}" height="${4.4 * k}" rx="${0.6 * k}" fill="#e5e7eb"/><text x="${bx}" y="${by + 1.5 * k}" text-anchor="middle" font-size="${3.6 * k}" fill="#111827" stroke="none" font-weight="700">DL</text></g>`;
        }
        marks += `<g data-port-symbol="${p.slot}" transform="${p.role==='IN'?`rotate(${a} ${p.x} ${p.y})`:''}" fill="${color}" stroke="white" stroke-width="${0.5 * k}">${marker}</g><text data-port="${p.slot}" x="${tx}" y="${ty}" text-anchor="${anchor}" font-size="${4.5 * k}" fill="${color}" stroke="white" stroke-width="${1.1 * k}" paint-order="stroke">${p.slot}</text>`;
      }
    return `<g data-node-id="${esc(n.id)}" fill="none" stroke="${col}" stroke-width="${1.1 * k}" stroke-linejoin="round"><title>${esc((n.label || n.id) + " | " + name(n))}</title>${displaced}${shape}${marks}</g>`;
  }
  host.RFPlan = {
    position,
    points,
    ports,
    assignments,
    slots,
    glyph,
    name,
    angle,
  };
  if (typeof module !== "undefined") module.exports = host.RFPlan;
})(typeof globalThis === "undefined" ? this : globalThis);
