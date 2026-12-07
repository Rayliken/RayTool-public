/* RayTool 定位 — route finding (user 2026-12-07: 我希望有自動尋路功能，電梯樓梯通往不同樓層).
   The walk data comes with the project from the GPS site pack (scripts/integration/gps-walk.py): per floor a 0.2 m grid
   from the CAD underlay (outside the building / free / a thin line / a wall), the stairs and lifts on that floor with the
   walking distance between each pair, and floor-to-floor matrices (canvas to canvas).
   - On one floor: A* / Dijkstra on the grid (8 neighbours, no cutting corners). Free cells cost 1; a thin line (door leaf,
     glass, fixture) 5 and a wall 40, so a route keeps to the floor and the doors that are drawn, and crosses a wall only
     where the drawing shows no door (that part is marked, the page draws it dashed). Then straight lines wherever the
     floor is clear.
   - Between floors: Dijkstra over the stairs and lifts. A stair joins the next floor up or down with the same stair label
     (where the floor-to-floor matrix puts the two within 15 m); a lift joins every floor of its group. A level of stairs
     counts as 25 m of walking up and 20 m down; a lift as 40 m (waiting) plus 4 m a level.
   - Stairs marked (SZ) in the drawings, and lifts beside them, are left out unless asked for (the Shenzhen side).
   Pure functions, no page state: window.RayRoute (the Node tests load this file too). */
