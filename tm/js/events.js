(function (TM) {
  "use strict";

  const {
    $, $$, hasOwn, isPlainObj, addIssue,
    Config, Utils, CE, Storage, Store, Actions,
    bootState, UI,
  } = TM;

  const toggleSet = (set, key) => { set.has(key) ? set.delete(key) : set.add(key); };
  const showSaveToast = (saved, okMsg, warnMsg) => UI.showToast(saved ? okMsg : warnMsg, saved ? "ok" : "warn");
  const confirmDanger = (title, msg, confirmText, onProceed, onCancel = null) =>
    UI.openConfirm(title, msg, onProceed, { confirmText, confirmClass: "btn-danger", onCancel });
  const confirmIf = (cond, title, msg, confirmText, onProceed, onCancel = null) =>
    cond ? confirmDanger(title, msg, confirmText, onProceed, onCancel) : onProceed();
  const clearAction = (hasData, title, msg, confirmText, clearFn, toastMsg, full = false) => {
    if (!hasData) return;
    confirmDanger(title, msg, confirmText, () => {
      clearFn();
      full ? UI.renderAll(true) : UI.render({ syncActive: true });
      UI.showToast(toastMsg, "info");
    });
  };
  const syncDirty = () => { Store.settingsUi.dirty = !Storage.areSettingsEqual(Store.settings, Store.settingsUi.draft); };
  const setFollowGlobal = ag => {
    const def = CE.getDefaultRuleForAntigen(ag, Store.settingsUi.draft);
    if (def.inheritsGlobal) delete Store.settingsUi.draft.antigenOverrides[ag];
    else Store.settingsUi.draft.antigenOverrides[ag] = { inheritGlobal: true };
  };
  const cellRowHasData = c => Boolean(
    String(c?.rh || "").trim() || String(c?.donor || "").trim()
    || Object.values(c?.antigens || {}).some(v => { const s = String(v ?? "").trim(); return s !== "" && s !== "0"; })
  );
  const bindFileReader = (el, onLoad) => el?.addEventListener("change", e => {
    const f = e.target.files[0]; if (!f) return;
    const r = new FileReader();
    r.onload = () => onLoad(String(r.result || ""), f.name);
    r.onerror = () => UI.showToast(`Failed to read file "${f.name}".`, "err");
    r.readAsText(f); e.target.value = "";
  });
  const stampPrint = () => {
    Store.ui.printTimestamp = new Date().toLocaleString();
    UI.renderAll(true);
    const el = $("printTimestamp"); if (el) el.textContent = Store.ui.printTimestamp;
  };
  const captureRxnTarget = (el) => ({ scope: el.dataset.scope, rowType: el.dataset.rowType, cellId: el.dataset.cellId, phase: el.dataset.phase });
  const findLiveRxn = (t) => {
    if (!t) return null;
    const root = $(`tab-${Store.ui.activeTab}`) || document;
    return $$(".rxn-input", root).find(el =>
      el.dataset.scope === t.scope
      && el.dataset.rowType === t.rowType
      && el.dataset.cellId === t.cellId
      && el.dataset.phase === t.phase) || null;
  };
  const edgeOk = (el, isLeft) => {
    const s = el.selectionStart ?? 0, en = el.selectionEnd ?? 0, len = el.value?.length || 0;
    return (s === 0 && en === len) || (isLeft ? s === 0 : en === len);
  };

  function handleMethodChange(role, nextMethod) {
    const isPanel = role === "panel", label = isPanel ? "Antibody Panel" : "Antibody Screen";
    const prev = Store.caseState[`${role}Method`]; if (prev === nextMethod) return;
    const drop = Actions.willMethodChangeDropReactions(role, nextMethod);
    const apply = () => { isPanel ? Actions.setPanelMethod(nextMethod) : Actions.setScreenMethod(nextMethod); UI.render({ syncActive: true }); };
    const msg = drop.scope === "all"
      ? `Switching ${label} from ${prev} to ${nextMethod} changes the required cell concentration and will permanently clear all entered ${label}${isPanel ? " and Autocontrol" : ""} reactions. Continue?`
      : `Switching ${label} from ${prev} to ${nextMethod} will permanently clear entered reactions in removed phase(s): ${drop.droppedPhases.join(", ")}. Continue?`;
    confirmIf(drop.willDrop, `Switch ${label} Method?`, msg, "Switch & Clear", apply, () => UI.render({ syncActive: true }));
  }

  function handleLotChange(role, nextLotId) {
    const isPanel = role === "panel", label = isPanel ? "Panel" : "Screen";
    if (Store.caseState[`${role}LotId`] === nextLotId) return;
    const nextLot = Store.library.find(l => l.id === nextLotId) || null;
    const hasRxns = isPanel ? Actions.hasPanelReactions() : Actions.hasScreenReactions();
    const isExp = Boolean(nextLot && Utils.isExpiredDate(nextLot.expDate));
    const apply = () => { isPanel ? Actions.setPanelLot(nextLotId) : Actions.setScreenLot(nextLotId); UI.render({ syncActive: true }); };
    const revert = () => UI.render({ syncActive: true });
    if (hasRxns && isExp) {
      confirmDanger(`Use Expired ${label} Lot & Clear Reactions?`,
        `${nextLot.name} (Lot ${nextLot.lotNumber}) expired on ${nextLot.expDate} and should not be used for routine clinical testing.\n\nSwitching lots will also permanently clear all entered ${label} reactions. Proceed anyway?`,
        "Use Expired & Clear", apply, revert);
    } else if (hasRxns) {
      confirmDanger(`Change ${label} Lot & Clear Reactions?`,
        `You have ${label.toLowerCase()} reactions entered for the current lot. Switching to ${nextLot ? `Lot ${nextLot.lotNumber}` : "no lot"} will permanently clear those reactions. Continue?`,
        "Switch & Clear", apply, revert);
    } else if (isExp) {
      confirmDanger(`Use Expired ${label} Lot?`,
        `${nextLot.name} (Lot ${nextLot.lotNumber}) expired on ${nextLot.expDate}. Expired reagents must not be used for routine clinical testing unless authorized for training or review. Proceed with this expired lot?`,
        "Use Expired Lot", apply, revert);
    } else apply();
  }

  function handleXmMethodChange(nextMethod) {
    const prev = Store.caseState.crossmatch?.method || "LISS"; if (prev === nextMethod) return;
    const drop = Actions.willXmMethodChangeDropReactions(nextMethod);
    const apply = () => { Actions.setCrossmatchMethod(nextMethod); UI.render({ syncActive: true }); UI.showToast(`Switched crossmatch method to ${nextMethod}.`, "info"); };
    confirmIf(drop.willDrop, "Switch Crossmatch Method?",
      `Switching from ${prev} to ${nextMethod} will permanently clear entered crossmatch reactions in removed phase(s): ${drop.droppedPhases.join(", ")}. Continue?`,
      "Switch & Clear Phases", apply, () => UI.render({ syncActive: true }));
  }

  function confirmRemoveDonor(unitId) {
    const s = Actions.getDonorUnitDataSummary(unitId); if (!s.exists) return;
    const doRem = () => { Actions.removeDonorUnit(unitId); UI.render({ syncActive: true }); UI.showToast("Removed donor unit.", "info"); };
    const label = s.unit.unitNumber.trim() || "this donor unit", parts = [];
    if (s.hasXm) parts.push("Crossmatch reactions");
    if (s.hasPheno) parts.push(`Red Cell Phenotyping results (${s.phenoAntigens.map(a => `Anti-${a}`).join(", ")})`);
    const msg = parts.length
      ? `${label} has ${parts.join(" and ")}. Removing it will permanently delete this donor unit from both Crossmatch and Red Cell Phenotyping.`
      : `Removing donor unit ${label} will permanently delete it from both Crossmatch and Red Cell Phenotyping.`;
    confirmIf(s.hasAnyData, "Remove Donor Unit?", msg, "Remove Donor", doRem);
  }

  function resizeEdCells(target, onCancelRevert = null) {
    const draft = Store.libraryUi.editorDraft; if (!draft) return;
    const count = Math.max(1, Math.min(30, Number(target) || 1));
    const apply = () => {
      while (draft.cells.length < count) {
        draft.cells.push({ cellId: String(draft.cells.length + 1), rh: "", donor: "", antigens: Object.fromEntries(draft.antigens.map(ag => [ag, "0"])) });
      }
      if (draft.cells.length > count) draft.cells.length = count;
      Store.libraryUi.editorDirty = true; UI.render({ syncActive: true });
    };
    const pop = count < draft.cells.length ? draft.cells.slice(count).filter(cellRowHasData).length : 0;
    confirmIf(pop > 0, "Remove Antigram Row(s)?",
      `Reducing the cell count from ${draft.cells.length} to ${count} will permanently discard entered donor/antigen data in ${pop} row(s). Continue?`,
      "Discard Row(s)", apply, () => { onCancelRevert?.(); UI.render({ syncActive: true }); });
  }

  function importCaseJsonText(text) {
    try {
      const parsed = JSON.parse(text);
      if (!isPlainObj(parsed?.caseState) || !isPlainObj(parsed.caseState.patient)) throw new Error("Invalid case JSON format.");
      const run = () => {
        try { if (Store.ui.activeTab === "settings") UI.switchTab("type-screen"); Actions.importCasePayload(parsed); }
        catch (err) { UI.showToast(`Case import failed: ${err.message}`, "err"); }
      };
      confirmIf(Actions.hasUnsavedCaseData(), "Replace Current Case With Imported JSON?",
        "You have active case data entered. Importing this case file will replace all current patient details, ABO/Rh typing, reactions, Selected Cells, phenotypes, crossmatch units, and DAT results.",
        "Replace & Import", run);
    } catch (err) { UI.showToast(`Case import failed: ${err.message}`, "err"); }
  }

  function addPhenoBatch(list, emptyMsg, okMsgFn) {
    const res = Actions.getLastInvestigationResult(), toAdd = list.filter(ag => !res.phenoDisplayAntigens.includes(ag));
    if (!toAdd.length) { UI.showToast(emptyMsg, "info"); return; }
    toAdd.forEach(Actions.ensurePhenotypeCard); UI.render(); UI.showToast(okMsgFn(toAdd), "ok");
  }

  function cycleEditorCell(td) {
    const draft = Store.libraryUi.editorDraft; if (!draft) return;
    const r = Number(td.dataset.row), ag = td.dataset.ag, cur = draft.cells[r]?.antigens?.[ag] ?? "0";
    draft.cells[r].antigens[ag] = cur === "0" ? "+" : cur === "+" ? "/" : "0";
    Store.libraryUi.editorDirty = true; UI.render();
  }

  const EMPTY_PILL_MSGS = {
    tsQuickGradePills: "Click a reaction cell in ABO/Rh Typing, Weak D, or Antibody Screen first.",
    quickGradePills: "Click a reaction cell in Antibody Panel, AC, Selected Cells, or Phenotyping first.",
    xmQuickGradePills: "Click a crossmatch reaction cell first.",
    datQuickGradePills: "Click a Polyspecific or Differential DAT reaction cell first.",
  };

  /* DECLARATIVE ACTION HANDLERS */
  const ACT = {
    jumpPatient: () => UI.jumpToPatientDemographics(),
    toggleStickyVal: () => UI.setStickyValidationExpanded(!Store.ui.stickyValidationOpen),
    toggleVal: () => { Store.ui.validationOpen = !Store.ui.validationOpen; UI.render(); },
    goTab: (el) => UI.switchTab(el.dataset.tab),
    goPheno: () => {
      UI.switchTab("investigation");
      window.requestAnimationFrame(() => $("phenotypeContainer")?.scrollIntoView({ behavior: "smooth", block: "center" }));
    },
    print: () => { stampPrint(); window.print(); },
    exportCsv: () => {
      const ok = Storage.exportInvestigationCsv(Store.caseState, Actions.getLastInvestigationResult(), Store.settings);
      UI.showToast(ok ? "Exported Transfusion Medicine worksheet to CSV."
        : "Enter Type & Screen, Crossmatch, or DAT data or select a Screen/Panel lot before exporting CSV.", ok ? "ok" : "err");
    },
    exportJson: () => {
      Storage.exportInvestigationJson(Store.caseState, Actions.getLastInvestigationResult(), Store.settings);
      Store.ui.caseExported = true; UI.render(); UI.showToast("Exported case + lot snapshots to JSON.", "ok");
    },
    importCase: () => $("fileImportCase")?.click(),
    clearCase: () => {
      if (!Actions.hasUnsavedCaseData()) { UI.showToast("Case is already empty.", "info"); return; }
      clearAction(true, "Clear Current Case?",
        "Clear all patient details, ABO/Rh & Weak D typing, Screen/Panel/AC reactions, Selected Cells, phenotypes, crossmatch units, and DAT results?",
        "Clear Case", Actions.clearCase, "Case cleared.", true);
    },
    clearAbo: () => clearAction(CE.hasAnyAboRhEntry(Store.caseState.aboRhTyping), "Clear ABO/Rh & Weak D Reactions?",
      "This will permanently clear all entered Forward, Reverse, Rh (D), and Weak D reactions.",
      "Clear ABO/Rh", Actions.clearAboRhTyping, "Cleared ABO/Rh & Weak D reactions."),
    clearScreen: () => clearAction(Actions.hasScreenReactions(), "Clear Antibody Screen Reactions?",
      "This will permanently clear all entered Antibody Screen cell reactions.",
      "Clear Screen", Actions.clearScreenReactions, "Cleared Screen reactions."),
    clearPanel: () => clearAction(Actions.hasPanelReactions(), "Clear Antibody Panel Reactions?",
      "This will permanently clear all entered Antibody Panel and Autocontrol reactions (and reset any selected antibody combination).",
      "Clear Panel", Actions.clearPanelReactions, "Cleared Panel & Autocontrol reactions."),
    clearXm: () => clearAction(Actions.hasCrossmatchReactions(), "Clear Crossmatch Reactions?",
      "This will permanently clear all entered crossmatch reactions across all donor units (donor units and phenotyping results will be kept).",
      "Clear XM Reactions", Actions.clearCrossmatchReactions, "Cleared crossmatch reactions."),
    clearDat: () => clearAction(CE.hasAnyDatEntry(Store.caseState.dat), "Clear DAT & Differential DAT Reactions?",
      "This will permanently clear all entered Polyspecific, Saline Control, Anti-IgG, and Anti-C3 DAT results.",
      "Clear DAT", Actions.clearDat, "Cleared DAT & Differential DAT reactions."),
    toggleTsAg: () => { Store.ui.showTsScreenAntigram = !Store.ui.showTsScreenAntigram; UI.render(); },
    toggleInvAg: () => { Store.ui.showNegInvScreenAntigram = !Store.ui.showNegInvScreenAntigram; UI.render(); },
    quickGrade: (el) => {
      const tabEl = $(`tab-${Store.ui.activeTab}`), barId = el.closest(".grade-pills")?.id;
      const live = findLiveRxn(Store.ui.activeReactionTarget);
      if (!live || !tabEl?.contains(live)) { UI.showToast(EMPTY_PILL_MSGS[barId] || "Click a reaction cell first.", "info"); return; }
      const { scope, rowType, cellId, phase } = Store.ui.activeReactionTarget, grade = el.dataset.grade;
      Actions.setReactionValue(scope, rowType, cellId, phase, grade);
      const list = scope === "abo" ? $$('.rxn-input[data-scope="abo"]', tabEl)
        : scope === "weakd" ? $$('.rxn-input[data-scope="weakd"]', tabEl)
        : $$(".rxn-input", tabEl).filter(n => n.dataset.scope === scope && n.dataset.phase === phase);
      const nextTarget = list[list.indexOf(live) + 1] ? captureRxnTarget(list[list.indexOf(live) + 1]) : Store.ui.activeReactionTarget;
      Store.ui.activeReactionTarget = nextTarget;
      UI.render({ syncActive: true });
      const focused = findLiveRxn(nextTarget);
      if (focused) { focused.focus({ preventScroll: true }); focused.setSelectionRange?.(focused.value.length, focused.value.length); }
    },
    openScModal: () => { UI.renderSelectedCellsModal(true); UI.openModal("selectedCellsModal"); },
    scAll: () => { const { m, lot } = UI.ensureScModalState(); if (lot) m.checkedIds = new Set(lot.cells.map(c => String(c.cellId))); UI.renderSelectedCellsModal(); },
    scNone: () => { const { m } = UI.ensureScModalState(); m.checkedIds.clear(); UI.renderSelectedCellsModal(); },
    scRowToggle: (el, e) => { if (e.target.closest("input, label")) return; const { m } = UI.ensureScModalState(); toggleSet(m.checkedIds, el.dataset.id); UI.renderSelectedCellsModal(); },
    removeSc: (el) => {
      const scId = el.dataset.id, blk = (Store.caseState.selectedCells || []).find(s => s.id === scId);
      const label = blk ? `${blk.name} (Lot ${blk.lotNumber})` : "this Selected Cells block";
      confirmIf(Actions.hasSelectedBlockReactions(scId), "Remove Selected Cells Block?",
        `${label} has entered reaction results. Removing it will permanently delete those reactions from the investigation.`, "Remove Block",
        () => { Actions.removeSelectedCellsBlock(scId); UI.render(); UI.showToast("Removed Selected Cells block.", "info"); });
    },
    selectCombo: (el) => { Actions.selectAntibodyCombo((el.dataset.combo || "").split(",").map(s => s.trim()).filter(Boolean), Number(el.dataset.idx) || 0); UI.render(); },
    addPheno: () => { const ag = $("addPhenoSelect")?.value; if (ag) addPhenoBatch([ag], `Anti-${ag} phenotyping card is already displayed.`, () => `Added Anti-${ag} phenotyping card.`); },
    addSuspPhenos: () => addPhenoBatch(Actions.getLastInvestigationResult().suspected, "All Suspected Antibodies already have phenotyping cards.", a => `Added ${a.length} Suspected Antibody phenotyping card(s): ${a.join(", ")}.`),
    addCroPhenos: () => addPhenoBatch(Actions.getLastInvestigationResult().remainingCros, "All Remaining CROs already have phenotyping cards.", a => `Added ${a.length} Remaining CRO phenotyping card(s): ${a.join(", ")}.`),
    addLtPhenos: () => addPhenoBatch(Config.LONG_TERM_PHENOTYPE_ANTIGENS, "All Long-Term Transfusion Therapy antigens are already displayed.", a => `Added ${a.length} Long-Term Transfusion Therapy phenotyping card(s).`),
    removeAllPhenos: () => {
      if (!Actions.getLastInvestigationResult().phenoDisplayAntigens.length) return;
      confirmIf(Actions.hasAnyPhenotypeData(), "Remove All Phenotyping Cards?",
        "This will remove all Red Cell Phenotyping cards and clear their entered reagent, control, patient, and donor results.", "Remove All",
        () => { Actions.removeAllPhenotypeCards(Actions.getLastInvestigationResult().suspected); UI.render(); UI.showToast("Removed all Red Cell Phenotyping cards.", "info"); });
    },
    delPheno: (el) => {
      const ag = el.dataset.ag;
      confirmIf(Actions.hasPhenotypeCardData(ag), `Remove Anti-${ag} Phenotyping Card?`,
        `The Anti-${ag} card contains entered reagent, control, patient, or donor phenotyping data. Removing it will permanently clear these entries.`, "Remove Card",
        () => { Actions.removePhenotypeCard(ag, Actions.getLastInvestigationResult().suspected); UI.render(); UI.showToast(`Removed Anti-${ag} phenotyping card.`, "info"); });
    },
    phenoAddDonor: (el) => {
      const u = Actions.addDonorUnit(); UI.render();
      const card = document.querySelector(`[data-pheno-card="${CSS.escape(el.dataset.ag)}"]`);
      card?.querySelector(`[data-focus-key="pheno:${CSS.escape(el.dataset.ag)}:donor:${CSS.escape(u.id)}:unitNumber"]`)?.focus();
    },
    addDonor: () => { Actions.addDonorUnit(); UI.render(); },
    removeDonor: (el) => confirmRemoveDonor(el.dataset.id),
    setXmMethod: (el) => handleXmMethodChange(el.dataset.method),
    saveSettings: () => {
      const s = Actions.saveSettingsDraft(); UI.render({ syncActive: true });
      showSaveToast(s, "Exclusion & marking settings saved and applied.", "Applied settings for this session, but browser storage save failed (quota or storage blocked).");
    },
    discardSettings: () => { Actions.discardSettingsDraft(); UI.render({ syncActive: true }); UI.showToast("Discarded unsaved settings changes.", "info"); },
    resetSettings: () => { Actions.resetSettingsDraftToDefaults(); UI.render({ syncActive: true }); UI.showToast("Staged SOP defaults — click Save & Apply to confirm.", "info"); },
    clearCache: () => confirmDanger("Clear Browser Cache?",
      "This will erase all saved custom exclusion settings and custom/edited Antigram Library lots in this browser, reload all CSV lots from antigram_library/, and reset the current case.",
      "Clear Cache", () => Actions.clearAllCache()),
    toggleSec: (el, e) => { if (!e.target.closest("button, input, select")) { toggleSet(Store.settingsUi.expandedSections, el.dataset.sec); UI.render(); } },
    toggleSys: (el, e) => { if (!e.target.closest("button, input, select")) { toggleSet(Store.settingsUi.expandedSystems, el.dataset.sys); UI.render(); } },
    toggleCat: (el) => { toggleSet(Store.settingsUi.expandedCategories, el.dataset.id); UI.render(); },
    toggleAg: (el) => { toggleSet(Store.settingsUi.expandedAntigens, el.dataset.ag); UI.render(); },
    resetAg: (el) => { delete Store.settingsUi.draft.antigenOverrides[el.dataset.ag]; syncDirty(); UI.render(); },
    expandAllSys: () => { Config.SYSTEM_GROUPS.forEach(s => { Store.settingsUi.expandedSystems.add(s.name); }); UI.render(); },
    collapseAllSys: () => { Store.settingsUi.expandedSystems.clear(); UI.render(); },
    rb: (el) => {
      const { rb: action, scope: st, key: sk, pw, cl } = el.dataset, rule = UI.getOrMaterializeDraftRule(st, sk); if (!rule) return;
      const defType = (st === "category" ? Boolean(Config.RULE_CATEGORIES.find(c => c.id === sk)?.requiresAllele) : CE.supportsHomozygosity(sk)) ? "hetero" : "any";
      const pi = Number(pw), ci = Number(cl);
      if (action === "add-clause" && rule.pathways[pi]) rule.pathways[pi].push({ count: 1, type: defType });
      else if (action === "remove-clause" && rule.pathways[pi]?.length > 1) rule.pathways[pi].splice(ci, 1);
      else if (action === "add-pathway") rule.pathways.push([{ count: 1, type: defType }]);
      else if (action === "remove-pathway" && rule.pathways.length > 1) rule.pathways.splice(pi, 1);
      UI.applyDraftRule(st, sk, rule); UI.render();
    },
    libSort: (el) => {
      const k = el.dataset.key, cur = Store.libraryUi.libSort;
      Store.libraryUi.libSort = cur.key === k ? { key: k, dir: cur.dir === "asc" ? "desc" : "asc" } : { key: k, dir: "asc" };
      UI.render();
    },
    newLot: () => UI.openNewLotEditor(),
    importLot: () => $("fileImportLot")?.click(),
    reloadLib: async () => {
      const { addedCount, totalExternal, saved } = await Actions.reloadExternalLibraryLots();
      if (!totalExternal) { UI.showToast("No antigram CSVs found in antigram_library/ (check manifest.json or library_bundle.js).", "warn"); return; }
      if (!addedCount) { UI.showToast(`All ${totalExternal} lot(s) from antigram_library/ are already in your library.`, "info"); return; }
      UI.render(); showSaveToast(saved, `Imported ${addedCount} missing lot(s) from antigram_library/.`, `Imported ${addedCount} lot(s) in memory, but browser storage save failed.`);
    },
    resetLibFilters: () => { Object.assign(Store.libraryUi, { search: "", typeFilter: "ALL", concFilter: "ALL" }); UI.render({ syncActive: true }); },
    toggleLot: (el, e) => {
      if (!e.target.closest("button, input, select") && Store.libraryUi.editingLotId !== el.dataset.id) { toggleSet(Store.libraryUi.expandedLotIds, el.dataset.id); UI.render(); }
    },
    libEdit: (el) => {
      const lot = Store.library.find(l => l.id === el.dataset.id); if (!lot) return;
      if (Store.libraryUi.editingLotId === lot.id) UI.guardUnsavedEditor(UI.closeEditorImmediate); else UI.openInlineLotEditor(lot);
    },
    libDup: (el) => {
      const r = Actions.duplicateLibraryLot(el.dataset.id);
      if (r) { UI.render(); showSaveToast(r.saved, `Duplicated lot as ${r.copy.lotNumber}.`, `Duplicated lot as ${r.copy.lotNumber} in memory, but browser storage save failed.`); }
    },
    libJson: (el) => {
      const lot = Store.library.find(l => l.id === el.dataset.id);
      if (lot) { Utils.downloadFile(`${Utils.sanitizeFilename(lot.lotNumber, "lot")}_antigram.json`, JSON.stringify(lot, null, 2), "application/json"); UI.showToast(`Exported ${lot.lotNumber} as JSON.`, "ok"); }
    },
    libCsv: (el) => { const lot = Store.library.find(l => l.id === el.dataset.id); if (lot) { Storage.exportLotToCsv(lot); UI.showToast(`Exported ${lot.lotNumber} as CSV.`, "ok"); } },
    libDel: (el) => {
      const lot = Store.library.find(l => l.id === el.dataset.id); if (!lot) return;
      UI.openConfirm("Delete Antigram Lot", `Delete "${lot.name}" (Lot ${lot.lotNumber}) from the library?`, () => {
        const r = Actions.deleteLibraryLot(lot.id);
        if (r) { UI.render(); showSaveToast(r.saved, `Deleted lot ${r.lot.lotNumber}.`, `Deleted lot ${r.lot.lotNumber} in memory, but browser storage save failed.`); }
      });
    },
    edCycle: (el) => { if (Store.libraryUi.editorClickCycle) { el.focus(); cycleEditorCell(el); } },
    edAddRow: () => resizeEdCells((Store.libraryUi.editorDraft?.cells.length || 0) + 1),
    edRemRow: () => { const n = Store.libraryUi.editorDraft?.cells.length || 0; if (n > 1) resizeEdCells(n - 1); },
    edCancel: () => UI.guardUnsavedEditor(UI.closeEditorImmediate),
    edSave: () => {
      const draft = Store.libraryUi.editorDraft; if (!draft) return;
      draft.name = draft.name.trim(); draft.lotNumber = draft.lotNumber.trim();
      const issues = [];
      if (!draft.name) addIssue(issues, "ERROR", "Lot", "Reagent Name is required.");
      if (!draft.lotNumber) addIssue(issues, "ERROR", "Lot", "Lot Number is required.");
      CE.validateAntigramData(draft.cells, draft.antigens, draft.name || "New Lot", null, false, issues);
      const errs = issues.filter(i => i.severity === "ERROR");
      if (errs.length) { Store.libraryUi.editorErrors = errs; UI.render(); UI.showToast("Fix validation errors before saving lot.", "err"); return; }
      const { saved, savedLotNum } = Actions.saveEditedLot(draft); Store.libraryUi.editorErrors = []; UI.renderAll(true);
      showSaveToast(saved, `Saved lot ${savedLotNum} to library.`, `Saved lot ${savedLotNum} in memory, but browser storage failed (quota or storage blocked). Export JSON to back up.`);
    },
  };

  const toggleWithConfirm = (v, isChange, hasRxns, title, msg, setter) => {
    if (!isChange) return;
    if (!v && hasRxns()) confirmDanger(title, msg, "Disable & Clear", () => { setter(false); UI.render({ syncActive: true }); }, () => UI.render({ syncActive: true }));
    else { setter(v); UI.render(); }
  };
  const BIND = {
    pt: (v, ch, a) => { if (ch === (a === "specimenType" || a === "transfusedLast3Mo")) { Actions.setPatientField(a, v); UI.render(); } },
    weakD: (v, ch) => toggleWithConfirm(v, ch, Actions.hasWeakDReactions, "Disable Weak D & Clear Reactions?", "Unchecking Weak D Testing will clear all entered Weak D Anti-D, Diluent Control, and Check Cell results. Continue?", Actions.setWeakDPerformed),
    datDiff: (v, ch) => toggleWithConfirm(v, ch, Actions.hasDatDiffReactions, "Disable Differential DAT & Clear Reactions?", "Unchecking Differential DAT will clear all entered monospecific Anti-IgG and Anti-C3 reactions. Continue?", Actions.setDatDiffPerformed),
    method: (v, ch, a) => ch && handleMethodChange(a, v),
    lot: (v, ch, a) => ch && handleLotChange(a, v),
    xmMethod: (v, ch) => ch && handleXmMethodChange(v),
    xmHistory: (v, ch) => { if (ch) { Actions.setCrossmatchHistoryIrregularAb(v); UI.render(); } },
    phenoMeta: (v, ch, a, b) => { if (ch === (b === "method")) { Actions.updatePhenotypeMeta(a, b, v); UI.render(); } },
    phenoCtrl: (v, ch, a, b, c) => { if (!ch) { Actions.updatePhenotypeControl(a, b, c, v); UI.render(); } },
    phenoPrev: (v, ch, a) => { if (ch) { Actions.setPhenotypePreviouslyTyped(a, v); UI.render(); } },
    phenoAutofill: (v, ch, a) => {
      if (!ch || !v) return;
      const info = Actions.autofillPhenotypeControls(a, v); if (!info) return;
      const { lot, chosenPos, chosenNeg, hetPos } = info; UI.render({ syncActive: true });
      const posTxt = chosenPos ? `Pos: ${lot.lotNumber}-${chosenPos.cellId}${CE.supportsHomozygosity(a) ? (hetPos ? " (het)" : " (homo — no het in lot)") : ""}` : `No ${a}+ cell in ${lot.lotNumber}`;
      const negTxt = chosenNeg ? `Neg: ${lot.lotNumber}-${chosenNeg.cellId}` : `No ${a}− cell in ${lot.lotNumber}`;
      UI.showToast(`Anti-${a} controls — ${posTxt} • ${negTxt}`, chosenPos && chosenNeg ? "ok" : "warn");
    },
    donor: (v, ch, a, b) => { if (ch === (b === "aboRh")) { Actions.updateDonorUnitField(a, b, v); UI.render(); } },
    scMethod: (v, ch) => { if (ch) { const { m } = UI.ensureScModalState(); m.method = v; m.lotId = ""; UI.renderSelectedCellsModal(); } },
    scLot: (v, ch) => {
      if (!ch) return;
      const { m } = UI.ensureScModalState(); m.lotId = v;
      const lot = Store.library.find(l => l.id === v), add = lot ? UI.getExistingSelectedCellIds(lot, m.method) : new Set();
      m.checkedIds = new Set(lot ? lot.cells.filter(cell => !add.has(String(cell.cellId))).map(cell => String(cell.cellId)) : []);
      UI.renderSelectedCellsModal();
    },
    scChk: (v, ch, a) => { if (ch) { const { m } = UI.ensureScModalState(); v ? m.checkedIds.add(a) : m.checkedIds.delete(a); UI.renderSelectedCellsModal(); } },
    settingsFilter: (v, ch) => {
      if (ch) return;
      Store.settingsUi.filterText = v; const q = v.trim().toLowerCase();
      if (q) Config.SYSTEM_GROUPS.forEach(s => { if (s.name.toLowerCase().includes(q) || s.antigens.some(ag => ag.toLowerCase().includes(q))) Store.settingsUi.expandedSystems.add(s.name); });
      UI.render();
    },
    settingsModOnly: (v, ch) => {
      if (!ch) return;
      Store.settingsUi.modifiedOnly = v;
      if (v) Config.SYSTEM_GROUPS.forEach(s => { if (s.antigens.some(ag => CE.getEffectiveRule(ag, Store.settingsUi.draft).isModified)) Store.settingsUi.expandedSystems.add(s.name); });
      UI.render();
    },
    marking: (v, ch) => { if (ch) { Store.settingsUi.draft.stopMarkingWhenExcluded = v === "stop"; syncDirty(); UI.render(); } },
    rbCount: (v, ch, a, b, c, d) => {
      const n = Math.floor(Number(v)), rule = UI.getOrMaterializeDraftRule(a, b);
      if (!rule?.pathways[Number(c)]?.[Number(d)] || ((!Number.isFinite(n) || n < 1) && !ch)) return;
      rule.pathways[Number(c)][Number(d)].count = Number.isFinite(n) ? Math.max(1, Math.min(20, n)) : 1;
      UI.applyDraftRule(a, b, rule); UI.render();
    },
    rbType: (v, ch, a, b, c, d) => {
      if (!ch) return;
      const r = UI.getOrMaterializeDraftRule(a, b);
      if (r?.pathways[Number(c)]?.[Number(d)]) { r.pathways[Number(c)][Number(d)].type = v; UI.applyDraftRule(a, b, r); UI.render(); }
    },
    rbLowFreq: (v, ch, a, b) => { if (ch) { const r = UI.getOrMaterializeDraftRule(a, b); if (r) { r.lowFreq = v; UI.applyDraftRule(a, b, r); UI.render(); } } },
    catPreset: (v, ch, a) => {
      if (!ch) return;
      const cat = Config.RULE_CATEGORIES.find(x => x.id === a); if (!cat) return;
      const ex = cat.antigens.filter(ag => hasOwn(Store.settingsUi.draft.antigenOverrides || {}, ag));
      const runOr = (cond, title, msg, cTxt, cCls, fn) => cond ? UI.openConfirm(title, msg, fn, { confirmText: cTxt, confirmClass: cCls, onCancel: () => UI.render({ syncActive: true }) }) : fn();
      if (v === "__reset__") {
        runOr(ex.length > 0, `Reset ${cat.name}?`,
          `This group has ${ex.length} per-antigen custom override(s) (${ex.join(", ")}). Resetting this group will clear those custom overrides and restore SOP defaults.`,
          "Reset Group & Clear Overrides", "btn-danger", () => {
            if (cat.isGlobalCategory) Store.settingsUi.draft.globalDosageRule = Config.buildDefaultSettings().globalDosageRule;
            cat.antigens.forEach(ag => { delete Store.settingsUi.draft.antigenOverrides[ag]; });
            syncDirty(); UI.render({ syncActive: true });
          });
      } else if (v === "follow_global") {
        runOr(ex.length > 0, `Overwrite Per-Antigen Overrides in ${cat.name}?`,
          `This group has custom override(s) on ${ex.join(", ")}. Applying "Follow Global" to the group will replace them.`,
          "Overwrite Group Overrides", "btn-primary", () => {
            cat.antigens.forEach(ag => { if (CE.supportsHomozygosity(ag)) setFollowGlobal(ag); });
            syncDirty(); UI.render({ syncActive: true });
          });
      } else {
        const p = Config.RULE_PRESETS.find(x => x.key === v);
        if (p) runOr(!cat.isGlobalCategory && ex.length > 0, `Overwrite Per-Antigen Overrides in ${cat.name}?`,
          `This group has custom override(s) on ${ex.join(", ")}. Applying "${p.label}" to the group will replace those per-antigen overrides.`,
          "Overwrite Group Overrides", "btn-primary", () => { UI.applyDraftRule("category", cat.id, p.makeRule()); UI.render({ syncActive: true }); });
      }
    },
    sysQuick: (v, ch, a) => {
      if (!ch || !v) return;
      const sys = Config.SYSTEM_GROUPS.find(s => s.name === a); if (!sys) return;
      if (v === "__reset__") { sys.antigens.forEach(ag => { delete Store.settingsUi.draft.antigenOverrides[ag]; }); syncDirty(); UI.render({ syncActive: true }); UI.showToast(`Staged reset for ${sys.name} system.`, "info"); return; }
      const isGb = v === "follow_global", p = isGb ? null : Config.RULE_PRESETS.find(x => x.key === v); if (!isGb && !p) return;
      const app = [], skip = [];
      sys.antigens.forEach(ag => { if ((isGb || p.requiresAllele) && !CE.supportsHomozygosity(ag)) { skip.push(ag); return; } if (isGb) setFollowGlobal(ag); else UI.setDraftAntigenOverride(ag, p.makeRule()); app.push(ag); });
      syncDirty(); UI.render({ syncActive: true });
      const lbl = isGb ? "Global rule" : `"${p.shortLabel}"`;
      UI.showToast(skip.length ? `Applied ${lbl} to ${app.join(", ")} (skipped non-allelic: ${skip.join(", ")}).` : `Applied ${lbl} to ${sys.name} system.`, "info");
    },
    agPreset: (v, ch, a) => {
      if (!ch) return;
      if (v === "follow_global") { setFollowGlobal(a); syncDirty(); UI.render({ syncActive: true }); }
      else { const p = Config.RULE_PRESETS.find(x => x.key === v); if (p) { UI.applyDraftRule("antigen", a, p.makeRule()); UI.render({ syncActive: true }); } }
    },
    libSearch: (v, ch) => { if (!ch) { Store.libraryUi.search = v; UI.render(); } },
    libType: (v, ch) => { if (ch) { Store.libraryUi.typeFilter = v; UI.render(); } },
    libConc: (v, ch) => { if (ch) { Store.libraryUi.concFilter = v; UI.render(); } },
    edMeta: (v, ch, a) => {
      const dr = Store.libraryUi.editorDraft; if (!dr) return;
      const isTypeConc = a === "type" || a === "concentration";
      if (ch !== (isTypeConc || a === "expDate")) return;
      const prevT = dr.type, prevC = dr.concentration;
      dr[a] = v; Store.libraryUi.editorDirty = true;
      if (isTypeConc && !Store.libraryUi.editingLotId) resizeEdCells(Utils.getDefaultRowCount(dr.type, dr.concentration), () => { dr.type = prevT; dr.concentration = prevC; });
      else UI.render();
    },
    edRowCount: (v, ch) => ch && resizeEdCells(v),
    edClickCycle: (v, ch) => { if (ch) { Store.libraryUi.editorClickCycle = v; UI.render(); } },
    edExtraAg: (v, ch, a) => {
      const dr = Store.libraryUi.editorDraft; if (!ch || !dr) return;
      if (v && !dr.antigens.includes(a)) { dr.antigens.push(a); dr.cells.forEach(cell => { if (!(a in cell.antigens)) cell.antigens[a] = "0"; }); }
      else if (!v) dr.antigens = dr.antigens.filter(x => x !== a);
      Store.libraryUi.editorDirty = true; UI.render();
    },
    edCell: (v, ch, a, b) => { if (!ch && Store.libraryUi.editorDraft) { Store.libraryUi.editorDraft.cells[Number(a)][b] = v; Store.libraryUi.editorDirty = true; UI.render(); } },
    edAg: (v, ch, a, b) => { if (!ch && Store.libraryUi.editorDraft) { Store.libraryUi.editorDraft.cells[Number(a)].antigens[b] = v; Store.libraryUi.editorDirty = true; UI.render(); } },
  };
  function handleBind(el, isChange) {
    const [kind, ...args] = el.dataset.bind.split(":");
    BIND[kind]?.(el.type === "checkbox" ? el.checked : el.value, isChange, ...args);
  }

  /* GLOBAL DELEGATED LISTENERS */
  function bindGlobalEvents() {
    const menuBtn = $("workbenchMenuBtn");
    const drawer = $("workbenchDrawer");
    const drawerBackdrop = $("workbenchDrawerBackdrop");
    const drawerCloseBtn = $("workbenchDrawerCloseBtn");
    const isWorkbenchDrawerOpen = () => Boolean(drawer?.classList.contains("open"));
    const setWorkbenchDrawerOpen = (open, { restoreFocus = false } = {}) => {
      if (!menuBtn || !drawer || !drawerBackdrop) return;
      const next = Boolean(open);
      drawer.classList.toggle("open", next);
      drawerBackdrop.classList.toggle("open", next);
      drawer.setAttribute("aria-hidden", String(!next));
      drawerBackdrop.setAttribute("aria-hidden", String(!next));
      drawer.inert = !next;
      menuBtn.setAttribute("aria-expanded", String(next));
      document.body.classList.toggle("drawer-open", next);
      if (next) {
        drawer.getBoundingClientRect();
        drawerCloseBtn?.focus({ preventScroll: true });
      } else if (restoreFocus) menuBtn.focus({ preventScroll: true });
    };
    menuBtn?.addEventListener("click", () => setWorkbenchDrawerOpen(!isWorkbenchDrawerOpen()));
    drawerCloseBtn?.addEventListener("click", () => setWorkbenchDrawerOpen(false, { restoreFocus: true }));
    drawerBackdrop?.addEventListener("click", () => setWorkbenchDrawerOpen(false, { restoreFocus: true }));
    drawer?.addEventListener("click", (e) => {
      const currentLink = e.target.closest('a[aria-current="page"]');
      if (currentLink) {
        e.preventDefault();
        setWorkbenchDrawerOpen(false, { restoreFocus: true });
      }
    });

    $$(".nav-tab").forEach(btn => { btn.addEventListener("click", () => UI.switchTab(btn.dataset.tab)); });

    const cancelConfirm = () => { const cb = Store.ui.confirmCancelCallback; Store.ui.confirmCallback = null; Store.ui.confirmCancelCallback = null; cb?.(); };
    const closeModal = id => { UI.closeModal(id); if (id === "confirmModal") cancelConfirm(); };
    $$("[data-close-modal]").forEach(btn => { btn.addEventListener("click", () => closeModal(btn.dataset.closeModal)); });
    $$(".modal-backdrop").forEach(bd => { bd.addEventListener("click", e => { if (e.target === bd) closeModal(bd.id); }); });
    $("btnConfirmProceed").addEventListener("click", () => { UI.closeModal("confirmModal"); const cb = Store.ui.confirmCallback; Store.ui.confirmCallback = null; Store.ui.confirmCancelCallback = null; cb?.(); });

    $("btnConfirmAddSelected").addEventListener("click", () => {
      const { m, lot } = UI.ensureScModalState();
      if (!lot || !m.checkedIds.size) { UI.showToast("Select at least one donor cell to add.", "err"); return; }
      const existing = UI.getExistingSelectedCellIds(lot, m.method), phases = Config.METHOD_PHASES[m.method] || ["GEL"];
      const selected = lot.cells.filter(c => m.checkedIds.has(String(c.cellId)));
      const skipped = selected.filter(c => existing.has(String(c.cellId))).length;
      const chosen = selected.filter(c => !existing.has(String(c.cellId))).map(c => ({ ...Utils.deepClone(c), reactions: Object.fromEntries(phases.map(p => [p, ""])) }));
      if (!chosen.length) { UI.showToast(`Selected cell(s) from lot ${lot.lotNumber} (${m.method}) are already added.`, "warn"); return; }
      const exp = Utils.isExpiredDate(lot.expDate);
      const doAdd = () => {
        Actions.addSelectedCellsBlock({ id: Utils.generateId("sc"), lotId: lot.id, name: lot.name, method: m.method, concentration: lot.concentration, lotNumber: lot.lotNumber, expDate: lot.expDate || "", cells: chosen });
        UI.closeModal("selectedCellsModal"); UI.render();
        const extra = `${skipped ? ` (skipped ${skipped} already-added duplicate cell(s))` : ""}${exp ? " [EXPIRED LOT]" : ""}`;
        UI.showToast(`Added ${chosen.length} Selected Cell(s) from ${lot.lotNumber} (${m.method})${extra}.`, exp ? "warn" : "ok");
      };
      confirmIf(exp, "Add Cells From Expired Lot?",
        `${lot.name} (Lot ${lot.lotNumber}) expired on ${lot.expDate}. Expired reagent cells must not be used for routine clinical testing unless authorized for training or review.\n\nAdd ${chosen.length} cell(s) from this expired lot anyway?`,
        "Add Expired Lot Cells", doAdd);
    });

    document.addEventListener("click", e => {
      const valItem = e.target.closest("[data-val-idx]");
      if (valItem) { const iss = Store.ui.renderedValidationIssues?.[Number(valItem.dataset.valIdx)]; if (iss) UI.jumpToValidationIssue(iss); return; }
      if (Store.ui.stickyValidationOpen && !e.target.closest("#stickyValidationStrip")) UI.setStickyValidationExpanded(false);
      const actEl = e.target.closest("[data-act]");
      if (actEl && ACT[actEl.dataset.act]) ACT[actEl.dataset.act](actEl, e);
    });
    document.addEventListener("input", e => {
      const inp = e.target.closest(".rxn-input");
      if (inp) { Store.ui.activeReactionTarget = captureRxnTarget(inp); Actions.setReactionValue(inp.dataset.scope, inp.dataset.rowType, inp.dataset.cellId, inp.dataset.phase, inp.value); UI.render(); return; }
      const b = e.target.closest("[data-bind]"); if (b) handleBind(b, false);
    });
    document.addEventListener("change", e => {
      if (e.target.id === "addPhenoSelect") { Store.ui.addPhenoAg = e.target.value; return; }
      const b = e.target.closest("[data-bind]"); if (b) handleBind(b, true);
    });
    document.addEventListener("focusin", e => { const inp = e.target.closest(".rxn-input"); if (inp) Store.ui.activeReactionTarget = captureRxnTarget(inp); });
    document.addEventListener("focusout", e => {
      const inp = e.target?.closest?.(".rxn-input");
      const cond = inp && !inp.value.trim() && (inp.dataset.scope === "dat" || inp.dataset.scope === "weakd" || Config.NON_REACTION_PHASES.has(String(inp.dataset.phase || "").toLowerCase()));
      if (cond) window.requestAnimationFrame(() => UI.render());
    });
    document.addEventListener("keydown", e => {
      const openModals = $$(".modal-backdrop.open");
      if (openModals.length) {
        const top = openModals[openModals.length - 1];
        if (e.key === "Escape") { e.preventDefault(); closeModal(top.id); return; }
        if (e.key === "Tab") {
          const f = UI.getFocusableModalElements(top); if (!f.length) { e.preventDefault(); return; }
          const a = document.activeElement, out = !top.contains(a);
          if (e.shiftKey && (a === f[0] || out)) { e.preventDefault(); f[f.length - 1].focus(); }
          else if (!e.shiftKey && (a === f[f.length - 1] || out)) { e.preventDefault(); f[0].focus(); }
        }
        return;
      }
      if (e.key === "Escape" && isWorkbenchDrawerOpen()) { e.preventDefault(); setWorkbenchDrawerOpen(false, { restoreFocus: true }); return; }
      if (e.key === "Escape" && Store.ui.stickyValidationOpen) { e.preventDefault(); UI.setStickyValidationExpanded(false); return; }
      const valItem = e.target.closest?.("[data-val-idx]");
      if (valItem && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        const iss = Store.ui.renderedValidationIssues?.[Number(valItem.dataset.valIdx)]; if (iss) UI.jumpToValidationIssue(iss); return;
      }
      const actEl = e.target.closest?.("[data-act]");
      if (actEl && (e.key === "Enter" || e.key === " ") && !e.target.closest("button, input, select")) {
        if (actEl.dataset.act === "edCycle") { e.preventDefault(); cycleEditorCell(actEl); return; }
        if (["toggleVal", "toggleStickyVal", "toggleSec", "toggleSys", "toggleLot"].includes(actEl.dataset.act)) { e.preventDefault(); ACT[actEl.dataset.act](actEl, e); return; }
      }
      const edCell = e.target.closest?.("table.editor-matrix [data-row][data-col]");
      if (edCell && Store.libraryUi.editorDraft) {
        const tbl = edCell.closest("table.editor-matrix"), r = Number(edCell.dataset.row), c = Number(edCell.dataset.col), isInp = edCell.tagName === "INPUT";
        const move = (nr, nc) => {
          const t = tbl.querySelector(`[data-row="${nr}"][data-col="${nc}"]`); if (!t) return;
          t.focus(); if (t.tagName === "INPUT") t.select();
          const sw = tbl.closest(".antigram-scroll");
          if (sw && nc >= 1) {
            const cr = t.getBoundingClientRect(), wr = sw.getBoundingClientRect();
            if (cr.left < wr.left + 56) sw.scrollLeft -= (wr.left + 56 - cr.left + 12);
            else if (cr.right > wr.right - 8) sw.scrollLeft += (cr.right - wr.right + 16);
          }
        };
        if (e.key === "ArrowUp" || e.key === "ArrowDown" || (e.key === "Enter" && isInp)) { e.preventDefault(); move(r + (e.key === "ArrowUp" ? -1 : 1), c); return; }
        if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && (!isInp || edgeOk(edCell, e.key === "ArrowLeft"))) { e.preventDefault(); move(r, c + (e.key === "ArrowLeft" ? -1 : 1)); return; }
      }
      const inp = e.target.closest?.(".rxn-input"); if (!inp) return;
      const tabEl = inp.closest(".tab-view") || document, { scope, phase, rowType, cellId } = inp.dataset;
      const focusEl = (el) => { if (el) { e.preventDefault(); el.focus(); el.select(); } };
      if (scope === "abo") {
        const row = $$('.rxn-input[data-scope="abo"]', tabEl), i = row.indexOf(inp);
        if (e.key === "Enter" || (e.key === "ArrowRight" && edgeOk(inp, false))) focusEl(row[i + 1]);
        else if (e.key === "ArrowLeft" && edgeOk(inp, true)) focusEl(row[i - 1]);
        else if (e.key === "ArrowDown") focusEl(tabEl.querySelector('.rxn-input[data-scope="weakd"]') || tabEl.querySelector('.rxn-input[data-scope="screen"]'));
      } else if (scope === "weakd") {
        const all = $$('.rxn-input[data-scope="weakd"]', tabEl), i = all.indexOf(inp);
        const colOf = el => (el.dataset.phase === "antiD" || el.dataset.phase === "antiDCc") ? 0 : 1;
        if (e.key === "Enter" || e.key === "ArrowDown" || e.key === "ArrowUp") {
          const col = all.filter(el => colOf(el) === colOf(inp)); focusEl(col[col.indexOf(inp) + (e.key === "ArrowUp" ? -1 : 1)]);
        } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && edgeOk(inp, e.key === "ArrowLeft")) focusEl(all[i + (e.key === "ArrowLeft" ? -1 : 1)]);
      } else if (e.key === "Enter" || e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault(); const col = $$(".rxn-input", tabEl).filter(el => el.dataset.scope === scope && el.dataset.phase === phase);
        const next = col[col.indexOf(inp) + (e.key === "ArrowUp" ? -1 : 1)]; if (next) { next.focus(); next.select(); }
      } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && edgeOk(inp, e.key === "ArrowLeft")) {
        const row = $$(".rxn-input", tabEl).filter(el => el.dataset.scope === scope && el.dataset.rowType === rowType && el.dataset.cellId === cellId);
        if (row.length > 1) focusEl(row[row.indexOf(inp) + (e.key === "ArrowLeft" ? -1 : 1)]);
      }
    });

    let raf = null;
    const schedSticky = () => { if (raf !== null) return; raf = window.requestAnimationFrame(() => { raf = null; UI.syncStickySummaryVisibility(); }); };
    window.addEventListener("scroll", schedSticky, { passive: true });
    window.addEventListener("resize", schedSticky, { passive: true });
    window.addEventListener("beforeprint", stampPrint);
    window.addEventListener("beforeunload", e => {
      if (Actions.hasUnsavedCaseData() || (Store.libraryUi.editorDraft && Store.libraryUi.editorDirty) || Store.settingsUi.dirty) e.preventDefault();
    });

    bindFileReader($("fileImportCase"), importCaseJsonText);
    bindFileReader($("fileImportLot"), (text, name) => {
      try {
        const { lot, errors, needsMetadataReview } = Storage.parseImportedLotFile(text, name);
        if (errors.length) {
          UI.openNewLotEditor(lot); Store.libraryUi.editorErrors = errors; UI.render();
          UI.showToast(`Import has ${errors.length} validation error(s). Review & fix in the editor before saving.`, "warn"); return;
        }
        if (needsMetadataReview) {
          UI.openNewLotEditor(lot);
          UI.showToast("CSV imported into editor — confirm Reagent Name, Type, Concentration, Lot #, and Expiration before saving.", "info"); return;
        }
        const saved = Actions.addLibraryLot(lot); UI.render();
        showSaveToast(saved, `Imported ${lot.type} "${lot.name}" (${lot.cells.length} cells, ${lot.concentration}).`,
          `Imported ${lot.type} "${lot.name}" in memory, but browser storage save failed.`);
      } catch (err) { UI.showToast(`Import failed: ${err.message}`, "err"); }
    });

    const overlay = $("caseDropOverlay"), isFiles = e => Array.from(e.dataTransfer?.types || []).includes("Files");
    const hasModal = () => $$(".modal-backdrop.open").length > 0;
    let dragDepth = 0; const hide = () => { dragDepth = 0; overlay?.classList.add("hidden"); };
    window.addEventListener("dragenter", e => { if (!isFiles(e)) return; e.preventDefault(); dragDepth++; if (!hasModal()) overlay?.classList.remove("hidden"); });
    window.addEventListener("dragover", e => { if (!isFiles(e)) return; e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = hasModal() ? "none" : "copy"; });
    window.addEventListener("dragleave", e => { if (!isFiles(e)) return; dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) hide(); });
    window.addEventListener("drop", e => {
      if (!isFiles(e)) return; e.preventDefault(); hide();
      if (hasModal()) { UI.showToast("Close the open dialog before dropping a Case JSON file.", "warn"); return; }
      const files = Array.from(e.dataTransfer?.files || []), f = files[0];
      if (files.length !== 1 || !f || (!/\.json$/i.test(f.name) && f.type !== "application/json")) {
        UI.showToast("Drop a single workbench Case JSON (.json) file to import.", "warn"); return;
      }
      const r = new FileReader(); r.onload = () => importCaseJsonText(String(r.result || ""));
      r.onerror = () => UI.showToast(`Failed to read file "${f.name}".`, "err"); r.readAsText(f);
    });
    window.addEventListener("dragend", hide); window.addEventListener("blur", hide);
  }

  async function initApp() {
    UI.syncAppBranding();
    UI.syncHeaderHeightOffset();
    if (bootState.isFileBoot && bootState.bootBundle.lots.length > 0) {
      Actions.syncExternalLibraryLots(bootState.bootBundle.lots, { respectPreviouslySeeded: true, version: bootState.bootBundle.version });
    }
    Actions.reconcileActiveLots();
    bindGlobalEvents();
    UI.renderAll(true);
    if (!bootState.isFileBoot) {
      const bootSync = await Actions.hydrateExternalLibraryOnStartup();
      if (bootSync.addedCount > 0 || bootSync.updatedCount > 0) UI.renderAll(true);
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initApp);
  else initApp();

  Object.assign(TM, { initApp });
})(window.TM = window.TM || {});
