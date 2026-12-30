(function (TM) {
  "use strict";

  const {
    $, $$, hasOwn, isPlainObj, lowTrim,
    makeEmptyAboRhTyping, makeEmptyDat,
    Config, Utils, esc, CE, Storage, Store, Actions,
    clearEditorUiState, SCREEN_STATUS_MAP,
  } = TM;

  /* AUTO-ESCAPING HTML TEMPLATE + KEYED IN-PLACE DOM MORPHER */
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
      if (k) {
        if (!keyed) keyed = new Map();
        keyed.set(k, child);
      }
    }
    let cur = oldParent.firstChild;
    let nextNew;
    for (let newNode = newParent.firstChild; newNode; newNode = nextNew) {
      nextNew = newNode.nextSibling;
      const k = nodeKey(newNode);
      let match = k && keyed ? (keyed.get(k) || null) : null;
      if (match) keyed.delete(k);
      else if (cur && !nodeKey(cur) && sameNode(cur, newNode)) match = cur;
      if (match) {
        if (match !== cur) oldParent.insertBefore(match, cur);
        cur = match.nextSibling;
        if (match.nodeType === 1) {
          const tag = match.tagName;
          if (!syncActive && (tag === "TD" || tag === "TH")
            && match !== document.activeElement && !match.contains(document.activeElement)
            && !match.querySelector("input,select,textarea")
            && match.isEqualNode(newNode)) {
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
    while (cur) {
      const next = cur.nextSibling;
      cur.remove();
      cur = next;
    }
  }

  function morph(root, content, syncActive = false) {
    if (!root) return;
    const tpl = document.createElement("template");
    tpl.innerHTML = typeof content === "string" ? content : content.__raw;
    morphChildren(root, tpl.content, syncActive);
  }

  /* SHARED UI PRIMITIVES */
  const GRADES = ["0", "Wk", "M+", "1+", "2+", "3+", "4+", "mf", "H", "/"];
  const METHOD_OPTS = Object.entries(Config.METHOD_PHASES).map(([k, p]) => [k, `${k} [${p.join(", ")}]`]);
  const XM_OPTS = Object.entries(Config.XM_METHODS).map(([k, m]) => [k, `${k} [${m.phases.join(", ")}]`]);
  const SCREEN_SHORT = { positive: "Positive", negative: "Negative", invalid: "Invalid", incomplete: "Incomplete", awaiting: "Pending" };

  const badge = (cls, text, title = "") =>
    html`<span class="badge ${cls}"${title ? html` title="${title}"` : ""}>${text}</span>`;
  const callout = (tone, title, body, right = "") => right
    ? html`<div class="ts-callout ts-callout-${tone}"><div>${title ? html`<strong>${title}</strong> ` : ""}${body}</div>${right}</div>`
    : html`<div class="ts-callout ts-callout-${tone}"><span>${title ? html`<strong>${title}</strong> ` : ""}${body}</span></div>`;
  const card = (title, right, body, { cls = "", id = "", attrs = "" } = {}) => html`
    <div class="card${cls ? ` ${cls}` : ""}"${id ? html` id="${id}"` : ""}${attrs ? raw(` ${attrs}`) : ""}>
      <div class="card-header"><div class="card-title">${title}</div>${right}</div>
      ${body}
    </div>`;
  const field = (label, control, { forId = "", err = "", errId = "" } = {}) => html`
    <div class="field">
      <label${forId ? html` for="${forId}"` : ""}>${label}</label>${control}
      ${errId ? html`<div class="field-error-msg${err ? "" : " hidden"}" id="${errId}" role="alert">${err ? `⚠ ${err}` : ""}</div>` : ""}
    </div>`;
  const selectOpts = (pairs, cur) =>
    pairs.map(([v, label]) => html`<option value="${v}"${String(cur) === String(v) ? raw(" selected") : ""}>${label}</option>`);
  const methodSelect = (id, cur, opts = METHOD_OPTS, bind = "") =>
    html`<select id="${id}"${bind ? html` data-bind="${bind}"` : ""}>${selectOpts(opts, cur)}</select>`;
  const methodLotToolbar = ({ role, method, conc, lotId, lot, hasReactions, clearAct, clearLabel }) => {
    const type = role === "panel" ? "Panel" : "Screen";
    const plural = `${type}s`;
    return html`<div class="sub-toolbar">
      <div class="control-cluster">
        <label for="${role}MethodSelect">Method:</label>${methodSelect(`${role}MethodSelect`, method, METHOD_OPTS, `method:${role}`)}
        ${badge("badge-blue", conc === "0.8%" ? `0.8% ${plural} (GEL)` : `3-5% ${plural} (Tube)`)}
        <label for="${role}LotSelect">${type} Lot:</label>
        <select id="${role}LotSelect" class="lot-select-wide" data-bind="lot:${role}">${UI.lotSelectOptionsHtml(type, conc, lotId)}</select>
        ${lot ? UI.expBadgeHtml(lot.expDate) : ""}
      </div>
      <div class="no-print"><button type="button" class="btn btn-sm" data-act="${clearAct}"${hasReactions ? "" : raw(" disabled")}>${clearLabel}</button></div>
    </div>`;
  };
  const joinAnti = (list) => list.length ? list.map((ag, i) => html`${i ? ", " : ""}${UI.formatAntiHtml(ag)}`) : "None";
  const screenAntigramWrap = (res, scrollKey, heading) => html`
    <div class="ts-screen-antigram-wrap">
      ${UI.buildScreenAntigramDocStripHtml(res)}
      <div class="antigram-scroll" data-k="scroll:${scrollKey}">
        ${UI.buildAntigramTableHtml({
          metaHeading: "Screen Cell Profile", rxnHeading: heading,
          antigens: res.panelLot ? res.antigens : res.screenLot.antigens,
          cells: res.screenCells, phases: res.screenPhases, readOnly: true,
          markings: res.screenFollowup.markings, topMarks: UI.getFollowupTopMarks(res.screenFollowup.newlyRuledOut),
        })}
      </div>
    </div>`;
  const quickGradeBar = (id, label) => html`
    <div class="quick-grade-bar no-print">
      <div class="muted-note"><strong>${label}:</strong> Type grade &amp; press <kbd>Enter</kbd> / arrow keys to advance, or click a quick-grade button:</div>
      <div class="grade-pills" id="${id}">
        ${GRADES.map(g => html`<button type="button" class="grade-pill" data-act="quickGrade" data-grade="${g}">${g}</button>`)}
        <button type="button" class="grade-pill" data-act="quickGrade" data-grade="">Clear</button>
      </div>
    </div>`;
  const antigramColgroupHtml = (agCount, rxnCount = 0) => html`<colgroup>
    <col class="col-w-cell" /><col class="col-w-rh" /><col class="col-w-donor" />
    ${Array.from({ length: agCount }, () => raw('<col class="col-w-ag" />'))}${rxnCount ? Array.from({ length: rxnCount }, () => raw('<col class="col-w-rxn" />')) : ""}
  </colgroup>`;

  const isFocusedRxn = (scope, rowType, cellId, phase) => {
    const a = document.activeElement;
    return Boolean(a?.classList?.contains("rxn-input") && a.dataset.scope === scope
      && a.dataset.rowType === rowType && a.dataset.cellId === String(cellId) && a.dataset.phase === phase);
  };
  const buildErrMaps = (issues) => {
    const rxnMap = new Map(), focusMap = new Map();
    const put = (m, k, iss) => { const cur = m.get(k); if (!cur || (cur.severity !== "ERROR" && iss.severity === "ERROR")) m.set(k, iss); };
    const idx = (t, iss) => {
      if (!t) return;
      if (t.focusKey) put(focusMap, t.focusKey, iss);
      if (t.scope) {
        (Array.isArray(t.phases) && t.phases.length ? t.phases : [t.phase || ""]).forEach(ph => {
          put(rxnMap, `${t.scope}|${t.rowType || ""}|${t.cellId || ""}|${ph}`, iss);
          if (!t.rowType && !t.cellId && ph) put(rxnMap, `${t.scope}|||${ph}`, iss);
        });
      }
      if (Array.isArray(t.extraTargets)) t.extraTargets.forEach(et => { idx(et, iss); });
    };
    (issues || []).forEach(iss => { idx(iss.target, iss); });
    return { rxnMap, focusMap };
  };
  const getRxnIssue = (errMaps, scope, rowType, cellId, phase) =>
    errMaps?.rxnMap?.get(`${scope}|${rowType}|${cellId}|${phase}`) || errMaps?.rxnMap?.get(`${scope}|||${phase}`) || null;
  const focusInvalidAttrs = (errMaps, key) => {
    const iss = errMaps?.focusMap?.get(key);
    return iss?.severity === "ERROR" ? { cls: " is-invalid", aria: raw(' aria-invalid="true"') } : { cls: "", aria: "" };
  };

  function rxnCellHtml({ scope, rowType, cellId, phase, val = "", cls = "rxn-input", placeholder = "·", naLocked = false, naReason = "", readOnly = false, errMaps = null }) {
    const v = String(val ?? "");
    const iss = !readOnly && errMaps ? getRxnIssue(errMaps, scope, rowType, cellId, phase) : null;
    const isErr = cls.includes("rxn-err") || iss?.severity === "ERROR";
    const isWarn = !cls.includes("rxn-err") && iss?.severity === "WARNING" && v.trim() !== "";
    const finalCls = `${cls}${isWarn ? " rxn-warn" : ""}`.trim();
    if (readOnly) {
      if (naLocked) return html`<span class="na-cell" data-phase="${phase}" title="${naReason}">N/A</span>`;
      return html`<span class="${finalCls.replace("rxn-input", "rxn-readonly")}${!v ? " rxn-empty" : ""}" data-phase="${phase}">${v || "·"}</span>`;
    }
    if (naLocked && !isFocusedRxn(scope, rowType, cellId, phase)) return html`<span class="na-cell" title="${naReason}">N/A</span>`;
    return html`<input class="${finalCls}" type="text" maxlength="5"
      data-scope="${scope}" data-row-type="${rowType}" data-cell-id="${cellId}" data-phase="${phase}"
      value="${v}" placeholder="${placeholder}"${isErr ? raw(' aria-invalid="true"') : ""} />`;
  }

  const fmtAboBadge = (abo) => abo.overallStatus === "valid" ? ["badge-ok", abo.overallLabel]
    : abo.overallStatus === "error" ? ["badge-err", abo.overallLabel]
    : abo.overallStatus === "pending" ? ["badge-warn", abo.overallLabel]
    : ["badge-neutral", "Pending"];

  const POLY_CALLOUTS = {
    five_min_pending: () => callout("info", "Step 9 — 5-Minute RT Incubation Required:",
      html`Both Polyspecific AHG and Saline Control were 0 at Immediate. Incubate <strong>both tubes</strong> for 5 minutes at room temperature, respin, read macroscopically &amp; microscopically, and record in the Five Minutes column.`),
    cc_missing: () => callout("warn", "Step 10 — Check Cells Required:",
      html`Both tubes remained negative at 5 minutes. Add 1 drop of IgG-coated Check Cells to the negative <strong>Poly</strong> tube, spin, read macroscopically, and record (must be ≥ 2+).`),
    invalid_cc: () => callout("err", "Invalid DAT (Check Cells < 2+):",
      "Poly tube Check Cells must be ≥ 2+. Results are invalid — repeat DAT testing."),
    negative: () => callout("ok", "DAT Negative:",
      html`Polyspecific AHG and Saline Control were negative at Immediate and 5 minutes with valid Check Cells (≥ 2+). Report DAT Interpretation as <strong>Negative</strong>.`),
  };

  const UI = {
    raw, html, morph,
    expBadgeHtml(expDate, suffixMode = false) {
      if (!expDate) return suffixMode ? html`<span class="muted-note">—</span>` : raw("");
      const exp = Utils.isExpiredDate(expDate);
      const txt = suffixMode ? `${expDate}${exp ? " (Expired)" : ""}` : `${exp ? "Expired: " : "Exp: "}${expDate}`;
      return badge(exp ? "badge-err" : "badge-ok", txt);
    },
    lotOptionHtml: (l, selected = false) => html`
      <option value="${l.id}"${selected ? raw(" selected") : ""}>
        ${Utils.isExpiredDate(l.expDate) ? `⚠ [EXPIRED ${l.expDate}] ` : ""}${l.name} (${l.concentration}) — Lot ${l.lotNumber}
      </option>`,
    lotSelectOptionsHtml(type, reqConc, activeId) {
      const matching = Store.library.filter(l => l.type === type && l.concentration === reqConc);
      if (!matching.length) return html`<option value="">No ${reqConc} ${type} lots in Library</option>`;
      const ph = !activeId ? html`<option value="" selected>— Select a ${reqConc} ${type} Lot —</option>` : "";
      return html`${ph}${matching.map(l => UI.lotOptionHtml(l, l.id === activeId))}`;
    },
    formatAntigenHtml: (ag) => raw(hasOwn(Config.ANTIGEN_HTML, String(ag ?? "")) ? Config.ANTIGEN_HTML[String(ag ?? "")] : esc(ag)),
    formatAntiHtml: (ag) => html`Anti-${UI.formatAntigenHtml(ag)}`,
    formatRhHtml: (rh) => raw(esc(rh).replace(
      /R(1w|1W|[012z]|o)|r(y)/g,
      (_, rSub, ry) => ry ? "r<sup>y</sup>" : (rSub === "1w" || rSub === "1W") ? "R<sub>1</sub><sup>w</sup>" : rSub === "o" ? "R<sub>0</sub>" : `R<sub>${rSub}</sub>`
    )),
    getTubeLabelInfo() {
      const pt = Store.caseState?.patient || {}, isDonor = pt.specimenType === "donor", rawId = String(pt.tsNumber || "").trim();
      if (isDonor) return { isDonor: true, suspLabel: Utils.getUnitSuffix(rawId, 6) || "Last 6 digits", tubePrefix: Utils.getUnitSuffix(rawId, 3) || "Last 3" };
      const lastName = String(pt.name || "").split(",")[0].trim();
      return { isDonor: false, suspLabel: [lastName, rawId ? `TS# ${rawId}` : ""].filter(Boolean).join(", ") || "Last Name, TS#", tubePrefix: rawId || "TS#" };
    },
    hasAnyPatientDemo(p = Store.caseState?.patient || {}, aboRes = null) {
      const fields = [p.name, p.mrn, p.dob, p.tsNumber, p.collectionDate, p.testingDate, p.techInitials];
      return Boolean(fields.some(v => String(v || "").trim()) || p.transfusedLast3Mo
        || (p.specimenType && p.specimenType !== "adult") || aboRes?.finalAboRh || aboRes?.hasAnyEntry);
    },
    buildSystemHeaderCells(antigens) {
      const agToSys = {}; Config.SYSTEM_GROUPS.forEach(g => { g.antigens.forEach(a => { agToSys[a] = g.name; }); });
      const runs = [];
      antigens.forEach(ag => {
        const sys = agToSys[ag] || "OTHER";
        if (runs.length && runs[runs.length - 1].sys === sys) runs[runs.length - 1].count++; else runs.push({ sys, count: 1 });
      });
      return runs.map(r => html`<th colspan="${r.count}"${r.count === 1 && r.sys.length > 3 ? raw(' class="sys-head-narrow"') : ""}>${r.sys}</th>`);
    },

    /* STICKY SUMMARY BAR */
    measureStickyOffsets() {
      const header = document.querySelector(".app-header"), bar = $("patientSummaryBar"), root = document.documentElement;
      if (!header) return;
      const h = header.getBoundingClientRect().height || header.offsetHeight || 0;
      if (h > 0) root.style.setProperty("--header-height", `${h}px`);
      const sh = bar ? (bar.getBoundingClientRect().height || bar.offsetHeight || 0) : 0;
      if (sh > 0) root.style.setProperty("--summary-bar-height", `${Math.max(0, sh - 1)}px`);
    },
    syncHeaderHeightOffset() {
      const header = document.querySelector(".app-header"), bar = $("patientSummaryBar"); if (!header) return;
      const update = () => { UI.measureStickyOffsets(); UI.syncStickySummaryVisibility(); };
      update();
      const ro = new ResizeObserver(update); ro.observe(header); if (bar) ro.observe(bar);
    },
    setStickyValidationExpanded(expanded) {
      Store.ui.stickyValidationOpen = Boolean(expanded);
      const drawer = $("stickyValidationDrawer"), toggle = $("stickyValidationToggle"), hint = $("stickyValidationHintText");
      drawer?.classList.toggle("collapsed", !Store.ui.stickyValidationOpen);
      toggle?.setAttribute("aria-expanded", String(Store.ui.stickyValidationOpen));
      if (hint) hint.textContent = Store.ui.stickyValidationOpen ? "Click to collapse" : "Click to expand";
    },
    syncStickySummaryVisibility() {
      const bar = $("patientSummaryBar"), demoRow = $("patientSummaryDemoRow"), valStrip = $("stickyValidationStrip");
      const valToggle = $("stickyValidationToggle"), demoSec = $("patientDemographicsSection"), sec1Val = $("validationBar");
      const header = document.querySelector(".app-header"), jumpBtn = $("btnJumpToPatient");
      if (!bar) return;
      const activeTab = Store.ui.activeTab || "type-screen", isSettings = activeTab === "settings";
      const isNonTs = activeTab !== "type-screen" && !isSettings;
      let show = Boolean(Store.ui.summaryBarVisible), showVal = Boolean(Store.ui.stickyValidationVisible);
      if (isSettings) { show = false; showVal = false; }
      else if (isNonTs) { show = true; showVal = true; }
      else if (demoSec) {
        const hh = header ? header.getBoundingClientRect().height : 62, db = demoSec.getBoundingClientRect().bottom;
        if (db <= hh + 6) show = true; else if (db > hh + 14) show = false;
        if (!show) showVal = false;
        else if (sec1Val) {
          const dockB = hh + (demoRow ? demoRow.getBoundingClientRect().height : 38), vt = sec1Val.getBoundingClientRect().top;
          if (vt <= dockB + 2) showVal = true; else if (vt > dockB + 8) showVal = false;
        } else showVal = true;
      } else { show = false; showVal = false; }
      const changed = Store.ui.stickyValidationVisible !== showVal;
      Store.ui.summaryBarVisible = show; Store.ui.stickyValidationVisible = showVal;
      document.documentElement.classList.toggle("has-persistent-summary-bar", isNonTs);
      document.documentElement.classList.toggle("has-sticky-summary", show);
      bar.classList.toggle("is-visible", show); bar.setAttribute("aria-hidden", String(!show));
      if (jumpBtn) jumpBtn.tabIndex = show ? 0 : -1;
      if (valStrip) { valStrip.classList.toggle("is-val-visible", showVal); valStrip.setAttribute("aria-hidden", String(!showVal)); }
      if (valToggle) valToggle.tabIndex = showVal ? 0 : -1;
      if (!showVal) UI.setStickyValidationExpanded(false);
      if (changed || isNonTs || isSettings) UI.measureStickyOffsets();
    },
    jumpToPatientDemographics() {
      UI.setStickyValidationExpanded(false);
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if ((Store.ui.activeTab || "type-screen") !== "type-screen") { Store.ui.tabScrollY["type-screen"] = 0; UI.switchTab("type-screen"); }
      window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
      const sec = $("patientDemographicsSection");
      if (sec) {
        sec.classList.remove("is-highlighted"); void sec.offsetWidth; sec.classList.add("is-highlighted");
        setTimeout(() => sec.classList.remove("is-highlighted"), 1200);
      }
      $("ptName")?.focus({ preventScroll: true });
    },
    syncAppBranding() {
      document.title = Config.APP_TITLE;
      $$("[data-app-title]").forEach(el => { el.textContent = Config.APP_TITLE; });
      $$("[data-app-version]").forEach(el => { el.textContent = Config.APP_VERSION; });
    },

    /* VALIDATION & JUMP HELPERS */
    buildValidationModel(res) {
      const errs = res.issues.filter(i => i.severity === "ERROR"), warns = res.issues.filter(i => i.severity === "WARNING");
      const doc = res.documentation || { total: 6, completed: 6, missing: [] };
      const st = res.validationState || (errs.length ? "errors" : warns.length ? "warnings" : "awaiting");
      const docItems = (res.hasAnyDemoInput || res.hasAnyTestingEntry)
        ? doc.missing.map(m => ({ severity: "INFO", location: "Documentation", message: m.message, target: { tab: "type-screen", id: m.fieldId } }))
        : [];
      Store.ui.renderedValidationIssues = [...errs, ...warns, ...docItems];
      const docTail = doc.missing.length ? ` • Docs ${doc.completed}/${doc.total}` : "";
      const [cls, icon, text] = st === "errors"
        ? ["has-errors", "!", `Data Validation: ${errs.length} error(s), ${warns.length} warning(s)`]
        : st === "warnings" ? ["has-warnings", "!", `Data Validation: 0 error(s), ${warns.length} warning(s)`]
        : st === "passed" ? ["all-ok", "✓", doc.missing.length === 0 ? "Data Validation: Passed (0 errors, 0 warnings)" : `Data Validation: Clinical Checks Passed${docTail}`]
        : st === "no_tests" ? ["is-neutral", "i", doc.missing.length === 0 ? "Data Validation: No validation errors — awaiting test results" : `Data Validation: No errors — awaiting test results${docTail}`]
        : ["is-neutral", "i", "Data Validation: Awaiting Case Entry"];
      const row = (i, idx) => {
        const bCls = i.severity === "ERROR" ? "badge-err" : i.severity === "WARNING" ? "badge-warn" : "badge-neutral";
        const clickAttrs = i.target ? html` data-val-idx="${idx}" role="button" tabindex="0" title="Click to jump to field"` : "";
        return html`<div class="val-item ${i.severity}${i.target ? " is-clickable" : ""}"${clickAttrs}>
          <span class="val-item-main">${badge(bCls, i.severity === "INFO" ? "DOC" : i.severity)}<span><strong>${i.location}:</strong> ${i.message}</span></span>
        </div>`;
      };
      const cc = errs.length + warns.length;
      const body = html`
        ${cc > 0 ? Store.ui.renderedValidationIssues.slice(0, cc).map(row)
          : st === "passed" ? html`<div class="outcome-ok">All entered clinical results (${(res.testedSections || []).join(", ")}) and QC checks passed validation.</div>`
          : st === "no_tests" ? html`<div class="muted-note">No demographic format errors found. Enter ABO/Rh, Antibody Screen, Panel, Crossmatch, or DAT reactions to validate clinical results and QC.</div>`
          : html`<div class="muted-note">No case or testing data entered yet. Enter patient documentation and lab reactions to begin real-time validation.</div>`}
        ${docItems.length ? html`<div class="val-doc-section-title">Documentation Checklist (${doc.completed}/${doc.total} entered)</div>${docItems.map((it, o) => row(it, cc + o))}` : ""}`;
      return { cls, icon, text, body };
    },
    resolveValidationTargetEl(t) {
      if (!t) return null;
      if (t.id && $(t.id)) return $(t.id);
      if (t.focusKey) { const el = $$("[data-focus-key]").find(n => n.dataset.focusKey === t.focusKey); if (el) return el; }
      if (t.scope) {
        const inp = $$(".rxn-input").find(n => n.dataset.scope === t.scope
          && (!t.rowType || n.dataset.rowType === t.rowType)
          && (!t.cellId || n.dataset.cellId === String(t.cellId))
          && (!t.phase || n.dataset.phase === t.phase));
        if (inp) return inp;
        if (t.cellId) {
          const cid = String(t.cellId);
          if (t.scope === "screen") { const tr = $$("tr[data-sw-row]").find(n => n.dataset.swRow === cid); if (tr) return tr; }
          const root = t.scope === "panel" ? $("initialAntigramContainer") : t.fallbackSelector ? document.querySelector(t.fallbackSelector) : document;
          const tr = root ? $$("tr[data-ag-row-cell]", root).find(n => n.dataset.agRowCell === cid) : null;
          if (tr) return tr;
        }
      }
      return (t.selector && document.querySelector(t.selector)) || (t.fallbackSelector && document.querySelector(t.fallbackSelector)) || (t.fallbackId && $(t.fallbackId)) || null;
    },
    flashElementRed(node) {
      if (!node) return;
      if (node._valFlashTimer) clearTimeout(node._valFlashTimer);
      node.classList.remove("val-flash-target"); void node.offsetWidth; node.classList.add("val-flash-target");
      node._valFlashTimer = setTimeout(() => { node.classList.remove("val-flash-target"); node._valFlashTimer = null; }, 1750);
    },
    jumpToValidationIssue(issue) {
      const t = issue?.target; if (!t) return;
      if (document.activeElement && $("patientSummaryBar")?.contains(document.activeElement)) document.activeElement.blur();
      UI.setStickyValidationExpanded(false);
      if (t.tab && (Store.ui.activeTab || "type-screen") !== t.tab) UI.switchTab(t.tab);
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
        const el = UI.resolveValidationTargetEl(t); if (!el) return;
        const flash = el.classList?.contains("rxn-input") ? (el.closest("td") || el) : el;
        flash.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "center", inline: "center" });
        if (["INPUT", "SELECT", "TEXTAREA", "BUTTON"].includes(el.tagName) && !el.disabled) el.focus({ preventScroll: true });
        UI.flashElementRed(flash); if (flash !== el) UI.flashElementRed(el);
      }));
    },

    /* SUMMARY BAR */
    renderSummaryBarHtml(res, valModel) {
      const abo = res.aboRhResult, p = Store.caseState?.patient || {}, tr = v => String(v || "").trim();
      const name = tr(p.name), isDonor = p.specimenType === "donor", hasDemo = UI.hasAnyPatientDemo(p, abo);
      const aboPill = abo.finalAboRh
        ? [/\bNeg\b/i.test(abo.finalAboRh) ? "psb-abo-pill is-rh-neg" : "psb-abo-pill", abo.finalRhStatus === "weak_d_pos" ? `${abo.finalAboRh} (Wk D)` : abo.finalAboRh, ""]
        : abo.overallStatus === "error" ? ["psb-abo-pill is-error", abo.aboStatus === "discrepancy" ? "Discrepancy" : "Invalid", "⚠"]
        : abo.overallStatus === "pending" ? ["psb-abo-pill is-pending", abo.finalRhStatus === "weak_d_indicated" ? "Weak D Req" : "Pending", ""]
        : ["psb-abo-pill is-empty", "—", ""];
      const chip = (l, v) => html`<span class="psb-item"><span class="psb-label">${l}</span><span class="${v ? "psb-val mono-bold" : "psb-val is-empty"}">${v || "—"}</span></span>`;
      const clin = [];
      if (res.screenStatus && res.screenStatus !== "awaiting") {
        const sCls = { positive: "badge-warn", negative: "badge-ok", incomplete: "badge-warn", invalid: "badge-err" }[res.screenStatus] || "badge-neutral";
        clin.push(badge(sCls, `Screen: ${SCREEN_SHORT[res.screenStatus] || "Pending"}`));
      }
      if (res.suspected?.length) {
        const abTxt = res.suspected.map(ag => CE.formatSuspectedAntibodyText(ag, Boolean(res.ro3[ag]?.met))).join(", ");
        clin.push(badge(res.contradictions?.length ? "badge-err" : "badge-warn", `⚠ ${abTxt}`, "Suspected antibody specificity (antigen-negative units required)"));
      }
      if (res.remainingCros?.length) {
        const croTxt = `${res.remainingCros.slice(0, 3).join(", ")}${res.remainingCros.length > 3 ? ` +${res.remainingCros.length - 3}` : ""}`;
        clin.push(badge("badge-blue", `CRO: ${croTxt}`, `Remaining Cannot Rule Out antigens: ${res.remainingCros.join(", ")}`));
      }
      const show = Boolean(Store.ui.summaryBarVisible), showVal = Boolean(Store.ui.stickyValidationVisible);
      const open = Boolean(Store.ui.stickyValidationOpen && showVal);
      const arrow = (Store.ui.activeTab || "type-screen") === "type-screen" ? "↑" : "←";
      const eligB = p.transfusedLast3Mo ? badge("badge-warn", "⚠ Transfused ≤ 3 Mo (Pheno Ineligible)")
        : hasDemo ? badge("badge-ok", "Pheno Eligible") : badge("badge-neutral", "Awaiting Patient Info");
      const userSvg = raw('<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>');
      return html`
        <div class="patient-summary-inner" id="patientSummaryDemoRow">
          <div class="patient-summary-primary">
            <div class="patient-summary-identity" id="patientSummaryIdentity">
              <span class="psb-icon" aria-hidden="true">${userSvg}</span>
              <span class="psb-name${name ? "" : " is-empty"}" title="${name}">${name || (isDonor ? "Donor Specimen" : hasDemo ? "Unnamed Patient" : "No Patient Entered")}</span>
              <span class="${aboPill[0]}" title="${abo.overallLabel}">
                <span class="psb-abo-k">ABO/Rh</span>${aboPill[2] ? html`<span aria-hidden="true">${aboPill[2]}</span>` : ""}<span>${aboPill[1]}</span>
              </span>
            </div>
            <div class="patient-summary-meta" id="patientSummaryMeta">
              ${chip("MRN", tr(p.mrn))}${tr(p.dob) ? chip("DOB", tr(p.dob)) : ""}${chip(isDonor ? "Donor #" : "TS#", tr(p.tsNumber))}
              ${chip("Coll", tr(p.collectionDate))}${chip("Test", tr(p.testingDate))}${chip("Tech", tr(p.techInitials))}
            </div>
            <div class="patient-summary-clinical" id="patientSummaryClinical">${clin}</div>
          </div>
          <div class="patient-summary-actions">
            <span id="patientSummaryElig">${eligB}</span>
            <button type="button" class="btn btn-sm patient-summary-edit-btn" id="btnJumpToPatient" data-act="jumpPatient"
              tabindex="${show ? 0 : -1}" title="Jump to Case & Specimen Documentation">${arrow} ${hasDemo ? "Edit Patient" : "Enter Patient"}</button>
          </div>
        </div>
        <div id="stickyValidationStrip" class="sticky-validation-strip ${valModel.cls}${showVal ? " is-val-visible" : ""}" aria-hidden="${String(!showVal)}">
          <div class="sticky-validation-header" id="stickyValidationToggle" data-act="toggleStickyVal" role="button"
            tabindex="${showVal ? 0 : -1}" aria-expanded="${String(open)}" aria-controls="stickyValidationDrawer">
            <div class="sticky-validation-header-inner">
              <div class="sticky-validation-summary">
                <span id="stickyValidationIcon" class="sv-status-icon" aria-hidden="true">${valModel.icon}</span>
                <span id="stickyValidationSummaryText">${valModel.text}</span>
              </div>
              <span class="sticky-validation-hint">
                <span id="stickyValidationHintText">${open ? "Click to collapse" : "Click to expand"}</span>
                <span class="sv-chevron" aria-hidden="true">▾</span>
              </span>
            </div>
          </div>
          <div id="stickyValidationDrawer" class="sticky-validation-drawer${open ? "" : " collapsed"}">
            <div class="sticky-validation-drawer-inner" id="stickyValidationList">${valModel.body}</div>
          </div>
        </div>`;
    },

    /* UNIFIED ANTIGRAM TABLE */
    getPhaseCellMeta(val, phase, reactions) {
      const low = lowTrim(val), isEmpty = Config.NOT_TESTED_GRADES.has(low), isCc = Config.NON_REACTION_PHASES.has(phase.toLowerCase());
      const ccSt = CE.getCheckCellStatus(reactions), isBad = low === "o" || !Config.VALID_REACTION_GRADES.has(low);
      const isBadCc = isCc && (ccSt === "missing" || ccSt === "invalid_low"), isMissing = !isCc && CE.hasAnyRowEntry(reactions) && isEmpty;
      const cls = `rxn-input ${isBad || isBadCc || isMissing ? "rxn-err" : (!isCc && CE.isPositiveReaction(val)) ? "rxn-pos" : ""}`.trim();
      if (!isCc) return { cls, placeholder: isMissing ? "Req" : "·", naLocked: false, naReason: "" };
      const ahg = Object.entries(reactions || {}).find(([p]) => lowTrim(p) === "ahg");
      if (CE.isPositiveReaction(ahg ? ahg[1] : "") && isEmpty) return { cls, placeholder: "N/A", naLocked: true, naReason: "Not applicable — AHG is positive" };
      return { cls, placeholder: isBadCc ? "≥ 2+" : "If AHG 0", naLocked: false, naReason: "" };
    },
    buildAntigramTableHtml({ metaHeading, rxnHeading = null, antigens, cells, phases = [], scope = null, markings = {}, topMarks = null, antigenHeaderClasses = null, autocontrolRow = null, bottomReqs = null, readOnly = false, errMaps = null }) {
      const hasRxns = phases.length > 0 && (scope !== null || readOnly), single = phases.length === 1;
      const rxnCount = hasRxns ? phases.length : 0;
      const rCls = (i) => single ? "col-rxn" : `col-rxn-multi ${i === 0 ? "col-rxn-first" : ""}`;
      const rowCls = (rxns) => CE.isRowInvalid(rxns) ? "row-invalid-cc" : CE.isCellValidPositive(rxns) ? "row-positive" : "";
      const rxnTd = (rowType, cellId, rxns, p, i) => {
        const m = UI.getPhaseCellMeta(rxns[p] ?? "", p, rxns);
        return html`<td class="${rCls(i)}">${rxnCellHtml({ scope: scope || "", rowType, cellId, phase: p, val: rxns[p] ?? "", ...m, readOnly, errMaps })}</td>`;
      };
      const agHead = (ag) => {
        const inner = antigenHeaderClasses ? html`<span class="ag-label"><span>${UI.formatAntigenHtml(ag)}</span></span>` : UI.formatAntigenHtml(ag);
        return html`<th class="${Config.ENZYME_SHADED.has(ag) ? "enzyme-col" : ""} ${antigenHeaderClasses ? antigenHeaderClasses(ag) : ""}">${inner}</th>`;
      };
      const bottomTd = (ag) => {
        const info = bottomReqs(ag), s = isPlainObj(info) ? info.short : info, f = isPlainObj(info) ? info.full : "";
        return html`<td${f && f !== s ? html` title="Still needed: ${f}"` : ""}>${s || ""}</td>`;
      };
      return html`<table class="antigram${single && hasRxns ? " antigram-single-rxn" : ""}" style="--ag-count: ${antigens.length}; --rxn-count: ${rxnCount};">
        ${antigramColgroupHtml(antigens.length, rxnCount)}
        <thead>
          <tr class="row-systems">
            <th colspan="3" class="meta-head">${metaHeading}</th>${UI.buildSystemHeaderCells(antigens)}
            ${hasRxns ? html`<th colspan="${phases.length}" class="rxn-head">${rxnHeading || "Test Results"}</th>` : ""}
          </tr>
          ${topMarks ? html`<tr class="row-top-marks">
            <th colspan="3" class="row-label-right">${topMarks.label}</th>${antigens.map(ag => topMarks.renderCell(ag))}
            ${hasRxns ? html`<th colspan="${phases.length}" class="top-mark-filler"></th>` : ""}
          </tr>` : ""}
          <tr class="row-antigens">
            <th class="col-cell">Cell</th><th class="col-rh">Rh-hr</th><th class="col-donor">Donor #</th>
            ${antigens.map(agHead)}${hasRxns ? phases.map((p, i) => html`<th class="${rCls(i)}">${p}</th>`) : ""}
          </tr>
        </thead>
        <tbody>
          ${cells.map(cell => html`<tr data-k="r:${cell.cellId}" class="${hasRxns ? rowCls(cell.reactions) : ""}" data-ag-row-cell="${cell.cellId}">
            <td class="col-cell">${cell.cellId}</td><td class="col-rh">${cell.rh ? UI.formatRhHtml(cell.rh) : (hasRxns ? "" : "—")}</td>
            <td class="col-donor">${cell.donor || (hasRxns ? "" : "—")}</td>
            ${antigens.map(ag => html`<td class="ag-cell${Config.ENZYME_SHADED.has(ag) ? " enzyme-col" : ""}">
              <div class="ag-cell-inner"><span class="ag-val">${cell.antigens?.[ag] ?? "/"}</span><span class="zyg-mark">${markings[cell.cellId]?.[ag] || ""}</span></div>
            </td>`)}
            ${hasRxns ? phases.map((p, i) => rxnTd("cell", cell.cellId, cell.reactions, p, i)) : ""}
          </tr>`)}
          ${autocontrolRow && hasRxns ? html`<tr data-k="r:AC" class="row-autocontrol ${rowCls(autocontrolRow.reactions)}">
            <td class="col-cell">AC</td><td class="col-rh">Patient</td><td class="col-donor">Autocontrol</td>
            <td colspan="${antigens.length}" class="ac-desc-cell">Patient RBCs + Patient Plasma (concurrent with panel)</td>
            ${phases.map((p, i) => rxnTd("autocontrol", "AC", autocontrolRow.reactions, p, i))}
          </tr>` : ""}
          ${bottomReqs && hasRxns ? html`<tr data-k="r:BOT" class="row-bottom">
            <td colspan="3" class="row-label-right">Still Needed:</td>${antigens.map(bottomTd)}${phases.map((_, i) => html`<td class="${rCls(i)}"></td>`)}
          </tr>` : ""}
        </tbody>
      </table>`;
    },
    getFollowupTopMarks: (newlyRuledOut) => ({ label: "Now Ruled Out:", renderCell: ag => html`<th>${newlyRuledOut[ag] ? "X" : ""}</th>` }),
    buildFollowupOutcomeHtml(ev, sourceLabel, showNone = false) {
      const fmtMap = m => Object.entries(m).map(([ag, cids]) => html`${UI.formatAntiHtml(ag)} (${cids.join(", ")})`);
      const ruled = fmtMap(ev.newlyRuledOut), partial = fmtMap(ev.partialContributed);
      const dups = [...new Set(Object.values(ev.duplicateExclusionDonors || {}).flat())];
      const ro3 = Object.entries(ev.ro3Additions).map(([ag, a]) =>
        html`${UI.formatAntiHtml(ag)} [${[a.pos.length && `pos: ${a.pos.join(", ")}`, a.neg.length && `neg: ${a.neg.join(", ")}`].filter(Boolean).join("; ")}]`);
      const conflicts = (ev.contradictions || []).map(c => html`${UI.formatAntiHtml(c.antigen)} neg on ${c.cellLabel}`);
      if (!(ruled.length || partial.length || dups.length || ro3.length || conflicts.length || ev.unexplainedPos?.length) && !showNone) return raw("");
      const join = (arr, sep = ", ") => arr.map((x, i) => i ? html`${sep}${x}` : x);
      return html`
        ${(ruled.length || showNone) ? html`<div><strong>Now ruled out${sourceLabel ? ` by ${sourceLabel}` : ""}:</strong> ${ruled.length ? html`<span class="outcome-ok">${join(ruled)}</span>` : "None"}</div>` : ""}
        ${partial.length ? html`<div><strong>Contributing (incomplete):</strong> <span class="outcome-warn">${join(partial)}</span></div>` : ""}
        ${dups.length ? html`<div class="muted-note"><strong>Duplicate donor(s) skipped for exclusion:</strong> ${dups.join(", ")}</div>` : ""}
        ${ro3.length ? html`<div><strong>Ro3 Added:</strong> ${join(ro3, " | ")}</div>` : ""}
        ${conflicts.length ? html`<div><strong>Discrepancy:</strong> <span class="outcome-err">${join(conflicts)}</span></div>` : ""}
        ${ev.unexplainedPos?.length ? html`<div><strong>Unexplained Positive:</strong> <span class="outcome-err">${ev.unexplainedPos.join(", ")}</span></div>` : ""}`;
    },
    buildScreenAntigramDocStripHtml(res) {
      const pt = Store.caseState.patient, lot = res.screenLot;
      const mInfo = Config.SCREEN_METHOD_INFO[Store.caseState.screenMethod]
        || { antigramMethod: Store.caseState.screenMethod, antigramHeading: Store.caseState.screenMethod };
      return html`<div class="antigram-doc-strip"><span>
        <strong>Patient:</strong> ${pt.name.trim() || "—"} &bull; <strong>MRN:</strong> ${pt.mrn.trim() || "—"} &bull;
        <strong>${pt.specimenType === "donor" ? "Donor #" : "TS#"}:</strong> ${pt.tsNumber.trim() || "—"} &bull;
        <strong>Coll:</strong> ${pt.collectionDate || "—"} &bull; <strong>Test:</strong> ${pt.testingDate || "—"} &bull;
        <strong>Tech:</strong> ${pt.techInitials.trim() || "—"} &bull;
        <strong>Method:</strong> ${mInfo.antigramMethod} (${res.screenPhases.join(", ")})
        ${lot ? html` &bull; <strong>Lot:</strong> ${lot.lotNumber}${lot.expDate ? ` (Exp ${lot.expDate})` : ""}` : ""}
      </span>${badge("badge-blue", `Screen Antigram (${mInfo.antigramHeading})`)}</div>`;
    },

    /* TAB 1: TYPE & SCREEN */
    renderTabTypeScreen(res, errMaps, valModel) {
      const pt = Store.caseState.patient, isDonor = pt.specimenType === "donor", hasData = Actions.hasUnsavedCaseData();
      const abo = res.aboRhResult, t = Store.caseState.aboRhTyping || makeEmptyAboRhTyping(), tl = UI.getTubeLabelInfo();
      const errs = res.demoFieldErrors || {};
      const [pBadgeCls, pBadgeTxt, pNote] = !hasData
        ? ["badge-neutral", "Session-Only", "Not auto-saved — active case stays in memory only and clears on reload. Export JSON to save workup."]
        : Store.ui.caseExported
          ? ["badge-ok", "JSON Exported (Session-Only)", "Latest case snapshot was exported to JSON. Active session still clears on page reload."]
          : ["badge-warn", "Unsaved Case (Session-Only)", "Active case is in memory only (not auto-saved to browser storage) — Export JSON before closing or reloading."];
      const [aboBCls, aboBTxt] = fmtAboBadge(abo);
      const scrBadgeMap = {
        positive: ["badge-warn", "Screen: Positive (Investigation Indicated)"], negative: ["badge-ok", "Screen: Negative"],
        incomplete: ["badge-warn", "Screen: Incomplete"], invalid: ["badge-err", "Screen: Invalid"], awaiting: ["badge-neutral", "Screen: Pending"],
      };
      const [scrBCls, scrBTxt] = scrBadgeMap[res.screenStatus] || scrBadgeMap.awaiting;

      const aboCls = (v, k) => `rxn-input ${abo.fieldErrors?.[k] ? "rxn-err" : (!k.includes("Cc") && CE.isPositiveReaction(v)) ? "rxn-pos" : ""}`.trim();
      const aboCell = (rt, ph, v) => html`<td class="abo-rxn-cell">${rxnCellHtml({
        scope: "abo", rowType: rt, cellId: "ABO", phase: ph, val: v, cls: aboCls(v, ph),
        placeholder: abo.fieldErrors?.[ph] && Config.NOT_TESTED_GRADES.has(lowTrim(v)) ? "Req" : "·", errMaps,
      })}</td>`;
      const wd = t.weakD || {}, wdKey = { antiD: "weakDAntiD", control: "weakDControl", antiDCc: "weakDAntiDCc", controlCc: "weakDControlCc" };
      const wdCell = (rt, ph) => {
        const v = wd[ph] ?? "", empty = Config.NOT_TESTED_GRADES.has(lowTrim(v)), isCc = rt === "cc";
        const srcV = ph === "antiDCc" ? wd.antiD : wd.control, naLocked = isCc && CE.isPositiveReaction(srcV) && empty;
        const pH = !isCc ? (abo.fieldErrors?.[wdKey[ph]] && empty ? "Req" : "·") : naLocked ? "N/A" : Config.NEGATIVE_REACTION_GRADES.has(lowTrim(srcV)) ? "≥ 2+" : "If IAT 0";
        const naReason = ph === "antiDCc" ? "Not applicable — Weak D Anti-D is positive" : "Not applicable — Diluent Control is positive (Invalid)";
        return html`<td class="col-center">${rxnCellHtml({ scope: "weakd", rowType: rt, cellId: "WD", phase: ph, val: v, cls: aboCls(v, wdKey[ph]), placeholder: pH, naLocked, naReason, errMaps })}</td>`;
      };
      const [aC, aT, aS] = abo.aboStatus === "valid" ? ["is-ok", `Group ${abo.aboGroup}`, abo.aboNote]
        : abo.aboStatus === "discrepancy" ? ["is-err", "Discrepancy", "Do not report until resolved"]
        : (abo.aboStatus === "invalid" || abo.aboStatus === "incomplete") ? ["is-err", abo.aboStatus === "invalid" ? "Invalid Grade" : "Incomplete", abo.aboNote]
        : ["", "Pending", "Enter forward & reverse"];
      const [rC, rT, rS] = ["positive", "negative", "weak_d_pos", "weak_d_neg"].includes(abo.finalRhStatus) ? ["is-ok", abo.finalRhLabel, abo.finalRhNote]
        : ["weak_d_indicated", "pending_consult", "weak_d_pending"].includes(abo.finalRhStatus) ? ["is-warn", abo.finalRhLabel, abo.finalRhNote]
        : ["invalid", "incomplete", "weak_d_cc_missing"].includes(abo.finalRhStatus) ? ["is-err", abo.finalRhLabel, abo.finalRhNote]
        : ["", "Pending", "Enter Anti-D & Control"];
      const [wC, wBC, wT, wS] = abo.weakDStatus === "positive" ? ["is-ok", "badge-ok", "Weak D Positive → Rh (D) Positive", abo.weakDNote]
        : abo.weakDStatus === "negative" ? ["is-ok", "badge-ok", "Weak D Negative → Rh (D) Negative", abo.weakDNote]
        : abo.weakDStatus === "cc_missing" ? ["is-err", "badge-err", "Check Cells Required", abo.weakDNote]
        : (abo.weakDStatus === "invalid" || abo.weakDStatus === "incomplete") ? ["is-err", "badge-err", "Invalid — Repeat Both Tubes", abo.weakDNote]
        : ["", "badge-neutral", "Awaiting Weak D IAT", abo.weakDNote || "Enter macroscopic IAT & CC ≥ 2+"];
      const [wiC, wiT] = abo.directRhStatus === "invalid" ? ["badge-err", "Direct Rh Control Positive — Invalid"]
        : abo.directRhStatus === "positive" ? ["badge-neutral", "Not Indicated (Direct Rh Positive)"]
        : abo.weakDIndicated ? ["badge-warn", `Weak D Indicated (${Config.SPECIMEN_TYPES[abo.specimenType]})`]
        : abo.directRhStatus === "pending_consult" ? ["badge-warn", "Consult Instructor First (Direct Anti-D < 2+)"]
        : abo.directRhStatus === "negative" ? ["badge-neutral", "Not Routinely Indicated (Adult Patient)"]
        : ["badge-neutral", "Indicated for Donors & Neonates if Direct Anti-D 0 or < 2+"];

      const scrMethod = Store.caseState.screenMethod, scrConc = Utils.getRequiredConcentration(scrMethod);
      const scrInfo = Config.SCREEN_METHOD_INFO[scrMethod] || { ref: "", antigramHeading: "Screen Results" };
      const [sCls, sTxt] = SCREEN_STATUS_MAP[res.screenStatus] || SCREEN_STATUS_MAP.awaiting;
      const scrSuffix = scrMethod === "GEL IAT" ? " (GEL)" : scrMethod === "LISS Tube" ? " LISS" : scrMethod === "PEG Tube" ? " PEG" : " SIAT";
      const valOpen = Boolean(Store.ui.validationOpen), tsErr = errs.ptTs || "", dtErr = errs.ptTestDate || "";
      const scrCellBadge = (cell) => {
        if (!CE.hasAnyRowEntry(cell.reactions)) return ["", html`<span class="muted-note">Pending</span>`];
        if (CE.isRowInvalid(cell.reactions)) {
          const st = CE.getCheckCellStatus(cell.reactions);
          return ["row-invalid-cc", badge("badge-err", st === "missing" ? "CC Required" : st === "invalid_low" ? "Invalid (CC < 2+)" : "Invalid / Incomplete")];
        }
        return CE.isCellValidPositive(cell.reactions) ? ["row-positive", badge("badge-warn", "Positive")] : ["row-neg", badge("badge-ok", "Negative (0)")];
      };
      const showTsAg = Boolean(res.screenLot && res.screenStatus === "positive" && Store.ui.showTsScreenAntigram);
      const tubeGuide = tl.isDonor
        ? `Suspension: ${tl.suspLabel} (last 6) • Tubes: ${tl.tubePrefix} -A, -B, -A,B, -D, Con, AC, BC (last 3)`
        : `Suspension: ${tl.suspLabel} • Tubes: ${tl.tubePrefix} -A, -B, -A,B, -D, Con, AC, BC`;

      const scrCallout = !res.screenLot ? "" : res.screenStatus === "positive"
        ? callout("warn", "Positive Antibody Screen — Antibody Investigation Indicated.",
          `Per SOP, obtain matching Screen Antigram (Lot ${res.screenLot.lotNumber}) and proceed to Antibody Investigation.`,
          html`<div class="flex-row no-print">
            <button type="button" class="btn btn-sm" data-act="toggleTsAg">${Store.ui.showTsScreenAntigram ? "Hide Screen Antigram" : "Preview Screen Antigram"}</button>
            <button type="button" class="btn btn-primary btn-sm" data-act="goTab" data-tab="investigation">Proceed to Antibody Investigation →</button>
          </div>`)
        : res.screenStatus === "negative"
          ? callout("ok", "Negative Antibody Screen — Antibody Investigation Not Indicated.",
            "Antibody screen testing is complete; per SOP, do not fill out an antigram unless clinically indicated.",
            html`<div class="flex-row no-print"><button type="button" class="btn btn-sm" data-act="goTab" data-tab="crossmatch">Proceed to Crossmatch →</button></div>`)
        : res.screenStatus === "invalid"
          ? callout("err", "Invalid / Incomplete Antibody Screen — Repeat Required.",
            "Verify reaction grades, all required phases, and Check Cells ≥ 2+ for every negative AHG tube before interpreting.")
        : res.screenStatus === "incomplete"
          ? callout("warn", "Incomplete Antibody Screen:",
            `Enter reactions for all ${res.screenCells.length} screening cells before interpreting the screen as Negative.`)
        : callout("neutral", "", "Enter reactions for all screening cells above to interpret the screen and determine whether an Antibody Investigation is indicated.");

      return html`
        <div class="print-header">
          <div class="print-header-title">${Config.APP_TITLE}</div>
          <div class="print-header-meta">v${Config.APP_VERSION} &bull; Printed: <span id="printTimestamp">${Store.ui.printTimestamp || ""}</span></div>
        </div>
        ${card(html`<span>Case &amp; Specimen Documentation</span>`,
          html`<div class="flex-row">${badge(aboBCls, abo.overallStatus === "awaiting" ? "ABO/Rh: Pending" : `ABO/Rh: ${aboBTxt}`)}${badge(scrBCls, scrBTxt)}</div>`,
          html`<div class="card-body">
            <div id="patientDemographicsSection" class="patient-demographics-section">
              <div class="form-grid">
                ${field(isDonor ? "Donor Label (Optional)" : "Patient Name (Last, First)",
                  html`<input id="ptName" data-bind="pt:name" type="text" placeholder="e.g., Doe, John" value="${pt.name}" />`, { forId: "ptName" })}
                ${field("MRN", html`<input id="ptMrn" data-bind="pt:mrn" type="text" placeholder="e.g., 354987" value="${pt.mrn}" />`, { forId: "ptMrn" })}
                ${field(html`DOB <span class="field-opt">(Opt.)</span>`,
                  html`<input id="ptDob" data-bind="pt:dob" type="date" value="${pt.dob || ""}" />`, { forId: "ptDob" })}
                ${field(isDonor ? "Donor Unit #" : "TS#",
                  html`<input id="ptTs" data-bind="pt:tsNumber" type="text" inputmode="${isDonor ? "text" : "numeric"}"
                    placeholder="${isDonor ? "e.g., C0510 20 254523" : "e.g., 156"}" value="${pt.tsNumber}"
                    class="${tsErr ? "is-invalid" : ""}"${tsErr ? raw(' aria-invalid="true" aria-describedby="ptTsError"') : ""} />`,
                  { forId: "ptTs", err: tsErr, errId: "ptTsError" })}
                ${field("Specimen Type", html`<select id="ptSpecimenType" data-bind="pt:specimenType">
                  ${selectOpts([["adult", "Adult Patient"], ["neonate", "Neonate"], ["donor", "Donor"]], pt.specimenType || "adult")}</select>`, { forId: "ptSpecimenType" })}
                ${field("Collection Date", html`<input id="ptCollDate" data-bind="pt:collectionDate" type="date" value="${pt.collectionDate}" />`, { forId: "ptCollDate" })}
                ${field("Testing Date",
                  html`<input id="ptTestDate" data-bind="pt:testingDate" type="date" value="${pt.testingDate}"
                    class="${dtErr ? "is-invalid" : ""}"${dtErr ? raw(' aria-invalid="true" aria-describedby="ptTestDateError"') : ""} />`,
                  { forId: "ptTestDate", err: dtErr, errId: "ptTestDateError" })}
                ${field("Tech Initials", html`<input id="ptTech" data-bind="pt:techInitials" type="text" placeholder="e.g., CC" maxlength="10" value="${pt.techInitials}" />`, { forId: "ptTech" })}
              </div>
              <div class="eligibility-bar">
                <label class="eligibility-check">
                  <input type="checkbox" id="ptTransfused3Mo" data-bind="pt:transfusedLast3Mo"${pt.transfusedLast3Mo ? raw(" checked") : ""} />
                  <span>Recipient transfused in the last 3 months (ineligible for patient RBC phenotyping)</span>
                </label>
                ${badge(pt.transfusedLast3Mo ? "badge-warn" : "badge-ok", pt.transfusedLast3Mo ? "Patient Ineligible — Transfused ≤ 3 Mo (Donor Phenotyping Still Required)" : "Eligible for Patient Phenotyping")}
              </div>
            </div>
            <div class="case-actions-bar no-print">
              <div class="case-persistence-info">${badge(pBadgeCls, pBadgeTxt)}<span class="muted-note">${pNote}</span></div>
              <div class="flex-row">
                <button type="button" class="btn btn-primary" data-act="print">Print / Save PDF</button>
                <button type="button" class="btn" data-act="exportCsv">Export CSV</button>
                <button type="button" class="btn" data-act="exportJson">Export JSON</button>
                <button type="button" class="btn" data-act="importCase">Import Case JSON</button>
                <button type="button" class="btn btn-danger" data-act="clearCase"${hasData ? "" : raw(" disabled")}
                  title="${hasData ? "Clear all entered case data" : "No case data entered to clear"}">Clear Case</button>
              </div>
            </div>
            <div id="validationBar" class="validation-bar ${valModel.cls}">
              <div class="validation-header" id="validationToggle" data-act="toggleVal" role="button" tabindex="0"
                aria-expanded="${String(valOpen)}" aria-controls="validationList">
                <span>${valModel.text}</span><span class="muted-note no-print">Click or press Enter to expand / collapse</span>
              </div>
              <div id="validationList" class="validation-list${valOpen ? "" : " collapsed"}">${valModel.body}</div>
            </div>
          </div>`)}

        ${card(html`<span>ABO &amp; Rh (D) Typing</span>${badge(abo.isWeakDEligibleSpecimen ? "badge-blue" : "badge-neutral",
            abo.isWeakDEligibleSpecimen ? `${Config.SPECIMEN_TYPES[abo.specimenType]} • Weak D if D−` : "Adult Patient")}`,
          html`<div class="flex-row">${badge(aboBCls, abo.overallStatus === "valid" ? `Final: ${abo.overallLabel}` : abo.overallLabel)}
            <button type="button" class="btn btn-sm no-print" data-act="clearAbo"${CE.hasAnyAboRhEntry(t) ? "" : raw(" disabled")}>Clear ABO/Rh</button></div>`,
          html`<div class="method-ref-strip">
            <span><strong>Tube Method:</strong> 3-5% sample RBC suspension &bull; 1 drop antisera/control + 1 drop cells &bull;
              2 drops plasma + 1 drop A<sub>1</sub>/B cells &bull; 15 s serofuge spin &bull; Anti-D 0 or 1+: incubate 5 min RT &amp; respin</span>
            <span class="mono-bold" style="font-size:11.5px; color:var(--primary);">${tubeGuide}</span>
          </div>
          <div class="card-body">
            <div class="ts-table-wrap"><table class="clin-table abo-table" data-abo-table>
              <thead>
                <tr class="abo-group-heads">
                  <th colspan="3" class="abo-fwd-head">Forward Grouping (Sample Cells vs.)</th>
                  <th colspan="2" class="abo-rev-head">Reverse Grouping (Plasma vs.)</th><th rowspan="2" class="abo-interp-head">ABO Group</th>
                  <th colspan="2" class="abo-rh-head">Rh (D) Typing (Cells vs.)</th><th rowspan="2" class="abo-interp-head">Rh (D) Type</th>
                </tr>
                <tr class="abo-col-heads">
                  <th>Anti-A<span class="abo-col-sub"><span class="tube-hint">${tl.tubePrefix} -A</span></span></th>
                  <th>Anti-B<span class="abo-col-sub"><span class="tube-hint">${tl.tubePrefix} -B</span></span></th>
                  <th title="Not routinely used in the clinical setting">Anti-A,B<span class="abo-col-sub"><span class="tube-hint">${tl.tubePrefix} -A,B</span> opt.</span></th>
                  <th>A<sub>1</sub> Cells<span class="abo-col-sub"><span class="tube-hint">${tl.tubePrefix} AC</span></span></th>
                  <th>B Cells<span class="abo-col-sub"><span class="tube-hint">${tl.tubePrefix} BC</span></span></th>
                  <th>Anti-D<span class="abo-col-sub"><span class="tube-hint">${tl.tubePrefix} -D</span></span></th>
                  <th>Diluent Control<span class="abo-col-sub"><span class="tube-hint">${tl.tubePrefix} Con</span></span></th>
                </tr>
              </thead>
              <tbody><tr>
                ${aboCell("forward", "antiA", t.forward?.antiA)}${aboCell("forward", "antiB", t.forward?.antiB)}${aboCell("forward", "antiAB", t.forward?.antiAB)}
                ${aboCell("reverse", "a1Cells", t.reverse?.a1Cells)}${aboCell("reverse", "bCells", t.reverse?.bCells)}
                <td class="abo-interp-cell ${aC}" data-abo-interp-td><div class="abo-interp-val">${aT}</div><div class="abo-interp-note">${aS}</div></td>
                ${aboCell("rh", "antiD", t.rh?.antiD)}${aboCell("rh", "control", t.rh?.control)}
                <td class="abo-interp-cell ${rC}" data-rh-interp-td><div class="abo-interp-val">${rT}</div><div class="abo-interp-note">${rS}</div></td>
              </tr></tbody>
            </table></div>
            ${abo.needsRtIncubationNote ? callout("info", "5-Minute RT Incubation Reminder:",
              "When initial Anti-D is 0 or 1+, do not record immediately — incubate both Anti-D and Diluent Control tubes for 5 minutes at room temperature, respin, grade, and record final results above.") : ""}
            ${abo.aboStatus === "discrepancy" ? callout("err", "ABO Discrepancy — Do Not Report ABO:",
              `${abo.aboDiscrepancyReasons.join(" ")} Document all reactions, re-check, and investigate before reporting.`) : ""}
            ${abo.directRhStatus === "pending_consult" && !abo.weakDActive ? callout("warn", "Direct Anti-D < 2+ (Do Not Interpret Yet):",
              "Consult with an instructor to verify the grading is not due to technique or testing error, then proceed to Weak D testing only if indicated.") : ""}
            ${abo.directRhStatus === "invalid" ? callout("err", "Rh (D) Typing Invalid:",
              "Diluent Control reacted ≥ 1+. Document results, interpret Rh as Invalid, and perform further testing.") : ""}
            <div class="weakd-box${abo.weakDActive ? "" : " is-collapsed"}${abo.weakDIndicated && !abo.weakDActive ? " is-indicated" : ""}${abo.weakDStatus === "invalid" || abo.weakDStatus === "cc_missing" ? " is-invalid" : ""}" data-weakd-box>
              <div class="weakd-header">
                <div class="flex-row">
                  <label class="weakd-toggle-label"><input type="checkbox" id="chkPerformWeakD" data-bind="weakD"${abo.weakDActive ? raw(" checked") : ""} /><span>Perform Weak D Testing (IAT)</span></label>
                  ${badge(wiC, wiT)}
                </div>
                <span class="muted-note">37°C × 15 min (max 30 min) &bull; Wash 4× &bull; 2 drops Anti-IgG &bull; Spin 20 s &bull; Read macroscopically only &bull; CC ≥ 2+ on negative tubes</span>
              </div>
              ${abo.weakDActive ? html`<div class="card-body"><div class="ts-table-wrap"><table class="clin-table weakd-table">
                <thead><tr><th>Weak D Phase</th><th class="col-center">Anti-D</th><th class="col-center">Diluent Control</th><th>Weak D Interpretation</th></tr></thead>
                <tbody>
                  <tr><td><strong>Weak D (IAT — Anti-IgG)</strong> <span class="muted-note">Macroscopic only</span></td>
                    ${wdCell("iat", "antiD")}${wdCell("iat", "control")}
                    <td rowspan="2" class="weakd-interp-td ${wC}"><div style="margin-bottom:4px;">${badge(wBC, wT)}</div><div class="muted-note" style="font-size:11.5px;">${wS}</div></td></tr>
                  <tr><td><strong>Check Cells (CC)</strong> <span class="muted-note">Required ≥ 2+ for each negative tube</span></td>
                    ${wdCell("cc", "antiDCc")}${wdCell("cc", "controlCc")}</tr>
                </tbody>
              </table></div></div>` : ""}
            </div>
          </div>`)}

        ${card(html`<span>Antibody Screen</span>${badge("badge-neutral",
            res.screenLot ? `Lot ${res.screenLot.lotNumber} • ${res.screenLot.concentration} • ${res.screenLot.cells.length} Cells` : "None Loaded")}`,
          badge(res.screenLot ? sCls : "badge-neutral", res.screenLot ? sTxt : "No Screen Lot"),
          html`${methodLotToolbar({
            role: "screen", method: scrMethod, conc: scrConc, lotId: Store.caseState.screenLotId,
            lot: res.screenLot, hasReactions: Actions.hasScreenReactions(), clearAct: "clearScreen", clearLabel: "Clear Screen Reactions",
          })}
          <div class="method-ref-strip"><span><strong>${scrMethod} Procedure:</strong> ${scrInfo.ref}</span></div>
          <div class="card-body">
            <div id="screenWorksheetContainer">${!res.screenLot
              ? html`<div class="empty-state">${Store.caseState.missingLotNotices?.screen || html`No <strong>${scrConc} Screen</strong> lot selected for ${scrMethod}.`}</div>`
              : html`<div class="ts-table-wrap"><table class="clin-table screen-ws-table" data-screen-ws-table>
                  <thead><tr><th>Screening Cell</th><th>Rh-hr</th><th>Donor #</th>${res.screenPhases.map(p => html`<th class="phase-col">${p}</th>`)}<th>Cell Result</th></tr></thead>
                  <tbody>${res.screenCells.map(cell => {
                    const [rc, stH] = scrCellBadge(cell);
                    return html`<tr data-k="sw:${cell.cellId}" class="${rc}" data-sw-row="${cell.cellId}">
                      <td><strong>Screening Cell ${cell.cellId}</strong> <span class="tube-hint">${tl.tubePrefix} S${cell.cellId}${scrSuffix}</span></td>
                      <td>${cell.rh ? UI.formatRhHtml(cell.rh) : "—"}</td>
                      <td class="mono-bold" style="color:var(--text-muted); font-size:12px;">${cell.donor || "—"}</td>
                      ${res.screenPhases.map(p => {
                        const m = UI.getPhaseCellMeta(cell.reactions[p] ?? "", p, cell.reactions);
                        return html`<td class="phase-col">${rxnCellHtml({ scope: "screen", rowType: "cell", cellId: cell.cellId, phase: p, val: cell.reactions[p] ?? "", ...m, errMaps })}</td>`;
                      })}
                      <td>${stH}</td>
                    </tr>`;
                  })}</tbody>
                </table></div>`}</div>
            ${scrCallout}
            ${showTsAg ? screenAntigramWrap(res, "ts-screen", scrInfo.antigramHeading) : ""}
          </div>
          ${quickGradeBar("tsQuickGradePills", "Bench Entry (Type & Screen)")}`)}`;
    },

    /* TAB 2: ANTIBODY INVESTIGATION */
    renderPhenoCardHtml(ag, pr, res, errMaps, tubeLots, tsLabel) {
      const c = pr.card, scope = `pheno:${ag}`, isSusp = res.suspected.includes(ag), isCro = res.remainingCros.includes(ag) || res.phenoExcludedCros.includes(ag);
      const qcB = pr.qcStatus === "passed" ? badge("badge-ok", "QC Passed")
        : pr.qcStatus === "failed" ? badge("badge-err", "QC FAILED")
        : badge(pr.qcStatus === "cc_pending" ? "badge-warn" : "badge-neutral",
          pr.qcStatus === "cc_pending" ? (pr.posEval.status === "pos" ? "Awaiting CC" : "QC Pending (CC Req)") : "QC Pending");
      const roleB = isSusp ? badge("badge-blue", "Suspected Ab") : res.phenoExcludedCros.includes(ag) ? badge("badge-ok", "CRO Ruled Out") : isCro ? badge("badge-warn", "Remaining CRO") : "";
      const pCls = (v, isCc, ev) => {
        const low = lowTrim(v);
        if (!isCc) return `rxn-input ${((ev.hasEntry && Config.NOT_TESTED_GRADES.has(low)) || (ev.gradeInvalid && !Config.NOT_TESTED_GRADES.has(low) && !CE.isValidPhenoGrade(v))) ? "rxn-err" : CE.isPhenoPositiveGrade(v) ? "rxn-pos" : ""}`;
        return `rxn-input ${(ev.ccInvalid || (pr.requiresCc && !Config.NOT_TESTED_GRADES.has(low) && (low === "o" || !Config.VALID_REACTION_GRADES.has(low)))) ? "rxn-err" : ""}`;
      };
      const cells = (rt, cid, rd, ev) => {
        const resV = rd?.result || "", ccV = rd?.cc || "";
        const naLock = !pr.requiresCc || (CE.isPhenoPositiveGrade(resV) && Config.NOT_TESTED_GRADES.has(lowTrim(ccV)));
        const ccPh = !pr.requiresCc || naLock ? "N/A" : Config.NEGATIVE_REACTION_GRADES.has(lowTrim(resV)) ? "≥ 2+" : "If Res 0";
        return html`
          <td class="col-center">${rxnCellHtml({ scope, rowType: rt, cellId: cid, phase: "result", val: resV, cls: pCls(resV, false, ev), placeholder: ev.hasEntry && Config.NOT_TESTED_GRADES.has(lowTrim(resV)) ? "Req" : "·", errMaps })}</td>
          <td class="col-center">${rxnCellHtml({ scope, rowType: rt, cellId: cid, phase: "cc", val: ccV, cls: pCls(ccV, true, ev), placeholder: ccPh, naLocked: naLock, naReason: pr.requiresCc ? "Not applicable — result is positive" : "Not applicable for this method", errMaps })}</td>`;
      };
      const sharedPhenoSt = (status, ev) => ({
        cc_missing: ["row-err", badge("badge-err", "CC Required")],
        invalid: ["row-err", badge("badge-err", ev.ccStatus === "invalid_low" ? "Repeat (CC < 2+)" : "Invalid Grade")],
        qc_pending: ["", badge("badge-warn", pr.qcStatus === "cc_pending" ? "Awaiting QC CC" : "Awaiting QC")],
      }[status]);
      const ptMap = {
        ineligible: ["", badge("badge-warn", `Ineligible (${Store.caseState.patient.transfusedLast3Mo ? "Transfused ≤ 3 mo" : "Previously typed"})`)],
        qc_failed: ["row-err", badge("badge-err", "Invalid — QC Failed")],
        neg: [isSusp ? "row-ok" : "", isSusp ? badge("badge-ok", html`Ag− (Supports allo-${UI.formatAntiHtml(ag)})`) : badge("badge-neutral", "Ag− (0)")],
        pos: [isSusp ? "row-err" : "row-ok", isSusp ? badge("badge-err", "CONFLICT: Patient Ag+!") : badge("badge-ok", res.phenoExcludedCros.includes(ag) ? "Ag+ (CRO Ruled Out)" : "Ag+ (+)")],
      };
      const ptSt = ptMap[pr.patientStatus] || sharedPhenoSt(pr.patientStatus, pr.patientEval) || ["", html`<span class="muted-note">Pending</span>`];
      const ctrlRow = (ck, title, cid, pref, lbl, ev) => {
        const cr = c[ck] || {}, fL = focusInvalidAttrs(errMaps, `pheno:${ag}:${pref}Lot`), fC = focusInvalidAttrs(errMaps, `pheno:${ag}:${pref}Cell`);
        const isPos = ck === "posCtrl", st = ev.status, wrongAg = isPos ? Boolean(pr.posCtrlWrongAg) : Boolean(pr.negCtrlWrongAg);
        const rCls = wrongAg || (isPos ? ["neg", "cc_missing", "invalid"] : ["pos", "cc_missing", "invalid"]).includes(st) ? "row-err" : st === (isPos ? "pos" : "neg") ? "row-ok" : "";
        const b = wrongAg
          ? badge("badge-err", isPos ? "FAIL (Ag− Cell)" : "FAIL (Ag+ Cell)")
          : isPos
          ? (st === "pos" ? badge("badge-ok", "Pass (+)") : (st === "neg" || st === "cc_missing") ? badge("badge-err", "FAIL (Neg)") : st === "invalid" ? badge("badge-err", "Invalid") : html`<span class="muted-note">Required</span>`)
          : (st === "neg" ? badge("badge-ok", "Pass (0)")
            : st === "pos" ? badge("badge-err", "FAIL (Pos)")
            : st === "cc_missing" ? badge("badge-err", "CC Required")
            : st === "invalid" ? badge("badge-err", ev.ccStatus === "invalid_low" ? "FAIL (CC < 2+)" : "Invalid Grade")
            : html`<span class="muted-note">Required</span>`);
        return html`<tr data-k="${ck}" class="${rCls}" data-pheno-row="${ck}">
          <td><div class="pheno-sample-row">
            <span class="pheno-sample-label"><strong>${title}</strong><span class="tube-hint">-${ag} ${lbl}${cr.cellId ? ` #${cr.cellId}` : ""}</span></span>
            <div class="pheno-inline-fields ctrl-inline-inputs">
              <div class="pheno-inline-field"><label for="pheno-${ag}-${pref}-lot">Lot #</label>
                <input id="pheno-${ag}-${pref}-lot" type="text" class="ctrl-lot-inp${fL.cls}" placeholder="e.g., 3SR2701"
                  data-bind="phenoCtrl:${ag}:${ck}:lotNumber" data-focus-key="pheno:${ag}:${pref}Lot" value="${cr.lotNumber || ""}"${fL.aria} /></div>
              <div class="pheno-inline-field"><label for="pheno-${ag}-${pref}-cell">Cell #</label>
                <input id="pheno-${ag}-${pref}-cell" type="text" class="ctrl-cell-inp${fC.cls}" placeholder="${isPos ? "e.g., 3" : "e.g., 1"}"
                  data-bind="phenoCtrl:${ag}:${ck}:cellId" data-focus-key="pheno:${ag}:${pref}Cell" value="${cr.cellId || ""}"${fC.aria} /></div>
            </div></div></td>${cells(ck, cid, cr, ev)}<td>${b}</td></tr>`;
      };
      const donorStatus = (dr) => ({
        qc_failed: ["row-err", badge("badge-err", "QC Failed")],
        neg: ["row-ok", badge("badge-ok", "Ag− (0)")],
        pos: ["row-err", badge("badge-err", "Ag+ (Incompatible)")],
      }[dr.status] || sharedPhenoSt(dr.status, dr) || ["", html`<span class="muted-note">Pending</span>`]);
      const donors = Store.caseState.donorUnits || [];
      const fm = focusInvalidAttrs(errMaps, `pheno:${ag}:manufacturer`), fl = focusInvalidAttrs(errMaps, `pheno:${ag}:lotNumber`);
      return html`<div data-k="pheno:${ag}" class="pheno-card${pr.qcStatus === "failed" ? " qc-failed" : ""}" data-pheno-card="${ag}">
        <div class="pheno-card-header">
          <div class="flex-row"><strong style="font-size:14px;">${UI.formatAntiHtml(ag)}</strong>${roleB}${qcB}</div>
          <div class="flex-row no-print">
            <label style="font-size:11.5px; display:inline-flex; align-items:center; gap:0.3rem; cursor:pointer;"
              title="Recipient was previously phenotyped for this antigen">
              <input type="checkbox" data-bind="phenoPrev:${ag}"${c.previouslyTyped ? raw(" checked") : ""} />Prev. Typed
            </label>
            <button type="button" class="btn btn-sm btn-danger" data-act="delPheno" data-ag="${ag}">Remove</button>
          </div>
        </div>
        ${pr.qcStatus === "failed" ? html`<div class="pheno-qc-banner">QC FAILED — Repeat Positive &amp; Negative Controls and ALL Samples Tested With This Antisera.</div>` : ""}
        <div class="pheno-meta-bar">
          <div class="pheno-meta-grid">
            <div class="pheno-meta-field"><label>Manufacturer</label>
              <input type="text" class="${fm.cls.trim()}" data-bind="phenoMeta:${ag}:manufacturer"
                data-focus-key="pheno:${ag}:manufacturer" placeholder="e.g., DBL, Ortho" value="${c.manufacturer || ""}"${fm.aria} /></div>
            <div class="pheno-meta-field"><label>Antisera Lot #</label>
              <input type="text" class="${fl.cls.trim()}" data-bind="phenoMeta:${ag}:lotNumber"
                data-focus-key="pheno:${ag}:lotNumber" placeholder="e.g., K 41577" value="${c.lotNumber || ""}"${fl.aria} /></div>
            <div class="pheno-meta-field"><label>Testing Method</label>
              <select data-bind="phenoMeta:${ag}:method">${selectOpts(Config.PHENO_METHODS.map(m => [m, `${m}${m === "IAT" ? " (CC Req)" : ""}`]), pr.method)}</select></div>
          </div>
          ${tubeLots.length ? html`<div class="pheno-ctrl-toolbar no-print">
            <span class="muted-note">Controls (3-5% cells, het Pos):</span>
            <select data-bind="phenoAutofill:${ag}" aria-label="Auto-fill positive and negative controls from 3-5% library">
              <option value="" selected>Auto-fill Controls from 3-5% Library…</option>
              ${tubeLots.map(l => html`<option value="${l.id}">${l.name} — Lot ${l.lotNumber}</option>`)}
            </select>
          </div>` : ""}
        </div>
        <div class="ts-table-wrap"><table class="clin-table pheno-table">
          <thead><tr><th>Sample / Control</th><th class="col-center">Result</th><th class="col-center">CC</th><th>Status</th></tr></thead>
          <tbody>
            <tr data-k="pt" class="${ptSt[0]}">
              <td><strong>Patient Cells</strong> <span class="tube-hint">-${ag} ${tsLabel}</span></td>
              ${pr.patientIneligible ? html`<td colspan="2" class="col-center"><span class="na-cell">Do Not Test</span></td>` : cells("patient", "PT", c.patient, pr.patientEval)}
              <td>${ptSt[1]}</td>
            </tr>
            ${ctrlRow("posCtrl", "Positive Control", "POS", "pos", "pos", pr.posEval)}
            ${ctrlRow("negCtrl", "Negative Control", "NEG", "neg", "neg", pr.negEval)}
            <tr data-k="div" class="pheno-divider-row"><td colspan="4"><div class="flex-between">
              <span>Donor Units (Synced with Crossmatch)</span>
              <button type="button" class="btn btn-sm pheno-divider-add-btn no-print" data-act="phenoAddDonor" data-ag="${ag}">+ Add Donor Unit</button>
            </div></td></tr>
            ${donors.length === 0
              ? html`<tr data-k="empty"><td colspan="4" class="muted-note" style="text-align:center; padding:0.45rem;">No donor units added yet — click <strong>+ Add Donor Unit</strong> above (or add on the Crossmatch tab).</td></tr>`
              : donors.map((u, idx) => {
                const dr = pr.donorResults[u.id], [dC, dB] = donorStatus(dr);
                return html`<tr data-k="d:${u.id}" class="${dC}">
                  <td><div class="pheno-sample-row">
                    <span class="pheno-donor-row-title"><span class="donor-idx-tag">Donor #${idx + 1}</span>
                      <span class="tube-hint">-${ag} ${Utils.getUnitSuffix(u.unitNumber, 3) || `#${idx + 1}`}</span></span>
                    <div class="pheno-inline-fields donor-inline-inputs">
                      <div class="pheno-inline-field pheno-inline-field-unit"><label for="pheno-${ag}-d-${u.id}-u">Donor Unit #</label>
                        <input id="pheno-${ag}-d-${u.id}-u" type="text" class="donor-inline-unit-inp" placeholder="e.g., C0510 20 254523"
                          data-bind="donor:${u.id}:unitNumber" data-focus-key="pheno:${ag}:donor:${u.id}:unitNumber" value="${u.unitNumber || ""}" /></div>
                      <div class="pheno-inline-field"><label for="pheno-${ag}-d-${u.id}-a">ABO/Rh</label>
                        <select id="pheno-${ag}-d-${u.id}-a" class="donor-inline-abo-sel" data-bind="donor:${u.id}:aboRh">
                          <option value="">Select</option>${selectOpts(Config.ABO_RH_OPTIONS.map(o => [o, o]), u.aboRh)}</select></div>
                      <button type="button" class="btn btn-sm btn-danger pheno-inline-rm-btn no-print" data-act="removeDonor" data-id="${u.id}">Remove</button>
                    </div></div></td>${cells("donor", u.id, c.donors?.[u.id] || { result: "", cc: "" }, dr)}<td>${dB}</td></tr>`;
              })}
          </tbody></table></div>
      </div>`;
    },
    renderTabInvestigation(res, errMaps) {
      const abo = res.aboRhResult, t = Store.caseState.aboRhTyping || makeEmptyAboRhTyping(), [aboBCls, aboBTxt] = fmtAboBadge(abo);
      const [sCls, sTxt] = SCREEN_STATUS_MAP[res.screenStatus] || SCREEN_STATUS_MAP.awaiting;
      const showScrAg = Boolean(res.screenLot && (res.screenStatus === "positive" || res.screenStatus === "invalid" || Store.ui.showNegInvScreenAntigram));
      const scrInfo = Config.SCREEN_METHOD_INFO[Store.caseState.screenMethod] || { antigramHeading: "Screen Results" };
      const scrOut = showScrAg ? UI.buildFollowupOutcomeHtml(res.screenFollowup, "Screen", false) : raw("");
      const defSet = Config.buildDefaultSettings(), gbLbl = CE.describeRule(Store.settings.globalDosageRule);
      const custKeys = Object.keys(Store.settings.antigenOverrides || {});
      const hasCust = custKeys.length > 0 || !CE.rulesEqual(Store.settings.globalDosageRule, defSet.globalDosageRule);
      const pm = Store.caseState.panelMethod, pConc = Utils.getRequiredConcentration(pm);
      const acStr = Utils.formatPhaseReactions(res.panelPhases, res.acReactions) || "—";
      const [acCls, acTxt] = CE.isRowInvalid(res.acReactions) ? ["badge-err", `AC (${acStr}): INVALID / INCOMPLETE`]
        : CE.isCellValidPositive(res.acReactions) ? ["badge-warn", `AC (${acStr}): POSITIVE — Suspect Autoantibody`]
        : CE.hasAnyRowEntry(res.acReactions) ? ["badge-ok", `AC (${acStr}): NEGATIVE — Alloantibody`]
        : ["badge-neutral", `AC (${acStr}): Not Entered`];
      const allRo3 = res.suspected.length > 0 && res.suspected.every(ag => res.ro3[ag]?.met);
      const hasDisc = res.contradictions.length > 0 || res.unexplainedPos.length > 0;
      const [ovCls, ovTxt] = (res.panelLot && res.panelLotValid === false) ? ["badge-err", "Invalid Panel Lot — Repeat Required"]
        : !res.hasAnyTested ? ["badge-neutral", "Awaiting Panel Reactions"]
        : hasDisc ? ["badge-err", "Discrepancy — Review Reactivity & Exclusions"]
        : res.suspected.length && allRo3 && !res.remainingCros.length ? ["badge-ok", "Workup Complete (Ro3 Met, 0 Remaining CROs)"]
        : res.suspected.length ? ["badge-warn", `In Progress — ${res.remainingCros.length} CRO(s) • Ro3 ${allRo3 ? "Met" : "Incomplete"}`]
        : ["badge-blue", "No Reactive Panel Cells"];
      const dispAgs = res.phenoDisplayAntigens, mSusp = res.suspected.filter(ag => !dispAgs.includes(ag)), mCro = res.remainingCros.filter(ag => !dispAgs.includes(ag));
      const anyQcFail = dispAgs.some(ag => res.phenoResults[ag]?.qcStatus === "failed");
      const anyCcM = dispAgs.some(ag => {
        const pr = res.phenoResults[ag];
        return pr && (pr.qcStatus === "cc_pending" || pr.patientStatus === "cc_missing" || Object.values(pr.donorResults || {}).some(d => d.status === "cc_missing"));
      });
      const qcPass = dispAgs.filter(ag => res.phenoResults[ag]?.qcStatus === "passed").length;
      const [phBCls, phBTxt] = !dispAgs.length ? ["badge-neutral", "No Active Antisera"]
        : anyQcFail ? ["badge-err", "QC Failed — Repeat Required"] : anyCcM ? ["badge-warn", "Check Cells Required"]
        : qcPass === dispAgs.length ? ["badge-ok", `${qcPass}/${dispAgs.length} Antisera QC Passed`] : ["badge-blue", `${dispAgs.length} Antisera (${qcPass} QC Passed)`];
      const allPhenoAgs = [...new Set([...Config.STANDARD_ANTIGENS, "Dia", "Wra", "Cob", ...(res.antigens || [])])];
      const tubeLots = Store.library.filter(l => (l.type === "Screen" || l.type === "Panel") && l.concentration === "3-5%");
      const tsLabel = String(Store.caseState.patient.tsNumber || "").trim() || "TS#";
      const panelTopMarks = {
        label: "Exclusion:",
        renderCell: ag => {
          if (!res.hasAnyTested) return raw("<th></th>");
          const sym = CE.getTopExclusionSymbol(res.initialStates[ag]); if (sym === "X") return raw("<th>X</th>");
          const ft = res.followupTracking[ag];
          if (ft?.cells.length) {
            const tc = ft.conflict ? "fu-tag fu-tag-conflict" : ft.complete ? "fu-tag" : "fu-tag fu-tag-partial";
            const tip = ft.conflict ? `Clinical discrepancy: negative follow-up cell(s) ${ft.cells.join(", ")} carry suspected ${ag}`
              : ft.complete ? `Ruled out on follow-up by ${ft.cells.join(", ")}` : `Contributing toward exclusion (incomplete): ${ft.cells.join(", ")}`;
            return html`<th title="${tip}"><div class="fu-tag-stack">${ft.cells.map(lbl => html`<span class="${tc}">${raw(esc(lbl).replace(/-/g, "-<wbr>"))}</span>`)}</div></th>`;
          }
          return raw(sym === "■" ? "<th>■</th>" : "<th></th>");
        },
      };
      const invCallout = res.screenStatus === "positive"
        ? callout("info", "Antibody Investigation Indicated:",
          "Positive Antibody Screen inherited from Type & Screen. Screen cell reactions below participate in antibody matching, follow-up exclusions, and Rule of 3.")
        : res.screenStatus === "negative"
          ? callout("ok", "Antibody Investigation Not Indicated:",
            "Antibody Screen is Negative. Per SOP, antibody screen testing is complete and a screen antigram is not filled out unless clinically indicated.",
            res.screenLot ? html`<button type="button" class="btn btn-sm no-print" data-act="toggleInvAg">${Store.ui.showNegInvScreenAntigram ? "Hide Screen Antigram" : "Show Screen Antigram"}</button>` : "")
        : res.screenStatus === "invalid"
          ? callout("err", "Antibody Screen Invalid / Incomplete:", "Resolve and repeat Antibody Screen testing in Type & Screen before interpreting this investigation.")
        : res.screenStatus === "incomplete"
          ? callout("warn", "Antibody Screen Incomplete:", "Enter all screening cell results in Type & Screen to confirm whether an Antibody Investigation is indicated.")
        : callout("neutral", "Awaiting Type & Screen:",
          "Complete ABO/Rh typing and Antibody Screen in the Type & Screen tab to inherit results and confirm investigation indication.",
          res.screenLot ? html`<button type="button" class="btn btn-sm no-print" data-act="toggleInvAg">${Store.ui.showNegInvScreenAntigram ? "Hide Screen Antigram" : "Show Screen Antigram"}</button>` : "");

      const fwdTxt = [`-A: ${t.forward?.antiA || "—"}`, `-B: ${t.forward?.antiB || "—"}`, t.forward?.antiAB ? `-A,B: ${t.forward.antiAB}` : ""].filter(Boolean).join(", ");
      const custParts = [...(!CE.rulesEqual(Store.settings.globalDosageRule, defSet.globalDosageRule) ? [html`Global Dosage: ${gbLbl}`] : []),
        ...custKeys.map(ag => { const e = CE.getEffectiveRule(ag, Store.settings); return html`${UI.formatAntigenHtml(ag)}: ${e.inheritsGlobal ? `Global (${gbLbl})` : CE.describeRule(e.rule)}`; })];
      const scSummary = res.screenLot && res.screenCells.length ? res.screenCells.map(c => `S${c.cellId}: ${Utils.formatPhaseReactions(res.screenPhases, c.reactions) || "—"}`).join(" • ") : "No screen lot selected";
      const ro3Html = res.suspected.length === 0
        ? html`<div class="muted-note">Enter positive &amp; negative panel reactions to evaluate Rule of 3.</div>`
        : res.suspected.map(ag => {
          const r = res.ro3[ag];
          return html`<div class="ro3-item">
            <div class="flex-between" style="margin-bottom:0.25rem;"><strong>${UI.formatAntiHtml(ag)}</strong>${badge(r.met ? "badge-ok" : "badge-warn", r.met ? "Ro3 MET" : "Ro3 NOT MET")}</div>
            <div><strong>Pos (${r.allPos.length}/3):</strong> ${r.allPos.join(", ") || "None"}</div>
            <div><strong>Neg (${r.allNeg.length}/3):</strong> ${r.allNeg.join(", ") || "None"}</div>
            ${r.duplicateDonorsSkipped.length ? html`<div class="muted-note">Duplicate donor(s) not double-counted: ${r.duplicateDonorsSkipped.join(", ")}</div>` : ""}
          </div>`;
        });

      return html`
        ${card(html`<span>Type &amp; Screen Summary</span>`,
          html`<div class="flex-row">${badge(sCls, sTxt)}<button type="button" class="btn btn-sm no-print" data-act="goTab" data-tab="type-screen">← Edit in Type &amp; Screen</button></div>`,
          html`<div class="card-body">
            <div class="ts-inherit-grid print-hide-duplicate">
              <div class="ts-inherit-box">
                <div class="flex-between"><span class="result-box-label">ABO &amp; Rh (D) Typing</span>${badge(aboBCls, abo.overallStatus === "awaiting" ? "Pending" : aboBTxt)}</div>
                <div class="ts-inherit-kv"><div><strong>Specimen:</strong> ${Config.SPECIMEN_TYPES[abo.specimenType] || "Adult Patient"}</div>
                  ${abo.hasAnyEntry
                    ? html`<div><strong>Forward:</strong> ${fwdTxt} &bull; <strong>Reverse:</strong> A₁: ${t.reverse?.a1Cells || "—"}, B: ${t.reverse?.bCells || "—"}</div>
                      <div><strong>Rh (D):</strong> -D: ${t.rh?.antiD || "—"}, Con: ${t.rh?.control || "—"} (${abo.finalRhLabel})</div>
                      ${abo.weakDActive ? html`<div><strong>Weak D (IAT):</strong> -D: ${t.weakD?.antiD || "—"}, CC: ${t.weakD?.antiDCc || "—"}, Con: ${t.weakD?.control || "—"}, Con CC: ${t.weakD?.controlCc || "—"} (${abo.weakDNote || abo.weakDStatus})</div>` : ""}`
                    : html`<div class="muted-note">No ABO/Rh typing reactions entered in Type &amp; Screen yet.</div>`}
                </div>
              </div>
              <div class="ts-inherit-box">
                <div class="flex-between"><span class="result-box-label">Antibody Screen</span>${badge(sCls, SCREEN_SHORT[res.screenStatus] || "Pending")}</div>
                <div class="ts-inherit-kv">
                  <div><strong>Method:</strong> ${Store.caseState.screenMethod}${res.screenLot ? html` &bull; <strong>Lot:</strong> ${res.screenLot.lotNumber} (${res.screenLot.concentration}) ${UI.expBadgeHtml(res.screenLot.expDate)}` : ""}</div>
                  <div><strong>Results:</strong> ${scSummary}</div>
                </div>
              </div>
            </div>
            ${invCallout}${showScrAg ? screenAntigramWrap(res, "screen", scrInfo.antigramHeading) : ""}
          </div>${scrOut.__raw ? html`<div class="outcome-bar">${scrOut}</div>` : ""}`, { id: "inheritedTypeScreenCard" })}

        ${card(html`<span>${res.panelLot ? `Antibody Panel — ${res.panelLot.name}` : "Antibody Panel"}</span>${badge("badge-neutral",
            res.panelLot ? `Lot ${res.panelLot.lotNumber} • ${res.panelLot.concentration} • ${res.initialCells.length} Cells` : "None Loaded")}`,
          html`<div class="muted-note">Shaded = enzyme-sensitive &bull; Yellow = positive row &bull; Blue <strong>/</strong> = hetero/non-allelic &bull; Blue <strong>X</strong> = homo / excluded &bull; <strong>■</strong> = low-freq</div>`,
          html`${hasCust ? html`<div class="custom-rules-note">
            <div><strong>Custom Exclusion Policy Active:</strong> ${custParts.map((p, i) => i ? html` • ${p}` : p)}</div>
            <button type="button" class="btn btn-sm no-print" data-act="goTab" data-tab="settings">Edit in Settings</button></div>` : ""}
          ${methodLotToolbar({
            role: "panel", method: pm, conc: pConc, lotId: Store.caseState.panelLotId,
            lot: res.panelLot, hasReactions: Actions.hasPanelReactions(), clearAct: "clearPanel", clearLabel: "Clear Panel Reactions",
          })}
          <div class="card-body">
            <div class="antigram-scroll${res.panelLot ? " antigram-scroll-framed" : ""}" data-k="scroll:panel" id="initialAntigramContainer">${!res.panelLot
              ? html`<div class="empty-state">${Store.caseState.missingLotNotices?.panel || html`No <strong>${pConc} Panel</strong> lot selected for ${pm}.`}</div>`
              : UI.buildAntigramTableHtml({
                metaHeading: "Panel Cell Profile", rxnHeading: "Test Results", antigens: res.antigens, cells: res.initialCells,
                phases: res.panelPhases, scope: "panel", markings: res.initialMarkings, topMarks: panelTopMarks,
                antigenHeaderClasses: ag => { const s = res.hasAnyTested ? CE.getTopExclusionSymbol(res.initialStates[ag]) : ""; return s === "O" ? "ag-circled" : s === "X" ? "ag-excluded" : ""; },
                autocontrolRow: { reactions: res.acReactions }, bottomReqs: ag => res.hasAnyTested ? CE.getRemainingExclusionInfo(res.initialStates[ag]) : { short: "", full: "" }, errMaps,
              })}</div>
          </div>
          ${quickGradeBar("quickGradePills", "Bench Entry")}`)}

        ${card(html`<span>Selected Cells</span>`,
          html`<button type="button" class="btn btn-primary btn-sm no-print" data-act="openScModal">+ Add Selected Cells</button>`,
          html`<div class="card-body" id="selectedCellsContainer">${res.selectedCellResults.length === 0
            ? html`<div class="muted-note">No Selected Cells added yet. Click <strong>+ Add Selected Cells</strong> to rule out remaining CROs or satisfy unmet Rule of 3 criteria (supports mixing 0.8% GEL and 3-5% Tube methods independently).</div>`
            : res.selectedCellResults.map(it => html`<div data-k="sc:${it.block.id}" class="followup-block" data-sc-id="${it.block.id}">
                <div class="followup-header">
                  <div class="flex-row"><strong>${it.block.name}</strong>${badge("badge-blue", `Lot ${it.block.lotNumber}`)}${badge("badge-neutral", it.method)}${badge("badge-neutral", it.block.concentration)}${UI.expBadgeHtml(it.expDate)}</div>
                  <button type="button" class="btn btn-danger btn-sm no-print" data-act="removeSc" data-id="${it.block.id}">Remove</button>
                </div>
                <div class="antigram-scroll" data-k="scroll:sc:${it.block.id}">
                  ${UI.buildAntigramTableHtml({ metaHeading: "Selected Cells", rxnHeading: "Test Results", antigens: res.antigens, cells: it.cells, phases: it.phases, scope: it.block.id, markings: it.markings, topMarks: UI.getFollowupTopMarks(it.newlyRuledOut), errMaps })}
                </div>
                <div class="outcome-bar">${UI.buildFollowupOutcomeHtml(it, "", true)}</div>
              </div>`)}</div>`)}

        ${card(html`<span>Clinical Interpretation &amp; Rule of 3 Summary</span>`, badge(ovCls, ovTxt),
          html`<div class="card-body"><div class="results-grid" id="resultsSummaryGrid">
            <div class="result-box">
              <div class="result-box-label">Suspected Antibody ID &amp; Autocontrol</div>
              <div class="ab-hero">${res.suspected.length ? res.suspected.map(ag =>
                html`<div class="ab-hero-line">${res.ro3[ag]?.met ? html`<s class="ab-probable struck">Probable</s>` : html`<span class="ab-probable">Probable</span>`} ${UI.formatAntiHtml(ag)}</div>`) : "None Identified"}</div>
              ${res.matchingCombos.length > 1 ? html`<div class="combo-picker">
                <strong>Valid matching combinations (${res.matchingCombos.length} total — click to evaluate Ro3 &amp; Phenotype):</strong>
                <div class="combo-pills">
                  ${res.matchingCombos.slice(0, 6).map((c, idx) => html`<button type="button" class="combo-pill${idx === res.activeComboIndex ? " active" : ""}"
                    data-act="selectCombo" data-combo="${c.join(",")}" data-idx="${idx}">${c.map((ag, i) => html`${i ? " + " : ""}${UI.formatAntiHtml(ag)}`)}</button>`)}
                  ${res.matchingCombos.length > 6 ? badge("badge-neutral", `+${res.matchingCombos.length - 6} more`) : ""}
                </div></div>` : ""}
              <div class="flex-row">${badge(acCls, acTxt)}${CE.isCellValidPositive(res.acReactions) ? html`<button type="button" class="btn btn-sm no-print" data-act="goTab" data-tab="dat">Open DAT →</button>` : ""}</div>
              ${res.unexplainedPos.length ? badge("badge-err badge-wrap", `Unexplained positive cell(s): ${res.unexplainedPos.join(", ")}`) : ""}
              ${res.contradictions.length ? html`<div class="badge badge-err badge-wrap"><span>Follow-up contradiction(s): ${res.contradictions.map((c, i) => html`${i ? "; " : ""}${UI.formatAntiHtml(c.antigen)} neg on ${c.cellLabel}`)}</span></div>` : ""}
            </div>
            <div class="result-box">
              <div class="result-box-label">Cannot Rule Outs (CROs) &amp; Low-Frequency</div>
              ${!res.hasAnyTested ? html`<div class="muted-note">Enter valid panel reactions to evaluate exclusions, CROs, and low-frequency antigens.</div>`
                : html`<div><strong>Initial CROs (untouched):</strong> ${joinAnti(res.initialCros)}</div>
                  <div><strong>Remaining CROs:</strong> ${res.remainingCros.length === 0 ? badge("badge-ok", "None — All Ruled Out") : html`<span class="outcome-warn">${joinAnti(res.remainingCros)}</span>`}</div>
                  ${res.phenoExcludedCros.length ? html`<div class="muted-note"><strong>Ruled out by Patient Phenotype (Ag+):</strong> <span class="outcome-ok">${joinAnti(res.phenoExcludedCros)}</span></div>` : ""}
                  <div class="muted-note"><strong>Low-Freq (■):</strong> ${joinAnti(res.lowFreq)}</div>`}
            </div>
            <div class="result-box"><div class="result-box-label">Rule of 3 (Ro3) Verification</div>${ro3Html}</div>
          </div></div>`)}

        ${card(html`<span>Red Cell Phenotyping</span>${badge(phBCls, phBTxt)}`,
          html`<div class="flex-row no-print">
            <button type="button" class="btn btn-sm" data-act="addSuspPhenos"${mSusp.length ? "" : raw(" disabled")}>+ Add Suspected Antibodies${mSusp.length ? ` (${mSusp.length})` : ""}</button>
            <button type="button" class="btn btn-sm" data-act="addCroPhenos"${mCro.length ? "" : raw(" disabled")}>+ Add Remaining CROs${mCro.length ? ` (${mCro.length})` : ""}</button>
            <button type="button" class="btn btn-sm" data-act="addLtPhenos">+ Long-Term Panel</button>
            <select id="addPhenoSelect" class="pheno-add-select" aria-label="Select antigen to phenotype">${selectOpts(allPhenoAgs.map(a => [a, a]), Store.ui.addPhenoAg || allPhenoAgs[0])}</select>
            <button type="button" class="btn btn-primary btn-sm" data-act="addPheno">+ Add Antigen</button>
            <button type="button" class="btn btn-danger btn-sm" data-act="removeAllPhenos"${dispAgs.length ? "" : raw(" disabled")}>Remove All</button>
          </div>`,
          html`<div class="card-body" id="phenotypeContainer">${dispAgs.length === 0
            ? html`<div class="muted-note">No phenotyping cards active${(Store.caseState.donorUnits || []).length
                ? ` (${Store.caseState.donorUnits.length} donor unit(s) linked from Crossmatch)`
                : ""}. Click <strong>+ Add Suspected Antibodies</strong>, <strong>+ Add Remaining CROs</strong>, <strong>+ Long-Term Panel</strong>, or select an antigen above to add an antisera worksheet.</div>`
            : html`<div class="pheno-cards-grid">${dispAgs.map(ag => UI.renderPhenoCardHtml(ag, res.phenoResults[ag], res, errMaps, tubeLots, tsLabel))}</div>`}</div>`)}`;
    },

    /* TAB 3: CROSSMATCH */
    renderTabCrossmatch(res, errMaps) {
      const xm = res.crossmatchResult, abo = res.aboRhResult, [aboCls, aboTxt] = fmtAboBadge(abo);
      const [sCls] = SCREEN_STATUS_MAP[res.screenStatus] || SCREEN_STATUS_MAP.awaiting;
      const isIs = xm.methodType === "IS", units = xm.unitResults, tsLabel = String(Store.caseState.patient.tsNumber || "").trim() || "TS#";
      const compat = units.filter(u => u.compat === "Yes").length, inv = units.filter(u => u.compat === "Invalid").length;
      const [eCls, eTxt] = xm.isEligible ? ["badge-ok", "Eligible for IS XM (or IAT)"]
        : xm.isIneligibleBlockers.length ? ["badge-warn", "IAT Crossmatch Required"] : ["badge-neutral", "Awaiting Negative Screen"];
      const [stCls, stTxt] = !units.length ? ["badge-neutral", "No Donor Units"]
        : inv ? ["badge-err", `${inv} Invalid — Repeat / Review`] : compat ? ["badge-ok", `${compat} of ${units.length} Unit(s) Compatible`] : ["badge-warn", `0 of ${units.length} Compatible`];
      const ctxCallout = xm.isEligible
        ? callout("ok", "Eligible for Immediate Spin Crossmatch (IS XM):",
          "Antibody Screen is Negative and no history of irregular antibodies is documented (IAT Crossmatch may still be used if clinically requested).",
          !isIs ? html`<button type="button" class="btn btn-sm no-print" data-act="setXmMethod" data-method="Immediate Spin (IS)">Switch to Immediate Spin (IS)</button>` : "")
        : xm.isIneligibleBlockers.length
          ? callout("warn", "IAT Crossmatch Required (Not Eligible for IS XM):",
            `${xm.isIneligibleBlockers.join(" • ")}. Select Saline (SIAT), LISS, or PEG IAT crossmatch and ensure donor units are antigen-negative.`,
            isIs ? html`<button type="button" class="btn btn-primary btn-sm no-print" data-act="setXmMethod" data-method="LISS">Switch to LISS IAT</button>` : "")
        : callout("neutral", "IS XM Eligibility Pending:",
          "Complete a Negative Antibody Screen in Type & Screen to qualify for Immediate Spin Crossmatch (IS XM), or proceed with an IAT Crossmatch.");

      return html`
        ${card(html`<span>Crossmatch Eligibility &amp; Clinical Context</span>`,
          html`<div class="flex-row">${badge(eCls, eTxt)}<button type="button" class="btn btn-sm no-print" data-act="goTab" data-tab="type-screen">← Type &amp; Screen</button><button type="button" class="btn btn-sm no-print" data-act="goPheno">← Phenotyping</button></div>`,
          html`<div class="card-body">
            <div class="ts-inherit-grid print-hide-duplicate">
              <div class="ts-inherit-box">
                <div class="flex-between"><span class="result-box-label">Patient ABO/Rh &amp; Antibody Screen</span>
                  <div class="flex-row">${badge(aboCls, abo.overallStatus === "awaiting" ? "Pending" : aboTxt)}${badge(sCls, `Screen: ${SCREEN_SHORT[res.screenStatus] || "Pending"}`)}</div></div>
                <div class="ts-inherit-kv"><div><strong>Donor ABO/Rh Rule:</strong> Select donor RBC units identical to patient ABO/Rh whenever possible.</div>
                  <div><strong>Screen Method:</strong> ${Store.caseState.screenMethod}${res.screenLot ? ` (Lot ${res.screenLot.lotNumber})` : ""}</div></div>
              </div>
              <div class="ts-inherit-box">
                <div class="flex-between"><span class="result-box-label">Antibody History &amp; Antigen-Negative Needs</span>
                  ${badge(xm.requiredAntigens.length || xm.historyOfIrregularAb ? "badge-warn" : "badge-ok",
                    xm.requiredAntigens.length ? `${xm.requiredAntigens.length} Ag− Required` : xm.historyOfIrregularAb ? "History of Ab" : "No Known Ab")}</div>
                <div class="ts-inherit-kv"><div><strong>Suspected Antibodies:</strong> ${joinAnti(res.suspected)} &bull; <strong>Remaining CROs:</strong> ${joinAnti(res.remainingCros)}</div>
                  <label class="eligibility-check" style="margin-top:0.25rem; font-size:12px;">
                    <input type="checkbox" id="chkHistoryIrregularAb" data-bind="xmHistory"${xm.historyOfIrregularAb ? raw(" checked") : ""} />
                    <span>Patient has a history of irregular antibodies (ineligible for IS XM; requires IAT Crossmatch)</span>
                  </label></div>
              </div>
            </div>${ctxCallout}
          </div>`)}

        ${card(html`<span>${isIs ? "Immediate Spin Crossmatch (IS XM)" : "IAT Crossmatch (Tube Method)"}</span>${badge(stCls, stTxt)}`,
          html`<div class="flex-row no-print"><button type="button" class="btn btn-sm" data-act="clearXm"${Actions.hasCrossmatchReactions() ? "" : raw(" disabled")}>Clear XM Reactions</button><button type="button" class="btn btn-primary btn-sm" data-act="addDonor">+ Add Donor Unit</button></div>`,
          html`<div class="sub-toolbar">
            <div class="control-cluster"><label for="xmMethodSelect">Crossmatch Method:</label>${methodSelect("xmMethodSelect", xm.method, XM_OPTS, "xmMethod")}${badge(isIs ? "badge-ok" : "badge-blue", isIs ? "Immediate Spin (IS)" : `Tube IAT (${xm.methodCode})`)}</div>
            <div class="muted-note">${isIs
              ? "Eligible ONLY if Antibody Screen is negative & no history of irregular antibodies. Grade macroscopically only (0, 1+, 2+, 3+, 4+, H)."
              : "Units must be phenotypically negative for identified antibodies & remaining CROs AND non-reactive in XM (with valid CC ≥ 2+) to be compatible."}</div>
          </div>
          <div class="method-ref-strip"><span><strong>${xm.method} Procedure:</strong> ${xm.methodRef}</span>
            <span class="mono-bold" style="font-size:11.5px; color:var(--primary);">Tubes: 3-5% Susp = last 6 digits &bull; XM = ${tsLabel} / last 6 digits</span></div>
          <div class="card-body">
            ${isIs && xm.isIneligibleBlockers.length ? html`<div id="xmEligibilityAlert">${callout("err", "Immediate Spin (IS) Crossmatch Not Permitted:",
              `${xm.isIneligibleBlockers.join("; ")}. Per SOP, switch to an IAT Crossmatch method (Saline SIAT, LISS, or PEG).`,
              html`<button type="button" class="btn btn-primary btn-sm no-print" data-act="setXmMethod" data-method="LISS">Switch to LISS IAT</button>`)}</div>`
              : isIs && xm.isPendingReasons.length ? html`<div id="xmEligibilityAlert">${callout("warn", "Antibody Screen Not Finalized as Negative:",
                `${xm.isPendingReasons.join("; ")}. Complete the Antibody Screen in Type & Screen before reporting IS XM compatibility.`)}</div>` : ""}
            <div id="crossmatchContainer">${!units.length
              ? html`<div class="muted-note">No donor units added yet. Click <strong>+ Add Donor Unit</strong> to record donor ABO/Rh, full unit number, linked Red Cell Phenotyping, and ${isIs ? "Immediate Spin (IS)" : "Tube IAT"} crossmatch results.</div>`
              : html`<div class="xm-table-wrap"><table class="clin-table xm-table">
                  <thead><tr><th>Donor Unit #</th><th>Donor ABO/Rh</th><th>Required Antigen Phenotype</th>${xm.phases.map(p => html`<th class="phase-col">${p}</th>`)}<th>Xmatch Compat</th><th class="no-print">Action</th></tr></thead>
                  <tbody>${units.map((ur, idx) => {
                    const u = ur.unit, last6 = Utils.getUnitSuffix(u.unitNumber, 6), fu = focusInvalidAttrs(errMaps, `xm:${u.id}:unitNumber`);
                    const rc = ur.compat === "Yes" ? "xm-row-compat" : ur.compat === "No" ? "xm-row-incompat" : ur.compat === "Invalid" ? "xm-row-invalid" : "";
                    const phenoH = !ur.reqPhenos.length
                      ? (xm.historyOfIrregularAb ? badge("badge-warn", "Historical Ab (Verify Ag−)") : html`<span class="muted-note">${isIs ? "Not required (IS XM)" : "None required"}</span>`)
                      : html`<div class="xm-pheno-pills">${ur.reqPhenos.map(p => badge(p.status === "neg" ? "badge-ok" : ["pos", "qc_failed", "invalid", "cc_missing"].includes(p.status) ? "badge-err" : "badge-warn", html`${UI.formatAntigenHtml(p.antigen)}: ${p.label}`))}</div>`;
                    const aboNote = ur.aboCheck.status === "abo_incompatible" ? html`<div class="outcome-err" style="font-size:11px; margin-top:2px;">ABO Incompatible</div>`
                      : ur.aboCheck.status === "invalid" ? html`<div class="outcome-err" style="font-size:11px; margin-top:2px;">${ur.aboCheck.message}</div>`
                      : ur.aboCheck.status === "compatible_non_identical" ? html`<div class="outcome-warn" style="font-size:11px; margin-top:2px;">Non-identical (Warn)</div>`
                      : ur.aboCheck.status === "missing" ? html`<div class="outcome-warn" style="font-size:11px; margin-top:2px;">${ur.aboCheck.message}</div>` : "";
                    return html`<tr data-k="xm:${u.id}" class="${rc}">
                      <td><div class="xm-unit-head-row"><span class="donor-idx-tag">Donor #${idx + 1}</span>
                        <input type="text" class="xm-unit-input${fu.cls}" placeholder="e.g., C0510 20 254523" data-bind="donor:${u.id}:unitNumber"
                          data-focus-key="xm:${u.id}:unitNumber" value="${u.unitNumber}" aria-label="Donor #${idx + 1} Unit Number"${fu.aria} /></div>
                        ${last6 ? html`<div class="muted-note" style="font-size:10.5px; margin-top:2px;">Susp: <span class="mono-bold">${last6}</span> &bull; XM: <span class="mono-bold">${tsLabel} / ${last6}</span></div>` : ""}</td>
                      <td><select class="xm-abo-select" data-bind="donor:${u.id}:aboRh" data-xm-unit="${u.id}" data-xm-field="aboRh" aria-label="Donor #${idx + 1} ABO/Rh">
                        <option value="">— Select —</option>${selectOpts(Config.ABO_RH_OPTIONS.map(o => [o, o]), u.aboRh)}</select>${aboNote}</td>
                      <td>${phenoH}</td>
                      ${xm.phases.map(p => {
                        const m = UI.getPhaseCellMeta(ur.reactions[p] ?? "", p, ur.reactions);
                        return html`<td class="phase-col">${rxnCellHtml({ scope: "xm", rowType: "donor", cellId: u.id, phase: p, val: ur.reactions[p] ?? "", ...m, errMaps })}</td>`;
                      })}
                      <td><div class="xm-compat-cell">
                        ${badge(ur.compat === "Yes" ? "badge-ok" : (ur.compat === "No" || ur.compat === "Invalid") ? "badge-err" : "badge-warn", ur.compat === "Invalid" ? "Invalid — Review" : ur.compat)}
                        ${ur.reasons.length ? html`<span class="muted-note" style="font-size:11px;">${ur.reasons.join(" • ")}</span>` : ""}
                        ${ur.warnings.length ? html`<span class="outcome-warn" style="font-size:11px;">${ur.warnings.join(" • ")}</span>` : ""}
                      </div></td>
                      <td class="no-print" style="width:76px; text-align:center;"><button type="button" class="btn btn-danger btn-sm" data-act="removeDonor" data-id="${u.id}">Remove</button></td>
                    </tr>`;
                  })}</tbody></table></div>`}</div>
          </div>${quickGradeBar("xmQuickGradePills", "Bench Entry (Crossmatch)")}`)}`;
    },

    /* TAB 4: DAT */
    renderTabDat(res, errMaps) {
      const dr = res.datResult, d = Store.caseState.dat || makeEmptyDat(), abo = res.aboRhResult, tl = UI.getTubeLabelInfo();
      const [ovB, hCls] = dr.overallStatus === "negative" ? ["badge-ok", "is-ok"]
        : ["positive_igg", "positive_c3", "positive_both"].includes(dr.overallStatus) ? ["badge-warn", "is-pos"]
        : ["unable_to_report", "invalid", "discrepancy"].includes(dr.overallStatus) ? ["badge-err", "is-err"]
        : dr.overallStatus === "pending" ? ["badge-warn", "is-warn"] : ["badge-neutral", ""];
      const stView = (st, isPoly = false) => ({
        positive_imm: ["row-positive", badge("badge-warn", isPoly ? "Positive (Imm) — Diff DAT" : "Positive (Imm)")],
        positive_5min: ["row-positive", badge("badge-warn", isPoly ? "Positive (5 min) — Diff DAT" : "Positive (5 min)")],
        positive: ["row-positive", badge("badge-warn", "Positive (IgG)")],
        negative: ["row-neg", badge("badge-ok", "Negative (0)")],
        five_min_pending: ["row-warn", badge("badge-warn", "5-Min RT Required")],
        cc_missing: ["row-invalid-cc", badge("badge-err", "CC Required (≥ 2+)")],
        invalid_cc: ["row-invalid-cc", badge("badge-err", "Invalid (CC < 2+)")],
        invalid_grade: ["row-invalid-cc", badge("badge-err", "Invalid Grade")],
        invalid: ["row-invalid-cc", badge("badge-err", "Invalid Grade")],
        incomplete: ["row-invalid-cc", badge("badge-err", "Incomplete")],
        saline_positive: ["row-invalid-cc", badge("badge-err", "Unable to Report")],
      }[st] || ["", html`<span class="muted-note">Pending</span>`]);
      const polyV = stView(dr.polyStatus, true);
      const salV = dr.salStatus === "positive" ? ["row-invalid-cc", badge("badge-err", "POSITIVE — Unable to Report")] : stView(dr.salStatus);
      const iggV = stView(dr.iggStatus), c3V = stView(dr.c3Status);
      const datCell = (rt, cid, ph, key, val, na, pH, reason) => {
        const cls = `rxn-input ${dr.fieldErrors?.[key] ? "rxn-err" : (na && Config.NOT_TESTED_GRADES.has(lowTrim(val))) ? "rxn-na" : (!key.endsWith("Cc") && CE.isPositiveReaction(val)) ? "rxn-pos" : ""}`.trim();
        return html`<td class="phase-col">${rxnCellHtml({ scope: "dat", rowType: rt, cellId: cid, phase: ph, val: val || "", cls, placeholder: pH, naLocked: na, naReason: reason, errMaps })}</td>`;
      };
      const p5Na = dr.polyStatus === "positive_imm" || (dr.salinePositive && !dr.polyFiveMinNeeded);
      const pCcNa = dr.polyStatus === "positive_imm" || dr.polyStatus === "positive_5min" || dr.salinePositive;
      const p5Ph = dr.polyFiveMinNeeded ? "Req" : p5Na ? "N/A" : "If Imm 0", pCcPh = dr.polyCcNeeded ? "≥ 2+" : pCcNa ? "N/A" : "If 5m 0";
      const p5Reason = dr.salinePositive ? "Not applicable — Saline Control is positive" : "Not applicable — Polyspecific AHG is positive at Immediate";
      const pCcReason = dr.salinePositive ? "Not applicable — Saline Control is positive" : "Not applicable — Polyspecific AHG is positive";
      const [diC, diT] = dr.salinePositive ? ["badge-err", "Not Indicated (Saline Control Positive)"]
        : dr.diffIndicated ? (["positive_igg", "positive_c3", "positive_both"].includes(dr.overallStatus) ? ["badge-ok", `Complete — ${dr.interpretation}`] : ["badge-warn", "Required — Positive Polyspecific DAT"])
        : dr.overallStatus === "discrepancy" ? ["badge-err", dr.interpretation]
        : dr.polyStatus === "negative" ? ["badge-neutral", "Not Indicated (Poly DAT Negative)"]
        : dr.diffActive ? ["badge-blue", "Active (Manual Override)"] : ["badge-neutral", "Indicated if Poly AHG Positive"];
      const polyCallout = POLY_CALLOUTS[dr.polyStatus]?.()
        || (dr.salinePositive ? callout("err", "Saline Control Positive:",
          html`Confirm reagents and sample were added to the correct tubes and DAT procedure was followed. Repeat testing if error is suspected; otherwise report DAT Interpretation as <strong>Unable to report</strong>.`)
        : dr.diffIndicated ? callout("warn", "Positive Polyspecific DAT (Saline Control 0):",
          html`Proceed to <strong>Differential DAT</strong> (Anti-IgG and Anti-C3) below and record final DAT interpretation once Differential DAT is complete.`) : "");
      const diffCallouts = [
        dr.iggStatus === "cc_missing" && callout("warn", "Anti-IgG Negative — Check Cells Required:", html`Add 1 drop of IgG-coated Check Cells to the negative <strong>IgG</strong> tube (must be ≥ 2+).`),
        dr.iggStatus === "invalid_cc" && callout("err", "Invalid Anti-IgG (Check Cells < 2+):", "Repeat Differential DAT Anti-IgG testing."),
        dr.c3Status === "five_min_pending" && callout("info", "Anti-C3 Negative at Immediate — 5-Minute RT Incubation Required:", html`Incubate the <strong>C3</strong> tube for 5 minutes at room temperature and record under Five Minutes.`),
        dr.c3Status === "cc_missing" && callout("warn", "Anti-C3 Negative at 5 Minutes — Check Cells Required:", html`Add Check Cells to the negative <strong>C3</strong> tube (must be ≥ 2+).`),
        dr.c3Status === "invalid_cc" && callout("err", "Invalid Anti-C3 (Check Cells < 2+):", "Repeat Differential DAT Anti-C3 testing."),
        dr.overallStatus === "discrepancy" && callout("err", "DAT Discrepancy:", dr.nextStep),
      ].filter(Boolean);
      const stepLi = (st, text) => {
        const [c, s] = { done: ["is-done", "✓"], next: ["is-next", "!"], err: ["is-err", "✕"], skip: ["is-skip", "-"] }[st] || ["", "•"];
        return html`<li><span class="dat-step-dot ${c}" aria-hidden="true">${s}</span><span>${text}</span></li>`;
      };
      const immDone = dr.hasAnyPoly && !["awaiting", "incomplete", "invalid_grade"].includes(dr.polyStatus);
      const s1 = !dr.hasAnyPoly ? "todo" : (dr.polyStatus === "incomplete" || dr.polyStatus === "invalid_grade" || dr.salinePositive) ? "err" : "done";
      const s2 = p5Na ? "skip" : dr.polyStatus === "five_min_pending" ? "next" : dr.polyFiveMinNeeded ? (dr.polyStatus === "incomplete" || dr.salinePositive ? "err" : "done") : "todo";
      const s3 = dr.polyStatus === "negative" ? "done" : dr.polyStatus === "cc_missing" ? "next" : dr.polyStatus === "invalid_cc" ? "err" : (dr.diffIndicated || dr.salinePositive) ? "skip" : "todo";
      const s4 = !dr.diffActive ? (dr.polyStatus === "negative" || dr.salinePositive ? "skip" : "todo") : ["positive", "negative"].includes(dr.iggStatus) ? "done" : ["invalid_cc", "invalid"].includes(dr.iggStatus) ? "err" : "next";
      const s5 = !dr.diffActive ? (dr.polyStatus === "negative" || dr.salinePositive ? "skip" : "todo") : ["positive_imm", "positive_5min", "negative"].includes(dr.c3Status) ? "done" : ["invalid_cc", "invalid"].includes(dr.c3Status) ? "err" : "next";
      const fin = ["negative", "positive_igg", "positive_c3", "positive_both", "unable_to_report"].includes(dr.overallStatus);
      const diffIndicatedCls = dr.diffIndicated && !["positive_igg", "positive_c3", "positive_both"].includes(dr.overallStatus) ? "dat-card-indicated" : "";
      const diffInvalidCls = ["invalid_cc", "invalid"].includes(dr.iggStatus) || ["invalid_cc", "invalid"].includes(dr.c3Status) || dr.overallStatus === "discrepancy" ? "dat-card-invalid" : "";
      const diffCls = `${diffIndicatedCls} ${diffInvalidCls}`.trim();
      const diffTitle = dr.diffIndicated ? "Automatically enabled because Polyspecific DAT is positive" : "Manually perform Differential DAT";
      const c3CcNa = dr.c3Status === "positive_imm" || dr.c3Status === "positive_5min";
      const c3Step = s5 === "skip" ? "Not indicated" : ({
        positive_imm: "Positive (Imm)", positive_5min: "Positive (5 min)", negative: "Negative (5 min, CC ≥ 2+)",
        five_min_pending: "Incubate C3 tube 5 min RT", cc_missing: "Add CC to negative C3 tube", invalid_cc: "CC < 2+ — repeat Anti-C3",
      }[dr.c3Status] || "Pending");
      const iggStep = s4 === "skip" ? "Not indicated" : ({ positive: "Positive", negative: "Negative (CC ≥ 2+)", cc_missing: "Add CC to negative IgG tube", invalid_cc: "CC < 2+ — repeat Anti-IgG" }[dr.iggStatus] || "Pending");

      return html`
        ${card(html`<span>Direct Antiglobulin Test (DAT) — Polyspecific AHG &amp; Saline Control</span>${badge("badge-neutral", Config.SPECIMEN_TYPES[abo.specimenType] || "Adult Patient")}`,
          html`<div class="flex-row">${badge(ovB, dr.hasAnyEntry ? `DAT: ${dr.interpretation}` : "Awaiting DAT Reactions")}<button type="button" class="btn btn-sm no-print" data-act="clearDat"${dr.hasAnyEntry ? "" : raw(" disabled")}>Clear DAT</button></div>`,
          html`<div class="method-ref-strip">
            <span><strong>Tube Method:</strong> 3-5% EDTA RBC suspension (closer to 5%) &bull; 1 drop cells/tube &bull; Wash 4&times; &bull; 2 drops Poly AHG / 2 drops Saline &bull; Spin 20 s &bull; Read macro &amp; confirm negatives micro (incl. saline control even if poly is positive)</span>
            <span class="mono-bold" style="font-size:11.5px; color:var(--primary);">${tl.isDonor ? "Tubes (last 3 digits)" : "Tubes"}: ${tl.tubePrefix} poly, ${tl.tubePrefix} sal &bull; Diff: ${tl.tubePrefix} IgG, ${tl.tubePrefix} C3</span>
          </div>
          <div class="card-body">
            ${CE.isCellValidPositive(res.acReactions)
              ? html`<div id="datAcNotice">${callout(
                  "info",
                  `Positive Autocontrol Detected in Antibody Investigation (${Utils.formatPhaseReactions(res.panelPhases, res.acReactions)}):`,
                  html`Direct Antiglobulin Test (DAT) is clinically indicated to investigate <em>in vivo</em> red cell sensitization.`
                )}</div>`
              : ""}
            <div class="ts-table-wrap"><table class="clin-table dat-table">
              <thead><tr><th>Reagent / Tube</th><th class="phase-col">Immediate</th><th class="phase-col">Five Minutes (RT)</th><th class="phase-col">Check Cells (CC)</th><th>Tube Status</th></tr></thead>
              <tbody>
                <tr class="${polyV[0]}">
                  <td><strong>Polyspecific AHG</strong> <span class="tube-hint">${tl.tubePrefix} poly</span><span class="dat-reagent-sub">Anti-IgG + Anti-C3 (2 drops)</span></td>
                  ${datCell("poly", "POLY", "imm", "polyImm", d.poly?.imm, false, dr.fieldErrors?.polyImm && !String(d.poly?.imm || "").trim() ? "Req" : "·")}
                  ${datCell("poly", "POLY", "fiveMin", "polyFiveMin", d.poly?.fiveMin, p5Na, p5Ph, p5Reason)}
                  ${datCell("poly", "POLY", "cc", "polyCc", d.poly?.cc, pCcNa, pCcPh, pCcReason)}<td>${polyV[1]}</td>
                </tr>
                <tr class="${salV[0]}">
                  <td><strong>Saline Control</strong> <span class="tube-hint">${tl.tubePrefix} sal</span><span class="dat-reagent-sub">0.9% Saline (2 drops, parallel control — confirm micro if neg)</span></td>
                  ${datCell("saline", "SAL", "imm", "salImm", d.saline?.imm, false, dr.fieldErrors?.salImm && !String(d.saline?.imm || "").trim() ? "Req" : "·")}
                  ${datCell("saline", "SAL", "fiveMin", "salFiveMin", d.saline?.fiveMin, p5Na, p5Ph, p5Reason)}
                  <td class="phase-col"><span class="na-cell">N/A</span></td><td>${salV[1]}</td>
                </tr>
              </tbody></table></div>${polyCallout}
          </div>`)}

        ${card(html`<label class="weakd-toggle-label"><input type="checkbox" id="chkPerformDiffDat" data-bind="datDiff" title="${diffTitle}"${dr.diffActive ? raw(" checked") : ""}${dr.diffIndicated ? raw(" disabled") : ""} />
            <span>Differential DAT (Monospecific Anti-IgG &amp; Anti-C3)</span></label>${badge(diC, diT)}`,
          html`<span class="muted-note">1 drop 3-5% cells &bull; Wash 4&times; &bull; 2 drops Anti-IgG / Anti-C3 &bull; Spin 20 s &bull; Anti-IgG neg → CC ≥ 2+ &bull; Anti-C3 neg → 5 min RT &amp; CC ≥ 2+</span>`,
          html`${dr.diffActive ? html`<div class="card-body"><div class="ts-table-wrap"><table class="clin-table dat-table">
            <thead><tr><th>Monospecific Reagent / Tube</th><th class="phase-col">Immediate</th><th class="phase-col">Five Minutes (RT)</th><th class="phase-col">Check Cells (CC)</th><th>Tube Status</th></tr></thead>
            <tbody>
              <tr class="${iggV[0]}">
                <td><strong>Monospecific Anti-IgG</strong> <span class="tube-hint">${tl.tubePrefix} IgG</span><span class="dat-reagent-sub">2 drops Anti-IgG (add CC ≥ 2+ if negative)</span></td>
                ${datCell("igg", "IGG", "imm", "iggImm", d.igg?.imm, false, dr.fieldErrors?.iggImm && !String(d.igg?.imm || "").trim() ? "Req" : "·")}
                <td class="phase-col"><span class="na-cell">N/A</span></td>
                ${datCell("igg", "IGG", "cc", "iggCc", d.igg?.cc, dr.iggStatus === "positive", dr.iggCcNeeded ? "≥ 2+" : dr.iggStatus === "positive" ? "N/A" : "If Imm 0", "Not applicable — Anti-IgG is positive")}<td>${iggV[1]}</td>
              </tr>
              <tr class="${c3V[0]}">
                <td><strong>Monospecific Anti-C3</strong> <span class="tube-hint">${tl.tubePrefix} C3</span><span class="dat-reagent-sub">2 drops Anti-C3 AHG (5 min RT &amp; CC ≥ 2+ if negative)</span></td>
                ${datCell("c3", "C3", "imm", "c3Imm", d.c3?.imm, false, dr.fieldErrors?.c3Imm && !String(d.c3?.imm || "").trim() ? "Req" : "·")}
                ${datCell("c3", "C3", "fiveMin", "c3FiveMin", d.c3?.fiveMin, dr.c3Status === "positive_imm", dr.c3FiveMinNeeded ? "Req" : dr.c3Status === "positive_imm" ? "N/A" : "If Imm 0", "Not applicable — Anti-C3 is positive at Immediate")}
                ${datCell("c3", "C3", "cc", "c3Cc", d.c3?.cc, c3CcNa, dr.c3CcNeeded ? "≥ 2+" : c3CcNa ? "N/A" : "If 5m 0", "Not applicable — Anti-C3 is positive")}<td>${c3V[1]}</td>
              </tr>
            </tbody></table></div>${diffCallouts}</div>` : ""}${quickGradeBar("datQuickGradePills", "Bench Entry (DAT)")}`,
          { cls: diffCls, attrs: "data-diff-dat-card" })}

        ${card(html`<span>DAT Interpretation &amp; Clinical Summary</span>`, badge(ovB, dr.interpretation),
          html`<div class="card-body"><div class="results-grid">
            <div class="result-box"><div class="result-box-label">DAT Interpretation</div><div class="dat-hero ${hCls}">${dr.interpretation}</div>
              <div class="muted-note">${dr.nextStep}</div><div>${badge(ovB, fin ? "Ready to Report" : dr.hasAnyEntry ? "Action Required" : "Awaiting Entry")}</div></div>
            <div class="result-box"><div class="result-box-label">SOP Workflow Progress</div><ul class="dat-checklist">
              ${stepLi(s1, html`<strong>Immediate Poly &amp; Saline Control:</strong> ${immDone ? (dr.salinePositive ? "Saline Control positive" : dr.polyStatus === "positive_imm" ? "Poly positive, Saline 0" : "Both negative (0)") : "Enter Immediate results"}`)}
              ${stepLi(s2, html`<strong>5-Min RT Incubation (Poly &amp; Saline):</strong> ${s2 === "skip" ? "Not required"
                : s2 === "next" ? "Incubate both tubes 5 min RT"
                : s2 === "done" ? (dr.polyStatus === "positive_5min" ? "Poly positive at 5 min" : "Both negative at 5 min") : "If Imm both 0"}`)}
              ${stepLi(s3, html`<strong>Poly Check Cells (≥ 2+):</strong> ${s3 === "skip" ? "Not required" : s3 === "done" ? "Valid (≥ 2+)" : s3 === "err" ? "Invalid (< 2+) — repeat" : s3 === "next" ? "Add CC to negative Poly tube" : "If Poly 0 at 5 min"}`)}
              ${stepLi(s4, html`<strong>Differential Anti-IgG (+ CC if neg):</strong> ${iggStep}`)}
              ${stepLi(s5, html`<strong>Differential Anti-C3 (+ 5 min &amp; CC if neg):</strong> ${c3Step}`)}
            </ul></div>
            <div class="result-box"><div class="result-box-label">Clinical Indications &amp; SOP Notes</div><div class="ts-inherit-kv">
              <div><strong>Indications:</strong> Hemolytic disease of the newborn (HDN), Autoimmune hemolytic anemia (AIHA), Transfusion reactions, Drug-induced sensitization.</div>
              <div style="margin-top:0.35rem;"><strong>Reading Reminders:</strong>
                Read promptly after centrifugation (delay can dissociate bound IgG and neutralize AHG).
                If cell button is too small after washing, repeat with a ~5% suspension.
                Confirm all negative reactions microscopically (including Saline Control even when Poly is macroscopically positive).</div>
            </div></div>
          </div></div>`)}`;
    },

    /* TAB 5: SETTINGS, RULE BUILDER & ANTIGRAM LIBRARY */
    getOrMaterializeDraftRule(st, sk) {
      if (st === "category") {
        const cat = Config.RULE_CATEGORIES.find(c => c.id === sk);
        return !cat ? null : Utils.deepClone(cat.isGlobalCategory ? Store.settingsUi.draft.globalDosageRule : CE.getEffectiveRule(cat.antigens[0], Store.settingsUi.draft).rule);
      }
      return st === "antigen" ? Utils.deepClone(CE.getEffectiveRule(sk, Store.settingsUi.draft).rule) : null;
    },
    setDraftAntigenOverride(ag, rawRule) {
      const clean = CE.normalizeRuleSpec(rawRule, ag), defInfo = CE.getDefaultRuleForAntigen(ag, Store.settingsUi.draft);
      if (!defInfo.inheritsGlobal && CE.rulesEqual(clean, defInfo.rule)) delete Store.settingsUi.draft.antigenOverrides[ag];
      else Store.settingsUi.draft.antigenOverrides[ag] = clean;
    },
    applyDraftRule(st, sk, rawRule) {
      if (st === "category") {
        const cat = Config.RULE_CATEGORIES.find(c => c.id === sk); if (!cat) return;
        if (cat.isGlobalCategory) Store.settingsUi.draft.globalDosageRule = CE.normalizeRuleSpec(rawRule, null);
        else cat.antigens.forEach(ag => { UI.setDraftAntigenOverride(ag, rawRule); });
      } else if (st === "antigen") UI.setDraftAntigenOverride(sk, rawRule);
      Store.settingsUi.dirty = !Storage.areSettingsEqual(Store.settings, Store.settingsUi.draft);
    },
    buildRuleBuilderHtml(rule, sT, sK, allowAllelic, prefix = "") {
      const pws = rule.pathways || [[{ count: 1, type: "any" }]];
      const typeOpts = allowAllelic ? [["homo", "Homozygous (X)"], ["hetero", "Heterozygous (/)"], ["any", "Any Cell (X or /)"]] : [["any", "Any Cell (non-allelic)"]];
      const rem = CE.getRemainingExclusionInfo({ ruleObj: rule, homoCells: [], heteroCells: [], excluded: false });
      return html`<div class="rule-builder">
        ${pws.map((pw, pi) => html`${pi ? html`<div class="pathway-or-divider">OR</div>` : ""}<div class="pathway-card">
          <div class="pathway-header"><span>Pathway ${pi + 1}${pw.length > 1 ? " (All clauses must be met)" : ""}</span>
            <div class="flex-row">
              <button type="button" class="btn btn-sm" data-act="rb" data-rb="add-clause" data-scope="${sT}" data-key="${sK}" data-pw="${pi}">+ AND</button>
              ${pws.length > 1 ? html`<button type="button" class="btn btn-sm btn-danger" data-act="rb" data-rb="remove-pathway" data-scope="${sT}" data-key="${sK}" data-pw="${pi}">Remove Pathway</button>` : ""}
            </div></div>
          <div class="clause-list">${pw.map((cl, ci) => html`<div class="clause-row">
            ${ci ? html`<span class="clause-and-pill">AND</span>` : ""}
            <input type="number" class="rb-count" min="1" max="20" value="${cl.count}" data-bind="rbCount:${sT}:${sK}:${pi}:${ci}" />
            <select class="rb-type" data-bind="rbType:${sT}:${sK}:${pi}:${ci}">${selectOpts(typeOpts, cl.type)}</select>
            ${pw.length > 1 ? html`<button type="button" class="btn btn-sm btn-danger" data-act="rb" data-rb="remove-clause" data-scope="${sT}" data-key="${sK}" data-pw="${pi}" data-cl="${ci}">✕</button>` : ""}
          </div>`)}</div>
        </div>`)}
        <div class="rb-footer">
          <div class="flex-row">
            <button type="button" class="btn btn-sm" data-act="rb" data-rb="add-pathway" data-scope="${sT}" data-key="${sK}">+ OR Pathway</button>
            <label class="rb-lowfreq-label"><input type="checkbox" class="rb-lowfreq" data-bind="rbLowFreq:${sT}:${sK}"${rule.lowFreq ? raw(" checked") : ""} />Low-Frequency (■)</label>
          </div>
          <div class="muted-note">${prefix ? html`<strong>${prefix}</strong> ` : ""}<strong>Rule:</strong> ${CE.describeRule(rule)}${rem.short ? html` &bull; <strong>Initial "Still Needed":</strong> ${rem.short}` : ""}</div>
        </div>
      </div>`;
    },
    buildEditorHtml(draft, isInline) {
      const ags = draft.antigens, cyc = Store.libraryUi.editorClickCycle, errs = Store.libraryUi.editorErrors || [];
      return html`
        <div class="card-header">
          <div class="card-title">${isInline ? `Edit Antigram Lot — ${draft.name || "Untitled"} (${draft.lotNumber || "No Lot #"})` : "Create New Antigram Lot"}</div>
          <div class="flex-row">
            <label class="flex-row" style="font-size:12.5px; font-weight:600; cursor:pointer;"><input type="checkbox" data-bind="edClickCycle"${cyc ? raw(" checked") : ""} /> Click-to-Cycle Mode (0 → + → /)</label>
            <button type="button" class="btn btn-sm" data-act="edCancel">Close</button>
          </div>
        </div>
        <div class="card-body stack-md">
          <div class="form-grid">
            ${field("Reagent Name", html`<input type="text" data-bind="edMeta:name" placeholder="e.g., 0.8% Panel A - Set 01" value="${draft.name}" />`)}
            ${field("Type", html`<select data-bind="edMeta:type">${selectOpts(["Panel", "Screen", "Selected Cells"].map(x => [x, x]), draft.type)}</select>`)}
            ${field("Concentration", html`<select data-bind="edMeta:concentration">${selectOpts(["0.8%", "3-5%"].map(x => [x, x]), draft.concentration)}</select>`)}
            ${field("Lot Number", html`<input type="text" data-bind="edMeta:lotNumber" placeholder="e.g., 8PA2701" value="${draft.lotNumber}" />`)}
            ${field("Expiration Date", html`<input type="date" data-bind="edMeta:expDate" value="${draft.expDate || ""}" />`)}
            ${field("Cell Rows (1-30)", html`<input type="number" min="1" max="30" data-bind="edRowCount" value="${draft.cells.length}" />`)}
          </div>
          <div class="flex-between">
            <div class="flex-row" style="font-size:12.5px;"><strong>Optional Low-Freq Columns:</strong>
              ${["Dia", "Wra", "Cob"].map(ag => html`<label style="cursor:pointer;"><input type="checkbox" data-bind="edExtraAg:${ag}"${ags.includes(ag) ? raw(" checked") : ""} /> ${UI.formatAntigenHtml(ag)}</label>`)}</div>
            <div class="flex-row"><button type="button" class="btn btn-sm" data-act="edAddRow">+ Add Cell Row</button><button type="button" class="btn btn-sm" data-act="edRemRow">- Remove Last Row</button></div>
          </div>
          <div class="muted-note"><strong>Keyboard Navigation:</strong> Use <kbd>↑</kbd> <kbd>↓</kbd> <kbd>←</kbd> <kbd>→</kbd> to move between cells &amp; antigens, <kbd>Enter</kbd> to move down${cyc ? raw(" (or <kbd>Space</kbd>/<kbd>Enter</kbd> to cycle antigen values)") : ""}.</div>
          ${errs.length ? html`<div class="ed-validation-box"><div class="validation-bar has-errors no-margin"><div class="validation-list">${errs.map(e => html`<div class="val-item ERROR"><strong>${e.location}:</strong> ${e.message}</div>`)}</div></div></div>` : ""}
          <div class="antigram-scroll antigram-scroll-framed" data-k="scroll:ed:${isInline ? draft.id : "new"}"><table class="antigram editor-matrix" style="--ag-count: ${ags.length}; --rxn-count: 0;">${antigramColgroupHtml(ags.length, 0)}
            <thead>
              <tr class="row-systems"><th colspan="3" class="meta-head">Cell Info</th>${UI.buildSystemHeaderCells(ags)}</tr>
              <tr class="row-antigens"><th class="col-cell">Cell</th><th class="col-rh">Rh-hr</th><th class="col-donor">Donor #</th>${ags.map(ag => html`<th class="${Config.ENZYME_SHADED.has(ag) ? "enzyme-col" : ""}">${UI.formatAntigenHtml(ag)}</th>`)}</tr>
            </thead>
            <tbody>${draft.cells.map((c, r) => html`<tr data-k="er:${r}">
              <td class="col-cell"><input type="text" data-bind="edCell:${r}:cellId" data-row="${r}" data-col="0" value="${c.cellId}" /></td>
              <td class="col-rh"><input type="text" data-bind="edCell:${r}:rh" data-row="${r}" data-col="1" value="${c.rh}" placeholder="R1R1" /></td>
              <td class="col-donor"><input type="text" data-bind="edCell:${r}:donor" data-row="${r}" data-col="2" value="${c.donor}" placeholder="Donor" /></td>
              ${ags.map((ag, a) => {
                const v = c.antigens[ag] ?? "0";
                return html`<td class="ag-cell${Config.ENZYME_SHADED.has(ag) ? " enzyme-col" : ""}${cyc ? " cycle-active" : ""}"${cyc ? html` tabindex="0" data-row="${r}" data-col="${3 + a}" data-act="edCycle" data-ag="${ag}"` : ""}>
                  ${cyc ? html`<span>${v}</span>` : html`<input type="text" data-bind="edAg:${r}:${ag}" data-row="${r}" data-col="${3 + a}" value="${v}" />`}</td>`;
              })}
            </tr>`)}</tbody>
          </table></div>
          <div class="flex-row" style="justify-content:flex-end;"><button type="button" class="btn" data-act="edCancel">Cancel</button><button type="button" class="btn btn-primary" data-act="edSave">Validate &amp; Save Antigram Lot</button></div>
        </div>`;
    },
    renderTabSettings() {
      const d = Store.settingsUi.draft, def = Config.buildDefaultSettings(), gb = d.globalDosageRule, gbDesc = CE.describeRule(gb);
      const customCnt = Object.keys(d.antigenOverrides || {}).length, isGbDef = CE.rulesEqual(gb, def.globalDosageRule);
      const allDef = customCnt === 0 && isGbDef && d.stopMarkingWhenExcluded === def.stopMarkingWhenExcluded;
      const presetOpts = (allow, sel = null) => Config.RULE_PRESETS.filter(p => !p.requiresAllele || allow)
        .map(p => html`<option value="${p.key}"${sel === p.key ? raw(" selected") : ""}>${p.label}</option>`);
      const sCard = (key, title, sub, badges, body) => {
        const open = Store.settingsUi.expandedSections.has(key);
        return html`<div class="card${open ? "" : " is-collapsed"}">
          <div class="card-header settings-section-header" data-act="toggleSec" data-sec="${key}" role="button" tabindex="0" aria-expanded="${String(open)}">
            <div class="card-title"><span class="sys-chevron">${open ? "▾" : "▸"}</span><span>${title}</span>${badges}</div><span class="muted-note">${sub}</span>
          </div>${open ? body : ""}
        </div>`;
      };
      const cats = Config.RULE_CATEGORIES.map(cat => {
        const effs = cat.antigens.map(ag => CE.getEffectiveRule(ag, d)), base = cat.isGlobalCategory ? gb : effs[0].rule;
        const same = effs.every(e => CE.rulesEqual(e.rule, base) && (cat.isGlobalCategory ? e.inheritsGlobal : e.inheritsGlobal === effs[0].inheritsGlobal));
        const modN = effs.filter(e => e.isModified).length, isMod = modN > 0 || (cat.isGlobalCategory && !isGbDef);
        const pKey = cat.isGlobalCategory ? CE.matchRulePresetKey(gb, false, "K") : same ? CE.matchRulePresetKey(base, effs[0].inheritsGlobal, cat.requiresAllele ? "K" : "f") : "mixed";
        const [bC, bT] = cat.isGlobalCategory && modN > 0 ? ["badge-warn", `${gbDesc} (${modN} custom)`] : same ? [isMod ? "badge-blue" : "badge-neutral", CE.describeRule(base)] : ["badge-warn", `Mixed (${modN} custom)`];
        const exp = Store.settingsUi.expandedCategories.has(cat.id);
        return html`<div class="category-card${isMod ? " is-modified" : ""}">
          <div class="flex-between"><strong>${cat.name}</strong>${badge(bC, bT)}</div>
          <div class="muted-note">${cat.description}</div>
          <div class="muted-note"><strong>Antigens:</strong> ${cat.antigens.map((a, i) => html`${i ? ", " : ""}${UI.formatAntigenHtml(a)}`)}</div>
          <div class="flex-row" style="margin-top:0.15rem;">
            <select data-bind="catPreset:${cat.id}">
              ${pKey === "mixed" ? html`<option value="mixed" selected disabled>Mixed Rules…</option>` : pKey === "custom" ? html`<option value="custom" selected disabled>Custom Composable Rule</option>` : ""}
              ${!cat.isGlobalCategory && cat.requiresAllele ? html`<option value="follow_global"${pKey === "follow_global" ? raw(" selected") : ""}>Follow Global Dosage Rule (${gbDesc})</option>` : ""}
              ${presetOpts(cat.requiresAllele, pKey)}<option value="__reset__">↺ Reset Group to SOP Default</option>
            </select>
            <button type="button" class="btn btn-sm${exp ? " btn-primary" : ""}" data-act="toggleCat" data-id="${cat.id}">${exp ? "Hide Builder" : "Customize Group"}</button>
          </div>${exp ? UI.buildRuleBuilderHtml(base, "category", cat.id, cat.requiresAllele, "Applies to group:") : ""}
        </div>`;
      });
      const q = Store.settingsUi.filterText.trim().toLowerCase(); let vis = 0;
      const systems = Config.SYSTEM_GROUPS.map(sys => {
        const vAgs = sys.antigens.filter(ag => (!Store.settingsUi.modifiedOnly || CE.getEffectiveRule(ag, d).isModified) && (!q || ag.toLowerCase().includes(q) || sys.name.toLowerCase().includes(q)));
        if (!vAgs.length) return ""; vis += vAgs.length;
        const exp = Store.settingsUi.expandedSystems.has(sys.name), mN = sys.antigens.filter(ag => CE.getEffectiveRule(ag, d).isModified).length, hasA = sys.antigens.some(CE.supportsHomozygosity);
        return html`<div class="system-group-box${exp ? "" : " is-collapsed"}">
          <div class="system-group-header" data-act="toggleSys" data-sys="${sys.name}" role="button" tabindex="0" aria-expanded="${String(exp)}">
            <div class="flex-row"><span class="sys-chevron">${exp ? "▾" : "▸"}</span><span class="system-pill">${sys.name}</span>
              <span class="muted-note">${sys.antigens.map((a, i) => html`${i ? ", " : ""}${UI.formatAntigenHtml(a)}`)}</span>${mN ? badge("badge-blue", `${mN} Custom`) : ""}</div>
            <select data-bind="sysQuick:${sys.name}"><option value="" selected>Set ${sys.name} system…</option>
              ${hasA ? html`<option value="follow_global">Follow Global (allelic antigens)</option>` : ""}${presetOpts(hasA)}<option value="__reset__">↺ Reset ${sys.name} to Default</option></select>
          </div>
          ${exp ? html`<div>${vAgs.map(ag => {
            const eff = CE.getEffectiveRule(ag, d), allow = CE.supportsHomozygosity(ag), agExp = Store.settingsUi.expandedAntigens.has(ag), pKey = CE.matchRulePresetKey(eff.rule, eff.inheritsGlobal, ag);
            return html`<div class="antigen-rule-row${eff.isModified ? " is-modified" : ""}"><div class="antigen-rule-main">
              <div class="ag-id-cluster"><span class="ag-name-chip${Config.ENZYME_SHADED.has(ag) ? " enzyme" : ""}"><span>${UI.formatAntigenHtml(ag)}</span></span>
                <div class="stack-sm" style="gap:0.1rem;">
                  <div class="flex-row" style="gap:0.3rem;">${badge(eff.isModified ? "badge-blue" : "badge-neutral", eff.isModified ? "Custom" : eff.inheritsGlobal ? "Global" : "Default")}<span class="muted-note" style="font-size:11px;">${allow ? "Allelic" : "Non-allelic"}</span></div>
                  <span class="muted-note" style="font-size:11.5px; color:var(--text-main); font-weight:600;">${CE.describeRule(eff.rule)}</span>
                </div></div>
              <div class="ag-rule-controls">
                <select data-bind="agPreset:${ag}">${pKey === "custom" ? html`<option value="custom" selected disabled>Custom Rule</option>` : ""}
                  ${allow ? html`<option value="follow_global"${pKey === "follow_global" ? raw(" selected") : ""}>Follow Global (${gbDesc})</option>` : ""}${presetOpts(allow, pKey)}</select>
                <button type="button" class="btn btn-sm${agExp ? " btn-primary" : ""}" data-act="toggleAg" data-ag="${ag}">${agExp ? "Hide Builder" : "Edit Rule"}</button>
                <button type="button" class="btn btn-sm" data-act="resetAg" data-ag="${ag}"${eff.isModified ? "" : raw(" disabled")}>↺</button>
              </div></div>${agExp ? UI.buildRuleBuilderHtml(eff.rule, "antigen", ag, allow) : ""}</div>`;
          })}</div>` : ""}
        </div>`;
      });

      const lu = Store.libraryUi, ls = lu.search.trim().toLowerCase(), tOrd = { Panel: 1, Screen: 2, "Selected Cells": 3 }, mul = lu.libSort.dir === "asc" ? 1 : -1;
      const cmp = (a, b) => (a || "").localeCompare(b || "", undefined, { numeric: true, sensitivity: "base" });
      const filtered = Store.library.filter(l => (!ls || (l.name || "").toLowerCase().includes(ls) || (l.lotNumber || "").toLowerCase().includes(ls))
        && (lu.typeFilter === "ALL" || l.type === lu.typeFilter) && (lu.concFilter === "ALL" || l.concentration === lu.concFilter)).sort((a, b) => {
        const k = lu.libSort.key;
        if (k === "expDate") return (!a.expDate && !b.expDate) ? 0 : !a.expDate ? 1 : !b.expDate ? -1 : a.expDate.localeCompare(b.expDate) * mul;
        const c = k === "name" ? cmp(a.name, b.name) : k === "type" ? (tOrd[a.type] || 99) - (tOrd[b.type] || 99)
          : k === "concentration" ? a.concentration.localeCompare(b.concentration, undefined, { numeric: true })
          : k === "lotNumber" ? cmp(a.lotNumber, b.lotNumber) : (a.cells?.length || 0) - (b.cells?.length || 0);
        return c !== 0 ? c * mul : cmp(a.name, b.name);
      });
      const libOpen = Store.settingsUi.expandedSections.has("library"), edDraft = lu.editorDraft, edId = lu.editingLotId;
      const sortTh = (k, lbl) => html`<th class="sortable${lu.libSort.key === k ? " sort-active" : ""}" data-act="libSort" data-key="${k}">${lbl}<span class="sort-indicator">${lu.libSort.key === k ? (lu.libSort.dir === "asc" ? "▲" : "▼") : "⇅"}</span></th>`;
      const savedDef = Storage.areSettingsEqual(Store.settings, def);
      const countBy = (t) => Store.library.filter(l => l.type === t).length;
      const libBadges = html`${badge("badge-blue", `${Store.library.length} Lot${Store.library.length === 1 ? "" : "s"}`)}
        ${badge("badge-neutral", `${countBy("Panel")} Panels • ${countBy("Screen")} Screens • ${countBy("Selected Cells")} Selected`)}
        ${edDraft && lu.editorDirty ? badge("badge-warn", "Unsaved Lot Edit") : ""}`;

      return html`
        <div class="settings-group">
          <div class="settings-group-heading">Clinical Policy — Antibody Exclusion &amp; Antigram Marking</div>
          <div class="settings-action-bar${Store.settingsUi.dirty ? " is-dirty" : ""}">
            <div class="flex-row"><strong>Exclusion &amp; Marking Policy</strong>
              ${badge(Store.settingsUi.dirty ? "badge-warn" : "badge-ok", Store.settingsUi.dirty ? "Unsaved Changes" : "Saved & Active")}
              ${badge("badge-blue", `Global: ${gbDesc}`)}${badge(customCnt ? "badge-blue" : "badge-neutral", `${customCnt} Custom Override${customCnt === 1 ? "" : "s"}`)}</div>
            <div class="flex-row">
              <button type="button" class="btn btn-danger btn-sm" data-act="resetSettings"${allDef ? raw(" disabled") : ""}>Reset All to SOP Defaults</button>
              <button type="button" class="btn btn-sm" data-act="discardSettings"${Store.settingsUi.dirty ? "" : raw(" disabled")}>Discard</button>
              <button type="button" class="btn btn-primary btn-sm" data-act="saveSettings"${Store.settingsUi.dirty ? "" : raw(" disabled")}>Save &amp; Apply</button>
            </div>
          </div>
          ${sCard("exclusion", "Exclusion Criteria", "Group defaults and individual per-antigen overrides",
            html`${badge("badge-blue", `Global: ${gbDesc}`)}${customCnt ? badge("badge-blue", `${customCnt} Custom`) : ""}`,
            html`<div class="card-body stack-md">
              <div class="stack-sm"><div class="settings-subsection-header"><span class="settings-subsection-title">Group Exclusion Criteria</span>
                <span class="muted-note">Clauses inside a pathway use <strong>AND</strong>; additional pathways create <strong>OR</strong> alternatives.</span></div>
                <div class="category-grid">${cats}</div></div>
              <hr class="settings-section-divider" />
              <div class="stack-sm"><div class="settings-subsection-header"><span class="settings-subsection-title">Per-Antigen Exclusion Criteria</span>
                <div class="flex-row">
                  <button type="button" class="btn btn-sm" data-act="expandAllSys">Expand All</button>
                  <button type="button" class="btn btn-sm" data-act="collapseAllSys">Collapse All</button>
                  <input type="text" id="settingsAgSearch" data-bind="settingsFilter" placeholder="Filter antigen or system…" value="${Store.settingsUi.filterText}"
                    style="padding:0.35rem 0.6rem; border:1px solid var(--border-med); border-radius:var(--radius-sm); font-size:12.5px; min-width:190px;" />
                  <label class="flex-row" style="font-size:12.5px; font-weight:600; cursor:pointer;">
                    <input type="checkbox" data-bind="settingsModOnly"${Store.settingsUi.modifiedOnly ? raw(" checked") : ""} /><span>Modified Only (${customCnt})</span></label>
                </div></div>
                <div class="settings-override-callout"><strong>Precedence:</strong> Individual rules configured here override the broader <strong>Group Exclusion Criteria</strong> in the subsection above. Resetting an antigen (<strong>↺</strong>) returns it to its group or SOP default.</div>
                ${vis === 0 ? html`<div class="empty-state">No antigens match your current filter${Store.settingsUi.modifiedOnly ? " (0 modified overrides)" : ""}.</div>` : html`<div>${systems}</div>`}
              </div></div>`)}
          ${sCard("marking", "Antigram Zygosity Marking Behavior", "Controls blue / and X zygosity overlays on non-reacting cells",
            badge("badge-neutral", d.stopMarkingWhenExcluded ? "Stop When Excluded" : "Mark All Negative"),
            html`<div class="card-body"><div class="marking-grid">
              <label class="radio-card" style="background:#fff;"><input type="radio" name="setTabMarking" data-bind="marking" value="stop"${d.stopMarkingWhenExcluded ? raw(" checked") : ""} />
                <div><strong>Stop Marking Once Excluded</strong><div class="muted-note">Marks only non-reacting cells that can contribute toward an antibody's exclusion criteria. Once excluded, keeps marks only on the cells that contributed to the exclusion and leaves all other negative cells unmarked.</div></div></label>
              <label class="radio-card" style="background:#fff;"><input type="radio" name="setTabMarking" data-bind="marking" value="all"${!d.stopMarkingWhenExcluded ? raw(" checked") : ""} />
                <div><strong>Mark All Negative Cells</strong><div class="muted-note">Displays / and X zygosity marks on every non-reacting cell across the entire antigram.</div></div></label>
            </div></div>`)}
        </div>
        <div class="settings-group">
          <div class="settings-group-heading">Reagent Library — Antigram Lots</div>
          ${sCard("library", "Antigram Library (Panels, Screens & Selected Cells)", "Search, edit, import & export reagent lots (changes save immediately)", libBadges,
            html`<div id="librarySectionBody">
              <div class="sub-toolbar">
                <div class="flex-row">
                  <button type="button" class="btn btn-primary btn-sm" data-act="newLot">+ New Antigram</button>
                  <button type="button" class="btn btn-sm" data-act="importLot">Import Lot (CSV / JSON)</button>
                  <button type="button" class="btn btn-sm" data-act="reloadLib">Reload Library Folder</button>
                </div>
                <div class="muted-note">Showing ${filtered.length} of ${Store.library.length} saved lot(s)</div>
              </div>
              <div class="card-body">
                <div class="library-toolbar"><div class="library-filters">
                  <input type="text" id="libSearch" data-bind="libSearch" placeholder="Search by reagent name or lot #..." value="${lu.search}" />
                  <select id="libTypeFilter" data-bind="libType">${selectOpts([["ALL", "All Types"], ["Panel", "Panel"], ["Screen", "Screen"], ["Selected Cells", "Selected Cells"]], lu.typeFilter)}</select>
                  <select id="libConcFilter" data-bind="libConc">${selectOpts([["ALL", "All Concentrations"], ["0.8%", "0.8%"], ["3-5%", "3-5%"]], lu.concFilter)}</select>
                </div></div>
                ${edId && edDraft && !filtered.some(l => l.id === edId) ? html`<div class="lib-filter-banner">
                  <span>You are currently editing <strong>${edDraft.name || "Untitled"}</strong> (Lot ${edDraft.lotNumber || "—"}), which is hidden by your active filters.</span>
                  <div class="flex-row"><button type="button" class="btn btn-sm btn-primary" data-act="resetLibFilters">Clear Filters to Show</button><button type="button" class="btn btn-sm" data-act="edCancel">Close Editor</button></div>
                </div>` : ""}
                <div class="lib-table-wrapper"><table class="lib-table">
                  <colgroup><col class="lib-col-name" /><col class="lib-col-type" /><col class="lib-col-conc" /><col class="lib-col-lot" /><col class="lib-col-exp" /><col class="lib-col-cells" /><col class="lib-col-actions" /></colgroup>
                  <thead><tr>${sortTh("name", "Reagent Name")}${sortTh("type", "Type")}${sortTh("concentration", "Concentration")}${sortTh("lotNumber", "Lot #")}${sortTh("expDate", "Expiration")}${sortTh("cells", "Cells")}<th>Actions</th></tr></thead>
                  <tbody id="libraryTableBody">${filtered.length === 0 ? html`<tr><td colspan="7" class="empty-state">No antigram lots match your filters.</td></tr>`
                    : filtered.map(lot => {
                      const isEd = edId === lot.id && Boolean(edDraft), isEx = !isEd && lu.expandedLotIds.has(lot.id);
                      return html`<tr data-k="lot:${lot.id}" class="lib-lot-row${isEd ? " editing" : isEx ? " expanded" : ""}" tabindex="0" role="button" aria-expanded="${String(isEd || isEx)}" data-act="toggleLot" data-id="${lot.id}">
                        <td><div class="lib-name-cell"><span class="lib-chevron">${isEd || isEx ? "▾" : "▸"}</span><strong>${lot.name}</strong></div></td>
                        <td>${badge("badge-neutral", lot.type)}</td><td>${badge("badge-blue", lot.concentration)}</td><td class="mono-bold">${lot.lotNumber}</td><td>${UI.expBadgeHtml(lot.expDate, true)}</td><td>${lot.cells.length}</td>
                        <td><div class="lib-actions-row">
                          <button type="button" class="btn btn-sm${isEd ? " btn-primary" : ""}" data-act="libEdit" data-id="${lot.id}">${isEd ? "Editing…" : "Edit"}</button>
                          <button type="button" class="btn btn-sm" data-act="libDup" data-id="${lot.id}">Duplicate</button>
                          <button type="button" class="btn btn-sm" data-act="libJson" data-id="${lot.id}">JSON</button>
                          <button type="button" class="btn btn-sm" data-act="libCsv" data-id="${lot.id}">CSV</button>
                          <button type="button" class="btn btn-danger btn-sm" data-act="libDel" data-id="${lot.id}">Delete</button>
                        </div></td>
                      </tr>${isEd ? html`<tr data-k="ed:${lot.id}" class="lib-expand-row"><td colspan="7"><div class="lib-expand-wrap"><div class="lib-inline-editor-card" data-inline-editor="${lot.id}">${UI.buildEditorHtml(edDraft, true)}</div></div></td></tr>`
                        : isEx ? html`<tr data-k="ex:${lot.id}" class="lib-expand-row"><td colspan="7"><div class="lib-expand-wrap">
                          <div class="lib-expand-meta">
                            <div><strong>${lot.name}</strong> &bull; ${lot.type} &bull; ${lot.concentration} &bull; Lot <strong>${lot.lotNumber}</strong> &bull; ${lot.cells.length} Cell(s)</div>
                            <div>Shaded columns = enzyme-sensitive &bull; Click row again to collapse</div>
                          </div>
                          <div class="antigram-scroll antigram-scroll-framed" data-k="scroll:ex:${lot.id}">${UI.buildAntigramTableHtml({ metaHeading: "Cell Info", antigens: lot.antigens?.length ? lot.antigens : [...Config.STANDARD_ANTIGENS], cells: lot.cells || [] })}</div>
                        </div></td></tr>` : ""}`;
                    })}</tbody>
                </table></div>
              </div>
            </div>`)}
          ${libOpen && edDraft && !edId ? html`<div class="card" id="lotEditorCard" data-k="newEditor">${UI.buildEditorHtml(edDraft, false)}</div>` : ""}
        </div>
        <div class="settings-group">
          <div class="settings-group-heading">System &amp; Storage</div>
          ${sCard("cache", "Browser Storage & Cache", "Reset local browser storage and restore factory defaults",
            badge("badge-neutral", `${Store.library.length} Library Lot${Store.library.length === 1 ? "" : "s"} • ${savedDef ? "SOP Defaults" : "Custom Policy"}`),
            html`<div class="card-body"><div class="settings-cache-row">
              <div class="muted-note">Clears all saved custom exclusion settings and custom/edited Antigram Library lots stored in this browser, reloads all CSV lots from antigram_library/, and resets the active case.</div>
              <button type="button" class="btn btn-danger" data-act="clearCache">Clear Cache</button>
            </div></div>`)}
        </div>`;
    },

    /* SELECTED CELLS MODAL */
    getExistingSelectedCellIds(lot, scMethod) {
      const ids = new Set();
      (Store.caseState.selectedCells || []).forEach(sc => {
        if (((sc.lotId && sc.lotId === lot.id) || (sc.lotNumber && sc.lotNumber === lot.lotNumber)) && sc.method === scMethod) {
          (sc.cells || []).forEach(c => { ids.add(String(c.cellId)); });
        }
      });
      return ids;
    },
    ensureScModalState(resetMethod = false) {
      const m = Store.ui.scModal ||= { method: Store.caseState.panelMethod, lotId: "", checkedIds: new Set() };
      if (resetMethod) m.method = Store.caseState.panelMethod;
      const reqConc = Utils.getRequiredConcentration(m.method);
      const matching = Store.library.filter(l => l.type === "Selected Cells" && l.concentration === reqConc);
      if (!matching.some(l => l.id === m.lotId)) {
        m.lotId = matching[0]?.id || "";
        const lot = matching[0], added = lot ? UI.getExistingSelectedCellIds(lot, m.method) : new Set();
        m.checkedIds = new Set(lot ? lot.cells.filter(c => !added.has(String(c.cellId))).map(c => String(c.cellId)) : []);
      }
      return { m, reqConc, matching, lot: matching.find(l => l.id === m.lotId) || null };
    },
    renderSelectedCellsModal(resetMethod = false) {
      const { m, reqConc, matching, lot } = UI.ensureScModalState(resetMethod);
      const body = $("selectedCellsModalBody"), btn = $("btnConfirmAddSelected"); if (!body) return;
      if (btn) btn.disabled = !lot;
      const res = Actions.getLastInvestigationResult(), added = lot ? UI.getExistingSelectedCellIds(lot, m.method) : new Set();
      const ags = lot?.antigens?.length ? lot.antigens : [...Config.STANDARD_ANTIGENS];
      const showCtx = Boolean(lot && res?.hasAnyTested && (res.suspected.length || res.remainingCros.length));
      const suspSet = new Set(res?.suspected || []), croSet = new Set(res?.remainingCros || []);
      const agCls = ag => suspSet.has(ag) ? "sc-col-ab" : croSet.has(ag) ? "sc-col-cro" : "";
      const suspCtx = res?.suspected?.map((ag, i) => html`${i ? ", " : ""}${UI.formatAntiHtml(ag)}${res.ro3[ag] ? html` <span class="muted-note">(${res.ro3[ag].allPos.length}/3+, ${res.ro3[ag].allNeg.length}/3−)</span>` : ""}`);
      const croCtx = res?.remainingCros?.map((ag, i) => { const rem = CE.getRemainingExclusionInfo(res.states[ag]); return html`${i ? ", " : ""}${UI.formatAntiHtml(ag)}${rem.short ? html` <span class="muted-note">(${rem.short})</span>` : ""}`; });
      const needHead = ag => suspSet.has(ag) ? html`<th class="sc-col-ab"><span class="sc-need-tag sc-need-ab">Ab</span></th>`
        : croSet.has(ag) ? html`<th class="sc-col-cro"><span class="sc-need-tag sc-need-cro">${CE.getRemainingExclusionInfo(res.states[ag]).short || "CRO"}</span></th>`
        : res.states[ag]?.excluded ? raw('<th class="sc-col-done">X</th>') : res.states[ag]?.ruleObj?.lowFreq ? raw("<th>■</th>") : raw("<th></th>");
      morph(body, html`
        <div class="sc-modal-grid">
          <div class="field"><div class="field-header"><label for="scMethodSelect">Selected Cells Testing Method / Phases</label></div>${methodSelect("scMethodSelect", m.method, METHOD_OPTS, "scMethod")}</div>
          <div class="field"><div class="field-header"><label for="scLotSelect">Select Saved Selected Cells Lot</label>
            <div class="flex-row">${badge("badge-blue", `${reqConc} Selected Cells`)}${lot ? UI.expBadgeHtml(lot.expDate) : ""}</div></div>
            <select id="scLotSelect" data-bind="scLot">${matching.length ? matching.map(l => UI.lotOptionHtml(l, l.id === m.lotId)) : html`<option value="" disabled selected>No ${reqConc} Selected Cells lots in Library</option>`}</select>
          </div>
        </div>
        <div class="stack-sm">
          <div class="flex-between">
            <div class="flex-row"><strong>Choose Specific Donor Cells to Test:</strong>${lot ? badge("badge-neutral", `${m.checkedIds.size} of ${lot.cells.length} selected`) : ""}</div>
            <div class="flex-row"><button type="button" class="btn btn-sm" data-act="scAll">Select All</button><button type="button" class="btn btn-sm" data-act="scNone">Select None</button></div>
          </div>
          <div id="scCellPicker" class="sc-cell-picker">${!lot
            ? html`<div class="muted-note">Add a <strong>${reqConc} Selected Cells</strong> lot in <strong>Settings → Antigram Library</strong> first.</div>`
            : html`${showCtx ? html`<div class="sc-picker-context"><div class="flex-row">
                ${res.suspected.length ? html`<span><span class="sc-need-tag sc-need-ab">Ab</span> <strong>Suspected:</strong> ${suspCtx}</span>` : ""}
                ${res.remainingCros.length ? html`<span><span class="sc-need-tag sc-need-cro">CRO</span> <strong>Remaining CROs:</strong> ${croCtx}</span>` : ""}
              </div><span class="muted-note">Click any row to toggle &bull; Outlined <strong>+</strong> = homozygous for CRO</span></div>`
                : html`<div class="muted-note">Click any donor row to select or deselect cells &bull; Shaded columns = enzyme-sensitive</div>`}
              <div class="antigram-scroll antigram-scroll-framed" data-k="scroll:sc-modal"><table class="antigram sc-picker-table" style="--ag-count: ${ags.length}; --rxn-count: 0;">${antigramColgroupHtml(ags.length, 0)}
                <thead>
                  <tr class="row-systems"><th colspan="3" class="meta-head">Cell Info</th>${UI.buildSystemHeaderCells(ags)}</tr>
                  ${showCtx ? html`<tr class="row-top-marks"><th colspan="3" class="row-label-right">Needs:</th>${ags.map(needHead)}</tr>` : ""}
                  <tr class="row-antigens"><th class="col-cell">Cell</th><th class="col-rh">Rh-hr</th><th class="col-donor">Donor #</th>${ags.map(ag => html`<th class="${Config.ENZYME_SHADED.has(ag) ? "enzyme-col" : ""} ${agCls(ag)}">${UI.formatAntigenHtml(ag)}</th>`)}</tr>
                </thead>
                <tbody>${lot.cells.map(c => {
                  const isAdd = added.has(String(c.cellId)), chk = m.checkedIds.has(String(c.cellId));
                  return html`<tr data-k="sp:${c.cellId}" class="${chk ? "sc-row-selected" : ""} ${isAdd ? "sc-row-added" : ""}" data-act="scRowToggle" data-id="${c.cellId}">
                    <td class="col-cell"><label class="sc-pick-cell"><input type="checkbox" class="sc-cell-chk" data-bind="scChk:${c.cellId}" value="${c.cellId}"${chk ? raw(" checked") : ""} /><span>${c.cellId}</span>
                      ${isAdd ? raw('<span class="sc-added-tag" title="Already added for this lot and method">added</span>') : ""}</label></td>
                    <td class="col-rh">${c.rh ? UI.formatRhHtml(c.rh) : "—"}</td><td class="col-donor">${c.donor || "—"}</td>
                    ${ags.map(ag => {
                      const isH = croSet.has(ag) && CE.supportsHomozygosity(ag) && CE.determineZygosity(c, ag) === "X";
                      return html`<td class="ag-cell${Config.ENZYME_SHADED.has(ag) ? " enzyme-col" : ""} ${agCls(ag)}${isH ? " sc-homo-hit" : ""}"${isH ? html` title="Homozygous (X) for Remaining CRO ${ag}"` : ""}>${c.antigens?.[ag] ?? "/"}</td>`;
                    })}
                  </tr>`;
                })}</tbody>
              </table></div>`}
        </div>`, true);
    },

    /* CENTRAL RENDER ENTRY POINT */
    render({ syncActive = false, allTabs = false } = {}) {
      const res = Actions.getLastInvestigationResult();
      const errMaps = buildErrMaps(res.issues);
      const valModel = UI.buildValidationModel(res);
      const invDot = $("invNavBadge");
      if (invDot) {
        const show = res.screenStatus === "positive";
        invDot.classList.toggle("hidden", !show);
        invDot.classList.toggle("is-indicated", show);
        invDot.title = show ? "Positive Antibody Screen — Antibody Investigation Indicated" : "";
      }
      const setDot = $("settingsNavBadge");
      if (setDot) {
        const custom = !Storage.areSettingsEqual(Store.settings, Config.buildDefaultSettings());
        const libDirty = Boolean(Store.libraryUi.editorDraft && Store.libraryUi.editorDirty);
        setDot.classList.remove("is-unsaved", "is-custom");
        if (Store.settingsUi.dirty || libDirty) {
          setDot.classList.remove("hidden");
          setDot.classList.add("is-unsaved");
          setDot.title = Store.settingsUi.dirty && libDirty
            ? "Unsaved policy settings and antigram lot edits"
            : Store.settingsUi.dirty
              ? "Unsaved exclusion/marking settings changes"
              : "Unsaved antigram lot edits";
        } else if (custom) {
          setDot.classList.remove("hidden");
          setDot.classList.add("is-custom");
          setDot.title = "Saved custom settings active (differs from default)";
        } else {
          setDot.classList.add("hidden");
          setDot.title = "";
        }
      }
      $("tab-investigation")?.classList.toggle("print-skip-empty", !(res.screenStatus === "positive" || res.hasAnyTested || res.selectedCellResults.length || res.phenoDisplayAntigens.length));
      $("tab-crossmatch")?.classList.toggle("print-skip-empty", !((res.crossmatchResult?.unitResults?.length || 0) > 0 || Boolean(res.crossmatchResult?.historyOfIrregularAb)));
      $("tab-dat")?.classList.toggle("print-skip-empty", !res.datResult?.hasAnyEntry);
      morph($("patientSummaryBar"), UI.renderSummaryBarHtml(res, valModel), syncActive);
      const active = Store.ui.activeTab || "type-screen";
      const tabs = {
        "type-screen": () => UI.renderTabTypeScreen(res, errMaps, valModel),
        investigation: () => UI.renderTabInvestigation(res, errMaps),
        crossmatch: () => UI.renderTabCrossmatch(res, errMaps),
        dat: () => UI.renderTabDat(res, errMaps),
        settings: () => UI.renderTabSettings(),
      };
      for (const [k, fn] of Object.entries(tabs)) {
        if (allTabs || active === k) morph($(`tab-${k}`), fn(), syncActive);
      }
      return res;
    },
    renderAll: (sync = true) => UI.render({ syncActive: sync, allTabs: true }),
    openNewLotEditor(prefill = null) {
      UI.guardUnsavedEditor(() => {
        Store.settingsUi.expandedSections.add("library"); clearEditorUiState(); Store.libraryUi.editorErrors = [];
        if (prefill) Store.libraryUi.editorDirty = true;
        Store.libraryUi.editorDraft = prefill ? Utils.deepClone(prefill) : {
          id: Utils.generateId("lot"), name: "", type: "Panel", concentration: "0.8%", lotNumber: "", expDate: "", antigens: [...Config.STANDARD_ANTIGENS],
          cells: Array.from({ length: Utils.getDefaultRowCount("Panel", "0.8%") }, (_, i) => ({ cellId: String(i + 1), rh: "", donor: "", antigens: Object.fromEntries(Config.STANDARD_ANTIGENS.map(ag => [ag, "0"])) })),
        };
        UI.render({ syncActive: true });
        $("lotEditorCard")?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    },
    openInlineLotEditor(lot) {
      UI.guardUnsavedEditor(() => {
        Store.settingsUi.expandedSections.add("library"); clearEditorUiState();
        Object.assign(Store.libraryUi, { editingLotId: lot.id, editorDraft: Utils.deepClone(lot), editorErrors: [] });
        Store.libraryUi.expandedLotIds.delete(lot.id);
        UI.render({ syncActive: true });
        document.querySelector(`[data-inline-editor="${CSS.escape(lot.id)}"]`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    },
    closeEditorImmediate() { clearEditorUiState(); Store.libraryUi.editorErrors = []; UI.render({ syncActive: true }); },
    guardUnsavedEditor(onSafe) {
      if (Store.libraryUi.editorDraft && Store.libraryUi.editorDirty) {
        UI.openConfirm("Discard Unsaved Antigram Changes?", "You have unsaved edits in the currently open antigram editor. Discard them and continue?", () => { Store.libraryUi.editorDirty = false; onSafe(); });
      } else onSafe();
    },

    /* MODALS, TABS & TOASTS */
    getFocusableModalElements: (el) => !el ? [] : $$('button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])', el)
      .filter(n => !n.disabled && !n.classList?.contains("hidden")),
    openModal(id) {
      const bd = $(id); if (!bd) return;
      const a = document.activeElement; if (a && !bd.contains(a)) Store.ui.modalReturnFocus.set(id, a);
      bd.classList.add("open");
      const dlg = bd.querySelector(".modal") || bd;
      const tgt = UI.getFocusableModalElements(dlg.querySelector(".modal-body"))[0]
        || UI.getFocusableModalElements(dlg.querySelector(".modal-footer"))[0]
        || UI.getFocusableModalElements(dlg)[0];
      if (tgt) tgt.focus(); else { dlg.setAttribute("tabindex", "-1"); dlg.focus(); }
    },
    closeModal(id) {
      $(id)?.classList.remove("open");
      const ret = Store.ui.modalReturnFocus.get(id); Store.ui.modalReturnFocus.delete(id);
      if (ret?.isConnected) ret.focus();
    },
    openConfirm(title, msg, onProceed, opts = {}) {
      $("confirmTitle").textContent = title; $("confirmMessage").textContent = msg;
      const ok = $("btnConfirmProceed"); ok.textContent = opts.confirmText || "Confirm"; ok.className = `btn ${opts.confirmClass || "btn-danger"}`;
      $("btnConfirmCancel").textContent = opts.cancelText || "Cancel";
      Store.ui.confirmCallback = onProceed; Store.ui.confirmCancelCallback = opts.onCancel || null;
      UI.openModal("confirmModal");
    },
    showToast(msg, type = "info") {
      const c = $("toastContainer"); if (!c) return;
      const key = `${type}::${String(msg ?? "")}`, ex = [...c.children].find(ch => ch._toastKey === key);
      if (ex) { clearTimeout(ex._toastTimer); c.appendChild(ex); ex._toastTimer = setTimeout(ex._dismissToast, 3600); return; }
      while (c.children.length >= 3) { const old = c.firstElementChild; old?._dismissToast ? old._dismissToast() : old?.remove(); }
      const el = document.createElement("div"); el.className = `toast ${type}`; el.setAttribute("role", type === "err" ? "alert" : "status");
      const sp = document.createElement("span"); sp.className = "toast-msg"; sp.textContent = msg;
      const btn = document.createElement("button"); btn.type = "button"; btn.className = "toast-close";
      btn.setAttribute("aria-label", "Dismiss notification"); btn.textContent = "✕";
      const dismiss = () => { clearTimeout(el._toastTimer); el.remove(); };
      el._toastKey = key; el._dismissToast = dismiss; btn.addEventListener("click", dismiss);
      el.append(sp, btn); c.appendChild(el); el._toastTimer = setTimeout(dismiss, 3600);
    },
    switchTab(tabName) {
      const prev = Store.ui.activeTab || "type-screen"; if (prev !== tabName) Store.ui.tabScrollY[prev] = window.scrollY;
      Store.ui.activeTab = tabName;
      $$(".nav-tab").forEach(t => { t.classList.toggle("active", t.dataset.tab === tabName); });
      $$(".tab-view").forEach(v => { v.classList.toggle("active", v.id === `tab-${tabName}`); });
      document.documentElement.classList.toggle("has-persistent-summary-bar", tabName !== "type-screen" && tabName !== "settings");
      if (tabName === "settings" && !Store.settingsUi.dirty) Store.settingsUi.draft = Utils.deepClone(Store.settings);
      UI.render({ syncActive: true });
      if (prev !== tabName) window.scrollTo(0, Store.ui.tabScrollY[tabName] || 0);
      UI.syncStickySummaryVisibility();
    },
  };

  Object.assign(TM, { UI });
})(window.TM = window.TM || {});
