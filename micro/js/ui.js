(function (Micro) {
  "use strict";

  const { $, $$, Config, esc, Storage, Store, Actions } = Micro;

  /* AUTO-ESCAPING HTML TEMPLATE + KEYED IN-PLACE DOM MORPHER (tm parity) */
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
  const callout = (tone, title, body, right = "") => right
    ? html`<div class="ts-callout ts-callout-${tone}"><div>${title ? html`<strong>${title}</strong> ` : ""}${body}</div>${right}</div>`
    : html`<div class="ts-callout ts-callout-${tone}"><span>${title ? html`<strong>${title}</strong> ` : ""}${body}</span></div>`;
  const card = (title, right, body, { cls = "", id = "" } = {}) => html`
    <div class="card${cls ? ` ${cls}` : ""}"${id ? html` id="${id}"` : ""}>
      <div class="card-header"><div class="card-title">${title}</div>${right}</div>
      ${body}
    </div>`;
  const keepUnits = (v) => raw(fmtPart(v).replace(/µg(?:\/mL)?/g, '<span class="no-upper">$&</span>'));
  const field = (label, control, { forId = "" } = {}) => html`
    <div class="field">
      <label${forId ? html` for="${forId}"` : ""}>${keepUnits(label)}</label>${control}
    </div>`;
  const selectOpts = (pairs, cur) =>
    pairs.map(([v, label]) => html`<option value="${v}"${String(cur ?? "") === String(v) ? raw(" selected") : ""}>${label}</option>`);

  const interpBadge = (interp) => {
    if (!interp) return html`<span class="muted-note">·</span>`;
    const base = interp.replace("^", "");
    if (base === "S") return badge("badge-ok", interp);
    if (base === "I" || base === "SDD") return badge("badge-warn", interp);
    if (base === "R" || base === "NS") return badge("badge-err", interp);
    if (base === "INVALID" || base === "NO_BP") return badge("badge-err", interp === "NO_BP" ? "MIC Only" : "Invalid");
    return badge("badge-neutral", interp);
  };

  const tierBadge = (tier) => {
    const t = String(tier || "1");
    if (t === "1") return badge("badge-blue", "T1");
    if (t === "2") return badge("badge-neutral", "T2");
    if (t === "3") return badge("badge-warn", "T3");
    if (t === "U") return badge("badge-blue", "U");
    return badge("badge-neutral", `T${t}`);
  };

  const fmtBpRange = (row, method) => {
    const isKb = method === "KB";
    const s = isKb ? row.kbS : row.micS;
    const iLo = isKb ? row.kbILow : row.micILow;
    const iHi = isKb ? row.kbIHigh : row.micIHigh;
    const r = isKb ? row.kbR : row.micR;
    const iType = isKb ? row.kbIType : row.micIType;
    if (iType === "I_R_ONLY") return `I ≤${iHi} | R ≥${r}`;
    if (iType === "NS_ONLY") return isKb ? `S ≥${s}` : `S ≤${s}`;
    if (s === null && r === null) return isKb ? "MIC only" : "—";
    const parts = [];
    if (s !== null) parts.push(isKb ? `S ≥${s}` : `S ≤${s}`);
    if (iLo !== null && iHi !== null) {
      const lbl = iType === "SDD" ? "SDD" : "I";
      parts.push(iLo === iHi ? `${lbl} ${iLo}` : `${lbl} ${iLo}–${iHi}`);
    }
    if (r !== null) parts.push(isKb ? `R ≤${r}` : `R ≥${r}`);
    return parts.join(" · ");
  };

  const MIC_PILLS = ["<=0.06", "0.125", "0.25", "0.5", "1", "2", "4", "8", "16", "32", ">=64"];
  const KB_PILLS = ["NZ", "10", "14", "16", "18", "20", "22", "24", "26", "28", "30"];

  const isolateSelectorStrip = () => {
    const isolates = Store.caseState.isolates || [];
    const activeId = Store.caseState.activeIsolateId;
    const ev = Actions.getEvaluation();
    return html`<div class="iso-strip no-print">
      <div class="control-cluster">
        <span class="result-box-label">Active Isolate:</span>
        <div class="combo-pills">
          ${isolates.map(iso => {
            const ie = ev.isolateEvals.find(x => x.id === iso.id);
            const orgName = ie?.idEval?.organism?.shortName || "Unconfirmed";
            const active = iso.id === activeId;
            return html`<button type="button" class="combo-pill${active ? " active" : ""}" data-act="selectIsolate" data-id="${iso.id}">${iso.label} · ${orgName}</button>`;
          })}
        </div>
      </div>
      <div class="flex-row">
        <button type="button" class="btn btn-sm" data-act="addIsolate">+ Add Isolate</button>
        ${isolates.length > 1 ? html`<button type="button" class="btn btn-sm btn-danger" data-act="removeIsolate">Remove Isolate</button>` : ""}
      </div>
    </div>`;
  };

  const UI = {
    raw, html, morph,
    syncAppBranding() {
      document.title = Config.APP_TITLE;
      $$("[data-app-title]").forEach(el => { el.textContent = Config.APP_TITLE; });
      $$("[data-app-version]").forEach(el => { el.textContent = Config.APP_VERSION; });
    },
    measureStickyOffsets() {
      const header = document.querySelector(".app-header"), bar = $("patientSummaryBar"), root = document.documentElement;
      if (!header) return;
      const h = header.getBoundingClientRect().height || header.offsetHeight || 0;
      if (h > 0) root.style.setProperty("--header-height", `${h}px`);
      const sh = bar ? (bar.getBoundingClientRect().height || bar.offsetHeight || 0) : 0;
      if (sh > 0) root.style.setProperty("--summary-bar-height", `${Math.max(0, sh - 1)}px`);
    },
    syncHeaderHeightOffset() {
      const header = document.querySelector(".app-header"), bar = $("patientSummaryBar");
      if (!header) return;
      const update = () => { UI.measureStickyOffsets(); UI.syncStickySummaryVisibility(); };
      update();
      const ro = new ResizeObserver(update);
      ro.observe(header);
      if (bar) ro.observe(bar);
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
      const activeTab = Store.ui.activeTab || "culture", isSettings = activeTab === "settings";
      const isNonFirst = activeTab !== "culture" && !isSettings;
      let show = Boolean(Store.ui.summaryBarVisible), showVal = Boolean(Store.ui.stickyValidationVisible);
      if (isSettings) { show = false; showVal = false; }
      else if (isNonFirst) { show = true; showVal = true; }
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
      Store.ui.summaryBarVisible = show;
      Store.ui.stickyValidationVisible = showVal;
      document.documentElement.classList.toggle("has-persistent-summary-bar", isNonFirst);
      document.documentElement.classList.toggle("has-sticky-summary", show);
      bar.classList.toggle("is-visible", show);
      bar.setAttribute("aria-hidden", String(!show));
      if (jumpBtn) jumpBtn.tabIndex = show ? 0 : -1;
      if (valStrip) { valStrip.classList.toggle("is-val-visible", showVal); valStrip.setAttribute("aria-hidden", String(!showVal)); }
      if (valToggle) valToggle.tabIndex = showVal ? 0 : -1;
      if (!showVal) UI.setStickyValidationExpanded(false);
      if (changed || isNonFirst || isSettings) UI.measureStickyOffsets();
    },
    jumpToPatientDemographics() {
      UI.setStickyValidationExpanded(false);
      if ((Store.ui.activeTab || "culture") !== "culture") {
        Store.ui.tabScrollY.culture = 0;
        UI.switchTab("culture");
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
    buildValidationModel(ev) {
      const errs = ev.issues.filter(i => i.severity === "ERROR");
      const warns = ev.issues.filter(i => i.severity === "WARNING");
      const doc = ev.documentation;
      const st = ev.validationState;
      const docItems = (ev.hasAnyDemoInput || ev.hasAnyTestingEntry)
        ? doc.missing.map(m => ({ severity: "INFO", location: "Documentation", message: m.message, target: { tab: "culture", id: m.fieldId } }))
        : [];
      Store.ui.renderedValidationIssues = [...errs, ...warns, ...docItems];
      const docTail = doc.missing.length ? ` • Docs ${doc.completed}/${doc.total}` : "";
      const [cls, icon, text] = st === "errors"
        ? ["has-errors", "!", `Data Validation: ${errs.length} error(s), ${warns.length} warning(s)`]
        : st === "warnings" ? ["has-warnings", "!", `Data Validation: 0 error(s), ${warns.length} warning(s)`]
        : st === "passed" ? ["all-ok", "✓", doc.missing.length === 0 ? "Data Validation: Passed (0 errors, 0 warnings)" : `Data Validation: Clinical Checks Passed${docTail}`]
        : st === "no_tests" ? ["is-neutral", "i", doc.missing.length === 0 ? "Data Validation: No errors — awaiting bench results" : `Data Validation: No errors — awaiting bench results${docTail}`]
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
          : st === "passed" ? html`<div class="outcome-ok">All entered clinical checks (${ev.testedSections.join(", ")}) passed validation.</div>`
          : st === "no_tests" ? html`<div class="muted-note">No intake errors found. Enter specimen, culture, isolate ID, or AST data to validate clinical rules.</div>`
          : html`<div class="muted-note">No case or testing data entered yet. Enter patient documentation and specimen details to begin validation.</div>`}
        ${docItems.length ? html`<div class="val-doc-section-title">Documentation Checklist (${doc.completed}/${doc.total} entered)</div>${docItems.map((it, o) => row(it, cc + o))}` : ""}`;
      return { cls, icon, text, body };
    },
    jumpToValidationIssue(issue) {
      const t = issue?.target;
      if (!t) return;
      UI.setStickyValidationExpanded(false);
      if (t.isolateId && Store.caseState.activeIsolateId !== t.isolateId) {
        Actions.setActiveIsolate(t.isolateId);
      }
      if (t.tab && Store.ui.activeTab !== t.tab) UI.switchTab(t.tab);
      else if (t.isolateId) UI.render({ syncActive: true });
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
        let el = t.id ? $(t.id) : null;
        if (!el && t.scope === "ast" && t.cellId) {
          el = $$(`[data-ast-code="${t.cellId}"]`)[0] || null;
        }
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
          el.classList.remove("val-flash-target");
          void el.offsetWidth;
          el.classList.add("val-flash-target");
          setTimeout(() => el.classList.remove("val-flash-target"), 1750);
          if (el.focus && ["INPUT", "SELECT", "TEXTAREA", "BUTTON"].includes(el.tagName)) el.focus({ preventScroll: true });
        }
      }));
    },
    renderSummaryBar(ev, valModel) {
      const bar = $("patientSummaryBar");
      if (!bar) return;
      const pt = Store.caseState.patient;
      const iso = Actions.getActiveIsolate();
      const activeEval = ev.isolateEvals.find(x => x.id === iso?.id);
      const orgName = activeEval?.idEval?.organism?.shortName || "";
      const hasAlert = ev.allIcAlerts.length > 0 || ev.allSafetyAlerts.length > 0;
      const src = ev.specimenEval.src;
      const age = ev.patientAgeYears;
      morph(bar, html`
        <div class="patient-summary-inner" id="patientSummaryDemoRow">
          <div class="patient-summary-primary">
            <div class="patient-summary-identity">
              <span class="psb-icon" aria-hidden="true">Micro</span>
              <span class="psb-name${pt.name?.trim() ? "" : " is-empty"}">${pt.name?.trim() || "No Patient Entered"}</span>
              <span class="psb-abo-pill${src ? (ev.specimenEval.priority === 1 ? " is-error" : "") : " is-empty"}">
                <span class="psb-abo-k">${src ? `LVL ${ev.specimenEval.priority}` : "SPEC"}</span>
                ${src ? src.label.split(" ")[0] : "Unset"}
              </span>
            </div>
            <div class="patient-summary-meta">
              <span class="psb-item"><span class="psb-label">Acc</span><span class="psb-val mono-bold${pt.accession ? "" : " is-empty"}">${pt.accession || "—"}</span></span>
              <span class="psb-item"><span class="psb-label">Loc</span><span class="psb-val">${pt.ward || "Ward"}</span></span>
              ${age !== null ? html`<span class="psb-item"><span class="psb-label">Age</span><span class="psb-val">${age}y</span></span>` : ""}
              ${orgName ? html`<span class="psb-item"><span class="psb-label">ID</span><span class="psb-val"><em>${orgName}</em></span></span>` : ""}
              ${hasAlert ? badge("badge-err", ev.allSafetyAlerts.length ? "BSL-3 ALERT" : "IC ALERT") : ""}
            </div>
          </div>
          <div class="patient-summary-actions">
            <button type="button" class="btn btn-sm patient-summary-edit-btn" id="btnJumpToPatient" data-act="jumpPatient">Edit Patient</button>
          </div>
        </div>
        <div class="sticky-validation-strip ${valModel.cls}${Store.ui.stickyValidationVisible ? " is-val-visible" : ""}" id="stickyValidationStrip" aria-hidden="${String(!Store.ui.stickyValidationVisible)}">
          <div class="sticky-validation-header" id="stickyValidationToggle" data-act="toggleStickyVal" role="button" tabindex="${Store.ui.stickyValidationVisible ? "0" : "-1"}" aria-expanded="${String(Store.ui.stickyValidationOpen)}">
            <div class="sticky-validation-header-inner">
              <span class="sticky-validation-summary"><span class="sv-status-icon">${valModel.icon}</span><span>${valModel.text}</span></span>
              <span class="sticky-validation-hint"><span id="stickyValidationHintText">${Store.ui.stickyValidationOpen ? "Click to collapse" : "Click to expand"}</span> <span class="sv-chevron">▾</span></span>
            </div>
          </div>
          <div class="sticky-validation-drawer${Store.ui.stickyValidationOpen ? "" : " collapsed"}" id="stickyValidationDrawer">
            <div class="sticky-validation-drawer-inner">${valModel.body}</div>
          </div>
        </div>`);
    },
    renderNavBadges(ev) {
      const iso = Actions.getActiveIsolate();
      const activeEval = ev.isolateEvals.find(x => x.id === iso?.id);
      const idDot = $("idNavBadge");
      const astDot = $("astNavBadge");
      const mdroDot = $("mdroNavBadge");
      const setDot = $("settingsNavBadge");
      if (idDot) idDot.className = `nav-dot${ev.allSafetyAlerts.length ? " is-indicated" : " hidden"}`;
      if (astDot) astDot.className = `nav-dot${activeEval?.astEval?.qcInvalid ? " is-indicated" : " hidden"}`;
      const mdroInd = activeEval?.astEval?.mdro?.indicated?.length > 0;
      const mdroAlert = ev.allIcAlerts.length > 0;
      if (mdroDot) {
        mdroDot.className = `nav-dot${mdroAlert ? " is-indicated" : mdroInd ? "" : " hidden"}`;
        mdroDot.title = mdroAlert ? "Infection Control alert active" : mdroInd ? "Confirmatory MDRO assay indicated" : "";
      }
      const isCustom = !Storage.areSettingsEqual(Store.settings, Config.buildDefaultSettings());
      if (setDot) {
        setDot.className = `nav-dot${isCustom ? " is-custom" : " hidden"}`;
        setDot.title = isCustom ? "Custom reporting policy active" : "";
      }
    },

    /* TAB 1: SPECIMEN & CULTURE */
    renderCultureTab(ev, syncActive = false) {
      const pt = Store.caseState.patient;
      const sp = Store.caseState.specimen;
      const se = ev.specimenEval;
      const ce = ev.cultureEval;
      const ds = sp.directSmear || {};
      const plates = Store.caseState.culture.plates || [];
      const valModel = UI.buildValidationModel(ev);
      const printHeader = html`<div class="print-header">
        <div class="print-header-title">Microbiology Workbench — Culture &amp; Susceptibility Worksheet</div>
        <div class="print-header-meta">Printed: <span id="printTimestamp">${Store.ui.printTimestamp || ""}</span></div>
      </div>`;

      const intakeCard = card(
        html`Patient &amp; Specimen Intake`,
        html`<div class="flex-row">${se.src ? badge(se.suitabilityCls, se.suitabilityLabel) : ""}</div>`,
        html`<div class="card-body">
          <div class="form-grid">
            ${field("Patient Name", html`<input id="ptName" type="text" placeholder="Last, First" value="${pt.name}" data-bind="pt:name" />`, { forId: "ptName" })}
            ${field("MRN / Chart #", html`<input id="ptMrn" type="text" placeholder="MRN" value="${pt.mrn}" data-bind="pt:mrn" />`, { forId: "ptMrn" })}
            ${field("Date of Birth", html`<input id="ptDob" type="date" value="${pt.dob}" data-bind="pt:dob" />`, { forId: "ptDob" })}
            ${field("Accession / Lab #", html`<input id="ptAccession" type="text" placeholder="e.g., M27-00142" value="${pt.accession}" data-bind="pt:accession" />`, { forId: "ptAccession" })}
            ${field("Location / Ward", html`<select id="ptWard" data-bind="pt:ward">${selectOpts(Object.entries(Config.WARDS).map(([k, w]) => [k, w.label]), pt.ward)}</select>`, { forId: "ptWard" })}
            ${field("Collection Date", html`<input id="ptCollDate" type="date" value="${pt.collectionDate}" data-bind="pt:collectionDate" />`, { forId: "ptCollDate" })}
            ${field("Testing Date", html`<input id="ptTestDate" type="date" value="${pt.testingDate}" data-bind="pt:testingDate" />`, { forId: "ptTestDate" })}
            ${field("Tech Initials", html`<input id="ptTech" type="text" maxlength="6" placeholder="e.g., MP" value="${pt.techInitials}" data-bind="pt:techInitials" />`, { forId: "ptTech" })}
          </div>
          <div class="eligibility-bar">
            <label class="eligibility-check"><input id="ptImmunocompromised" type="checkbox"${pt.immunocompromised ? raw(" checked") : ""} data-bind="ptBool:immunocompromised" /> Immunocompromised / neutropenic (bypass sputum Q-score)</label>
            <label class="eligibility-check"><input id="ptPostAbx" type="checkbox"${pt.postAntibiotics ? raw(" checked") : ""} data-bind="ptBool:postAntibiotics" /> Collected after antibiotics</label>
          </div>
          <div class="case-actions-bar no-print">
            <div class="case-persistence-info">
              <span class="muted-note">Active case stays in memory (session only). Export JSON to save or drag a <code>.json</code> file anywhere to load.</span>
            </div>
            <div class="flex-row">
              <button type="button" class="btn btn-sm" data-act="importCase">Import JSON</button>
              <button type="button" class="btn btn-sm" data-act="exportJson">Export JSON</button>
              <button type="button" class="btn btn-sm" data-act="exportCsv">Export CSV</button>
              <button type="button" class="btn btn-sm" data-act="print">Print</button>
              <button type="button" class="btn btn-sm btn-danger" data-act="clearCase">Clear Case</button>
            </div>
          </div>
          <div class="validation-bar ${valModel.cls}" id="validationBar">
            <div class="validation-header" data-act="toggleVal" role="button" tabindex="0" aria-expanded="${String(Store.ui.validationOpen)}">
              <span>${valModel.icon === "✓" ? "✓" : valModel.icon === "!" ? "⚠" : "ℹ"} ${valModel.text}</span>
              <span class="muted-note">${Store.ui.validationOpen ? "Hide details ▴" : "Show details ▾"}</span>
            </div>
            <div class="validation-list${Store.ui.validationOpen ? "" : " collapsed"}">${valModel.body}</div>
          </div>
        </div>`,
        { id: "patientDemographicsSection" },
      );

      const preAnalyticCard = card(
        html`Pre-Analytical Suitability, Prioritization &amp; Direct Smear`,
        html`<div class="flex-row">${se.priority ? badge(se.priority === 1 ? "badge-err" : se.priority === 2 ? "badge-warn" : "badge-blue", se.priorityLabel) : ""}</div>`,
        html`<div class="card-body stack-md">
          <div class="form-grid">
            ${field("Specimen Source", html`<select id="spSource" data-bind="sp:source"><option value="">— Select source —</option>${selectOpts(Object.entries(Config.SPECIMEN_SOURCES).map(([k, v]) => [k, v.label]), sp.source)}</select>`, { forId: "spSource" })}
            ${field("Specific Anatomic Site", html`<input id="spSite" type="text" placeholder="e.g., R forefinger dog bite" value="${sp.anatomicSite}" data-bind="sp:anatomicSite" />`, { forId: "spSite" })}
            ${field("Container / Transport", html`<select id="spContainer" data-bind="sp:container">${selectOpts(Object.entries(Config.CONTAINERS).map(([k, v]) => [k, v.label]), sp.container)}</select>`, { forId: "spContainer" })}
            ${field("Storage Temp", html`<select id="spStorageTemp" data-bind="sp:storageTemp">${selectOpts([["RT", "Room Temperature (20–25°C)"], ["4C", "Refrigerated (4°C)"]], sp.storageTemp)}</select>`, { forId: "spStorageTemp" })}
            ${field("Transit Time (hours)", html`<input id="spTransit" type="number" step="0.5" min="0" max="168" placeholder="e.g., 1.5" value="${sp.transitHours}" data-bind="sp:transitHours" />`, { forId: "spTransit" })}
            ${field("Volume / Gross Note", html`<input id="spVolume" type="text" placeholder="e.g., 2 mL cloudy" value="${sp.volumeNote}" data-bind="sp:volumeNote" />`, { forId: "spVolume" })}
            ${se.src?.isUrine ? field("Urine Colony Count", html`<select id="urineColonyCount" data-bind="sp:urineColonyCount">${selectOpts([["", "Pending"], ["no_growth", "No growth (<10^3 CFU/mL)"], ["sig_1", "Significant pure (>=10^5 CFU/mL)"], ["sig_2", "Significant 2 morphotypes"], ["mixed_3plus", "Mixed >=3 morphotypes (Contaminated)"]], sp.urineColonyCount)}</select>`, { forId: "urineColonyCount" }) : ""}
            <div class="field">
              <label>Labeling &amp; Orders</label>
              <div class="flex-row" style="min-height:34px;">
                <label class="eligibility-check"><input id="spAnaerobic" type="checkbox"${sp.anaerobicRequested ? raw(" checked") : ""} data-bind="spBool:anaerobicRequested" /> Anaerobic</label>
                <label class="eligibility-check"><input id="spUnlabeled" type="checkbox"${sp.unlabeled ? raw(" checked") : ""} data-bind="spBool:unlabeled" /> Unlabeled</label>
                ${sp.unlabeled && se.src?.neverReject ? html`<label class="eligibility-check"><input id="spResolved" type="checkbox"${sp.mislabelResolvedInPerson ? raw(" checked") : ""} data-bind="spBool:mislabelResolvedInPerson" /> Verified in person</label>` : ""}
              </div>
            </div>
          </div>
          <div class="flex-row">
            <span class="result-box-label">Gross Clues:</span>
            ${Config.GROSS_OPTIONS.map(([code, lbl]) => html`<label class="eligibility-check" style="font-size:12px; font-weight:500;">
              <input type="checkbox"${(sp.grossFindings || []).includes(code) ? raw(" checked") : ""} data-act="toggleGross" data-code="${code}" /> ${lbl}
            </label>`)}
          </div>
          <div class="results-grid">
            <div class="result-box">
              <div class="flex-between">
                <span class="result-box-label">Direct Gram Smear${se.src?.supportsQScore ? " & Sputum Q-Score" : ""}</span>
                ${se.qScore ? badge(se.qScore.cls, se.qScore.label) : ""}
              </div>
              <div class="form-grid" style="grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));">
                ${field("PMNs", html`<select id="dsPmn" data-bind="ds:pmnGrade">${selectOpts([["", "—"], ["none", "None (0)"], ["rare", "Rare (0)"], ["1+", "1+ (0)"], ["2+", "2+ (+1)"], ["3+", "3+ (+2)"], ["4+", "4+ (+3)"]], ds.pmnGrade)}</select>`, { forId: "dsPmn" })}
                ${field("Squamous Epithelial (SEC)", html`<select id="dsSec" data-bind="ds:secGrade">${selectOpts([["", "—"], ["none", "None (0)"], ["rare", "Rare (0)"], ["1+", "1+ (0)"], ["2+", "2+ (-1)"], ["3+", "3+ (-2)"], ["4+", "4+ (-3)"]], ds.secGrade)}</select>`, { forId: "dsSec" })}
                ${field("Organisms Seen", html`<input id="dsOrg" type="text" placeholder="e.g., 3+ gnb, 1+ gpc" value="${ds.organismsSeen || ""}" data-bind="ds:organismsSeen" />`, { forId: "dsOrg" })}
              </div>
              <div class="flex-row">
                <label class="eligibility-check" style="font-size:12px; font-weight:500;"><input id="dsCharcoal" type="checkbox"${ds.charcoalSwabUsed ? raw(" checked") : ""} data-bind="dsBool:charcoalSwabUsed" /> Charcoal swab used for smear</label>
              </div>
            </div>
            <div class="result-box">
              <span class="result-box-label">Handling &amp; Processing Notes</span>
              ${se.src ? html`<div class="ts-inherit-kv">
                <strong>Required Storage:</strong> ${se.src.storageRule === "RT" ? "Room Temp ONLY (never refrigerate)" : se.src.storageRule === "4C" ? "Refrigerate 4°C if delayed" : "4°C unpreserved or RT preserved (≤24 h)"}<br />
                <strong>STAT Ward Rank:</strong> ${se.ward.label}<br />
                <strong>Timing / Setup:</strong> ${se.src.tatNote}
              </div>` : html`<div class="muted-note">Select a specimen source to view prioritization, storage temperature, and default media setup.</div>`}
              ${se.comments.map(c => html`<div class="outcome-warn" style="font-size:12px; font-weight:600;">• ${c}</div>`)}
            </div>
          </div>
        </div>`,
      );

      const cultureCard = card(
        html`Primary Culture Plate Setup &amp; Correlation`,
        html`<div class="flex-row no-print">
          <button type="button" class="btn btn-sm" data-act="applyMediaPreset"${se.src ? "" : raw(" disabled")}>Apply Site Preset</button>
          <button type="button" class="btn btn-sm btn-primary" data-act="addPlate">+ Add Plate</button>
        </div>`,
        html`<div class="card-body stack-md">
          <div class="ts-table-wrap">
            <table class="clin-table culture-table">
              <thead>
                <tr>
                  <th>Medium / Atmosphere</th>
                  <th class="phase-col">Amount</th>
                  <th class="phase-col">Hemolysis</th>
                  <th class="phase-col">MAC</th>
                  <th>Colony Morphotype(s) &amp; Notes</th>
                  <th class="no-print" style="width:84px;">Action</th>
                </tr>
              </thead>
              <tbody>
                ${plates.length === 0 ? html`<tr data-k="empty"><td colspan="6" class="empty-state">No culture plates added yet. Select a specimen source and click <strong>Apply Site Preset</strong>, or click <strong>+ Add Plate</strong>.</td></tr>`
                  : plates.map(p => html`<tr data-k="${p.id}">
                    <td><select class="tbl-sel" data-bind="plate:${p.id}:media">${selectOpts(Config.MEDIA_SPECS.map(m => [m, m]), p.media)}</select></td>
                    <td class="phase-col"><select class="tbl-sel" data-bind="plate:${p.id}:amount">${selectOpts([["", "—"], ["Pending", "Pending"], ["NG", "NG"], ["1+", "1+"], ["2+", "2+"], ["3+", "3+"], ["4+", "4+"]], p.amount)}</select></td>
                    <td class="phase-col"><select class="tbl-sel" data-bind="plate:${p.id}:hemolysis">${selectOpts([["", "—"], ["NH", "NH"], ["AH", "αH"], ["BH", "βH"], ["DZ", "DZ βH"]], p.hemolysis)}</select></td>
                    <td class="phase-col"><select class="tbl-sel" data-bind="plate:${p.id}:macResult">${selectOpts([["", "—"], ["LF", "LF"], ["NLF", "NLF"], ["NG", "NG"]], p.macResult)}</select></td>
                    <td><input class="tbl-inp" type="text" placeholder="e.g., lrg gr mucoid / sm wh op" value="${p.colonyMorph}" data-bind="plate:${p.id}:colonyMorph" /></td>
                    <td class="no-print"><button type="button" class="btn btn-sm btn-danger" data-act="removePlate" data-id="${p.id}">Remove</button></td>
                  </tr>`)}
              </tbody>
            </table>
          </div>
          ${ce.findings.length > 0 ? html`<div class="stack-sm">${ce.findings.map(f => callout(f.tone, f.title, f.text))}</div>`
            : html`<div class="muted-note">Correlation reminder: start with selective aerobic plates (CNA, MAC), match to BAP, then check CHOC (fastidious) and BRU/ANO₂ (anaerobes). Never match across plates by semi-quantitative amount.</div>`}
        </div>`,
      );

      morph($("tab-culture"), html`${printHeader}${intakeCard}${preAnalyticCard}${cultureCard}`, syncActive);
    },

    /* TAB 2: ISOLATE ID */
    renderIdTab(ev, syncActive = false) {
      const iso = Actions.getActiveIsolate();
      const ie = ev.isolateEvals.find(x => x.id === iso?.id)?.idEval;
      if (!iso || !ie) return;
      const sp = iso.spot || {};
      const bn = iso.bench || {};
      const wu = iso.idWorkup || {};
      const org = ie.organism;
      const plan = ie.followUpPlan;

      const renderWorkupField = (key) => {
        if (key === "m35ClassicMorph") return field("CLSI M35-A2 Classic Morphology?", html`<select id="idWorkup_m35ClassicMorph" data-bind="workup:m35ClassicMorph">${selectOpts([["", "—"], ["yes", "Yes (Meets M35-A2)"], ["no", "No (Escalate to Full ID)"]], wu.m35ClassicMorph)}</select>`, { forId: "idWorkup_m35ClassicMorph" });
        if (key === "rapidPigment") return field("Colony Pigment (BAP/MHA)", html`<select id="idWorkup_rapidPigment" data-bind="workup:rapidPigment">${selectOpts([["", "—"], ["blue_green", "Blue-green (pyocyanin)"], ["yellow_green", "Yellow-green (needs 42°C/Cet)"], ["other", "Other / Non-pigmented"]], wu.rapidPigment)}</select>`, { forId: "idWorkup_rapidPigment" });
        if (key === "rapidStrepLatex") return field("Strep Latex Grouping", html`<select id="idWorkup_rapidStrepLatex" data-bind="workup:rapidStrepLatex">${selectOpts([["", "—"], ["A", "Group A"], ["B", "Group B"], ["C", "Group C"], ["G", "Group G"], ["NEG", "Negative"]], wu.rapidStrepLatex)}</select>`, { forId: "idWorkup_rapidStrepLatex" });
        if (key === "rapidTumblingRT") return field("TSB/RT Wet Mount (Tumbling)", html`<select id="idWorkup_rapidTumblingRT" data-bind="workup:rapidTumblingRT">${selectOpts([["", "—"], ["POS", "POS (Tumbling)"], ["NEG", "NEG"]], wu.rapidTumblingRT)}</select>`, { forId: "idWorkup_rapidTumblingRT" });
        if (key === "rapidCefinase") return field("Direct Cefinase (Nitrocefin)", html`<select id="idWorkup_rapidCefinase" data-bind="workup:rapidCefinase">${selectOpts([["", "—"], ["POS", "POS (Beta-lactamase)"], ["NEG", "NEG"]], wu.rapidCefinase)}</select>`, { forId: "idWorkup_rapidCefinase" });
        if (key === "maldiPrep") return field("MALDI Prep Method", html`<select id="idWorkup_maldiPrep" data-bind="workup:maldiPrep">${selectOpts([["direct", "Direct Colony Spot"], ["formic_spot", "70% Formic Acid On-Target"], ["tube_extract", "Tube Extraction (Ethanol/FA)"]], wu.maldiPrep)}</select>`, { forId: "idWorkup_maldiPrep" });
        if (key === "maldiScore") return field("MALDI-TOF Score", html`<select id="idWorkup_maldiScore" data-bind="workup:maldiScore">${selectOpts([["", "— Pending —"], ["high", "≥2.00 (Species ID)"], ["low", "1.70–1.99 (Genus Only)"], ["no_id", "<1.70 (No Reliable ID)"]], wu.maldiScore)}</select>`, { forId: "idWorkup_maldiScore" });
        if (key === "maldiCultureAgeOk") return html`<div class="field"><label>Colony Quality</label><label class="eligibility-check" style="min-height:34px;"><input id="idWorkup_maldiCultureAgeOk" type="checkbox"${wu.maldiCultureAgeOk !== false ? raw(" checked") : ""} data-bind="workupBool:maldiCultureAgeOk" /> Fresh non-selective (≤72 h)</label></div>`;
        if (key === "maldiAcetateSerology") return field("Acetate / Serology (E. coli vs Shigella)", html`<select id="idWorkup_maldiAcetateSerology" data-bind="workup:maldiAcetateSerology">${selectOpts([["", "— Not done —"], ["pending", "Pending"], ["ecoli", "Confirmed E. coli"], ["shigella", "Confirmed Shigella"]], wu.maldiAcetateSerology)}</select>`, { forId: "idWorkup_maldiAcetateSerology" });
        if (key === "autoInstrument") return field("Automated Instrument", html`<select id="idWorkup_autoInstrument" data-bind="workup:autoInstrument">${selectOpts([["Vitek 2", "Vitek 2"], ["BD Phoenix", "BD Phoenix"], ["MicroScan", "MicroScan"]], wu.autoInstrument)}</select>`, { forId: "idWorkup_autoInstrument" });
        if (key === "autoConfidence") return field("Panel Confidence", html`<select id="idWorkup_autoConfidence" data-bind="workup:autoConfidence">${selectOpts([["high", "Excellent / Good (≥95%)"], ["low_disc", "Low Discrimination (Split ID)"], ["unid", "Unidentified"]], wu.autoConfidence)}</select>`, { forId: "idWorkup_autoConfidence" });
        if (key === "autoOffline24hDone") return html`<div class="field"><label>24 h Offline Confirmation</label><label class="eligibility-check" style="min-height:34px;"><input id="idWorkup_autoOffline24hDone" type="checkbox"${wu.autoOffline24hDone ? raw(" checked") : ""} data-bind="workupBool:autoOffline24hDone" /> MRSA / VRE offline 24 h verified</label></div>`;
        if (key === "manualSystem") return field("Manual / API System", html`<select id="idWorkup_manualSystem" data-bind="workup:manualSystem">${selectOpts([["tubes", "Conventional Tubes"], ["api_20e", "API 20E (Enterobacterales)"], ["api_20ne", "API 20NE (NFB @ 30°C)"], ["an_ident", "AN-Ident / Anaerobe Panel"]], wu.manualSystem)}</select>`, { forId: "idWorkup_manualSystem" });
        if (key === "apiProfileCode") return field("API Profile Code", html`<input id="idWorkup_apiProfileCode" type="text" maxlength="16" placeholder="e.g., 5144572" value="${wu.apiProfileCode || ""}" data-bind="workup:apiProfileCode" />`, { forId: "idWorkup_apiProfileCode" });
        if (key === "apiMineralOil") return html`<div class="field"><label>API 20E Oil Overlay</label><label class="eligibility-check" style="min-height:34px;"><input id="idWorkup_apiMineralOil" type="checkbox"${wu.apiMineralOil ? raw(" checked") : ""} data-bind="workupBool:apiMineralOil" /> Oil on ADH/LDC/ODC/H₂S/URE</label></div>`;
        if (key === "api48hPrelimSent") return html`<div class="field"><label>API 20NE 48 h Hold</label><label class="eligibility-check" style="min-height:34px;"><input id="idWorkup_api48hPrelimSent" type="checkbox"${wu.api48hPrelimSent ? raw(" checked") : ""} data-bind="workupBool:api48hPrelimSent" /> 48 h preliminary report sent</label></div>`;
        if (key === "aerotolChocCo2") return field("Aerotol: CHOC/CO₂", html`<select id="idWorkup_aerotolChocCo2" data-bind="workup:aerotolChocCo2">${selectOpts([["", "—"], ["NG", "NG (Anaerobe)"], ["GROWTH", "Growth (Facultative)"]], wu.aerotolChocCo2)}</select>`, { forId: "idWorkup_aerotolChocCo2" });
        if (key === "aerotolBruAno2") return field("Aerotol: BRU/ANO₂", html`<select id="idWorkup_aerotolBruAno2" data-bind="workup:aerotolBruAno2">${selectOpts([["", "—"], ["GROWTH", "Growth"], ["NG", "NG"]], wu.aerotolBruAno2)}</select>`, { forId: "idWorkup_aerotolBruAno2" });
        return "";
      };

      const primaryCard = card(
        html`Primary Morphology, Purity &amp; Growth — ${iso.label}`,
        html`<div class="flex-row">
          ${iso.purityPlate === "mixed" ? badge("badge-err", "Mixed Purity — Repeat") : iso.purityPlate === "pure" ? badge("badge-ok", "Pure") : ""}
          ${org ? badge("badge-blue", `Confirmed: ${org.shortName}`) : badge("badge-neutral", "Unconfirmed ID")}
        </div>`,
        html`<div class="card-body stack-md">
          ${ie.safetyAlerts.map(a => callout("err", "Biosafety Alert:", a))}
          ${ie.warnings.map(w => callout("warn", "Caution:", w))}
          <div class="form-grid">
            ${field("Isolate Label", html`<input id="idLabel" type="text" value="${iso.label}" data-bind="iso:label" />`, { forId: "idLabel" })}
            ${field("Gram Stain Shape", html`<select id="idGramShape" data-bind="iso:gramShape">${selectOpts([["", "—"], ["gpc", "GPC (cocci)"], ["gpb", "GPB (bacilli)"], ["gnb", "GNB (bacilli)"], ["gncb", "GNCB (coccobacilli)"], ["gndc", "GNDC (diplococci)"]], iso.gramShape)}</select>`, { forId: "idGramShape" })}
            ${field("Oxygen / Atmosphere", html`<select id="idOxygen" data-bind="iso:oxygen">${selectOpts([["", "—"], ["obligate_aerobe", "Obligate Aerobe"], ["fac_anaerobe", "Facultative Anaerobe"], ["capnophile", "Capnophile (5% CO₂)"], ["anaerobe", "Obligate Anaerobe"]], iso.oxygen)}</select>`, { forId: "idOxygen" })}
            ${field("Hemolysis (BAP)", html`<select id="idHemo" data-bind="iso:hemolysis">${selectOpts([["", "—"], ["NH", "NH (non-hemolytic)"], ["AH", "αH (alpha)"], ["BH", "βH (beta)"]], iso.hemolysis)}</select>`, { forId: "idHemo" })}
            ${field("MAC Growth", html`<select id="idMac" data-bind="iso:macGrowth">${selectOpts([["", "—"], ["LF", "LF (lactose fermenter)"], ["NLF", "NLF (non-lactose)"], ["NG", "NG (no growth)"]], iso.macGrowth)}</select>`, { forId: "idMac" })}
            ${field("Purity Plate (BAPpp / MACpp)", html`<select id="idPurityPlate" data-bind="iso:purityPlate">${selectOpts([["pure", "Pure"], ["mixed", "Mixed (Blocks ID/AST)"], ["pending", "Pending"]], iso.purityPlate)}</select>`, { forId: "idPurityPlate" })}
            ${field("ID Method", html`<select id="idMethodSelect" data-bind="iso:idMethod">${selectOpts(Object.entries(Config.ID_METHODS).map(([k, m]) => [k, m.label]), plan.methodKey)}</select>`, { forId: "idMethodSelect" })}
            ${field("Confirmed Organism", html`<select id="idConfirmedOrg" data-bind="iso:confirmedOrganismId"><option value="">— Select organism —</option>${selectOpts(Config.ORGANISMS.map(o => [o.id, `${o.name}${o.clsiTable ? ` [${o.clsiTable}]` : ""}`]), iso.confirmedOrganismId)}</select>`, { forId: "idConfirmedOrg" })}
          </div>
          <div class="flex-row">
            <label class="eligibility-check"><input id="idChocOnly" type="checkbox"${iso.chocOnly ? raw(" checked") : ""} data-bind="isoBool:chocOnly" /> CHOC only (NG on BAP — fastidious)</label>
            <label class="eligibility-check"><input id="idSmearFromMac" type="checkbox"${iso.smearFromMac ? raw(" checked") : ""} data-bind="isoBool:smearFromMac" /> Smear taken from MAC (flagged error)</label>
            <label class="eligibility-check"><input id="idMedusaHead" type="checkbox"${bn.medusaHead ? raw(" checked") : ""} data-bind="benchBool:medusaHead" /> Medusa-head tenacious colony (B. anthracis flag)</label>
            <label class="eligibility-check"><input id="idFriedEgg" type="checkbox"${bn.friedEgg48h ? raw(" checked") : ""} data-bind="benchBool:friedEgg48h" /> 48 h fried-egg colony (Y. pestis flag)</label>
            <label class="eligibility-check"><input id="idSatellites" type="checkbox"${bn.satellitesStaph ? raw(" checked") : ""} data-bind="benchBool:satellitesStaph" /> Satellites around S. aureus streak</label>
          </div>
        </div>`,
      );

      const pendingReqCount = plan.requiredFollowUps.filter(r => !r.satisfied).length;
      const followUpCard = card(
        html`${plan.methodMeta.cardTitle}`,
        html`<div class="flex-row">
          ${badge("badge-blue", plan.methodMeta.shortLabel)}
          ${pendingReqCount > 0
            ? badge(plan.requiredFollowUps.some(r => !r.satisfied && r.severity === "ERROR") ? "badge-err" : "badge-warn", `${pendingReqCount} Follow-up(s) Required`)
            : plan.requiredFollowUps.length > 0 ? badge("badge-ok", "Follow-ups Complete") : badge("badge-neutral", `${plan.visibleBenchKeys.length} Bench Test(s)`)}
        </div>`,
        html`<div class="card-body stack-md" id="idFollowUpBody">
          ${callout(plan.methodBanner.tone, plan.methodBanner.title, plan.methodBanner.text)}
          ${plan.requiredFollowUps.length > 0 ? html`<div class="micro-followup-checklist" id="idFollowUpChecklist">
            <span class="result-box-label">Follow-up checklist:</span>
            ${plan.requiredFollowUps.map(req => {
              const cls = req.satisfied ? "is-ok" : req.severity === "ERROR" ? "is-err" : "is-warn";
              const icon = req.satisfied ? "✓" : req.severity === "ERROR" ? "✕" : "!";
              return html`<span class="micro-followup-pill ${cls}" title="${req.reason}">${icon} ${req.label}</span>`;
            })}
          </div>` : ""}
          ${plan.visibleWorkupKeys.length > 0 ? html`<div class="form-grid" id="idWorkupGrid">
            ${plan.visibleWorkupKeys.map(renderWorkupField)}
          </div>` : ""}
          ${plan.visibleSpotKeys.length > 0 ? html`
            <hr class="settings-section-divider" />
            <div class="micro-spot-grid" id="idSpotGrid">
              ${plan.visibleSpotKeys.map(k => {
                const def = Config.SPOT_TEST_MAP[k];
                const isExtra = plan.extraEnteredSpotKeys.includes(k);
                return field(
                  html`${def.label}${isExtra ? html`<span class="micro-entered-tag">Entered</span>` : ""}`,
                  html`<select data-bind="spot:${k}">${selectOpts(def.opts, sp[k])}</select>`,
                );
              })}
            </div>` : ""}
          <hr class="settings-section-divider" />
          ${plan.visibleBenchKeys.length > 0 ? html`<div class="form-grid" id="idBenchGrid">
            ${plan.visibleBenchKeys.map(k => {
              const def = Config.BENCH_TEST_MAP[k];
              const isExtra = plan.extraEnteredBenchKeys.includes(k);
              return field(
                html`${def.label}${isExtra ? html`<span class="micro-entered-tag">Entered</span>` : ""}`,
                html`<select data-bind="bench:${k}">${selectOpts(def.opts, bn[k])}</select>`,
              );
            })}
          </div>` : callout("ok", "No Routine Incubated Tubes Required:", `${plan.methodMeta.shortLabel} does not require additional incubated biochemical tubes for this organism and confidence level. Change ID Method or lower confidence to expand supplemental tests.`)}
        </div>`,
        { id: "idFollowUpCard" },
      );

      const matcherCard = card(
        html`Candidate Organism Matcher`,
        html`<span class="muted-note">${ie.topMatches.length} matching candidate(s)</span>`,
        html`<div class="card-body">
          <div class="ts-table-wrap">
            <table class="clin-table">
              <thead>
                <tr>
                  <th>Organism</th>
                  <th>CLSI Table</th>
                  <th>Match</th>
                  <th>Key Bench Notes &amp; Intrinsic Resistance</th>
                  <th style="width:110px;">Action</th>
                </tr>
              </thead>
              <tbody>
                ${ie.topMatches.length === 0
                  ? html`<tr data-k="empty"><td colspan="5" class="empty-state">Enter Gram stain, oxygen, MAC growth, or spot/bench tests above to rank candidate organisms.</td></tr>`
                  : ie.topMatches.map(({ org: cOrg, pct }) => html`<tr data-k="${cOrg.id}">
                    <td><strong><em>${cOrg.name}</em></strong></td>
                    <td>${cOrg.clsiTable ? badge("badge-blue", cOrg.clsiTable) : badge("badge-neutral", "No AST")}</td>
                    <td>${badge(pct >= 80 ? "badge-ok" : pct >= 55 ? "badge-warn" : "badge-neutral", `${pct}%`)}</td>
                    <td><span class="muted-note">${cOrg.notes}${cOrg.intrinsicR.length ? ` Intrinsic R: ${cOrg.intrinsicR.join(", ")}.` : ""}</span></td>
                    <td><button type="button" class="btn btn-sm${org?.id === cOrg.id ? " btn-primary" : ""}" data-act="confirmOrg" data-id="${cOrg.id}">${org?.id === cOrg.id ? "Confirmed" : "Confirm ID"}</button></td>
                  </tr>`)}
              </tbody>
            </table>
          </div>
        </div>`,
      );

      morph($("tab-identification"), html`${isolateSelectorStrip()}${primaryCard}${followUpCard}${matcherCard}`, syncActive);
    },

    /* TAB 3: AST & REPORTING */
    renderAstTab(ev, syncActive = false) {
      const iso = Actions.getActiveIsolate();
      const ae = ev.isolateEvals.find(x => x.id === iso?.id)?.astEval;
      if (!iso || !ae) return;
      const ast = iso.ast;
      const qc = ast.qc || {};
      const method = ast.method || "KB";
      const methodMeta = Config.AST_METHODS[method] || Config.AST_METHODS.KB;
      const org = ae.organism;
      const pills = method === "KB" ? KB_PILLS : MIC_PILLS;

      const astMainCard = card(
        html`Antimicrobial Susceptibility Testing${org ? html` — <em>${org.name}</em>` : ""}`,
        html`<div class="flex-row">
          ${ae.table ? badge("badge-blue", `CLSI ${ae.table.table} (${ae.table.edition})`) : ""}
          ${ae.qcInvalid ? badge("badge-err", "QC INVALID — Report Blocked") : ae.rows.some(r => !r.empty) ? badge("badge-ok", "QC Valid") : ""}
        </div>`,
        html`<div class="sub-toolbar">
          <div class="control-cluster">
            <label for="astMethodSelect">Method:</label>
            <select id="astMethodSelect" data-bind="ast:method">${selectOpts(Object.entries(Config.AST_METHODS).map(([k, m]) => [k, m.label]), method)}</select>
            <label for="astInoculum">Inoculum:</label>
            <select id="astInoculum" data-bind="ast:inoculum">${selectOpts([["colony", "Colony Susp. (#0.5 McF)"], ["broth", "Broth Log-Phase"]], ast.inoculum)}</select>
            <label for="astMedia">Media:</label>
            <select id="astMedia" data-bind="ast:media">${selectOpts(["MHA", "CAMHB", "HTM", "MH-F", "BMHA", "LHB"].map(m => [m, m]), ast.media)}</select>
            <label for="astAtmosphere">Atm:</label>
            <select id="astAtmosphere" data-bind="ast:atmosphere">${selectOpts(["Ambient", "5% CO2"].map(a => [a, a]), ast.atmosphere)}</select>
            <label for="astHours">Hrs:</label>
            <select id="astHours" data-bind="ast:hours">${selectOpts(["16-18", "16-20", "20-24", "24"].map(h => [h, h]), ast.hours)}</select>
          </div>
          <div class="no-print"><button type="button" class="btn btn-sm" data-act="clearAst"${ae.rows.some(r => !r.empty) ? "" : raw(" disabled")}>Clear AST</button></div>
        </div>
        <div class="method-ref-strip">
          <span>${methodMeta.ref}</span>
          ${ae.table ? html`<span>Std: <strong>${method === "KB" || method === "Etest" ? ae.table.mediaKb : ae.table.mediaMic}</strong> • ${ae.table.atmosphere} • ${ae.table.tempC}°C • ${method === "KB" ? ae.table.hoursKb : ae.table.hoursMic} h</span>` : ""}
        </div>
        <div class="card-body stack-md">
          <div class="ast-qc-bar" id="astQcBar">
            <span class="result-box-label">AST QC:</span>
            <label class="qc-inline">Purity <select data-bind="qc:purityPlate">${selectOpts([["pure", "Pure"], ["mixed", "Mixed"]], qc.purityPlate)}</select></label>
            ${method === "BMD" ? html`
              <label class="qc-inline">GC <select data-bind="qc:growthControl">${selectOpts([["turbid", "Turbid (OK)"], ["clear", "Clear (INVALID)"]], qc.growthControl)}</select></label>
              <label class="qc-inline">SC <select data-bind="qc:sterilityControl">${selectOpts([["clear", "Clear (OK)"], ["turbid", "Turbid (INVALID)"]], qc.sterilityControl)}</select></label>
              <label class="qc-inline">Skipped <select id="astQcSkipped" data-bind="qc:skippedWells">${selectOpts([["0", "0"], ["1", "1 (Caution)"], ["2+", "≥2 (INVALID)"]], qc.skippedWells)}</select></label>
            ` : ""}
            <label class="qc-inline">ATCC <select data-bind="qc:atccStatus">${selectOpts([["pass", "In Range"], ["fail_obvious", "Fail (Obvious Cause)"], ["fail_unknown", "Fail (No Obvious Cause)"]], qc.atccStatus)}</select></label>
            <label class="qc-inline">29212 SXT (mm) <input class="ctrl-cell-inp" type="text" placeholder=">20" value="${qc.atcc29212SxtMm || ""}" data-bind="qc:atcc29212SxtMm" /></label>
          </div>

          ${!org ? callout("info", "Confirm Organism First:", html`Go to <button type="button" class="btn btn-sm" data-act="goTab" data-tab="identification">Isolate ID</button> and confirm an organism to load its CLSI M100-Ed36 breakpoint table.`)
            : !ae.table ? callout("warn", "No Routine CLSI AST Table:", `${org.name} does not have a routine breakpoint table in the loaded library (${org.notes}).`)
            : html`
              <div class="ts-table-wrap">
                <table class="clin-table ast-table">
                  <thead>
                    <tr>
                      <th style="width:48px;">Tier</th>
                      <th>Antimicrobial Agent</th>
                      <th>Disk / Breakpoints (${keepUnits(methodMeta.unit)})</th>
                      <th class="phase-col" style="width:104px;">${method === "KB" ? "Zone (mm)" : html`MIC (${keepUnits("µg/mL")})`}</th>
                      <th class="phase-col" style="width:78px;">Raw</th>
                      <th>Override / Reporting Rule</th>
                      <th class="phase-col" style="width:94px;">Final LIS</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${ae.rows.map(r => {
                      const rowCls = !r.valid ? "row-invalid-cc" : r.finalInterp === "R" ? "row-err" : r.finalInterp === "I" || r.finalInterp === "SDD" ? "row-warn" : r.finalInterp === "S" && !r.suppressed ? "row-ok" : "";
                      const subBp = r.isCfoUti
                        ? "UTI surrogate: ≥15 / ≤14 mm | ≤16 / ≥32 µg/mL"
                        : fmtBpRange(r.row, method);
                      const noteText = r.error || r.overrideReason || r.suppressReason || r.roundedNote || r.row.notes;
                      const agentLabel = r.isCfoUti ? "Cefazolin (UTI Surrogate)" : r.row.agent;
                      return html`<tr data-k="${r.row.code}" class="${rowCls}">
                        <td>${tierBadge(r.row.tier)}</td>
                        <td><strong>${agentLabel}</strong>${r.row.diskContent && method === "KB" ? html` <span class="tube-hint">${r.row.diskContent}</span>` : ""}</td>
                        <td><span class="muted-note">${subBp}</span></td>
                        <td class="phase-col">
                          <input class="rxn-input${!r.valid ? " rxn-err" : r.rawInterp === "R" ? " rxn-pos" : ""}" type="text" maxlength="10"
                            data-ast-code="${r.row.code}" value="${r.rawVal}" placeholder="${method === "KB" ? "mm" : "µg/mL"}"
                            ${!r.valid ? raw(' aria-invalid="true"') : ""} />
                        </td>
                        <td class="phase-col">${r.empty ? html`<span class="muted-note">·</span>` : interpBadge(r.rawInterp)}</td>
                        <td><span class="muted-note">${noteText}</span></td>
                        <td class="phase-col">${r.empty && !r.overrideReason ? html`<span class="muted-note">·</span>` : r.suppressed ? badge("badge-neutral", "Suppressed", r.suppressReason) : interpBadge(r.displayInterp)}</td>
                      </tr>`;
                    })}
                  </tbody>
                </table>
              </div>
              <div class="quick-grade-bar no-print">
                <div class="muted-note"><strong>Quick ${method === "KB" ? "Zone (mm)" : "MIC (µg/mL)"}:</strong> Focus an input and press <kbd>Enter</kbd> / arrow keys to advance, or click:</div>
                <div class="grade-pills" id="astQuickPills">
                  ${pills.map(g => html`<button type="button" class="grade-pill" data-act="quickAst" data-val="${g}">${g}</button>`)}
                  <button type="button" class="grade-pill" data-act="quickAst" data-val="">Clear</button>
                </div>
              </div>
            `}
        </div>`,
      );

      const reportPreviewCard = html`<div class="results-grid">
        <div class="card">
          <div class="card-header"><div class="card-title">Final Clinician LIS Report Preview</div>${ae.finalReportRows.length ? badge("badge-ok", `${ae.finalReportRows.length} Reported`) : badge("badge-neutral", "0 Reported")}</div>
          <div class="card-body stack-sm">
            ${ae.icAlerts.map(a => callout("err", "Infection Control:", a))}
            ${ae.finalReportRows.length === 0
              ? ae.qcInvalid
                ? html`<div class="empty-state">All AST results are blocked by failed QC — repeat testing before reporting.</div>`
                : ae.suppressedRows.length > 0
                  ? html`<div class="empty-state">All entered results are suppressed (see Cascade &amp; Selective Suppression Audit).</div>`
                  : html`<div class="empty-state">No reportable results yet. Enter AST readings above.</div>`
              : html`<div class="ts-table-wrap"><table class="clin-table">
                  <thead><tr><th>Agent</th><th class="phase-col">Value</th><th class="phase-col">Interp</th></tr></thead>
                  <tbody>${ae.finalReportRows.map(r => html`<tr data-k="rep:${r.row.code}">
                    <td><strong>${r.isCfoUti ? "Cefazolin (UTI Surrogate)" : r.row.agent}</strong>${r.overrideReason ? html` <span class="muted-note">(${r.overrideReason})</span>` : ""}</td>
                    <td class="phase-col mono-bold">${r.displayValue || "—"}</td>
                    <td class="phase-col">${interpBadge(r.displayInterp)}</td>
                  </tr>`)}</tbody>
                </table></div>`}
            ${ae.mandatoryComments.length > 0 ? html`<div class="stack-sm" style="margin-top:0.35rem;">
              <span class="result-box-label">Mandatory LIS Comments</span>
              ${ae.mandatoryComments.map(c => html`<div class="ro3-item">${c}</div>`)}
            </div>` : ""}
          </div>
        </div>
        <div class="card">
          <div class="card-header"><div class="card-title">Cascade &amp; Selective Suppression Audit</div>${badge("badge-neutral", `${ae.suppressedRows.length} Suppressed`)}</div>
          <div class="card-body">
            ${ae.suppressedRows.length === 0 ? html`<div class="empty-state">No results suppressed by cascade, selective, or QC rules.</div>`
              : html`<div class="stack-sm">${ae.suppressedRows.map(r => html`<div class="ro3-item flex-between">
                  <span><strong>${r.isCfoUti ? "Cefazolin (UTI Surrogate)" : r.row.agent}</strong> <span class="muted-note">(${r.displayValue || r.rawVal || "—"}, raw ${r.rawInterp})</span></span>
                  <span class="muted-note">${r.suppressReason}</span>
                </div>`)}</div>`}
          </div>
        </div>
      </div>`;

      morph($("tab-ast"), html`${isolateSelectorStrip()}${astMainCard}${reportPreviewCard}`, syncActive);
    },

    /* TAB 4: MDRO & CONFIRMATORY */
    renderMdroTab(ev, syncActive = false) {
      const iso = Actions.getActiveIsolate();
      const ae = ev.isolateEvals.find(x => x.id === iso?.id)?.astEval;
      if (!iso || !ae) return;
      const m = iso.mdro;
      const mr = ae.mdro;
      const ind = new Set(mr.indicated || []);
      const cardCls = (k) => ind.has(k) ? "dat-card-indicated" : "";
      const heroCls = (b) => b === "badge-err" ? "is-pos" : b === "badge-warn" ? "is-warn" : b === "badge-ok" ? "is-ok" : "";

      const banner = ind.size > 0
        ? callout("warn", "Indicated Confirmatory Assay(s):", `Based on the current isolate ID and AST profile, review: ${[...ind].map(k => ({ mrsa: "MRSA/BORSA", dTest: "D-Test", vreHlar: "VRE/HLAR", prsp: "PRSP", esblAmpc: "ESBL/AmpC", cro: "CRO (mCIM/eCIM)", cefinase: "Cefinase" }[k] || k)).join(", ")}.`)
        : callout("neutral", "Confirmatory MDRO Assays:", "Enter confirmatory test data below as indicated by organism ID and primary AST. Highlighted amber cards are auto-triggered by the AST tab.");

      const mrsaCard = card(
        html`MRSA / mecC / BORSA / CoNS Panel`,
        html`<div class="flex-row">${badge(mr.mrsa.cls, mr.mrsa.label)}<button type="button" class="btn btn-sm no-print" data-act="clearMdro" data-panel="mrsa">Clear</button></div>`,
        html`<div class="card-body stack-sm">
          <div class="form-grid" style="grid-template-columns: repeat(auto-fit, minmax(125px, 1fr));">
            ${field("FOX 30 µg (mm)", html`<input id="mdroMrFoxMm" type="text" placeholder="≤21 SA" value="${m.mrsa.foxMm}" data-bind="mdro:mrsa:foxMm" />`, { forId: "mdroMrFoxMm" })}
            ${field("OX MIC (2% NaCl)", html`<input id="mdroMrOxMic" type="text" placeholder="µg/mL" value="${m.mrsa.oxMic}" data-bind="mdro:mrsa:oxMic" />`, { forId: "mdroMrOxMic" })}
            ${field("OX 6 µg/mL Screen", html`<select id="mdroMrOx6" data-bind="mdro:mrsa:ox6AgarScreen">${selectOpts([["", "—"], ["NEG", "NG (Neg)"], ["POS", "Growth (Pos)"]], m.mrsa.ox6AgarScreen)}</select>`, { forId: "mdroMrOx6" })}
            ${field("PBP2a Latex", html`<select data-bind="mdro:mrsa:pbp2aLatex">${selectOpts([["", "—"], ["POS", "POS"], ["NEG", "NEG"]], m.mrsa.pbp2aLatex)}</select>`)}
            ${field("mecA PCR", html`<select data-bind="mdro:mrsa:mecAPcr">${selectOpts([["", "—"], ["POS", "POS"], ["NEG", "NEG"]], m.mrsa.mecAPcr)}</select>`)}
            ${field("mecC PCR", html`<select data-bind="mdro:mrsa:mecCPcr">${selectOpts([["", "—"], ["POS", "POS"], ["NEG", "NEG"]], m.mrsa.mecCPcr)}</select>`)}
            ${field("Amox-Clav", html`<select data-bind="mdro:mrsa:amcInterp">${selectOpts([["", "—"], ["S", "S"], ["R", "R"]], m.mrsa.amcInterp)}</select>`)}
          </div>
          ${mr.mrsa.details.map(d => html`<div class="ro3-item">${d}</div>`)}
        </div>`,
        { cls: cardCls("mrsa") },
      );

      const dTestCard = card(
        html`Inducible Clindamycin Resistance (D-Test)`,
        html`<div class="flex-row">${badge(mr.dTest.cls, mr.dTest.label)}<button type="button" class="btn btn-sm no-print" data-act="clearMdro" data-panel="dTest">Clear</button></div>`,
        html`<div class="card-body stack-sm">
          <div class="form-grid" style="grid-template-columns: repeat(auto-fit, minmax(125px, 1fr));">
            ${field("ERY (15 µg)", html`<select data-bind="mdro:dTest:eryInterp">${selectOpts([["", "—"], ["S", "S"], ["I", "I"], ["R", "R"]], m.dTest.eryInterp)}</select>`)}
            ${field("CLI (2 µg)", html`<select data-bind="mdro:dTest:cliInterp">${selectOpts([["", "—"], ["S", "S"], ["I", "I"], ["R", "R"]], m.dTest.cliInterp)}</select>`)}
            ${field("Spacing (mm)", html`<input id="mdroDtSpacing" type="text" placeholder="15–26 / 12" value="${m.dTest.spacingMm}" data-bind="mdro:dTest:spacingMm" />`, { forId: "mdroDtSpacing" })}
            ${field("D-Zone Result", html`<select data-bind="mdro:dTest:result">${selectOpts([["", "—"], ["POS", "POS (Flattened)"], ["NEG", "NEG (Round)"]], m.dTest.result)}</select>`)}
          </div>
          ${mr.dTest.details.map(d => html`<div class="ro3-item">${d}</div>`)}
        </div>`,
        { cls: cardCls("dTest") },
      );

      const vreCard = card(
        html`VRE &amp; High-Level Aminoglycoside Resistance (HLAR)`,
        html`<div class="flex-row">${badge(mr.vreHlar.cls, mr.vreHlar.label)}<button type="button" class="btn btn-sm no-print" data-act="clearMdro" data-panel="vreHlar">Clear</button></div>`,
        html`<div class="card-body stack-sm">
          <div class="form-grid" style="grid-template-columns: repeat(auto-fit, minmax(125px, 1fr));">
            ${field("BHI + 6 µg/mL VAN", html`<select data-bind="mdro:vreHlar:bhi6Vanc">${selectOpts([["", "—"], ["NEG", "NG (Neg)"], ["POS", "Growth (Pos)"]], m.vreHlar.bhi6Vanc)}</select>`)}
            ${field("VAN MIC (µg/mL)", html`<input id="mdroVhVanMic" type="text" placeholder="e.g., 128" value="${m.vreHlar.vanMic}" data-bind="mdro:vreHlar:vanMic" />`, { forId: "mdroVhVanMic" })}
            ${field("Teicoplanin", html`<select data-bind="mdro:vreHlar:teicoInterp">${selectOpts([["", "—"], ["S", "S (vanB/C)"], ["R", "R (vanA)"]], m.vreHlar.teicoInterp)}</select>`)}
            ${field("Yellow Pigment", html`<select data-bind="mdro:vreHlar:yellowPigment">${selectOpts([["", "—"], ["NEG", "NEG"], ["POS", "POS (vanC)"]], m.vreHlar.yellowPigment)}</select>`)}
            ${field("Motility", html`<select data-bind="mdro:vreHlar:motility">${selectOpts([["", "—"], ["NEG", "NEG"], ["POS", "POS"]], m.vreHlar.motility)}</select>`)}
            ${field("2-hr Xylose", html`<select data-bind="mdro:vreHlar:xylose2hr">${selectOpts([["", "—"], ["NEG", "NEG"], ["POS", "POS (E. gall)"]], m.vreHlar.xylose2hr)}</select>`)}
            ${field("HLAR Gent Method", html`<select data-bind="mdro:vreHlar:hlarGenMethod">${selectOpts([["KB", "KB 120 µg"], ["BHI", "BHI 500"]], m.vreHlar.hlarGenMethod)}</select>`)}
            ${m.vreHlar.hlarGenMethod === "BHI"
              ? field("HLAR Gent Val", html`<select id="mdroVhHlarGen" data-bind="mdro:vreHlar:hlarGenVal">${selectOpts([["", "—"], ["NEG", "NEG (No Growth)"], ["POS", "POS (Growth)"]], m.vreHlar.hlarGenVal)}</select>`, { forId: "mdroVhHlarGen" })
              : field("HLAR Gent Val", html`<input id="mdroVhHlarGen" type="text" placeholder="mm (≥10 S)" value="${m.vreHlar.hlarGenVal}" data-bind="mdro:vreHlar:hlarGenVal" />`, { forId: "mdroVhHlarGen" })}
            ${field("HLAR Strep Method", html`<select data-bind="mdro:vreHlar:hlarStrMethod">${selectOpts([["KB", "KB 300 µg"], ["BHI", "BHI Dil."]], m.vreHlar.hlarStrMethod)}</select>`)}
            ${m.vreHlar.hlarStrMethod === "BHI"
              ? field("HLAR Strep Val", html`<select id="mdroVhHlarStr" data-bind="mdro:vreHlar:hlarStrVal">${selectOpts([["", "—"], ["NEG", "NEG (No Growth)"], ["POS", "POS (Growth)"]], m.vreHlar.hlarStrVal)}</select>`, { forId: "mdroVhHlarStr" })
              : field("HLAR Strep Val", html`<input id="mdroVhHlarStr" type="text" placeholder="mm (≥10 S)" value="${m.vreHlar.hlarStrVal}" data-bind="mdro:vreHlar:hlarStrVal" />`, { forId: "mdroVhHlarStr" })}
          </div>
          <label class="eligibility-check" style="font-size:12px;"><input id="mdroVhStr48" type="checkbox"${m.vreHlar.hlarStr48hConfirmed ? raw(" checked") : ""} data-bind="mdroBool:vreHlar:hlarStr48hConfirmed" /> BHI Streptomycin negative held full 48 h</label>
          ${mr.vreHlar.details.map(d => html`<div class="ro3-item">${d}</div>`)}
          ${mr.vreHlar.hlarSummary ? html`<div class="ro3-item"><strong>HLAR:</strong> ${mr.vreHlar.hlarSummary}</div>` : ""}
        </div>`,
        { cls: cardCls("vreHlar") },
      );

      const prspCard = card(
        html`PRSP — 3-Breakpoint Penicillin &amp; Cephem Calculator`,
        html`<div class="flex-row">${badge(mr.prsp.cls, mr.prsp.label)}<button type="button" class="btn btn-sm no-print" data-act="clearMdro" data-panel="prsp">Clear</button></div>`,
        html`<div class="card-body stack-sm">
          <div class="form-grid" style="grid-template-columns: repeat(auto-fit, minmax(125px, 1fr));">
            ${field("OX 1 µg (mm, non-CSF)", html`<input id="mdroPrOx1" type="text" placeholder="≥20 S / ≤19 MIC" value="${m.prsp.ox1DiskMm}" data-bind="mdro:prsp:ox1DiskMm" />`, { forId: "mdroPrOx1" })}
            ${field("Penicillin MIC", html`<input id="mdroPrPenMic" type="text" placeholder="e.g., 0.38" value="${m.prsp.penMic}" data-bind="mdro:prsp:penMic" />`, { forId: "mdroPrPenMic" })}
            ${field("Ceftriaxone MIC", html`<input id="mdroPrCroMic" type="text" placeholder="µg/mL" value="${m.prsp.croMic}" data-bind="mdro:prsp:croMic" />`, { forId: "mdroPrCroMic" })}
            ${field("Cefotaxime MIC", html`<input id="mdroPrCtxMic" type="text" placeholder="µg/mL" value="${m.prsp.ctxMic}" data-bind="mdro:prsp:ctxMic" />`, { forId: "mdroPrCtxMic" })}
            ${field("Meropenem MIC", html`<input id="mdroPrMemMic" type="text" placeholder="µg/mL" value="${m.prsp.memMic}" data-bind="mdro:prsp:memMic" />`, { forId: "mdroPrMemMic" })}
          </div>
          ${mr.prsp.penSets || mr.prsp.cephSets || mr.prsp.memSet ? html`<div class="ts-table-wrap"><table class="clin-table">
            <thead><tr><th>Drug</th><th class="phase-col">Reported MIC</th><th class="phase-col">Meningitis</th><th class="phase-col">Non-Men IV</th><th class="phase-col">Oral</th></tr></thead>
            <tbody>
              ${mr.prsp.penSets ? html`<tr><td><strong>Penicillin</strong>${mr.prsp.penSets.rounded ? html` <span class="muted-note">(rounded UP from ${mr.prsp.penSets.raw})</span>` : ""}</td><td class="phase-col mono-bold">${mr.prsp.penSets.reported}</td><td class="phase-col">${interpBadge(mr.prsp.penSets.men)}</td><td class="phase-col">${interpBadge(mr.prsp.penSets.nonMen)}</td><td class="phase-col">${interpBadge(mr.prsp.penSets.oral)}</td></tr>` : ""}
              ${Object.values(mr.prsp.cephSets || {}).map(c => html`<tr><td><strong>${c.name}</strong></td><td class="phase-col mono-bold">${c.reported}</td><td class="phase-col">${interpBadge(c.men)}</td><td class="phase-col">${interpBadge(c.nonMen)}</td><td class="phase-col">—</td></tr>`)}
              ${mr.prsp.memSet ? html`<tr><td><strong>Meropenem</strong>${mr.prsp.memSet.rounded ? html` <span class="muted-note">(rounded UP from ${mr.prsp.memSet.raw})</span>` : ""}</td><td class="phase-col mono-bold">${mr.prsp.memSet.reported}</td><td class="phase-col">${interpBadge(mr.prsp.memSet.interp)}</td><td class="phase-col">${interpBadge(mr.prsp.memSet.interp)}</td><td class="phase-col">—</td></tr>` : ""}
            </tbody>
          </table></div>` : ""}
          ${mr.prsp.details.map(d => html`<div class="ro3-item">${d}</div>`)}
        </div>`,
        { cls: cardCls("prsp") },
      );

      const esblCard = card(
        html`ESBL / AmpC &amp; 4-Disc MASTDISC`,
        html`<div class="flex-row">${badge(mr.esblAmpc.cls, mr.esblAmpc.label)}<button type="button" class="btn btn-sm no-print" data-act="clearMdro" data-panel="esblAmpc">Clear</button></div>`,
        html`<div class="card-body stack-sm">
          <div class="dat-hero ${heroCls(mr.esblAmpc.cls)}">${mr.esblAmpc.label}</div>
          <div class="form-grid" style="grid-template-columns: repeat(auto-fit, minmax(110px, 1fr));">
            ${field("CAZ (mm)", html`<input type="text" placeholder="mm" value="${m.esblAmpc.cazMm}" data-bind="mdro:esblAmpc:cazMm" />`)}
            ${field("CAZ+CA (mm)", html`<input type="text" placeholder="mm" value="${m.esblAmpc.cazCaMm}" data-bind="mdro:esblAmpc:cazCaMm" />`)}
            ${field("CTX (mm)", html`<input type="text" placeholder="mm" value="${m.esblAmpc.ctxMm}" data-bind="mdro:esblAmpc:ctxMm" />`)}
            ${field("CTX+CA (mm)", html`<input type="text" placeholder="mm" value="${m.esblAmpc.ctxCaMm}" data-bind="mdro:esblAmpc:ctxCaMm" />`)}
            ${field("CAZ MIC", html`<input type="text" placeholder="µg/mL" value="${m.esblAmpc.cazMic}" data-bind="mdro:esblAmpc:cazMic" />`)}
            ${field("CAZ+CA MIC", html`<input type="text" placeholder="µg/mL" value="${m.esblAmpc.cazCaMic}" data-bind="mdro:esblAmpc:cazCaMic" />`)}
            ${field("CTX MIC", html`<input type="text" placeholder="µg/mL" value="${m.esblAmpc.ctxMic}" data-bind="mdro:esblAmpc:ctxMic" />`)}
            ${field("CTX+CA MIC", html`<input type="text" placeholder="µg/mL" value="${m.esblAmpc.ctxCaMic}" data-bind="mdro:esblAmpc:ctxCaMic" />`)}
            ${field("MAST A (CPD)", html`<input type="text" placeholder="mm" value="${m.esblAmpc.mastA}" data-bind="mdro:esblAmpc:mastA" />`)}
            ${field("MAST B (+CA)", html`<input type="text" placeholder="mm" value="${m.esblAmpc.mastB}" data-bind="mdro:esblAmpc:mastB" />`)}
            ${field("MAST C (+CX)", html`<input type="text" placeholder="mm" value="${m.esblAmpc.mastC}" data-bind="mdro:esblAmpc:mastC" />`)}
            ${field("MAST D (Both)", html`<input type="text" placeholder="mm" value="${m.esblAmpc.mastD}" data-bind="mdro:esblAmpc:mastD" />`)}
            ${field("CC-DDS Δ mm", html`<input type="text" placeholder="≥4" value="${m.esblAmpc.ccDdsDiffMm}" data-bind="mdro:esblAmpc:ccDdsDiffMm" />`)}
            ${field("Boronic Δ mm", html`<input type="text" placeholder="≥5" value="${m.esblAmpc.boronicDiffMm}" data-bind="mdro:esblAmpc:boronicDiffMm" />`)}
            ${field("Tris-EDTA", html`<select data-bind="mdro:esblAmpc:trisEdta">${selectOpts([["", "—"], ["NEG", "NEG"], ["POS", "POS"]], m.esblAmpc.trisEdta)}</select>`)}
          </div>
          ${mr.esblAmpc.details.map(d => html`<div class="ro3-item">${d}</div>`)}
        </div>`,
        { cls: cardCls("esblAmpc") },
      );

      const croCard = card(
        html`CRO / Carbapenemases (mCIM, eCIM, CarbaNP, CARBA 5)`,
        html`<div class="flex-row">${badge(mr.cro.cls, mr.cro.label)}<button type="button" class="btn btn-sm no-print" data-act="clearMdro" data-panel="cro">Clear</button></div>`,
        html`<div class="card-body stack-sm">
          <div class="dat-hero ${heroCls(mr.cro.cls)}">${mr.cro.label}</div>
          <div class="form-grid" style="grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));">
            ${field("mCIM (mm)", html`<input id="mdroCrMcim" type="text" placeholder="≤15 POS / ≥19 NEG" value="${m.cro.mcimMm}" data-bind="mdro:cro:mcimMm" />`, { forId: "mdroCrMcim" })}
            ${field("eCIM (mm, +EDTA)", html`<input id="mdroCrEcim" type="text" placeholder="Enterobact. only" value="${m.cro.ecimMm}" data-bind="mdro:cro:ecimMm" />`, { forId: "mdroCrEcim" })}
            ${field("CarbaNP (2 h)", html`<select data-bind="mdro:cro:carbaNp">${selectOpts([["", "—"], ["NEG", "NEG (Red)"], ["POS", "POS (Yellow)"]], m.cro.carbaNp)}</select>`)}
            ${field("Soln B Age (days)", html`<input id="mdroCrSolnAge" type="number" min="0" placeholder="≤3 days" value="${m.cro.carbaNpSolnBAgeDays}" data-bind="mdro:cro:carbaNpSolnBAgeDays" />`, { forId: "mdroCrSolnAge" })}
          </div>
          <div class="flex-row">
            <span class="result-box-label">NG-Test CARBA 5 Bands:</span>
            ${["KPC", "OXA-48", "VIM", "IMP", "NDM"].map(b => html`<label class="eligibility-check" style="font-size:12px;">
              <input type="checkbox"${(m.cro.carba5Bands || []).includes(b) ? raw(" checked") : ""} data-act="toggleCarba5" data-band="${b}" /> ${b}
            </label>`)}
          </div>
          ${mr.cro.details.map(d => html`<div class="ro3-item">${d}</div>`)}
        </div>`,
        { cls: cardCls("cro") },
      );

      const cefinaseCard = card(
        html`Direct Nitrocefin (Cefinase) &amp; BLNAR`,
        html`<div class="flex-row">${badge(mr.cefinase.cls, mr.cefinase.label)}<button type="button" class="btn btn-sm no-print" data-act="clearMdro" data-panel="cefinase">Clear</button></div>`,
        html`<div class="card-body stack-sm">
          <div class="micro-spot-grid">
            ${field("Cefinase Result", html`<select data-bind="mdro:cefinase:result">${selectOpts([["", "—"], ["NEG", "NEG"], ["POS", "POS"]], m.cefinase.result)}</select>`)}
            ${field("Zone Edge (Staph PEN)", html`<select data-bind="mdro:cefinase:zoneEdge">${selectOpts([["", "—"], ["beach", "Beach (Fuzzy / S)"], ["cliff", "Cliff (Sharp / R)"]], m.cefinase.zoneEdge)}</select>`)}
            ${field("Organism Group", html`<input type="text" value="${ae.organism?.shortName || "Unconfirmed"}" disabled />`)}
          </div>
          ${mr.cefinase.details.map(d => html`<div class="ro3-item">${d}</div>`)}
        </div>`,
        { cls: cardCls("cefinase") },
      );

      morph($("tab-mdro"), html`${isolateSelectorStrip()}${banner}${esblCard}${croCard}${mrsaCard}${dTestCard}${vreCard}${prspCard}${cefinaseCard}`, syncActive);
    },

    /* TAB 5: SETTINGS & CLSI BREAKPOINT LIBRARY */
    renderSettingsTab(syncActive = false) {
      const s = Store.settingsUi.draft;
      const dirty = Store.settingsUi.dirty;
      const lib = Store.library || [];
      const lui = Store.libraryUi;
      const query = String(lui.search || "").trim().toLowerCase();
      const filtered = lib
        .filter(t => lui.groupFilter === "ALL" || t.group === lui.groupFilter)
        .filter(t => !query || `${t.table} ${t.name} ${t.group} ${t.rows.map(r => `${r.code} ${r.agent}`).join(" ")}`.toLowerCase().includes(query))
        .sort((a, b) => {
          const k = lui.sort.key;
          const va = k === "rows" ? a.rows.length : String(a[k] || "").toLowerCase();
          const vb = k === "rows" ? b.rows.length : String(b[k] || "").toLowerCase();
          const cmp = va < vb ? -1 : va > vb ? 1 : 0;
          return lui.sort.dir === "desc" ? -cmp : cmp;
        });
      const groups = [...new Set(lib.map(t => t.group))].sort();
      const sortArrow = (k) => lui.sort.key === k ? (lui.sort.dir === "desc" ? "▼" : "▲") : "↕";
      const totalRules = lib.reduce((sum, t) => sum + t.rows.length, 0);

      const actionBar = html`<div class="settings-action-bar${dirty ? " is-dirty" : ""}">
        <div><strong>Clinical Policy &amp; Breakpoint Settings</strong> <span class="muted-note">${dirty ? "• Unsaved changes" : "• Saved to browser storage"}</span></div>
        <div class="flex-row">
          <button type="button" class="btn btn-sm" data-act="discardSettings"${dirty ? "" : raw(" disabled")}>Discard</button>
          <button type="button" class="btn btn-sm" data-act="resetSettings">Reset Defaults</button>
          <button type="button" class="btn btn-sm btn-primary" data-act="saveSettings"${dirty ? "" : raw(" disabled")}>Save Settings</button>
        </div>
      </div>`;

      const policyCard = card(
        html`Clinical Reporting Policy`,
        badge(Storage.areSettingsEqual(Store.settings, Config.buildDefaultSettings()) ? "badge-ok" : "badge-blue", Storage.areSettingsEqual(Store.settings, Config.buildDefaultSettings()) ? "CLSI Defaults" : "Customized"),
        html`<div class="card-body">
          <div class="marking-grid">
            <label class="radio-card"><input type="checkbox"${s.cascadeReporting ? raw(" checked") : ""} data-bind="setBool:cascadeReporting" /><div><strong>Cascade Reporting</strong><div class="muted-note">Hide Tier 2/3 Susceptible agents when lower-tier agents test S (never suppresses I/SDD/R).</div></div></label>
            <label class="radio-card"><input type="checkbox"${s.selectiveReporting ? raw(" checked") : ""} data-bind="setBool:selectiveReporting" /><div><strong>Selective Reporting</strong><div class="muted-note">Enforce site/age/organism rules (urine-only, CSF Table 1E, no respiratory DAP, no pediatric FQ).</div></div></label>
            <label class="radio-card"><input type="checkbox"${s.autoRoundEtestUp ? raw(" checked") : ""} data-bind="setBool:autoRoundEtestUp" /><div><strong>Auto-Round Etest Half-Stops UP</strong><div class="muted-note">Round intermediate gradient diffusion values up to the next standard 2-fold dilution (e.g., 0.38 → 0.5).</div></div></label>
            <label class="radio-card"><input type="checkbox"${s.showUrineCaret ? raw(" checked") : ""} data-bind="setBool:showUrineCaret" /><div><strong>Show Urine Caret (I^)</strong><div class="muted-note">Append ^ to Intermediate categories for agents that concentrate in urine.</div></div></label>
            <label class="radio-card"><input type="checkbox"${s.highMdroFacility ? raw(" checked") : ""} data-bind="setBool:highMdroFacility" /><div><strong>High-MDRO Facility (Tier 3)</strong><div class="muted-note">Flag institutional high-MDRO testing workflow for carbapenems and reserve agents.</div></div></label>
            <div class="radio-card" style="flex-direction:column; gap:0.35rem; cursor:default;">
              <strong>ESBL Reporting Policy</strong>
              <select class="rb-type" style="width:100%;" data-bind="set:esblOverridePolicy">
                ${selectOpts([["override_all_r", "Override pen/ceph/ATM to R"], ["revised_bp_comment", "Report MICs + ESBL comment"]], s.esblOverridePolicy)}
              </select>
            </div>
          </div>
        </div>`,
      );

      const libCard = card(
        html`CLSI M100-Ed36 Breakpoint Library`,
        html`<div class="flex-row">
          ${badge("badge-blue", `${lib.length} Tables • ${totalRules} Breakpoints`)}
          <button type="button" class="btn btn-sm" data-act="importLib">Import CSV</button>
          <button type="button" class="btn btn-sm" data-act="reloadLib">Reload Library Folder</button>
        </div>`,
        html`<div class="card-body">
          <div class="library-toolbar">
            <div class="library-filters">
              <input id="libSearch" type="search" placeholder="Search table, organism, or drug..." value="${lui.search}" data-bind="lib:search" />
              <select id="libGroup" data-bind="lib:groupFilter">
                <option value="ALL">All Groups</option>
                ${groups.map(g => html`<option value="${g}"${lui.groupFilter === g ? raw(" selected") : ""}>${g}</option>`)}
              </select>
            </div>
          </div>
          <div class="lib-table-wrapper">
            <table class="lib-table micro-lib-table">
              <colgroup>
                <col class="micro-lib-col-table" />
                <col class="micro-lib-col-name" />
                <col class="micro-lib-col-group" />
                <col class="micro-lib-col-media" />
                <col class="micro-lib-col-rows" />
                <col class="micro-lib-col-actions" />
              </colgroup>
              <thead>
                <tr>
                  <th class="sortable${lui.sort.key === "table" ? " sort-active" : ""}" data-act="sortLib" data-key="table">Table <span class="sort-indicator">${sortArrow("table")}</span></th>
                  <th class="sortable${lui.sort.key === "name" ? " sort-active" : ""}" data-act="sortLib" data-key="name">Organism Group <span class="sort-indicator">${sortArrow("name")}</span></th>
                  <th class="sortable${lui.sort.key === "group" ? " sort-active" : ""}" data-act="sortLib" data-key="group">Category <span class="sort-indicator">${sortArrow("group")}</span></th>
                  <th>Media / Atm</th>
                  <th class="sortable${lui.sort.key === "rows" ? " sort-active" : ""}" data-act="sortLib" data-key="rows">Agents <span class="sort-indicator">${sortArrow("rows")}</span></th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                ${filtered.length === 0
                  ? html`<tr data-k="empty"><td colspan="6" class="empty-state">No CLSI breakpoint tables match your filter.</td></tr>`
                  : filtered.map(t => {
                  const exp = lui.expandedIds.has(t.id);
                  return html`
                    <tr class="lib-lot-row${exp ? " expanded" : ""}" data-k="lib:${t.id}" data-act="toggleLibRow" data-id="${t.id}">
                      <td class="mono-bold">${t.table}</td>
                      <td><div class="lib-name-cell"><span class="lib-chevron">${exp ? "▾" : "▸"}</span><strong>${t.name}</strong></div></td>
                      <td>${t.group}</td>
                      <td><span class="muted-note">${t.mediaKb}/${t.mediaMic} · ${t.atmosphere}</span></td>
                      <td>${badge("badge-neutral", `${t.rows.length}`)}</td>
                      <td><div class="lib-actions-row">
                        <button type="button" class="btn btn-sm" data-act="exportLibCsv" data-id="${t.id}">Export CSV</button>
                      </div></td>
                    </tr>
                    ${exp ? html`<tr class="lib-expand-row" data-k="exp:${t.id}"><td colspan="6">
                      <div class="lib-expand-wrap">
                        <div class="lib-expand-meta"><span>Edition: <strong>${t.edition}</strong> • ${t.tempC}°C • KB ${t.hoursKb} h / MIC ${t.hoursMic} h</span></div>
                        <div class="ts-table-wrap"><table class="clin-table">
                          <thead><tr><th>Tier</th><th>Code</th><th>Agent</th><th>Disk</th><th>KB (mm)</th><th>MIC (${keepUnits("µg/mL")})</th><th>Rule / Notes</th></tr></thead>
                          <tbody>${t.rows.map(r => html`<tr>
                            <td>${tierBadge(r.tier)}</td>
                            <td class="mono-bold">${r.code}</td>
                            <td>${r.agent}</td>
                            <td>${r.diskContent || "—"}</td>
                            <td class="muted-note">${fmtBpRange(r, "KB")}</td>
                            <td class="muted-note">${fmtBpRange(r, "BMD")}</td>
                            <td class="muted-note">${r.notes}</td>
                          </tr>`)}</tbody>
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
        badge("badge-neutral", `${lib.length} Library Tables • ${Storage.areSettingsEqual(Store.settings, Config.buildDefaultSettings()) ? "CLSI Defaults" : "Custom Policy"}`),
        html`<div class="card-body">
          <div class="settings-cache-row">
            <span class="muted-note">Clearing cache removes saved browser settings and library edits, then reloads all CSV tables fresh from <code>clsi_library/</code>.</span>
            <button type="button" class="btn btn-sm btn-danger" data-act="clearCache">Clear Cache</button>
          </div>
        </div>`,
      );

      morph($("tab-settings"), html`${actionBar}${policyCard}${libCard}${sysCard}`, syncActive);
    },

    render({ syncActive = false } = {}) {
      const ev = Actions.getEvaluation();
      const valModel = UI.buildValidationModel(ev);
      UI.renderSummaryBar(ev, valModel);
      UI.renderNavBadges(ev);
      const tab = Store.ui.activeTab;
      if (tab === "culture") UI.renderCultureTab(ev, syncActive);
      else if (tab === "identification") UI.renderIdTab(ev, syncActive);
      else if (tab === "ast") UI.renderAstTab(ev, syncActive);
      else if (tab === "mdro") UI.renderMdroTab(ev, syncActive);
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
      UI.renderCultureTab(ev, syncActive);
      UI.renderIdTab(ev, syncActive);
      UI.renderAstTab(ev, syncActive);
      UI.renderMdroTab(ev, syncActive);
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
      $$(".nav-tab").forEach(b => { b.classList.toggle("active", b.dataset.tab === tab); });
      $$(".tab-view").forEach(v => { v.classList.toggle("active", v.id === `tab-${tab}`); });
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

  Object.assign(Micro, { UI });
})(window.Micro = window.Micro || {});
