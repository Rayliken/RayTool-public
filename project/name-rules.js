/* Naming rules (user 2026-12-04: label 的自動命名要有一個可以手動可編輯如何自動命名的功能).
   Right panel › 命名規則: one template per kind of automatic name. A template is plain text with tokens:
     {floor} floor (L1, B2 …) · {band} band (H / L) · {n} serial number, {n:3} zero-padded to 3 digits
     {ant} the antenna number (jumpers only, e.g. 012 of …-ANT-A012)
   The next serial is one more than the highest number already used by names that fit the same template, and a name
   already in use is never given again. A blank template keeps the built-in rule (RFCore, unchanged).
   Templates are kept per floor in meta.name_rules (saved with the floor JSON and the .raytool pack); 套用到所有樓層
   copies the current floor's templates to every floor. Only new names follow a template: existing names never change. */
(() => {
  "use strict";
  const C = window.RFCore;
  if (!C) return;
  const PROJ = "PRJ-RS".split("-")[0]; // project code at the start of a name (PRJ in the public tool)
  const KINDS = [
    ["ANT", "天線"], ["CPL", "Coupler"], ["SPL", "Splitter"], ["POI", "POI"],
    ["LINK", "電纜"], ["JUMPER", "天線跳線"], ["ORU", "訊號源"], ["TP", "TestPoint"],
  ];
  const orig = { nextLabel: C.nextLabel, nextDevice: C.nextDevice, nextConnectionLabel: C.nextConnectionLabel, nextSource: C.nextSource };

  // the built-in rules written as templates (what a blank template means)
  function defaults(m) {
    const a = C.pattern(m, "ANT");
    return {
      ANT: `${PROJ}-RS-{floor}-{band}-ANT-${a.letter || ""}{n:${a.width || 3}}`,
      CPL: `${PROJ}-RS-{floor}-{band}-CPL-{n:3}`,
      SPL: `${PROJ}-RS-{floor}-{band}-SPL-{n:3}`,
      POI: `${PROJ}-RS-{floor}-{band}-POI-{n:3}`,
      LINK: "{floor} Link {n:2}",
      JUMPER: "{floor} Jumper {ant}",
      ORU: "ORU-{n:3}",
      TP: `${PROJ}-{floor}-TP-{n:3}`,
    };
  }
  const custom = (m, k) => {
    const t = String(m?.meta?.name_rules?.[k] || "").trim();
    return t && t !== defaults(m)[k] ? t : null;
  };
  const tokens = (m, extra = {}) => ({ floor: String(m.meta?.floor || "B1").toUpperCase(), band: String(m.meta?.band || "H").toUpperCase(), ant: "", ...extra });
  const fill = (t, tok, n) => t.replace(/\{(floor|band|ant)\}/g, (_, k) => tok[k] ?? "").replace(/\{n(?::(\d+))?\}/g, (_, w) => String(n).padStart(+w || 1, "0"));
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  function next(t, tok, used) {
    const up = new Set([...used].map((s) => String(s || "").trim().toUpperCase()));
    const taken = (s) => up.has(s.toUpperCase()) || up.has(C.logicalLabel(s));
    if (!/\{n(?::\d+)?\}/.test(t)) {
      // no serial (e.g. a jumper named after its antenna): the name itself, then "(2)", "(3)" … if it is taken
      const base = fill(t, tok, 0);
      if (!taken(base)) return base;
      let i = 2;
      while (taken(`${base} (${i})`)) i++;
      return `${base} (${i})`;
    }
    const re = new RegExp("^" + t.split(/(\{n(?::\d+)?\})/).map((p) => (/^\{n/.test(p) ? "(\\d+)" : esc(fill(p, tok, 0)))).join("") + "$", "i");
    let n = 0;
    for (const s of used) { const x = String(s || "").trim().match(re); if (x) n = Math.max(n, +x[1]); }
    let name;
    do name = fill(t, tok, ++n); while (taken(name));
    return name;
  }
  const nodeLabels = (m) => [...Object.values(m.nodes || {}), ...Object.values(m.edges || {})].map((o) => o.label).concat(m.meta?.reserved_ids || []);
  const deviceKind = (dev) => (/^DC/.test(dev || "") ? "CPL" : dev === "POI" ? "POI" : "SPL");
  const antCode = (a) => String(a?.label || "").match(/ANT-[A-Z]?(\d+)/i)?.[1] || "";
  const tpNames = (m) => { const d = m.meta?.test_points || {}; return [...(d.tps || []), ...(d.stair_readings || [])].map((x) => x.name || x.tp); };

  // RFCore's automatic names follow a custom template when there is one, the built-in rule otherwise
  C.nextLabel = (m, kind) => (kind === "ANT" && custom(m, "ANT") ? next(custom(m, "ANT"), tokens(m), nodeLabels(m)) : orig.nextLabel(m, kind));
  C.nextDevice = (m, dev) => { const k = deviceKind(dev), t = custom(m, k); return t ? next(t, tokens(m), nodeLabels(m)) : orig.nextDevice(m, dev); };
  C.nextSource = (m) => { const t = custom(m, "ORU"); return t ? next(t, tokens(m), Object.values(m.nodes || {}).map((n) => n.label)) : orig.nextSource(m); };
  C.nextConnectionLabel = (m, edge) => {
    const ant = [m.nodes?.[edge.a], m.nodes?.[edge.b]].find((n) => n?.kind === "antenna"), code = antCode(ant),
      k = ant && code ? "JUMPER" : "LINK", t = custom(m, k);
    if (!t) return orig.nextConnectionLabel(m, edge);
    return next(t, tokens(m, { ant: code }), Object.values(m.edges || {}).filter((e) => e.id !== edge.id).map((e) => e.label));
  };

  // the next name of a kind with template t (undefined = the floor's current rule, "" = the built-in rule)
  function preview(m, k, t) {
    if (t === undefined) t = custom(m, k) || "";
    if (t) {
      const used = k === "TP" ? tpNames(m) : k === "LINK" || k === "JUMPER" ? Object.values(m.edges || {}).map((e) => e.label) : k === "ORU" ? Object.values(m.nodes || {}).map((n) => n.label) : nodeLabels(m);
      return next(t, tokens(m, { ant: "001" }), used);
    }
    const d = defaults(m)[k];
    if (k === "ANT") return orig.nextLabel(m, "ANT");
    if (k === "CPL" || k === "SPL" || k === "POI") return orig.nextDevice(m, k === "CPL" ? "DC10" : k === "SPL" ? "SPL2" : "POI");
    if (k === "ORU") return orig.nextSource(m);
    if (k === "TP") { const nums = tpNames(m).map((x) => +(String(x || "").match(/TP-(?:[A-Z]+-)?(\d+)\s*$/i) || [])[1]).filter(Number.isFinite); return fill(d, tokens(m), (nums.length ? Math.max(...nums) : 0) + 1); }
    return next(d, tokens(m, { ant: "001" }), Object.values(m.edges || {}).map((e) => e.label));
  }
  // TestPoint name for testpoint-edit.js (null = its built-in rule)
  const testPointName = (m) => (custom(m, "TP") ? next(custom(m, "TP"), tokens(m), tpNames(m)) : null);

  // ---------- panel (right side, 命名規則) ----------
  const $ = (s) => document.querySelector(s);
  const h = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  function check(k, t) {
    if (!t) return "";
    const bad = t.match(/\{(?!floor\}|band\}|ant\}|n\}|n:\d+\})[^}]*\}/);
    if (bad) return `不認識 ${bad[0]}`;
    if (k === "JUMPER" ? !/\{(ant|n(:\d+)?)\}/.test(t) : !/\{n(:\d+)?\}/.test(t)) return k === "JUMPER" ? "要有 {ant} 或 {n}" : "要有 {n} 或 {n:3}";
    if (k === "JUMPER" && /\{ant\}/.test(t) && /\{n/.test(t)) return "{ant} 和 {n} 只能用其中一個";
    return "";
  }
  function sync() {
    const box = $("#nameRules");
    if (!box || typeof M === "undefined" || !M?.meta || box.contains(document.activeElement)) return;
    const d = defaults(M), r = M.meta.name_rules || {};
    box.innerHTML = KINDS.map(([k, label]) => {
      const v = custom(M, k) ? r[k] : "";
      let nx = "";
      try { nx = preview(M, k); } catch (e) { nx = "—"; }
      return `<div class="nameRule" data-kind="${k}"><span>${label}</span><input data-rule="${k}" value="${h(v)}" placeholder="${h(d[k])}" spellcheck="false"><small>下一個：<b>${h(nx)}</b></small></div>`;
    }).join("");
    for (const inp of box.querySelectorAll("[data-rule]")) {
      inp.addEventListener("input", () => {
        const k = inp.dataset.rule, t = inp.value.trim(), err = check(k, t), out = inp.parentElement.querySelector("small");
        inp.classList.toggle("bad", !!err);
        if (err) { out.innerHTML = `<em>${h(err)}</em>`; return; }
        try { out.innerHTML = `下一個：<b>${h(preview(M, k, t === defaults(M)[k] ? "" : t))}</b>`; } catch (e) { out.textContent = ""; }
      });
      inp.addEventListener("change", () => {
        const k = inp.dataset.rule, t = inp.value.trim();
        if (check(k, t)) { msg(`命名規則（${k}）：${check(k, t)}`); return; }
        snap();
        M.meta.name_rules ??= {};
        if (!t || t === defaults(M)[k]) delete M.meta.name_rules[k]; else M.meta.name_rules[k] = t;
        if (!Object.keys(M.meta.name_rules).length) delete M.meta.name_rules;
        draw();
        sync();
        msg(t ? `Naming rule ${k}: ${t}` : `Naming rule ${k}: built-in`);
      });
    }
  }
  $("#nameRulesReset")?.addEventListener("click", () => {
    if (!M.meta.name_rules) return;
    if (!confirm("本層的命名規則全部還原為預設？（現有名稱不變）")) return;
    snap(); delete M.meta.name_rules; draw(); sync();
  });
  $("#nameRulesAll")?.addEventListener("click", () => {
    const rules = M.meta.name_rules ? structuredClone(M.meta.name_rules) : null;
    const floors = Object.keys({ ...(window.RFProjectCatalog || {}), ...WORKING_FLOORS }).filter((f) => f !== M.meta.floor);
    if (!confirm(`把本層的命名規則${rules ? "" : "（預設）"}套用到其他 ${floors.length} 個樓層？（現有名稱不變）`)) return;
    for (const f of floors) {
      const fm = (WORKING_FLOORS[f] ??= structuredClone(RFProjectCatalog[f]));
      if (rules) fm.meta.name_rules = structuredClone(rules); else delete fm.meta.name_rules;
    }
    draw();
    msg(`Naming rules copied to ${floors.length} floors`);
  });

  document.querySelector("details.settings")?.addEventListener("toggle", (e) => e.target.open && sync());
  window.RFNameRules = { KINDS, defaults, preview, testPointName, sync, next, fill };
})();