(function (root) {
  "use strict";
  const SQ2 = Math.SQRT2;
  const COST = { stairUp: 25, stairDown: 20, liftWait: 40, liftLevel: 4 };
  const SNAP_M = 15;      // a start or an end this far from anywhere walkable has no route
  const SAME_STAIR_M = 15; // a stair label on the next floor is the same stair when the floor matrix puts it this close
  const AT_M = 4;          // a start or an end this close to a stair / lift label is at it (no walk out of its room and back)
  const DX = [1, -1, 0, 0, 1, 1, -1, -1], DY = [0, 0, 1, -1, 1, -1, 1, -1];

  // ---------- binary heap of (key, cell) in typed arrays ----------
  function Heap(cap) { this.k = new Float64Array(cap); this.v = new Int32Array(cap); this.n = 0; }
  Heap.prototype.push = function (key, val) {
    if (this.n === this.k.length) {
      const k = new Float64Array(this.n * 2), v = new Int32Array(this.n * 2);
      k.set(this.k); v.set(this.v); this.k = k; this.v = v;
    }
    const K = this.k, V = this.v;
    let i = this.n++;
    while (i > 0) { const p = (i - 1) >> 1; if (K[p] <= key) break; K[i] = K[p]; V[i] = V[p]; i = p; }
    K[i] = key; V[i] = val;
  };
  Heap.prototype.pop = function () {
    const K = this.k, V = this.v, top = V[0], n = --this.n;
    if (n > 0) {
      const key = K[n], val = V[n];
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && K[c + 1] < K[c]) c++;
        if (K[c] >= key) break;
        K[i] = K[c]; V[i] = V[c]; i = c;
      }
      K[i] = key; V[i] = val;
    }
    return top;
  };

  // ---------- one floor's grid ----------
  function bytes64(s) {
    const raw = atob(s), out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  // cell classes, row by row: LEB128 of (run length << 2 | class); 0 outside, 1 free, 2 thin line, 3 wall
  function decode(F) {
    const g = F.grid, n = g.w * g.h, cls = new Uint8Array(n), b = bytes64(F.rle);
    let at = 0, v = 0, sh = 0;
    for (let i = 0; i < b.length; i++) {
      v += (b[i] & 127) * 2 ** sh;
      if (b[i] & 128) { sh += 7; continue; }
      const len = Math.floor(v / 4), c = v % 4;
      if (c) cls.fill(c, at, Math.min(n, at + len));
      at += len; v = 0; sh = 0;
    }
    return cls;
  }
  // connected areas of the cells where ok(class) (4 neighbours: a diagonal move needs both side cells, so this is what
  // the search can reach)
  function label(cls, w, h, ok) {
    const n = w * h, lab = new Int32Array(n), stack = new Int32Array(n), size = [0];
    let L = 0;
    for (let s = 0; s < n; s++) {
      if (!ok[cls[s]] || lab[s]) continue;
      let sp = 0, cnt = 0;
      lab[s] = ++L; stack[sp++] = s;
      while (sp) {
        const i = stack[--sp], x = i % w;
        cnt++;
        if (x > 0 && ok[cls[i - 1]] && !lab[i - 1]) { lab[i - 1] = L; stack[sp++] = i - 1; }
        if (x < w - 1 && ok[cls[i + 1]] && !lab[i + 1]) { lab[i + 1] = L; stack[sp++] = i + 1; }
        if (i >= w && ok[cls[i - w]] && !lab[i - w]) { lab[i - w] = L; stack[sp++] = i - w; }
        if (i < n - w && ok[cls[i + w]] && !lab[i + w]) { lab[i + w] = L; stack[sp++] = i + w; }
      }
      size.push(cnt);
    }
    return { lab, size: Int32Array.from(size) };
  }
  // the last few floors used, decoded (a big floor is a few MB)
  const CACHE = new WeakMap(), KEEP = 4;
  function floor(W, f) {
    const src = W?.floors?.[f];
    if (!src?.grid || !src.rle) return null;
    let c = CACHE.get(W);
    if (!c) CACHE.set(W, (c = new Map()));
    if (c.has(f)) { const F = c.get(f); c.delete(f); c.set(f, F); return F; }
    const g = src.grid, cls = decode(src), cellM = W.cell_m || 0.2, k = W.cost || {};
    const cost = Float64Array.from([0, +k[1] || 1, +k[2] || 5, +k[3] || 40]);
    const { lab } = label(cls, g.w, g.h, [0, 1, 1, 1]), fr = label(cls, g.w, g.h, [0, 1, 0, 0]);
    const F = { f, w: g.w, h: g.h, x0: g.x0, y0: g.y0, cs: g.cs, cellM, mpu: cellM / g.cs, cls, cost, lab, flab: fr.lab, fsize: fr.size,
      minFree: Math.round(2 / (cellM * cellM)), src };
    c.set(f, F);
    while (c.size > KEEP) c.delete(c.keys().next().value);
    return F;
  }
  const cellOf = (F, x, y) => { const gx = Math.floor((x - F.x0) / F.cs), gy = Math.floor((y - F.y0) / F.cs); return gx >= 0 && gy >= 0 && gx < F.w && gy < F.h ? gy * F.w + gx : -1; };
  const centre = (F, i) => [F.x0 + ((i % F.w) + 0.5) * F.cs, F.y0 + (Math.floor(i / F.w) + 0.5) * F.cs];

  // the nearest free cell within maxM metres, in a free area of 2 m² or more if there is one (not a gap between two lines)
  function snap(F, x, y, maxM) {
    const gx = (x - F.x0) / F.cs, gy = (y - F.y0) / F.cs, R = Math.ceil((maxM ?? SNAP_M) / F.cellM);
    const cx = Math.floor(gx), cy = Math.floor(gy);
    let best = -1, bd = Infinity, any = -1, ad = Infinity;
    for (let r = 0; r <= R; r++) {
      if (r - 1 > Math.sqrt(bd)) break;
      for (let yy = cy - r; yy <= cy + r; yy++) {
        if (yy < 0 || yy >= F.h) continue;
        const edge = yy === cy - r || yy === cy + r;
        for (let xx = cx - r; xx <= cx + r; xx += edge ? 1 : 2 * r || 1) {
          if (xx < 0 || xx >= F.w) continue;
          const i = yy * F.w + xx;
          if (F.cls[i] !== 1) continue;
          const d = (xx + 0.5 - gx) ** 2 + (yy + 0.5 - gy) ** 2;
          if (d > R * R) continue;
          if (F.fsize[F.flab[i]] >= F.minFree) { if (d < bd) { bd = d; best = i; } }
          else if (d < ad) { ad = d; any = i; }
        }
      }
    }
    return best >= 0 ? best : any;
  }

  // A* to goal (goal >= 0), or Dijkstra until every cell in targets (a Set) is reached. hit(cell, d) is told of each
  // target reached; the search also ends once the distance passes hit.bound.
  function search(F, src, goal, targets, hit) {
    const w = F.w, h = F.h, cls = F.cls, C = F.cost, n = w * h;
    const dist = new Float32Array(n).fill(Infinity), par = new Int32Array(n).fill(-1), done = new Uint8Array(n);
    const astar = goal >= 0, gx = astar ? goal % w : 0, gy = astar ? (goal - gx) / w : 0;
    let left = targets ? targets.size : 0;
    const heap = new Heap(4096);
    dist[src] = 0; heap.push(0, src);
    while (heap.n) {
      const i = heap.pop();
      if (done[i]) continue;
      done[i] = 1;
      if (i === goal) break;
      const di = dist[i];
      if (left && targets.has(i)) { if (hit) hit(i, di); if (--left === 0) break; }
      if (hit && di > hit.bound) break;
      const x = i % w, y = (i - x) / w, ci = C[cls[i]];
      for (let k = 0; k < 8; k++) {
        const nx = x + DX[k], ny = y + DY[k];
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx, cj = C[cls[j]];
        if (!cj || done[j]) continue;
        if (k > 3 && (!cls[y * w + nx] || !cls[ny * w + x])) continue;
        // a step costs its length times the mean of the two cells' costs (as gps-walk.py)
        const nd = di + (k > 3 ? SQ2 : 1) * (ci + cj) / 2;
        if (nd < dist[j]) {
          dist[j] = nd; par[j] = i;
          let key = nd;
          if (astar) { const ax = nx > gx ? nx - gx : gx - nx, ay = ny > gy ? ny - gy : gy - ny; key += ax > ay ? ax + (SQ2 - 1) * ay : ay + (SQ2 - 1) * ax; }
          heap.push(key, j);
        }
      }
    }
    return { dist, par, done };
  }
  function trace(par, from) { const out = []; for (let i = from; i >= 0; i = par[i]) out.push(i); return out; }

  // a straight line between two points (cell units) crosses only free cells (through a corner: both side cells)
  function clear(F, ax, ay, bx, by) {
    const w = F.w, cls = F.cls, X = Math.floor(bx), Y = Math.floor(by), dx = bx - ax, dy = by - ay, sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1;
    let x = Math.floor(ax), y = Math.floor(ay);
    const tdx = dx ? Math.abs(1 / dx) : Infinity, tdy = dy ? Math.abs(1 / dy) : Infinity;
    let tx = dx ? (sx > 0 ? x + 1 - ax : ax - x) * tdx : Infinity, ty = dy ? (sy > 0 ? y + 1 - ay : ay - y) * tdy : Infinity;
    for (let guard = 0; guard < 200000; guard++) {
      if (cls[y * w + x] !== 1) return false;
      if (x === X && y === Y) return true;
      if (Math.abs(tx - ty) < 1e-9) {
        if (cls[y * w + x + sx] !== 1 || cls[(y + sy) * w + x] !== 1) return false;
        x += sx; y += sy; tx += tdx; ty += tdy;
      } else if (tx < ty) { x += sx; tx += tdx; } else { y += sy; ty += tdy; }
    }
    return false;
  }
  // grid path (cells, in walking order) -> few points: from each point, as far along as the line of sight is clear.
  // Returns the points (cell units) and, per stretch between two points, whether it crosses a wall.
  function straighten(F, cells) {
    const P = cells.map((i) => [(i % F.w) + 0.5, Math.floor(i / F.w) + 0.5]), at = [0];
    let i = 0;
    while (i < P.length - 1) {
      let best = i + 1, miss = 0;
      for (let k = i + 2; k < P.length; k++) {
        if (clear(F, P[i][0], P[i][1], P[k][0], P[k][1])) { best = k; miss = 0; } else if (++miss > 40) break;
      }
      at.push(best); i = best;
    }
    const wall = [];
    for (let q = 1; q < at.length; q++) { let w = false; for (let k = at[q - 1]; k <= at[q] && !w; k++) w = F.cls[cells[k]] === 3; wall.push(w); }
    return { pts: at.map((k) => P[k]), wall };
  }

  // ---------- polylines ----------
  function lengthOf(pts) { let s = 0; for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return s; }
  // nearest point on the line: distance d, how far along s, the segment index, the point
  function project(pts, x, y) {
    let best = { d: Infinity, s: 0, seg: 0, pt: pts[0] }, run = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy, l = Math.sqrt(l2);
      const t = l2 ? Math.min(1, Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy) / l2)) : 0, px = a[0] + t * dx, py = a[1] + t * dy, d = Math.hypot(x - px, y - py);
      if (d < best.d - 1e-9) best = { d, s: run + t * l, seg: i - 1, pt: [px, py] };
      run += l;
    }
    if (pts.length === 1) best = { d: Math.hypot(x - pts[0][0], y - pts[0][1]), s: 0, seg: 0, pt: pts[0] };
    return best;
  }
  // the point s along the line, and the direction there
  function along(pts, s) {
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (s <= l || i === pts.length - 1) { const t = l ? Math.min(1, Math.max(0, s / l)) : 0; return { pt: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], dir: [b[0] - a[0], b[1] - a[1]] }; }
      s -= l;
    }
    return { pt: pts[pts.length - 1], dir: [0, 0] };
  }

  // ---------- floors and connectors ----------
  const apply = (T, x, y) => [T[0] * x + T[2] * y + T[4], T[1] * x + T[3] * y + T[5]];
  const compose = (B, A) => [B[0] * A[0] + B[2] * A[1], B[1] * A[0] + B[3] * A[1], B[0] * A[2] + B[2] * A[3], B[1] * A[2] + B[3] * A[3], B[0] * A[4] + B[2] * A[5] + B[4], B[1] * A[4] + B[3] * A[5] + B[5]];
  // canvas of floor a -> canvas of floor b: direct, or through one floor in between
  function tf(W, a, b) {
    const T = W?.tf || {};
    if (a === b) return [1, 0, 0, 1, 0, 0];
    if (T[a + ">" + b]) return T[a + ">" + b];
    for (const c of W.order || Object.keys(W.floors || {})) if (T[a + ">" + c] && T[c + ">" + b]) return compose(T[c + ">" + b], T[a + ">" + c]);
    return null;
  }
  const mpuOf = (W, f) => { const g = W.floors[f]?.grid; return g ? (W.cell_m || 0.2) / g.cs : null; };
  function connName(c) {
    if (!c) return "";
    if (c.kind === "lift") return "電梯" + (c.near ? `（${c.near} 旁）` : "");
    return `${c.name || c.id.replace(/^stair:/, "")} 樓梯${c.zone === "SZ" ? "（SZ）" : ""}`;
  }
  // a lift is on the Shenzhen side when the stair nearest to it is, on most of its floors
  function liftZones(W) {
    const vote = {};
    for (const [f, F] of Object.entries(W.floors || {})) {
      const m = mpuOf(W, f);
      for (const c of F.conn || []) {
        if (c.kind !== "lift") continue;
        let best = null, bd = 30;
        for (const s of F.conn) if (s.kind === "stair") { const d = Math.hypot(s.x - c.x, s.y - c.y) * m; if (d < bd) { bd = d; best = s; } }
        const v = (vote[c.id] ??= { sz: 0, n: 0 });
        v.n++; if (best?.zone === "SZ") v.sz++;
      }
    }
    const out = {};
    for (const [id, v] of Object.entries(vote)) out[id] = v.sz * 2 > v.n ? "SZ" : "";
    return out;
  }
  // the stairs and lifts as one graph (per set of options)
  const GRAPHS = new WeakMap();
  function graph(W, opt) {
    const key = (opt.sz ? "s" : "") + (opt.noStairs ? "n" : "");
    let byKey = GRAPHS.get(W);
    if (!byKey) GRAPHS.set(W, (byKey = {}));
    if (byKey[key]) return byKey[key];
    const order = W.order || Object.keys(W.floors), lz = liftZones(W), nodes = [], at = {}, byFloor = {};
    for (const f of order) {
      const F = W.floors[f];
      if (!F) continue;
      at[f] = []; byFloor[f] = [];
      F.conn.forEach((c, i) => {
        const zone = c.kind === "lift" ? lz[c.id] : c.zone;
        if ((!opt.sz && zone === "SZ") || (opt.noStairs && c.kind === "stair")) { at[f][i] = -1; return; }
        at[f][i] = nodes.length; byFloor[f].push(nodes.length);
        nodes.push({ f, i, c, zone, cell: c.cell ? c.cell[1] * F.grid.w + c.cell[0] : -1 });
      });
    }
    const adj = nodes.map(() => []);
    for (const [k, n] of nodes.entries()) {
      const row = W.floors[n.f].dist?.[n.i];
      if (!row) continue;
      row.forEach((d, j) => { const t = at[n.f][j]; if (d != null && t >= 0 && t !== k) adj[k].push([t, d, "walk"]); });
    }
    const byId = {};
    nodes.forEach((n, k) => (byId[n.c.id] ??= []).push(k));
    const lv = (f) => order.indexOf(f);
    for (const [id, ks] of Object.entries(byId)) {
      ks.sort((a, b) => lv(nodes[a].f) - lv(nodes[b].f));
      if (id.startsWith("stair:")) {
        for (let q = 1; q < ks.length; q++) {
          const A = nodes[ks[q - 1]], B = nodes[ks[q]], T = tf(W, A.f, B.f);
          if (T) { const p = apply(T, A.c.x, A.c.y); if (Math.hypot(p[0] - B.c.x, p[1] - B.c.y) * mpuOf(W, B.f) > SAME_STAIR_M) continue; }
          const n = lv(B.f) - lv(A.f);
          adj[ks[q - 1]].push([ks[q], COST.stairUp * n, "stair"]);
          adj[ks[q]].push([ks[q - 1], COST.stairDown * n, "stair"]);
        }
      } else if (id.startsWith("lift:")) {
        for (const a of ks) for (const b of ks) if (a !== b) adj[a].push([b, COST.liftWait + COST.liftLevel * Math.abs(lv(nodes[a].f) - lv(nodes[b].f)), "lift"]);
      }
    }
    const radj = nodes.map(() => []);
    adj.forEach((es, a) => { for (const [b, c, t] of es) radj[b].push([a, c, t]); });
    return (byKey[key] = { nodes, adj, radj, byFloor });
  }

  // ---------- the route ----------
  const GOALS = new WeakMap(); // per walk data: the goal side of the last plan
  // start, goal: { f, x, y } in each floor's canvas units. opt: { sz: use the Shenzhen side, noStairs: lifts only }
  function plan(W, start, goal, opt) {
    opt = opt || {};
    const fail = (why) => ({ ok: false, why });
    const FS = floor(W, start.f), FG = floor(W, goal.f);
    if (!FS) return fail(`${start.f} 沒有步行資料`);
    if (!FG) return fail(`${goal.f} 沒有步行資料`);
    const s = snap(FS, start.x, start.y), g = snap(FG, goal.x, goal.y);
    if (s < 0) return fail("你的位置附近 15 m 內，圖上找不到可以走的地方");
    if (g < 0) return fail("目標附近 15 m 內，圖上找不到可以走的地方");
    const legs = [];
    if (FS === FG && FS.lab[s] === FS.lab[g]) {
      const r = search(FS, s, g);
      legs.push({ type: "walk", f: start.f, cells: trace(r.par, g).reverse(), from: null, to: null });
      return finish(W, legs, start, goal);
    }
    const G = graph(W, opt), N = G.nodes.length, START = N, GOAL = N + 1;
    const startT = new Map(), goalT = new Map(), add = (M, c, k) => (M.get(c) || M.set(c, []).get(c)).push(k);
    for (const k of G.byFloor[start.f] || []) { const n = G.nodes[k]; if (n.cell >= 0 && FS.lab[n.cell] === FS.lab[s]) add(startT, n.cell, k); }
    for (const k of G.byFloor[goal.f] || []) { const n = G.nodes[k]; if (n.cell >= 0 && FG.lab[n.cell] === FG.lab[g]) add(goalT, n.cell, k); }
    const none = (f) => !(G.byFloor[f] || []).length;
    if (FS !== FG && none(start.f)) return fail(`${start.f} 的圖上沒有樓梯或電梯，路線出不了這層`);
    if (FS !== FG && none(goal.f)) return fail(`${goal.f} 的圖上沒有樓梯或電梯，路線到不了這層`);
    if (!startT.size) return fail(FS === FG ? "圖上這兩處不相連，附近也沒有樓梯或電梯" : "你所在的地方，圖上連不到任何樓梯或電梯");
    if (!goalT.size) return fail("目標所在的地方，圖上連不到任何樓梯或電梯");
    // 1. from the goal: the walk to each stair / lift of its floor, then backwards through the graph: the cost from
    //    every stair / lift to the goal, and the next one on the way. Kept for the next plan to the same goal (walking
    //    on, a new floor: only step 2 runs again).
    const gkey = `${goal.f}|${g}|${opt.sz ? 1 : 0}${opt.noStairs ? 1 : 0}`;
    let GC = GOALS.get(W);
    if (!GC || GC.key !== gkey) {
      const rg = search(FG, g, -1, new Set(goalT.keys()));
      const H = new Float64Array(N + 2).fill(Infinity), next = new Int32Array(N + 2).fill(-1), via = new Array(N + 2), done = new Uint8Array(N + 2);
      const heap = new Heap(256), at = new Uint8Array(N + 2);
      for (const [c, ks] of goalT) { const d = rg.dist[c]; if (d < Infinity) for (const k of ks) { H[k] = d * FG.cellM; next[k] = GOAL; via[k] = "walk"; } }
      for (const k of G.byFloor[goal.f] || []) {
        const d = Math.hypot(G.nodes[k].c.x - goal.x, G.nodes[k].c.y - goal.y) * FG.mpu;
        if (d <= AT_M && d < H[k]) { H[k] = d; next[k] = GOAL; via[k] = "walk"; at[k] = 1; }
      }
      for (let k = 0; k < N; k++) if (H[k] < Infinity) heap.push(H[k], k);
      while (heap.n) {
        const u = heap.pop();
        if (done[u]) continue;
        done[u] = 1;
        for (const [v, c, t] of G.radj[u]) if (H[u] + c < H[v]) { H[v] = H[u] + c; next[v] = u; via[v] = t; heap.push(H[v], v); }
      }
      GOALS.set(W, (GC = { key: gkey, rg, H, next, via, at }));
    }
    const { rg, H, next, via, at } = GC;
    // 2. from you: the walk to the stairs / lifts of your floor, until none further away can do better (one further
    //    away costs at least that walk plus the least any of them still needs)
    let best = Infinity, first = -1, hmin = Infinity, atStart = false;
    for (const ks of startT.values()) for (const k of ks) hmin = Math.min(hmin, H[k]);
    for (const k of G.byFloor[start.f] || []) {
      const d = Math.hypot(G.nodes[k].c.x - start.x, G.nodes[k].c.y - start.y) * FS.mpu;
      if (d <= AT_M && d + H[k] < best) { best = d + H[k]; first = k; atStart = true; }
    }
    const hit = (c, d) => { for (const k of startT.get(c)) { const t = d * FS.cellM + H[k]; if (t < best) { best = t; first = k; atStart = false; } } hit.bound = (best - hmin) / FS.cellM; };
    hit.bound = best < Infinity ? (best - hmin) / FS.cellM : Infinity;
    const rs = search(FS, s, -1, new Set(startT.keys()), hit);
    if (first < 0) return fail(`找不到由 ${start.f} 到 ${goal.f} 可以走的樓梯或電梯${opt.sz ? "" : "（深圳區的不計）"}`);
    const seq = [START];
    for (let v = first; v >= 0 && v !== GOAL; v = next[v]) seq.push(v);
    seq.push(GOAL);
    for (let q = 1; q < seq.length; q++) {
      const a = seq[q - 1], b = seq[q], t = a === START ? "walk" : via[a], A = G.nodes[a], B = G.nodes[b];
      if (t === "walk") {
        let f, cells;
        if (a === START) { f = start.f; cells = atStart ? [] : trace(rs.par, B.cell).reverse(); }
        else if (b === GOAL) { f = goal.f; cells = at[a] ? [] : trace(rg.par, A.cell); }
        else {
          f = A.f;
          const F = floor(W, f), r = search(F, A.cell, B.cell);
          cells = r.done[B.cell] ? trace(r.par, B.cell).reverse() : [A.cell, B.cell];
        }
        legs.push({ type: "walk", f, cells, from: a === START ? null : A, to: b === GOAL ? null : B });
      } else {
        const last = legs[legs.length - 1];
        if (last && last.type === t && last.id === A.c.id && last.to === A.f) { last.to = B.f; last.b = B; }
        else legs.push({ type: t, id: A.c.id, from: A.f, to: B.f, a: A, b: B });
      }
    }
    return finish(W, legs, start, goal, best);
  }
  // grid cells -> straight lines in canvas units, from the real start to the real goal; transfers named
  function finish(W, legs, start, goal, cost) {
    const order = W.order || Object.keys(W.floors), out = [];
    let walk = 0, levels = 0;
    for (const L of legs) {
      if (L.type === "walk") {
        // from the real start (or the stair / lift) to the first cell, the straightened grid path, on to the real end;
        // wall[i]: the stretch from point i to i + 1 crosses a wall
        const F = floor(W, L.f), st = L.cells.length ? straighten(F, L.cells) : { pts: [], wall: [] }, grid = st.pts.map(([cx, cy]) => [F.x0 + cx * F.cs, F.y0 + cy * F.cs]);
        const pts = [L.from ? [L.from.c.x, L.from.c.y] : [start.x, start.y], ...grid, L.to ? [L.to.c.x, L.to.c.y] : [goal.x, goal.y]];
        const flags = [false, ...st.wall, false], P = [pts[0]], wall = [];
        for (let i = 1; i < pts.length; i++) {
          if (Math.hypot(pts[i][0] - P[P.length - 1][0], pts[i][1] - P[P.length - 1][1]) < 1e-6) continue;
          P.push(pts[i]); wall.push(flags[i - 1]);
        }
        const len = lengthOf(P), m = len * F.mpu, to = L.to ? { kind: L.to.c.kind, id: L.to.c.id, name: connName(L.to.c) } : { kind: "goal" };
        walk += m;
        // past a stair / lift without taking it (an end at its label): one walk
        const q = out[out.length - 1];
        if (q && q.type === "walk" && q.f === L.f) { q.pts.push(...P.slice(1)); q.wall.push(...wall); q.len += len; q.m += m; q.to = to; }
        else out.push({ type: "walk", f: L.f, pts: P, wall, len, m, to });
      } else {
        const n = order.indexOf(L.to) - order.indexOf(L.from);
        levels += Math.abs(n);
        out.push({ type: L.type, id: L.id, from: L.from, to: L.to, up: n > 0, levels: Math.abs(n), name: connName(L.a.c),
          at: [L.a.c.x, L.a.c.y], arrive: [L.b.c.x, L.b.c.y] });
      }
    }
    return { ok: true, legs: out, walk_m: walk, levels, cost: cost ?? walk, start: { ...start }, goal: { ...goal } };
  }

  // the stair or lift you stand at (within m metres) and the same one on floor b, if it goes there
  function connectorAt(W, a, x, y, b, m = 8) {
    const A = W?.floors?.[a], B = W?.floors?.[b], k = mpuOf(W, a);
    if (!A || !B || !k) return null;
    let best = null;
    for (const c of A.conn) {
      const d = Math.hypot(c.x - x, c.y - y) * k;
      if (d > m || (best && d >= best.d)) continue;
      const o = B.conn.find((q) => q.id === c.id);
      if (!o) continue;
      const T = tf(W, a, b);
      if (T && c.kind === "stair") { const p = apply(T, c.x, c.y); if (Math.hypot(p[0] - o.x, p[1] - o.y) * mpuOf(W, b) > SAME_STAIR_M) continue; }
      best = { d, c, o, name: connName(o) };
    }
    return best;
  }

  root.RayRoute = { plan, floor, snap, search, straighten, clear, project, along, lengthOf, tf, apply, connectorAt, connName, graph, COST };

  // as a worker (gps.js plans off the page's thread, so the map keeps moving): { walk } once, then { id, plan }
  if (typeof window === "undefined" && typeof importScripts === "function") {
    let W = null;
    self.onmessage = (e) => {
      const m = e.data || {};
      if (m.walk) W = m.walk;
      if (m.warm && W) { try { floor(W, m.warm); graph(W, m.opt || {}); } catch (x) {} }
      if (!m.plan) return;
      let r;
      try { r = W ? plan(W, m.plan.start, m.plan.goal, m.plan.opt) : { ok: false, why: "沒有步行資料" }; }
      catch (x) { r = { ok: false, why: "路線計算出錯（" + (x.message || x) + "）" }; }
      self.postMessage({ id: m.id, r });
    };
  }
})(typeof window !== "undefined" ? window : globalThis);
