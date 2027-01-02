(function (Heme) {
  "use strict";

  const { $, $$, Config, esc, Storage, Store, Actions } = Heme;

  /* AUTO-ESCAPING HTML TEMPLATE + KEYED IN-PLACE DOM MORPHER (tm/micro parity) */
  const raw = (s) => ({ __raw: String(s ?? ""), toString() { return this.__raw; } });
  const fmtPart = (v) => {
    if (v === null || v === undefined || v === false) return "";
    if (Array.isArray(v)) return v.map(fmtPart).join("");
    if (typeof v === "object" && "__raw" in v) return v.__raw;
    return esc(v);
  };
  const html = (strings, ...vals) => {
    let out = strings[0];
    for (let i = 0; i < vals.length; i++) out += fmtPart(vals[i]) + strings[i + 1];
    return raw(out);
  };

  const VOID_TAGS = new Set(["INPUT", "BR", "HR", "IMG", "COL", "META", "LINK", "AREA", "BASE", "EMBED", "PARAM", "SOURCE", "TRACK", "WBR"]);
  const nodeKey = (n) => (n?.nodeType === 1 && (n.getAttribute("data-k") || n.id)) || "";
  const sameNode = (a, b) => a.nodeType === b.nodeType && (a.nodeType !== 1 || a.tagName === b.tagName);

  function syncAttrs(oldEl, newEl, syncActive) {
    const tag = oldEl.tagName;
    const isForm = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
    const keepFlash = oldEl.classList.contains("val-flash-target");
    const oldAttrs = oldEl.attributes;
    for (let i = oldAttrs.length - 1; i >= 0; i--) {
      const name = oldAttrs[i].name;
      if (isForm && (name === "value" || name === "checked" || name === "selected")) continue;
      if (!newEl.hasAttribute(name)) oldEl.removeAttribute(name);
    }
    const newAttrs = newEl.attributes;
    for (let i = 0; i < newAttrs.length; i++) {
      const { name, value } = newAttrs[i];
      if (isForm && (name === "value" || name === "checked" || name === "selected")) continue;
      const next = name === "class" && keepFlash && !value.split(/\s+/).includes("val-flash-target")
        ? `${value} val-flash-target`.trim()
        : value;
      if (oldEl.getAttribute(name) !== next) oldEl.setAttribute(name, next);
    }
    if (tag === "INPUT" && (oldEl.type === "checkbox" || oldEl.type === "radio")) {
      const checked = newEl.hasAttribute("checked");
      if (oldEl.checked !== checked) oldEl.checked = checked;
    } else if (tag === "INPUT" || tag === "TEXTAREA") {
      const nv = newEl.getAttribute("value") ?? "";
      if ((syncActive || oldEl !== document.activeElement) && oldEl.value !== nv) oldEl.value = nv;
    }
  }

  function morphChildren(oldParent, newParent, syncActive) {
    let keyed = null;
    for (let child = oldParent.firstChild; child; child = child.nextSibling) {
      const k = nodeKey(child);
      if (k) { if (!keyed) keyed = new Map(); keyed.set(k, child); }
    }
    let cur = oldParent.firstChild;
    let nextNew;
    for (let newNode = newParent.firstChild; newNode; newNode = nextNew) {
      nextNew = newNode.nextSibling;
      const k = nodeKey(newNode);
      let match = k && keyed ? (keyed.get(k) || null) : null;
      if (match) {
        keyed.delete(k);
        if (!sameNode(match, newNode)) {
          if (match === cur) cur = match.nextSibling;
          match.remove();
          match = null;
        }
      } else if (cur && !nodeKey(cur) && sameNode(cur, newNode)) match = cur;
      if (match) {
        if (match !== cur) oldParent.insertBefore(match, cur);
        cur = match.nextSibling;
        if (match.nodeType === 1) {
          const tag = match.tagName;
          if (!syncActive && (tag === "TD" || tag === "TH")
            && match !== document.activeElement && !match.contains(document.activeElement)
            && !match.querySelector("input,select,textarea") && match.isEqualNode(newNode)) {
            continue;
          }
          syncAttrs(match, newNode, syncActive);
          if (tag === "SELECT") {
            morphChildren(match, newNode, syncActive);
            const selOpt = newNode.querySelector("option[selected]");
            const tv = selOpt ? selOpt.value : (newNode.querySelector("option")?.value ?? "");
            if ((syncActive || match !== document.activeElement) && match.value !== tv) match.value = tv;
          } else if (!VOID_TAGS.has(tag)) {
            morphChildren(match, newNode, syncActive);
          }
        } else if (match.nodeValue !== newNode.nodeValue) {
          match.nodeValue = newNode.nodeValue;
        }
      } else {
        oldParent.insertBefore(newNode, cur);
      }
    }
    while (cur) { const next = cur.nextSibling; cur.remove(); cur = next; }
  }

  function morph(root, content, syncActive = false) {
    if (!root) return;
    const tpl = document.createElement("template");
    tpl.innerHTML = typeof content === "string" ? content : content.__raw;
    morphChildren(root, tpl.content, syncActive);
  }

  /* SHARED UI PRIMITIVES */
  const badge = (cls, text, title = "") =>
    html`<span class="badge ${cls}"${title ? html` title="${title}"` : ""}>${text}</span>`;
  const card = (title, right, body, { id = "", cls = "" } = {}) => html`
    <div class="card${cls ? ` ${cls}` : ""}"${id ? html` id="${id}"` : ""}>
      <div class="card-header"><div class="card-title">${title}</div>${right}</div>
      ${body}
    </div>`;
  const keepUnits = (v) => raw(fmtPart(v).replace(/µmol\/L|µg\/L|µg\/mL|nmol\/L|pmol\/L|mg\/L|g\/L|L\/L|mL|mm\/h|fL|pg|IU\/mL|U\/L|×10⁹\/L|×10¹²\/L|×10⁶\/L|\(s\)|\(h\)|24 h|2 h/g, '<span class="no-upper">$&</span>'));
  const field = (label, control, { forId = "" } = {}) => html`
    <div class="field">
      <label${forId ? html` for="${forId}"` : ""}>${keepUnits(label)}</label>${control}
    </div>`;
  const selectOpts = (pairs, cur) =>
    pairs.map(([v, label]) => html`<option value="${v}"${String(cur ?? "") === String(v) ? raw(" selected") : ""}>${label}</option>`);

  const flagBadge = (flag) => {
    if (!flag) return html`<span class="muted-note">·</span>`;
    if (flag === "OK") return badge("badge-ok", "N");
    if (flag === "L") return badge("badge-warn", "L");
    if (flag === "H") return badge("badge-warn", "H");
    if (flag === "CRIT-L") return badge("badge-err", "CRIT ↓");
    if (flag === "CRIT-H") return badge("badge-err", "CRIT ↑");
    return badge("badge-neutral", flag);
  };

  const formatRi = (row) => {
    if (!row) return "—";
    if (row.code === "DDIMER" && row.refHigh !== null) return `<${row.refHigh}`;
    if (row.refLow !== null && row.refHigh !== null) return `${row.refLow}–${row.refHigh}`;
    if (row.refHigh !== null) return `≤${row.refHigh}`;
    if (row.refLow !== null) return `≥${row.refLow}`;
    return "—";
  };

  const renderHistogramSvg = (pattern, mcvRow = null) => {
    const code = pattern?.code || "empty";
    let pathD = "M 10 80 C 60 80, 90 14, 150 14 C 210 14, 240 80, 290 80";
    let stroke = "#0f4c81";
    let fill = "rgba(15, 76, 129, 0.14)";
    if (code === "B") { pathD = "M 10 80 C 40 80, 62 12, 92 12 C 122 12, 144 80, 290 80"; stroke = "#d97706"; fill = "rgba(217, 119, 6, 0.14)"; }
    else if (code === "B_wide") { pathD = "M 10 80 C 34 80, 56 20, 102 20 C 148 20, 182 80, 290 80"; stroke = "#d97706"; fill = "rgba(217, 119, 6, 0.14)"; }
    else if (code === "C") { pathD = "M 10 80 C 95 80, 148 22, 204 22 C 254 22, 274 80, 290 80"; stroke = "#1d4ed8"; fill = "rgba(29, 78, 216, 0.14)"; }
    else if (code === "C_narrow") { pathD = "M 10 80 C 145 80, 175 12, 208 12 C 242 12, 265 80, 290 80"; stroke = "#1d4ed8"; fill = "rgba(29, 78, 216, 0.14)"; }
    else if (code === "A_wide") { pathD = "M 10 80 C 35 80, 82 22, 150 22 C 218 22, 260 80, 290 80"; stroke = "#0f4c81"; fill = "rgba(15, 76, 129, 0.14)"; }
    else if (code === "D") { pathD = "M 10 80 C 40 80, 62 24, 92 24 C 118 24, 134 62, 152 62 C 170 62, 186 22, 212 22 C 242 22, 262 80, 290 80"; stroke = "#b91c1c"; fill = "rgba(185, 28, 28, 0.14)"; }
    else if (code === "empty") { stroke = "#94a3b8"; fill = "rgba(148, 163, 184, 0.08)"; }
    const lowLbl = `${mcvRow?.refLow ?? 80} fL`;
    const highLbl = `${mcvRow?.refHigh ?? 100} fL`;
    return html`<svg class="hist-svg" viewBox="0 0 300 94" role="img" aria-label="${pattern?.label || "RBC Histogram"}">
      <line x1="10" y1="80" x2="290" y2="80" stroke="#94a3b8" stroke-width="1.2" />
      <line x1="115" y1="10" x2="115" y2="80" stroke="#cbd5e1" stroke-dasharray="3 3" stroke-width="1" />
      <line x1="185" y1="10" x2="185" y2="80" stroke="#cbd5e1" stroke-dasharray="3 3" stroke-width="1" />
      <path d="${pathD} L 290 80 L 10 80 Z" fill="${fill}" />
      <path d="${pathD}" fill="none" stroke="${stroke}" stroke-width="2.2" />
      <text x="115" y="92" font-size="8.5" fill="#64748b" text-anchor="middle">${lowLbl}</text>
      <text x="185" y="92" font-size="8.5" fill="#64748b" text-anchor="middle">${highLbl}</text>
    </svg>`;
  };

  const renderValidationIssues = (issues) => {
    Store.ui.renderedValidationIssues = issues;
    if (issues.length === 0) {
      return html`<div class="muted-note">No active alerts.</div>`;
    }
    return issues.map((iss, idx) => html`
      <div class="val-item ${iss.severity}${iss.target ? " is-clickable" : ""}" data-val-idx="${idx}"${iss.target ? raw(' role="button" tabindex="0"') : ""}>
        <div class="val-item-main">
          ${badge(iss.severity === "ERROR" ? "badge-err" : (iss.severity === "WARNING" ? "badge-warn" : "badge-blue"), iss.severity)}
          <span><strong>${iss.location}:</strong> ${iss.message}</span>
        </div>
      </div>`);
  };

  const actionBarHtml = () => html`
    <div class="action-bar no-print">
      <div class="flex-row">
        <button type="button" class="btn btn-sm" data-act="importCase">Import Case JSON</button>
        <button type="button" class="btn btn-sm" data-act="exportJson">Export Case JSON</button>
        <button type="button" class="btn btn-sm" data-act="exportCsv">Export Worksheet CSV</button>
        <button type="button" class="btn btn-sm" data-act="copySummary">Copy Summary</button>
        <button type="button" class="btn btn-sm btn-primary" data-act="print">Print / PDF</button>
      </div>
      <div class="flex-row">
        <button type="button" class="btn btn-sm btn-danger" data-act="clearCase">Clear Case</button>
      </div>
    </div>`;

  const UI = {
    raw,
    html,
    morph,
    syncAppBranding() {
      document.title = Config.APP_TITLE;
      $$("[data-app-title]").forEach((el) => { el.textContent = Config.APP_TITLE; });
      $$("[data-app-version]").forEach((el) => { el.textContent = Config.APP_VERSION; });
    },
    measureStickyOffsets() {
      const header = document.querySelector(".app-header");
      const bar = $("patientSummaryBar");
      const root = document.documentElement;
      if (!header) return;
      const h = header.getBoundingClientRect().height || header.offsetHeight || 0;
      if (h > 0) root.style.setProperty("--header-height", `${h}px`);
      const sh = bar ? (bar.getBoundingClientRect().height || bar.offsetHeight || 0) : 0;
      if (sh > 0) root.style.setProperty("--summary-bar-height", `${Math.max(0, sh - 1)}px`);
    },
    syncHeaderHeightOffset() {
      const header = document.querySelector(".app-header");
      const bar = $("patientSummaryBar");
      if (!header) return;
      const update = () => { UI.measureStickyOffsets(); UI.syncStickySummaryVisibility(); };
      update();
      const ro = new ResizeObserver(update);
      ro.observe(header);
      if (bar) ro.observe(bar);
    },
    setStickyValidationExpanded(expanded) {
      Store.ui.stickyValidationOpen = Boolean(expanded);
      const drawer = $("stickyValidationDrawer");
      const toggle = $("stickyValidationToggle");
      drawer?.classList.toggle("collapsed", !Store.ui.stickyValidationOpen);
      toggle?.setAttribute("aria-expanded", String(Store.ui.stickyValidationOpen));
    },
    syncStickySummaryVisibility() {
      const bar = $("patientSummaryBar");
      const demoRow = $("patientSummaryDemoRow");
      const valStrip = $("stickyValidationStrip");
      const demoSec = $("patientDemographicsSection");
      const sec1Val = $("validationBar");
      const header = document.querySelector(".app-header");
      if (!bar) return;
      const activeTab = Store.ui.activeTab || "cbc";
      const isSettings = activeTab === "settings";
      const isNonFirst = activeTab !== "cbc" && !isSettings;
      let show = Boolean(Store.ui.summaryBarVisible);
      let showVal = Boolean(Store.ui.stickyValidationVisible);
      if (isSettings) { show = false; showVal = false; }
      else if (isNonFirst) { show = true; showVal = true; }
      else if (demoSec) {
        const hh = header ? header.getBoundingClientRect().height : 62;
        const db = demoSec.getBoundingClientRect().bottom;
        if (db <= hh + 6) show = true;
        else if (db > hh + 14) show = false;
        if (!show) showVal = false;
        else if (sec1Val) {
          const dockB = hh + (demoRow ? demoRow.getBoundingClientRect().height : 38);
          const vt = sec1Val.getBoundingClientRect().top;
          if (vt <= dockB + 2) showVal = true;
          else if (vt > dockB + 8) showVal = false;
        } else showVal = true;
      } else { show = false; showVal = false; }
      Store.ui.summaryBarVisible = show;
      Store.ui.stickyValidationVisible = showVal;
      document.documentElement.classList.toggle("has-persistent-summary-bar", isNonFirst);
      document.documentElement.classList.toggle("has-sticky-summary", show);
      bar.classList.toggle("is-visible", show);
      bar.setAttribute("aria-hidden", String(!show));
      if (valStrip) {
        valStrip.classList.toggle("is-val-visible", showVal);
        valStrip.setAttribute("aria-hidden", String(!showVal));
      }
      if (!showVal) UI.setStickyValidationExpanded(false);
    },
    jumpToPatientDemographics() {
      UI.setStickyValidationExpanded(false);
      if ((Store.ui.activeTab || "cbc") !== "cbc") {
        Store.ui.tabScrollY.cbc = 0;
        UI.switchTab("cbc");
      }
      window.scrollTo({ top: 0, behavior: "smooth" });
      const sec = $("patientDemographicsSection");
      if (sec) {
        sec.classList.remove("is-highlighted");
        void sec.offsetWidth;
        sec.classList.add("is-highlighted");
        setTimeout(() => sec.classList.remove("is-highlighted"), 1200);
      }
      $("ptName")?.focus({ preventScroll: true });
    },
    jumpToValidationIssue(iss) {
      if (!iss?.target) return;
      const targetTab = iss.target.startsWith("morph") || iss.target.startsWith("diff") || iss.target.startsWith("poik")
        ? "morphology"
        : iss.target.startsWith("man") || iss.target.startsWith("bfDiff")
          ? "manual"
          : iss.target.startsWith("hemo") || iss.target === "ptHistBleed" || iss.target === "ptHistThromb"
            ? "hemostasis"
            : "cbc";
      if (Store.ui.activeTab !== targetTab) UI.switchTab(targetTab);
      UI.setStickyValidationExpanded(false);
      setTimeout(() => {
        const el = $(iss.target);
        if (!el) return;
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        el.focus?.({ preventScroll: true });
        el.classList.remove("val-flash-target");
        void el.offsetWidth;
        el.classList.add("val-flash-target");
        setTimeout(() => el.classList.remove("val-flash-target"), 1600);
      }, 60);
    },
    buildValidationModel(ev) {
      const issues = ev.allIssues || [];
      const errCount = issues.filter((i) => i.severity === "ERROR").length;
      const warnCount = issues.filter((i) => i.severity === "WARNING").length;
      const cls = errCount > 0 ? "has-errors" : (warnCount > 0 ? "has-warnings" : (issues.length === 0 && !Actions.hasUnsavedCaseData() ? "is-neutral" : "all-ok"));
      const icon = errCount > 0 ? "!" : (warnCount > 0 ? "▲" : (cls === "is-neutral" ? "·" : "✓"));
      const label = errCount > 0
        ? `${errCount} Error(s), ${warnCount} Warning(s)`
        : (warnCount > 0 ? `${warnCount} Warning(s)` : (cls === "is-neutral" ? "Ready for entry" : "All checks pass"));
      return { issues, errCount, warnCount, cls, icon, label };
    },
    renderSummaryBar(ev, valModel) {
      const pt = Store.caseState.patient;
      const vals = ev.cbcEval.values;
      const he = ev.hemostasisEval.values;
      const bar = $("patientSummaryBar");
      if (!bar) return;
      const content = html`
        <div class="patient-summary-inner" id="patientSummaryDemoRow">
          <div class="patient-summary-primary">
            <span class="psb-icon">Heme</span>
            <span class="psb-name${pt.name ? "" : " is-empty"}">${pt.name || "Unnamed Patient"}</span>
            ${pt.accession ? html`<span class="psb-item"><span class="psb-label">ACC</span><span class="psb-val">${pt.accession}</span></span>` : ""}
            <span class="psb-item"><span class="psb-label">Profile</span><span class="psb-val">${ev.cbcEval.profile.label.split(" (")[0]}</span></span>
            ${vals.hb !== null ? html`<span class="psb-item"><span class="psb-label">Hb</span><span class="psb-val">${vals.hb} g/L</span></span>` : ""}
            ${vals.activePlt !== null ? html`<span class="psb-item"><span class="psb-label">PLT</span><span class="psb-val">${vals.activePlt}</span></span>` : ""}
            ${ev.hemostasisEval.qcBlocked ? badge("badge-err", "Coag QC Hold") : (he.inr !== null ? html`<span class="psb-item"><span class="psb-label">INR</span><span class="psb-val">${he.inr}</span></span>` : "")}
            ${ev.summary.criticalCount > 0 ? badge("badge-err", `${ev.summary.criticalCount} Critical`) : ""}
            ${ev.summary.hrCount > 0 ? badge("badge-warn", `HR (${ev.summary.hrCount})`) : ""}
          </div>
          <div class="patient-summary-actions">
            <button type="button" class="btn btn-sm patient-summary-edit-btn" data-act="jumpPatient">Patient / CBC</button>
          </div>
        </div>
        <div class="sticky-validation-strip ${valModel.cls}${Store.ui.stickyValidationVisible ? " is-val-visible" : ""}" id="stickyValidationStrip" aria-hidden="${String(!Store.ui.stickyValidationVisible)}">
          <div class="sticky-validation-header" id="stickyValidationToggle" data-act="toggleStickyVal" role="button" tabindex="0" aria-expanded="${String(Store.ui.stickyValidationOpen)}">
            <div class="sticky-validation-header-inner">
              <div class="sticky-validation-summary"><span class="sv-status-icon">${valModel.icon}</span><span>${valModel.label}</span></div>
              <span class="sv-chevron">▾</span>
            </div>
          </div>
          <div class="sticky-validation-drawer${Store.ui.stickyValidationOpen ? "" : " collapsed"}" id="stickyValidationDrawer">
            <div class="sticky-validation-drawer-inner">${renderValidationIssues(valModel.issues)}</div>
          </div>
        </div>`;
      morph(bar, content, true);
    },
    renderNavBadges(ev) {
      const setDot = (id, level, title) => {
        const el = $(id);
        if (!el) return;
        el.classList.toggle("hidden", !level);
        el.classList.toggle("err", level === "err");
        el.title = title || "";
      };
      const morphErr = ev.morphEval.issues.some((i) => i.severity === "ERROR");
      const morphWarn = ev.morphEval.issues.some((i) => i.severity === "WARNING");
      setDot("morphNavBadge", morphErr ? "err" : (morphWarn ? "warn" : ""), morphErr ? "Critical PBF finding" : "PBF alert");

      const manErr = ev.manualEval.issues.some((i) => i.severity === "ERROR");
      const manWarn = ev.manualEval.issues.some((i) => i.severity === "WARNING");
      setDot("manualNavBadge", manErr ? "err" : (manWarn ? "warn" : ""), manErr ? "Manual QC error" : "Manual alert");

      const heErr = ev.hemostasisEval.issues.some((i) => i.severity === "ERROR");
      const heWarn = ev.hemostasisEval.issues.some((i) => i.severity === "WARNING");
      setDot("hemoNavBadge", heErr ? "err" : (heWarn ? "warn" : ""), heErr ? "Critical hemostasis alert" : "Hemostasis warning");

      setDot("settingsNavBadge", Store.settingsUi.dirty ? "warn" : "", Store.settingsUi.dirty ? "Unsaved settings changes" : "");
    },
    renderCbcTab(ev, syncActive) {
      const pt = Store.caseState.patient;
      const sp = Store.caseState.specimen;
      const cbc = Store.caseState.cbc;
      const ce = ev.cbcEval;
      const valModel = UI.buildValidationModel(ev);
      const printHdr = html`<div class="print-header"><div><strong>${Config.APP_TITLE}</strong> · ${pt.name || "Unnamed Patient"}${pt.mrn ? ` (MRN: ${pt.mrn})` : ""}${pt.collectionDate ? ` · Coll: ${pt.collectionDate}` : ""}${pt.techInitials ? ` · Tech: ${pt.techInitials}` : ""}</div><div id="printTimestamp">${Store.ui.printTimestamp}</div></div>`;

      const demoCard = card(
        html`Patient &amp; Specimen`,
        ev.specimenEval.suitability === "reject"
          ? badge("badge-err", "Reject / Error")
          : (ev.specimenEval.suitability === "hold"
            ? badge("badge-err", "HOLD — Do Not Discard")
            : (ev.specimenEval.suitability === "warn" ? badge("badge-warn", "Integrity Warning") : html`<span class="muted-note">Canadian SI units</span>`)),
        html`<div class="card-body">
          <div class="form-grid-4">
            ${field("Patient Name", html`<input id="ptName" type="text" value="${pt.name}" data-bind="pt:name" placeholder="Last, First" />`, { forId: "ptName" })}
            ${field("MRN", html`<input id="ptMrn" type="text" value="${pt.mrn}" data-bind="pt:mrn" placeholder="Medical Record #" />`, { forId: "ptMrn" })}
            ${field("Accession #", html`<input id="ptAcc" type="text" value="${pt.accession}" data-bind="pt:accession" placeholder="HM27-0001" />`, { forId: "ptAcc" })}
            ${field("Age (Years)", html`<input id="ptAge" type="number" min="0" step="1" value="${pt.ageYears}" data-bind="pt:ageYears" placeholder="e.g. 42" />`, { forId: "ptAge" })}
            ${field("Population Profile", html`<select id="ptProfile" data-bind="pt:populationProfile">${selectOpts(Object.entries(Config.POPULATION_PROFILES).map(([k, v]) => [k, v.label]), pt.populationProfile)}</select>`, { forId: "ptProfile" })}
            ${field("Location / Ward", html`<select id="ptWard" data-bind="pt:ward">${selectOpts(Config.WARDS.map((w) => [w, w]), pt.ward)}</select>`, { forId: "ptWard" })}
            ${field("Collection Date", html`<input id="ptColDate" type="date" value="${pt.collectionDate}" data-bind="pt:collectionDate" />`, { forId: "ptColDate" })}
            ${field("Tech Initials", html`<input id="ptTech" type="text" value="${pt.techInitials}" data-bind="pt:techInitials" placeholder="MP" />`, { forId: "ptTech" })}
          </div>
          <div class="section-divider">Pre-Analytical &amp; Specimen Integrity</div>
          <div class="form-grid-5">
            ${field("Collection Tube", html`<select id="spTubeType" data-bind="sp:tubeType">${selectOpts(Object.entries(Config.TUBE_TYPES).map(([k, v]) => [k, v.label]), sp.tubeType)}</select>`, { forId: "spTubeType" })}
            ${field("Specimen Context", html`<select id="spContext" data-bind="sp:specimenContext">${selectOpts(Object.entries(Config.SPECIMEN_CONTEXTS).map(([k, v]) => [k, v.label]), sp.specimenContext)}</select>`, { forId: "spContext" })}
            ${field("Storage Temp", html`<select id="spStorageTemp" data-bind="sp:storageTemp">${selectOpts(Object.entries(Config.STORAGE_TEMPS), sp.storageTemp)}</select>`, { forId: "spStorageTemp" })}
            ${field("Hours Since Draw", html`<input id="spTransitHours" type="number" min="0" step="0.5" value="${sp.transitHours}" data-bind="sp:transitHours" placeholder="e.g. 2" />`, { forId: "spTransitHours" })}
            ${field("Citrate Recollect PLT (×10⁹/L)", html`<input id="spCitrateRecollectPlt" type="number" min="0" step="1" value="${sp.citrateRecollectPlt}" data-bind="sp:citrateRecollectPlt" placeholder="Auto × 1.1" />`, { forId: "spCitrateRecollectPlt" })}
          </div>
          <div class="checkbox-row">
            <label class="check-label"><input type="checkbox" id="spUnlabeled" data-bind="spBool:unlabeled"${sp.unlabeled ? raw(" checked") : ""} /> Unlabeled / Mislabeled</label>
            ${sp.unlabeled && !Config.SPECIMEN_CONTEXTS[sp.specimenContext]?.irreplaceable ? html`<label class="check-label"><input type="checkbox" id="spMislabelResolved" data-bind="spBool:mislabelResolvedInPerson"${sp.mislabelResolvedInPerson ? raw(" checked") : ""} /> Resolved In Person (SOP)</label>` : ""}
            <label class="check-label"><input type="checkbox" id="spClotted" data-bind="spBool:clotted"${sp.clotted ? raw(" checked") : ""} /> Clotted</label>
            <label class="check-label"><input type="checkbox" id="spHemolyzed" data-bind="spBool:hemolyzed"${sp.hemolyzed ? raw(" checked") : ""} /> Hemolyzed</label>
            <label class="check-label"><input type="checkbox" id="spLipemic" data-bind="spBool:lipemic"${sp.lipemic ? raw(" checked") : ""} /> Lipemic</label>
            <label class="check-label"><input type="checkbox" id="spIcteric" data-bind="spBool:icteric"${sp.icteric ? raw(" checked") : ""} /> Icteric</label>
            <label class="check-label"><input type="checkbox" id="spFillRatioOk" data-bind="spBool:fillRatioOk"${sp.fillRatioOk ? raw(" checked") : ""} /> Citrate 9:1 Fill OK</label>
            <label class="check-label"><input type="checkbox" id="spEdtaClumps" data-bind="spBool:edtaClumpsSeen"${sp.edtaClumpsSeen ? raw(" checked") : ""} /> EDTA PLT Clumps</label>
            ${String(sp.citrateRecollectPlt ?? "").trim() !== "" ? html`<label class="check-label"><input type="checkbox" id="spCitrateSmearChecked" data-bind="spBool:citrateSmearChecked"${sp.citrateSmearChecked ? raw(" checked") : ""} /> Citrate Smear Verified (No Clumps)</label>` : ""}
            <label class="check-label"><input type="checkbox" id="spHighHctAdjusted" data-bind="spBool:highHctAdjusted"${sp.highHctAdjusted ? raw(" checked") : ""} /> Hct &gt;0.55 Citrate Adjusted</label>
            <label class="check-label"><input type="checkbox" id="ptFirstTimeLowPlt" data-bind="ptBool:firstTimeLowPlt"${pt.firstTimeLowPlt ? raw(" checked") : ""} /> First-Time Low PLT</label>
            <label class="check-label"><input type="checkbox" id="ptPregnant" data-bind="ptBool:pregnant"${pt.pregnant ? raw(" checked") : ""} /> Pregnant</label>
          </div>
        </div>`,
        { id: "patientDemographicsSection", cls: "patient-demographics-section" },
      );

      const pltNoteParts = [];
      if (ce.values.usingCitratePlt) pltNoteParts.push(`Citrate ×1.1: ${ce.values.activePlt}`);
      if (ce.calculated.pltDeltaPct !== null) pltNoteParts.push(`Δ24h: ${ce.calculated.pltDeltaPct > 0 ? `−${ce.calculated.pltDeltaPct}%` : `+${Math.abs(ce.calculated.pltDeltaPct)}%`}`);

      const cbcRows = [
        { key: "wbc", id: "cbcWbc", ri: "WBC", label: "WBC (Uncorrected TNC)", unit: "×10⁹/L", step: "0.1", val: cbc.wbc, flag: ce.flags.wbc, note: ce.nrbcCorrected ? `Corrected: ${ce.correctedWbc}` : "" },
        { key: "rbc", id: "cbcRbc", ri: "RBC", label: "RBC Count", unit: "×10¹²/L", step: "0.01", val: cbc.rbc, flag: ce.flags.rbc, note: "" },
        { key: "hb", id: "cbcHb", ri: "HB", label: "Hemoglobin (Hb)", unit: "g/L", step: "1", val: cbc.hb, flag: ce.flags.hb, note: ce.calculated.hbDelta !== null ? `Δ24h: ${ce.calculated.hbDelta > 0 ? `−${ce.calculated.hbDelta}` : `+${Math.abs(ce.calculated.hbDelta)}`} g/L` : "" },
        { key: "hct", id: "cbcHct", ri: "HCT", label: "Hematocrit (PCV)", unit: "L/L", step: "0.001", val: cbc.hct, flag: ce.flags.hct, note: ce.ruleOfThree.expectedHct !== null ? `Rule 3 exp: ${ce.ruleOfThree.expectedHct.toFixed(3)}` : "" },
        { key: "mcv", id: "cbcMcv", ri: "MCV", label: "MCV", unit: "fL", step: "0.1", val: cbc.mcv, flag: ce.flags.mcv, note: ce.calculated.mcv !== null && cbc.mcv === "" ? `Calc: ${ce.calculated.mcv}` : "" },
        { key: "mch", id: "cbcMch", ri: "MCH", label: "MCH", unit: "pg", step: "0.1", val: cbc.mch, flag: ce.flags.mch, note: ce.calculated.mch !== null && cbc.mch === "" ? `Calc: ${ce.calculated.mch}` : "" },
        { key: "mchc", id: "cbcMchc", ri: "MCHC", label: "MCHC", unit: "g/L", step: "1", val: cbc.mchc, flag: ce.flags.mchc, note: ce.calculated.mchc !== null && cbc.mchc === "" ? `Calc: ${ce.calculated.mchc}` : "" },
        { key: "rdw", id: "cbcRdw", ri: "RDW", label: "RDW-CV", unit: "%", step: "0.1", val: cbc.rdw, flag: ce.flags.rdw, note: ce.values.rdw !== null && ce.values.rdw > 25 ? "Dimorphic (>25%)" : (ce.values.rdw !== null && ce.values.rdw > (ce.rowMap.get("RDW")?.refHigh ?? 14.5) ? "Anisocytosis" : "") },
        { key: "plt", id: "cbcPlt", ri: "PLT", label: "Platelets (PLT)", unit: "×10⁹/L", step: "1", val: cbc.plt, flag: ce.flags.plt, note: pltNoteParts.join(" · ") },
        { key: "mpv", id: "cbcMpv", ri: "MPV", label: "MPV", unit: "fL", step: "0.1", val: cbc.mpv, flag: ce.flags.mpv, note: "" },
        { key: "reticPct", id: "cbcReticPct", ri: "RET_PCT", label: "Reticulocytes (%)", unit: "%", step: "0.1", val: cbc.reticPct, flag: ce.flags.reticPct, note: ce.values.reticAbs !== null ? `Abs: ${ce.values.reticAbs} ×10⁹/L` : "" },
        { key: "nrbcPer100", id: "cbcNrbc", ri: null, riText: "<1", label: "nRBCs (/100 WBC)", unit: "/100 WBC", step: "1", val: cbc.nrbcPer100, flag: "", note: ce.nrbcCorrected ? `Corrects WBC` : "" },
      ];

      const cbcCard = card(
        html`Automated CBC &amp; Red Cell Indices`,
        html`<span class="muted-note">${ce.profile.label}</span>`,
        html`<div class="card-body stack-md">
          <div class="ts-table-wrap">
            <table class="clin-table cbc-table">
              <thead>
                <tr>
                  <th>Parameter</th>
                  <th class="col-num">Result</th>
                  <th>Units</th>
                  <th class="col-num">Ref. Interval</th>
                  <th class="col-num">Flag</th>
                  <th>Calculated / Check</th>
                </tr>
              </thead>
              <tbody>
                ${cbcRows.map((r) => {
                  const rowCls = r.flag.startsWith("CRIT") ? "row-crit" : (r.flag === "L" || r.flag === "H" ? "row-abn" : "row-ok");
                  return html`<tr class="${rowCls}" data-k="cbc:${r.key}">
                    <td><strong>${r.label}</strong></td>
                    <td class="col-num"><input id="${r.id}" class="tbl-inp cbc-nav" type="number" step="${r.step}" value="${r.val}" data-bind="cbc:${r.key}" placeholder="—" /></td>
                    <td class="muted-note">${r.unit}</td>
                    <td class="col-num muted-note">${r.riText ?? formatRi(ce.rowMap.get(r.ri))}</td>
                    <td class="col-num">${flagBadge(r.flag)}</td>
                    <td class="muted-note">${r.note || "—"}</td>
                  </tr>`;
                })}
              </tbody>
            </table>
          </div>

          <div class="form-grid">
            ${field("Prior Hb (24 h ago, g/L)", html`<input id="cbcPriorHb24h" type="number" step="1" value="${cbc.priorHb24h}" data-bind="cbc:priorHb24h" placeholder="Optional delta check" />`, { forId: "cbcPriorHb24h" })}
            ${field("Prior PLT (24 h ago, ×10⁹/L)", html`<input id="cbcPriorPlt24h" type="number" step="1" value="${cbc.priorPlt24h}" data-bind="cbc:priorPlt24h" placeholder="≥50% drop = CRITICAL" />`, { forId: "cbcPriorPlt24h" })}
            <div class="field" style="justify-content:flex-end;">
              <label class="check-label" style="height:34px; text-transform:none; letter-spacing:0;"><input type="checkbox" id="cbcDimorphic" data-bind="cbcBool:dimorphicFlag"${cbc.dimorphicFlag ? raw(" checked") : ""} /> Bimodal / Dimorphic Histogram</label>
            </div>
          </div>

          <div class="results-grid">
            <div class="result-box ${ce.ruleOfThree.status === "pass" ? "is-ok" : (ce.ruleOfThree.status === "fail" ? "is-warn" : "")}">
              <span class="result-box-label">Rule of Three</span>
              <span class="result-box-val">${ce.ruleOfThree.status === "empty" ? "Waiting" : (ce.ruleOfThree.status === "pass" ? "Pass" : (ce.ruleOfThree.status === "fail" ? "Fail" : "N/A (Non-Normo)"))}</span>
              <span class="result-box-sub">${ce.ruleOfThree.message || "Enter Hb and Hct to check consistency."}</span>
            </div>
            <div class="result-box ${ce.nrbcCorrected ? "is-blue" : ""}">
              <span class="result-box-label">Corrected WBC</span>
              <span class="result-box-val">${ce.nrbcCorrected ? `${ce.correctedWbc} ×10⁹/L` : (ce.values.wbc !== null ? `${ce.values.wbc} ×10⁹/L` : "—")}</span>
              <span class="result-box-sub">${ce.nrbcCorrected ? "nRBC correction applied for absolute diff." : `Applies when nRBC ≥ ${Store.settings.nrbcCorrectionThreshold}/100 WBC.`}</span>
            </div>
            <div class="result-box ${ev.summary.criticalCount > 0 ? "is-err" : (ev.summary.reflexCount > 0 ? "is-warn" : "")}">
              <span class="result-box-label">Reflex &amp; HR Status</span>
              <span class="result-box-val">${ev.summary.criticalCount > 0 ? `${ev.summary.criticalCount} Critical` : (ev.summary.hrCount > 0 ? `HR (${ev.summary.hrCount})` : (ev.summary.reflexCount > 0 ? "PBF Reflex" : "Routine"))}</span>
              <span class="result-box-sub">${ev.hrTriggers[0] || ce.reflexTriggers[0] || "No reflex or referral triggers."}</span>
            </div>
            <div class="hist-card">
              <span class="result-box-label">${ce.histogramPattern.label}</span>
              ${renderHistogramSvg(ce.histogramPattern, ce.rowMap.get("MCV"))}
              ${ce.histogramPattern.desc ? html`<span class="result-box-sub" style="text-align:center;">${ce.histogramPattern.desc}</span>` : ""}
            </div>
          </div>
        </div>`,
      );

      const valBar = html`
        <div class="validation-bar ${valModel.cls}" id="validationBar">
          <div class="validation-header" data-act="toggleVal" role="button" tabindex="0">
            <span>Validation &amp; Alerts — ${valModel.label}</span>
            <span>${Store.ui.validationOpen ? "▾" : "▸"}</span>
          </div>
          <div class="validation-list${Store.ui.validationOpen ? "" : " collapsed"}">${renderValidationIssues(valModel.issues)}</div>
        </div>`;

      morph($("tab-cbc"), html`${printHdr}${actionBarHtml()}${demoCard}${cbcCard}${valBar}`, syncActive);
    },
    renderMorphologyTab(ev, syncActive) {
      const morphState = Store.caseState.morphology;
      const cbc = Store.caseState.cbc;
      const me = ev.morphEval;
      const ce = ev.cbcEval;

      const qcCard = card(
        html`Film Quality &amp; Monolayer Estimates`,
        html`<span class="muted-note">WBC est. vs uncorrected analyzer count (±${Store.settings.pbfEstimateTolPct}%)</span>`,
        html`<div class="card-body stack-md">
          <div class="form-grid">
            ${field("Wedge Smear Quality", html`<select id="morphSlideQuality" data-bind="morph:slideQuality">${selectOpts(Object.entries(Config.SLIDE_QUALITIES).map(([k, v]) => [k, v.label]), morphState.slideQuality)}</select>`, { forId: "morphSlideQuality" })}
            ${field("Wright-Giemsa Stain", html`<select id="morphStainQuality" data-bind="morph:stainQuality">${selectOpts(Object.entries(Config.STAIN_QUALITIES).map(([k, v]) => [k, v.label]), morphState.stainQuality)}</select>`, { forId: "morphStainQuality" })}
            ${field("WBC Est. Total Count", html`<input id="morphWbcEstTotal" type="number" min="0" step="1" value="${morphState.wbcEstTotal}" data-bind="morph:wbcEstTotal" placeholder="e.g. 64" />`, { forId: "morphWbcEstTotal" })}
            ${field("WBC Fields (20×)", html`<input id="morphWbcEstFields" type="number" min="1" step="1" value="${morphState.wbcEstFields}" data-bind="morph:wbcEstFields" />`, { forId: "morphWbcEstFields" })}
            ${field("PLT Est. Total Count", html`<input id="morphPltEstTotal" type="number" min="0" step="1" value="${morphState.pltEstTotal}" data-bind="morph:pltEstTotal" placeholder="e.g. 140" />`, { forId: "morphPltEstTotal" })}
            ${field("PLT Fields (100× Oil)", html`<input id="morphPltEstFields" type="number" min="1" step="1" value="${morphState.pltEstFields}" data-bind="morph:pltEstFields" />`, { forId: "morphPltEstFields" })}
          </div>
          ${me.slideInfo.causes || me.stainInfo.causes ? html`
            <div class="impression-list">
              ${me.slideInfo.causes ? html`<div class="impression-item warn"><div class="impression-title">${me.slideInfo.label}</div><div class="impression-detail"><strong>Causes:</strong> ${me.slideInfo.causes} <strong>Fix:</strong> ${me.slideInfo.fix}</div></div>` : ""}
              ${me.stainInfo.causes ? html`<div class="impression-item warn"><div class="impression-title">${me.stainInfo.label}</div><div class="impression-detail"><strong>Causes:</strong> ${me.stainInfo.causes} <strong>Fix:</strong> ${me.stainInfo.fix}</div></div>` : ""}
            </div>` : ""}
          <div class="results-grid">
            <div class="result-box ${me.wbcEstimate.status === "pass" ? "is-ok" : (me.wbcEstimate.status === "fail" ? "is-warn" : "")}">
              <span class="result-box-label">PBF WBC Estimate</span>
              <span class="result-box-val">${me.wbcEstimate.est !== null ? `${me.wbcEstimate.est} ×10⁹/L` : "—"}</span>
              <span class="result-box-sub">${me.wbcEstimate.lo !== null ? `Acceptable: ${me.wbcEstimate.lo}–${me.wbcEstimate.hi} (${me.wbcEstimate.status.toUpperCase()})` : `Factor ×${Store.settings.wbcFieldFactor}`}</span>
            </div>
            <div class="result-box ${me.pltEstimate.status === "pass" ? "is-ok" : (me.pltEstimate.status === "fail" || me.pltEstimate.status === "invalid" ? "is-warn" : "")}">
              <span class="result-box-label">PBF PLT Estimate</span>
              <span class="result-box-val">${me.pltEstimate.est !== null ? `${me.pltEstimate.est} ×10⁹/L` : "—"}</span>
              <span class="result-box-sub">${me.pltEstimate.avgPerHpf !== null ? `${me.pltEstimate.avgPerHpf}/HPF (norm 7–21) ${me.pltEstimate.status === "invalid" ? "· INVALID (clumped EDTA)" : (me.pltEstimate.lo !== null ? `· Acc: ${me.pltEstimate.lo}–${me.pltEstimate.hi}` : "")}` : `Factor ×${Store.settings.pltFieldFactor}`}</span>
            </div>
          </div>
        </div>`,
      );

      const diffCard = card(
        html`WBC Differential &amp; Absolute Counts`,
        html`<div class="flex-row no-print">
          <select id="morphDiffTarget" class="tbl-sel" style="width:auto; min-width:138px;" data-bind="morph:diffTarget">${selectOpts([["100", "100-Cell Diff"], ["200", "200-Cell Diff"]], morphState.diffTarget)}</select>
          <button type="button" class="btn btn-sm${Store.ui.diffTallyMode ? " btn-primary" : ""}" data-act="toggleDiffTally">${Store.ui.diffTallyMode ? "Hide Key Tally" : "Bench Key Tally"}</button>
          <button type="button" class="btn btn-sm" data-act="undoDiff">Undo</button>
          <button type="button" class="btn btn-sm btn-danger" data-act="clearDiff">Clear Diff</button>
        </div>`,
        html`<div class="card-body stack-md">
          ${Store.ui.diffTallyMode ? html`
            <div class="no-print">
              <div class="muted-note" style="margin-bottom:0.4rem;">Click tiles or press mapped keys (while outside text inputs) to tally cells. Total: <strong>${me.diffTotal} / ${me.diffTarget}</strong></div>
              <div class="tally-grid">
                ${me.diffRows.map((c) => html`
                  <button type="button" class="tally-btn${c.group === "blast" ? " is-blast" : ""}" data-act="incDiff" data-cell="${c.key}">
                    <span class="tally-key">${c.hotKey.toUpperCase()}</span>
                    <span class="tally-lbl">${c.short}</span>
                    <span class="tally-cnt">${c.count}</span>
                  </button>`)}
              </div>
            </div>` : ""}
          <div class="ts-table-wrap">
            <table class="clin-table diff-table">
              <thead>
                <tr>
                  <th>Cell Line</th>
                  <th class="col-num">Count</th>
                  <th class="col-num">%</th>
                  <th class="col-num">Absolute (×10⁹/L)</th>
                  <th class="col-num">Ref %</th>
                  <th class="col-num">Ref Abs</th>
                </tr>
              </thead>
              <tbody>
                ${me.diffRows.map((r) => {
                  const id = `diff${r.key[0].toUpperCase()}${r.key.slice(1)}`;
                  const isBad = (r.key === "blasts" && r.count > 0) || (r.key === "promyelos" && r.count > 0);
                  return html`<tr class="${isBad ? "row-crit" : ""}" data-k="df:${r.key}">
                    <td><strong>${r.label}</strong></td>
                    <td class="col-num"><input id="${id}" class="tbl-inp diff-nav" type="number" min="0" step="1" value="${morphState.diffCounts[r.key]}" data-diff-key="${r.key}" placeholder="0" /></td>
                    <td class="col-num mono-bold">${me.diffTotal > 0 ? `${r.pct}%` : "—"}</td>
                    <td class="col-num mono-bold">${r.abs !== null ? r.abs.toFixed(2) : "—"}${r.absFlag && r.absFlag !== "OK" ? html` ${flagBadge(r.absFlag)}` : ""}</td>
                    <td class="col-num muted-note">${r.riPct ? `${r.riPct[0]}–${r.riPct[1]}` : "—"}</td>
                    <td class="col-num muted-note">${r.riAbs ? `${r.riAbs[0]}–${r.riAbs[1]}` : "—"}</td>
                  </tr>`;
                })}
              </tbody>
            </table>
          </div>
          <div class="form-grid">
            ${field("nRBCs / 100 WBC (Separate)", html`<input id="morphNrbcDiff" type="number" min="0" step="1" value="${morphState.nrbcDiffCount}" data-bind="morph:nrbcDiffCount" placeholder="Not in 100 WBC" />`, { forId: "morphNrbcDiff" })}
            ${field("Smudge Cells (/100 WBC)", html`<input id="morphSmudge" type="number" min="0" step="1" value="${morphState.smudgeCells}" data-bind="morph:smudgeCells" placeholder="Optional" />`, { forId: "morphSmudge" })}
            <div class="result-box ${me.diffTotal === me.diffTarget ? "is-ok" : (me.hasAnyDiff ? "is-warn" : "")}">
              <span class="result-box-label">Total / ANC</span>
              <span class="result-box-val">${me.diffTotal} / ${me.diffTarget}</span>
              <span class="result-box-sub">${me.anc !== null ? `ANC: ${me.anc} ×10⁹/L${ce.nrbcCorrected ? " (corrected WBC)" : ""}` : "Enter WBC to compute absolute counts."}</span>
            </div>
          </div>
          <div>
            <div class="section-divider" style="margin-top:0;">WBC &amp; Platelet Morphologic Findings</div>
            <div class="pill-checks" id="morphWbcFlags">
              ${Config.WBC_MORPH_FLAGS.map((f) => {
                const active = (morphState.wbcFlags || []).includes(f.key);
                return html`<button type="button" class="pill-check${active ? " is-active" : ""}" data-act="toggleMorphFlag" data-sec="wbcFlags" data-code="${f.key}">${f.label}</button>`;
              })}
            </div>
          </div>
        </div>`,
      );

      const poikCard = card(
        html`RBC Poikilocytes, Inclusions &amp; Pattern Synthesis`,
        badge("badge-neutral", Store.settings.poikGradingStandard === "icsh" ? "ICSH 2015 Grading" : "BCIT Two-Tier Grading"),
        html`<div class="card-body stack-md">
          <div class="checkbox-row" style="margin-top:0; padding-top:0; border-top:none;">
            <label class="check-label"><input type="checkbox" id="morphRouleaux" data-bind="morphBool:rouleaux"${morphState.rouleaux ? raw(" checked") : ""} /> Rouleaux (HR)</label>
            <label class="check-label"><input type="checkbox" id="morphAgglutination" data-bind="morphBool:agglutination"${morphState.agglutination ? raw(" checked") : ""} /> RBC Agglutination</label>
            <label class="check-label"><input type="checkbox" id="morphPrewarm" data-bind="morphBool:prewarmResolved"${morphState.prewarmResolved ? raw(" checked") : ""} /> Resolved w/ 37 °C Pre-Warm</label>
            <label class="check-label"><input type="checkbox" id="morphParasites" data-bind="morphBool:parasitesSeen"${morphState.parasitesSeen ? raw(" checked") : ""} /> Intraerythrocytic Parasites</label>
          </div>
          ${morphState.parasitesSeen ? html`
            <div class="form-grid">
              ${field("Suspected Species", html`<input id="morphParasiteSpecies" type="text" value="${morphState.parasiteSpecies}" data-bind="morph:parasiteSpecies" placeholder="e.g. P. falciparum / Babesia" />`, { forId: "morphParasiteSpecies" })}
              ${field("Infected RBCs (Rings)", html`<input id="morphParasiteInf" type="number" min="0" step="1" value="${morphState.parasiteInfectedRbcs}" data-bind="morph:parasiteInfectedRbcs" />`, { forId: "morphParasiteInf" })}
              ${field("Total RBCs Counted", html`<input id="morphParasiteTot" type="number" min="100" step="100" value="${morphState.parasiteTotalRbcs}" data-bind="morph:parasiteTotalRbcs" />`, { forId: "morphParasiteTot" })}
              <div class="result-box ${me.parasitemiaPct >= 5 ? "is-err" : (me.parasitemiaPct >= 2 ? "is-warn" : "")}">
                <span class="result-box-label">% Parasitemia</span>
                <span class="result-box-val">${me.parasitemiaPct !== null ? `${me.parasitemiaPct}%` : "—"}</span>
                <span class="result-box-sub">≥2% high · ≥5% severe critical alert</span>
              </div>
            </div>` : ""}
          <div class="ts-table-wrap">
            <table class="clin-table poik-table">
              <thead>
                <tr>
                  <th>Poikilocyte</th>
                  <th>Significance Tier</th>
                  <th class="col-num">Avg / HPF</th>
                  <th class="col-num">Auto Grade</th>
                  <th>Key Associations</th>
                </tr>
              </thead>
              <tbody>
                ${Config.POIKILOCYTES.map((p) => {
                  const pg = me.poikGrades[p.key] || {};
                  return html`<tr class="${p.critical && (pg.avg ?? 0) > 0 ? "row-crit" : ""}" data-k="pk:${p.key}">
                    <td><strong>${p.label}</strong></td>
                    <td>${badge(p.tier === "low" ? "badge-warn" : "badge-neutral", p.tier === "low" ? "Low # Sig." : "Large # Sig.")}</td>
                    <td class="col-num"><input id="poik_${p.key}" class="tbl-inp" type="number" min="0" step="0.5" value="${morphState.poikilocytes[p.key] ?? ""}" data-poik-key="${p.key}" placeholder="0" /></td>
                    <td class="col-num">${pg.grade ? badge(p.critical ? "badge-err" : "badge-blue", pg.grade) : html`<span class="muted-note">·</span>`}</td>
                    <td class="muted-note">${p.assoc}</td>
                  </tr>`;
                })}
              </tbody>
            </table>
          </div>
          <div>
            <div class="section-divider" style="margin-top:0;">RBC Inclusions</div>
            <div class="pill-checks">
              ${Config.RBC_INCLUSIONS.map((inc) => {
                const active = (morphState.inclusions || []).includes(inc.key);
                return html`<button type="button" class="pill-check${active ? " is-active" : ""}" data-act="toggleMorphFlag" data-sec="inclusions" data-code="${inc.key}">${inc.label}</button>`;
              })}
            </div>
          </div>
          <div class="section-divider">Optional Iron / Hemolysis / TMA Markers (Refines Pattern Synthesis)</div>
          <div class="form-grid-5">
            ${field("Serum Iron (µmol/L)", html`<input id="cbcIron" type="number" min="0" step="0.5" value="${cbc.serumIron}" data-bind="cbc:serumIron" />`, { forId: "cbcIron" })}
            ${field("TIBC (µmol/L)", html`<input id="cbcTibc" type="number" min="0" step="0.5" value="${cbc.tibc}" data-bind="cbc:tibc" />`, { forId: "cbcTibc" })}
            ${field("Ferritin (µg/L)", html`<input id="cbcFerritin" type="number" min="0" step="1" value="${cbc.ferritin}" data-bind="cbc:ferritin" />`, { forId: "cbcFerritin" })}
            ${field("Vitamin B₁₂ (pmol/L)", html`<input id="cbcB12" type="number" min="0" step="1" value="${cbc.b12}" data-bind="cbc:b12" />`, { forId: "cbcB12" })}
            ${field("Serum Folate (nmol/L)", html`<input id="cbcFolate" type="number" min="0" step="0.5" value="${cbc.folate}" data-bind="cbc:folate" />`, { forId: "cbcFolate" })}
            ${field("LDH (U/L)", html`<input id="cbcLdh" type="number" min="0" step="1" value="${cbc.ldh}" data-bind="cbc:ldh" />`, { forId: "cbcLdh" })}
            ${field("Haptoglobin (g/L)", html`<input id="cbcHapto" type="number" min="0" step="0.05" value="${cbc.haptoglobin}" data-bind="cbc:haptoglobin" />`, { forId: "cbcHapto" })}
            ${field("Indirect Bilirubin (µmol/L)", html`<input id="cbcIndirectBili" type="number" min="0" step="1" value="${cbc.indirectBili}" data-bind="cbc:indirectBili" />`, { forId: "cbcIndirectBili" })}
            ${field("Creatinine (µmol/L)", html`<input id="cbcCreatinine" type="number" min="0" step="1" value="${cbc.creatinine}" data-bind="cbc:creatinine" />`, { forId: "cbcCreatinine" })}
            ${field("AST (U/L)", html`<input id="cbcAst" type="number" min="0" step="1" value="${cbc.ast}" data-bind="cbc:ast" />`, { forId: "cbcAst" })}
          </div>
          ${(ce.calculated.mentzerIndex !== null || ce.calculated.transferrinSat !== null || me.impressions.length > 0) ? html`
            <div class="impression-list">
              ${ce.calculated.mentzerIndex !== null && (ce.values.mcv ?? 999) < 80 ? html`<div class="impression-item info"><div class="impression-title">Mentzer Index: ${ce.calculated.mentzerIndex}</div><div class="impression-detail">${ce.calculated.mentzerIndex < 13 ? "< 13 favors Thalassemia trait." : (ce.calculated.mentzerIndex > 13 ? "> 13 favors Iron Deficiency Anemia (IDA)." : "= 13 borderline; correlate with RDW and ferritin.")}</div></div>` : ""}
              ${ce.calculated.transferrinSat !== null ? html`<div class="impression-item info"><div class="impression-title">Transferrin Saturation (TSAT): ${ce.calculated.transferrinSat}%</div><div class="impression-detail">${ce.calculated.transferrinSat < 15 ? "Low (<15%) supports iron deficiency." : "Normal/elevated."}</div></div>` : ""}
              ${me.impressions.map((imp) => html`<div class="impression-item ${imp.tone}"><div class="impression-title">${imp.title}</div><div class="impression-detail">${imp.detail}</div></div>`)}
            </div>` : html`<div class="muted-note">Enter CBC values, poikilocytes, or iron/hemolysis markers to synthesize diagnostic impressions.</div>`}
        </div>`,
      );

      morph($("tab-morphology"), html`${qcCard}${diffCard}${poikCard}`, syncActive);
    },
    renderManualTab(ev, syncActive) {
      const man = Store.caseState.manual;
      const me = ev.manualEval;
      const bfMeta = Config.BODY_FLUID_TYPES[man.hemoFluidType] || Config.BODY_FLUID_TYPES.peripheral_blood;

      const hemoCard = card(
        html`Neubauer Hemocytometer &amp; Body Fluid Analysis`,
        badge("badge-neutral", `Side QC ≤${Store.settings.hemoQcPct}%`),
        html`<div class="card-body stack-md">
          <div class="form-grid-5">
            ${field("Fluid / Specimen", html`<select id="manFluidType" data-bind="man:hemoFluidType">${selectOpts(Object.entries(Config.BODY_FLUID_TYPES).map(([k, v]) => [k, v.label]), man.hemoFluidType)}</select>`, { forId: "manFluidType" })}
            ${field("Dilution Factor", html`<input id="manHemoDil" type="number" min="1" step="1" value="${man.hemoDilution}" data-bind="man:hemoDilution" />`, { forId: "manHemoDil" })}
            ${field("Squares Counted / Side", html`<input id="manHemoSq" type="number" min="1" step="1" value="${man.hemoSquares}" data-bind="man:hemoSquares" />`, { forId: "manHemoSq" })}
            ${field("Side 1 TNC Count", html`<input id="manHemoSide1" type="number" min="0" step="1" value="${man.hemoSide1}" data-bind="man:hemoSide1" placeholder="e.g. 135" />`, { forId: "manHemoSide1" })}
            ${field("Side 2 TNC Count", html`<input id="manHemoSide2" type="number" min="0" step="1" value="${man.hemoSide2}" data-bind="man:hemoSide2" placeholder="e.g. 142" />`, { forId: "manHemoSide2" })}
          </div>
          <div class="section-divider">RBC Chamber Count (Optional / Traumatic Tap)</div>
          <div class="form-grid-5">
            ${field("RBC Side 1 Count", html`<input id="manRbcS1" type="number" min="0" step="1" value="${man.hemoRbcSide1}" data-bind="man:hemoRbcSide1" placeholder="Optional" />`, { forId: "manRbcS1" })}
            ${field("RBC Side 2 Count", html`<input id="manRbcS2" type="number" min="0" step="1" value="${man.hemoRbcSide2}" data-bind="man:hemoRbcSide2" placeholder="Optional" />`, { forId: "manRbcS2" })}
            ${field("RBC Dilution", html`<input id="manRbcDil" type="number" min="1" step="1" value="${man.hemoRbcDilution}" data-bind="man:hemoRbcDilution" />`, { forId: "manRbcDil" })}
            ${field("RBC Squares / Side", html`<input id="manRbcSq" type="number" min="1" step="1" value="${man.hemoRbcSquares}" data-bind="man:hemoRbcSquares" />`, { forId: "manRbcSq" })}
            ${field("Square Size", html`<select id="manRbcSqType" data-bind="man:hemoRbcSquareType">${selectOpts([["small", "Small (0.04 mm²)"], ["large", "Large (1.0 mm²)"]], man.hemoRbcSquareType)}</select>`, { forId: "manRbcSqType" })}
          </div>
          ${man.hemoFluidType !== "peripheral_blood" ? html`
            <div class="${man.hemoFluidType === "csf" ? "form-grid-4" : "form-grid-2"}">
              ${field("Appearance", html`<select id="manBfAppearance" data-bind="man:bfAppearance">${selectOpts(Object.entries(Config.BF_APPEARANCES), man.bfAppearance)}</select>`, { forId: "manBfAppearance" })}
              ${man.hemoFluidType === "csf" ? field("Tube 1→4 Clearing", html`<select id="manBfTubeClearing" data-bind="man:bfTubeClearing">${selectOpts([["", "Not applicable / Clear"], ["clears", "Clears (favors traumatic tap)"], ["consistent", "Consistent bloody (favors SAH)"]], man.bfTubeClearing)}</select>`, { forId: "manBfTubeClearing" }) : ""}
              ${man.hemoFluidType === "csf" ? field("Blood WBC Override (×10⁹/L)", html`<input id="manBfBloodWbc" type="number" min="0" step="0.1" value="${man.bfBloodWbc}" data-bind="man:bfBloodWbc" placeholder="Defaults to Tab 1 CBC" />`, { forId: "manBfBloodWbc" }) : ""}
              ${man.hemoFluidType === "csf" ? field("Blood RBC Override (×10¹²/L)", html`<input id="manBfBloodRbc" type="number" min="0" step="0.01" value="${man.bfBloodRbc}" data-bind="man:bfBloodRbc" placeholder="Defaults to Tab 1 CBC" />`, { forId: "manBfBloodRbc" }) : ""}
              ${man.hemoFluidType === "synovial" ? field("Synovial Crystals", html`<select id="manBfCrystals" data-bind="man:bfCrystals">${selectOpts(Object.entries(Config.CRYSTAL_TYPES), man.bfCrystals)}</select>`, { forId: "manBfCrystals" }) : ""}
            </div>
            ${man.hemoFluidType === "csf" ? html`<div class="checkbox-row" style="margin-top:0; padding-top:0; border-top:none;"><label class="check-label"><input type="checkbox" id="manBfXanthochromia" data-bind="manBool:bfXanthochromia"${man.bfXanthochromia ? raw(" checked") : ""} /> Xanthochromia Present</label></div>` : ""}
            <div class="section-divider">Cytospin ${bfMeta.diffMode === "5part" ? "5-Part Differential (CSF)" : "2-Part Differential"} (%)</div>
            <div class="form-grid">
              ${field("PMNs / Neutrophils (%)", html`<input id="bfDiffPmn" type="number" min="0" max="100" value="${man.bfDiff.pmn}" data-bind="bfDiff:pmn" />`, { forId: "bfDiffPmn" })}
              ${bfMeta.diffMode === "5part"
                ? html`
                  ${field("Lymphocytes (%)", html`<input id="bfDiffLymph" type="number" min="0" max="100" value="${man.bfDiff.lymph}" data-bind="bfDiff:lymph" />`, { forId: "bfDiffLymph" })}
                  ${field("Monocytes (%)", html`<input id="bfDiffMono" type="number" min="0" max="100" value="${man.bfDiff.mono}" data-bind="bfDiff:mono" />`, { forId: "bfDiffMono" })}
                  ${field("Eosinophils (%)", html`<input id="bfDiffEos" type="number" min="0" max="100" value="${man.bfDiff.eos}" data-bind="bfDiff:eos" />`, { forId: "bfDiffEos" })}
                  ${field("Basophils (%)", html`<input id="bfDiffBaso" type="number" min="0" max="100" value="${man.bfDiff.baso}" data-bind="bfDiff:baso" />`, { forId: "bfDiffBaso" })}`
                : field("Mononuclear / Other (%)", html`<input id="bfDiffOther" type="number" min="0" max="100" value="${man.bfDiff.macrophageOther}" data-bind="bfDiff:macrophageOther" />`, { forId: "bfDiffOther" })}
              ${field("Abnormal / Malignant (%)", html`<input id="bfDiffAbn" type="number" min="0" max="100" value="${man.bfDiff.abnormal}" data-bind="bfDiff:abnormal" />`, { forId: "bfDiffAbn" })}
            </div>` : ""}
          <div class="results-grid">
            <div class="result-box ${me.hemocytometer.status === "pass" ? "is-ok" : (me.hemocytometer.status === "fail" ? "is-err" : "")}">
              <span class="result-box-label">TNC Count (${me.hemocytometer.unit || bfMeta.unit})</span>
              <span class="result-box-val">${me.hemocytometer.tncDisplay !== null && me.hemocytometer.tncDisplay !== undefined ? `${me.hemocytometer.tncDisplay} ${me.hemocytometer.unit || bfMeta.unit}` : "—"}</span>
              <span class="result-box-sub">${me.hemocytometer.qcOk !== null ? `Side diff: ${me.hemocytometer.diffPctMean}% (${me.hemocytometer.qcOk ? "QC PASS" : "QC FAIL — Repeat"})` : "Top-and-Left boundary rule."}</span>
            </div>
            ${me.hemocytometer.rbcE6L !== null ? html`
              <div class="result-box ${me.hemocytometer.rbcQcOk ? "is-ok" : "is-err"}">
                <span class="result-box-label">RBC Chamber Count</span>
                <span class="result-box-val">${me.hemocytometer.rbcE6L.toLocaleString()} ×10⁶/L</span>
                <span class="result-box-sub">Side diff: ${me.hemocytometer.rbcDiffPct}% (${me.hemocytometer.rbcQcOk ? "QC PASS" : "QC FAIL"})</span>
              </div>` : ""}
            ${me.hemocytometer.correctedCsfWbc !== null ? html`
              <div class="result-box ${me.hemocytometer.rbcQcOk === false ? "is-warn" : "is-blue"}">
                <span class="result-box-label">Traumatic Tap Corrected CSF WBC</span>
                <span class="result-box-val">${me.hemocytometer.correctedCsfWbc} ×10⁶/L</span>
                <span class="result-box-sub">Using RBC ${me.hemocytometer.rbcE6L} ×10⁶/L &amp; CBC ratio.${me.hemocytometer.rbcQcOk === false ? " RBC chamber QC failed — verify before clinical use." : ""}</span>
              </div>` : ""}
            ${(me.hemocytometer.bfInterpretation || me.hemocytometer.appearanceNote || me.hemocytometer.crystalNote) ? html`
              <div class="result-box">
                <span class="result-box-label">Body Fluid Interpretation</span>
                <span class="result-box-sub">${[me.hemocytometer.bfInterpretation, me.hemocytometer.appearanceNote, me.hemocytometer.crystalNote].filter(Boolean).join(" ")}</span>
              </div>` : ""}
          </div>
        </div>`,
      );

      const lowerGrid = html`
        <div class="two-col-grid">
          ${card(
            html`Manual Reticulocyte Count &amp; RPI`,
            badge("badge-neutral", "≤25% Duplicate QC"),
            html`<div class="card-body stack-md">
              <div class="form-grid">
                ${field("Slide 1 Retics", html`<input id="manReticSlide1" type="number" min="0" step="1" value="${man.reticSlide1}" data-bind="man:reticSlide1" placeholder="e.g. 17" />`, { forId: "manReticSlide1" })}
                ${field("Slide 2 Retics", html`<input id="manReticSlide2" type="number" min="0" step="1" value="${man.reticSlide2}" data-bind="man:reticSlide2" placeholder="e.g. 19" />`, { forId: "manReticSlide2" })}
                ${field("RBCs / Slide", html`<input id="manReticPerSlide" type="number" min="100" step="100" value="${man.reticRbcsPerSlide}" data-bind="man:reticRbcsPerSlide" />`, { forId: "manReticPerSlide" })}
              </div>
              <div class="results-grid">
                <div class="result-box ${me.retic.status === "pass" ? "is-ok" : (me.retic.status === "fail" ? "is-warn" : "")}">
                  <span class="result-box-label">Relative / Absolute</span>
                  <span class="result-box-val">${me.retic.relPct !== null ? `${me.retic.relPct}%` : "—"}</span>
                  <span class="result-box-sub">${me.retic.absE9L !== null ? `Abs: ${me.retic.absE9L} ×10⁹/L · ` : ""}${me.retic.diffPct !== null ? `Diff: ${me.retic.diffPct}%` : "Enter CBC RBC & Hct for Abs/RPI."}</span>
                </div>
                <div class="result-box ${me.retic.rpi !== null ? (me.retic.rpi >= 2 ? "is-ok" : "is-warn") : ""}">
                  <span class="result-box-label">CRC / RPI</span>
                  <span class="result-box-val">${me.retic.rpi !== null ? `RPI ${me.retic.rpi}` : "—"}</span>
                  <span class="result-box-sub">${me.retic.interpretation || "Maturation factor scales with Hct."}</span>
                </div>
              </div>
            </div>`,
          )}
          ${card(
            html`Microhematocrit, ESR &amp; High-Hct Citrate`,
            badge("badge-neutral", "CLSI H21"),
            html`<div class="card-body stack-md">
              <div class="form-grid">
                ${field("PCV Tube 1 (L/L)", html`<input id="manPcvTube1" type="number" min="0" max="1" step="0.005" value="${man.pcvTube1}" data-bind="man:pcvTube1" />`, { forId: "manPcvTube1" })}
                ${field("PCV Tube 2 (L/L)", html`<input id="manPcvTube2" type="number" min="0" max="1" step="0.005" value="${man.pcvTube2}" data-bind="man:pcvTube2" />`, { forId: "manPcvTube2" })}
                ${field("Plasma Appearance", html`<select id="manPcvPlasma" data-bind="man:pcvPlasmaAppearance">${selectOpts([["straw", "Clear Straw (Valid)"], ["icteric", "Icteric / Yellow"], ["cloudy", "Lipemic / Cloudy"], ["pink", "Pink (Hemolyzed — INVALID)"]], man.pcvPlasmaAppearance)}</select>`, { forId: "manPcvPlasma" })}
              </div>
              <div class="form-grid-2">
                ${field("Westergren ESR (mm/h)", html`<input id="manEsrVal" type="number" min="0" step="1" value="${man.esrMmHr}" data-bind="man:esrMmHr" />`, { forId: "manEsrVal" })}
                ${field("ESR Hours Since Draw", html`<input id="manEsrHours" type="number" min="0" step="0.5" value="${man.esrHoursSinceDraw}" data-bind="man:esrHoursSinceDraw" placeholder="≤4 h" />`, { forId: "manEsrHours" })}
                ${field("ESR Sex Limit", html`<select id="manEsrSex" data-bind="man:esrSex">${selectOpts([["unspecified", "From Profile"], ["male", "Male (≤15 / ≤20)"], ["female", "Female (≤20 / ≤30)"]], man.esrSex)}</select>`, { forId: "manEsrSex" })}
                ${field("ESR Age (Years)", html`<input id="manEsrAge" type="number" min="0" step="1" value="${man.esrAgeYears}" data-bind="man:esrAgeYears" placeholder="From Patient" />`, { forId: "manEsrAge" })}
                ${field("Citrate Hct Override (L/L)", html`<input id="manCitrateHct" type="number" min="0" max="1" step="0.01" value="${man.citrateHct}" data-bind="man:citrateHct" placeholder="Defaults to CBC Hct" />`, { forId: "manCitrateHct" })}
                ${field("Blood Volume (mL)", html`<input id="manCitrateVol" type="number" min="0.5" step="0.1" value="${man.citrateBloodVolMl}" data-bind="man:citrateBloodVolMl" />`, { forId: "manCitrateVol" })}
              </div>
              <div class="results-grid">
                <div class="result-box ${me.pcv.status === "pass" ? "is-ok" : (me.pcv.status === "invalid" ? "is-err" : (me.pcv.status === "fail" ? "is-warn" : ""))}">
                  <span class="result-box-label">Manual PCV</span>
                  <span class="result-box-val">${me.pcv.status === "invalid" ? "INVALID" : (me.pcv.mean !== null ? `${me.pcv.mean.toFixed(3)} L/L` : "—")}</span>
                  <span class="result-box-sub">${me.pcv.diff !== null ? `Diff ${me.pcv.diff.toFixed(3)} (${me.pcv.status.toUpperCase()})` : "Duplicate tolerance ≤0.01 L/L."}</span>
                </div>
                <div class="result-box ${me.esr.status === "high" ? "is-warn" : (me.esr.status === "normal" ? "is-ok" : "")}">
                  <span class="result-box-label">Westergren ESR</span>
                  <span class="result-box-val">${me.esr.val !== null ? `${me.esr.val} mm/h` : "—"}</span>
                  <span class="result-box-sub">${me.esr.limit !== null ? `Limit ≤${me.esr.limit} mm/h (${me.esr.status.toUpperCase()})` : "Read at 60 min (≤4 h stability)."}</span>
                </div>
                <div class="result-box ${me.citrateAdjust.status === "adjust" ? "is-warn" : (me.citrateAdjust.status === "standard" ? "is-ok" : "")}">
                  <span class="result-box-label">CLSI H21 Citrate Volume</span>
                  <span class="result-box-val">${me.citrateAdjust.requiredCitrateMl !== null ? `${me.citrateAdjust.requiredCitrateMl} mL` : "—"}</span>
                  <span class="result-box-sub">${me.citrateAdjust.status === "adjust" ? `Hct >0.55! Remove ${me.citrateAdjust.removeCitrateMl} mL from std ${me.citrateAdjust.standardCitrateMl} mL tube.` : (me.citrateAdjust.status === "standard" ? "Standard 9:1 ratio applies." : "Enter Hct >0.55 to adjust.")}</span>
                </div>
              </div>
            </div>`,
          )}
        </div>`;

      morph($("tab-manual"), html`${hemoCard}${lowerGrid}`, syncActive);
    },
    renderHemostasisTab(ev, syncActive) {
      const hemo = Store.caseState.hemostasis;
      const he = ev.hemostasisEval;

      const screenCard = card(
        html`Coagulation Screening &amp; Cascade Localization`,
        html`<div class="flex-row">
          <select id="hemoQcStatus" class="tbl-sel" style="width:auto; min-width:210px;" data-bind="hemo:qcStatus">${selectOpts(Object.entries(Config.COAG_QC_STATUSES), hemo.qcStatus)}</select>
        </div>`,
        html`<div class="card-body stack-md">
          <div class="coag-cascade-bar" aria-label="Coagulation pathway status">
            <div class="cascade-node ${he.pathways.extrinsic === "normal" ? "is-normal" : (he.pathways.extrinsic === "prolonged" ? "is-prolonged" : "")}">
              <div class="cascade-node-title">Extrinsic (PT/INR)</div>
              <div class="cascade-node-sub">FVII · ${he.pathways.extrinsic === "empty" ? "Waiting" : he.pathways.extrinsic}</div>
            </div>
            <div class="cascade-node ${he.pathways.intrinsic === "normal" ? "is-normal" : (he.pathways.intrinsic === "prolonged" ? "is-prolonged" : "")}">
              <div class="cascade-node-title">Intrinsic (aPTT)</div>
              <div class="cascade-node-sub">XII, XI, IX, VIII · ${he.pathways.intrinsic === "empty" ? "Waiting" : he.pathways.intrinsic}</div>
            </div>
            <div class="cascade-node ${he.pathways.common === "normal" ? "is-normal" : (he.pathways.common === "prolonged" ? "is-prolonged" : "")}">
              <div class="cascade-node-title">Common (PT &amp; aPTT)</div>
              <div class="cascade-node-sub">X, V, II, I · ${he.pathways.common === "empty" ? "Waiting" : he.pathways.common}</div>
            </div>
            <div class="cascade-node ${he.pathways.fibrin === "normal" ? "is-normal" : (he.pathways.fibrin === "prolonged" ? "is-prolonged" : "")}">
              <div class="cascade-node-title">Fibrin (TT / Fib)</div>
              <div class="cascade-node-sub">Thrombin → Clot · ${he.pathways.fibrin === "empty" ? "Waiting" : he.pathways.fibrin}</div>
            </div>
          </div>

          <div class="form-grid-5">
            ${field("Anticoagulant Context", html`<select id="hemoAnticoag" data-bind="hemo:anticoagContext">${selectOpts(Object.entries(Config.ANTICOAGULANT_CONTEXTS), hemo.anticoagContext)}</select>`, { forId: "hemoAnticoag" })}
            ${field("PT (s)", html`<input id="hemoPt" type="number" min="0" step="0.1" value="${hemo.pt}" data-bind="hemo:pt" placeholder="10.5–13.5" />`, { forId: "hemoPt" })}
            ${field("INR (auto if blank)", html`<input id="hemoInr" type="number" min="0" step="0.01" value="${hemo.inr}" data-bind="hemo:inr" placeholder="${he.values.calcInr !== null ? `Calc ${he.values.calcInr}` : "0.8–1.2"}" />`, { forId: "hemoInr" })}
            ${field("aPTT (s)", html`<input id="hemoAptt" type="number" min="0" step="0.1" value="${hemo.aptt}" data-bind="hemo:aptt" placeholder="25.0–35.0" />`, { forId: "hemoAptt" })}
            ${field("Thrombin Time (s)", html`<input id="hemoTt" type="number" min="0" step="0.1" value="${hemo.tt}" data-bind="hemo:tt" placeholder="14.0–20.0" />`, { forId: "hemoTt" })}
            ${field("Reptilase Time (s)", html`<input id="hemoRt" type="number" min="0" step="0.1" value="${hemo.reptilase}" data-bind="hemo:reptilase" placeholder="14.0–21.0" />`, { forId: "hemoRt" })}
            ${field("Fibrinogen (g/L)", html`<input id="hemoFib" type="number" min="0" step="0.1" value="${hemo.fibrinogen}" data-bind="hemo:fibrinogen" placeholder="${ev.cbcEval.isPregnant ? "3.5–6.5 (preg.)" : "2.0–4.0"}" />`, { forId: "hemoFib" })}
            ${field("D-dimer (mg/L FEU)", html`<input id="hemoDdimer" type="number" min="0" step="0.01" value="${hemo.dDimer}" data-bind="hemo:dDimer" placeholder="<0.50" />`, { forId: "hemoDdimer" })}
            ${field("Anti-Xa (IU/mL)", html`<input id="hemoAntiXa" type="number" min="0" step="0.01" value="${hemo.antiXa}" data-bind="hemo:antiXa" placeholder="Optional" />`, { forId: "hemoAntiXa" })}
            ${field("ADAMTS-13 (%)", html`<input id="hemoAdamts13" type="number" min="0" step="1" value="${hemo.adamts13}" data-bind="hemo:adamts13" placeholder="<10% = TTP" />`, { forId: "hemoAdamts13" })}
          </div>
          <div class="checkbox-row" style="margin-top:0; padding-top:0; border-top:none;">
            <label class="check-label"><input type="checkbox" id="ptHistBleed" data-bind="ptBool:historyBleeding"${Store.caseState.patient.historyBleeding ? raw(" checked") : ""} /> Clinical Bleeding History</label>
            <label class="check-label"><input type="checkbox" id="ptHistThromb" data-bind="ptBool:historyThrombosis"${Store.caseState.patient.historyThrombosis ? raw(" checked") : ""} /> Thrombosis / VTE / APS History</label>
          </div>

          ${he.qcBlocked ? html`<div class="impression-item err"><div class="impression-title">${he.pattern.title}</div><div class="impression-detail">${he.pattern.detail}</div></div>` : ""}
          ${!he.qcBlocked && he.tma ? html`<div class="impression-item ${he.tma.tone}"><div class="impression-title">${he.tma.title}</div><div class="impression-detail">${he.tma.detail}</div></div>` : ""}
          ${!he.qcBlocked && he.pattern.title ? html`<div class="impression-item info"><div class="impression-title">${he.pattern.title}</div><div class="impression-detail">${he.pattern.detail}${he.pattern.suggestedFactors.length ? html` <strong>Next steps:</strong> ${he.pattern.suggestedFactors.join(" · ")}.` : ""}</div></div>` : ""}
        </div>`,
      );

      const mixCard = card(
        html`1:1 Mixing Study (Rosner ICA)`,
        badge("badge-neutral", `<${Store.settings.rosnerCorrectMax}% Corr. · >${Store.settings.rosnerInhibitorMin}% Inhib.`),
        html`<div class="card-body stack-md">
          <div class="form-grid">
            ${field("Assay", html`<select id="hemoMixTarget" data-bind="hemo:mixTarget">${selectOpts([["aptt", "aPTT 1:1 Mix"], ["pt", "PT 1:1 Mix"]], hemo.mixTarget)}</select>`, { forId: "hemoMixTarget" })}
            ${field("NPP Control (s)", html`<input id="hemoMixNpp" type="number" min="0" step="0.1" value="${hemo.mixNpp}" data-bind="hemo:mixNpp" placeholder="${hemo.mixTarget === "pt" ? "e.g. 12" : "e.g. 30"}" />`, { forId: "hemoMixNpp" })}
            ${field("Patient (s)", html`<input id="hemoMixPatient" type="number" min="0" step="0.1" value="${hemo.mixPatient}" data-bind="hemo:mixPatient" placeholder="${hemo.mixTarget === "pt" ? "e.g. 28" : "e.g. 70"}" />`, { forId: "hemoMixPatient" })}
            ${field("Immediate 1:1 Mix (s)", html`<input id="hemoMixImm" type="number" min="0" step="0.1" value="${hemo.mixImmediate}" data-bind="hemo:mixImmediate" placeholder="${hemo.mixTarget === "pt" ? "e.g. 14" : "e.g. 35"}" />`, { forId: "hemoMixImm" })}
            ${field("2 h Control Mix (s)", html`<input id="hemoMixCtrl2h" type="number" min="0" step="0.1" value="${hemo.mixControl2h}" data-bind="hemo:mixControl2h" placeholder="Req. for 2 h mix" />`, { forId: "hemoMixCtrl2h" })}
            ${field("2 h Incubated Mix (s)", html`<input id="hemoMixInc2h" type="number" min="0" step="0.1" value="${hemo.mixIncubated2h}" data-bind="hemo:mixIncubated2h" placeholder="${hemo.mixTarget === "pt" ? "2 h incubated mix" : "Rule out FVIII inhib."}" />`, { forId: "hemoMixInc2h" })}
          </div>
          <div class="results-grid">
            <div class="result-box ${he.mixing.status === "factor_deficiency" ? "is-ok" : (he.mixing.status.startsWith("inhibitor") ? "is-err" : (["borderline", "invalid_baseline", "indeterminate_2h"].includes(he.mixing.status) ? "is-warn" : ""))}">
              <span class="result-box-label">Rosner Index (ICA)</span>
              <span class="result-box-val">${he.mixing.rosnerImm !== null ? `${he.mixing.rosnerImm}%` : "—"}</span>
              <span class="result-box-sub">${he.mixing.changPct !== null ? `Chang % Corr: ${he.mixing.changPct}%` : ""}${he.mixing.rosnerInc !== null ? ` · 2 h ICA: ${he.mixing.rosnerInc}%` : ""}</span>
            </div>
            <div class="result-box">
              <span class="result-box-label">Interpretation</span>
              <span class="result-box-sub"><strong>${he.qcBlocked ? he.pattern.title : (he.mixing.interpretation || "Waiting for NPP, Patient, and Immediate Mix.")}</strong> ${he.mixing.detail}</span>
            </div>
          </div>
        </div>`,
      );

      const scoresCard = html`
        <div class="two-col-grid">
          ${card(
            html`ISTH Overt DIC Score`,
            badge(he.dic.overt ? "badge-err" : "badge-neutral", he.dic.score !== null ? `${he.dic.score} / 8${he.dic.complete ? "" : ` (${he.dic.components.length}/4)`}` : "Waiting"),
            html`<div class="card-body stack-md">
              <label class="check-label"><input type="checkbox" id="hemoDicUnderlying" data-bind="hemoBool:dicUnderlyingDisorder"${hemo.dicUnderlyingDisorder ? raw(" checked") : ""} /> Known underlying DIC-associated disorder present</label>
              <div class="result-box ${he.dic.overt ? "is-err" : (he.dic.status === "non_overt" && he.dic.complete ? "is-ok" : "")}">
                <span class="result-box-label">Classification</span>
                <span class="result-box-val">${he.dic.status === "empty" ? "—" : he.dic.label}</span>
                <span class="result-box-sub">${he.dic.components.map((c) => `${c.label}: +${c.pts}`).join(" · ") || "Reads PLT (Tab 1) + PT, Fibrinogen, D-dimer above."}</span>
              </div>
            </div>`,
          )}
          ${card(
            html`4Ts HIT Probability Score`,
            badge(he.hit.status === "high" ? "badge-err" : (he.hit.status === "intermediate" ? "badge-warn" : (he.hit.status === "low" ? "badge-ok" : "badge-neutral")), he.hit.score !== null ? `${he.hit.score} / 8` : "Waiting"),
            html`<div class="card-body stack-md">
              <div class="form-grid-2">
                ${field("Thrombocytopenia", html`<select id="hemoHitThrombo" data-bind="hemo:hitThrombocytopenia">${selectOpts([["", "Select…"], ["0", "0 — <30% fall or nadir <10"], ["1", "1 — 30–50% fall or nadir 10–19"], ["2", "2 — >50% fall & nadir ≥20"]], hemo.hitThrombocytopenia)}</select>`, { forId: "hemoHitThrombo" })}
                ${field("Timing of Fall", html`<select id="hemoHitTiming" data-bind="hemo:hitTiming">${selectOpts([["", "Select…"], ["0", "0 — ≤4 d (no recent heparin)"], ["1", "1 — >10 d or unclear"], ["2", "2 — Days 5–10 (or ≤1 d w/ prior 30 d)"]], hemo.hitTiming)}</select>`, { forId: "hemoHitTiming" })}
                ${field("Thrombosis / Sequelae", html`<select id="hemoHitThrombosis" data-bind="hemo:hitThrombosis">${selectOpts([["", "Select…"], ["0", "0 — None"], ["1", "1 — Progressive/recurrent/suspected"], ["2", "2 — Proven new thrombosis / skin necrosis"]], hemo.hitThrombosis)}</select>`, { forId: "hemoHitThrombosis" })}
                ${field("Other Causes", html`<select id="hemoHitOther" data-bind="hemo:hitOtherCauses">${selectOpts([["", "Select…"], ["0", "0 — Definite other cause"], ["1", "1 — Possible other cause"], ["2", "2 — None apparent"]], hemo.hitOtherCauses)}</select>`, { forId: "hemoHitOther" })}
              </div>
              ${he.hit.status !== "empty" ? html`<div class="result-box ${he.hit.status === "high" ? "is-err" : (he.hit.status === "intermediate" ? "is-warn" : "is-ok")}"><span class="result-box-label">${he.hit.risk}</span><span class="result-box-sub">${he.hit.recommendation}</span></div>` : ""}
            </div>`,
          )}
        </div>`;

      morph($("tab-hemostasis"), html`${screenCard}${mixCard}${scoresCard}`, syncActive);
    },
    renderSettingsTab(syncActive) {
      const d = Store.settingsUi.draft;
      const dirty = Store.settingsUi.dirty;
      const lui = Store.libraryUi;
      const lib = Store.library || [];
      const POLICY_ONLY_CODES = new Set(["HEMO_QC", "PBF_EST"]);
      const REF_ONLY_CODES = new Set(["FVIII", "FIX", "FXI", "FVII", "FX", "FV", "FII", "VWF_AG", "ESR_LT50", "ESR_GE50", "CSF_RBC", "CIT_MULT"]);

      const actionBar = html`
        <div class="settings-dirty-bar${dirty ? " is-dirty" : ""}">
          <div class="flex-row">
            <strong>${dirty ? "Unsaved Policy Changes" : "Clinical Policy Synced"}</strong>
            ${dirty ? badge("badge-warn", "Dirty") : badge("badge-ok", "Saved")}
          </div>
          <div class="flex-row">
            <button type="button" class="btn btn-sm" data-act="resetSettings">Reset Defaults</button>
            <button type="button" class="btn btn-sm" data-act="discardSettings"${dirty ? "" : raw(" disabled")}>Discard</button>
            <button type="button" class="btn btn-sm btn-primary" data-act="saveSettings"${dirty ? "" : raw(" disabled")}>Save Policy</button>
          </div>
        </div>`;

      const policyCard = card(
        html`Clinical Policy &amp; Thresholds`,
        html`<span class="muted-note">Changes apply immediately after Save</span>`,
        html`<div class="card-body">
          <div class="form-grid-4">
            ${field("Rule of Three Tol. (L/L)", html`<input id="setRotTol" type="number" step="0.005" min="0" value="${d.ruleOfThreeTol}" data-bind="set:ruleOfThreeTol" />`, { forId: "setRotTol" })}
            ${field("nRBC Correction (/100 WBC)", html`<input id="setNrbcThr" type="number" step="1" min="1" value="${d.nrbcCorrectionThreshold}" data-bind="set:nrbcCorrectionThreshold" />`, { forId: "setNrbcThr" })}
            ${field("Critical Low Hb (g/L)", html`<input id="setCritHb" type="number" step="1" min="10" value="${d.critHbLow}" data-bind="set:critHbLow" />`, { forId: "setCritHb" })}
            ${field("Critical Low PLT (×10⁹/L)", html`<input id="setCritPlt" type="number" step="1" min="5" value="${d.critPltLow}" data-bind="set:critPltLow" />`, { forId: "setCritPlt" })}
            ${field("Critical High INR", html`<input id="setCritInr" type="number" step="0.1" min="1.5" max="15" value="${d.critInrHigh}" data-bind="set:critInrHigh" />`, { forId: "setCritInr" })}
            ${field("PBF Estimate Tol. (%)", html`<input id="setPbfTol" type="number" step="1" min="5" max="100" value="${d.pbfEstimateTolPct}" data-bind="set:pbfEstimateTolPct" />`, { forId: "setPbfTol" })}
            ${field("WBC Field Factor", html`<input id="setWbcFactor" type="number" step="0.1" min="0.1" max="10" value="${d.wbcFieldFactor}" data-bind="set:wbcFieldFactor" />`, { forId: "setWbcFactor" })}
            ${field("PLT Field Factor", html`<input id="setPltFactor" type="number" step="1" min="1" max="50" value="${d.pltFieldFactor}" data-bind="set:pltFieldFactor" />`, { forId: "setPltFactor" })}
            ${field("Hemocytometer QC (%)", html`<input id="setHemoQc" type="number" step="1" min="1" max="50" value="${d.hemoQcPct}" data-bind="set:hemoQcPct" />`, { forId: "setHemoQc" })}
            ${field("Rosner Corrected Max (%)", html`<input id="setRosnerMax" type="number" step="1" min="1" max="50" value="${d.rosnerCorrectMax}" data-bind="set:rosnerCorrectMax" />`, { forId: "setRosnerMax" })}
            ${field("Rosner Inhibitor Min (%)", html`<input id="setRosnerMin" type="number" step="1" min="2" max="80" value="${d.rosnerInhibitorMin}" data-bind="set:rosnerInhibitorMin" />`, { forId: "setRosnerMin" })}
            ${field("PT MNPT (s)", html`<input id="setPtMnpt" type="number" step="0.1" min="5" max="30" value="${d.ptMnpt}" data-bind="set:ptMnpt" />`, { forId: "setPtMnpt" })}
            ${field("PT Reagent ISI", html`<input id="setPtIsi" type="number" step="0.01" min="0.5" max="3" value="${d.ptIsi}" data-bind="set:ptIsi" />`, { forId: "setPtIsi" })}
            ${field("PT ULN (s)", html`<input id="setPtUln" type="number" step="0.1" min="5" max="30" value="${d.ptUln}" data-bind="set:ptUln" />`, { forId: "setPtUln" })}
            ${field("aPTT ULN (s)", html`<input id="setApttUln" type="number" step="0.1" min="15" max="60" value="${d.apttUln}" data-bind="set:apttUln" />`, { forId: "setApttUln" })}
            ${field("Poikilocyte Grading", html`<select id="setPoikStd" data-bind="set:poikGradingStandard">${selectOpts([["bcit", "BCIT Two-Tier"], ["icsh", "ICSH 2015"]], d.poikGradingStandard)}</select>`, { forId: "setPoikStd" })}
          </div>
        </div>`,
      );

      const categories = [...new Set(lib.map((t) => t.category))].sort();
      const q = lui.search.trim().toLowerCase();
      const filtered = lib
        .filter((t) => lui.categoryFilter === "all" || t.category === lui.categoryFilter)
        .filter((t) => !q || `${t.table} ${t.name} ${t.category} ${t.population}`.toLowerCase().includes(q))
        .sort((a, b) => {
          const k = lui.sort.key;
          const va = k === "rows" ? a.rows.length : String(a[k] || "").toLowerCase();
          const vb = k === "rows" ? b.rows.length : String(b[k] || "").toLowerCase();
          const cmp = va < vb ? -1 : (va > vb ? 1 : 0);
          return lui.sort.dir === "asc" ? cmp : -cmp;
        });
      const sortArrow = (k) => (lui.sort.key === k ? (lui.sort.dir === "asc" ? "▲" : "▼") : "↕");

      const libCard = card(
        html`Reference Interval Library`,
        html`<div class="flex-row">
          <button type="button" class="btn btn-sm" data-act="importTable">Import CSV</button>
          <button type="button" class="btn btn-sm" data-act="reloadLibrary">Reload Library Folder</button>
        </div>`,
        html`<div class="card-body stack-md">
          <div class="library-filters">
            <input id="libSearch" type="search" value="${lui.search}" data-bind="lib:search" placeholder="Search table, population, or category..." />
            <select id="libCategory" data-bind="lib:categoryFilter">
              <option value="all"${lui.categoryFilter === "all" ? raw(" selected") : ""}>All Categories</option>
              ${selectOpts(categories.map((c) => [c, c]), lui.categoryFilter)}
            </select>
          </div>
          <div class="lib-table-wrapper">
            <table class="clin-table lib-table">
              <thead>
                <tr>
                  <th class="sortable${lui.sort.key === "table" ? " sort-active" : ""}" data-act="sortLib" data-key="table">Table <span class="sort-indicator">${sortArrow("table")}</span></th>
                  <th class="sortable${lui.sort.key === "name" ? " sort-active" : ""}" data-act="sortLib" data-key="name">Reference Table <span class="sort-indicator">${sortArrow("name")}</span></th>
                  <th class="sortable${lui.sort.key === "category" ? " sort-active" : ""}" data-act="sortLib" data-key="category">Category <span class="sort-indicator">${sortArrow("category")}</span></th>
                  <th>Population</th>
                  <th class="sortable col-num${lui.sort.key === "rows" ? " sort-active" : ""}" data-act="sortLib" data-key="rows">Rows <span class="sort-indicator">${sortArrow("rows")}</span></th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                ${filtered.length === 0
                  ? html`<tr data-k="empty"><td colspan="6" class="empty-state">No reference tables match your filter.</td></tr>`
                  : filtered.map((t) => {
                    const exp = lui.expandedIds.has(t.id);
                    return html`
                      <tr class="lib-lot-row${exp ? " expanded" : ""}" data-k="lib:${t.id}" data-act="toggleLibRow" data-id="${t.id}">
                        <td class="mono-bold">${t.table}</td>
                        <td><div class="lib-name-cell"><span class="lib-chevron">${exp ? "▾" : "▸"}</span><strong>${t.name}</strong></div></td>
                        <td>${t.category}</td>
                        <td class="muted-note">${t.population}</td>
                        <td class="col-num">${badge("badge-neutral", `${t.rows.length}`)}</td>
                        <td><button type="button" class="btn btn-sm" data-act="exportLibCsv" data-id="${t.id}">Export CSV</button></td>
                      </tr>
                      ${exp ? html`<tr class="lib-expand-row" data-k="exp:${t.id}"><td colspan="6">
                        <div class="lib-expand-wrap">
                          <div class="lib-expand-meta">Edition: <strong>${t.edition}</strong> • Units: ${t.unitSystem}</div>
                          <div class="ts-table-wrap"><table class="clin-table">
                            <thead><tr><th>Code</th><th>Analyte</th><th>Unit</th><th class="col-num">Ref Interval</th><th class="col-num">Critical</th><th>Notes</th><th>Edit</th></tr></thead>
                            <tbody>${t.rows.map((r) => {
                              const isEd = lui.editingRow?.tableId === t.id && lui.editingRow?.code === r.code;
                              if (isEd) {
                                const ed = lui.editingRow.draft;
                                return html`<tr class="row-abn" data-k="ed:${t.id}:${r.code}">
                                  <td class="mono-bold">${r.code}</td>
                                  <td>${r.name}</td>
                                  <td class="muted-note">${r.unit}</td>
                                  <td class="col-num"><div class="flex-row" style="flex-wrap:nowrap; gap:4px;"><input id="libEdRefLow" class="tbl-inp" style="min-width:56px;" type="number" step="any" value="${ed.refLow}" data-bind="libEdit:refLow" aria-label="Ref Low" /><input id="libEdRefHigh" class="tbl-inp" style="min-width:56px;" type="number" step="any" value="${ed.refHigh}" data-bind="libEdit:refHigh" aria-label="Ref High" /></div></td>
                                  <td class="col-num"><div class="flex-row" style="flex-wrap:nowrap; gap:4px;"><input id="libEdCritLow" class="tbl-inp" style="min-width:56px;" type="number" step="any" value="${ed.critLow}" data-bind="libEdit:critLow" aria-label="Crit Low" /><input id="libEdCritHigh" class="tbl-inp" style="min-width:56px;" type="number" step="any" value="${ed.critHigh}" data-bind="libEdit:critHigh" aria-label="Crit High" /></div></td>
                                  <td><input id="libEdNotes" class="tbl-inp tbl-inp-wide" type="text" value="${ed.notes}" data-bind="libEdit:notes" aria-label="Notes" /></td>
                                  <td><div class="flex-row" style="flex-wrap:nowrap; gap:4px;"><button type="button" class="btn btn-sm btn-primary" data-act="saveLibRow">Save</button><button type="button" class="btn btn-sm" data-act="cancelLibRow">Cancel</button></div></td>
                                </tr>`;
                              }
                              return html`<tr data-k="row:${t.id}:${r.code}">
                                <td class="mono-bold">${r.code}</td>
                                <td>${r.name}</td>
                                <td class="muted-note">${r.unit}</td>
                                <td class="col-num muted-note">${formatRi(r)}</td>
                                <td class="col-num muted-note">${r.critLow !== null ? `<${r.critLow}` : ""}${r.critLow !== null && r.critHigh !== null ? " / " : ""}${r.critHigh !== null ? `${r.code === "INR" || r.code === "APTT" ? "≥" : ">"}${r.critHigh}` : ""}${r.critLow === null && r.critHigh === null ? "—" : ""}</td>
                                <td class="muted-note">${r.notes}</td>
                                <td>${POLICY_ONLY_CODES.has(r.code)
                                  ? html`<span class="muted-note" title="Configured in Clinical Policy & Thresholds above">Policy</span>`
                                  : (REF_ONLY_CODES.has(r.code)
                                    ? html`<span class="muted-note" title="Informational reference row">Ref</span>`
                                    : html`<button type="button" class="btn btn-sm" data-act="editLibRow" data-id="${t.id}" data-code="${r.code}">Edit</button>`)}</td>
                              </tr>`;
                            })}</tbody>
                          </table></div>
                        </div>
                      </td></tr>` : ""}
                    `;
                  })}
              </tbody>
            </table>
          </div>
        </div>`,
      );

      const sysCard = card(
        html`System &amp; Storage`,
        badge("badge-neutral", `${lib.length} Library Tables • ${Storage.areSettingsEqual(Store.settings, Config.buildDefaultSettings()) ? "BCIT Defaults" : "Custom Policy"}`),
        html`<div class="card-body"><div class="settings-cache-row">
          <span class="muted-note">Clearing cache removes saved browser settings and library edits, then reloads all CSV tables fresh from <code>reference_library/</code>.</span>
          <button type="button" class="btn btn-sm btn-danger" data-act="clearCache">Clear Cache</button>
        </div></div>`,
      );

      morph($("tab-settings"), html`${actionBar}${policyCard}${libCard}${sysCard}`, syncActive);
    },
    render({ syncActive = false } = {}) {
      const ev = Actions.getEvaluation();
      const valModel = UI.buildValidationModel(ev);
      UI.renderSummaryBar(ev, valModel);
      UI.renderNavBadges(ev);
      const tab = Store.ui.activeTab;
      if (tab === "cbc") UI.renderCbcTab(ev, syncActive);
      else if (tab === "morphology") UI.renderMorphologyTab(ev, syncActive);
      else if (tab === "manual") UI.renderManualTab(ev, syncActive);
      else if (tab === "hemostasis") UI.renderHemostasisTab(ev, syncActive);
      else if (tab === "settings") UI.renderSettingsTab(syncActive);
      if (syncActive) {
        UI.measureStickyOffsets();
        UI.syncStickySummaryVisibility();
      }
    },
    renderAll(syncActive = false) {
      const ev = Actions.getEvaluation();
      const valModel = UI.buildValidationModel(ev);
      UI.renderSummaryBar(ev, valModel);
      UI.renderNavBadges(ev);
      UI.renderCbcTab(ev, syncActive);
      UI.renderMorphologyTab(ev, syncActive);
      UI.renderManualTab(ev, syncActive);
      UI.renderHemostasisTab(ev, syncActive);
      UI.renderSettingsTab(syncActive);
      if (syncActive) {
        UI.measureStickyOffsets();
        UI.syncStickySummaryVisibility();
      }
    },
    switchTab(tab) {
      if (!tab || !$(`tab-${tab}`)) return;
      UI.setStickyValidationExpanded(false);
      Store.ui.tabScrollY[Store.ui.activeTab] = window.scrollY;
      Store.ui.activeTab = tab;
      $$(".nav-tab").forEach((b) => { b.classList.toggle("active", b.dataset.tab === tab); });
      $$(".tab-view").forEach((v) => { v.classList.toggle("active", v.id === `tab-${tab}`); });
      UI.render({ syncActive: true });
      window.scrollTo({ top: Store.ui.tabScrollY[tab] || 0, behavior: "auto" });
      UI.syncStickySummaryVisibility();
    },
    openConfirm(title, message, onProceed, { confirmText = "Confirm", confirmClass = "btn-danger", onCancel = null } = {}) {
      const modal = $("confirmModal");
      if (!modal) return;
      Store.ui.modalReturnFocus.set("confirmModal", document.activeElement);
      $("confirmTitle").textContent = title;
      $("confirmMessage").textContent = message;
      const btn = $("btnConfirmProceed");
      btn.textContent = confirmText;
      btn.className = `btn ${confirmClass}`;
      Store.ui.confirmCallback = onProceed;
      Store.ui.confirmCancelCallback = onCancel;
      modal.classList.add("open");
      btn.focus();
    },
    closeModal(id) {
      const modal = $(id);
      if (!modal) return;
      modal.classList.remove("open");
      const ret = Store.ui.modalReturnFocus.get(id);
      if (ret?.focus) ret.focus();
      Store.ui.modalReturnFocus.delete(id);
      if (id === "confirmModal") {
        Store.ui.confirmCallback = null;
        Store.ui.confirmCancelCallback = null;
      }
    },
    cancelModal(id) {
      const cancelFn = id === "confirmModal" ? Store.ui.confirmCancelCallback : null;
      UI.closeModal(id);
      cancelFn?.();
    },
    showToast(msg, tone = "info") {
      const c = $("toastContainer");
      if (!c) return;
      const el = document.createElement("div");
      el.className = `toast ${tone === "ok" ? "ok" : tone === "err" ? "err" : tone === "warn" ? "warn" : ""}`;
      el.innerHTML = `<span class="toast-msg">${esc(msg)}</span><button type="button" class="toast-close" aria-label="Dismiss">✕</button>`;
      el.querySelector(".toast-close")?.addEventListener("click", () => el.remove());
      c.appendChild(el);
      setTimeout(() => el.remove(), 4200);
    },
  };

  Object.assign(Heme, { UI });
})(window.Heme = window.Heme || {});
