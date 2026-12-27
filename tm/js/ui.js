(function (TM) {
  "use strict";

  const {
    $, $$, hasOwn, isPlainObj, lowTrim, addIssue,
    makeEmptyAboRhTyping, makeEmptyDat,
    Config, Utils, esc, CE, Storage, Store, Actions,
    clearEditorUiState, SCREEN_STATUS_MAP,
  } = TM;

  /* MODULE 6: UI RENDERERS, UNIFIED ANTIGRAM TABLE & PATCHERS */
  const UI = {
    restoreSelection(el, focusObj) {
      if (!el) return;
      el.focus({ preventScroll: true });
      if (typeof el.setSelectionRange === "function") {
        const len = el.value.length;
        el.setSelectionRange(Math.min(focusObj?.selectionStart ?? len, len), Math.min(focusObj?.selectionEnd ?? len, len));
      }
    },
    expBadgeHtml(expDate, suffixMode = false) {
      if (!expDate) return suffixMode ? `<span class="muted-note">—</span>` : "";
      const exp = Utils.isExpiredDate(expDate);
      const txt = suffixMode ? `${esc(expDate)}${exp ? " (Expired)" : ""}` : `${exp ? "Expired: " : "Exp: "}${esc(expDate)}`;
      return `<span class="badge ${exp ? "badge-err" : "badge-ok"}">${txt}</span>`;
    },
    lotOptionHtml: (l, selected = false) => {
      const exp = Utils.isExpiredDate(l.expDate);
      const expPrefix = exp ? `⚠ [EXPIRED ${l.expDate}] ` : "";
      return `<option value="${esc(l.id)}"${selected ? " selected" : ""}>${esc(expPrefix)}${esc(l.name)} (${esc(l.concentration)}) — Lot ${esc(l.lotNumber)}</option>`;
    },
    populateLotSelect(sel, type, reqConc, activeId) {
      const matching = Store.library.filter(l => l.type === type && l.concentration === reqConc);
      if (matching.length === 0) { sel.innerHTML = `<option value="">No ${reqConc} ${type} lots in Library</option>`; return matching; }
      const ph = !activeId ? `<option value="" selected>— Select a ${reqConc} ${type} Lot —</option>` : "";
      sel.innerHTML = ph + matching.map(l => UI.lotOptionHtml(l, l.id === activeId)).join("");
      return matching;
    },
    getTubeLabelInfo() {
      const pt = Store.caseState?.patient || {};
      const isDonor = pt.specimenType === "donor";
      const rawId = String(pt.tsNumber || "").trim();
      if (isDonor) {
        return {
          isDonor: true,
          suspLabel: Utils.getUnitSuffix(rawId, 6) || "Last 6 digits",
          tubePrefix: Utils.getUnitSuffix(rawId, 3) || "Last 3",
        };
      }
      const lastName = String(pt.name || "").split(",")[0].trim();
      return {
        isDonor: false,
        suspLabel: [lastName, rawId ? `TS# ${rawId}` : ""].filter(Boolean).join(", ") || "Last Name, TS#",
        tubePrefix: rawId || "TS#",
      };
    },
    hasAnyPatientDemo(p = Store.caseState?.patient || {}, aboRes = null) {
      return Boolean(
        [p.name, p.mrn, p.dob, p.tsNumber, p.collectionDate, p.testingDate, p.techInitials].some(v => String(v || "").trim()) ||
        p.transfusedLast3Mo || (p.specimenType && p.specimenType !== "adult") ||
        Boolean(aboRes?.effectiveAboRh || aboRes?.hasAnyEntry || p.aboRh)
      );
    },

    measureStickyOffsets() {
      const header = document.querySelector(".app-header"), summaryBar = $("patientSummaryBar"), root = document.documentElement;
      if (!header) return;
      const getH = el => el.getBoundingClientRect().height || el.offsetHeight || 0;
      const h = getH(header);
      if (h > 0) root.style.setProperty("--header-height", `${h}px`);
      if (summaryBar) {
        const sh = getH(summaryBar);
        if (sh > 0) root.style.setProperty("--summary-bar-height", `${Math.max(0, sh - 1)}px`);
      }
    },
    syncHeaderHeightOffset() {
      const header = document.querySelector(".app-header"), summaryBar = $("patientSummaryBar");
      if (!header) return;
      const update = () => { UI.measureStickyOffsets(); UI.syncStickySummaryVisibility(); };
      update();
      const ro = new ResizeObserver(update);
      ro.observe(header);
      if (summaryBar) ro.observe(summaryBar);
    },
    setStickyValidationExpanded(expanded) {
      const drawer = $("stickyValidationDrawer"), toggle = $("stickyValidationToggle"), hint = $("stickyValidationHintText");
      if (!drawer || !toggle) return;
      const isOpen = Boolean(expanded);
      drawer.classList.toggle("collapsed", !isOpen);
      toggle.setAttribute("aria-expanded", String(isOpen));
      if (hint) hint.textContent = isOpen ? "Click to collapse" : "Click to expand";
    },
    updateSummaryBarActionLabel(hasAnyDemoOverride) {
      const jumpBtn = $("btnJumpToPatient");
      if (!jumpBtn) return;
      const hasAnyDemo = typeof hasAnyDemoOverride === "boolean" ? hasAnyDemoOverride : UI.hasAnyPatientDemo();
      const arrow = (Store.ui.activeTab || "type-screen") === "type-screen" ? "↑" : "←";
      jumpBtn.textContent = `${arrow} ${hasAnyDemo ? "Edit Patient" : "Enter Patient"}`;
    },
    renderPatientSummaryBar(resOverride = null) {
      const identityEl = $("patientSummaryIdentity"), metaEl = $("patientSummaryMeta"), clinicalEl = $("patientSummaryClinical"), eligEl = $("patientSummaryElig");
      if (!identityEl || !metaEl || !eligEl) return;
      const res = resOverride || Actions.getLastInvestigationResult();
      const abo = res.aboRhResult;
      const p = Store.caseState?.patient || {}, trim = v => String(v || "").trim();
      const name = trim(p.name), mrn = trim(p.mrn), dob = trim(p.dob), tsNumber = trim(p.tsNumber);
      const coll = trim(p.collectionDate), test = trim(p.testingDate), tech = trim(p.techInitials), transfused = Boolean(p.transfusedLast3Mo);
      const isDonor = p.specimenType === "donor";
      const hasAnyDemo = UI.hasAnyPatientDemo(p, abo);

      const userIcon = `<span class="psb-icon" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg></span>`;
      const nameHtml = name ? `<span class="psb-name" title="${esc(name)}">${esc(name)}</span>` : `<span class="psb-name is-empty">${isDonor ? "Donor Specimen" : hasAnyDemo ? "Unnamed Patient" : "No Patient Entered"}</span>`;

      let aboText = "", aboPillCls = "psb-abo-pill is-empty", aboIcon = "";
      if (abo.effectiveAboRh) {
        aboText = abo.finalRhStatus === "weak_d_pos" ? `${abo.effectiveAboRh} (Wk D)` : abo.effectiveAboRh;
        aboPillCls = /\bNeg\b/i.test(abo.effectiveAboRh) ? "psb-abo-pill is-rh-neg" : "psb-abo-pill";
      } else if (abo.overallStatus === "error") {
        aboText = abo.aboStatus === "discrepancy" ? "Discrepancy" : "Invalid";
        aboPillCls = "psb-abo-pill is-error";
        aboIcon = `<span aria-hidden="true">⚠</span>`;
      } else if (abo.overallStatus === "pending") {
        aboText = abo.finalRhStatus === "weak_d_indicated" ? "Weak D Req" : "Pending";
        aboPillCls = "psb-abo-pill is-pending";
      }
      const aboHtml = `<span class="${aboPillCls}" title="${esc(abo.overallLabel)}"><span class="psb-abo-k">ABO/Rh</span>${aboIcon}<span>${esc(aboText || "—")}</span></span>`;
      identityEl.innerHTML = `${userIcon}${nameHtml}${aboHtml}`;

      const chip = (label, val) => `<span class="psb-item"><span class="psb-label">${label}</span><span class="${val ? "psb-val mono-bold" : "psb-val is-empty"}">${val ? esc(val) : "—"}</span></span>`;
      metaEl.innerHTML = [
        chip("MRN", mrn),
        ...(dob ? [chip("DOB", dob)] : []),
        chip(isDonor ? "Donor #" : "TS#", tsNumber),
        chip("Coll", coll),
        chip("Test", test),
        chip("Tech", tech),
      ].join("");

      if (clinicalEl) {
        const clinChips = [];
        if (res.screenStatus && res.screenStatus !== "awaiting") {
          const scrMap = {
            positive: ["badge-warn", "Screen: Positive"],
            negative: ["badge-ok", "Screen: Negative"],
            incomplete: ["badge-warn", "Screen: Incomplete"],
            invalid: ["badge-err", "Screen: Invalid"],
          };
          const [sCls, sTxt] = scrMap[res.screenStatus] || ["badge-neutral", "Screen: Pending"];
          clinChips.push(`<span class="badge ${sCls}">${sTxt}</span>`);
        }
        if (res.suspected?.length > 0) {
          const abLabels = res.suspected.map(ag => CE.formatSuspectedAntibodyText(ag, Boolean(res.ro3[ag]?.met)));
          const abCls = res.contradictions?.length > 0 ? "badge-err" : "badge-warn";
          clinChips.push(`<span class="badge ${abCls}" title="Suspected antibody specificity (antigen-negative units required)">⚠ ${esc(abLabels.join(", "))}</span>`);
        }
        if (res.remainingCros?.length > 0) {
          const shown = res.remainingCros.slice(0, 3).join(", ");
          const more = res.remainingCros.length > 3 ? ` +${res.remainingCros.length - 3}` : "";
          clinChips.push(`<span class="badge badge-blue" title="Remaining Cannot Rule Out antigens: ${esc(res.remainingCros.join(", "))}">CRO: ${esc(shown + more)}</span>`);
        }
        clinicalEl.innerHTML = clinChips.join("");
      }

      eligEl.innerHTML = transfused ? `<span class="badge badge-warn">⚠ Transfused ≤ 3 Mo (Pheno Ineligible)</span>`
        : hasAnyDemo ? `<span class="badge badge-ok">Pheno Eligible</span>` : `<span class="badge badge-neutral">Awaiting Patient Info</span>`;
      UI.updateSummaryBarActionLabel(hasAnyDemo);
    },
    syncStickySummaryVisibility() {
      const bar = $("patientSummaryBar"), demoRow = $("patientSummaryDemoRow"), valStrip = $("stickyValidationStrip");
      const valToggle = $("stickyValidationToggle"), demoSection = $("patientDemographicsSection"), sec1ValBar = $("validationBar");
      const header = document.querySelector(".app-header"), jumpBtn = $("btnJumpToPatient");
      if (!bar) return;

      const activeTab = Store.ui.activeTab || "type-screen";
      const isSettings = activeTab === "settings";
      const isClinicalNonTs = activeTab !== "type-screen" && !isSettings;
      let shouldShow = Boolean(Store.ui.summaryBarVisible), shouldShowVal = Boolean(Store.ui.stickyValidationVisible);
      if (isSettings) {
        shouldShow = false; shouldShowVal = false;
      } else if (isClinicalNonTs) {
        shouldShow = true; shouldShowVal = true;
      } else if (demoSection) {
        const headerH = header ? header.getBoundingClientRect().height : 62;
        const demoBottom = demoSection.getBoundingClientRect().bottom;
        if (demoBottom <= headerH + 6) shouldShow = true;
        else if (demoBottom > headerH + 14) shouldShow = false;
        if (!shouldShow) shouldShowVal = false;
        else if (sec1ValBar) {
          const dockBottom = headerH + (demoRow ? demoRow.getBoundingClientRect().height : 38);
          const valTop = sec1ValBar.getBoundingClientRect().top;
          if (valTop <= dockBottom + 2) shouldShowVal = true;
          else if (valTop > dockBottom + 8) shouldShowVal = false;
        } else shouldShowVal = true;
      } else { shouldShow = false; shouldShowVal = false; }

      const valVisChanged = Store.ui.stickyValidationVisible !== shouldShowVal;
      Store.ui.summaryBarVisible = shouldShow; Store.ui.stickyValidationVisible = shouldShowVal;
      document.documentElement.classList.toggle("has-persistent-summary-bar", isClinicalNonTs);
      document.documentElement.classList.toggle("has-sticky-summary", shouldShow);
      bar.classList.toggle("is-visible", shouldShow);
      bar.setAttribute("aria-hidden", String(!shouldShow));
      if (jumpBtn) jumpBtn.tabIndex = shouldShow ? 0 : -1;
      if (demoSection) demoSection.classList.remove("is-docked");
      if (valStrip) { valStrip.classList.toggle("is-val-visible", shouldShowVal); valStrip.setAttribute("aria-hidden", String(!shouldShowVal)); }
      if (valToggle) valToggle.tabIndex = shouldShowVal ? 0 : -1;
      if (!shouldShowVal) UI.setStickyValidationExpanded(false);
      if (sec1ValBar) sec1ValBar.classList.remove("is-docked");
      if (valVisChanged || isClinicalNonTs || isSettings) UI.measureStickyOffsets();
    },
    jumpToPatientDemographics() {
      UI.setStickyValidationExpanded(false);
      const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if ((Store.ui.activeTab || "type-screen") !== "type-screen") { Store.ui.tabScrollY["type-screen"] = 0; UI.switchTab("type-screen"); }
      window.scrollTo({ top: 0, behavior: prefersReduced ? "auto" : "smooth" });
      const demoSection = $("patientDemographicsSection");
      if (demoSection) {
        demoSection.classList.remove("is-highlighted");
        void demoSection.offsetWidth;
        demoSection.classList.add("is-highlighted");
        setTimeout(() => demoSection.classList.remove("is-highlighted"), 1200);
      }
      $("ptName")?.focus({ preventScroll: true });
    },
    syncAppBranding() {
      document.title = Config.APP_TITLE;
      $$("[data-app-title]").forEach(el => { el.textContent = Config.APP_TITLE; });
      $$("[data-app-version]").forEach(el => { el.textContent = Config.APP_VERSION; });
    },
    formatAntigenHtml(ag) { const k = String(ag ?? ""); return hasOwn(Config.ANTIGEN_HTML, k) ? Config.ANTIGEN_HTML[k] : esc(k); },
    formatAntiHtml: (ag) => `Anti-${UI.formatAntigenHtml(ag)}`,
    formatRhHtml: (rh) => esc(rh).replace(/R(1w|1W|[012z]|o)|r(y)/g, (_, rSub, ry) => ry ? "r<sup>y</sup>" : (rSub === "1w" || rSub === "1W") ? "R<sub>1</sub><sup>w</sup>" : rSub === "o" ? "R<sub>0</sub>" : `R<sub>${rSub}</sub>`),
    buildSystemHeaderCells(antigens) {
      const agToSys = {};
      Config.SYSTEM_GROUPS.forEach(g => g.antigens.forEach(a => { agToSys[a] = g.name; }));
      const runs = [];
      antigens.forEach(ag => {
        const sys = agToSys[ag] || "OTHER";
        if (runs.length > 0 && runs[runs.length - 1].sys === sys) runs[runs.length - 1].count++;
        else runs.push({ sys, count: 1 });
      });
      return runs.map(r => `<th colspan="${r.count}">${esc(r.sys)}</th>`).join("");
    },
    getPhaseInputClass(val, phase, reactions) {
      const low = lowTrim(val), isBad = low === "o" || !Config.VALID_REACTION_GRADES.has(low);
      const isCc = Config.NON_REACTION_PHASES.has(phase.toLowerCase()), ccSt = CE.getCheckCellStatus(reactions);
      const isBadCc = isCc && (ccSt === "missing" || ccSt === "invalid_low");
      const isMissingReq = !isCc && CE.hasAnyRowEntry(reactions) && Config.NOT_TESTED_GRADES.has(low);
      const isPos = !isCc && CE.isPositiveReaction(val);
      return `rxn-input ${isBad || isBadCc || isMissingReq ? "rxn-err" : isPos ? "rxn-pos" : ""}`;
    },
    getPhaseCellMeta(val, phase, reactions) {
      const low = lowTrim(val), isEmpty = Config.NOT_TESTED_GRADES.has(low);
      const isCc = Config.NON_REACTION_PHASES.has(phase.toLowerCase());
      const cls = UI.getPhaseInputClass(val, phase, reactions);
      if (!isCc) {
        const missingReq = CE.hasAnyRowEntry(reactions) && isEmpty;
        return { cls, placeholder: missingReq ? "Req" : "·", naLocked: false, naReason: "" };
      }
      const ahgEntry = Object.entries(reactions || {}).find(([p]) => lowTrim(p) === "ahg");
      const ahgVal = ahgEntry ? ahgEntry[1] : "";
      const ahgPos = CE.isPositiveReaction(ahgVal);
      const ccSt = CE.getCheckCellStatus(reactions);
      if (ahgPos && isEmpty) {
        return { cls, placeholder: "N/A", naLocked: true, naReason: "Not applicable — AHG is positive" };
      }
      if (ccSt === "missing" || ccSt === "invalid_low") {
        return { cls, placeholder: "≥ 2+", naLocked: false, naReason: "" };
      }
      return { cls, placeholder: "If AHG 0", naLocked: false, naReason: "" };
    },
    buildPhaseCellInnerHtml(scope, rowType, cellId, phase, reactions, readOnly = false) {
      const val = reactions[phase] ?? "";
      const meta = UI.getPhaseCellMeta(val, phase, reactions);
      if (readOnly) {
        if (meta.naLocked) return `<span class="na-cell" data-phase="${esc(phase)}" title="${esc(meta.naReason)}">N/A</span>`;
        const cls = `${meta.cls.replace("rxn-input", "rxn-readonly")}${!val ? " rxn-empty" : ""}`.trim();
        return `<span class="${cls}" data-phase="${esc(phase)}">${esc(val || "·")}</span>`;
      }
      if (meta.naLocked) {
        return `<span class="na-cell" title="${esc(meta.naReason)}">N/A</span>`;
      }
      return `<input class="${meta.cls}" type="text" maxlength="5" data-scope="${esc(scope)}" data-row-type="${esc(rowType)}" data-cell-id="${esc(cellId)}" data-phase="${esc(phase)}" value="${esc(val)}" placeholder="${esc(meta.placeholder)}" />`;
    },
    rxnColCls: (single, i) => single ? "col-rxn" : `col-rxn-multi ${i === 0 ? "col-rxn-first" : ""}`,
    rowRxnStateCls: (rxns) => CE.isRowInvalid(rxns) ? "row-invalid-cc" : CE.isCellValidPositive(rxns) ? "row-positive" : "",
    buildTopMarksCellsHtml: (antigens, phases, topMarks, hasRxns) =>
      `<th colspan="3" class="row-label-right">${esc(topMarks.label)}</th>${antigens.map(ag => topMarks.renderCell(ag)).join("")}${hasRxns ? `<th colspan="${phases.length}" class="top-mark-filler"></th>` : ""}`,
    buildBottomCellsHtml(antigens, phases, bottomReqs) {
      const single = phases.length === 1;
      const cells = antigens.map(ag => {
        const info = bottomReqs(ag), shortTxt = isPlainObj(info) ? info.short : info, fullTxt = isPlainObj(info) ? info.full : "";
        const title = fullTxt && fullTxt !== shortTxt ? ` title="Still needed: ${esc(fullTxt)}"` : "";
        return `<td${title}>${esc(shortTxt || "")}</td>`;
      }).join("");
      return `<td colspan="3" class="row-label-right">Still Needed:</td>${cells}${phases.map((_, i) => `<td class="${UI.rxnColCls(single, i)}"></td>`).join("")}`;
    },
    patchPhaseInputsInRow(tr, rxns, syncValues, activeEl) {
      const phaseTds = tr.querySelectorAll("td[data-phase-cell]");
      if (phaseTds.length > 0) {
        phaseTds.forEach(td => {
          const p = td.dataset.phaseCell, val = rxns[p] ?? "";
          const isReadOnly = td.dataset.readonly === "1";
          const meta = UI.getPhaseCellMeta(val, p, rxns);
          if (isReadOnly) {
            td.innerHTML = UI.buildPhaseCellInnerHtml("", "", "", p, rxns, true);
            return;
          }
          const inp = td.querySelector(".rxn-input");
          if (meta.naLocked) {
            if (inp && inp !== activeEl) {
              td.innerHTML = `<span class="na-cell" title="${esc(meta.naReason)}">N/A</span>`;
            } else if (inp) {
              if (inp.className !== meta.cls) inp.className = meta.cls;
              if (inp.placeholder !== meta.placeholder) inp.placeholder = meta.placeholder;
            }
            return;
          }
          if (!inp) {
            td.innerHTML = UI.buildPhaseCellInnerHtml(td.dataset.scope || "", td.dataset.rowType || "", td.dataset.cellId || "", p, rxns, false);
            return;
          }
          if ((syncValues || inp !== activeEl) && inp.value !== val) inp.value = val;
          if (inp.className !== meta.cls) inp.className = meta.cls;
          if (inp.placeholder !== meta.placeholder) inp.placeholder = meta.placeholder;
        });
        return;
      }
      tr.querySelectorAll(".rxn-input").forEach(inp => {
        const p = inp.dataset.phase, val = rxns[p] ?? "";
        const meta = UI.getPhaseCellMeta(val, p, rxns);
        if ((syncValues || inp !== activeEl) && inp.value !== val) inp.value = val;
        if (inp.className !== meta.cls) inp.className = meta.cls;
        if (inp.placeholder !== meta.placeholder) inp.placeholder = meta.placeholder;
      });
      tr.querySelectorAll(".rxn-readonly").forEach(span => {
        const p = span.dataset.phase, val = rxns[p] ?? "";
        const txt = val || "·";
        if (span.textContent !== txt) span.textContent = txt;
        const base = UI.getPhaseInputClass(val, p, rxns).replace("rxn-input", "rxn-readonly");
        const nextCls = `${base}${!val ? " rxn-empty" : ""}`.trim();
        if (span.className !== nextCls) span.className = nextCls;
      });
    },
    getFollowupTopMarks: (newlyRuledOut) => ({ label: "Now Ruled Out:", renderCell: ag => `<th>${newlyRuledOut[ag] ? "X" : ""}</th>` }),
    getPanelTableOpts(res) {
      const { antigens, panelPhases, acReactions, initialCells, initialStates, initialMarkings, followupTracking, hasAnyTested } = res;
      return {
        metaHeading: "Panel Cell Profile", rxnHeading: "Test Results", antigens, cells: initialCells, phases: panelPhases, scope: "panel", markings: initialMarkings,
        topMarks: {
          label: "Exclusion:",
          renderCell: ag => {
            if (!hasAnyTested) return "<th></th>";
            const sym = CE.getTopExclusionSymbol(initialStates[ag]);
            if (sym === "X") return "<th>X</th>";
            const ft = followupTracking[ag];
            if (ft && ft.cells.length > 0) {
              const tagCls = ft.conflict ? "fu-tag fu-tag-conflict" : ft.complete ? "fu-tag" : "fu-tag fu-tag-partial";
              const tip = ft.conflict ? `Clinical discrepancy: negative follow-up cell(s) ${ft.cells.join(", ")} carry suspected ${ag}`
                : ft.complete ? `Ruled out on follow-up by ${ft.cells.join(", ")}` : `Contributing toward exclusion (incomplete): ${ft.cells.join(", ")}`;
              const tags = ft.cells.map(lbl => `<span class="${tagCls}">${esc(lbl).replace(/-/g, "-<wbr>")}</span>`).join("");
              return `<th title="${esc(tip)}"><div class="fu-tag-stack">${tags}</div></th>`;
            }
            return sym === "■" ? "<th>■</th>" : "<th></th>";
          },
        },
        antigenHeaderClasses: ag => { const s = hasAnyTested ? CE.getTopExclusionSymbol(initialStates[ag]) : ""; return s === "O" ? "ag-circled" : s === "X" ? "ag-excluded" : ""; },
        autocontrolRow: { reactions: acReactions },
        bottomReqs: ag => hasAnyTested ? CE.getRemainingExclusionInfo(initialStates[ag]) : { short: "", full: "" },
      };
    },
    buildAntigramTableHtml({ metaHeading, rxnHeading = null, antigens, cells, phases = [], scope = null, markings = {}, topMarks = null, antigenHeaderClasses = null, autocontrolRow = null, bottomReqs = null, readOnly = false }) {
      const hasRxns = phases.length > 0 && (scope !== null || readOnly), single = phases.length === 1;
      const colgroup = `<colgroup><col class="col-w-cell" /><col class="col-w-rh" /><col class="col-w-donor" />${antigens.map(() => `<col class="col-w-ag" />`).join("")}${hasRxns ? phases.map(() => `<col class="col-w-rxn" />`).join("") : ""}</colgroup>`;
      const topRow = topMarks ? `<tr class="row-top-marks">${UI.buildTopMarksCellsHtml(antigens, phases, topMarks, hasRxns)}</tr>` : "";
      const agHeads = antigens.map(ag => {
        const fmt = UI.formatAntigenHtml(ag);
        return `<th class="${Config.ENZYME_SHADED.has(ag) ? "enzyme-col" : ""} ${antigenHeaderClasses ? antigenHeaderClasses(ag) : ""}" data-ag-header="${esc(ag)}">${antigenHeaderClasses ? `<span class="ag-label"><span>${fmt}</span></span>` : fmt}</th>`;
      }).join("");
      const rxnHeads = hasRxns ? phases.map((p, i) => `<th class="${UI.rxnColCls(single, i)}">${esc(p)}</th>`).join("") : "";
      const rxnTd = (rowType, cellId, rxns, p, i) => {
        const inner = UI.buildPhaseCellInnerHtml(scope || "", rowType, cellId, p, rxns, readOnly);
        if (readOnly) {
          return `<td class="${UI.rxnColCls(single, i)}" data-phase-cell="${esc(p)}" data-readonly="1">${inner}</td>`;
        }
        return `<td class="${UI.rxnColCls(single, i)}" data-phase-cell="${esc(p)}" data-scope="${esc(scope)}" data-row-type="${esc(rowType)}" data-cell-id="${esc(cellId)}">${inner}</td>`;
      };
      const bodyRows = cells.map(cell => {
        const agTds = antigens.map(ag => `<td class="ag-cell ${Config.ENZYME_SHADED.has(ag) ? "enzyme-col" : ""}" data-ag-td="${esc(ag)}"><div class="ag-cell-inner"><span class="ag-val">${esc(cell.antigens?.[ag] ?? "/")}</span><span class="zyg-mark">${esc(markings[cell.cellId]?.[ag] || "")}</span></div></td>`).join("");
        const rxnTds = hasRxns ? phases.map((p, i) => rxnTd("cell", cell.cellId, cell.reactions, p, i)).join("") : "";
        return `<tr class="${hasRxns ? UI.rowRxnStateCls(cell.reactions) : ""}" data-ag-row-cell="${esc(cell.cellId)}"><td class="col-cell">${esc(cell.cellId)}</td><td class="col-rh">${cell.rh ? UI.formatRhHtml(cell.rh) : (hasRxns ? "" : "—")}</td><td class="col-donor">${esc(cell.donor || (hasRxns ? "" : "—"))}</td>${agTds}${rxnTds}</tr>`;
      }).join("");
      const acRow = autocontrolRow && hasRxns
        ? `<tr class="row-autocontrol ${UI.rowRxnStateCls(autocontrolRow.reactions)}"><td class="col-cell">AC</td><td class="col-rh">Patient</td><td class="col-donor">Autocontrol</td><td colspan="${antigens.length}" class="ac-desc-cell">Patient RBCs + Patient Plasma (concurrent with panel)</td>${phases.map((p, i) => rxnTd("autocontrol", "AC", autocontrolRow.reactions, p, i)).join("")}</tr>`
        : "";
      const bottomRow = bottomReqs && hasRxns ? `<tr class="row-bottom">${UI.buildBottomCellsHtml(antigens, phases, bottomReqs)}</tr>` : "";
      return `<table class="antigram">${colgroup}
        <thead>
          <tr class="row-systems"><th colspan="3" class="meta-head">${esc(metaHeading)}</th>${UI.buildSystemHeaderCells(antigens)}${hasRxns ? `<th colspan="${phases.length}" class="rxn-head">${esc(rxnHeading || "Test Results")}</th>` : ""}</tr>
          ${topRow}
          <tr class="row-antigens"><th class="col-cell">Cell</th><th class="col-rh">Rh-hr</th><th class="col-donor">Donor #</th>${agHeads}${rxnHeads}</tr>
        </thead>
        <tbody>${bodyRows}${acRow}${bottomRow}</tbody>
      </table>`;
    },
    patchAntigramTable(container, { antigens, cells, phases = [], markings = {}, topMarks = null, antigenHeaderClasses = null, autocontrolRow = null, bottomReqs = null, syncValues = false }) {
      const tbl = container?.querySelector?.("table.antigram");
      if (!tbl) return false;
      const rowEls = $$("tr[data-ag-row-cell]", tbl);
      if (rowEls.length !== cells.length || cells.some((c, i) => rowEls[i].dataset.agRowCell !== String(c.cellId))) return false;
      if (topMarks) { const tr = tbl.querySelector("tr.row-top-marks"); if (tr) tr.innerHTML = UI.buildTopMarksCellsHtml(antigens, phases, topMarks, phases.length > 0); }
      if (antigenHeaderClasses) {
        tbl.querySelectorAll("th[data-ag-header]").forEach(th => {
          const ag = th.dataset.agHeader;
          th.className = `${Config.ENZYME_SHADED.has(ag) ? "enzyme-col" : ""} ${antigenHeaderClasses(ag) || ""}`.trim();
        });
      }
      const activeEl = document.activeElement;
      cells.forEach((cell, i) => {
        const tr = rowEls[i];
        tr.className = UI.rowRxnStateCls(cell.reactions);
        tr.querySelectorAll("td[data-ag-td]").forEach(td => {
          const mark = markings[cell.cellId]?.[td.dataset.agTd] || "", el = td.querySelector(".zyg-mark");
          if (el && el.textContent !== mark) el.textContent = mark;
        });
        UI.patchPhaseInputsInRow(tr, cell.reactions, syncValues, activeEl);
      });
      if (autocontrolRow) {
        const acTr = tbl.querySelector("tr.row-autocontrol");
        if (acTr) {
          acTr.className = `row-autocontrol ${UI.rowRxnStateCls(autocontrolRow.reactions)}`.trim();
          UI.patchPhaseInputsInRow(acTr, autocontrolRow.reactions, syncValues, activeEl);
        }
      }
      if (bottomReqs) { const tr = tbl.querySelector("tr.row-bottom"); if (tr) tr.innerHTML = UI.buildBottomCellsHtml(antigens, phases, bottomReqs); }
      return true;
    },
    buildFollowupOutcomeHtml(evalResult, sourceLabel, showNoneWhenEmpty = false) {
      const { newlyRuledOut, partialContributed, duplicateExclusionDonors, ro3Additions, contradictions, unexplainedPos } = evalResult;
      const fmtMap = m => Object.entries(m).map(([ag, cids]) => `${UI.formatAntiHtml(ag)} (${esc(cids.join(", "))})`);
      const ruledList = fmtMap(newlyRuledOut), partialList = fmtMap(partialContributed);
      const dupCells = [...new Set(Object.values(duplicateExclusionDonors || {}).flat())];
      const ro3List = Object.entries(ro3Additions).map(([ag, add]) => {
        const parts = [...(add.pos.length ? [`pos: ${add.pos.join(", ")}`] : []), ...(add.neg.length ? [`neg: ${add.neg.join(", ")}`] : [])];
        return `${UI.formatAntiHtml(ag)} [${esc(parts.join("; "))}]`;
      });
      const conflictList = (contradictions || []).map(c => `${UI.formatAntiHtml(c.antigen)} neg on ${esc(c.cellLabel)}`);
      if (!(ruledList.length || partialList.length || dupCells.length || ro3List.length || conflictList.length || unexplainedPos?.length) && !showNoneWhenEmpty) return "";
      return [
        (ruledList.length || showNoneWhenEmpty) ? `<div><strong>Now ruled out${sourceLabel ? ` by ${esc(sourceLabel)}` : ""}:</strong> ${ruledList.length ? `<span class="outcome-ok">${ruledList.join(", ")}</span>` : "None"}</div>` : "",
        partialList.length ? `<div><strong>Contributing (incomplete):</strong> <span class="outcome-warn">${partialList.join(", ")}</span></div>` : "",
        dupCells.length ? `<div class="muted-note"><strong>Duplicate donor(s) skipped for exclusion:</strong> ${esc(dupCells.join(", "))}</div>` : "",
        ro3List.length ? `<div><strong>Ro3 Added:</strong> ${ro3List.join(" | ")}</div>` : "",
        conflictList.length ? `<div><strong>Discrepancy:</strong> <span class="outcome-err">${conflictList.join(", ")}</span></div>` : "",
        unexplainedPos?.length ? `<div><strong>Unexplained Positive:</strong> <span class="outcome-err">${esc(unexplainedPos.join(", "))}</span></div>` : "",
      ].join("");
    },

    /* Section Renderers */
    resolveValidationTargetEl(target) {
      if (!target) return null;
      if (target.id) { const el = $(target.id); if (el) return el; }
      if (target.focusKey) {
        const el = $$("[data-focus-key]").find(n => n.dataset.focusKey === target.focusKey);
        if (el) return el;
      }
      if (target.scope) {
        const inps = $$(".rxn-input").filter(n =>
          n.dataset.scope === target.scope &&
          (!target.rowType || n.dataset.rowType === target.rowType) &&
          (!target.cellId || n.dataset.cellId === String(target.cellId)) &&
          (!target.phase || n.dataset.phase === target.phase)
        );
        if (inps.length > 0) return inps[0];
        if (target.cellId) {
          const cid = String(target.cellId);
          if (target.scope === "screen") {
            const tr = $$("tr[data-sw-row]").find(n => n.dataset.swRow === cid);
            if (tr) return tr;
          }
          const root = target.scope === "panel" ? $("initialAntigramContainer")
            : target.fallbackSelector ? document.querySelector(target.fallbackSelector) : document;
          const tr = root ? $$("tr[data-ag-row-cell]", root).find(n => n.dataset.agRowCell === cid) : null;
          if (tr) return tr;
        }
      }
      if (target.selector) { const el = document.querySelector(target.selector); if (el) return el; }
      if (target.fallbackSelector) { const el = document.querySelector(target.fallbackSelector); if (el) return el; }
      if (target.fallbackId) { const el = $(target.fallbackId); if (el) return el; }
      return null;
    },
    flashElementRed(node) {
      if (!node) return;
      if (node._valFlashTimer) { clearTimeout(node._valFlashTimer); node._valFlashTimer = null; }
      node.classList.remove("val-flash-target");
      void node.offsetWidth;
      node.classList.add("val-flash-target");
      node._valFlashTimer = setTimeout(() => {
        node.classList.remove("val-flash-target");
        node._valFlashTimer = null;
      }, 1750);
    },
    jumpToValidationIssue(issue) {
      const target = issue?.target;
      if (!target) return;
      if (document.activeElement && $("patientSummaryBar")?.contains(document.activeElement)) document.activeElement.blur();
      UI.setStickyValidationExpanded(false);
      if (target.tab && (Store.ui.activeTab || "type-screen") !== target.tab) UI.switchTab(target.tab);
      const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const runFocus = () => {
        const el = UI.resolveValidationTargetEl(target);
        if (!el) return;
        const flashCell = el.classList?.contains("rxn-input") ? (el.closest("td") || el) : el;
        flashCell.scrollIntoView({ behavior: prefersReduced ? "auto" : "smooth", block: "center", inline: "center" });
        if (["INPUT", "SELECT", "TEXTAREA", "BUTTON"].includes(el.tagName) && !el.disabled) {
          el.focus({ preventScroll: true });
        }
        UI.flashElementRed(flashCell);
        if (flashCell !== el) UI.flashElementRed(el);
      };
      window.requestAnimationFrame(() => window.requestAnimationFrame(runFocus));
    },
    syncDemographicFieldErrors(res) {
      const errs = res?.demoFieldErrors || {};
      const applyField = (inputId, errElId, msg) => {
        const inp = $(inputId), errEl = $(errElId);
        if (!inp) return;
        const hasErr = Boolean(msg);
        inp.classList.toggle("is-invalid", hasErr);
        if (hasErr) {
          inp.setAttribute("aria-invalid", "true");
          if (errEl) inp.setAttribute("aria-describedby", errElId);
        } else {
          inp.removeAttribute("aria-invalid");
          if (inp.getAttribute("aria-describedby") === errElId) inp.removeAttribute("aria-describedby");
        }
        if (errEl) {
          errEl.classList.toggle("hidden", !hasErr);
          errEl.textContent = hasErr ? `⚠ ${msg}` : "";
        }
      };
      applyField("ptTs", "ptTsError", errs.ptTs || "");
      applyField("ptTestDate", "ptTestDateError", errs.ptTestDate || "");
    },
    showFieldErrorPopover(anchorEl, isFocused = false) {
      const pop = $("fieldErrorPopover");
      if (!pop || !anchorEl || !anchorEl.dataset?.fieldError) { UI.hideFieldErrorPopover(true); return; }
      const sev = anchorEl.dataset.fieldErrorSev || "ERROR";
      const loc = anchorEl.dataset.fieldErrorLoc || (sev === "ERROR" ? "Invalid Entry" : "Clinical Warning");
      const msg = anchorEl.dataset.fieldError;
      Store.ui.popoverAnchorEl = anchorEl;
      Store.ui.popoverFocused = Boolean(isFocused);
      pop.className = `field-error-popover no-print ${sev === "WARNING" ? "is-warning" : "is-error"}`;
      pop.innerHTML = `<span class="field-error-popover-icon" aria-hidden="true">${sev === "WARNING" ? "⚠" : "✕"}</span><span class="field-error-popover-body"><span class="field-error-popover-title">${esc(loc)}</span>${esc(msg)}</span>`;
      if (isFocused) anchorEl.setAttribute("aria-describedby", "fieldErrorPopover");
      UI.repositionFieldErrorPopover();
    },
    repositionFieldErrorPopover() {
      const pop = $("fieldErrorPopover"), anchor = Store.ui.popoverAnchorEl;
      if (!pop || pop.classList.contains("hidden") || !anchor || !anchor.isConnected) return;
      const rect = anchor.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) { UI.hideFieldErrorPopover(true); return; }
      const popRect = pop.getBoundingClientRect();
      const stickyTop = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--header-height")) || 62;
      const spaceAbove = rect.top - stickyTop;
      const top = spaceAbove >= popRect.height + 10 ? rect.top - popRect.height - 8 : Math.min(window.innerHeight - popRect.height - 8, rect.bottom + 8);
      const centeredLeft = rect.left + rect.width / 2 - popRect.width / 2;
      const left = Math.max(12, Math.min(window.innerWidth - popRect.width - 12, centeredLeft));
      pop.style.top = `${Math.max(8, top)}px`;
      pop.style.left = `${left}px`;
    },
    hideFieldErrorPopover() {
      const pop = $("fieldErrorPopover");
      if (Store.ui.popoverAnchorEl?.getAttribute?.("aria-describedby") === "fieldErrorPopover") {
        Store.ui.popoverAnchorEl.removeAttribute("aria-describedby");
      }
      Store.ui.popoverAnchorEl = null;
      Store.ui.popoverFocused = false;
      if (pop) pop.classList.add("hidden");
    },
    syncInlineFieldErrors(res) {
      const rxnMap = new Map(), focusMap = new Map();
      const putBest = (map, key, issue) => {
        const cur = map.get(key);
        if (!cur || (cur.severity !== "ERROR" && issue.severity === "ERROR")) map.set(key, issue);
      };
      const indexTarget = (t, issue) => {
        if (!t) return;
        if (t.focusKey) putBest(focusMap, t.focusKey, issue);
        if (t.scope) {
          const phases = Array.isArray(t.phases) && t.phases.length ? t.phases : [t.phase || ""];
          phases.forEach(ph => {
            const fullKey = `${t.scope}|${t.rowType || ""}|${t.cellId || ""}|${ph}`;
            putBest(rxnMap, fullKey, issue);
            if (!t.rowType && !t.cellId && ph) putBest(rxnMap, `${t.scope}|||${ph}`, issue);
          });
        }
        if (Array.isArray(t.extraTargets)) t.extraTargets.forEach(et => indexTarget(et, issue));
      };
      (res?.issues || []).forEach(issue => indexTarget(issue.target, issue));

      const applyState = (el, issue, hasVisualErr) => {
        const hasVal = String(el.value || "").trim() !== "";
        // Only surface inline popovers/warning tints for genuine ERRORs or WARNINGs on entered values
        // (never spam hover popovers or yellow tints on blank fields still awaiting entry)
        const showIssue = Boolean(issue && (issue.severity === "ERROR" || hasVal));
        if (showIssue) {
          el.dataset.fieldError = issue.message;
          el.dataset.fieldErrorSev = issue.severity;
          el.dataset.fieldErrorLoc = issue.location || (issue.severity === "ERROR" ? "Invalid Entry" : "Warning");
          el.removeAttribute("title");
          if (issue.severity === "ERROR") el.setAttribute("aria-invalid", "true");
          else if (!hasVisualErr) el.removeAttribute("aria-invalid");
          if (el.classList.contains("rxn-input")) {
            el.classList.toggle("rxn-warn", issue.severity === "WARNING" && !el.classList.contains("rxn-err"));
          } else {
            el.classList.toggle("is-invalid", issue.severity === "ERROR");
          }
        } else if (hasVisualErr) {
          const fallbackMsg = "Invalid reaction grade, missing required phase, or Check Cells < 2+. Use 0, Wk, M+, 1+, 2+, 3+, 4+, mf, H, or /.";
          el.dataset.fieldError = fallbackMsg;
          el.dataset.fieldErrorSev = "ERROR";
          el.dataset.fieldErrorLoc = "Invalid Reaction";
          el.removeAttribute("title");
          el.setAttribute("aria-invalid", "true");
        } else {
          delete el.dataset.fieldError;
          delete el.dataset.fieldErrorSev;
          delete el.dataset.fieldErrorLoc;
          if (el.classList.contains("rxn-input")) {
            el.classList.remove("rxn-warn");
            el.removeAttribute("title");
          } else {
            el.classList.remove("is-invalid");
            el.removeAttribute("title");
          }
          el.removeAttribute("aria-invalid");
        }
      };

      $$(".rxn-input").forEach(inp => {
        const { scope = "", rowType = "", cellId = "", phase = "" } = inp.dataset;
        const issue = rxnMap.get(`${scope}|${rowType}|${cellId}|${phase}`) || rxnMap.get(`${scope}|||${phase}`) || null;
        applyState(inp, issue, inp.classList.contains("rxn-err"));
      });
      $$("[data-focus-key]").forEach(el => {
        const issue = focusMap.get(el.dataset.focusKey) || null;
        applyState(el, issue, false);
      });

      const active = document.activeElement;
      if (active && active.dataset?.fieldError && (active.classList.contains("rxn-input") || active.hasAttribute("data-focus-key"))) {
        UI.showFieldErrorPopover(active, true);
      } else if (Store.ui.popoverAnchorEl) {
        if (Store.ui.popoverAnchorEl.isConnected && Store.ui.popoverAnchorEl.dataset?.fieldError) {
          UI.showFieldErrorPopover(Store.ui.popoverAnchorEl, Store.ui.popoverFocused);
        } else {
          UI.hideFieldErrorPopover(true);
        }
      }
    },
    syncCasePersistenceIndicator() {
      const badge = $("casePersistenceBadge"), note = $("casePersistenceNote");
      const hasData = Actions.hasUnsavedCaseData();
      if (badge && note) {
        if (!hasData) {
          badge.className = "badge badge-neutral";
          badge.textContent = "Session-Only";
          note.textContent = "Not auto-saved — active case stays in memory only and clears on reload. Export JSON to save workup.";
        } else if (Store.ui.caseExported) {
          badge.className = "badge badge-ok";
          badge.textContent = "JSON Exported (Session-Only)";
          note.textContent = "Latest case snapshot was exported to JSON. Active session still clears on page reload.";
        } else {
          badge.className = "badge badge-warn";
          badge.textContent = "Unsaved Case (Session-Only)";
          note.textContent = "Active case is in memory only (not auto-saved to browser storage) — Export JSON before closing or reloading.";
        }
      }
      const setClearState = (id, enabled, activeTip, emptyTip) => {
        const btn = $(id);
        if (!btn) return;
        btn.disabled = !enabled;
        btn.title = enabled ? activeTip : emptyTip;
      };
      setClearState("btnClearCase", hasData, "Clear all entered case data", "No case data entered to clear");
      setClearState("btnClearAboRh", CE.hasAnyAboRhEntry(Store.caseState.aboRhTyping), "Clear ABO/Rh and Weak D reactions", "No ABO/Rh reactions entered");
      setClearState("btnClearScreenRxn", Actions.hasScreenReactions(), "Clear entered screen reactions", "No screen reactions entered");
      setClearState("btnClearPanelRxn", Actions.hasPanelReactions(), "Clear entered panel and autocontrol reactions", "No panel reactions entered");
    },
    renderValidation(res) {
      const bar = $("validationBar"), stickyStrip = $("stickyValidationStrip");
      const errs = res.issues.filter(i => i.severity === "ERROR"), warns = res.issues.filter(i => i.severity === "WARNING");
      const doc = res.documentation || { total: 6, completed: 6, missing: [] };
      const valState = res.validationState || (errs.length > 0 ? "errors" : warns.length > 0 ? "warnings" : "awaiting");
      const docJumpItems = (res.hasAnyDemoInput || res.hasAnyTestingEntry)
        ? doc.missing.map(m => ({ severity: "INFO", location: "Documentation", message: m.message, target: { tab: "type-screen", id: m.fieldId } }))
        : [];
      const ordered = [...errs, ...warns, ...docJumpItems];
      Store.ui.renderedValidationIssues = ordered;

      let cls = "is-neutral", icon = "i", text = "Data Validation: Awaiting Case Entry";
      if (valState === "errors") {
        cls = "has-errors"; icon = "!";
        text = `Data Validation: ${errs.length} error(s), ${warns.length} warning(s)`;
      } else if (valState === "warnings") {
        cls = "has-warnings"; icon = "!";
        text = `Data Validation: 0 error(s), ${warns.length} warning(s)`;
      } else if (valState === "passed") {
        cls = "all-ok"; icon = "✓";
        text = doc.missing.length === 0
          ? "Data Validation: Passed (0 errors, 0 warnings)"
          : `Data Validation: Clinical Checks Passed • Docs ${doc.completed}/${doc.total}`;
      } else if (valState === "no_tests") {
        cls = "is-neutral"; icon = "i";
        text = doc.missing.length === 0
          ? "Data Validation: No validation errors — awaiting test results"
          : `Data Validation: No errors — awaiting test results • Docs ${doc.completed}/${doc.total}`;
      }

      const renderIssueRow = (i, idx) => {
        const canJump = Boolean(i.target);
        const badgeCls = i.severity === "ERROR" ? "badge-err" : i.severity === "WARNING" ? "badge-warn" : "badge-neutral";
        const badgeLbl = i.severity === "INFO" ? "DOC" : i.severity;
        return `<div class="val-item ${i.severity}${canJump ? " is-clickable" : ""}"${canJump ? ` data-val-idx="${idx}" role="button" tabindex="0" title="Click to jump to field"` : ""}>
          <span class="val-item-main"><span class="badge ${badgeCls}">${badgeLbl}</span><span><strong>${esc(i.location)}:</strong> ${esc(i.message)}</span></span>
        </div>`;
      };

      const parts = [];
      const clinicalCount = errs.length + warns.length;
      if (clinicalCount > 0) {
        parts.push(...ordered.slice(0, clinicalCount).map((i, idx) => renderIssueRow(i, idx)));
      } else if (valState === "passed") {
        const secList = (res.testedSections || []).join(", ");
        parts.push(`<div class="outcome-ok">All entered clinical results (${esc(secList)}) and QC checks passed validation.</div>`);
      } else if (valState === "no_tests") {
        parts.push(`<div class="muted-note">No demographic format errors found. Enter ABO/Rh, Antibody Screen, Panel, Crossmatch, or DAT reactions to validate clinical results and QC.</div>`);
      } else {
        parts.push(`<div class="muted-note">No case or testing data entered yet. Enter patient documentation and lab reactions to begin real-time validation.</div>`);
      }

      if (docJumpItems.length > 0) {
        parts.push(`<div class="val-doc-section-title">Documentation Checklist (${doc.completed}/${doc.total} entered)</div>`);
        parts.push(...docJumpItems.map((item, offset) => renderIssueRow(item, clinicalCount + offset)));
      }
      const listHtml = parts.join("");

      [bar, stickyStrip].forEach(el => { if (el) { el.classList.remove("is-neutral", "has-errors", "has-warnings", "all-ok"); el.classList.add(cls); } });
      $("validationSummaryText").textContent = text;
      $("validationList").innerHTML = listHtml;
      if ($("stickyValidationIcon")) $("stickyValidationIcon").textContent = icon;
      if ($("stickyValidationSummaryText")) $("stickyValidationSummaryText").textContent = text;
      if ($("stickyValidationList")) $("stickyValidationList").innerHTML = listHtml;
      UI.syncDemographicFieldErrors(res);
      UI.syncCasePersistenceIndicator();
      UI.measureStickyOffsets();
    },
    /* Type & Screen + Inherited Summary Renderers & Patchers */
    syncCaseHeaderBadges(res) {
      const pt = Store.caseState.patient, isDonor = pt.specimenType === "donor";
      if ($("ptNameLabel")) $("ptNameLabel").textContent = isDonor ? "Donor Label (Optional)" : "Patient Name (Last, First)";
      if ($("ptTsLabel")) $("ptTsLabel").textContent = isDonor ? "Donor Unit #" : "TS#";
      if ($("ptTs")) {
        $("ptTs").placeholder = isDonor ? "e.g., C0510 20 254523" : "e.g., 156";
        $("ptTs").setAttribute("inputmode", isDonor ? "text" : "numeric");
      }

      const abo = res.aboRhResult;
      const aboB = $("caseAboRhBadge");
      if (aboB) {
        const [cls, txt] = abo.overallStatus === "valid" ? ["badge-ok", `ABO/Rh: ${abo.overallLabel}`]
          : abo.overallStatus === "legacy" ? ["badge-blue", `ABO/Rh: ${abo.effectiveAboRh} (Imported)`]
            : abo.overallStatus === "error" ? ["badge-err", `ABO/Rh: ${abo.aboStatus === "discrepancy" ? "Discrepancy" : "Invalid"}`]
              : abo.overallStatus === "pending" ? ["badge-warn", `ABO/Rh: ${abo.overallLabel}`]
                : ["badge-neutral", "ABO/Rh: Pending"];
        aboB.className = `badge ${cls}`; aboB.textContent = txt;
      }
      const scrB = $("caseScreenBadge");
      if (scrB) {
        const map = {
          positive: ["badge-warn", "Screen: Positive (Investigation Indicated)"],
          negative: ["badge-ok", "Screen: Negative"],
          incomplete: ["badge-warn", "Screen: Incomplete"],
          invalid: ["badge-err", "Screen: Invalid"],
          awaiting: ["badge-neutral", "Screen: Pending"],
        };
        const [cls, txt] = map[res.screenStatus] || map.awaiting;
        scrB.className = `badge ${cls}`; scrB.textContent = txt;
      }
      const invDot = $("invNavBadge");
      if (invDot) {
        const showInd = res.screenStatus === "positive";
        invDot.classList.toggle("hidden", !showInd);
        invDot.classList.toggle("is-indicated", showInd);
        invDot.title = showInd ? "Positive Antibody Screen — Antibody Investigation Indicated" : "";
      }
      const invTab = $("tab-investigation");
      if (invTab) {
        const hasInvWork = res.screenStatus === "positive" || res.hasAnyTested || res.selectedCellResults.length > 0 || res.phenoDisplayAntigens.length > 0;
        invTab.classList.toggle("print-skip-empty", !hasInvWork);
      }
      const xmTab = $("tab-crossmatch");
      if (xmTab) {
        const hasXmWork = (res.crossmatchResult?.unitResults?.length || 0) > 0 || Boolean(res.crossmatchResult?.historyOfIrregularAb);
        xmTab.classList.toggle("print-skip-empty", !hasXmWork);
      }
      const datTab = $("tab-dat");
      if (datTab) {
        datTab.classList.toggle("print-skip-empty", !res.datResult?.hasAnyEntry);
      }
    },
    getAboFieldClass(val, key, aboRes) {
      if (aboRes.fieldErrors?.[key]) return "rxn-input rxn-err";
      const isCc = key === "weakDAntiDCc" || key === "weakDControlCc";
      return `rxn-input ${!isCc && CE.isPositiveReaction(val) ? "rxn-pos" : ""}`.trim();
    },
    getAboRhPresentations(abo) {
      const [aboCellCls, aboTitle, aboSub] = abo.aboStatus === "valid" ? ["is-ok", `Group ${abo.aboGroup}`, abo.aboNote]
        : abo.aboStatus === "discrepancy" ? ["is-err", "Discrepancy", "Do not report until resolved"]
          : abo.aboStatus === "invalid" || abo.aboStatus === "incomplete" ? ["is-err", abo.aboStatus === "invalid" ? "Invalid Grade" : "Incomplete", abo.aboNote]
            : ["", "Pending", "Enter forward & reverse"];

      const [rhCellCls, rhTitle, rhSub] = (abo.finalRhStatus === "positive" || abo.finalRhStatus === "negative" || abo.finalRhStatus === "weak_d_pos" || abo.finalRhStatus === "weak_d_neg")
        ? ["is-ok", abo.finalRhLabel, abo.finalRhNote]
        : (abo.finalRhStatus === "weak_d_indicated" || abo.finalRhStatus === "pending_consult" || abo.finalRhStatus === "weak_d_pending")
          ? ["is-warn", abo.finalRhLabel, abo.finalRhNote]
          : (abo.finalRhStatus === "invalid" || abo.finalRhStatus === "incomplete" || abo.finalRhStatus === "weak_d_cc_missing")
            ? ["is-err", abo.finalRhLabel, abo.finalRhNote]
            : ["", "Pending", "Enter Anti-D & Control"];

      const [wdCellCls, wdBadgeCls, wdTitle, wdSub] = abo.weakDStatus === "positive" ? ["is-ok", "badge-ok", "Weak D Positive → Rh (D) Positive", abo.weakDNote]
        : abo.weakDStatus === "negative" ? ["is-ok", "badge-ok", "Weak D Negative → Rh (D) Negative", abo.weakDNote]
          : abo.weakDStatus === "cc_missing" ? ["is-err", "badge-err", "Check Cells Required", abo.weakDNote]
            : abo.weakDStatus === "invalid" || abo.weakDStatus === "incomplete" ? ["is-err", "badge-err", "Invalid — Repeat Both Tubes", abo.weakDNote]
              : ["", "badge-neutral", "Awaiting Weak D IAT", abo.weakDNote || "Enter macroscopic IAT & CC ≥ 2+"];

      const [wdIndCls, wdIndTxt] = abo.directRhStatus === "invalid" ? ["badge-err", "Direct Rh Control Positive — Invalid"]
        : abo.directRhStatus === "positive" ? ["badge-neutral", "Not Indicated (Direct Rh Positive)"]
          : abo.weakDIndicated ? ["badge-warn", `Weak D Indicated (${Config.SPECIMEN_TYPES[abo.specimenType]})`]
            : abo.directRhStatus === "pending_consult" ? ["badge-warn", "Consult Instructor First (Direct Anti-D < 2+)"]
              : abo.directRhStatus === "negative" ? ["badge-neutral", "Not Routinely Indicated (Adult Patient)"]
                : ["badge-neutral", "Indicated for Donors & Neonates if Direct Anti-D 0 or < 2+"];

      const callouts = [];
      if (abo.needsRtIncubationNote) {
        callouts.push(`<div class="ts-callout ts-callout-info"><span><strong>5-Minute RT Incubation Reminder:</strong> When initial Anti-D is 0 or 1+, do not record immediately — incubate both Anti-D and Diluent Control tubes for 5 minutes at room temperature, respin, grade, and record final results above.</span></div>`);
      }
      if (abo.aboStatus === "discrepancy") {
        callouts.push(`<div class="ts-callout ts-callout-err"><span><strong>ABO Discrepancy — Do Not Report ABO:</strong> ${esc(abo.aboDiscrepancyReasons.join(" "))} Document all reactions, re-check, and investigate before reporting.</span></div>`);
      }
      if (abo.directRhStatus === "pending_consult" && !abo.weakDActive) {
        callouts.push(`<div class="ts-callout ts-callout-warn"><span><strong>Direct Anti-D &lt; 2+ (Do Not Interpret Yet):</strong> Consult with an instructor to verify the grading is not due to technique or testing error, then proceed to Weak D testing only if indicated.</span></div>`);
      }
      if (abo.directRhStatus === "invalid") {
        callouts.push(`<div class="ts-callout ts-callout-err"><span><strong>Rh (D) Typing Invalid:</strong> Diluent Control reacted ≥ 1+. Document results, interpret Rh as Invalid, and perform further testing.</span></div>`);
      }
      if (abo.isLegacyFallback) {
        callouts.push(`<div class="ts-callout ts-callout-info"><span><strong>Imported ABO/Rh (${esc(abo.effectiveAboRh)}):</strong> Loaded from a legacy case file without tube typing reactions. Enter forward, reverse, and Rh reactions above to verify.</span></div>`);
      }
      return { aboCellCls, aboTitle, aboSub, rhCellCls, rhTitle, rhSub, wdCellCls, wdBadgeCls, wdTitle, wdSub, wdIndCls, wdIndTxt, calloutsHtml: callouts.join("") };
    },
    syncAboHeaderBadges(abo) {
      const specB = $("aboRhSpecimenBadge");
      if (specB) {
        specB.className = `badge ${abo.isWeakDEligibleSpecimen ? "badge-blue" : "badge-neutral"}`;
        specB.textContent = abo.isWeakDEligibleSpecimen ? `${Config.SPECIMEN_TYPES[abo.specimenType]} • Weak D if D−` : "Adult Patient";
      }
      const finB = $("aboRhFinalBadge");
      if (finB) {
        const [cls, txt] = abo.overallStatus === "valid" ? ["badge-ok", `Final: ${abo.overallLabel}`]
          : abo.overallStatus === "legacy" ? ["badge-blue", abo.overallLabel]
            : abo.overallStatus === "error" ? ["badge-err", abo.overallLabel]
              : abo.overallStatus === "pending" ? ["badge-warn", abo.overallLabel]
                : ["badge-neutral", abo.overallLabel];
        finB.className = `badge ${cls}`; finB.textContent = txt;
      }
      const tubeGuide = $("aboTubeGuide");
      if (tubeGuide) {
        const tl = UI.getTubeLabelInfo();
        tubeGuide.textContent = tl.isDonor
          ? `Suspension: ${tl.suspLabel} (last 6) • Tubes: ${tl.tubePrefix} -A, -B, -A,B, -D, Con, AC, BC (last 3)`
          : `Suspension: ${tl.suspLabel} • Tubes: ${tl.tubePrefix} -A, -B, -A,B, -D, Con, AC, BC`;
      }
    },
    renderAboRhSection(res) {
      const abo = res.aboRhResult, t = Store.caseState.aboRhTyping || makeEmptyAboRhTyping();
      const fwd = t.forward || {}, rev = t.reverse || {}, rh = t.rh || {}, wd = t.weakD || {};
      const p = UI.getAboRhPresentations(abo), tl = UI.getTubeLabelInfo();
      UI.syncAboHeaderBadges(abo);

      const aboPh = (phase, val) => (abo.fieldErrors?.[phase] && Config.NOT_TESTED_GRADES.has(lowTrim(val))) ? "Req" : "·";
      const aboInp = (rowType, phase, val) =>
        `<td class="abo-rxn-cell"><input type="text" maxlength="5" class="${UI.getAboFieldClass(val, phase, abo)}" data-scope="abo" data-row-type="${rowType}" data-cell-id="ABO" data-phase="${phase}" value="${esc(val || "")}" placeholder="${aboPh(phase, val)}" /></td>`;
      const wdKeyOf = phase => phase === "antiD" ? "weakDAntiD" : phase === "control" ? "weakDControl" : phase === "antiDCc" ? "weakDAntiDCc" : "weakDControlCc";
      const getWdCellState = (phase) => {
        const val = wd[phase] ?? "", isEmpty = Config.NOT_TESTED_GRADES.has(lowTrim(val)), key = wdKeyOf(phase);
        if (phase === "antiD" || phase === "control") {
          return { naLocked: false, naReason: "", ph: (abo.fieldErrors?.[key] && isEmpty) ? "Req" : "·" };
        }
        const srcVal = phase === "antiDCc" ? wd.antiD : wd.control;
        const srcPos = CE.isPositiveReaction(srcVal);
        const srcNeg = Config.NEGATIVE_REACTION_GRADES.has(lowTrim(srcVal));
        if (srcPos && isEmpty) {
          return { naLocked: true, naReason: phase === "antiDCc" ? "Not applicable — Weak D Anti-D is positive" : "Not applicable — Diluent Control is positive (Invalid)", ph: "N/A" };
        }
        return { naLocked: false, naReason: "", ph: srcNeg ? "≥ 2+" : "If IAT 0" };
      };
      const wdInpHtml = (rowType, phase, val, ph = "·") =>
        `<input type="text" maxlength="5" class="${UI.getAboFieldClass(val, wdKeyOf(phase), abo)}" data-scope="weakd" data-row-type="${rowType}" data-cell-id="WD" data-phase="${phase}" value="${esc(val || "")}" placeholder="${esc(ph)}" />`;
      const wdInp = (rowType, phase, val) => {
        const st = getWdCellState(phase);
        return `<td class="col-center" data-wd-cell="${phase}">${st.naLocked ? `<span class="na-cell" title="${esc(st.naReason)}">N/A</span>` : wdInpHtml(rowType, phase, val, st.ph)}</td>`;
      };
      const wdBoxCls = `weakd-box ${!abo.weakDActive ? "is-collapsed" : ""} ${abo.weakDIndicated && !abo.weakDActive ? "is-indicated" : ""} ${abo.weakDStatus === "invalid" || abo.weakDStatus === "cc_missing" ? "is-invalid" : ""}`.trim();

      $("aboRhContainer").innerHTML = `
        <div class="ts-table-wrap">
          <table class="abo-table" data-abo-table>
            <thead>
              <tr class="abo-group-heads">
                <th colspan="3" class="abo-fwd-head">Forward Grouping (Sample Cells vs.)</th>
                <th colspan="2" class="abo-rev-head">Reverse Grouping (Plasma vs.)</th>
                <th rowspan="2" class="abo-interp-head">ABO Group</th>
                <th colspan="2" class="abo-rh-head">Rh (D) Typing (Cells vs.)</th>
                <th rowspan="2" class="abo-interp-head">Rh (D) Type</th>
              </tr>
              <tr class="abo-col-heads">
                <th>Anti-A<span class="abo-col-sub"><span class="tube-hint" data-abo-tube="-A">${esc(`${tl.tubePrefix} -A`)}</span></span></th>
                <th>Anti-B<span class="abo-col-sub"><span class="tube-hint" data-abo-tube="-B">${esc(`${tl.tubePrefix} -B`)}</span></span></th>
                <th title="Not routinely used in the clinical setting">Anti-A,B<span class="abo-col-sub"><span class="tube-hint" data-abo-tube="-A,B">${esc(`${tl.tubePrefix} -A,B`)}</span> opt.</span></th>
                <th>A<sub>1</sub> Cells<span class="abo-col-sub"><span class="tube-hint" data-abo-tube="AC">${esc(`${tl.tubePrefix} AC`)}</span></span></th>
                <th>B Cells<span class="abo-col-sub"><span class="tube-hint" data-abo-tube="BC">${esc(`${tl.tubePrefix} BC`)}</span></span></th>
                <th>Anti-D<span class="abo-col-sub"><span class="tube-hint" data-abo-tube="-D">${esc(`${tl.tubePrefix} -D`)}</span></span></th>
                <th>Diluent Control<span class="abo-col-sub"><span class="tube-hint" data-abo-tube="Con">${esc(`${tl.tubePrefix} Con`)}</span></span></th>
              </tr>
            </thead>
            <tbody>
              <tr>
                ${aboInp("forward", "antiA", fwd.antiA)}
                ${aboInp("forward", "antiB", fwd.antiB)}
                ${aboInp("forward", "antiAB", fwd.antiAB)}
                ${aboInp("reverse", "a1Cells", rev.a1Cells)}
                ${aboInp("reverse", "bCells", rev.bCells)}
                <td class="abo-interp-cell ${p.aboCellCls}" data-abo-interp-td>
                  <div class="abo-interp-val">${esc(p.aboTitle)}</div>
                  <div class="abo-interp-note">${esc(p.aboSub)}</div>
                </td>
                ${aboInp("rh", "antiD", rh.antiD)}
                ${aboInp("rh", "control", rh.control)}
                <td class="abo-interp-cell ${p.rhCellCls}" data-rh-interp-td>
                  <div class="abo-interp-val">${esc(p.rhTitle)}</div>
                  <div class="abo-interp-note">${esc(p.rhSub)}</div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div data-abo-callouts>${p.calloutsHtml}</div>
        <div class="${wdBoxCls}" data-weakd-box data-weakd-open="${abo.weakDActive ? "1" : "0"}">
          <div class="weakd-header">
            <div class="flex-row">
              <label class="weakd-toggle-label">
                <input type="checkbox" id="chkPerformWeakD" ${abo.weakDActive ? "checked" : ""} />
                <span>Perform Weak D Testing (IAT)</span>
              </label>
              <span class="badge ${p.wdIndCls}" data-weakd-ind-badge>${esc(p.wdIndTxt)}</span>
            </div>
            <span class="muted-note">37°C × 15 min (max 30 min) &bull; Wash 4× &bull; 2 drops Anti-IgG &bull; Spin 20 s &bull; Read macroscopically only &bull; CC ≥ 2+ on negative tubes</span>
          </div>
          ${abo.weakDActive ? `<div class="card-body">
            <div class="ts-table-wrap">
              <table class="weakd-table" data-weakd-table>
                <thead><tr><th>Weak D Phase</th><th class="col-center">Anti-D</th><th class="col-center">Diluent Control</th><th>Weak D Interpretation</th></tr></thead>
                <tbody>
                  <tr>
                    <td><strong>Weak D (IAT — Anti-IgG)</strong> <span class="muted-note">Macroscopic only</span></td>
                    ${wdInp("iat", "antiD", wd.antiD)}
                    ${wdInp("iat", "control", wd.control)}
                    <td rowspan="2" class="weakd-interp-td ${p.wdCellCls}" data-weakd-interp-td>
                      <div style="margin-bottom:4px;"><span class="badge ${p.wdBadgeCls}">${esc(p.wdTitle)}</span></div>
                      <div class="muted-note" style="font-size:11.5px;">${esc(p.wdSub)}</div>
                    </td>
                  </tr>
                  <tr>
                    <td><strong>Check Cells (CC)</strong> <span class="muted-note">Required ≥ 2+ for each negative tube</span></td>
                    ${wdInp("cc", "antiDCc", wd.antiDCc)}
                    ${wdInp("cc", "controlCc", wd.controlCc)}
                  </tr>
                </tbody>
              </table>
            </div>
          </div>` : ""}
        </div>`;
    },
    patchAboRhSection(res, syncValues = false) {
      const container = $("aboRhContainer");
      const tbl = container?.querySelector("[data-abo-table]");
      if (!tbl) return false;
      const abo = res.aboRhResult, t = Store.caseState.aboRhTyping || makeEmptyAboRhTyping();
      const wdBox = container.querySelector("[data-weakd-box]");
      const wasOpen = wdBox?.dataset.weakdOpen === "1";
      if (wasOpen !== Boolean(abo.weakDActive)) return false;

      UI.syncAboHeaderBadges(abo);
      const p = UI.getAboRhPresentations(abo), tl = UI.getTubeLabelInfo(), activeEl = document.activeElement;
      container.querySelectorAll("[data-abo-tube]").forEach(el => { el.textContent = `${tl.tubePrefix} ${el.dataset.aboTube}`; });

      const valMap = {
        antiA: t.forward?.antiA ?? "", antiB: t.forward?.antiB ?? "", antiAB: t.forward?.antiAB ?? "",
        a1Cells: t.reverse?.a1Cells ?? "", bCells: t.reverse?.bCells ?? "",
        antiD: t.rh?.antiD ?? "", control: t.rh?.control ?? "",
      };
      tbl.querySelectorAll('.rxn-input[data-scope="abo"]').forEach(inp => {
        const ph = inp.dataset.phase, val = valMap[ph] ?? "";
        if ((syncValues || inp !== activeEl) && inp.value !== val) inp.value = val;
        const nextCls = UI.getAboFieldClass(val, ph, abo);
        if (inp.className !== nextCls) inp.className = nextCls;
        const nextPh = (abo.fieldErrors?.[ph] && Config.NOT_TESTED_GRADES.has(lowTrim(val))) ? "Req" : "·";
        if (inp.placeholder !== nextPh) inp.placeholder = nextPh;
      });
      const aboTd = tbl.querySelector("[data-abo-interp-td]");
      if (aboTd) {
        aboTd.className = `abo-interp-cell ${p.aboCellCls}`.trim();
        aboTd.innerHTML = `<div class="abo-interp-val">${esc(p.aboTitle)}</div><div class="abo-interp-note">${esc(p.aboSub)}</div>`;
      }
      const rhTd = tbl.querySelector("[data-rh-interp-td]");
      if (rhTd) {
        rhTd.className = `abo-interp-cell ${p.rhCellCls}`.trim();
        rhTd.innerHTML = `<div class="abo-interp-val">${esc(p.rhTitle)}</div><div class="abo-interp-note">${esc(p.rhSub)}</div>`;
      }
      const callEl = container.querySelector("[data-abo-callouts]");
      if (callEl) callEl.innerHTML = p.calloutsHtml;

      if (wdBox) {
        wdBox.className = `weakd-box ${!abo.weakDActive ? "is-collapsed" : ""} ${abo.weakDIndicated && !abo.weakDActive ? "is-indicated" : ""} ${abo.weakDStatus === "invalid" || abo.weakDStatus === "cc_missing" ? "is-invalid" : ""}`.trim();
        const indB = wdBox.querySelector("[data-weakd-ind-badge]");
        if (indB) { indB.className = `badge ${p.wdIndCls}`; indB.textContent = p.wdIndTxt; }
        if (abo.weakDActive) {
          const wd = t.weakD || {};
          const wdKeyMap = { antiD: "weakDAntiD", control: "weakDControl", antiDCc: "weakDAntiDCc", controlCc: "weakDControlCc" };
          const patchWdCell = (phase, rowType) => {
            const td = wdBox.querySelector(`[data-wd-cell="${phase}"]`);
            if (!td) return;
            const val = wd[phase] ?? "", isEmpty = Config.NOT_TESTED_GRADES.has(lowTrim(val)), key = wdKeyMap[phase];
            let naLocked = false, naReason = "", phTxt = "·";
            if (phase === "antiD" || phase === "control") {
              phTxt = (abo.fieldErrors?.[key] && isEmpty) ? "Req" : "·";
            } else {
              const srcVal = phase === "antiDCc" ? wd.antiD : wd.control;
              const srcPos = CE.isPositiveReaction(srcVal);
              const srcNeg = Config.NEGATIVE_REACTION_GRADES.has(lowTrim(srcVal));
              if (srcPos && isEmpty) {
                naLocked = true;
                naReason = phase === "antiDCc" ? "Not applicable — Weak D Anti-D is positive" : "Not applicable — Diluent Control is positive (Invalid)";
              }
              phTxt = srcPos ? "N/A" : srcNeg ? "≥ 2+" : "If IAT 0";
            }
            const curInp = td.querySelector(".rxn-input");
            if (naLocked) {
              if (curInp && curInp !== activeEl) {
                td.innerHTML = `<span class="na-cell" title="${esc(naReason)}">N/A</span>`;
              } else if (curInp) {
                const nextCls = UI.getAboFieldClass(val, key, abo);
                if (curInp.className !== nextCls) curInp.className = nextCls;
                if (curInp.placeholder !== phTxt) curInp.placeholder = phTxt;
              }
              return;
            }
            if (!curInp) {
              td.innerHTML = `<input type="text" maxlength="5" class="${UI.getAboFieldClass(val, key, abo)}" data-scope="weakd" data-row-type="${rowType}" data-cell-id="WD" data-phase="${phase}" value="${esc(val)}" placeholder="${esc(phTxt)}" />`;
              return;
            }
            if ((syncValues || curInp !== activeEl) && curInp.value !== val) curInp.value = val;
            const nextCls = UI.getAboFieldClass(val, key, abo);
            if (curInp.className !== nextCls) curInp.className = nextCls;
            if (curInp.placeholder !== phTxt) curInp.placeholder = phTxt;
          };
          patchWdCell("antiD", "iat");
          patchWdCell("control", "iat");
          patchWdCell("antiDCc", "cc");
          patchWdCell("controlCc", "cc");
          const wdTd = wdBox.querySelector("[data-weakd-interp-td]");
          if (wdTd) {
            wdTd.className = `weakd-interp-td ${p.wdCellCls}`.trim();
            wdTd.innerHTML = `<div style="margin-bottom:4px;"><span class="badge ${p.wdBadgeCls}">${esc(p.wdTitle)}</span></div><div class="muted-note" style="font-size:11.5px;">${esc(p.wdSub)}</div>`;
          }
        }
      }
      return true;
    },

    getScreenCellStatusBadge(cell) {
      if (!CE.hasAnyRowEntry(cell.reactions)) return ["", `<span class="muted-note">Pending</span>`];
      if (CE.isRowInvalid(cell.reactions)) {
        const ccSt = CE.getCheckCellStatus(cell.reactions);
        const txt = ccSt === "missing" ? "CC Required" : ccSt === "invalid_low" ? "Invalid (CC < 2+)" : "Invalid / Incomplete";
        return ["row-invalid-cc", `<span class="badge badge-err">${txt}</span>`];
      }
      if (CE.isCellValidPositive(cell.reactions)) return ["row-positive", `<span class="badge badge-warn">Positive</span>`];
      return ["row-neg", `<span class="badge badge-ok">Negative (0)</span>`];
    },
    buildScreenAntigramDocStripHtml(res) {
      const pt = Store.caseState.patient, lot = res.screenLot;
      const mInfo = Config.SCREEN_METHOD_INFO[Store.caseState.screenMethod] || { antigramMethod: Store.caseState.screenMethod, antigramHeading: Store.caseState.screenMethod };
      const parts = [
        `<strong>Patient:</strong> ${esc(pt.name.trim() || "—")}`,
        `<strong>MRN:</strong> ${esc(pt.mrn.trim() || "—")}`,
        `<strong>${pt.specimenType === "donor" ? "Donor #" : "TS#"}:</strong> ${esc(pt.tsNumber.trim() || "—")}`,
        `<strong>Coll:</strong> ${esc(pt.collectionDate || "—")}`,
        `<strong>Test:</strong> ${esc(pt.testingDate || "—")}`,
        `<strong>Tech:</strong> ${esc(pt.techInitials.trim() || "—")}`,
        `<strong>Method:</strong> ${esc(mInfo.antigramMethod)} (${esc(res.screenPhases.join(", "))})`,
        lot ? `<strong>Lot:</strong> ${esc(lot.lotNumber)}${lot.expDate ? ` (Exp ${esc(lot.expDate)})` : ""}` : "",
      ].filter(Boolean);
      return `<div class="antigram-doc-strip"><span>${parts.join(" &bull; ")}</span><span class="badge badge-blue">Screen Antigram (${esc(mInfo.antigramHeading)})</span></div>`;
    },
    buildScreenIndicationHtml(res) {
      const lot = res.screenLot;
      if (!lot) return "";
      if (res.screenStatus === "positive") {
        return `<div class="ts-callout ts-callout-warn">
          <div><strong>Positive Antibody Screen — Antibody Investigation Indicated.</strong> Per SOP, obtain matching Screen Antigram (Lot ${esc(lot.lotNumber)}) and proceed to Antibody Investigation.</div>
          <div class="flex-row no-print">
            <button type="button" class="btn btn-sm" data-toggle-ts-antigram>${Store.ui.showTsScreenAntigram ? "Hide Screen Antigram" : "Preview Screen Antigram"}</button>
            <button type="button" class="btn btn-primary btn-sm" data-go-investigation>Proceed to Antibody Investigation →</button>
          </div>
        </div>`;
      }
      if (res.screenStatus === "negative") {
        return `<div class="ts-callout ts-callout-ok">
          <div><strong>Negative Antibody Screen — Antibody Investigation Not Indicated.</strong> Antibody screen testing is complete; per SOP, do not fill out an antigram unless clinically indicated.</div>
          <div class="flex-row no-print">
            <button type="button" class="btn btn-sm" data-go-crossmatch>Proceed to Crossmatch →</button>
          </div>
        </div>`;
      }
      if (res.screenStatus === "invalid") {
        return `<div class="ts-callout ts-callout-err">
          <div><strong>Invalid / Incomplete Antibody Screen — Repeat Required.</strong> Verify reaction grades, all required phases, and Check Cells ≥ 2+ for every negative AHG tube before interpreting.</div>
        </div>`;
      }
      if (res.screenStatus === "incomplete") {
        return `<div class="ts-callout ts-callout-warn">
          <div><strong>Incomplete Antibody Screen:</strong> Enter reactions for all ${res.screenCells.length} screening cells before interpreting the screen as Negative.</div>
        </div>`;
      }
      return `<div class="ts-callout ts-callout-neutral"><span>Enter reactions for all screening cells above to interpret the screen and determine whether an Antibody Investigation is indicated.</span></div>`;
    },
    renderTsScreenAntigramPreview(res) {
      const previewEl = $("tsScreenAntigramPreview");
      if (!previewEl) return;
      const show = Boolean(res.screenLot && res.screenStatus === "positive" && Store.ui.showTsScreenAntigram);
      previewEl.classList.toggle("hidden", !show);
      if (!show) { previewEl.innerHTML = ""; return; }
      const mInfo = Config.SCREEN_METHOD_INFO[Store.caseState.screenMethod] || { antigramHeading: "Screen Results" };
      previewEl.innerHTML = `<div class="ts-screen-antigram-wrap">
        ${UI.buildScreenAntigramDocStripHtml(res)}
        <div class="antigram-scroll" data-scroll-id="ts-screen-preview">
          ${UI.buildAntigramTableHtml({
        metaHeading: "Screen Cell Profile", rxnHeading: mInfo.antigramHeading,
        antigens: res.panelLot ? res.antigens : res.screenLot.antigens, cells: res.screenCells, phases: res.screenPhases,
        readOnly: true, markings: res.screenFollowup.markings, topMarks: UI.getFollowupTopMarks(res.screenFollowup.newlyRuledOut),
      })}
        </div>
      </div>`;
    },
    renderScreenSection(res) {
      const method = Store.caseState.screenMethod, reqConc = Utils.getRequiredConcentration(method);
      const mInfo = Config.SCREEN_METHOD_INFO[method] || { ref: "" };
      $("screenMethodSelect").value = method;
      $("screenConcBadge").textContent = reqConc === "0.8%" ? "0.8% Screens (GEL)" : "3-5% Screens (Tube)";
      if ($("screenMethodRefBar")) $("screenMethodRefBar").innerHTML = `<span><strong>${esc(method)} Procedure:</strong> ${esc(mInfo.ref)}</span>`;
      UI.populateLotSelect($("screenLotSelect"), "Screen", reqConc, Store.caseState.screenLotId);

      const lot = res.screenLot, statusBadge = $("screenStatusBadge"), wsContainer = $("screenWorksheetContainer"), indBanner = $("screenIndicationBanner");
      if (!lot) {
        $("screenExpiryBadge").innerHTML = ""; $("screenLotMeta").textContent = "None Loaded";
        statusBadge.className = "badge badge-neutral"; statusBadge.textContent = "No Screen Lot";
        wsContainer.innerHTML = `<div class="empty-state">${Store.caseState.missingLotNotices?.screen ? esc(Store.caseState.missingLotNotices.screen) : `No <strong>${reqConc} Screen</strong> lot selected for ${esc(method)}.`}</div>`;
        indBanner.innerHTML = "";
        UI.renderTsScreenAntigramPreview(res);
        return;
      }
      $("screenLotMeta").textContent = `Lot ${lot.lotNumber} • ${lot.concentration} • ${lot.cells.length} Cells`;
      $("screenExpiryBadge").innerHTML = UI.expBadgeHtml(lot.expDate);
      const [cls, txt] = SCREEN_STATUS_MAP[res.screenStatus] || SCREEN_STATUS_MAP.awaiting;
      statusBadge.className = `badge ${cls}`; statusBadge.textContent = txt;

      const tl = UI.getTubeLabelInfo();
      const labelSuffix = method === "GEL IAT" ? " (GEL)" : method === "LISS Tube" ? " LISS" : method === "PEG Tube" ? " PEG" : " SIAT";
      const rowsHtml = res.screenCells.map(cell => {
        const [rowCls, stHtml] = UI.getScreenCellStatusBadge(cell);
        const phaseTds = res.screenPhases.map(p =>
          `<td class="sw-phase-col" data-phase-cell="${esc(p)}" data-scope="screen" data-row-type="cell" data-cell-id="${esc(cell.cellId)}">${UI.buildPhaseCellInnerHtml("screen", "cell", cell.cellId, p, cell.reactions, false)}</td>`
        ).join("");
        return `<tr class="${rowCls}" data-sw-row="${esc(cell.cellId)}">
          <td><strong>Screening Cell ${esc(cell.cellId)}</strong> <span class="tube-hint" data-sw-tube="${esc(cell.cellId)}" title="Tube / gel well label">${esc(`${tl.tubePrefix} S${cell.cellId}${labelSuffix}`)}</span></td>
          <td>${cell.rh ? UI.formatRhHtml(cell.rh) : "—"}</td>
          <td class="mono-bold" style="color:var(--text-muted); font-size:12px;">${esc(cell.donor || "—")}</td>
          ${phaseTds}
          <td data-sw-status>${stHtml}</td>
        </tr>`;
      }).join("");

      wsContainer.innerHTML = `<div class="ts-table-wrap"><table class="screen-ws-table" data-screen-ws-table>
        <thead><tr><th>Screening Cell</th><th>Rh-hr</th><th>Donor #</th>${res.screenPhases.map(p => `<th class="sw-phase-col">${esc(p)}</th>`).join("")}<th>Cell Result</th></tr></thead>
        <tbody>${rowsHtml}</tbody>
      </table></div>`;
      indBanner.innerHTML = UI.buildScreenIndicationHtml(res);
      UI.renderTsScreenAntigramPreview(res);
    },
    patchScreenSection(res, syncValues = false) {
      if (!res.screenLot) return false;
      const wsTable = $("screenWorksheetContainer")?.querySelector("[data-screen-ws-table]");
      if (!wsTable) return false;
      const rowEls = $$("tr[data-sw-row]", wsTable);
      if (rowEls.length !== res.screenCells.length || res.screenCells.some((c, i) => rowEls[i].dataset.swRow !== String(c.cellId))) return false;
      const [cls, txt] = SCREEN_STATUS_MAP[res.screenStatus] || SCREEN_STATUS_MAP.awaiting;
      const sb = $("screenStatusBadge"); if (sb) { sb.className = `badge ${cls}`; sb.textContent = txt; }

      const tl = UI.getTubeLabelInfo(), method = Store.caseState.screenMethod, activeEl = document.activeElement;
      const labelSuffix = method === "GEL IAT" ? " (GEL)" : method === "LISS Tube" ? " LISS" : method === "PEG Tube" ? " PEG" : " SIAT";
      res.screenCells.forEach((cell, i) => {
        const tr = rowEls[i];
        const [rowCls, stHtml] = UI.getScreenCellStatusBadge(cell);
        tr.className = rowCls;
        const tHint = tr.querySelector("[data-sw-tube]");
        if (tHint) tHint.textContent = `${tl.tubePrefix} S${cell.cellId}${labelSuffix}`;
        UI.patchPhaseInputsInRow(tr, cell.reactions, syncValues, activeEl);
        const stTd = tr.querySelector("[data-sw-status]"); if (stTd) stTd.innerHTML = stHtml;
      });
      const indBanner = $("screenIndicationBanner");
      if (indBanner) indBanner.innerHTML = UI.buildScreenIndicationHtml(res);
      UI.renderTsScreenAntigramPreview(res);
      return true;
    },
    renderInheritedTypeScreenSection(res) {
      const container = $("inheritedTypeScreenContainer"), indBadge = $("invIndicationBadge"), outcomeBar = $("screenOutcomeBar");
      if (!container) return;
      const prevScrollLeft = $("screenAntigramContainer")?.scrollLeft || 0;
      const abo = res.aboRhResult, t = Store.caseState.aboRhTyping || makeEmptyAboRhTyping();
      const [sCls, sTxt] = SCREEN_STATUS_MAP[res.screenStatus] || SCREEN_STATUS_MAP.awaiting;
      if (indBadge) { indBadge.className = `badge ${sCls}`; indBadge.textContent = sTxt; }

      const [aboPillCls, aboPillTxt] = abo.overallStatus === "valid" ? ["badge-ok", abo.overallLabel]
        : abo.overallStatus === "legacy" ? ["badge-blue", `${abo.effectiveAboRh} (Imported)`]
          : abo.overallStatus === "error" ? ["badge-err", abo.overallLabel]
            : abo.overallStatus === "pending" ? ["badge-warn", abo.overallLabel]
              : ["badge-neutral", "Pending"];

      const fmtPair = (lbl, v) => `${lbl}: ${v || "—"}`;
      const fwdSummary = [fmtPair("-A", t.forward?.antiA), fmtPair("-B", t.forward?.antiB), t.forward?.antiAB ? fmtPair("-A,B", t.forward.antiAB) : ""].filter(Boolean).join(", ");
      const revSummary = [fmtPair("A₁", t.reverse?.a1Cells), fmtPair("B", t.reverse?.bCells)].join(", ");
      const rhSummary = [fmtPair("-D", t.rh?.antiD), fmtPair("Con", t.rh?.control)].join(", ");
      const wdSummary = abo.weakDActive
        ? `<div><strong>Weak D (IAT):</strong> ${esc([fmtPair("-D", t.weakD?.antiD), fmtPair("CC", t.weakD?.antiDCc), fmtPair("Con", t.weakD?.control), fmtPair("Con CC", t.weakD?.controlCc)].join(", "))} (${esc(abo.weakDNote || abo.weakDStatus)})</div>`
        : "";

      const screenCellSummary = res.screenLot && res.screenCells.length > 0
        ? res.screenCells.map(c => `S${c.cellId}: ${Utils.formatPhaseReactions(res.screenPhases, c.reactions) || "—"}`).join(" • ")
        : "No screen lot selected";

      let indCalloutHtml = "";
      if (res.screenStatus === "positive") {
        indCalloutHtml = `<div class="ts-callout ts-callout-info"><span><strong>Antibody Investigation Indicated:</strong> Positive Antibody Screen inherited from Type &amp; Screen. Screen cell reactions below participate in antibody matching, follow-up exclusions, and Rule of 3.</span></div>`;
      } else if (res.screenStatus === "negative") {
        indCalloutHtml = `<div class="ts-callout ts-callout-ok">
          <span><strong>Antibody Investigation Not Indicated:</strong> Antibody Screen is Negative. Per SOP, antibody screen testing is complete and a screen antigram is not filled out unless clinically indicated.</span>
          ${res.screenLot ? `<button type="button" class="btn btn-sm no-print" data-toggle-inv-antigram>${Store.ui.showNegInvScreenAntigram ? "Hide Screen Antigram" : "Show Screen Antigram"}</button>` : ""}
        </div>`;
      } else if (res.screenStatus === "invalid") {
        indCalloutHtml = `<div class="ts-callout ts-callout-err"><span><strong>Antibody Screen Invalid / Incomplete:</strong> Resolve and repeat Antibody Screen testing in Type &amp; Screen before interpreting this investigation.</span></div>`;
      } else if (res.screenStatus === "incomplete") {
        indCalloutHtml = `<div class="ts-callout ts-callout-warn"><span><strong>Antibody Screen Incomplete:</strong> Enter all screening cell results in Type &amp; Screen to confirm whether an Antibody Investigation is indicated.</span></div>`;
      } else {
        indCalloutHtml = `<div class="ts-callout ts-callout-neutral">
          <span><strong>Awaiting Type &amp; Screen:</strong> Complete ABO/Rh typing and Antibody Screen in the Type &amp; Screen tab to inherit results and confirm investigation indication.</span>
          ${res.screenLot ? `<button type="button" class="btn btn-sm no-print" data-toggle-inv-antigram>${Store.ui.showNegInvScreenAntigram ? "Hide Screen Antigram" : "Show Screen Antigram"}</button>` : ""}
        </div>`;
      }

      const showAntigram = Boolean(res.screenLot && (res.screenStatus === "positive" || res.screenStatus === "invalid" || Store.ui.showNegInvScreenAntigram));
      const mInfo = Config.SCREEN_METHOD_INFO[Store.caseState.screenMethod] || { antigramHeading: "Screen Results" };
      const antigramHtml = showAntigram ? `<div class="ts-screen-antigram-wrap" id="invScreenAntigramWrap">
        ${UI.buildScreenAntigramDocStripHtml(res)}
        <div class="antigram-scroll" data-scroll-id="screen" id="screenAntigramContainer">
          ${UI.buildAntigramTableHtml({
        metaHeading: "Screen Cell Profile", rxnHeading: mInfo.antigramHeading,
        antigens: res.panelLot ? res.antigens : res.screenLot.antigens, cells: res.screenCells, phases: res.screenPhases,
        readOnly: true, markings: res.screenFollowup.markings, topMarks: UI.getFollowupTopMarks(res.screenFollowup.newlyRuledOut),
      })}
        </div>
      </div>` : "";

      container.innerHTML = `
        <div class="ts-inherit-grid print-hide-duplicate">
          <div class="ts-inherit-box">
            <div class="flex-between">
              <span class="result-box-label">ABO &amp; Rh (D) Typing</span>
              <span class="badge ${aboPillCls}">${esc(aboPillTxt)}</span>
            </div>
            <div class="ts-inherit-kv">
              <div><strong>Specimen:</strong> ${esc(Config.SPECIMEN_TYPES[abo.specimenType] || "Adult Patient")}</div>
              ${abo.hasAnyEntry
          ? `<div><strong>Forward:</strong> ${esc(fwdSummary)} &bull; <strong>Reverse:</strong> ${esc(revSummary)}</div>
                   <div><strong>Rh (D):</strong> ${esc(rhSummary)} (${esc(abo.finalRhLabel)})</div>${wdSummary}`
          : abo.isLegacyFallback
            ? `<div class="muted-note">Imported ABO/Rh (${esc(abo.effectiveAboRh)}) — enter typing reactions in Type &amp; Screen to verify.</div>`
            : `<div class="muted-note">No ABO/Rh typing reactions entered in Type &amp; Screen yet.</div>`}
            </div>
          </div>
          <div class="ts-inherit-box">
            <div class="flex-between">
              <span class="result-box-label">Antibody Screen</span>
              <span class="badge ${sCls}">${esc(res.screenStatus === "positive" ? "Positive" : res.screenStatus === "negative" ? "Negative" : res.screenStatus === "invalid" ? "Invalid" : res.screenStatus === "incomplete" ? "Incomplete" : "Pending")}</span>
            </div>
            <div class="ts-inherit-kv">
              <div><strong>Method:</strong> ${esc(Store.caseState.screenMethod)}${res.screenLot ? ` &bull; <strong>Lot:</strong> ${esc(res.screenLot.lotNumber)} (${esc(res.screenLot.concentration)}) ${UI.expBadgeHtml(res.screenLot.expDate)}` : ""}</div>
              <div><strong>Results:</strong> ${esc(screenCellSummary)}</div>
            </div>
          </div>
        </div>
        ${indCalloutHtml}
        ${antigramHtml}`;

      const outcomeHtml = showAntigram ? UI.buildFollowupOutcomeHtml(res.screenFollowup, "Screen", false) : "";
      if (outcomeBar) {
        outcomeBar.classList.toggle("hidden", !outcomeHtml);
        outcomeBar.innerHTML = outcomeHtml || "";
      }
      const nextScrollEl = $("screenAntigramContainer");
      if (nextScrollEl && prevScrollLeft > 0) nextScrollEl.scrollLeft = prevScrollLeft;
    },
    renderPanelSection(res) {
      const method = Store.caseState.panelMethod, reqConc = Utils.getRequiredConcentration(method);
      $("panelMethodSelect").value = method;
      $("panelConcBadge").textContent = reqConc === "0.8%" ? "0.8% Panels (GEL)" : "3-5% Panels (Tube)";
      UI.populateLotSelect($("panelLotSelect"), "Panel", reqConc, Store.caseState.panelLotId);
      const container = $("initialAntigramContainer");
      if (!res.panelLot) {
        $("panelExpiryBadge").innerHTML = ""; $("activePanelHeading").textContent = "Antibody Panel"; $("activePanelLotMeta").textContent = "None Loaded";
        container.innerHTML = `<div class="empty-state">${Store.caseState.missingLotNotices?.panel ? esc(Store.caseState.missingLotNotices.panel) : `No <strong>${reqConc} Panel</strong> lot selected for ${esc(method)}.`}</div>`;
        return;
      }
      $("activePanelHeading").textContent = `Antibody Panel — ${res.panelLot.name}`;
      $("activePanelLotMeta").textContent = `Lot ${res.panelLot.lotNumber} • ${res.panelLot.concentration} • ${res.initialCells.length} Cells`;
      $("panelExpiryBadge").innerHTML = UI.expBadgeHtml(res.panelLot.expDate);
      container.innerHTML = UI.buildAntigramTableHtml(UI.getPanelTableOpts(res));
    },
    renderSelectedCellsSection(res) {
      const container = $("selectedCellsContainer");
      if (res.selectedCellResults.length === 0) {
        container.innerHTML = `<div class="muted-note">No Selected Cells added yet. Click <strong>+ Add Selected Cells</strong> to rule out remaining CROs or satisfy unmet Rule of 3 criteria (supports mixing 0.8% GEL and 3-5% Tube methods independently).</div>`;
        return;
      }
      container.innerHTML = res.selectedCellResults.map(item => {
        const { block, method, phases, expDate, cells, newlyRuledOut, markings } = item;
        const tableHtml = UI.buildAntigramTableHtml({
          metaHeading: "Selected Cells", rxnHeading: "Test Results", antigens: res.antigens, cells, phases,
          scope: block.id, markings, topMarks: UI.getFollowupTopMarks(newlyRuledOut),
        });
        return `<div class="followup-block" data-sc-id="${esc(block.id)}">
          <div class="followup-header">
            <div class="flex-row">
              <strong>${esc(block.name)}</strong><span class="badge badge-blue">Lot ${esc(block.lotNumber)}</span>
              <span class="badge badge-neutral">${esc(method)}</span><span class="badge badge-neutral">${esc(block.concentration)}</span>
              ${UI.expBadgeHtml(expDate)}
            </div>
            <button class="btn btn-danger btn-sm no-print" data-remove-sc="${esc(block.id)}">Remove</button>
          </div>
          <div class="antigram-scroll" data-scroll-id="sc_${esc(block.id)}">${tableHtml}</div>
          <div class="outcome-bar">${UI.buildFollowupOutcomeHtml(item, "", true)}</div>
        </div>`;
      }).join("");
    },
    renderResultsSummary(res) {
      const statusBadge = $("overallStatusBadge"), acStr = Utils.formatPhaseReactions(res.panelPhases, res.acReactions) || "—";
      const [acCls, acTxt] = CE.isRowInvalid(res.acReactions) ? ["badge-err", `AC (${acStr}): INVALID / INCOMPLETE`]
        : CE.isCellValidPositive(res.acReactions) ? ["badge-warn", `AC (${acStr}): POSITIVE — Suspect Autoantibody`]
          : CE.hasAnyRowEntry(res.acReactions) ? ["badge-ok", `AC (${acStr}): NEGATIVE — Alloantibody`]
            : ["badge-neutral", `AC (${acStr}): Not Entered`];

      const initialCroHtml = res.initialCros.map(UI.formatAntiHtml).join(", ") || "None";
      const remainingCroList = res.remainingCros.map(UI.formatAntiHtml);
      const lowFreqHtml = res.lowFreq.map(UI.formatAntiHtml).join(", ") || "None";
      const allRo3Met = res.suspected.length > 0 && res.suspected.every(ag => res.ro3[ag]?.met);
      const hasDisc = res.contradictions.length > 0 || res.unexplainedPos.length > 0;
      const [ovCls, ovTxt] = !res.hasAnyTested ? ["badge-neutral", "Awaiting Panel Reactions"]
        : hasDisc ? ["badge-err", "Discrepancy — Review Reactivity & Exclusions"]
          : res.suspected.length > 0 && allRo3Met && remainingCroList.length === 0 ? ["badge-ok", "Workup Complete (Ro3 Met, 0 Remaining CROs)"]
            : res.suspected.length > 0 ? ["badge-warn", `In Progress — ${remainingCroList.length} CRO(s) • Ro3 ${allRo3Met ? "Met" : "Incomplete"}`]
              : ["badge-blue", "No Reactive Panel Cells"];
      statusBadge.className = `badge ${ovCls}`; statusBadge.textContent = ovTxt;

      const suspectedHero = res.suspected.length === 0 ? "None Identified" : res.suspected.map(ag =>
        `<div class="ab-hero-line">${res.ro3[ag]?.met ? `<s class="ab-probable struck">Probable</s>` : `<span class="ab-probable">Probable</span>`} ${UI.formatAntiHtml(ag)}</div>`
      ).join("");
      const ro3Html = res.suspected.length === 0 ? `<div class="muted-note">Enter positive &amp; negative panel reactions to evaluate Rule of 3.</div>`
        : res.suspected.map(ag => {
          const r = res.ro3[ag];
          return `<div class="ro3-item">
            <div class="flex-between" style="margin-bottom:0.25rem;"><strong>${UI.formatAntiHtml(ag)}</strong><span class="badge ${r.met ? "badge-ok" : "badge-warn"}">${r.met ? "Ro3 MET" : "Ro3 NOT MET"}</span></div>
            <div><strong>Pos (${r.allPos.length}/3):</strong> ${esc(r.allPos.join(", ") || "None")}</div>
            <div><strong>Neg (${r.allNeg.length}/3):</strong> ${esc(r.allNeg.join(", ") || "None")}</div>
            ${r.duplicateDonorsSkipped.length ? `<div class="muted-note">Duplicate donor(s) not double-counted: ${esc(r.duplicateDonorsSkipped.join(", "))}</div>` : ""}
          </div>`;
        }).join("");
      const comboPicker = res.matchingCombos.length > 1 ? (() => {
        const visible = res.matchingCombos.slice(0, 6), hidden = res.matchingCombos.length - visible.length;
        const pills = visible.map((c, idx) => `<button type="button" class="combo-pill ${idx === res.activeComboIndex ? "active" : ""}" data-select-combo="${esc(c.join(","))}" data-select-combo-idx="${idx}">${c.map(UI.formatAntiHtml).join(" + ")}</button>`).join("");
        return `<div class="combo-picker">
          <strong>Valid matching combinations (${res.matchingCombos.length} total — click to evaluate Ro3 &amp; Phenotype):</strong>
          <div class="combo-pills">${pills}${hidden > 0 ? `<span class="badge badge-neutral">+${hidden} more</span>` : ""}</div>
        </div>`;
      })() : "";

      $("resultsSummaryGrid").innerHTML = `
        <div class="result-box">
          <div class="result-box-label">Suspected Antibody ID &amp; Autocontrol</div>
          <div class="ab-hero">${suspectedHero}</div>${comboPicker}
          <div class="flex-row"><span class="badge ${acCls}">${esc(acTxt)}</span>${CE.isCellValidPositive(res.acReactions) ? `<button type="button" class="btn btn-sm no-print" data-go-dat title="Investigate positive autocontrol with DAT">Open DAT →</button>` : ""}</div>
          ${res.unexplainedPos.length ? `<div class="badge badge-err badge-wrap">Unexplained positive cell(s): ${esc(res.unexplainedPos.join(", "))}</div>` : ""}
          ${res.contradictions.length ? `<div class="badge badge-err badge-wrap"><span>Follow-up contradiction(s): ${res.contradictions.map(c => `${UI.formatAntiHtml(c.antigen)} neg on ${esc(c.cellLabel)}`).join("; ")}</span></div>` : ""}
        </div>
        <div class="result-box">
          <div class="result-box-label">Cannot Rule Outs (CROs) &amp; Low-Frequency</div>
          ${!res.hasAnyTested ? `<div class="muted-note">Enter valid panel reactions to evaluate exclusions, CROs, and low-frequency antigens.</div>`
          : `<div><strong>Initial CROs (untouched):</strong> ${initialCroHtml}</div>
               <div><strong>Remaining CROs:</strong> ${remainingCroList.length === 0 ? `<span class="badge badge-ok">None — All Ruled Out</span>` : `<span class="outcome-warn">${remainingCroList.join(", ")}</span>`}</div>
               ${res.phenoExcludedCros.length ? `<div class="muted-note"><strong>Ruled out by Patient Phenotype (Ag+):</strong> <span class="outcome-ok">${res.phenoExcludedCros.map(UI.formatAntiHtml).join(", ")}</span></div>` : ""}
               <div class="muted-note"><strong>Low-Freq (■):</strong> ${lowFreqHtml}</div>`}
        </div>
        <div class="result-box"><div class="result-box-label">Rule of 3 (Ro3) Verification</div>${ro3Html}</div>`;
    },

    /* Phenotyping Shared Helpers + Full Render + Incremental Patch */
    getPhenoInputCls(val, isCc, evalObj, requiresCc) {
      const low = lowTrim(val);
      if (!isCc) {
        const bad = (evalObj.hasEntry && Config.NOT_TESTED_GRADES.has(low)) || (evalObj.gradeInvalid && !Config.NOT_TESTED_GRADES.has(low) && !CE.isValidPhenoGrade(val));
        return `rxn-input ${bad ? "rxn-err" : CE.isPhenoPositiveGrade(val) ? "rxn-pos" : ""}`;
      }
      const badCc = evalObj.ccInvalid || (requiresCc && !Config.NOT_TESTED_GRADES.has(low) && (low === "o" || !Config.VALID_REACTION_GRADES.has(low)));
      return `rxn-input ${badCc ? "rxn-err" : ""}`;
    },
    syncPhenoToolbarAndBadge(res) {
      const displayAgs = res.phenoDisplayAntigens;
      const setBtn = (id, missing, label) => {
        const btn = $(id);
        if (!btn) return;
        btn.disabled = missing.length === 0;
        btn.textContent = missing.length > 0 ? `${label} (${missing.length})` : label;
      };
      setBtn("btnAddSuspectedPhenos", res.suspected.filter(ag => !displayAgs.includes(ag)), "+ Add Suspected Antibodies");
      setBtn("btnAddCroPhenos", res.remainingCros.filter(ag => !displayAgs.includes(ag)), "+ Add Remaining CROs");
      if ($("btnRemoveAllPhenos")) $("btnRemoveAllPhenos").disabled = displayAgs.length === 0;

      const badge = $("phenoSummaryBadge");
      if (!badge) return;
      if (displayAgs.length === 0) { badge.className = "badge badge-neutral"; badge.textContent = "No Active Antisera"; return; }
      const anyQcFail = displayAgs.some(ag => res.phenoResults[ag]?.qcStatus === "failed");
      const anyCcMissing = displayAgs.some(ag => {
        const pr = res.phenoResults[ag];
        return pr && (pr.qcStatus === "cc_pending" || pr.patientStatus === "cc_missing" || Object.values(pr.donorResults || {}).some(d => d.status === "cc_missing"));
      });
      const passed = displayAgs.filter(ag => res.phenoResults[ag]?.qcStatus === "passed").length;
      const [cls, txt] = anyQcFail ? ["badge-err", "QC Failed — Repeat Required"]
        : anyCcMissing ? ["badge-warn", "Check Cells Required"]
          : passed === displayAgs.length ? ["badge-ok", `${passed}/${displayAgs.length} Antisera QC Passed`]
            : ["badge-blue", `${displayAgs.length} Antisera (${passed} QC Passed)`];
      badge.className = `badge ${cls}`; badge.textContent = txt;
    },
    getPhenoCardPresentation(ag, pr, res) {
      const isSuspected = res.suspected.includes(ag), isCro = res.remainingCros.includes(ag) || res.phenoExcludedCros.includes(ag);
      const qcBadge = pr.qcStatus === "passed" ? `<span class="badge badge-ok">QC Passed</span>`
        : pr.qcStatus === "failed" ? `<span class="badge badge-err">QC FAILED</span>`
          : pr.qcStatus === "cc_pending" ? `<span class="badge badge-warn">${pr.posEval.status === "pos" ? "Awaiting CC" : "QC Pending (CC Req)"}</span>`
            : `<span class="badge badge-neutral">QC Pending</span>`;
      const roleBadge = isSuspected ? `<span class="badge badge-blue">Suspected Ab</span>`
        : res.phenoExcludedCros.includes(ag) ? `<span class="badge badge-ok">CRO Ruled Out</span>`
          : isCro ? `<span class="badge badge-warn">Remaining CRO</span>` : "";

      let ptRowCls = "", ptBadgeHtml = `<span class="muted-note">Pending</span>`;
      if (pr.patientStatus === "ineligible") ptBadgeHtml = `<span class="badge badge-warn">Ineligible (${Store.caseState.patient.transfusedLast3Mo ? "Transfused ≤ 3 mo" : "Previously typed"})</span>`;
      else if (pr.patientStatus === "qc_failed") { ptRowCls = "row-err"; ptBadgeHtml = `<span class="badge badge-err">Invalid — QC Failed</span>`; }
      else if (pr.patientStatus === "cc_missing") { ptRowCls = "row-err"; ptBadgeHtml = `<span class="badge badge-err">CC Required</span>`; }
      else if (pr.patientStatus === "invalid") { ptRowCls = "row-err"; ptBadgeHtml = `<span class="badge badge-err">${pr.patientEval.ccStatus === "invalid_low" ? "Repeat (CC < 2+)" : "Invalid Grade"}</span>`; }
      else if (pr.patientStatus === "qc_pending") ptBadgeHtml = `<span class="badge badge-warn">${pr.qcStatus === "cc_pending" ? "Awaiting QC CC" : "Awaiting QC"}</span>`;
      else if (pr.patientStatus === "neg") {
        ptRowCls = isSuspected ? "row-ok" : "";
        ptBadgeHtml = isSuspected ? `<span class="badge badge-ok">Ag− (Supports allo-${UI.formatAntiHtml(ag)})</span>` : `<span class="badge badge-neutral">Ag− (0)</span>`;
      } else if (pr.patientStatus === "pos") {
        ptRowCls = isSuspected ? "row-err" : "row-ok";
        ptBadgeHtml = isSuspected ? `<span class="badge badge-err">CONFLICT: Patient Ag+!</span>`
          : res.phenoExcludedCros.includes(ag) ? `<span class="badge badge-ok">Ag+ (CRO Ruled Out)</span>` : `<span class="badge badge-ok">Ag+ (+)</span>`;
      }

      const ps = pr.posEval.status, ns = pr.negEval.status;
      const posRowCls = ["neg", "cc_missing", "invalid"].includes(ps) ? "row-err" : ps === "pos" ? "row-ok" : "";
      const posBadgeHtml = ps === "pos" ? `<span class="badge badge-ok">Pass (+)</span>`
        : (ps === "neg" || ps === "cc_missing") ? `<span class="badge badge-err">FAIL (Neg)</span>`
          : ps === "invalid" ? `<span class="badge badge-err">Invalid</span>` : `<span class="muted-note">Required</span>`;
      const negRowCls = ["pos", "cc_missing", "invalid"].includes(ns) ? "row-err" : ns === "neg" ? "row-ok" : "";
      const negBadgeHtml = ns === "neg" ? `<span class="badge badge-ok">Pass (0)</span>`
        : ns === "pos" ? `<span class="badge badge-err">FAIL (Pos)</span>`
          : ns === "cc_missing" ? `<span class="badge badge-err">CC Required</span>`
            : ns === "invalid" ? `<span class="badge badge-err">${pr.negEval.ccStatus === "invalid_low" ? "FAIL (CC < 2+)" : "Invalid Grade"}</span>` : `<span class="muted-note">Required</span>`;
      return { qcBadge, roleBadge, ptRowCls, ptBadgeHtml, posRowCls, posBadgeHtml, negRowCls, negBadgeHtml };
    },
    getPhenoDonorPresentation(dRes, pr) {
      if (dRes.status === "qc_failed") return ["row-err", `<span class="badge badge-err">QC Failed</span>`];
      if (dRes.status === "cc_missing") return ["row-err", `<span class="badge badge-err">CC Required</span>`];
      if (dRes.status === "invalid") return ["row-err", `<span class="badge badge-err">${dRes.ccStatus === "invalid_low" ? "Repeat (CC < 2+)" : "Invalid Grade"}</span>`];
      if (dRes.status === "qc_pending") return ["", `<span class="badge badge-warn">${pr.qcStatus === "cc_pending" ? "Awaiting QC CC" : "Awaiting QC"}</span>`];
      if (dRes.status === "neg") return ["row-ok", `<span class="badge badge-ok">Ag− (0)</span>`];
      if (dRes.status === "pos") return ["row-err", `<span class="badge badge-err">Ag+ (Incompatible)</span>`];
      return ["", `<span class="muted-note">Pending</span>`];
    },
    getPhenoCcMeta(rowData, evalObj, requiresCc) {
      if (!requiresCc) return { naLocked: true, naReason: "Not applicable for this method", placeholder: "N/A" };
      const resRaw = rowData?.result || "", ccRaw = rowData?.cc || "";
      const ccEmpty = Config.NOT_TESTED_GRADES.has(lowTrim(ccRaw));
      if (CE.isPhenoPositiveGrade(resRaw) && ccEmpty) {
        return { naLocked: true, naReason: "Not applicable — result is positive", placeholder: "N/A" };
      }
      if (Config.NEGATIVE_REACTION_GRADES.has(lowTrim(resRaw))) {
        return { naLocked: false, naReason: "", placeholder: "≥ 2+" };
      }
      return { naLocked: false, naReason: "", placeholder: "If Res 0" };
    },
    buildPhenoCcInnerHtml(scope, rowType, cellId, rowData, evalObj, requiresCc) {
      const ccMeta = UI.getPhenoCcMeta(rowData, evalObj, requiresCc);
      if (ccMeta.naLocked) return `<span class="na-cell" title="${esc(ccMeta.naReason)}">N/A</span>`;
      return `<input type="text" maxlength="5" class="${UI.getPhenoInputCls(rowData?.cc, true, evalObj, true)}" data-scope="${esc(scope)}" data-row-type="${rowType}" data-cell-id="${esc(cellId)}" data-phase="cc" value="${esc(rowData?.cc || "")}" placeholder="${esc(ccMeta.placeholder)}" />`;
    },
    renderPhenotypes(res) {
      const sel = $("addPhenoSelect"), allAgs = [...new Set([...Config.STANDARD_ANTIGENS, "Dia", "Wra", "Cob", ...(res.antigens || [])])];
      const agSig = allAgs.join("\u0000");
      if (sel.dataset.agSig !== agSig || sel.options.length === 0) {
        const prevVal = sel.value;
        sel.innerHTML = allAgs.map(ag => `<option value="${esc(ag)}">${esc(ag)}</option>`).join("");
        sel.dataset.agSig = agSig;
        if (prevVal && allAgs.includes(prevVal)) sel.value = prevVal;
      }
      UI.syncPhenoToolbarAndBadge(res);
      const container = $("phenotypeContainer"), displayAgs = res.phenoDisplayAntigens;
      const donorUnits = Store.caseState.donorUnits || [];
      if (displayAgs.length === 0) {
        const linkedMsg = donorUnits.length > 0 ? ` (${donorUnits.length} donor unit${donorUnits.length === 1 ? "" : "s"} linked from Crossmatch)` : "";
        container.innerHTML = `<div class="muted-note">No phenotyping cards active${linkedMsg}. Click <strong>+ Add Suspected Antibodies</strong>, <strong>+ Add Remaining CROs</strong>, <strong>+ Long-Term Panel</strong>, or select an antigen above to add an antisera worksheet.</div>`;
        return;
      }
      const tubeLots = Store.library.filter(l => (l.type === "Screen" || l.type === "Panel") && l.concentration === "3-5%");
      const tsLabel = String(Store.caseState.patient.tsNumber || "").trim() || "TS#";
      const phenoCells = (scope, rowType, cellId, rowData, evalObj, requiresCc) => {
        const resMissing = evalObj.hasEntry && Config.NOT_TESTED_GRADES.has(lowTrim(rowData?.result));
        return `
        <td class="col-center"><input type="text" maxlength="5" class="${UI.getPhenoInputCls(rowData?.result, false, evalObj, requiresCc)}" data-scope="${esc(scope)}" data-row-type="${rowType}" data-cell-id="${esc(cellId)}" data-phase="result" value="${esc(rowData?.result || "")}" placeholder="${resMissing ? "Req" : "·"}" /></td>
        <td class="col-center" data-pheno-cc-cell data-scope="${esc(scope)}" data-row-type="${rowType}" data-cell-id="${esc(cellId)}">${UI.buildPhenoCcInnerHtml(scope, rowType, cellId, rowData, evalObj, requiresCc)}</td>`;
      };

      container.innerHTML = `<div class="pheno-cards-grid">${displayAgs.map(ag => {
        const pr = res.phenoResults[ag], c = pr.card, scope = `pheno:${ag}`;
        const p = UI.getPhenoCardPresentation(ag, pr, res);
        const ctrlRow = (ctrlKey, title, cellId, focusPref, hintLbl, evalObj, rowCls, badgeHtml) => {
          const cr = c[ctrlKey] || {};
          const hint = `-${ag} ${hintLbl}${cr.cellId ? ` #${cr.cellId}` : ""}`;
          const lotInpId = `pheno-${ag}-${focusPref}-lot`;
          const cellInpId = `pheno-${ag}-${focusPref}-cell`;
          const cellEx = ctrlKey === "posCtrl" ? "e.g., 3" : "e.g., 1";
          return `<tr class="${rowCls}" data-pheno-row="${ctrlKey}">
            <td>
              <div class="pheno-sample-row">
                <span class="pheno-sample-label"><strong>${title}</strong><span class="tube-hint" data-ctrl-tube-hint="${ctrlKey}" title="${title} tube label">${esc(hint)}</span></span>
                <div class="pheno-inline-fields ctrl-inline-inputs">
                  <div class="pheno-inline-field">
                    <label for="${esc(lotInpId)}">Lot #</label>
                    <input id="${esc(lotInpId)}" type="text" class="ctrl-lot-inp" placeholder="e.g., 3SR2701" data-pheno-ctrl="${ctrlKey}" data-ctrl-field="lotNumber" data-pheno-ag="${esc(ag)}" data-focus-key="pheno:${esc(ag)}:${focusPref}Lot" value="${esc(cr.lotNumber || "")}" />
                  </div>
                  <div class="pheno-inline-field">
                    <label for="${esc(cellInpId)}">Cell #</label>
                    <input id="${esc(cellInpId)}" type="text" class="ctrl-cell-inp" placeholder="${cellEx}" data-pheno-ctrl="${ctrlKey}" data-ctrl-field="cellId" data-pheno-ag="${esc(ag)}" data-focus-key="pheno:${esc(ag)}:${focusPref}Cell" value="${esc(cr.cellId || "")}" />
                  </div>
                </div>
              </div>
            </td>
            ${phenoCells(scope, ctrlKey, cellId, cr, evalObj, pr.requiresCc)}
            <td data-pheno-status>${badgeHtml}</td>
          </tr>`;
        };
        const donorRows = donorUnits.length === 0
          ? `<tr><td colspan="4" class="muted-note" style="text-align:center; padding:0.45rem;">No donor units added yet — click <strong>+ Add Donor Unit</strong> above (or add on the Crossmatch tab).</td></tr>`
          : donorUnits.map((u, idx) => {
            const dRow = c.donors?.[u.id] || { result: "", cc: "" }, dRes = pr.donorResults[u.id];
            const [dRowCls, dBadge] = UI.getPhenoDonorPresentation(dRes, pr);
            const dHint = `-${ag} ${Utils.getUnitSuffix(u.unitNumber, 3) || `#${idx + 1}`}`;
            const unitInpId = `pheno-${ag}-donor-${u.id}-unit`;
            const aboSelId = `pheno-${ag}-donor-${u.id}-abo`;
            return `<tr class="${dRowCls}" data-pheno-row="donor" data-pheno-donor-id="${esc(u.id)}">
              <td>
                <div class="pheno-sample-row">
                  <span class="pheno-donor-row-title">
                    <span class="donor-idx-tag">Donor #${idx + 1}</span>
                    <span class="tube-hint" data-pheno-donor-hint title="Phenotyping tube label">${esc(dHint)}</span>
                  </span>
                  <div class="pheno-inline-fields donor-inline-inputs">
                    <div class="pheno-inline-field pheno-inline-field-unit">
                      <label for="${esc(unitInpId)}">Donor Unit #</label>
                      <input id="${esc(unitInpId)}" type="text" class="donor-inline-unit-inp" placeholder="e.g., C0510 20 254523" data-pheno-donor-unit-inp="${esc(u.id)}" data-focus-key="pheno:${esc(ag)}:donor:${esc(u.id)}:unitNumber" value="${esc(u.unitNumber || "")}" />
                    </div>
                    <div class="pheno-inline-field">
                      <label for="${esc(aboSelId)}">ABO/Rh</label>
                      <select id="${esc(aboSelId)}" class="donor-inline-abo-sel" data-pheno-donor-abo="${esc(u.id)}">
                        <option value="">Select</option>${Config.ABO_RH_OPTIONS.map(o => `<option value="${o}" ${u.aboRh === o ? "selected" : ""}>${o}</option>`).join("")}
                      </select>
                    </div>
                    <button type="button" class="btn btn-sm btn-danger pheno-inline-rm-btn no-print" data-pheno-remove-donor="${esc(u.id)}" title="Remove Donor #${idx + 1} from Phenotyping &amp; Crossmatch">Remove</button>
                  </div>
                </div>
              </td>
              ${phenoCells(scope, "donor", u.id, dRow, dRes, pr.requiresCc)}
              <td data-pheno-status>${dBadge}</td>
            </tr>`;
          }).join("");
        return `<div class="pheno-card ${pr.qcStatus === "failed" ? "qc-failed" : ""}" data-pheno-card="${esc(ag)}">
          <div class="pheno-card-header">
            <div class="flex-row"><strong style="font-size:14px;">${UI.formatAntiHtml(ag)}</strong><span data-pheno-role-slot>${p.roleBadge}</span><span data-pheno-qc-slot>${p.qcBadge}</span></div>
            <div class="flex-row no-print">
              <label style="font-size:11.5px; display:inline-flex; align-items:center; gap:0.3rem; cursor:pointer;" title="Recipient was previously phenotyped for this antigen"><input type="checkbox" data-pheno-prev="${esc(ag)}" ${c.previouslyTyped ? "checked" : ""} />Prev. Typed</label>
              <button type="button" class="btn btn-sm btn-danger" data-del-pheno="${esc(ag)}" title="Remove ${esc(ag)} card">Remove</button>
            </div>
          </div>
          <div class="pheno-qc-banner ${pr.qcStatus === "failed" ? "" : "hidden"}" data-pheno-qc-banner>QC FAILED — Repeat Positive &amp; Negative Controls and ALL Samples Tested With This Antisera.</div>
          <div class="pheno-meta-bar">
            <div class="pheno-meta-grid">
              <div class="pheno-meta-field"><label>Manufacturer</label><input type="text" data-pheno-meta="manufacturer" data-pheno-ag="${esc(ag)}" data-focus-key="pheno:${esc(ag)}:manufacturer" placeholder="e.g., DBL, Ortho" value="${esc(c.manufacturer || "")}" /></div>
              <div class="pheno-meta-field"><label>Antisera Lot #</label><input type="text" data-pheno-meta="lotNumber" data-pheno-ag="${esc(ag)}" data-focus-key="pheno:${esc(ag)}:lotNumber" placeholder="e.g., K 41577" value="${esc(c.lotNumber || "")}" /></div>
              <div class="pheno-meta-field"><label>Testing Method</label><select data-pheno-meta="method" data-pheno-ag="${esc(ag)}">${Config.PHENO_METHODS.map(m => `<option value="${m}" ${pr.method === m ? "selected" : ""}>${m}${m === "IAT" ? " (CC Req)" : ""}</option>`).join("")}</select></div>
            </div>
            ${tubeLots.length ? `<div class="pheno-ctrl-toolbar no-print">
              <span class="muted-note">Controls (3-5% cells, het Pos):</span>
              <select data-pheno-autofill="${esc(ag)}" aria-label="Auto-fill positive and negative controls from 3-5% library">
                <option value="">Auto-fill Controls from 3-5% Library…</option>
                ${tubeLots.map(l => `<option value="${esc(l.id)}">${esc(l.name)} — Lot ${esc(l.lotNumber)}</option>`).join("")}
              </select>
            </div>` : ""}
          </div>
          <div class="ts-table-wrap"><table class="pheno-table"><thead><tr><th>Sample / Control</th><th class="col-center">Result</th><th class="col-center">CC</th><th>Status</th></tr></thead><tbody>
            <tr class="${p.ptRowCls}" data-pheno-row="patient">
              <td><strong>Patient Cells</strong> <span class="tube-hint" data-pheno-pt-hint title="Patient phenotyping tube label">${esc(`-${ag} ${tsLabel}`)}</span></td>
              ${pr.patientIneligible ? `<td colspan="2" class="col-center"><span class="na-cell">Do Not Test</span></td>` : phenoCells(scope, "patient", "PT", c.patient, pr.patientEval, pr.requiresCc)}
              <td data-pheno-status>${p.ptBadgeHtml}</td>
            </tr>
            ${ctrlRow("posCtrl", "Positive Control", "POS", "pos", "pos", pr.posEval, p.posRowCls, p.posBadgeHtml)}
            ${ctrlRow("negCtrl", "Negative Control", "NEG", "neg", "neg", pr.negEval, p.negRowCls, p.negBadgeHtml)}
            <tr class="pheno-divider-row"><td colspan="4"><div class="flex-between"><span>Donor Units (Synced with Crossmatch)</span><button type="button" class="btn btn-sm pheno-divider-add-btn no-print" data-pheno-add-donor>+ Add Donor Unit</button></div></td></tr>${donorRows}
          </tbody></table></div>
        </div>`;
      }).join("")}</div>`;
    },
    patchPhenotypeCards(res, syncValues = false) {
      const container = $("phenotypeContainer");
      if (!container) return false;
      const displayAgs = res.phenoDisplayAntigens, cardEls = $$("[data-pheno-card]", container);
      if (cardEls.length !== displayAgs.length || displayAgs.some((ag, i) => cardEls[i].dataset.phenoCard !== ag)) return false;
      UI.syncPhenoToolbarAndBadge(res);
      if (displayAgs.length === 0) return true;

      const tsLabel = String(Store.caseState.patient.tsNumber || "").trim() || "TS#", donorUnits = Store.caseState.donorUnits || [], activeEl = document.activeElement;
      for (let i = 0; i < displayAgs.length; i++) {
        const ag = displayAgs[i], cardEl = cardEls[i], pr = res.phenoResults[ag];
        if (!pr) return false;
        const c = pr.card, p = UI.getPhenoCardPresentation(ag, pr, res);
        cardEl.classList.toggle("qc-failed", pr.qcStatus === "failed");
        cardEl.querySelector("[data-pheno-qc-banner]")?.classList.toggle("hidden", pr.qcStatus !== "failed");
        const roleSlot = cardEl.querySelector("[data-pheno-role-slot]"); if (roleSlot) roleSlot.innerHTML = p.roleBadge;
        const qcSlot = cardEl.querySelector("[data-pheno-qc-slot]"); if (qcSlot) qcSlot.innerHTML = p.qcBadge;

        const patchRow = (rowEl, rowCls, badgeHtml, rowData, evalObj) => {
          if (!rowEl) return;
          rowEl.className = rowCls;
          const stTd = rowEl.querySelector("[data-pheno-status]"); if (stTd) stTd.innerHTML = badgeHtml;
          const resInp = rowEl.querySelector('.rxn-input[data-phase="result"]');
          if (resInp) {
            const val = rowData?.result || "";
            if ((syncValues || resInp !== activeEl) && resInp.value !== val) resInp.value = val;
            const nextCls = UI.getPhenoInputCls(val, false, evalObj, pr.requiresCc);
            if (resInp.className !== nextCls) resInp.className = nextCls;
            const resPh = (evalObj.hasEntry && Config.NOT_TESTED_GRADES.has(lowTrim(val))) ? "Req" : "·";
            if (resInp.placeholder !== resPh) resInp.placeholder = resPh;
          }
          const ccTd = rowEl.querySelector("[data-pheno-cc-cell]");
          if (ccTd) {
            const ccMeta = UI.getPhenoCcMeta(rowData, evalObj, pr.requiresCc);
            const ccInp = ccTd.querySelector(".rxn-input");
            if (ccMeta.naLocked) {
              if (ccInp && ccInp !== activeEl) {
                ccTd.innerHTML = `<span class="na-cell" title="${esc(ccMeta.naReason)}">N/A</span>`;
              } else if (ccInp) {
                const nextCls = UI.getPhenoInputCls(rowData?.cc || "", true, evalObj, pr.requiresCc);
                if (ccInp.className !== nextCls) ccInp.className = nextCls;
                if (ccInp.placeholder !== ccMeta.placeholder) ccInp.placeholder = ccMeta.placeholder;
              }
            } else if (!ccInp) {
              ccTd.innerHTML = UI.buildPhenoCcInnerHtml(ccTd.dataset.scope || "", ccTd.dataset.rowType || "", ccTd.dataset.cellId || "", rowData, evalObj, pr.requiresCc);
            } else {
              const ccVal = rowData?.cc || "";
              if ((syncValues || ccInp !== activeEl) && ccInp.value !== ccVal) ccInp.value = ccVal;
              const nextCls = UI.getPhenoInputCls(ccVal, true, evalObj, pr.requiresCc);
              if (ccInp.className !== nextCls) ccInp.className = nextCls;
              if (ccInp.placeholder !== ccMeta.placeholder) ccInp.placeholder = ccMeta.placeholder;
            }
          }
        };
        const ptRow = cardEl.querySelector('[data-pheno-row="patient"]');
        if (ptRow) { const h = ptRow.querySelector("[data-pheno-pt-hint]"); if (h) h.textContent = `-${ag} ${tsLabel}`; patchRow(ptRow, p.ptRowCls, p.ptBadgeHtml, c.patient, pr.patientEval); }
        const posRow = cardEl.querySelector('[data-pheno-row="posCtrl"]');
        if (posRow) { const h = posRow.querySelector('[data-ctrl-tube-hint="posCtrl"]'); if (h) h.textContent = `-${ag} pos${c.posCtrl?.cellId ? ` #${c.posCtrl.cellId}` : ""}`; patchRow(posRow, p.posRowCls, p.posBadgeHtml, c.posCtrl, pr.posEval); }
        const negRow = cardEl.querySelector('[data-pheno-row="negCtrl"]');
        if (negRow) { const h = negRow.querySelector('[data-ctrl-tube-hint="negCtrl"]'); if (h) h.textContent = `-${ag} neg${c.negCtrl?.cellId ? ` #${c.negCtrl.cellId}` : ""}`; patchRow(negRow, p.negRowCls, p.negBadgeHtml, c.negCtrl, pr.negEval); }

        const donorRowEls = $$('[data-pheno-row="donor"]', cardEl);
        if (donorRowEls.length !== donorUnits.length || donorUnits.some((u, idx) => donorRowEls[idx].dataset.phenoDonorId !== u.id)) return false;
        donorUnits.forEach((u, dIdx) => {
          const dRowEl = donorRowEls[dIdx], dRes = pr.donorResults[u.id];
          const unitInp = dRowEl.querySelector("[data-pheno-donor-unit-inp]");
          if (unitInp && (syncValues || unitInp !== activeEl) && unitInp.value !== (u.unitNumber || "")) unitInp.value = u.unitNumber || "";
          const aboSel = dRowEl.querySelector("[data-pheno-donor-abo]");
          if (aboSel && aboSel !== activeEl && aboSel.value !== (u.aboRh || "")) aboSel.value = u.aboRh || "";
          const hintEl = dRowEl.querySelector("[data-pheno-donor-hint]");
          if (hintEl) hintEl.textContent = `-${ag} ${Utils.getUnitSuffix(u.unitNumber, 3) || `#${dIdx + 1}`}`;
          const [dRowCls, dBadge] = UI.getPhenoDonorPresentation(dRes, pr);
          patchRow(dRowEl, dRowCls, dBadge, c.donors?.[u.id] || { result: "", cc: "" }, dRes);
        });
      }
      return true;
    },

    /* Crossmatch Shared Helpers + Context + Full Render + Incremental Patch */
    renderCrossmatchContext(res) {
      const container = $("xmContextContainer"), eligBadge = $("xmEligBadge");
      if (!container) return;
      const xm = res.crossmatchResult, abo = res.aboRhResult;
      const [eCls, eTxt] = xm.isEligible ? ["badge-ok", "Eligible for IS XM (or IAT)"]
        : xm.isIneligibleBlockers.length > 0 ? ["badge-warn", "IAT Crossmatch Required"]
          : ["badge-neutral", "Awaiting Negative Screen"];
      if (eligBadge) { eligBadge.className = `badge ${eCls}`; eligBadge.textContent = eTxt; }

      const [aboCls, aboTxt] = abo.overallStatus === "valid" ? ["badge-ok", abo.overallLabel]
        : abo.overallStatus === "legacy" ? ["badge-blue", `${abo.effectiveAboRh} (Imported)`]
          : abo.overallStatus === "error" ? ["badge-err", abo.overallLabel]
            : abo.overallStatus === "pending" ? ["badge-warn", abo.overallLabel]
              : ["badge-neutral", "Pending"];
      const [sCls] = SCREEN_STATUS_MAP[res.screenStatus] || SCREEN_STATUS_MAP.awaiting;
      const scrShort = res.screenStatus === "positive" ? "Positive" : res.screenStatus === "negative" ? "Negative"
        : res.screenStatus === "invalid" ? "Invalid" : res.screenStatus === "incomplete" ? "Incomplete" : "Pending";

      const suspectedHtml = res.suspected.length ? res.suspected.map(UI.formatAntiHtml).join(", ") : "None";
      const croHtml = res.remainingCros.length ? res.remainingCros.map(UI.formatAntiHtml).join(", ") : "None";

      let calloutHtml = "";
      if (xm.isEligible) {
        calloutHtml = `<div class="ts-callout ts-callout-ok">
          <div><strong>Eligible for Immediate Spin Crossmatch (IS XM):</strong> Antibody Screen is Negative and no history of irregular antibodies is documented (IAT Crossmatch may still be used if clinically requested).</div>
          ${xm.methodType !== "IS" ? `<button type="button" class="btn btn-sm no-print" data-set-xm-method="Immediate Spin (IS)">Switch to Immediate Spin (IS)</button>` : ""}
        </div>`;
      } else if (xm.isIneligibleBlockers.length > 0) {
        calloutHtml = `<div class="ts-callout ts-callout-warn">
          <div><strong>IAT Crossmatch Required (Not Eligible for IS XM):</strong> ${esc(xm.isIneligibleBlockers.join(" • "))}. Select Saline (SIAT), LISS, or PEG IAT crossmatch and ensure donor units are antigen-negative.</div>
          ${xm.methodType === "IS" ? `<button type="button" class="btn btn-primary btn-sm no-print" data-set-xm-method="LISS">Switch to LISS IAT</button>` : ""}
        </div>`;
      } else {
        calloutHtml = `<div class="ts-callout ts-callout-neutral">
          <div><strong>IS XM Eligibility Pending:</strong> Complete a Negative Antibody Screen in Type &amp; Screen to qualify for Immediate Spin Crossmatch (IS XM), or proceed with an IAT Crossmatch.</div>
        </div>`;
      }

      container.innerHTML = `
        <div class="ts-inherit-grid print-hide-duplicate">
          <div class="ts-inherit-box">
            <div class="flex-between">
              <span class="result-box-label">Patient ABO/Rh &amp; Antibody Screen</span>
              <div class="flex-row"><span class="badge ${aboCls}">${esc(aboTxt)}</span><span class="badge ${sCls}">Screen: ${esc(scrShort)}</span></div>
            </div>
            <div class="ts-inherit-kv">
              <div><strong>Donor ABO/Rh Rule:</strong> Select donor RBC units identical to patient ABO/Rh whenever possible.</div>
              <div><strong>Screen Method:</strong> ${esc(Store.caseState.screenMethod)}${res.screenLot ? ` (Lot ${esc(res.screenLot.lotNumber)})` : ""}</div>
            </div>
          </div>
          <div class="ts-inherit-box">
            <div class="flex-between">
              <span class="result-box-label">Antibody History &amp; Antigen-Negative Needs</span>
              <span class="badge ${xm.requiredAntigens.length > 0 || xm.historyOfIrregularAb ? "badge-warn" : "badge-ok"}">${xm.requiredAntigens.length > 0 ? `${xm.requiredAntigens.length} Ag− Required` : xm.historyOfIrregularAb ? "History of Ab" : "No Known Ab"}</span>
            </div>
            <div class="ts-inherit-kv">
              <div><strong>Suspected Antibodies:</strong> ${suspectedHtml} &bull; <strong>Remaining CROs:</strong> ${croHtml}</div>
              <label class="eligibility-check" style="margin-top:0.25rem; font-size:12px;">
                <input type="checkbox" id="chkHistoryIrregularAb" ${xm.historyOfIrregularAb ? "checked" : ""} />
                <span>Patient has a history of irregular antibodies (ineligible for IS XM; requires IAT Crossmatch)</span>
              </label>
            </div>
          </div>
        </div>
        ${calloutHtml}`;
    },
    syncXmStatusBadge(units) {
      const statusBadge = $("xmStatusBadge");
      if (!statusBadge) return;
      if (units.length === 0) { statusBadge.className = "badge badge-neutral"; statusBadge.textContent = "No Donor Units"; return; }
      const compat = units.filter(u => u.compat === "Yes").length, inv = units.filter(u => u.compat === "Invalid").length;
      const [cls, txt] = inv > 0 ? ["badge-err", `${inv} Invalid — Repeat / Review`]
        : compat > 0 ? ["badge-ok", `${compat} of ${units.length} Unit(s) Compatible`] : ["badge-warn", `0 of ${units.length} Compatible`];
      statusBadge.className = `badge ${cls}`; statusBadge.textContent = txt;
    },
    syncXmHeaderAndAlert(xm) {
      const tsLabel = String(Store.caseState.patient.tsNumber || "").trim() || "TS#";
      const isIs = xm.methodType === "IS";
      if ($("xmCardHeading")) $("xmCardHeading").textContent = isIs ? "Immediate Spin Crossmatch (IS XM)" : "IAT Crossmatch (Tube Method)";
      if ($("xmMethodSelect")) $("xmMethodSelect").value = xm.method;
      const typeB = $("xmMethodTypeBadge");
      if (typeB) { typeB.className = `badge ${isIs ? "badge-ok" : "badge-blue"}`; typeB.textContent = isIs ? "Immediate Spin (IS)" : `Tube IAT (${xm.methodCode})`; }
      if ($("xmMethodCriteriaNote")) {
        $("xmMethodCriteriaNote").textContent = isIs
          ? "Eligible ONLY if Antibody Screen is negative & no history of irregular antibodies. Grade macroscopically only (0, 1+, 2+, 3+, 4+, H)."
          : "Units must be phenotypically negative for identified antibodies & remaining CROs AND non-reactive in XM (with valid CC ≥ 2+) to be compatible.";
      }
      if ($("xmMethodRefBar")) {
        $("xmMethodRefBar").innerHTML = `
          <span><strong>${esc(xm.method)} Procedure:</strong> ${esc(xm.methodRef)}</span>
          <span class="mono-bold" style="font-size:11.5px; color:var(--primary);">Tubes: 3-5% Susp = last 6 digits &bull; XM = ${esc(tsLabel)} / last 6 digits</span>`;
      }
      if ($("btnClearXmRxn")) {
        const hasXmRxns = Actions.hasCrossmatchReactions();
        $("btnClearXmRxn").disabled = !hasXmRxns;
        $("btnClearXmRxn").title = hasXmRxns ? "Clear entered crossmatch reactions" : "No crossmatch reactions entered";
      }
      const alertEl = $("xmEligibilityAlert");
      if (alertEl) {
        if (isIs && xm.isIneligibleBlockers.length > 0) {
          alertEl.innerHTML = `<div class="ts-callout ts-callout-err">
            <div><strong>Immediate Spin (IS) Crossmatch Not Permitted:</strong> ${esc(xm.isIneligibleBlockers.join("; "))}. Per SOP, switch to an IAT Crossmatch method (Saline SIAT, LISS, or PEG).</div>
            <button type="button" class="btn btn-primary btn-sm no-print" data-set-xm-method="LISS">Switch to LISS IAT</button>
          </div>`;
        } else if (isIs && xm.isPendingReasons.length > 0) {
          alertEl.innerHTML = `<div class="ts-callout ts-callout-warn">
            <div><strong>Antibody Screen Not Finalized as Negative:</strong> ${esc(xm.isPendingReasons.join("; "))}. Complete the Antibody Screen in Type &amp; Screen before reporting IS XM compatibility.</div>
          </div>`;
        } else {
          alertEl.innerHTML = "";
        }
      }
    },
    getXmRowParts(ur, xm) {
      const rowCls = ur.compat === "Yes" ? "xm-row-compat" : ur.compat === "No" ? "xm-row-incompat" : ur.compat === "Invalid" ? "xm-row-invalid" : "";
      const aboHint = ur.aboCheck.status === "abo_incompatible" ? `<div class="outcome-err" style="font-size:11px; margin-top:2px;">ABO Incompatible</div>`
        : ur.aboCheck.status === "compatible_non_identical" ? `<div class="outcome-warn" style="font-size:11px; margin-top:2px;">Non-identical (Warn)</div>`
          : ur.aboCheck.status === "missing" ? `<div class="outcome-warn" style="font-size:11px; margin-top:2px;">${esc(ur.aboCheck.message)}</div>` : "";
      const phenoHtml = ur.reqPhenos.length === 0
        ? (xm?.historyOfIrregularAb
          ? `<span class="badge badge-warn" title="Add historical antibody antigen cards in Antibody Investigation → Red Cell Phenotyping">Historical Ab (Verify Ag−)</span>`
          : xm?.methodType === "IS" ? `<span class="muted-note">Not required (IS XM)</span>` : `<span class="muted-note">None required</span>`)
        : `<div class="xm-pheno-pills">${ur.reqPhenos.map(p => `<span class="badge ${p.status === "neg" ? "badge-ok" : ["pos", "qc_failed", "invalid", "cc_missing"].includes(p.status) ? "badge-err" : "badge-warn"}">${UI.formatAntigenHtml(p.antigen)}: ${esc(p.label)}</span>`).join("")}</div>`;
      const badgeCls = ur.compat === "Yes" ? "badge-ok" : (ur.compat === "No" || ur.compat === "Invalid") ? "badge-err" : "badge-warn";
      const compatHtml = `<div class="xm-compat-cell">
        <span class="badge ${badgeCls}">${esc(ur.compat === "Invalid" ? "Invalid — Review" : ur.compat)}</span>
        ${ur.reasons.length ? `<span class="muted-note" style="font-size:11px;">${esc(ur.reasons.join(" • "))}</span>` : ""}
        ${ur.warnings.length ? `<span class="outcome-warn" style="font-size:11px;">${esc(ur.warnings.join(" • "))}</span>` : ""}
      </div>`;
      return { rowCls, aboHint, phenoHtml, compatHtml };
    },
    renderCrossmatchSection(res) {
      const xm = res.crossmatchResult, units = xm.unitResults, container = $("crossmatchContainer");
      UI.renderCrossmatchContext(res);
      UI.syncXmHeaderAndAlert(xm);
      UI.syncXmStatusBadge(units);
      if (units.length === 0) {
        container.innerHTML = `<div class="muted-note">No donor units added yet. Click <strong>+ Add Donor Unit</strong> to record donor ABO/Rh, full unit number, linked Red Cell Phenotyping, and ${xm.methodType === "IS" ? "Immediate Spin (IS)" : "Tube IAT"} crossmatch results.</div>`;
        return;
      }
      const tsLabel = String(Store.caseState.patient.tsNumber || "").trim() || "TS#";
      const rowsHtml = units.map((ur, idx) => {
        const u = ur.unit, last6 = Utils.getUnitSuffix(u.unitNumber, 6), parts = UI.getXmRowParts(ur, xm);
        const phaseTds = xm.phases.map(p =>
          `<td class="xm-phase-col" data-phase-cell="${esc(p)}" data-scope="xm" data-row-type="donor" data-cell-id="${esc(u.id)}">${UI.buildPhaseCellInnerHtml("xm", "donor", u.id, p, ur.reactions, false)}</td>`
        ).join("");
        return `<tr class="${parts.rowCls}" data-xm-row="${esc(u.id)}">
          <td>
            <div class="xm-unit-head-row">
              <span class="donor-idx-tag">Donor #${idx + 1}</span>
              <input type="text" class="xm-unit-input" placeholder="e.g., C0510 20 254523" data-xm-unit="${esc(u.id)}" data-xm-field="unitNumber" data-focus-key="xm:${esc(u.id)}:unitNumber" value="${esc(u.unitNumber)}" aria-label="Donor #${idx + 1} Unit Number" />
            </div>
            <div class="muted-note ${last6 ? "" : "hidden"}" data-xm-tube-hint style="font-size:10.5px; margin-top:2px;">Susp: <span class="mono-bold" data-xm-susp-val>${esc(last6)}</span> &bull; XM: <span class="mono-bold" data-xm-tube-val>${esc(`${tsLabel} / ${last6}`)}</span></div>
          </td>
          <td>
            <select class="xm-abo-select" data-xm-unit="${esc(u.id)}" data-xm-field="aboRh" aria-label="Donor #${idx + 1} ABO/Rh">
              <option value="">— Select —</option>${Config.ABO_RH_OPTIONS.map(o => `<option value="${o}" ${u.aboRh === o ? "selected" : ""}>${o}</option>`).join("")}
            </select>
            <div data-xm-abo-hint>${parts.aboHint}</div>
          </td>
          <td data-xm-pheno-td>${parts.phenoHtml}</td>${phaseTds}<td data-xm-compat-td>${parts.compatHtml}</td>
          <td class="no-print" style="width:76px; text-align:center;"><button type="button" class="btn btn-danger btn-sm" data-remove-donor="${esc(u.id)}">Remove</button></td>
        </tr>`;
      }).join("");
      container.innerHTML = `<div class="xm-table-wrap"><table class="xm-table" data-xm-phases="${esc(xm.phases.join("|"))}">
        <thead><tr><th>Donor Unit #</th><th>Donor ABO/Rh</th><th>Required Antigen Phenotype</th>${xm.phases.map(p => `<th class="xm-phase-col">${esc(p)}</th>`).join("")}<th>Xmatch Compat</th><th class="no-print">Action</th></tr></thead>
        <tbody>${rowsHtml}</tbody>
      </table></div>`;
    },
    patchCrossmatchSection(res, syncValues = false) {
      const xm = res.crossmatchResult, units = xm.unitResults, container = $("crossmatchContainer");
      UI.renderCrossmatchContext(res);
      UI.syncXmHeaderAndAlert(xm);
      const tbl = container?.querySelector("table.xm-table");
      if (units.length > 0 && (!tbl || tbl.dataset.xmPhases !== xm.phases.join("|"))) return false;
      const rowEls = container ? $$("[data-xm-row]", container) : [];
      if (rowEls.length !== units.length || units.some((u, i) => rowEls[i].dataset.xmRow !== u.unit.id)) return false;
      UI.syncXmStatusBadge(units);
      if (units.length === 0) return true;
      const tsLabel = String(Store.caseState.patient.tsNumber || "").trim() || "TS#", activeEl = document.activeElement;
      units.forEach((ur, i) => {
        const tr = rowEls[i], last6 = Utils.getUnitSuffix(ur.unit.unitNumber, 6), parts = UI.getXmRowParts(ur, xm);
        tr.className = parts.rowCls;
        const unitInp = tr.querySelector('input[data-xm-field="unitNumber"]');
        if (unitInp && (syncValues || unitInp !== activeEl) && unitInp.value !== (ur.unit.unitNumber || "")) unitInp.value = ur.unit.unitNumber || "";
        const aboSel = tr.querySelector('select[data-xm-field="aboRh"]');
        if (aboSel && aboSel !== activeEl && aboSel.value !== (ur.unit.aboRh || "")) aboSel.value = ur.unit.aboRh || "";
        const tubeHint = tr.querySelector("[data-xm-tube-hint]");
        if (tubeHint) {
          tubeHint.classList.toggle("hidden", !last6);
          const sv = tubeHint.querySelector("[data-xm-susp-val]"); if (sv) sv.textContent = last6;
          const v = tubeHint.querySelector("[data-xm-tube-val]"); if (v) v.textContent = `${tsLabel} / ${last6}`;
        }
        const aboEl = tr.querySelector("[data-xm-abo-hint]"); if (aboEl) aboEl.innerHTML = parts.aboHint;
        const phEl = tr.querySelector("[data-xm-pheno-td]"); if (phEl) phEl.innerHTML = parts.phenoHtml;
        UI.patchPhaseInputsInRow(tr, ur.reactions, syncValues, activeEl);
        const cmEl = tr.querySelector("[data-xm-compat-td]"); if (cmEl) cmEl.innerHTML = parts.compatHtml;
      });
      return true;
    },

    /* Direct Antiglobulin Test (DAT) & Differential DAT Renderers & Patchers */
    getDatFieldClass(val, key, datRes, isNa = false) {
      if (datRes.fieldErrors?.[key]) return "rxn-input rxn-err";
      const isEmpty = Config.NOT_TESTED_GRADES.has(lowTrim(val));
      if (isNa && isEmpty) return "rxn-input rxn-na";
      const isCc = key === "polyCc" || key === "iggCc" || key === "c3Cc";
      return `rxn-input ${!isCc && CE.isPositiveReaction(val) ? "rxn-pos" : ""}`.trim();
    },
    getDatPresentations(datRes) {
      const [overallBadgeCls, heroCls] =
        datRes.overallStatus === "negative" ? ["badge-ok", "is-ok"]
          : ["positive_igg", "positive_c3", "positive_both"].includes(datRes.overallStatus) ? ["badge-warn", "is-pos"]
            : ["unable_to_report", "invalid", "discrepancy"].includes(datRes.overallStatus) ? ["badge-err", "is-err"]
              : datRes.overallStatus === "pending" ? ["badge-warn", "is-warn"]
                : ["badge-neutral", ""];

      const [polyRowCls, polyBadge] =
        datRes.polyStatus === "positive_imm" ? ["row-positive", `<span class="badge badge-warn">Positive (Imm) — Diff DAT</span>`]
          : datRes.polyStatus === "positive_5min" ? ["row-positive", `<span class="badge badge-warn">Positive (5 min) — Diff DAT</span>`]
            : datRes.polyStatus === "negative" ? ["row-neg", `<span class="badge badge-ok">Negative (0)</span>`]
              : datRes.polyStatus === "five_min_pending" ? ["row-warn", `<span class="badge badge-warn">5-Min RT Required</span>`]
                : datRes.polyStatus === "cc_missing" ? ["row-invalid-cc", `<span class="badge badge-err">CC Required (≥ 2+)</span>`]
                  : datRes.polyStatus === "invalid_cc" ? ["row-invalid-cc", `<span class="badge badge-err">Invalid (CC &lt; 2+)</span>`]
                    : datRes.polyStatus === "invalid_grade" || datRes.polyStatus === "incomplete" ? ["row-invalid-cc", `<span class="badge badge-err">${datRes.polyStatus === "incomplete" ? "Incomplete" : "Invalid Grade"}</span>`]
                      : datRes.polyStatus === "saline_positive" ? ["row-invalid-cc", `<span class="badge badge-err">Unable to Report</span>`]
                        : ["", `<span class="muted-note">Pending</span>`];

      const [salRowCls, salBadge] =
        datRes.salStatus === "positive" ? ["row-invalid-cc", `<span class="badge badge-err">POSITIVE — Unable to Report</span>`]
          : datRes.salStatus === "negative" ? ["row-neg", `<span class="badge badge-ok">Negative (0)</span>`]
            : datRes.salStatus === "five_min_pending" ? ["row-warn", `<span class="badge badge-warn">5-Min RT Required</span>`]
              : datRes.salStatus === "invalid" || datRes.salStatus === "incomplete" ? ["row-invalid-cc", `<span class="badge badge-err">${datRes.salStatus === "incomplete" ? "Incomplete" : "Invalid Grade"}</span>`]
                : ["", `<span class="muted-note">Pending</span>`];

      const [iggRowCls, iggBadge] =
        datRes.iggStatus === "positive" ? ["row-positive", `<span class="badge badge-warn">Positive (IgG)</span>`]
          : datRes.iggStatus === "negative" ? ["row-neg", `<span class="badge badge-ok">Negative (0)</span>`]
            : datRes.iggStatus === "cc_missing" ? ["row-invalid-cc", `<span class="badge badge-err">CC Required (≥ 2+)</span>`]
              : datRes.iggStatus === "invalid_cc" ? ["row-invalid-cc", `<span class="badge badge-err">Invalid (CC &lt; 2+)</span>`]
                : datRes.iggStatus === "invalid" ? ["row-invalid-cc", `<span class="badge badge-err">Invalid Grade</span>`]
                  : ["", `<span class="muted-note">Pending</span>`];

      const [c3RowCls, c3Badge] =
        datRes.c3Status === "positive_imm" ? ["row-positive", `<span class="badge badge-warn">Positive (Imm)</span>`]
          : datRes.c3Status === "positive_5min" ? ["row-positive", `<span class="badge badge-warn">Positive (5 min)</span>`]
            : datRes.c3Status === "negative" ? ["row-neg", `<span class="badge badge-ok">Negative (0)</span>`]
              : datRes.c3Status === "five_min_pending" ? ["row-warn", `<span class="badge badge-warn">5-Min RT Required</span>`]
                : datRes.c3Status === "cc_missing" ? ["row-invalid-cc", `<span class="badge badge-err">CC Required (≥ 2+)</span>`]
                  : datRes.c3Status === "invalid_cc" ? ["row-invalid-cc", `<span class="badge badge-err">Invalid (CC &lt; 2+)</span>`]
                    : datRes.c3Status === "invalid" ? ["row-invalid-cc", `<span class="badge badge-err">Invalid Grade</span>`]
                      : ["", `<span class="muted-note">Pending</span>`];

      const [diffIndCls, diffIndTxt] =
        datRes.salinePositive ? ["badge-err", "Not Indicated (Saline Control Positive)"]
          : datRes.diffIndicated ? (["positive_igg", "positive_c3", "positive_both"].includes(datRes.overallStatus) ? ["badge-ok", `Complete — ${datRes.interpretation}`] : ["badge-warn", "Required — Positive Polyspecific DAT"])
            : datRes.polyStatus === "negative" ? ["badge-neutral", "Not Indicated (Poly DAT Negative)"]
              : datRes.diffActive ? ["badge-blue", "Active (Manual Override)"]
                : ["badge-neutral", "Indicated if Poly AHG Positive"];

      const polyFiveMinNa = datRes.polyStatus === "positive_imm" || (datRes.salinePositive && !datRes.polyFiveMinNeeded);
      const polyCcNa = datRes.polyStatus === "positive_imm" || datRes.polyStatus === "positive_5min" || datRes.salinePositive;
      const iggCcNa = datRes.iggStatus === "positive";
      const c3FiveMinNa = datRes.c3Status === "positive_imm";
      const c3CcNa = datRes.c3Status === "positive_imm" || datRes.c3Status === "positive_5min";

      const polyCallouts = [];
      if (datRes.polyStatus === "five_min_pending") {
        polyCallouts.push(`<div class="ts-callout ts-callout-info"><span><strong>Step 9 — 5-Minute RT Incubation Required:</strong> Both Polyspecific AHG and Saline Control were 0 at Immediate. Incubate <strong>both tubes</strong> for 5 minutes at room temperature, respin, read macroscopically &amp; microscopically, and record in the Five Minutes column.</span></div>`);
      } else if (datRes.polyStatus === "cc_missing") {
        polyCallouts.push(`<div class="ts-callout ts-callout-warn"><span><strong>Step 10 — Check Cells Required:</strong> Both tubes remained negative at 5 minutes. Add 1 drop of IgG-coated Check Cells to the negative <strong>Poly</strong> tube, spin, read macroscopically, and record (must be ≥ 2+).</span></div>`);
      } else if (datRes.polyStatus === "invalid_cc") {
        polyCallouts.push(`<div class="ts-callout ts-callout-err"><span><strong>Invalid DAT (Check Cells &lt; 2+):</strong> Poly tube Check Cells must be ≥ 2+. Results are invalid — repeat DAT testing.</span></div>`);
      } else if (datRes.salinePositive) {
        polyCallouts.push(`<div class="ts-callout ts-callout-err"><span><strong>Saline Control Positive:</strong> Confirm that all testing reagents and sample were added to the correct tubes and DAT procedure was followed. Repeat testing if error is suspected; if no error is suspected, report DAT Interpretation as <strong>Unable to report</strong>. No additional testing required.</span></div>`);
      } else if (datRes.diffIndicated) {
        polyCallouts.push(`<div class="ts-callout ts-callout-warn"><span><strong>Positive Polyspecific DAT (Saline Control 0):</strong> Proceed to <strong>Differential DAT</strong> (Anti-IgG and Anti-C3) below and record final DAT interpretation once Differential DAT is complete.</span></div>`);
      } else if (datRes.polyStatus === "negative") {
        polyCallouts.push(`<div class="ts-callout ts-callout-ok"><span><strong>DAT Negative:</strong> Polyspecific AHG and Saline Control were negative at Immediate and 5 minutes with valid Check Cells (≥ 2+). Report DAT Interpretation as <strong>Negative</strong>.</span></div>`);
      }

      const diffCallouts = [];
      if (datRes.diffActive) {
        if (datRes.iggStatus === "cc_missing") {
          diffCallouts.push(`<div class="ts-callout ts-callout-warn"><span><strong>Anti-IgG Negative — Check Cells Required:</strong> Add 1 drop of IgG-coated Check Cells to the negative <strong>IgG</strong> tube, spin, read macroscopically, and record (must be ≥ 2+).</span></div>`);
        } else if (datRes.iggStatus === "invalid_cc") {
          diffCallouts.push(`<div class="ts-callout ts-callout-err"><span><strong>Invalid Anti-IgG (Check Cells &lt; 2+):</strong> Check Cells on the negative Anti-IgG tube were &lt; 2+ — repeat Differential DAT Anti-IgG testing.</span></div>`);
        }
        if (datRes.c3Status === "five_min_pending") {
          diffCallouts.push(`<div class="ts-callout ts-callout-info"><span><strong>Anti-C3 Negative at Immediate — 5-Minute RT Incubation Required:</strong> Incubate the <strong>C3</strong> tube for 5 minutes at room temperature, respin, read macroscopically &amp; microscopically, and record under Five Minutes.</span></div>`);
        } else if (datRes.c3Status === "cc_missing") {
          diffCallouts.push(`<div class="ts-callout ts-callout-warn"><span><strong>Anti-C3 Negative at 5 Minutes — Check Cells Required:</strong> Add Check Cells to the negative <strong>C3</strong> tube, spin, read macroscopically, and record (must be ≥ 2+).</span></div>`);
        } else if (datRes.c3Status === "invalid_cc") {
          diffCallouts.push(`<div class="ts-callout ts-callout-err"><span><strong>Invalid Anti-C3 (Check Cells &lt; 2+):</strong> Check Cells on the negative Anti-C3 tube were &lt; 2+ — repeat Differential DAT Anti-C3 testing.</span></div>`);
        }
        if (datRes.overallStatus === "discrepancy") {
          diffCallouts.push(`<div class="ts-callout ts-callout-err"><span><strong>DAT Discrepancy:</strong> Polyspecific AHG reacted positive, but both monospecific Anti-IgG (CC ≥ 2+) and Anti-C3 (Immediate &amp; 5 min, CC ≥ 2+) are negative. Verify reagents/labeling and repeat testing.</span></div>`);
        }
      }

      return {
        overallBadgeCls, heroCls,
        polyRowCls, polyBadge, salRowCls, salBadge, iggRowCls, iggBadge, c3RowCls, c3Badge,
        diffIndCls, diffIndTxt,
        polyFiveMinNa, polyCcNa, iggCcNa, c3FiveMinNa, c3CcNa,
        polyCalloutsHtml: polyCallouts.join(""),
        diffCalloutsHtml: diffCallouts.join(""),
      };
    },
    syncDatHeaderBadges(res) {
      const datRes = res.datResult, abo = res.aboRhResult, p = UI.getDatPresentations(datRes), tl = UI.getTubeLabelInfo();
      const specB = $("datSpecimenBadge");
      if (specB) specB.textContent = Config.SPECIMEN_TYPES[abo.specimenType] || "Adult Patient";
      const finB = $("datFinalBadge");
      if (finB) { finB.className = `badge ${p.overallBadgeCls}`; finB.textContent = datRes.hasAnyEntry ? `DAT: ${datRes.interpretation}` : "Awaiting DAT Reactions"; }
      const sumB = $("datSummaryStatusBadge");
      if (sumB) { sumB.className = `badge ${p.overallBadgeCls}`; sumB.textContent = datRes.interpretation; }
      if ($("btnClearDat")) $("btnClearDat").disabled = !datRes.hasAnyEntry;
      const guide = $("datTubeGuide");
      if (guide) {
        guide.textContent = tl.isDonor
          ? `Tubes (last 3 digits): ${tl.tubePrefix} poly, ${tl.tubePrefix} sal • Diff: ${tl.tubePrefix} IgG, ${tl.tubePrefix} C3`
          : `Tubes: ${tl.tubePrefix} poly, ${tl.tubePrefix} sal • Diff: ${tl.tubePrefix} IgG, ${tl.tubePrefix} C3`;
      }
      const acNotice = $("datAcNotice");
      if (acNotice) {
        if (CE.isCellValidPositive(res.acReactions)) {
          const acStr = Utils.formatPhaseReactions(res.panelPhases, res.acReactions);
          acNotice.innerHTML = `<div class="ts-callout ts-callout-info"><span><strong>Positive Autocontrol Detected in Antibody Investigation (${esc(acStr)}):</strong> Direct Antiglobulin Test (DAT) is clinically indicated to investigate <em>in vivo</em> red cell sensitization.</span></div>`;
        } else {
          acNotice.innerHTML = "";
        }
      }
    },
    buildDatCellHtml(rowType, cellId, phase, key, val, isNa, ph, datRes, naReason = "Not applicable based on earlier phase result") {
      const v = val || "";
      const isEmpty = Config.NOT_TESTED_GRADES.has(lowTrim(v));
      if (isNa && isEmpty) {
        return `<span class="na-cell" title="${esc(naReason)}">N/A</span>`;
      }
      return `<input type="text" maxlength="5" class="${UI.getDatFieldClass(v, key, datRes, isNa)}" data-scope="dat" data-row-type="${rowType}" data-cell-id="${cellId}" data-phase="${phase}" value="${esc(v)}" placeholder="${ph}" />`;
    },
    patchDatCellTd(tr, rowType, cellId, phase, key, val, isNa, ph, datRes, syncValues, activeEl, naReason = "Not applicable based on earlier phase result") {
      const td = tr.querySelector(`[data-dat-cell="${phase}"]`);
      if (!td) return;
      const v = val || "";
      const isEmpty = Config.NOT_TESTED_GRADES.has(lowTrim(v));
      const inp = td.querySelector(".rxn-input");
      if (isNa && isEmpty) {
        if (inp && inp !== activeEl) {
          td.innerHTML = `<span class="na-cell" title="${esc(naReason)}">N/A</span>`;
        } else if (inp) {
          const nextCls = UI.getDatFieldClass(v, key, datRes, isNa);
          if (inp.className !== nextCls) inp.className = nextCls;
          if (inp.placeholder !== ph) inp.placeholder = ph;
        }
        return;
      }
      if (!inp) {
        td.innerHTML = UI.buildDatCellHtml(rowType, cellId, phase, key, v, isNa, ph, datRes, naReason);
        return;
      }
      if ((syncValues || inp !== activeEl) && inp.value !== v) inp.value = v;
      const nextCls = UI.getDatFieldClass(v, key, datRes, isNa);
      if (inp.className !== nextCls) inp.className = nextCls;
      if (inp.placeholder !== ph) inp.placeholder = ph;
    },
    renderDatPolyTable(res) {
      const container = $("datPolyContainer");
      if (!container) return;
      const datRes = res.datResult, d = Store.caseState.dat || makeEmptyDat();
      const p = UI.getDatPresentations(datRes), tl = UI.getTubeLabelInfo();
      const datInp = (rowType, cellId, phase, key, val, isNa, ph, naReason) =>
        `<td class="dat-phase-col" data-dat-cell="${phase}">${UI.buildDatCellHtml(rowType, cellId, phase, key, val, isNa, ph, datRes, naReason)}</td>`;
      const fivePh = datRes.polyFiveMinNeeded ? "Req" : p.polyFiveMinNa ? "N/A" : "If Imm 0";
      const ccPh = datRes.polyCcNeeded ? "≥ 2+" : p.polyCcNa ? "N/A" : "If 5m 0";
      const fiveNaMsg = datRes.salinePositive ? "Not applicable — Saline Control is positive" : "Not applicable — Polyspecific AHG is positive at Immediate";
      const ccNaMsg = datRes.salinePositive ? "Not applicable — Saline Control is positive" : "Not applicable — Polyspecific AHG is positive";

      container.innerHTML = `<div class="ts-table-wrap">
        <table class="dat-table" data-dat-poly-table>
          <thead>
            <tr>
              <th>Reagent / Tube</th>
              <th class="dat-phase-col">Immediate</th>
              <th class="dat-phase-col">Five Minutes (RT)</th>
              <th class="dat-phase-col">Check Cells (CC)</th>
              <th>Tube Status</th>
            </tr>
          </thead>
          <tbody>
            <tr class="${p.polyRowCls}" data-dat-row="poly">
              <td>
                <strong>Polyspecific AHG</strong> <span class="tube-hint" data-dat-tube="poly">${esc(`${tl.tubePrefix} poly`)}</span>
                <span class="dat-reagent-sub">Anti-IgG + Anti-C3 (2 drops)</span>
              </td>
              ${datInp("poly", "POLY", "imm", "polyImm", d.poly?.imm, false, (datRes.fieldErrors?.polyImm && !String(d.poly?.imm || "").trim()) ? "Req" : "·")}
              ${datInp("poly", "POLY", "fiveMin", "polyFiveMin", d.poly?.fiveMin, p.polyFiveMinNa, fivePh, fiveNaMsg)}
              ${datInp("poly", "POLY", "cc", "polyCc", d.poly?.cc, p.polyCcNa, ccPh, ccNaMsg)}
              <td data-dat-status="poly">${p.polyBadge}</td>
            </tr>
            <tr class="${p.salRowCls}" data-dat-row="saline">
              <td>
                <strong>Saline Control</strong> <span class="tube-hint" data-dat-tube="sal">${esc(`${tl.tubePrefix} sal`)}</span>
                <span class="dat-reagent-sub">0.9% Saline (2 drops, parallel control — confirm micro if neg)</span>
              </td>
              ${datInp("saline", "SAL", "imm", "salImm", d.saline?.imm, false, (datRes.fieldErrors?.salImm && !String(d.saline?.imm || "").trim()) ? "Req" : "·")}
              ${datInp("saline", "SAL", "fiveMin", "salFiveMin", d.saline?.fiveMin, p.polyFiveMinNa, fivePh, fiveNaMsg)}
              <td class="dat-phase-col"><span class="na-cell">N/A</span></td>
              <td data-dat-status="saline">${p.salBadge}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div data-dat-poly-callouts>${p.polyCalloutsHtml}</div>`;
    },
    patchDatPolyTable(res, syncValues = false) {
      const container = $("datPolyContainer");
      const tbl = container?.querySelector("[data-dat-poly-table]");
      if (!tbl) return false;
      const datRes = res.datResult, d = Store.caseState.dat || makeEmptyDat();
      const p = UI.getDatPresentations(datRes), tl = UI.getTubeLabelInfo(), activeEl = document.activeElement;
      const fivePh = datRes.polyFiveMinNeeded ? "Req" : p.polyFiveMinNa ? "N/A" : "If Imm 0";
      const ccPh = datRes.polyCcNeeded ? "≥ 2+" : p.polyCcNa ? "N/A" : "If 5m 0";
      const fiveNaMsg = datRes.salinePositive ? "Not applicable — Saline Control is positive" : "Not applicable — Polyspecific AHG is positive at Immediate";
      const ccNaMsg = datRes.salinePositive ? "Not applicable — Saline Control is positive" : "Not applicable — Polyspecific AHG is positive";

      const polyTr = tbl.querySelector('[data-dat-row="poly"]');
      const salTr = tbl.querySelector('[data-dat-row="saline"]');
      if (!polyTr || !salTr) return false;

      polyTr.className = p.polyRowCls;
      salTr.className = p.salRowCls;
      const polyHint = polyTr.querySelector('[data-dat-tube="poly"]'); if (polyHint) polyHint.textContent = `${tl.tubePrefix} poly`;
      const salHint = salTr.querySelector('[data-dat-tube="sal"]'); if (salHint) salHint.textContent = `${tl.tubePrefix} sal`;
      const polySt = polyTr.querySelector('[data-dat-status="poly"]'); if (polySt) polySt.innerHTML = p.polyBadge;
      const salSt = salTr.querySelector('[data-dat-status="saline"]'); if (salSt) salSt.innerHTML = p.salBadge;

      UI.patchDatCellTd(polyTr, "poly", "POLY", "imm", "polyImm", d.poly?.imm, false, (datRes.fieldErrors?.polyImm && !String(d.poly?.imm || "").trim()) ? "Req" : "·", datRes, syncValues, activeEl);
      UI.patchDatCellTd(polyTr, "poly", "POLY", "fiveMin", "polyFiveMin", d.poly?.fiveMin, p.polyFiveMinNa, fivePh, datRes, syncValues, activeEl, fiveNaMsg);
      UI.patchDatCellTd(polyTr, "poly", "POLY", "cc", "polyCc", d.poly?.cc, p.polyCcNa, ccPh, datRes, syncValues, activeEl, ccNaMsg);
      UI.patchDatCellTd(salTr, "saline", "SAL", "imm", "salImm", d.saline?.imm, false, (datRes.fieldErrors?.salImm && !String(d.saline?.imm || "").trim()) ? "Req" : "·", datRes, syncValues, activeEl);
      UI.patchDatCellTd(salTr, "saline", "SAL", "fiveMin", "salFiveMin", d.saline?.fiveMin, p.polyFiveMinNa, fivePh, datRes, syncValues, activeEl, fiveNaMsg);

      const callEl = container.querySelector("[data-dat-poly-callouts]");
      if (callEl) callEl.innerHTML = p.polyCalloutsHtml;
      return true;
    },
    syncDatDiffHeader(res) {
      const datRes = res.datResult, p = UI.getDatPresentations(datRes);
      const card = $("datDiffCard"), chk = $("chkPerformDiffDat"), indB = $("datDiffIndBadge"), bodyWrap = $("datDiffBodyWrap");
      if (card) {
        card.classList.toggle("dat-card-indicated", datRes.diffIndicated && !["positive_igg", "positive_c3", "positive_both"].includes(datRes.overallStatus));
        card.classList.toggle("dat-card-invalid", datRes.iggStatus === "invalid_cc" || datRes.iggStatus === "invalid" || datRes.c3Status === "invalid_cc" || datRes.c3Status === "invalid" || datRes.overallStatus === "discrepancy");
      }
      if (chk) {
        chk.checked = Boolean(datRes.diffActive);
        chk.disabled = Boolean(datRes.diffIndicated);
        chk.title = datRes.diffIndicated ? "Automatically enabled because Polyspecific DAT is positive" : "Manually perform Differential DAT";
      }
      if (indB) { indB.className = `badge ${p.diffIndCls}`; indB.textContent = p.diffIndTxt; }
      if (bodyWrap) bodyWrap.classList.toggle("hidden", !datRes.diffActive);
    },
    renderDatDiffTable(res) {
      UI.syncDatDiffHeader(res);
      const container = $("datDiffContainer");
      if (!container) return;
      const datRes = res.datResult, d = Store.caseState.dat || makeEmptyDat();
      if (!datRes.diffActive) { container.innerHTML = ""; return; }
      const p = UI.getDatPresentations(datRes), tl = UI.getTubeLabelInfo();
      const datInp = (rowType, cellId, phase, key, val, isNa, ph, naReason) =>
        `<td class="dat-phase-col" data-dat-cell="${phase}">${UI.buildDatCellHtml(rowType, cellId, phase, key, val, isNa, ph, datRes, naReason)}</td>`;
      const iggCcPh = datRes.iggCcNeeded ? "≥ 2+" : p.iggCcNa ? "N/A" : "If Imm 0";
      const c3FivePh = datRes.c3FiveMinNeeded ? "Req" : p.c3FiveMinNa ? "N/A" : "If Imm 0";
      const c3CcPh = datRes.c3CcNeeded ? "≥ 2+" : p.c3CcNa ? "N/A" : "If 5m 0";

      container.innerHTML = `<div class="ts-table-wrap">
        <table class="dat-table" data-dat-diff-table>
          <thead>
            <tr>
              <th>Monospecific Reagent / Tube</th>
              <th class="dat-phase-col">Immediate</th>
              <th class="dat-phase-col">Five Minutes (RT)</th>
              <th class="dat-phase-col">Check Cells (CC)</th>
              <th>Tube Status</th>
            </tr>
          </thead>
          <tbody>
            <tr class="${p.iggRowCls}" data-dat-row="igg">
              <td>
                <strong>Monospecific Anti-IgG</strong> <span class="tube-hint" data-dat-tube="igg">${esc(`${tl.tubePrefix} IgG`)}</span>
                <span class="dat-reagent-sub">2 drops Anti-IgG (add CC ≥ 2+ if negative)</span>
              </td>
              ${datInp("igg", "IGG", "imm", "iggImm", d.igg?.imm, false, (datRes.fieldErrors?.iggImm && !String(d.igg?.imm || "").trim()) ? "Req" : "·")}
              <td class="dat-phase-col"><span class="na-cell">N/A</span></td>
              ${datInp("igg", "IGG", "cc", "iggCc", d.igg?.cc, p.iggCcNa, iggCcPh, "Not applicable — Anti-IgG is positive")}
              <td data-dat-status="igg">${p.iggBadge}</td>
            </tr>
            <tr class="${p.c3RowCls}" data-dat-row="c3">
              <td>
                <strong>Monospecific Anti-C3</strong> <span class="tube-hint" data-dat-tube="c3">${esc(`${tl.tubePrefix} C3`)}</span>
                <span class="dat-reagent-sub">2 drops Anti-C3 AHG (5 min RT &amp; CC ≥ 2+ if negative)</span>
              </td>
              ${datInp("c3", "C3", "imm", "c3Imm", d.c3?.imm, false, (datRes.fieldErrors?.c3Imm && !String(d.c3?.imm || "").trim()) ? "Req" : "·")}
              ${datInp("c3", "C3", "fiveMin", "c3FiveMin", d.c3?.fiveMin, p.c3FiveMinNa, c3FivePh, "Not applicable — Anti-C3 is positive at Immediate")}
              ${datInp("c3", "C3", "cc", "c3Cc", d.c3?.cc, p.c3CcNa, c3CcPh, "Not applicable — Anti-C3 is positive")}
              <td data-dat-status="c3">${p.c3Badge}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div data-dat-diff-callouts>${p.diffCalloutsHtml}</div>`;
    },
    patchDatDiffTable(res, syncValues = false) {
      UI.syncDatDiffHeader(res);
      const datRes = res.datResult, container = $("datDiffContainer");
      if (!container) return true;
      const tbl = container.querySelector("[data-dat-diff-table]");
      if (!datRes.diffActive) { if (tbl) container.innerHTML = ""; return true; }
      if (!tbl) { UI.renderDatDiffTable(res); return true; }

      const d = Store.caseState.dat || makeEmptyDat();
      const p = UI.getDatPresentations(datRes), tl = UI.getTubeLabelInfo(), activeEl = document.activeElement;
      const iggCcPh = datRes.iggCcNeeded ? "≥ 2+" : p.iggCcNa ? "N/A" : "If Imm 0";
      const c3FivePh = datRes.c3FiveMinNeeded ? "Req" : p.c3FiveMinNa ? "N/A" : "If Imm 0";
      const c3CcPh = datRes.c3CcNeeded ? "≥ 2+" : p.c3CcNa ? "N/A" : "If 5m 0";
      const iggTr = tbl.querySelector('[data-dat-row="igg"]'), c3Tr = tbl.querySelector('[data-dat-row="c3"]');
      if (!iggTr || !c3Tr) return false;

      iggTr.className = p.iggRowCls; c3Tr.className = p.c3RowCls;
      const iggHint = iggTr.querySelector('[data-dat-tube="igg"]'); if (iggHint) iggHint.textContent = `${tl.tubePrefix} IgG`;
      const c3Hint = c3Tr.querySelector('[data-dat-tube="c3"]'); if (c3Hint) c3Hint.textContent = `${tl.tubePrefix} C3`;
      const iggSt = iggTr.querySelector('[data-dat-status="igg"]'); if (iggSt) iggSt.innerHTML = p.iggBadge;
      const c3St = c3Tr.querySelector('[data-dat-status="c3"]'); if (c3St) c3St.innerHTML = p.c3Badge;

      UI.patchDatCellTd(iggTr, "igg", "IGG", "imm", "iggImm", d.igg?.imm, false, (datRes.fieldErrors?.iggImm && !String(d.igg?.imm || "").trim()) ? "Req" : "·", datRes, syncValues, activeEl);
      UI.patchDatCellTd(iggTr, "igg", "IGG", "cc", "iggCc", d.igg?.cc, p.iggCcNa, iggCcPh, datRes, syncValues, activeEl, "Not applicable — Anti-IgG is positive");
      UI.patchDatCellTd(c3Tr, "c3", "C3", "imm", "c3Imm", d.c3?.imm, false, (datRes.fieldErrors?.c3Imm && !String(d.c3?.imm || "").trim()) ? "Req" : "·", datRes, syncValues, activeEl);
      UI.patchDatCellTd(c3Tr, "c3", "C3", "fiveMin", "c3FiveMin", d.c3?.fiveMin, p.c3FiveMinNa, c3FivePh, datRes, syncValues, activeEl, "Not applicable — Anti-C3 is positive at Immediate");
      UI.patchDatCellTd(c3Tr, "c3", "C3", "cc", "c3Cc", d.c3?.cc, p.c3CcNa, c3CcPh, datRes, syncValues, activeEl, "Not applicable — Anti-C3 is positive");

      const callEl = container.querySelector("[data-dat-diff-callouts]");
      if (callEl) callEl.innerHTML = p.diffCalloutsHtml;
      return true;
    },
    renderDatSummary(res) {
      const grid = $("datSummaryGrid");
      if (!grid) return;
      const datRes = res.datResult, p = UI.getDatPresentations(datRes);

      const stepLi = (state, text) => {
        const [cls, sym] = state === "done" ? ["is-done", "✓"] : state === "next" ? ["is-next", "!"] : state === "err" ? ["is-err", "✕"] : state === "skip" ? ["is-skip", "-"] : ["", "•"];
        return `<li><span class="dat-step-dot ${cls}" aria-hidden="true">${sym}</span><span>${text}</span></li>`;
      };
      const immDone = datRes.hasAnyPoly && !["awaiting", "incomplete", "invalid_grade"].includes(datRes.polyStatus);
      const step1 = !datRes.hasAnyPoly ? "todo" : (datRes.polyStatus === "incomplete" || datRes.polyStatus === "invalid_grade") ? "err" : datRes.salinePositive ? "err" : "done";
      const step2 = datRes.polyStatus === "positive_imm" || (datRes.salinePositive && !datRes.polyFiveMinNeeded) ? "skip"
        : datRes.polyStatus === "five_min_pending" ? "next"
          : datRes.polyFiveMinNeeded && datRes.polyStatus === "incomplete" ? "err"
            : datRes.polyFiveMinNeeded ? (datRes.salinePositive ? "err" : "done") : "todo";
      const step3 = datRes.polyStatus === "negative" ? "done"
        : datRes.polyStatus === "cc_missing" ? "next"
          : datRes.polyStatus === "invalid_cc" ? "err"
            : (datRes.diffIndicated || datRes.salinePositive) ? "skip" : "todo";
      const step4 = !datRes.diffActive ? (datRes.polyStatus === "negative" || datRes.salinePositive ? "skip" : "todo")
        : (datRes.iggStatus === "positive" || datRes.iggStatus === "negative") ? "done"
          : (datRes.iggStatus === "invalid_cc" || datRes.iggStatus === "invalid") ? "err"
            : "next";
      const step5 = !datRes.diffActive ? (datRes.polyStatus === "negative" || datRes.salinePositive ? "skip" : "todo")
        : (datRes.c3Status === "positive_imm" || datRes.c3Status === "positive_5min" || datRes.c3Status === "negative") ? "done"
          : (datRes.c3Status === "invalid_cc" || datRes.c3Status === "invalid") ? "err"
            : "next";

      const isFinalized = ["negative", "positive_igg", "positive_c3", "positive_both", "unable_to_report"].includes(datRes.overallStatus);
      grid.innerHTML = `
        <div class="result-box">
          <div class="result-box-label">DAT Interpretation</div>
          <div class="dat-hero ${p.heroCls}">${esc(datRes.interpretation)}</div>
          <div class="muted-note">${esc(datRes.nextStep)}</div>
          <div><span class="badge ${p.overallBadgeCls}">${isFinalized ? "Ready to Report" : datRes.hasAnyEntry ? "Action Required" : "Awaiting Entry"}</span></div>
        </div>
        <div class="result-box">
          <div class="result-box-label">SOP Workflow Progress</div>
          <ul class="dat-checklist">
            ${stepLi(step1, `<strong>Immediate Poly &amp; Saline Control:</strong> ${immDone ? (datRes.salinePositive ? "Saline Control positive" : datRes.polyStatus === "positive_imm" ? "Poly positive, Saline 0" : "Both negative (0)") : "Enter Immediate results"}`)}
            ${stepLi(step2, `<strong>5-Min RT Incubation (Poly &amp; Saline):</strong> ${step2 === "skip" ? "Not required" : step2 === "next" ? "Incubate both tubes 5 min RT" : step2 === "done" ? (datRes.polyStatus === "positive_5min" ? "Poly positive at 5 min" : "Both negative at 5 min") : "If Imm both 0"}`)}
            ${stepLi(step3, `<strong>Poly Check Cells (≥ 2+):</strong> ${step3 === "skip" ? "Not required" : step3 === "done" ? "Valid (≥ 2+)" : step3 === "err" ? "Invalid (&lt; 2+) — repeat" : step3 === "next" ? "Add CC to negative Poly tube" : "If Poly 0 at 5 min"}`)}
            ${stepLi(step4, `<strong>Differential Anti-IgG (+ CC if neg):</strong> ${step4 === "skip" ? "Not indicated" : datRes.iggStatus === "positive" ? "Positive" : datRes.iggStatus === "negative" ? "Negative (CC ≥ 2+)" : datRes.iggStatus === "cc_missing" ? "Add CC to negative IgG tube" : datRes.iggStatus === "invalid_cc" ? "CC &lt; 2+ — repeat Anti-IgG" : "Pending"}`)}
            ${stepLi(step5, `<strong>Differential Anti-C3 (+ 5 min &amp; CC if neg):</strong> ${step5 === "skip" ? "Not indicated" : datRes.c3Status === "positive_imm" ? "Positive (Imm)" : datRes.c3Status === "positive_5min" ? "Positive (5 min)" : datRes.c3Status === "negative" ? "Negative (5 min, CC ≥ 2+)" : datRes.c3Status === "five_min_pending" ? "Incubate C3 tube 5 min RT" : datRes.c3Status === "cc_missing" ? "Add CC to negative C3 tube" : datRes.c3Status === "invalid_cc" ? "CC &lt; 2+ — repeat Anti-C3" : "Pending"}`)}
          </ul>
        </div>
        <div class="result-box">
          <div class="result-box-label">Clinical Indications &amp; SOP Notes</div>
          <div class="ts-inherit-kv">
            <div><strong>Indications:</strong> Hemolytic disease of the newborn (HDN), Autoimmune hemolytic anemia (AIHA), Transfusion reactions, Drug-induced sensitization.</div>
            <div style="margin-top:0.35rem;"><strong>Reading Reminders:</strong> Read promptly after centrifugation (delay can dissociate bound IgG and neutralize AHG). If cell button is too small after washing, repeat with a ~5% suspension. Confirm all negative reactions microscopically (including Saline Control even when Poly is macroscopically positive).</div>
          </div>
        </div>`;
    },
    renderDatSection(res) {
      UI.syncDatHeaderBadges(res);
      UI.renderDatPolyTable(res);
      UI.renderDatDiffTable(res);
      UI.renderDatSummary(res);
    },
    patchDatSection(res, syncValues = false) {
      UI.syncDatHeaderBadges(res);
      const polyOk = UI.patchDatPolyTable(res, syncValues);
      const diffOk = UI.patchDatDiffTable(res, syncValues);
      UI.renderDatSummary(res);
      return polyOk && diffOk;
    },

    syncSettingsNavDot() {
      const navDot = $("settingsNavBadge");
      if (!navDot) return;
      const hasSavedCustom = !Storage.areSettingsEqual(Store.settings, Config.buildDefaultSettings());
      const hasUnsavedLibEdit = Boolean(Store.libraryUi.editorDraft && Store.libraryUi.editorDirty);
      navDot.classList.remove("is-unsaved", "is-custom");
      if (Store.settingsUi.dirty || hasUnsavedLibEdit) {
        navDot.classList.remove("hidden"); navDot.classList.add("is-unsaved");
        navDot.title = Store.settingsUi.dirty && hasUnsavedLibEdit ? "Unsaved policy settings and antigram lot edits"
          : Store.settingsUi.dirty ? "Unsaved exclusion/marking settings changes" : "Unsaved antigram lot edits";
      } else if (hasSavedCustom) {
        navDot.classList.remove("hidden"); navDot.classList.add("is-custom");
        navDot.title = "Saved custom settings active (differs from default)";
      } else {
        navDot.classList.add("hidden"); navDot.title = "";
      }
    },
    syncPolicyBadges() {
      const defSet = Config.buildDefaultSettings(), globalLabel = CE.describeRule(Store.settings.globalDosageRule);
      const customKeys = Object.keys(Store.settings.antigenOverrides || {}), isGlobalNonDef = !CE.rulesEqual(Store.settings.globalDosageRule, defSet.globalDosageRule);
      const noticeEl = $("customRulesNotice");
      if (noticeEl) {
        if (customKeys.length > 0 || isGlobalNonDef) {
          const parts = [
            ...(isGlobalNonDef ? [`Global Dosage: ${esc(globalLabel)}`] : []),
            ...customKeys.map(ag => { const e = CE.getEffectiveRule(ag, Store.settings); return `${UI.formatAntigenHtml(ag)}: ${esc(e.inheritsGlobal ? `Global (${globalLabel})` : CE.describeRule(e.rule))}`; }),
          ];
          noticeEl.classList.remove("hidden");
          noticeEl.innerHTML = `<div><strong>Custom Exclusion Policy Active:</strong> ${parts.join(" • ")}</div><button type="button" class="btn btn-sm no-print" id="btnEditRulesFromNotice">Edit in Settings</button>`;
          const editBtn = $("btnEditRulesFromNotice"); if (editBtn) editBtn.onclick = () => UI.switchTab("settings");
        } else { noticeEl.classList.add("hidden"); noticeEl.innerHTML = ""; }
      }
      UI.syncSettingsNavDot();
    },
    renderIncrementalUpdate(syncValues = false) {
      Store.ui.isRenderingInvestigation = true;
      try {
        const res = CE.runInvestigation(Store.caseState, Store.library, Store.settings);
        Store.lastInvestigationResult = res;
        UI.syncCaseHeaderBadges(res);
        UI.renderPatientSummaryBar(res);
        UI.renderValidation(res);
        if (!UI.patchAboRhSection(res, syncValues)) UI.renderAboRhSection(res);
        if (!UI.patchScreenSection(res, syncValues)) UI.renderScreenSection(res);
        UI.renderInheritedTypeScreenSection(res);
        UI.renderResultsSummary(res);
        if (res.panelLot && !UI.patchAntigramTable($("initialAntigramContainer"), { ...UI.getPanelTableOpts(res), syncValues })) UI.renderPanelSection(res);
        const scContainer = $("selectedCellsContainer");
        let allScPatched = true;
        for (const item of res.selectedCellResults) {
          const blockEl = UI.findByDataset(scContainer, "data-sc-id", "scId", item.block.id);
          if (!blockEl || !UI.patchAntigramTable(blockEl, { antigens: res.antigens, cells: item.cells, phases: item.phases, markings: item.markings, topMarks: UI.getFollowupTopMarks(item.newlyRuledOut), syncValues })) { allScPatched = false; break; }
          const outEl = blockEl.querySelector(".outcome-bar"); if (outEl) outEl.innerHTML = UI.buildFollowupOutcomeHtml(item, "", true);
        }
        if (!allScPatched && res.selectedCellResults.length > 0) UI.renderSelectedCellsSection(res);
        if (!UI.patchPhenotypeCards(res, syncValues)) UI.renderPhenotypes(res);
        if (!UI.patchCrossmatchSection(res, syncValues)) UI.renderCrossmatchSection(res);
        if (!UI.patchDatSection(res, syncValues)) UI.renderDatSection(res);
        UI.syncInlineFieldErrors(res);
        return res;
      } finally { Store.ui.isRenderingInvestigation = false; }
    },
    renderValidationOnly() {
      const res = CE.runInvestigation(Store.caseState, Store.library, Store.settings);
      Store.lastInvestigationResult = res;
      UI.syncCaseHeaderBadges(res);
      UI.renderPatientSummaryBar(res);
      UI.renderValidation(res);
      UI.syncAboHeaderBadges(res.aboRhResult);
      if (!UI.patchAboRhSection(res, false)) UI.renderAboRhSection(res);
      if (!UI.patchScreenSection(res, false)) UI.renderScreenSection(res);
      UI.renderInheritedTypeScreenSection(res);
      if (!UI.patchDatSection(res, false)) UI.renderDatSection(res);
      UI.syncInlineFieldErrors(res);
      return res;
    },
    renderAll(preserveFocus = false) {
      Store.ui.isRenderingInvestigation = true;
      try {
        const savedScrolls = {};
        $$(".antigram-scroll[data-scroll-id]").forEach(el => { savedScrolls[el.dataset.scrollId] = el.scrollLeft; });
        const pt = Store.caseState.patient;
        [["ptName", pt.name], ["ptMrn", pt.mrn], ["ptDob", pt.dob || ""], ["ptTs", pt.tsNumber], ["ptSpecimenType", pt.specimenType || "adult"], ["ptCollDate", pt.collectionDate], ["ptTestDate", pt.testingDate], ["ptTech", pt.techInitials]].forEach(([id, v]) => { if ($(id)) $(id).value = v; });
        $("ptTransfused3Mo").checked = Boolean(pt.transfusedLast3Mo);
        const eb = $("ptEligBadge");
        eb.className = pt.transfusedLast3Mo ? "badge badge-warn" : "badge badge-ok";
        eb.textContent = pt.transfusedLast3Mo ? "Patient Ineligible — Transfused ≤ 3 Mo (Donor Phenotyping Still Required)" : "Eligible for Patient Phenotyping";

        UI.syncPolicyBadges();
        const res = CE.runInvestigation(Store.caseState, Store.library, Store.settings);
        Store.lastInvestigationResult = res;
        UI.syncCaseHeaderBadges(res);
        UI.renderPatientSummaryBar(res);
        UI.renderValidation(res);
        UI.renderAboRhSection(res);
        UI.renderScreenSection(res);
        UI.renderInheritedTypeScreenSection(res);
        UI.renderPanelSection(res);
        UI.renderSelectedCellsSection(res);
        UI.renderResultsSummary(res);
        UI.renderPhenotypes(res);
        UI.renderCrossmatchSection(res);
        UI.renderDatSection(res);
        UI.syncInlineFieldErrors(res);
        UI.syncStickySummaryVisibility();

        $$(".antigram-scroll[data-scroll-id]").forEach(el => { if (el.dataset.scrollId in savedScrolls) el.scrollLeft = savedScrolls[el.dataset.scrollId]; });
        if (preserveFocus && Store.ui.activeFieldFocus) {
          const live = $$("[data-focus-key]").find(el => el.dataset.focusKey === Store.ui.activeFieldFocus.key);
          if (live) UI.restoreSelection(live, Store.ui.activeFieldFocus); else Store.ui.activeFieldFocus = null;
        } else if (Store.ui.activeReactionTarget) {
          const live = UI.findLiveReactionInput(Store.ui.activeReactionTarget);
          if (!live) Store.ui.activeReactionTarget = null;
          else if (preserveFocus) UI.restoreSelection(live, Store.ui.activeReactionTarget);
        }
      } finally { Store.ui.isRenderingInvestigation = false; }
    },
    findByDataset: (root, attr, dsKey, val) => !root ? null : $$(`[${attr}]`, root).find(el => el.dataset[dsKey] === val) || null,
    findLiveReactionInput: (t) => !t ? null : $$(".rxn-input").find(el => el.dataset.scope === t.scope && el.dataset.rowType === t.rowType && el.dataset.cellId === t.cellId && el.dataset.phase === t.phase) || null,

    /* Tab 2: Antigram Library Renderers */
    buildReadOnlyAntigramHtml(lot) {
      const ags = lot.antigens?.length ? lot.antigens : [...Config.STANDARD_ANTIGENS];
      return `<div class="lib-expand-wrap">
        <div class="lib-expand-meta">
          <div><strong>${esc(lot.name)}</strong> &bull; ${esc(lot.type)} &bull; ${esc(lot.concentration)} &bull; Lot <strong>${esc(lot.lotNumber)}</strong> &bull; ${lot.cells.length} Cell(s)</div>
          <div>Shaded columns = enzyme-sensitive &bull; Click row again to collapse</div>
        </div>
        <div class="antigram-scroll antigram-scroll-framed">${UI.buildAntigramTableHtml({ metaHeading: "Cell Info", antigens: ags, cells: lot.cells || [] })}</div>
      </div>`;
    },
    buildEditorMarkup(draft, isInline) {
      const title = isInline ? `Edit Antigram Lot — ${draft.name || "Untitled"} (${draft.lotNumber || "No Lot #"})` : "Create New Antigram Lot";
      return `<div class="card-header">
        <div class="card-title">${esc(title)}</div>
        <div class="flex-row">
          <label class="flex-row" style="font-size:12.5px; font-weight:600; cursor:pointer;"><input type="checkbox" class="ed-click-cycle" ${Store.libraryUi.editorClickCycle ? "checked" : ""} /> Click-to-Cycle Mode (0 → + → /)</label>
          <button class="btn btn-sm ed-cancel-btn">Close</button>
        </div>
      </div>
        <div class="card-body stack-md">
          <div class="form-grid">
            <div class="field"><label>Reagent Name</label><input class="ed-name" type="text" placeholder="e.g., 0.8% Panel A - Set 01" value="${esc(draft.name)}" /></div>
            <div class="field"><label>Type</label><select class="ed-type">${["Panel", "Screen", "Selected Cells"].map(t => `<option value="${t}" ${draft.type === t ? "selected" : ""}>${t}</option>`).join("")}</select></div>
            <div class="field"><label>Concentration</label><select class="ed-conc">${["0.8%", "3-5%"].map(c => `<option value="${c}" ${draft.concentration === c ? "selected" : ""}>${c}</option>`).join("")}</select></div>
            <div class="field"><label>Lot Number</label><input class="ed-lot" type="text" placeholder="e.g., 8PA2701" value="${esc(draft.lotNumber)}" /></div>
            <div class="field"><label>Expiration Date</label><input class="ed-exp" type="date" value="${esc(draft.expDate || "")}" /></div>
            <div class="field"><label>Cell Rows (1-30)</label><input class="ed-row-count" type="number" min="1" max="30" value="${draft.cells.length}" /></div>
          </div>
          <div class="flex-between">
            <div class="flex-row" style="font-size:12.5px;"><strong>Optional Low-Freq Columns:</strong>${["Dia", "Wra", "Cob"].map(ag => `<label style="cursor:pointer;"><input type="checkbox" class="ed-extra-ag" value="${ag}" ${draft.antigens.includes(ag) ? "checked" : ""} /> ${UI.formatAntigenHtml(ag)}</label>`).join("")}</div>
            <div class="flex-row"><button class="btn btn-sm ed-add-row">+ Add Cell Row</button><button class="btn btn-sm ed-rem-row">- Remove Last Row</button></div>
          </div>
          <div class="muted-note"><strong>Keyboard Navigation:</strong> Use <kbd>↑</kbd> <kbd>↓</kbd> <kbd>←</kbd> <kbd>→</kbd> to move between cells &amp; antigens, <kbd>Enter</kbd> to move down${Store.libraryUi.editorClickCycle ? " (or <kbd>Space</kbd>/<kbd>Enter</kbd> to cycle antigen values)" : ""}.</div>
          <div class="ed-validation-box hidden"></div>
          <div class="antigram-scroll antigram-scroll-framed"><table class="antigram editor-matrix"></table></div>
          <div class="flex-row" style="justify-content:flex-end;"><button class="btn ed-cancel-btn">Cancel</button><button class="btn btn-primary ed-save-btn">Validate &amp; Save Antigram Lot</button></div>
        </div>`;
    },
    renderEditorMatrixInto(container) {
      const tbl = container.querySelector("table.editor-matrix"), draft = Store.libraryUi.editorDraft;
      if (!tbl || !draft) return;
      const ags = draft.antigens, totalCols = 3 + ags.length, cyc = Store.libraryUi.editorClickCycle;
      const rows = draft.cells.map((c, rIdx) => `<tr>
        <td class="col-cell"><input type="text" data-ed-meta="cellId" data-row="${rIdx}" data-col="0" value="${esc(c.cellId)}" /></td>
        <td class="col-rh"><input type="text" data-ed-meta="rh" data-row="${rIdx}" data-col="1" value="${esc(c.rh)}" placeholder="R1R1" /></td>
        <td class="col-donor"><input type="text" data-ed-meta="donor" data-row="${rIdx}" data-col="2" value="${esc(c.donor)}" placeholder="Donor" /></td>
        ${ags.map((ag, aIdx) => {
        const colIdx = 3 + aIdx, val = c.antigens[ag] ?? "0", sh = Config.ENZYME_SHADED.has(ag) ? "enzyme-col" : "";
        return `<td class="ag-cell ${sh} ${cyc ? "cycle-active" : ""}" ${cyc ? `tabindex="0" data-row="${rIdx}" data-col="${colIdx}" data-cycle-ag="${esc(ag)}"` : ""}>${cyc ? `<span>${esc(val)}</span>` : `<input type="text" data-ed-row="${rIdx}" data-ed-ag="${esc(ag)}" data-row="${rIdx}" data-col="${colIdx}" value="${esc(val)}" />`}</td>`;
      }).join("")}</tr>`).join("");
      tbl.innerHTML = `<thead>
        <tr class="row-systems"><th colspan="3" class="meta-head">Cell Info</th>${UI.buildSystemHeaderCells(ags)}</tr>
        <tr class="row-antigens"><th class="col-cell">Cell</th><th class="col-rh">Rh-hr</th><th class="col-donor">Donor #</th>${ags.map(ag => `<th class="${Config.ENZYME_SHADED.has(ag) ? "enzyme-col" : ""}">${UI.formatAntigenHtml(ag)}</th>`).join("")}</tr>
      </thead><tbody>${rows}</tbody>`;

      const scrollWrap = tbl.closest(".antigram-scroll");
      const focusGrid = (r, c) => {
        if (!Number.isInteger(r) || !Number.isInteger(c) || r < 0 || r >= draft.cells.length || c < 0 || c >= totalCols) return;
        const t = tbl.querySelector(`[data-row="${r}"][data-col="${c}"]`);
        if (!t) return;
        t.focus(); if (t.tagName === "INPUT") t.select();
        if (scrollWrap && c >= 1) {
          const cr = t.getBoundingClientRect(), wr = scrollWrap.getBoundingClientRect();
          if (cr.left < wr.left + 56) scrollWrap.scrollLeft -= (wr.left + 56 - cr.left + 12);
          else if (cr.right > wr.right - 8) scrollWrap.scrollLeft += (cr.right - wr.right + 16);
        }
      };
      const cycleCell = td => {
        const r = Number(td.dataset.row), ag = td.dataset.cycleAg, cur = draft.cells[r].antigens[ag] ?? "0";
        const next = cur === "0" ? "+" : cur === "+" ? "/" : "0";
        draft.cells[r].antigens[ag] = next; Store.libraryUi.editorDirty = true; td.innerHTML = `<span>${next}</span>`;
        UI.syncLibrarySectionHeader();
      };
      tbl.oninput = e => {
        const inp = e.target;
        if (inp.dataset.edMeta) { draft.cells[Number(inp.dataset.row)][inp.dataset.edMeta] = inp.value; Store.libraryUi.editorDirty = true; UI.syncLibrarySectionHeader(); }
        else if (inp.dataset.edAg) { draft.cells[Number(inp.dataset.edRow)].antigens[inp.dataset.edAg] = inp.value; Store.libraryUi.editorDirty = true; UI.syncLibrarySectionHeader(); }
      };
      tbl.onclick = e => {
        if (!Store.libraryUi.editorClickCycle) return;
        const td = e.target.closest("[data-cycle-ag]"); if (td) { td.focus(); cycleCell(td); }
      };
      tbl.onkeydown = e => {
        const el = e.target.closest("[data-row][data-col]"); if (!el) return;
        const r = Number(el.dataset.row), c = Number(el.dataset.col), isInp = el.tagName === "INPUT";
        if (e.key === "ArrowUp" || e.key === "ArrowDown" || (e.key === "Enter" && isInp)) { e.preventDefault(); focusGrid(r + (e.key === "ArrowUp" ? -1 : 1), c); return; }
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          const s = el.selectionStart ?? 0, en = el.selectionEnd ?? 0, len = el.value?.length || 0;
          const jump = !isInp || (s === 0 && en === len) || (e.key === "ArrowLeft" ? s === 0 : en === len);
          if (jump) { e.preventDefault(); focusGrid(r, c + (e.key === "ArrowLeft" ? -1 : 1)); }
          return;
        }
        if (!isInp && (e.key === " " || e.key === "Enter")) { e.preventDefault(); cycleCell(el); }
      };
    },
    syncLibrarySectionHeader() {
      const open = Store.settingsUi.expandedSections.has("library");
      const card = $("librarySettingsCard"), hdr = $("librarySectionHeader"), chev = $("librarySectionChevron"), body = $("librarySectionBody");
      if (card) card.classList.toggle("is-collapsed", !open);
      if (hdr) {
        hdr.setAttribute("aria-expanded", String(open));
        hdr.title = `Click or press Enter to ${open ? "collapse" : "expand"} Antigram Library`;
      }
      if (chev) chev.textContent = open ? "▾" : "▸";
      if (body) body.classList.toggle("hidden", !open);
      const lotEd = $("lotEditorCard");
      if (lotEd) {
        const showNewEd = open && Boolean(Store.libraryUi.editorDraft) && !Store.libraryUi.editingLotId;
        lotEd.classList.toggle("hidden", !showNewEd);
      }
      const total = Store.library.length;
      const panels = Store.library.filter(l => l.type === "Panel").length;
      const screens = Store.library.filter(l => l.type === "Screen").length;
      const selected = Store.library.filter(l => l.type === "Selected Cells").length;
      if ($("libTotalBadge")) $("libTotalBadge").textContent = `${total} Lot${total === 1 ? "" : "s"}`;
      if ($("libBreakdownBadge")) $("libBreakdownBadge").textContent = `${panels} Panels • ${screens} Screens • ${selected} Selected`;
      const isDirty = Boolean(Store.libraryUi.editorDraft && Store.libraryUi.editorDirty);
      if ($("libEditorDirtyBadge")) $("libEditorDirtyBadge").classList.toggle("hidden", !isDirty);
      UI.syncSettingsNavDot();
    },
    closeEditorImmediate() { clearEditorUiState(); $("lotEditorCard").classList.add("hidden"); UI.syncLibrarySectionHeader(); UI.renderLibraryTable(); },
    guardUnsavedEditor(onSafe) {
      if (Store.libraryUi.editorDraft && Store.libraryUi.editorDirty) {
        UI.openConfirm("Discard Unsaved Antigram Changes?", "You have unsaved edits in the currently open antigram editor. Discard them and continue?", () => { Store.libraryUi.editorDirty = false; UI.syncLibrarySectionHeader(); onSafe(); });
      } else onSafe();
    },
    wireEditorContainer(container, isInline) {
      const draft = Store.libraryUi.editorDraft;
      if (!container || !draft) return;
      UI.renderEditorMatrixInto(container);
      const q = sel => container.querySelector(sel);
      const syncMeta = () => {
        Object.assign(draft, { name: q(".ed-name").value, type: q(".ed-type").value, concentration: q(".ed-conc").value, lotNumber: q(".ed-lot").value, expDate: q(".ed-exp").value });
        Store.libraryUi.editorDirty = true;
        UI.syncLibrarySectionHeader();
      };
      const cellRowHasData = c => Boolean(
        String(c?.rh || "").trim() || String(c?.donor || "").trim() ||
        Object.values(c?.antigens || {}).some(v => { const s = String(v ?? "").trim(); return s !== "" && s !== "0"; })
      );
      const resizeCells = (target, onCancelRevert = null) => {
        const count = Math.max(1, Math.min(30, Number(target) || 1));
        const applyResize = () => {
          while (draft.cells.length < count) draft.cells.push({ cellId: String(draft.cells.length + 1), rh: "", donor: "", antigens: Object.fromEntries(draft.antigens.map(ag => [ag, "0"])) });
          if (draft.cells.length > count) draft.cells.length = count;
          q(".ed-row-count").value = draft.cells.length; Store.libraryUi.editorDirty = true; UI.syncLibrarySectionHeader(); UI.renderEditorMatrixInto(container);
        };
        if (count < draft.cells.length) {
          const removedRows = draft.cells.slice(count);
          const populatedCount = removedRows.filter(cellRowHasData).length;
          if (populatedCount > 0) {
            UI.openConfirm(
              "Remove Antigram Row(s)?",
              `Reducing the cell count from ${draft.cells.length} to ${count} will permanently discard entered donor/antigen data in ${populatedCount} row(s). Continue?`,
              applyResize,
              {
                confirmText: "Discard Row(s)", confirmClass: "btn-danger",
                onCancel: () => {
                  q(".ed-row-count").value = draft.cells.length;
                  if (typeof onCancelRevert === "function") onCancelRevert();
                },
              }
            );
            return;
          }
        }
        applyResize();
      };
      q(".ed-name").addEventListener("input", syncMeta); q(".ed-lot").addEventListener("input", syncMeta); q(".ed-exp").addEventListener("change", syncMeta);
      [".ed-type", ".ed-conc"].forEach(s => q(s).addEventListener("change", () => {
        const prevType = draft.type, prevConc = draft.concentration;
        syncMeta();
        if (!isInline) {
          resizeCells(Utils.getDefaultRowCount(draft.type, draft.concentration), () => {
            draft.type = prevType; draft.concentration = prevConc;
            q(".ed-type").value = prevType; q(".ed-conc").value = prevConc;
          });
        }
      }));
      q(".ed-row-count").addEventListener("change", e => resizeCells(e.target.value));
      q(".ed-click-cycle").addEventListener("change", e => { Store.libraryUi.editorClickCycle = e.target.checked; UI.renderEditorMatrixInto(container); });
      container.querySelectorAll(".ed-extra-ag").forEach(chk => chk.addEventListener("change", () => {
        const ag = chk.value;
        if (chk.checked && !draft.antigens.includes(ag)) { draft.antigens.push(ag); draft.cells.forEach(c => { if (!(ag in c.antigens)) c.antigens[ag] = "0"; }); }
        else if (!chk.checked) draft.antigens = draft.antigens.filter(x => x !== ag);
        Store.libraryUi.editorDirty = true; UI.syncLibrarySectionHeader(); UI.renderEditorMatrixInto(container);
      }));
      q(".ed-add-row").addEventListener("click", () => resizeCells(draft.cells.length + 1));
      q(".ed-rem-row").addEventListener("click", () => { if (draft.cells.length > 1) resizeCells(draft.cells.length - 1); });
      container.querySelectorAll(".ed-cancel-btn").forEach(btn => btn.addEventListener("click", () => UI.guardUnsavedEditor(UI.closeEditorImmediate)));
      q(".ed-save-btn").addEventListener("click", () => {
        syncMeta(); draft.name = draft.name.trim(); draft.lotNumber = draft.lotNumber.trim();
        const issues = [];
        if (!draft.name) addIssue(issues, "ERROR", "Lot", "Reagent Name is required.");
        if (!draft.lotNumber) addIssue(issues, "ERROR", "Lot", "Lot Number is required.");
        CE.validateAntigramData(draft.cells, draft.antigens, draft.name || "New Lot", null, false, issues);
        const errs = issues.filter(i => i.severity === "ERROR"), box = q(".ed-validation-box");
        if (errs.length > 0) {
          box.classList.remove("hidden");
          box.innerHTML = `<div class="validation-bar has-errors no-margin"><div class="validation-list">${errs.map(e => `<div class="val-item ERROR"><strong>${esc(e.location)}:</strong> ${esc(e.message)}</div>`).join("")}</div></div>`;
          UI.showToast("Fix validation errors before saving lot.", "err");
          return;
        }
        const { saved, savedLotNum } = Actions.saveEditedLot(draft);
        $("lotEditorCard").classList.add("hidden"); UI.renderLibraryTable(); UI.renderSettingsTab(); UI.renderAll();
        UI.showToast(saved ? `Saved lot ${savedLotNum} to library.` : `Saved lot ${savedLotNum} in memory, but browser storage failed (quota or storage blocked). Export JSON to back up.`, saved ? "ok" : "warn");
      });
    },
    sortLibraryItems(items) {
      const typeOrder = { Panel: 1, Screen: 2, "Selected Cells": 3 }, { key, dir } = Store.libraryUi.libSort, mul = dir === "asc" ? 1 : -1;
      const locCmp = (a, b) => (a || "").localeCompare(b || "", undefined, { numeric: true, sensitivity: "base" });
      return [...items].sort((a, b) => {
        let cmp = 0;
        if (key === "name") cmp = locCmp(a.name, b.name);
        else if (key === "type") cmp = (typeOrder[a.type] || 99) - (typeOrder[b.type] || 99);
        else if (key === "concentration") cmp = a.concentration.localeCompare(b.concentration, undefined, { numeric: true });
        else if (key === "lotNumber") cmp = locCmp(a.lotNumber, b.lotNumber);
        else if (key === "expDate") { if (!a.expDate && !b.expDate) cmp = 0; else if (!a.expDate) return 1; else if (!b.expDate) return -1; else cmp = a.expDate.localeCompare(b.expDate); }
        else if (key === "cells") cmp = (a.cells?.length || 0) - (b.cells?.length || 0);
        return cmp !== 0 ? cmp * mul : locCmp(a.name, b.name);
      });
    },
    updateLibrarySortHeaders() {
      $$("table.lib-table th.sortable").forEach(th => {
        const active = th.dataset.sortKey === Store.libraryUi.libSort.key;
        th.classList.toggle("sort-active", active);
        const ind = th.querySelector(".sort-indicator");
        if (ind) ind.textContent = active ? (Store.libraryUi.libSort.dir === "asc" ? "▲" : "▼") : "⇅";
      });
    },
    renderLibraryTable() {
      UI.syncLibrarySectionHeader();
      UI.updateLibrarySortHeaders();
      const search = $("libSearch").value.trim().toLowerCase(), typeF = $("libTypeFilter").value, concF = $("libConcFilter").value;
      const filtered = UI.sortLibraryItems(Store.library.filter(l =>
        (!search || (l.name || "").toLowerCase().includes(search) || (l.lotNumber || "").toLowerCase().includes(search)) &&
        (typeF === "ALL" || l.type === typeF) && (concF === "ALL" || l.concentration === concF)
      ));
      $("libCountText").textContent = `Showing ${filtered.length} of ${Store.library.length} saved lot(s)`;
      const hiddenBanner = $("libHiddenEditorBanner"), editingId = Store.libraryUi.editingLotId, hasDraft = Store.libraryUi.editorDraft !== null;
      if (editingId && hasDraft && !filtered.some(l => l.id === editingId)) {
        hiddenBanner.classList.remove("hidden");
        hiddenBanner.innerHTML = `
          <span>You are currently editing <strong>${esc(Store.libraryUi.editorDraft.name || "Untitled")}</strong> (Lot ${esc(Store.libraryUi.editorDraft.lotNumber || "—")}), which is hidden by your active filters.</span>
          <div class="flex-row">
            <button class="btn btn-sm btn-primary" id="btnResetLibFilters">Clear Filters to Show</button>
            <button class="btn btn-sm" id="btnCloseHiddenEditor">Close Editor</button>
          </div>`;
        $("btnResetLibFilters").onclick = () => { $("libSearch").value = ""; $("libTypeFilter").value = "ALL"; $("libConcFilter").value = "ALL"; UI.renderLibraryTable(); };
        $("btnCloseHiddenEditor").onclick = () => UI.guardUnsavedEditor(UI.closeEditorImmediate);
      } else { hiddenBanner.classList.add("hidden"); hiddenBanner.innerHTML = ""; }

      const tbody = $("libraryTableBody");
      let liveEditorTr = null;
      if (editingId && hasDraft) {
        const inDom = UI.findByDataset(tbody, "data-inline-editor-row", "inlineEditorRow", editingId);
        if (inDom) { liveEditorTr = inDom; Store.libraryUi.detachedInlineEditorRow = inDom; Store.libraryUi.detachedInlineEditorLotId = editingId; }
        else if (Store.libraryUi.detachedInlineEditorRow && Store.libraryUi.detachedInlineEditorLotId === editingId) liveEditorTr = Store.libraryUi.detachedInlineEditorRow;
      } else { Store.libraryUi.detachedInlineEditorRow = null; Store.libraryUi.detachedInlineEditorLotId = null; }

      if (filtered.length === 0) {
        liveEditorTr?.remove();
        tbody.innerHTML = `<tr><td colspan="7" class="empty-state">No antigram lots match your filters.</td></tr>`;
        return;
      }
      const buildMainRow = (lot, isEditing, isExpanded) => {
        const sid = esc(lot.id);
        return `<tr class="lib-lot-row ${isEditing ? "editing" : isExpanded ? "expanded" : ""}" tabindex="0" role="button" aria-expanded="${isEditing || isExpanded}" data-lot-row="${sid}" title="Click or press Enter to ${isExpanded ? "collapse" : "preview"} antigram">
          <td><div class="lib-name-cell"><span class="lib-chevron">${isEditing || isExpanded ? "▾" : "▸"}</span><strong>${esc(lot.name)}</strong></div></td>
          <td><span class="badge badge-neutral">${esc(lot.type)}</span></td>
          <td><span class="badge badge-blue">${esc(lot.concentration)}</span></td>
          <td class="mono-bold">${esc(lot.lotNumber)}</td><td>${UI.expBadgeHtml(lot.expDate, true)}</td><td>${lot.cells.length}</td>
          <td><div class="lib-actions-row">
            <button class="btn btn-sm ${isEditing ? "btn-primary" : ""}" data-lib-edit="${sid}">${isEditing ? "Editing…" : "Edit"}</button>
            <button class="btn btn-sm" data-lib-dup="${sid}">Duplicate</button><button class="btn btn-sm" data-lib-json="${sid}">JSON</button>
            <button class="btn btn-sm" data-lib-csv="${sid}">CSV</button><button class="btn btn-danger btn-sm" data-lib-del="${sid}">Delete</button>
          </div></td></tr>`;
      };
      if (liveEditorTr) {
        const savedScrolls = [...liveEditorTr.querySelectorAll(".antigram-scroll")].map(sc => [sc, sc.scrollLeft, sc.scrollTop]);
        liveEditorTr.remove();
        const frag = document.createDocumentFragment(), parser = document.createElement("tbody");
        const appendHtml = html => { parser.innerHTML = html; while (parser.firstChild) frag.appendChild(parser.firstChild); };
        filtered.forEach(lot => {
          const isEd = editingId === lot.id && hasDraft, isEx = !isEd && Store.libraryUi.expandedLotIds.has(lot.id);
          appendHtml(buildMainRow(lot, isEd, isEx));
          if (isEd) frag.appendChild(liveEditorTr);
          else if (isEx) appendHtml(`<tr class="lib-expand-row"><td colspan="7">${UI.buildReadOnlyAntigramHtml(lot)}</td></tr>`);
        });
        tbody.replaceChildren(frag);
        savedScrolls.forEach(([sc, sl, st]) => { sc.scrollLeft = sl; sc.scrollTop = st; });
        return;
      }
      tbody.innerHTML = filtered.map(lot => {
        const isEd = editingId === lot.id && hasDraft, isEx = !isEd && Store.libraryUi.expandedLotIds.has(lot.id), sid = esc(lot.id);
        return buildMainRow(lot, isEd, isEx) + (isEd
          ? `<tr class="lib-expand-row" data-inline-editor-row="${sid}"><td colspan="7"><div class="lib-expand-wrap"><div class="lib-inline-editor-card" data-inline-editor="${sid}">${UI.buildEditorMarkup(Store.libraryUi.editorDraft, true)}</div></div></td></tr>`
          : isEx ? `<tr class="lib-expand-row"><td colspan="7">${UI.buildReadOnlyAntigramHtml(lot)}</td></tr>` : "");
      }).join("");
      const inlineEl = tbody.querySelector("[data-inline-editor]");
      if (inlineEl) {
        UI.wireEditorContainer(inlineEl, true);
        Store.libraryUi.detachedInlineEditorRow = UI.findByDataset(tbody, "data-inline-editor-row", "inlineEditorRow", editingId);
        Store.libraryUi.detachedInlineEditorLotId = editingId;
      }
    },
    openInlineLotEditor(existingLot) {
      UI.guardUnsavedEditor(() => {
        Store.settingsUi.expandedSections.add("library");
        $("lotEditorCard").classList.add("hidden");
        clearEditorUiState();
        Store.libraryUi.editingLotId = existingLot.id;
        Store.libraryUi.editorDraft = Utils.deepClone(existingLot);
        Store.libraryUi.expandedLotIds.delete(existingLot.id);
        UI.renderLibraryTable();
        UI.findByDataset(document, "data-inline-editor", "inlineEditor", existingLot.id)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    },
    openNewLotEditor(prefillLot = null) {
      UI.guardUnsavedEditor(() => {
        Store.settingsUi.expandedSections.add("library");
        clearEditorUiState();
        if (prefillLot) { Store.libraryUi.editorDraft = Utils.deepClone(prefillLot); Store.libraryUi.editorDirty = true; }
        else {
          const rows = Utils.getDefaultRowCount("Panel", "0.8%");
          Store.libraryUi.editorDraft = {
            id: Utils.generateId("lot"), name: "", type: "Panel", concentration: "0.8%", lotNumber: "", expDate: "", antigens: [...Config.STANDARD_ANTIGENS],
            cells: Array.from({ length: rows }, (_, i) => ({ cellId: String(i + 1), rh: "", donor: "", antigens: Object.fromEntries(Config.STANDARD_ANTIGENS.map(ag => [ag, "0"])) })),
          };
        }
        UI.renderLibraryTable();
        const card = $("lotEditorCard"); card.classList.remove("hidden");
        card.innerHTML = UI.buildEditorMarkup(Store.libraryUi.editorDraft, false);
        UI.wireEditorContainer(card, false);
        card.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    },

    /* Tab 3: Settings Workspace & Composable Rule Builder */
    getSettingsDraftSummary(draft) {
      const defSet = Config.buildDefaultSettings(), globalRule = draft.globalDosageRule;
      const customCount = Object.keys(draft.antigenOverrides || {}).length;
      const isGlobalDefault = CE.rulesEqual(globalRule, defSet.globalDosageRule);
      const isMarkingDefault = draft.stopMarkingWhenExcluded === defSet.stopMarkingWhenExcluded;
      return { globalRule, customCount, isGlobalDefault, allAtDefault: customCount === 0 && isGlobalDefault && isMarkingDefault };
    },
    getCategoryState(cat, draft, globalRule, isGlobalDefault) {
      const effList = cat.antigens.map(ag => CE.getEffectiveRule(ag, draft));
      const baseRule = cat.isGlobalCategory ? globalRule : effList[0].rule;
      const allSame = effList.every(e => CE.rulesEqual(e.rule, baseRule) && (cat.isGlobalCategory ? e.inheritsGlobal : e.inheritsGlobal === effList[0].inheritsGlobal));
      const modifiedInCat = effList.filter(e => e.isModified).length;
      const isCatModified = modifiedInCat > 0 || (cat.isGlobalCategory && !isGlobalDefault);
      const presetKey = cat.isGlobalCategory ? CE.matchRulePresetKey(globalRule, false, "K")
        : allSame ? CE.matchRulePresetKey(baseRule, effList[0].inheritsGlobal, cat.requiresAllele ? "K" : "f") : "mixed";
      const [badgeCls, badgeTxt] = cat.isGlobalCategory && modifiedInCat > 0 ? ["badge-warn", `${CE.describeRule(globalRule)} (${modifiedInCat} custom)`]
        : allSame ? [isCatModified ? "badge-blue" : "badge-neutral", CE.describeRule(baseRule)]
          : ["badge-warn", `Mixed (${modifiedInCat} custom)`];
      return { baseRule, isCatModified, presetKey, badgeCls, badgeTxt };
    },
    buildRulePreviewHtml(rule, prefix = "") {
      const rem = CE.getRemainingExclusionInfo({ ruleObj: rule, homoCells: [], heteroCells: [], excluded: false });
      return `${prefix ? `<strong>${esc(prefix)}</strong> ` : ""}<strong>Rule:</strong> ${esc(CE.describeRule(rule))}${rem.short ? ` &bull; <strong>Initial "Still Needed":</strong> ${esc(rem.short)}` : ""}`;
    },
    getOrMaterializeDraftRule(scopeType, scopeKey) {
      if (scopeType === "category") {
        const cat = Config.RULE_CATEGORIES.find(c => c.id === scopeKey);
        return !cat ? null : Utils.deepClone(cat.isGlobalCategory ? Store.settingsUi.draft.globalDosageRule : CE.getEffectiveRule(cat.antigens[0], Store.settingsUi.draft).rule);
      }
      return scopeType === "antigen" ? Utils.deepClone(CE.getEffectiveRule(scopeKey, Store.settingsUi.draft).rule) : null;
    },
    setDraftAntigenOverride(ag, rawRule) {
      const clean = CE.normalizeRuleSpec(rawRule, ag), defInfo = CE.getDefaultRuleForAntigen(ag, Store.settingsUi.draft);
      if (!defInfo.inheritsGlobal && CE.rulesEqual(clean, defInfo.rule)) delete Store.settingsUi.draft.antigenOverrides[ag];
      else Store.settingsUi.draft.antigenOverrides[ag] = clean;
    },
    applyDraftRule(scopeType, scopeKey, rawRule) {
      if (scopeType === "category") {
        const cat = Config.RULE_CATEGORIES.find(c => c.id === scopeKey);
        if (!cat) return;
        if (cat.isGlobalCategory) Store.settingsUi.draft.globalDosageRule = CE.normalizeRuleSpec(rawRule, null);
        else cat.antigens.forEach(ag => UI.setDraftAntigenOverride(ag, rawRule));
      } else if (scopeType === "antigen") UI.setDraftAntigenOverride(scopeKey, rawRule);
      Store.settingsUi.dirty = !Storage.areSettingsEqual(Store.settings, Store.settingsUi.draft);
    },
    syncSettingsDirtyBar(changedScopeType = null, changedScopeKey = null) {
      const tab = $("tab-settings"); if (!tab) return;
      const draft = Store.settingsUi.draft, { globalRule, customCount, isGlobalDefault, allAtDefault } = UI.getSettingsDraftSummary(draft);
      tab.querySelector(".settings-action-bar")?.classList.toggle("is-dirty", Store.settingsUi.dirty);
      const stBadge = tab.querySelector("[data-settings-status-badge]");
      if (stBadge) { stBadge.className = `badge ${Store.settingsUi.dirty ? "badge-warn" : "badge-ok"}`; stBadge.textContent = Store.settingsUi.dirty ? "Unsaved Changes" : "Saved & Active"; }
      const gbTxt = `Global: ${CE.describeRule(globalRule)}`;
      ["[data-top-global-badge]", "[data-sec-global-badge]"].forEach(s => { const el = tab.querySelector(s); if (el) el.textContent = gbTxt; });
      const topC = tab.querySelector("[data-top-custom-badge]");
      if (topC) { topC.className = `badge ${customCount > 0 ? "badge-blue" : "badge-neutral"}`; topC.textContent = `${customCount} Custom Override${customCount === 1 ? "" : "s"}`; }
      const secC = tab.querySelector("[data-sec-custom-badge]");
      if (secC) { secC.classList.toggle("hidden", customCount === 0); secC.textContent = `${customCount} Custom`; }
      const modL = tab.querySelector("[data-modified-only-count]"); if (modL) modL.textContent = `Modified Only (${customCount})`;
      if ($("btnSaveSettingsTab")) $("btnSaveSettingsTab").disabled = !Store.settingsUi.dirty;
      if ($("btnDiscardSettings")) $("btnDiscardSettings").disabled = !Store.settingsUi.dirty;
      if ($("btnResetAllSettings")) $("btnResetAllSettings").disabled = allAtDefault;

      const syncPreset = (selEl, key, customLabel) => {
        if (!selEl) return;
        if (![...(selEl.options || [])].some(o => o.value === key) && (key === "custom" || key === "mixed")) {
          const opt = document.createElement("option"); opt.value = key; opt.disabled = true; opt.textContent = customLabel;
          if (selEl.firstChild) selEl.insertBefore(opt, selEl.firstChild); else selEl.appendChild(opt);
        }
        selEl.value = key;
      };
      Config.RULE_CATEGORIES.forEach(cat => {
        if (changedScopeType === "category" && changedScopeKey && changedScopeKey !== cat.id) return;
        if (changedScopeType === "antigen" && changedScopeKey && !cat.antigens.includes(changedScopeKey)) return;
        const cs = UI.getCategoryState(cat, draft, globalRule, isGlobalDefault);
        const catBadge = UI.findByDataset(tab, "data-cat-summary-badge", "catSummaryBadge", cat.id);
        if (catBadge) {
          catBadge.className = `badge ${cs.badgeCls}`; catBadge.textContent = cs.badgeTxt;
          catBadge.closest?.(".category-card")?.classList.toggle("is-modified", cs.isCatModified);
        }
        syncPreset(UI.findByDataset(tab, "data-cat-preset", "catPreset", cat.id), cs.presetKey, cs.presetKey === "mixed" ? "Mixed Rules…" : "Custom Composable Rule");
      });
      const agsToSync = changedScopeType === "antigen" && changedScopeKey ? [changedScopeKey]
        : changedScopeType === "category" && changedScopeKey ? (Config.RULE_CATEGORIES.find(c => c.id === changedScopeKey)?.antigens || []) : [];
      agsToSync.forEach(ag => {
        const eff = CE.getEffectiveRule(ag, draft);
        const sum = UI.findByDataset(tab, "data-ag-summary", "agSummary", ag); if (sum) sum.textContent = CE.describeRule(eff.rule);
        const src = UI.findByDataset(tab, "data-ag-source-badge", "agSourceBadge", ag);
        if (src) {
          src.className = `badge ${eff.isModified ? "badge-blue" : "badge-neutral"}`;
          src.textContent = eff.isModified ? "Custom" : eff.inheritsGlobal ? "Global" : "Default";
          src.closest?.(".antigen-rule-row")?.classList.toggle("is-modified", eff.isModified);
        }
        const rb = UI.findByDataset(tab, "data-ag-reset", "agReset", ag); if (rb) rb.disabled = !eff.isModified;
        const agSel = UI.findByDataset(tab, "data-ag-preset", "agPreset", ag);
        if (agSel) {
          const fg = [...(agSel.options || [])].find(o => o.value === "follow_global");
          if (fg) fg.textContent = `Follow Global (${CE.describeRule(globalRule)})`;
          syncPreset(agSel, CE.matchRulePresetKey(eff.rule, eff.inheritsGlobal, ag), "Custom Rule");
        }
      });
      Config.SYSTEM_GROUPS.forEach(sys => {
        const b = UI.findByDataset(tab, "data-sys-custom-badge", "sysCustomBadge", sys.name); if (!b) return;
        const n = sys.antigens.filter(ag => CE.getEffectiveRule(ag, draft).isModified).length;
        b.classList.toggle("hidden", n === 0); b.textContent = `${n} Custom`;
      });
      UI.syncSettingsNavDot();
    },
    buildComposableRuleBuilderHtml(rule, scopeType, scopeKey, allowAllelic, previewPrefix = "") {
      const pathways = rule.pathways || [[{ count: 1, type: "any" }]], sT = esc(scopeType), sK = esc(scopeKey);
      const typeOpts = allowAllelic ? [["homo", "Homozygous (X)"], ["hetero", "Heterozygous (/)"], ["any", "Any Cell (X or /)"]] : [["any", "Any Cell (non-allelic)"]];
      const pathwaysHtml = pathways.map((pw, pwIdx) => `
        ${pwIdx > 0 ? `<div class="pathway-or-divider">OR</div>` : ""}
        <div class="pathway-card">
          <div class="pathway-header">
            <span>Pathway ${pwIdx + 1} ${pw.length > 1 ? "(All clauses must be met)" : ""}</span>
            <div class="flex-row">
              <button type="button" class="btn btn-sm" data-rb-action="add-clause" data-rb-scope="${sT}" data-rb-key="${sK}" data-pw="${pwIdx}">+ AND</button>
              ${pathways.length > 1 ? `<button type="button" class="btn btn-sm btn-danger" data-rb-action="remove-pathway" data-rb-scope="${sT}" data-rb-key="${sK}" data-pw="${pwIdx}">Remove Pathway</button>` : ""}
            </div>
          </div>
          <div class="clause-list">${pw.map((cl, clIdx) => `<div class="clause-row">
            ${clIdx > 0 ? `<span class="clause-and-pill">AND</span>` : ""}
            <input type="number" class="rb-count" min="1" max="20" value="${cl.count}" aria-label="Required cell count" data-rb-scope="${sT}" data-rb-key="${sK}" data-pw="${pwIdx}" data-cl="${clIdx}" />
            <select class="rb-type" aria-label="Cell zygosity type" data-rb-scope="${sT}" data-rb-key="${sK}" data-pw="${pwIdx}" data-cl="${clIdx}">${typeOpts.map(([v, l]) => `<option value="${v}" ${cl.type === v ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>
            ${pw.length > 1 ? `<button type="button" class="btn btn-sm btn-danger" title="Remove AND requirement" data-rb-action="remove-clause" data-rb-scope="${sT}" data-rb-key="${sK}" data-pw="${pwIdx}" data-cl="${clIdx}">✕</button>` : ""}
          </div>`).join("")}</div>
        </div>`).join("");
      return `<div class="rule-builder">${pathwaysHtml}<div class="rb-footer"><div class="flex-row">
        <button type="button" class="btn btn-sm" data-rb-action="add-pathway" data-rb-scope="${sT}" data-rb-key="${sK}">+ OR Pathway</button>
        <label class="rb-lowfreq-label" title="Unexcluded low-frequency antigens display ■ instead of circling O and leave Still Needed blank"><input type="checkbox" class="rb-lowfreq" data-rb-scope="${sT}" data-rb-key="${sK}" ${rule.lowFreq ? "checked" : ""} />Low-Frequency (■)</label>
      </div><div class="muted-note" data-rb-preview="${esc(`${scopeType}:${scopeKey}`)}">${UI.buildRulePreviewHtml(rule, previewPrefix)}</div></div></div>`;
    },
    renderSettingsTab() {
      const policyEl = $("settingsPolicySection"), storageEl = $("settingsStorageSection");
      if (!policyEl || !storageEl) return;
      const draft = Store.settingsUi.draft, { globalRule, customCount, isGlobalDefault, allAtDefault } = UI.getSettingsDraftSummary(draft);
      const gbDesc = CE.describeRule(globalRule);
      UI.syncLibrarySectionHeader();
      const presetOpts = (allowAllelic, selKey = null) => Config.RULE_PRESETS.filter(p => !p.requiresAllele || allowAllelic)
        .map(p => `<option value="${esc(p.key)}" ${selKey === p.key ? "selected" : ""}>${esc(p.label)}</option>`).join("");

      const categoriesHtml = Config.RULE_CATEGORIES.map(cat => {
        const cs = UI.getCategoryState(cat, draft, globalRule, isGlobalDefault), exp = Store.settingsUi.expandedCategories.has(cat.id), cid = esc(cat.id);
        return `<div class="category-card ${cs.isCatModified ? "is-modified" : ""}">
          <div class="flex-between"><strong>${esc(cat.name)}</strong><span class="badge ${cs.badgeCls}" data-cat-summary-badge="${cid}">${esc(cs.badgeTxt)}</span></div>
          <div class="muted-note">${esc(cat.description)}</div>
          <div class="muted-note"><strong>Antigens:</strong> ${cat.antigens.map(UI.formatAntigenHtml).join(", ")}</div>
          <div class="flex-row" style="margin-top:0.15rem;">
            <select data-cat-preset="${cid}" aria-label="Preset for ${esc(cat.name)}">
              ${cs.presetKey === "mixed" ? `<option value="mixed" selected disabled>Mixed Rules…</option>` : ""}
              ${cs.presetKey === "custom" ? `<option value="custom" selected disabled>Custom Composable Rule</option>` : ""}
              ${(!cat.isGlobalCategory && cat.requiresAllele) ? `<option value="follow_global" ${cs.presetKey === "follow_global" ? "selected" : ""}>Follow Global Dosage Rule (${esc(gbDesc)})</option>` : ""}
              ${presetOpts(cat.requiresAllele, cs.presetKey)}<option value="__reset__">↺ Reset Group to SOP Default</option>
            </select>
            <button type="button" class="btn btn-sm ${exp ? "btn-primary" : ""}" data-cat-toggle="${cid}">${exp ? "Hide Builder" : "Customize Group"}</button>
          </div>
          ${exp ? UI.buildComposableRuleBuilderHtml(cs.baseRule, "category", cat.id, cat.requiresAllele, "Applies to group:") : ""}
        </div>`;
      }).join("");

      const filterLow = Store.settingsUi.filterText.trim().toLowerCase();
      let visibleCount = 0;
      const systemsHtml = Config.SYSTEM_GROUPS.map(sys => {
        const visibleAgs = sys.antigens.filter(ag => (!Store.settingsUi.modifiedOnly || CE.getEffectiveRule(ag, draft).isModified) && (!filterLow || ag.toLowerCase().includes(filterLow) || sys.name.toLowerCase().includes(filterLow)));
        if (!visibleAgs.length) return "";
        visibleCount += visibleAgs.length;
        const isExp = Store.settingsUi.expandedSystems.has(sys.name), modCnt = sys.antigens.filter(ag => CE.getEffectiveRule(ag, draft).isModified).length;
        const sysHasAll = sys.antigens.some(CE.supportsHomozygosity), sName = esc(sys.name);
        const rowsHtml = isExp ? visibleAgs.map(ag => {
          const eff = CE.getEffectiveRule(ag, draft), allowAll = CE.supportsHomozygosity(ag), agExp = Store.settingsUi.expandedAntigens.has(ag);
          const sh = Config.ENZYME_SHADED.has(ag), pKey = CE.matchRulePresetKey(eff.rule, eff.inheritsGlobal, ag), sag = esc(ag);
          return `<div class="antigen-rule-row ${eff.isModified ? "is-modified" : ""}"><div class="antigen-rule-main">
            <div class="ag-id-cluster">
              <span class="ag-name-chip ${sh ? "enzyme" : ""}" title="${sh ? "Enzyme-sensitive antigen" : "Standard antigen"}"><span>${UI.formatAntigenHtml(ag)}</span></span>
              <div class="stack-sm" style="gap:0.1rem;">
                <div class="flex-row" style="gap:0.3rem;"><span class="badge ${eff.isModified ? "badge-blue" : "badge-neutral"}" data-ag-source-badge="${sag}">${eff.isModified ? "Custom" : eff.inheritsGlobal ? "Global" : "Default"}</span><span class="muted-note" style="font-size:11px;">${allowAll ? "Allelic" : "Non-allelic"}</span></div>
                <span class="muted-note" data-ag-summary="${sag}" style="font-size:11.5px; color:var(--text-main); font-weight:600;">${esc(CE.describeRule(eff.rule))}</span>
              </div>
            </div>
            <div class="ag-rule-controls">
              <select data-ag-preset="${sag}" aria-label="Rule preset for ${sag}">
                ${pKey === "custom" ? `<option value="custom" selected disabled>Custom Rule</option>` : ""}
                ${allowAll ? `<option value="follow_global" ${pKey === "follow_global" ? "selected" : ""}>Follow Global (${esc(gbDesc)})</option>` : ""}
                ${presetOpts(allowAll, pKey)}
              </select>
              <button type="button" class="btn btn-sm ${agExp ? "btn-primary" : ""}" data-ag-toggle="${sag}">${agExp ? "Hide Builder" : "Edit Rule"}</button>
              <button type="button" class="btn btn-sm" data-ag-reset="${sag}" title="Reset ${sag} to SOP default" ${eff.isModified ? "" : "disabled"}>↺</button>
            </div>
          </div>${agExp ? UI.buildComposableRuleBuilderHtml(eff.rule, "antigen", ag, allowAll) : ""}</div>`;
        }).join("") : "";
        return `<div class="system-group-box ${isExp ? "" : "is-collapsed"}">
          <div class="system-group-header" data-sys-toggle="${sName}" role="button" tabindex="0" aria-expanded="${isExp}" title="Click or press Enter to ${isExp ? "collapse" : "expand"} ${sName}">
            <div class="flex-row"><span class="sys-chevron">${isExp ? "▾" : "▸"}</span><span class="system-pill">${sName}</span><span class="muted-note">${sys.antigens.map(UI.formatAntigenHtml).join(", ")}</span><span class="badge badge-blue ${modCnt ? "" : "hidden"}" data-sys-custom-badge="${sName}">${modCnt} Custom</span></div>
            <div class="flex-row"><select data-sys-quick="${sName}" aria-label="Quick-set ${sName} system"><option value="" selected>Set ${sName} system…</option>${sysHasAll ? `<option value="follow_global">Follow Global (allelic antigens)</option>` : ""}${presetOpts(sysHasAll)}<option value="__reset__">↺ Reset ${sName} to Default</option></select></div>
          </div>${isExp ? `<div>${rowsHtml}</div>` : ""}</div>`;
      }).join("");

      const settingsCard = (key, title, subtitle, badgesHtml, bodyHtml) => {
        const open = Store.settingsUi.expandedSections.has(key);
        return `<div class="card ${open ? "" : "is-collapsed"}">
          <div class="card-header settings-section-header" data-settings-section="${key}" role="button" tabindex="0" aria-expanded="${open}" title="Click or press Enter to ${open ? "collapse" : "expand"} ${title}">
            <div class="card-title"><span class="sys-chevron">${open ? "▾" : "▸"}</span><span>${title}</span>${badgesHtml}</div>
            <span class="muted-note">${subtitle}</span>
          </div>
          ${open ? bodyHtml : ""}
        </div>`;
      };

      policyEl.innerHTML = `
        <div class="settings-group-heading">Clinical Policy — Antibody Exclusion &amp; Antigram Marking</div>
        <div class="settings-action-bar ${Store.settingsUi.dirty ? "is-dirty" : ""}">
          <div class="flex-row">
            <strong>Exclusion &amp; Marking Policy</strong>
            <span class="badge ${Store.settingsUi.dirty ? "badge-warn" : "badge-ok"}" data-settings-status-badge>${Store.settingsUi.dirty ? "Unsaved Changes" : "Saved &amp; Active"}</span>
            <span class="badge badge-blue" data-top-global-badge>Global: ${esc(gbDesc)}</span>
            <span class="badge ${customCount ? "badge-blue" : "badge-neutral"}" data-top-custom-badge>${customCount} Custom Override${customCount === 1 ? "" : "s"}</span>
          </div>
          <div class="flex-row">
            <button type="button" class="btn btn-danger btn-sm" id="btnResetAllSettings" ${allAtDefault ? "disabled" : ""}>Reset All to SOP Defaults</button>
            <button type="button" class="btn btn-sm" id="btnDiscardSettings" ${Store.settingsUi.dirty ? "" : "disabled"}>Discard</button>
            <button type="button" class="btn btn-primary btn-sm" id="btnSaveSettingsTab" ${Store.settingsUi.dirty ? "" : "disabled"}>Save &amp; Apply</button>
          </div>
        </div>
        ${settingsCard("exclusion", "Exclusion Criteria", "Group defaults and individual per-antigen overrides",
        `<span class="badge badge-blue" data-sec-global-badge>Global: ${esc(gbDesc)}</span><span class="badge badge-blue ${customCount ? "" : "hidden"}" data-sec-custom-badge>${customCount} Custom</span>`,
        `<div class="card-body stack-md">
            <div class="stack-sm">
              <div class="settings-subsection-header">
                <span class="settings-subsection-title">Group Exclusion Criteria</span>
                <span class="muted-note">Clauses inside a pathway use <strong>AND</strong>; additional pathways create <strong>OR</strong> alternatives.</span>
              </div>
              <div class="category-grid">${categoriesHtml}</div>
            </div>
            <hr class="settings-section-divider" />
            <div class="stack-sm">
              <div class="settings-subsection-header">
                <span class="settings-subsection-title">Per-Antigen Exclusion Criteria</span>
                <div class="flex-row">
                  <button type="button" class="btn btn-sm" id="btnExpandAllSystems">Expand All</button>
                  <button type="button" class="btn btn-sm" id="btnCollapseAllSystems">Collapse All</button>
                  <input type="text" id="settingsAgSearch" placeholder="Filter antigen or system…" value="${esc(Store.settingsUi.filterText)}" style="padding:0.35rem 0.6rem; border:1px solid var(--border-med); border-radius:var(--radius-sm); font-size:12.5px; min-width:190px;" />
                  <label class="flex-row" style="font-size:12.5px; font-weight:600; cursor:pointer;"><input type="checkbox" id="settingsModifiedOnlyChk" ${Store.settingsUi.modifiedOnly ? "checked" : ""} /><span data-modified-only-count>Modified Only (${customCount})</span></label>
                </div>
              </div>
              <div class="settings-override-callout"><strong>Precedence:</strong> Individual rules configured here override the broader <strong>Group Exclusion Criteria</strong> in the subsection above. Resetting an antigen (<strong>↺</strong>) returns it to its group or SOP default.</div>
              ${visibleCount === 0 ? `<div class="empty-state">No antigens match your current filter${Store.settingsUi.modifiedOnly ? " (0 modified overrides)" : ""}.</div>` : `<div>${systemsHtml}</div>`}
            </div>
          </div>`)}
        ${settingsCard("marking", "Antigram Zygosity Marking Behavior", "Controls blue / and X zygosity overlays on non-reacting cells",
          `<span class="badge badge-neutral">${draft.stopMarkingWhenExcluded ? "Stop When Excluded" : "Mark All Negative"}</span>`,
          `<div class="card-body"><div class="marking-grid">
            <label class="radio-card" style="background:#ffffff;"><input type="radio" name="setTabMarking" value="stop" ${draft.stopMarkingWhenExcluded ? "checked" : ""} />
              <div><strong>Stop Marking Once Excluded</strong><div class="muted-note">Once an antibody meets its exclusion criteria, subsequent negative cells in that column are left unmarked.</div></div>
            </label>
            <label class="radio-card" style="background:#ffffff;"><input type="radio" name="setTabMarking" value="all" ${!draft.stopMarkingWhenExcluded ? "checked" : ""} />
              <div><strong>Mark All Negative Cells</strong><div class="muted-note">Displays / and X zygosity marks on every non-reacting cell across the entire antigram.</div></div>
            </label>
          </div></div>`)}`;

      const savedAllDefault = Storage.areSettingsEqual(Store.settings, Config.buildDefaultSettings());
      storageEl.innerHTML = `
        <div class="settings-group-heading">System &amp; Storage</div>
        ${settingsCard("cache", "Browser Storage &amp; Cache", "Reset local browser storage and restore factory defaults",
        `<span class="badge badge-neutral">${Store.library.length} Library Lot${Store.library.length === 1 ? "" : "s"} &bull; ${savedAllDefault ? "SOP Defaults" : "Custom Policy"}</span>`,
        `<div class="card-body"><div class="settings-cache-row">
            <div class="muted-note">Clears all saved custom exclusion settings and custom/edited Antigram Library lots stored in this browser, reloads all CSV lots from antigram_library/, and resets the active case.</div>
            <button type="button" class="btn btn-danger" id="btnClearCache">Clear Cache</button>
          </div></div>`)}`;
    },

    /* Modals, Tabs & Toasts */
    getFocusableModalElements(modalEl) {
      if (!modalEl) return [];
      return $$('button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])', modalEl).filter(el => !el.disabled && !el.classList?.contains("hidden"));
    },
    openModal(id) {
      const backdrop = $(id); if (!backdrop) return;
      const active = document.activeElement;
      if (active && !backdrop.contains(active)) Store.ui.modalReturnFocus.set(id, active);
      backdrop.classList.add("open");
      const dialog = backdrop.querySelector(".modal") || backdrop;
      const target = UI.getFocusableModalElements(dialog.querySelector(".modal-body"))[0] || UI.getFocusableModalElements(dialog.querySelector(".modal-footer"))[0] || UI.getFocusableModalElements(dialog)[0];
      if (target) target.focus();
      else { dialog.setAttribute("tabindex", "-1"); dialog.focus(); }
    },
    closeModal(id) {
      $(id)?.classList.remove("open");
      const ret = Store.ui.modalReturnFocus.get(id); Store.ui.modalReturnFocus.delete(id);
      if (ret?.isConnected) ret.focus();
    },
    openConfirm(title, message, onProceed, opts = {}) {
      $("confirmTitle").textContent = title; $("confirmMessage").textContent = message;
      const okBtn = $("btnConfirmProceed"); okBtn.textContent = opts.confirmText || "Confirm"; okBtn.className = `btn ${opts.confirmClass || "btn-danger"}`;
      $("btnConfirmCancel").textContent = opts.cancelText || "Cancel";
      Store.ui.confirmCallback = onProceed; Store.ui.confirmCancelCallback = opts.onCancel || null;
      UI.openModal("confirmModal");
    },
    showToast(msg, type = "info") {
      const c = $("toastContainer"); if (!c) return;
      const key = `${type}::${String(msg ?? "")}`;
      const existing = [...c.children].find(ch => ch._toastKey === key);
      if (existing) {
        if (existing._toastTimer !== null) clearTimeout(existing._toastTimer);
        c.appendChild(existing);
        existing._toastTimer = setTimeout(existing._dismissToast, 3600);
        return;
      }
      while (c.children.length >= 3) { const old = c.firstElementChild; if (!old) break; old._dismissToast ? old._dismissToast() : old.remove(); }
      const el = document.createElement("div"); el.className = `toast ${type}`; el.setAttribute("role", type === "err" ? "alert" : "status");
      const span = document.createElement("span"); span.className = "toast-msg"; span.textContent = msg;
      const btn = document.createElement("button"); btn.type = "button"; btn.className = "toast-close"; btn.setAttribute("aria-label", "Dismiss notification"); btn.textContent = "✕";
      const dismiss = () => { if (el._toastTimer !== null) { clearTimeout(el._toastTimer); el._toastTimer = null; } el.remove(); };
      el._toastKey = key; el._dismissToast = dismiss; btn.addEventListener("click", dismiss);
      el.appendChild(span); el.appendChild(btn); c.appendChild(el);
      el._toastTimer = setTimeout(dismiss, 3600);
    },
    switchTab(tabName) {
      UI.hideFieldErrorPopover(true);
      const prev = Store.ui.activeTab || "type-screen";
      if (prev !== tabName) Store.ui.tabScrollY[prev] = window.scrollY;
      Store.ui.activeTab = tabName;
      $$(".nav-tab").forEach(t => t.classList.toggle("active", t.dataset.tab === tabName));
      $$(".tab-view").forEach(v => v.classList.toggle("active", v.id === `tab-${tabName}`));
      document.documentElement.classList.toggle("has-persistent-summary-bar", tabName !== "type-screen" && tabName !== "settings");
      if (tabName === "settings") {
        if (!Store.settingsUi.dirty) Store.settingsUi.draft = Utils.deepClone(Store.settings);
        UI.renderSettingsTab();
        UI.renderLibraryTable();
      }
      if (prev !== tabName) window.scrollTo(0, Store.ui.tabScrollY[tabName] || 0);
      UI.updateSummaryBarActionLabel(); UI.syncStickySummaryVisibility();
    },
    getExistingSelectedCellIds(lot, scMethod) {
      const ids = new Set();
      (Store.caseState.selectedCells || []).forEach(sc => {
        if (((sc.lotId && sc.lotId === lot.id) || (sc.lotNumber && sc.lotNumber === lot.lotNumber)) && sc.method === scMethod) {
          (sc.cells || []).forEach(c => ids.add(String(c.cellId)));
        }
      });
      return ids;
    },
    syncSelectedCellsPickerState() {
      const chks = $$(".sc-cell-chk", $("scCellPicker"));
      let checked = 0;
      chks.forEach(chk => {
        if (chk.checked) checked++;
        chk.closest("tr")?.classList.toggle("sc-row-selected", chk.checked);
      });
      const badge = $("scSelectedCount");
      if (badge) {
        badge.classList.toggle("hidden", chks.length === 0);
        badge.textContent = `${checked} of ${chks.length} selected`;
      }
    },
    populateSelectedCellsPicker() {
      const lot = Store.library.find(l => l.id === $("scLotSelect").value), picker = $("scCellPicker");
      if ($("scExpiryBadge")) $("scExpiryBadge").innerHTML = lot ? UI.expBadgeHtml(lot.expDate) : "";
      if (!lot) { picker.innerHTML = ""; UI.syncSelectedCellsPickerState(); return; }
      const added = UI.getExistingSelectedCellIds(lot, $("scMethodSelect").value);
      const ags = lot.antigens?.length ? lot.antigens : [...Config.STANDARD_ANTIGENS];
      const res = Actions.getLastInvestigationResult();
      const showContext = Boolean(res?.hasAnyTested && (res.suspected.length || res.remainingCros.length));
      const suspectedSet = new Set(res?.suspected || []), croSet = new Set(res?.remainingCros || []);

      const contextHtml = showContext ? (() => {
        const abHtml = res.suspected.map(ag => {
          const r = res.ro3[ag];
          return `${UI.formatAntiHtml(ag)}${r ? ` <span class="muted-note">(${r.allPos.length}/3+, ${r.allNeg.length}/3−)</span>` : ""}`;
        }).join(", ");
        const croHtml = res.remainingCros.map(ag => {
          const rem = CE.getRemainingExclusionInfo(res.states[ag]);
          return `${UI.formatAntiHtml(ag)}${rem.short ? ` <span class="muted-note">(${esc(rem.short)})</span>` : ""}`;
        }).join(", ");
        return `<div class="sc-picker-context">
          <div class="flex-row">
            ${abHtml ? `<span><span class="sc-need-tag sc-need-ab">Ab</span> <strong>Suspected:</strong> ${abHtml}</span>` : ""}
            ${croHtml ? `<span><span class="sc-need-tag sc-need-cro">CRO</span> <strong>Remaining CROs:</strong> ${croHtml}</span>` : ""}
          </div>
          <span class="muted-note">Click any row to toggle &bull; Outlined <strong>+</strong> = homozygous for CRO</span>
        </div>`;
      })() : `<div class="muted-note">Click any donor row to select or deselect cells &bull; Shaded columns = enzyme-sensitive</div>`;

      const topMarkRow = showContext ? `<tr class="row-top-marks"><th colspan="3" class="row-label-right">Needs:</th>${ags.map(ag => {
        if (suspectedSet.has(ag)) {
          const r = res.ro3[ag], tip = r ? `Suspected Anti-${ag} (Ro3: ${r.allPos.length}/3 pos, ${r.allNeg.length}/3 neg)` : `Suspected Anti-${ag}`;
          return `<th class="sc-col-ab" title="${esc(tip)}"><span class="sc-need-tag sc-need-ab">Ab</span></th>`;
        }
        if (croSet.has(ag)) {
          const rem = CE.getRemainingExclusionInfo(res.states[ag]);
          return `<th class="sc-col-cro" title="${esc(`Remaining CRO: Anti-${ag}${rem.full ? ` — still needs ${rem.full}` : ""}`)}"><span class="sc-need-tag sc-need-cro">${esc(rem.short || "CRO")}</span></th>`;
        }
        const st = res.states[ag];
        if (st?.excluded) return `<th class="sc-col-done" title="Already ruled out">X</th>`;
        if (st?.ruleObj?.lowFreq) return `<th title="Low-frequency antigen">■</th>`;
        return "<th></th>";
      }).join("")}</tr>` : "";

      const agColCls = ag => suspectedSet.has(ag) ? "sc-col-ab" : croSet.has(ag) ? "sc-col-cro" : "";
      const agHeads = ags.map(ag => `<th class="${Config.ENZYME_SHADED.has(ag) ? "enzyme-col" : ""} ${agColCls(ag)}">${UI.formatAntigenHtml(ag)}</th>`).join("");
      const bodyRows = lot.cells.map(c => {
        const isAdded = added.has(String(c.cellId)), checked = !isAdded;
        const agTds = ags.map(ag => {
          const rawVal = c.antigens?.[ag] ?? "/", colCls = agColCls(ag);
          const isHomoCro = croSet.has(ag) && CE.supportsHomozygosity(ag) && CE.determineZygosity(c, ag) === "X";
          const titleAttr = isHomoCro ? ` title="${esc(`Homozygous (X) for Remaining CRO ${ag}`)}"` : "";
          return `<td class="ag-cell ${Config.ENZYME_SHADED.has(ag) ? "enzyme-col" : ""} ${colCls} ${isHomoCro ? "sc-homo-hit" : ""}"${titleAttr}>${esc(rawVal)}</td>`;
        }).join("");
        return `<tr class="${checked ? "sc-row-selected" : ""} ${isAdded ? "sc-row-added" : ""}" data-sc-pick-row="${esc(c.cellId)}">
          <td class="col-cell"><label class="sc-pick-cell"><input type="checkbox" class="sc-cell-chk" value="${esc(c.cellId)}" ${checked ? "checked" : ""} /><span>${esc(c.cellId)}</span>${isAdded ? `<span class="sc-added-tag" title="Already added for this lot and method">added</span>` : ""}</label></td>
          <td class="col-rh">${c.rh ? UI.formatRhHtml(c.rh) : "—"}</td>
          <td class="col-donor">${esc(c.donor || "—")}</td>
          ${agTds}
        </tr>`;
      }).join("");

      picker.innerHTML = `${contextHtml}
        <div class="antigram-scroll antigram-scroll-framed">
          <table class="antigram sc-picker-table">
            <thead>
              <tr class="row-systems"><th colspan="3" class="meta-head">Cell Info</th>${UI.buildSystemHeaderCells(ags)}</tr>
              ${topMarkRow}
              <tr class="row-antigens"><th class="col-cell">Cell</th><th class="col-rh">Rh-hr</th><th class="col-donor">Donor #</th>${agHeads}</tr>
            </thead>
            <tbody>${bodyRows}</tbody>
          </table>
        </div>`;
      UI.syncSelectedCellsPickerState();
    },
    populateSelectedCellsLotDropdown() {
      const reqConc = Utils.getRequiredConcentration($("scMethodSelect").value), sel = $("scLotSelect"), btn = $("btnConfirmAddSelected");
      $("scConcBadge").textContent = `${reqConc} Selected Cells`;
      const matching = Store.library.filter(l => l.type === "Selected Cells" && l.concentration === reqConc);
      if (matching.length === 0) {
        sel.innerHTML = `<option value="" disabled selected>No ${reqConc} Selected Cells lots in Library</option>`;
        if ($("scExpiryBadge")) $("scExpiryBadge").innerHTML = "";
        $("scCellPicker").innerHTML = `<div class="muted-note">Add a <strong>${reqConc} Selected Cells</strong> lot in <strong>Settings → Antigram Library</strong> first.</div>`;
        UI.syncSelectedCellsPickerState();
        btn.disabled = true;
      } else {
        sel.innerHTML = matching.map(l => UI.lotOptionHtml(l)).join("");
        btn.disabled = false; UI.populateSelectedCellsPicker();
      }
    },
  };

  Object.assign(TM, { UI });
})(window.TM = window.TM || {});
