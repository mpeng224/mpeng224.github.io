(function (TM) {
  "use strict";

  const {
    $, hasOwn, isPlainObj, lowTrim,
    makeEmptyAboRhTyping, makeEmptyPhenoCard, makeEmptyDat,
    Config, Utils, CE, Storage,
  } = TM;

  /* MODULE 5: APPLICATION STATE (STORE) & ACTIONS */
  const _hadSavedLibOnBoot = Storage.hasSavedLibrary();
  const _isFileBoot = typeof location === "undefined" || location.protocol === "file:";
  const _bootBundle = _isFileBoot ? Storage.loadBundledLibraryLots() : { lots: [], source: "none", failedCount: 0 };
  const Store = {
    settings: Storage.loadSettings(),
    library: Storage.loadLibrary(),
    externalLibraryCache: _bootBundle.lots,
    externalLibrarySource: _bootBundle.source,
    hadSavedLibraryOnBoot: _hadSavedLibOnBoot,
    caseState: null,
    lastInvestigationResult: null,
    ui: {
      activeReactionTarget: null, activeFieldFocus: null, isRenderingInvestigation: false,
      confirmCallback: null, confirmCancelCallback: null, modalReturnFocus: new Map(),
      activeTab: "type-screen", tabScrollY: { "type-screen": 0, investigation: 0, crossmatch: 0, dat: 0, settings: 0 },
      summaryBarVisible: false, stickyValidationVisible: false,
      showTsScreenAntigram: false, showNegInvScreenAntigram: false,
      renderedValidationIssues: [],
      caseExported: false,
    },
    settingsUi: {
      draft: null, dirty: false,
      expandedSections: new Set(), expandedAntigens: new Set(), expandedCategories: new Set(), expandedSystems: new Set(),
      filterText: "", modifiedOnly: false,
    },
    libraryUi: {
      editingLotId: null, editorDraft: null, editorDirty: false, editorClickCycle: false,
      libSort: { key: "type", dir: "asc" }, expandedLotIds: new Set(), detachedInlineEditorRow: null, detachedInlineEditorLotId: null,
    },
  };
  Store.settingsUi.draft = Utils.deepClone(Store.settings);

  function createFreshCaseState() {
    const findDef = type => (
      Store.library.find(l => l.type === type && l.concentration === "0.8%" && !Utils.isExpiredDate(l.expDate)) ||
      Store.library.find(l => l.type === type && l.concentration === "0.8%")
    )?.id || "";
    return {
      patient: { name: "", mrn: "", dob: "", tsNumber: "", specimenType: "adult", aboRh: "", collectionDate: "", testingDate: "", techInitials: "", transfusedLast3Mo: false },
      aboRhTyping: makeEmptyAboRhTyping(),
      screenMethod: "GEL IAT", screenLotId: findDef("Screen"), screenLotUserSelected: false, screenReactions: {},
      panelMethod: "GEL IAT", panelLotId: findDef("Panel"), panelLotUserSelected: false, panelReactions: {}, panelAutocontrol: { GEL: "" },
      selectedCells: [], phenotyping: {}, phenoDismissed: [], donorUnits: [],
      crossmatch: { method: "LISS", historyOfIrregularAb: false },
      dat: makeEmptyDat(),
      selectedCombo: null, selectedComboIndex: 0, missingLotNotices: {},
    };
  }
  Store.caseState = createFreshCaseState();

  const clearEditorUiState = () => Object.assign(Store.libraryUi, {
    editingLotId: null, editorDraft: null, editorDirty: false, detachedInlineEditorRow: null, detachedInlineEditorLotId: null,
  });

  const Actions = {
    invalidateInvestigationCache() { Store.lastInvestigationResult = null; Store.ui.caseExported = false; },
    getLastInvestigationResult() {
      return (Store.lastInvestigationResult ||= CE.runInvestigation(Store.caseState, Store.library, Store.settings));
    },
    hasScreenReactions() {
      return Object.values(Store.caseState.screenReactions || {}).some(CE.hasAnyRowEntry);
    },
    hasPanelReactions() {
      return Object.values(Store.caseState.panelReactions || {}).some(CE.hasAnyRowEntry) || CE.hasAnyRowEntry(Store.caseState.panelAutocontrol);
    },
    hasCrossmatchReactions() {
      return (Store.caseState.donorUnits || []).some(u => CE.hasAnyRowEntry(u.reactions));
    },
    hasWeakDReactions() {
      const wd = Store.caseState.aboRhTyping?.weakD;
      return Boolean(wd && [wd.antiD, wd.control, wd.antiDCc, wd.controlCc].some(v => !Config.NOT_TESTED_GRADES.has(lowTrim(v))));
    },
    hasDatDiffReactions() {
      const d = Store.caseState.dat;
      return Boolean(d && [d.igg?.imm, d.igg?.cc, d.c3?.imm, d.c3?.fiveMin, d.c3?.cc].some(v => !Config.NOT_TESTED_GRADES.has(lowTrim(v))));
    },
    hasSelectedBlockReactions(scId) {
      const blk = (Store.caseState.selectedCells || []).find(s => s.id === scId);
      return Boolean(blk?.cells?.some(c => CE.hasAnyRowEntry(c.reactions)));
    },
    getDonorUnitDataSummary(unitId) {
      const unit = (Store.caseState.donorUnits || []).find(u => u.id === unitId);
      if (!unit) return { exists: false, hasXm: false, hasPheno: false, hasMeta: false, hasAnyData: false, phenoAntigens: [] };
      const hasXm = CE.hasAnyRowEntry(unit.reactions);
      const phenoAntigens = [];
      Object.entries(Store.caseState.phenotyping || {}).forEach(([ag, card]) => {
        const dRow = card?.donors?.[unitId];
        if (!dRow) return;
        const reqCc = card.method === "IAT";
        if (CE.hasAnyRowEntry(reqCc ? { r: dRow.result, c: dRow.cc } : { r: dRow.result })) phenoAntigens.push(ag);
      });
      const hasPheno = phenoAntigens.length > 0;
      const hasMeta = Boolean(String(unit.unitNumber || "").trim());
      return { exists: true, unit, hasXm, hasPheno, hasMeta, hasAnyData: hasXm || hasPheno || hasMeta, phenoAntigens };
    },
    willMethodChangeDropReactions(role, nextMethod) {
      const isPanel = role === "panel";
      const lKey = `${role}LotId`, rKey = `${role}Reactions`;
      const reqConc = Utils.getRequiredConcentration(nextMethod);
      const nextPhases = Config.METHOD_PHASES[nextMethod] || ["GEL"];
      const activeLot = Store.library.find(l => l.id === Store.caseState[lKey]);
      const hasRxns = isPanel ? Actions.hasPanelReactions() : Actions.hasScreenReactions();
      if (!hasRxns) return { willDrop: false, scope: "none", droppedPhases: [] };
      if (!activeLot || activeLot.concentration !== reqConc) {
        return { willDrop: true, scope: "all", droppedPhases: [] };
      }
      const nextSet = new Set(nextPhases);
      const dropped = new Set();
      Object.values(Store.caseState[rKey] || {}).forEach(row => {
        Object.entries(row || {}).forEach(([p, g]) => {
          if (!nextSet.has(p) && !Config.NOT_TESTED_GRADES.has(lowTrim(g))) dropped.add(p);
        });
      });
      if (isPanel) {
        Object.entries(Store.caseState.panelAutocontrol || {}).forEach(([p, g]) => {
          if (!nextSet.has(p) && !Config.NOT_TESTED_GRADES.has(lowTrim(g))) dropped.add(p);
        });
      }
      return dropped.size > 0 ? { willDrop: true, scope: "phases", droppedPhases: [...dropped] } : { willDrop: false, scope: "none", droppedPhases: [] };
    },
    willXmMethodChangeDropReactions(nextMethod) {
      if (!Config.XM_METHODS[nextMethod]) return { willDrop: false, droppedPhases: [] };
      const nextSet = new Set(Config.XM_METHODS[nextMethod].phases);
      const dropped = new Set();
      (Store.caseState.donorUnits || []).forEach(u => {
        Object.entries(u.reactions || {}).forEach(([p, g]) => {
          if (!nextSet.has(p) && !Config.NOT_TESTED_GRADES.has(lowTrim(g))) dropped.add(p);
        });
      });
      return dropped.size > 0 ? { willDrop: true, droppedPhases: [...dropped] } : { willDrop: false, droppedPhases: [] };
    },
    hasUnsavedCaseData() {
      const cs = Store.caseState, p = cs.patient;
      return Boolean(
        p.name.trim() || p.mrn.trim() || (p.dob && p.dob.trim()) || p.tsNumber.trim() || p.aboRh || (p.specimenType && p.specimenType !== "adult") ||
        p.collectionDate || p.testingDate || p.techInitials.trim() || p.transfusedLast3Mo ||
        CE.hasAnyAboRhEntry(cs.aboRhTyping) ||
        Object.values(cs.screenReactions).some(CE.hasAnyRowEntry) || Object.values(cs.panelReactions).some(CE.hasAnyRowEntry) ||
        CE.hasAnyRowEntry(cs.panelAutocontrol) || cs.selectedCells.length > 0 || Object.keys(cs.phenotyping || {}).length > 0 ||
        (cs.donorUnits || []).length > 0 || Boolean(cs.crossmatch?.historyOfIrregularAb) || CE.hasAnyDatEntry(cs.dat)
      );
    },
    setPatientField(key, value) { Store.caseState.patient[key] = value; Actions.invalidateInvestigationCache(); },
    clearCase() {
      Store.caseState = createFreshCaseState();
      Store.ui.activeReactionTarget = null; Store.ui.activeFieldFocus = null;
      Store.ui.showTsScreenAntigram = false; Store.ui.showNegInvScreenAntigram = false;
      Actions.invalidateInvestigationCache();
    },
    clearAboRhTyping() {
      Store.caseState.aboRhTyping = makeEmptyAboRhTyping();
      Store.caseState.patient.aboRh = "";
      if (Store.ui.activeReactionTarget?.scope === "abo" || Store.ui.activeReactionTarget?.scope === "weakd") Store.ui.activeReactionTarget = null;
      Actions.invalidateInvestigationCache();
    },
    setWeakDPerformed(checked) {
      Store.caseState.aboRhTyping ||= makeEmptyAboRhTyping();
      Store.caseState.aboRhTyping.weakD ||= { performed: false, antiD: "", control: "", antiDCc: "", controlCc: "" };
      Store.caseState.aboRhTyping.weakD.performed = Boolean(checked);
      if (!checked) {
        Object.assign(Store.caseState.aboRhTyping.weakD, { antiD: "", control: "", antiDCc: "", controlCc: "" });
        if (Store.ui.activeReactionTarget?.scope === "weakd") Store.ui.activeReactionTarget = null;
      }
      Actions.invalidateInvestigationCache();
    },
    clearScreenReactions() {
      Store.caseState.screenReactions = {};
      if (Store.ui.activeReactionTarget?.scope === "screen") Store.ui.activeReactionTarget = null;
      Actions.invalidateInvestigationCache();
    },
    clearPanelReactions() {
      Object.assign(Store.caseState, { panelReactions: {}, panelAutocontrol: {}, phenoDismissed: [], selectedCombo: null, selectedComboIndex: 0 });
      if (Store.ui.activeReactionTarget?.scope === "panel") Store.ui.activeReactionTarget = null;
      Actions.invalidateInvestigationCache();
    },
    addSelectedCellsBlock(block) { Store.caseState.selectedCells.push(block); Actions.invalidateInvestigationCache(); },
    removeSelectedCellsBlock(scId) {
      Store.caseState.selectedCells = Store.caseState.selectedCells.filter(s => s.id !== scId);
      if (Store.ui.activeReactionTarget?.scope === scId) Store.ui.activeReactionTarget = null;
      Actions.invalidateInvestigationCache();
    },
    selectAntibodyCombo(comboList, comboIdx) {
      Store.caseState.selectedCombo = comboList; Store.caseState.selectedComboIndex = Number(comboIdx) || 0;
      Actions.invalidateInvestigationCache();
    },
    ensurePhenotypeCard(ag) {
      Store.caseState.phenotyping ||= {};
      if (Array.isArray(Store.caseState.phenoDismissed)) Store.caseState.phenoDismissed = Store.caseState.phenoDismissed.filter(x => x !== ag);
      Store.caseState.phenotyping[ag] ||= makeEmptyPhenoCard();
      Actions.invalidateInvestigationCache();
      return Store.caseState.phenotyping[ag];
    },
    updatePhenotypeMeta(ag, field, value) {
      const card = Actions.ensurePhenotypeCard(ag);
      card[field] = value;
      if (field === "method" && value !== "IAT") [card.patient, card.posCtrl, card.negCtrl, ...Object.values(card.donors || {})].forEach(r => { if (r) r.cc = ""; });
      Actions.invalidateInvestigationCache();
      return card;
    },
    updatePhenotypeControl(ag, ctrlKey, field, value) {
      const card = Actions.ensurePhenotypeCard(ag);
      (card[ctrlKey] ||= { lotNumber: "", cellId: "", result: "", cc: "" })[field] = value;
      Actions.invalidateInvestigationCache();
      return card;
    },
    setPhenotypePreviouslyTyped(ag, checked) {
      const card = Actions.ensurePhenotypeCard(ag);
      card.previouslyTyped = Boolean(checked);
      Actions.invalidateInvestigationCache();
      return card;
    },
    autofillPhenotypeControls(ag, lotId) {
      const lot = Store.library.find(l => l.id === lotId);
      if (!lot) return null;
      const card = Actions.ensurePhenotypeCard(ag);
      const posCells = lot.cells.filter(c => CE.normalizeAntigenVal(c.antigens?.[ag]) === "+");
      const hetPos = posCells.find(c => CE.determineZygosity(c, ag) === "/");
      const chosenPos = hetPos || posCells[0] || null;
      const chosenNeg = lot.cells.find(c => CE.normalizeAntigenVal(c.antigens?.[ag]) === "0") || null;
      if (chosenPos) Object.assign(card.posCtrl, { lotNumber: lot.lotNumber, cellId: chosenPos.cellId });
      if (chosenNeg) Object.assign(card.negCtrl, { lotNumber: lot.lotNumber, cellId: chosenNeg.cellId });
      Actions.invalidateInvestigationCache();
      return { lot, chosenPos, chosenNeg, hetPos };
    },
    hasPhenotypeCardData(ag) {
      const card = Store.caseState.phenotyping?.[ag];
      if (!card) return false;
      const ptTransfused = Boolean(Store.caseState.patient?.transfusedLast3Mo);
      const activeDonorIds = new Set((Store.caseState.donorUnits || []).map(u => u.id));
      const reqCc = card.method === "IAT", inelig = ptTransfused || Boolean(card.previouslyTyped);
      const rowHas = r => CE.hasAnyRowEntry(reqCc ? { r: r?.result, c: r?.cc } : { r: r?.result });
      return Boolean(
        [card.manufacturer, card.lotNumber, card.posCtrl?.lotNumber, card.posCtrl?.cellId, card.negCtrl?.lotNumber, card.negCtrl?.cellId].some(v => String(v || "").trim()) ||
        card.previouslyTyped || (!inelig && rowHas(card.patient)) || rowHas(card.posCtrl) || rowHas(card.negCtrl) ||
        Object.entries(card.donors || {}).some(([uid, d]) => activeDonorIds.has(uid) && rowHas(d))
      );
    },
    hasAnyPhenotypeData() {
      return Object.keys(Store.caseState.phenotyping || {}).some(ag => Actions.hasPhenotypeCardData(ag));
    },
    removePhenotypeCard(ag, suspectedList = []) {
      if (Store.caseState.phenotyping && ag in Store.caseState.phenotyping) delete Store.caseState.phenotyping[ag];
      if (suspectedList.includes(ag)) {
        Store.caseState.phenoDismissed ||= [];
        if (!Store.caseState.phenoDismissed.includes(ag)) Store.caseState.phenoDismissed.push(ag);
      }
      if (Store.ui.activeReactionTarget?.scope === `pheno:${ag}`) Store.ui.activeReactionTarget = null;
      if (Store.ui.activeFieldFocus?.key?.startsWith(`pheno:${ag}:`)) Store.ui.activeFieldFocus = null;
      Actions.invalidateInvestigationCache();
    },
    removeAllPhenotypeCards(suspectedList = []) {
      Store.caseState.phenotyping = {};
      Store.caseState.phenoDismissed = [...new Set([...(Store.caseState.phenoDismissed || []), ...suspectedList])];
      if (Store.ui.activeReactionTarget?.scope?.startsWith("pheno:")) Store.ui.activeReactionTarget = null;
      if (Store.ui.activeFieldFocus?.key?.startsWith("pheno:")) Store.ui.activeFieldFocus = null;
      Actions.invalidateInvestigationCache();
    },
    addDonorUnit(prefill = {}) {
      const effAbo = Actions.getLastInvestigationResult().aboRhResult?.effectiveAboRh || "";
      const unit = { id: Utils.generateId("du"), unitNumber: prefill.unitNumber || "", aboRh: prefill.aboRh || effAbo, reactions: prefill.reactions || {} };
      (Store.caseState.donorUnits ||= []).push(unit);
      Actions.invalidateInvestigationCache();
      return unit;
    },
    updateDonorUnitField(unitId, field, value) {
      const unit = (Store.caseState.donorUnits || []).find(u => u.id === unitId);
      if (!unit) return null;
      unit[field] = value; Actions.invalidateInvestigationCache();
      return unit;
    },
    removeDonorUnit(unitId) {
      Store.caseState.donorUnits = (Store.caseState.donorUnits || []).filter(u => u.id !== unitId);
      Object.values(Store.caseState.phenotyping || {}).forEach(c => { if (c?.donors && unitId in c.donors) delete c.donors[unitId]; });
      if (Store.ui.activeReactionTarget?.cellId === unitId) Store.ui.activeReactionTarget = null;
      Actions.invalidateInvestigationCache();
    },
    setCrossmatchMethod(nextMethod) {
      if (!Config.XM_METHODS[nextMethod]) return;
      const nextPhases = Config.XM_METHODS[nextMethod].phases;
      Store.caseState.crossmatch = { ...(Store.caseState.crossmatch || { historyOfIrregularAb: false }), method: nextMethod };
      (Store.caseState.donorUnits || []).forEach(u => { u.reactions = Utils.pruneSingleRowReactions(u.reactions || {}, nextPhases); });
      Actions.invalidateInvestigationCache();
    },
    setCrossmatchHistoryIrregularAb(checked) {
      Store.caseState.crossmatch = { ...(Store.caseState.crossmatch || { method: "LISS" }), historyOfIrregularAb: Boolean(checked) };
      Actions.invalidateInvestigationCache();
    },
    clearCrossmatchReactions() {
      (Store.caseState.donorUnits || []).forEach(u => { u.reactions = {}; });
      if (Store.ui.activeReactionTarget?.scope === "xm") Store.ui.activeReactionTarget = null;
      Actions.invalidateInvestigationCache();
    },
    clearDat() {
      Store.caseState.dat = makeEmptyDat();
      if (Store.ui.activeReactionTarget?.scope === "dat") Store.ui.activeReactionTarget = null;
      Actions.invalidateInvestigationCache();
    },
    setDatDiffPerformed(checked) {
      Store.caseState.dat ||= makeEmptyDat();
      Store.caseState.dat.diffPerformed = Boolean(checked);
      if (!checked) {
        Store.caseState.dat.igg = { imm: "", cc: "" };
        Store.caseState.dat.c3 = { imm: "", fiveMin: "", cc: "" };
        if (Store.ui.activeReactionTarget?.scope === "dat" && (Store.ui.activeReactionTarget.rowType === "igg" || Store.ui.activeReactionTarget.rowType === "c3")) {
          Store.ui.activeReactionTarget = null;
        }
      }
      Actions.invalidateInvestigationCache();
    },
    reconcileActiveLots() {
      let changed = false;
      [["screen", "Screen", "screenMethod", "screenLotId"], ["panel", "Panel", "panelMethod", "panelLotId"]].forEach(([key, type, mKey, lKey]) => {
        if (Store.caseState.missingLotNotices?.[key]) return;
        const conc = Utils.getRequiredConcentration(Store.caseState[mKey]);
        const matching = Store.library.filter(l => l.type === type && l.concentration === conc);
        if (!matching.some(l => l.id === Store.caseState[lKey])) { Store.caseState[lKey] = matching[0]?.id || ""; changed = true; }
      });
      if (changed) Actions.invalidateInvestigationCache();
    },
    setMethodFor(role, nextMethod) {
      const isPanel = role === "panel", type = isPanel ? "Panel" : "Screen";
      const mKey = `${role}Method`, lKey = `${role}LotId`, rKey = `${role}Reactions`;
      const reqConc = Utils.getRequiredConcentration(nextMethod), nextPhases = Config.METHOD_PHASES[nextMethod] || ["GEL"];
      const activeLot = Store.library.find(l => l.id === Store.caseState[lKey]);
      Store.caseState[mKey] = nextMethod;
      delete Store.caseState.missingLotNotices[role];
      if (!activeLot || activeLot.concentration !== reqConc) {
        const nextLot = Store.library.find(l => l.type === type && l.concentration === reqConc && !Utils.isExpiredDate(l.expDate))
          || Store.library.find(l => l.type === type && l.concentration === reqConc);
        Store.caseState[lKey] = nextLot?.id || "";
        Store.caseState[`${role}LotUserSelected`] = false;
        Store.caseState[rKey] = {};
        if (isPanel) Object.assign(Store.caseState, { panelAutocontrol: {}, phenoDismissed: [], selectedCombo: null, selectedComboIndex: 0 });
        Store.ui.activeReactionTarget = null;
        TM.UI.showToast(`${type} method set to ${nextMethod} (${reqConc} lots only).`, "info");
      } else {
        Store.caseState[rKey] = Utils.pruneReactionsToPhases(Store.caseState[rKey], nextPhases);
        if (isPanel) Store.caseState.panelAutocontrol = Utils.pruneSingleRowReactions(Store.caseState.panelAutocontrol, nextPhases);
      }
      Actions.invalidateInvestigationCache();
    },
    setScreenMethod: (m) => Actions.setMethodFor("screen", m),
    setPanelMethod: (m) => Actions.setMethodFor("panel", m),
    setScreenLot(lotId) {
      Object.assign(Store.caseState, { screenLotId: lotId, screenLotUserSelected: Boolean(lotId), screenReactions: {} });
      delete Store.caseState.missingLotNotices.screen;
      Store.ui.activeReactionTarget = null;
      Actions.invalidateInvestigationCache();
    },
    setPanelLot(lotId) {
      Object.assign(Store.caseState, { panelLotId: lotId, panelLotUserSelected: Boolean(lotId), panelReactions: {}, phenoDismissed: [], selectedCombo: null, selectedComboIndex: 0 });
      delete Store.caseState.missingLotNotices.panel;
      Store.ui.activeReactionTarget = null;
      Actions.invalidateInvestigationCache();
    },
    setReactionValue(scope, rowType, cellId, phase, value) {
      if (scope === "abo") {
        const t = (Store.caseState.aboRhTyping ||= makeEmptyAboRhTyping());
        if (rowType === "forward") (t.forward ||= { antiA: "", antiB: "", antiAB: "" })[phase] = value;
        else if (rowType === "reverse") (t.reverse ||= { a1Cells: "", bCells: "" })[phase] = value;
        else if (rowType === "rh") (t.rh ||= { antiD: "", control: "" })[phase] = value;
      } else if (scope === "weakd") {
        const t = (Store.caseState.aboRhTyping ||= makeEmptyAboRhTyping());
        const wd = (t.weakD ||= { performed: false, antiD: "", control: "", antiDCc: "", controlCc: "" });
        wd[phase] = value;
        if (!Config.NOT_TESTED_GRADES.has(lowTrim(value))) wd.performed = true;
      } else if (scope === "screen") (Store.caseState.screenReactions[cellId] ||= {})[phase] = value;
      else if (scope === "panel") (rowType === "autocontrol" ? (Store.caseState.panelAutocontrol ||= {}) : (Store.caseState.panelReactions[cellId] ||= {}))[phase] = value;
      else if (scope.startsWith("pheno:")) {
        const card = Actions.ensurePhenotypeCard(scope.slice(6));
        if (rowType === "donor") ((card.donors ||= {})[cellId] ||= { result: "", cc: "" })[phase] = value;
        else if (rowType === "patient") (card.patient ||= { result: "", cc: "" })[phase] = value;
        else if (rowType === "posCtrl" || rowType === "negCtrl") (card[rowType] ||= { lotNumber: "", cellId: "", result: "", cc: "" })[phase] = value;
      } else if (scope === "xm") {
        const unit = (Store.caseState.donorUnits || []).find(u => u.id === cellId);
        if (unit) (unit.reactions ||= {})[phase] = value;
      } else if (scope === "dat") {
        const d = (Store.caseState.dat ||= makeEmptyDat());
        if (rowType === "poly") (d.poly ||= { imm: "", fiveMin: "", cc: "" })[phase] = value;
        else if (rowType === "saline") (d.saline ||= { imm: "", fiveMin: "" })[phase] = value;
        else if (rowType === "igg") {
          (d.igg ||= { imm: "", cc: "" })[phase] = value;
          if (!Config.NOT_TESTED_GRADES.has(lowTrim(value))) d.diffPerformed = true;
        } else if (rowType === "c3") {
          (d.c3 ||= { imm: "", fiveMin: "", cc: "" })[phase] = value;
          if (!Config.NOT_TESTED_GRADES.has(lowTrim(value))) d.diffPerformed = true;
        }
      } else {
        const cell = Store.caseState.selectedCells.find(s => s.id === scope)?.cells.find(c => c.cellId === cellId);
        if (cell) (cell.reactions ||= {})[phase] = value;
      }
      Actions.invalidateInvestigationCache();
    },
    syncExternalLibraryLots(externalLots, { respectPreviouslySeeded = true, replaceAll = false, version = "" } = {}) {
      const lots = Array.isArray(externalLots) ? externalLots : [];
      if (replaceAll) {
        Store.library = lots.map(l => Utils.deepClone(l));
        const seeded = new Set(lots.map(Storage.getLotIdentityKey));
        const saved = Storage.saveLibrary(Store.library);
        Storage.saveSeededLotKeys(seeded);
        if (version) Storage.saveLibraryVersion(version);
        Store.hadSavedLibraryOnBoot = true;
        Actions.reconcileActiveLots(); Actions.invalidateInvestigationCache();
        return { addedCount: Store.library.length, updatedCount: 0, totalExternal: lots.length, saved };
      }
      const savedVersion = Storage.loadLibraryVersion();
      const versionChanged = Boolean(version && version !== savedVersion);
      const seededKeys = Storage.loadSeededLotKeys();
      const existingByKey = new Map(Store.library.map((l, idx) => [Storage.getLotIdentityKey(l), idx]));
      const usedIds = new Set(Store.library.map(l => l.id));
      let addedCount = 0, updatedCount = 0;
      lots.forEach(ext => {
        const key = Storage.getLotIdentityKey(ext);
        if (existingByKey.has(key)) {
          seededKeys.add(key);
          if (versionChanged) {
            const idx = existingByKey.get(key);
            const prevId = Store.library[idx].id;
            Store.library[idx] = { ...Utils.deepClone(ext), id: prevId };
            updatedCount++;
          }
          return;
        }
        if (respectPreviouslySeeded && Store.hadSavedLibraryOnBoot && seededKeys.has(key) && !versionChanged) return;
        const copy = Utils.deepClone(ext);
        if (usedIds.has(copy.id)) copy.id = Utils.generateId("lot");
        usedIds.add(copy.id);
        Store.library.push(copy);
        existingByKey.set(key, Store.library.length - 1);
        seededKeys.add(key);
        addedCount++;
      });
      let saved = true;
      if (addedCount > 0 || updatedCount > 0 || !Store.hadSavedLibraryOnBoot) {
        saved = Storage.saveLibrary(Store.library);
        Store.hadSavedLibraryOnBoot = true;
      }
      if (lots.length > 0) Storage.saveSeededLotKeys(seededKeys);
      if (version) Storage.saveLibraryVersion(version);
      if (addedCount > 0 || updatedCount > 0) { Actions.reconcileActiveLots(); Actions.invalidateInvestigationCache(); }
      return { addedCount, updatedCount, totalExternal: lots.length, saved };
    },
    async hydrateExternalLibraryOnStartup() {
      const loaded = await Storage.loadExternalLibraryLots();
      Store.externalLibraryCache = loaded.lots;
      Store.externalLibrarySource = loaded.source;
      if (loaded.lots.length === 0) return { ...loaded, addedCount: 0, updatedCount: 0, saved: true };
      const merged = Actions.syncExternalLibraryLots(loaded.lots, { respectPreviouslySeeded: true, version: loaded.version });
      return { ...loaded, ...merged };
    },
    async loadDemoCase() {
      const findKDemoLots = () => {
        const hasKPosAndNeg = (lot, minPos, minNeg) => {
          const pos = (lot.cells || []).filter(c => CE.normalizeAntigenVal(c.antigens?.K) === "+").length;
          const neg = (lot.cells || []).filter(c => CE.normalizeAntigenVal(c.antigens?.K) === "0").length;
          return pos >= minPos && neg >= minNeg;
        };
        const pick = (preferredLotNum, type, conc, minPos, minNeg) => {
          const pool = Store.library.filter(l => l.type === type && l.concentration === conc && hasKPosAndNeg(l, minPos, minNeg));
          return pool.find(l => l.lotNumber === preferredLotNum) || pool[0] || null;
        };
        const screenLot = pick("8SR2701", "Screen", "0.8%", 1, 1);
        const panelLot = pick("8PA2701", "Panel", "0.8%", 3, 3) || pick("8PA2701", "Panel", "0.8%", 1, 1);
        const selectedPool = Store.library.filter(l => l.type === "Selected Cells" && l.concentration === "0.8%" &&
          (l.cells || []).filter(c => CE.normalizeAntigenVal(c.antigens?.K) === "0" && CE.normalizeAntigenVal(c.antigens?.Jsa) === "0" && CE.normalizeAntigenVal(c.antigens?.Jsb) === "+").length >= 2);
        const selectedLot = selectedPool.find(l => l.lotNumber === "8PB2701") || selectedPool[0] || null;
        const ctrlLot = pick("3SR2701", "Screen", "3-5%", 1, 1) || pick("8SR2701", "Screen", "0.8%", 1, 1) || panelLot;
        return { screenLot, panelLot, selectedLot, ctrlLot };
      };
      let { screenLot, panelLot, selectedLot, ctrlLot } = findKDemoLots();
      let libSaved = true;
      if (!screenLot || !panelLot || !selectedLot) {
        const loaded = Store.externalLibraryCache.length > 0
          ? { lots: Store.externalLibraryCache, source: Store.externalLibrarySource }
          : await Storage.loadExternalLibraryLots();
        if (loaded.lots.length > 0) {
          Store.externalLibraryCache = loaded.lots;
          Store.externalLibrarySource = loaded.source;
          const merged = Actions.syncExternalLibraryLots(loaded.lots, { respectPreviouslySeeded: false, version: loaded.version });
          libSaved = merged.saved;
          ({ screenLot, panelLot, selectedLot, ctrlLot } = findKDemoLots());
        }
      }
      if (!screenLot || !panelLot) {
        return { ok: false, libSaved, message: "Demo Case requires at least one 0.8% Screen and one 0.8% Panel with K+ and K- cells in your Antigram Library." };
      }
      const kPosCtrlCell = ctrlLot?.cells?.find(c => CE.normalizeAntigenVal(c.antigens?.K) === "+");
      const kNegCtrlCell = ctrlLot?.cells?.find(c => CE.normalizeAntigenVal(c.antigens?.K) === "0");
      const demoSelectedBlocks = selectedLot ? [{
        id: "sc_demo_jsb",
        lotId: selectedLot.id,
        name: selectedLot.name,
        lotNumber: selectedLot.lotNumber,
        concentration: selectedLot.concentration,
        expDate: selectedLot.expDate,
        method: "GEL IAT",
        cells: selectedLot.cells
          .filter(c => CE.normalizeAntigenVal(c.antigens?.K) === "0" && CE.normalizeAntigenVal(c.antigens?.Jsa) === "0" && CE.normalizeAntigenVal(c.antigens?.Jsb) === "+")
          .slice(0, 2)
          .map(c => ({ ...Utils.deepClone(c), reactions: { GEL: "0" } })),
      }] : [];
      const d1 = "du_demo_1", d2 = "du_demo_2";
      Store.caseState = {
        patient: { name: "Doe, John", mrn: "354987", dob: "1978-04-12", tsNumber: "156", specimenType: "adult", aboRh: "O Pos", collectionDate: "2026-12-13", testingDate: "2026-12-13", techInitials: "CC", transfusedLast3Mo: false },
        aboRhTyping: {
          forward: { antiA: "0", antiB: "0", antiAB: "0" },
          reverse: { a1Cells: "3+", bCells: "3+" },
          rh: { antiD: "3+", control: "0" },
          weakD: { performed: false, antiD: "", control: "", antiDCc: "", controlCc: "" },
        },
        screenMethod: "GEL IAT",
        screenLotId: screenLot.id,
        screenLotUserSelected: false,
        screenReactions: Object.fromEntries(screenLot.cells.map(c => [c.cellId, { GEL: CE.normalizeAntigenVal(c.antigens?.K) === "+" ? "2" : "0" }])),
        panelMethod: "GEL IAT",
        panelLotId: panelLot.id,
        panelLotUserSelected: false,
        panelReactions: Object.fromEntries(panelLot.cells.map(c => [c.cellId, { GEL: CE.normalizeAntigenVal(c.antigens?.K) === "+" ? "2" : "0" }])),
        panelAutocontrol: { GEL: "0" }, selectedCells: demoSelectedBlocks,
        phenotyping: {
          K: {
            manufacturer: "DBL", lotNumber: "K 41577", method: "IS", previouslyTyped: false,
            patient: { result: "0", cc: "" },
            posCtrl: { lotNumber: ctrlLot?.lotNumber || "", cellId: kPosCtrlCell?.cellId || "", result: "3+", cc: "" },
            negCtrl: { lotNumber: ctrlLot?.lotNumber || "", cellId: kNegCtrlCell?.cellId || "", result: "0", cc: "" },
            donors: { [d1]: { result: "0", cc: "" }, [d2]: { result: "3+", cc: "" } },
          },
        },
        donorUnits: [
          { id: d1, unitNumber: "C0510 20 254523", aboRh: "O Pos", reactions: { "37°C": "0", AHG: "0", CC: "3+" } },
          { id: d2, unitNumber: "C0518 20 547158", aboRh: "O Pos", reactions: { "37°C": "0", AHG: "2+", CC: "" } },
        ],
        phenoDismissed: [], crossmatch: { method: "LISS", historyOfIrregularAb: false }, dat: makeEmptyDat(), selectedCombo: null, selectedComboIndex: 0, missingLotNotices: {},
      };
      Store.ui.activeReactionTarget = null; Store.ui.activeFieldFocus = null;
      Actions.invalidateInvestigationCache();
      return { ok: true, libSaved, screenLotNumber: screenLot.lotNumber, panelLotNumber: panelLot.lotNumber };
    },
    addLibraryLot(lot) {
      Store.library.push(lot);
      const saved = Storage.saveLibrary(Store.library);
      Actions.reconcileActiveLots(); Actions.invalidateInvestigationCache();
      return saved;
    },
    saveEditedLot(draftLot) {
      const idx = Store.libraryUi.editingLotId ? Store.library.findIndex(l => l.id === Store.libraryUi.editingLotId) : -1;
      if (idx >= 0) Store.library[idx] = draftLot; else Store.library.push(draftLot);
      const savedLotNum = draftLot.lotNumber, saved = Storage.saveLibrary(Store.library);
      clearEditorUiState(); Actions.reconcileActiveLots(); Actions.invalidateInvestigationCache();
      return { saved, savedLotNum };
    },
    duplicateLibraryLot(lotId) {
      const src = Store.library.find(l => l.id === lotId);
      if (!src) return null;
      const copy = { ...Utils.deepClone(src), id: Utils.generateId("lot"), lotNumber: src.lotNumber + "-COPY" };
      Store.library.push(copy);
      const saved = Storage.saveLibrary(Store.library);
      Actions.invalidateInvestigationCache();
      return { copy, saved };
    },
    deleteLibraryLot(lotId) {
      const lot = Store.library.find(l => l.id === lotId);
      if (!lot) return null;
      Store.library = Store.library.filter(l => l.id !== lot.id);
      Store.libraryUi.expandedLotIds.delete(lot.id);
      if (Store.libraryUi.editingLotId === lot.id) clearEditorUiState();
      if (Store.caseState.screenLotId === lot.id) Object.assign(Store.caseState, { screenLotId: "", screenReactions: {} });
      if (Store.caseState.panelLotId === lot.id) Object.assign(Store.caseState, { panelLotId: "", panelReactions: {}, selectedCombo: null, selectedComboIndex: 0 });
      const saved = Storage.saveLibrary(Store.library);
      Actions.reconcileActiveLots(); Actions.invalidateInvestigationCache();
      return { lot, saved };
    },
    async reloadExternalLibraryLots() {
      const loaded = await Storage.loadExternalLibraryLots();
      Store.externalLibraryCache = loaded.lots;
      Store.externalLibrarySource = loaded.source;
      if (loaded.lots.length === 0) return { addedCount: 0, updatedCount: 0, totalExternal: 0, source: loaded.source, saved: true };
      const res = Actions.syncExternalLibraryLots(loaded.lots, { respectPreviouslySeeded: false, version: loaded.version });
      return { ...res, source: loaded.source };
    },
    saveSettingsDraft() {
      Store.settings = Storage.normalizeSettings(Store.settingsUi.draft);
      const saved = Storage.saveSettings(Store.settings);
      Store.settingsUi.draft = Utils.deepClone(Store.settings); Store.settingsUi.dirty = false;
      Actions.invalidateInvestigationCache();
      return saved;
    },
    discardSettingsDraft() { Store.settingsUi.draft = Utils.deepClone(Store.settings); Store.settingsUi.dirty = false; },
    resetSettingsDraftToDefaults() {
      Store.settingsUi.draft = Config.buildDefaultSettings();
      Store.settingsUi.dirty = !Storage.areSettingsEqual(Store.settings, Store.settingsUi.draft);
    },
    async clearAllCache() {
      try { Object.values(Config.STORAGE_KEYS).forEach(k => localStorage.removeItem(k)); } catch (err) { console.warn("Cache clear warning:", err); }
      Store.settings = Config.buildDefaultSettings();
      Store.settingsUi.draft = Utils.deepClone(Store.settings);
      Store.settingsUi.dirty = false; Store.settingsUi.filterText = ""; Store.settingsUi.modifiedOnly = false;
      ["expandedSections", "expandedAntigens", "expandedCategories", "expandedSystems"].forEach(k => Store.settingsUi[k].clear());
      Store.hadSavedLibraryOnBoot = false;
      const loaded = await Storage.loadExternalLibraryLots();
      Store.externalLibraryCache = loaded.lots;
      Store.externalLibrarySource = loaded.source;
      const { saved: savedLib } = Actions.syncExternalLibraryLots(loaded.lots, { replaceAll: true, version: loaded.version });
      clearEditorUiState(); Store.libraryUi.expandedLotIds.clear();
      $("lotEditorCard").classList.add("hidden");
      Store.caseState = createFreshCaseState(); Store.ui.activeReactionTarget = null; Store.ui.activeFieldFocus = null;
      Actions.invalidateInvestigationCache(); Actions.reconcileActiveLots();
      TM.UI.renderLibraryTable(); TM.UI.renderSettingsTab(); TM.UI.renderAll();
      TM.UI.showToast(
        savedLib
          ? `Cleared browser cache, reset settings, and reloaded ${Store.library.length} lot(s) from antigram_library.`
          : `Cleared cache in memory (${Store.library.length} lot(s) loaded), but browser storage save failed.`,
        savedLib ? "ok" : "warn"
      );
    },
    importCasePayload(parsed) {
      const normRxns = raw => isPlainObj(raw) ? Object.fromEntries(Object.entries(raw).filter(([p]) => Utils.isSafeObjectKey(p)).map(([p, g]) => [p, g === null || g === undefined ? "" : String(g)])) : {};
      const normRxnsMap = raw => isPlainObj(raw) ? Object.fromEntries(Object.entries(raw).filter(([c, r]) => Utils.isSafeObjectKey(c) && isPlainObj(r)).map(([c, r]) => [c, normRxns(r)])) : {};
      const cs = parsed?.caseState;
      if (!isPlainObj(cs) || !isPlainObj(cs.patient)) throw new Error("Invalid case JSON format.");

      const snapshots = isPlainObj(parsed.lotSnapshots) ? parsed.lotSnapshots : {}, restoredNames = [], missingLotNotices = {};
      let storageSaveFailed = false;
      const ensureLot = (lotId, snapshot, roleKey, roleLabel, hasRxns) => {
        if (!lotId) return "";
        const safeId = Utils.isSafeId(lotId) ? lotId : "";
        if (safeId && Store.library.some(l => l.id === safeId)) return safeId;
        if (isPlainObj(snapshot) && Array.isArray(snapshot.cells) && snapshot.cells.length > 0) {
          const norm = Storage.normalizeLotRecord({ ...snapshot, id: safeId || Utils.generateId("lot") });
          Store.library.push(norm);
          if (!Storage.saveLibrary(Store.library)) storageSaveFailed = true;
          restoredNames.push(`${norm.name} (${norm.lotNumber})`);
          return norm.id;
        }
        if (hasRxns) missingLotNotices[roleKey] = `Imported case referenced ${roleLabel} lot "${String(lotId)}", which is not in your library. Reactions were preserved but not applied to another lot — import the original lot or select a replacement lot.`;
        return "";
      };

      const panelMethod = Config.METHOD_PHASES[cs.panelMethod] ? cs.panelMethod : "GEL IAT";
      const screenMethod = Config.METHOD_PHASES[cs.screenMethod] ? cs.screenMethod : "GEL IAT";
      const screenRxns = normRxnsMap(cs.screenReactions);
      const panelRxns = normRxnsMap(cs.panelReactions);
      const resolvedScreenLotId = ensureLot(cs.screenLotId, snapshots.screenLot, "screen", "Screen", Object.values(screenRxns).some(CE.hasAnyRowEntry));
      const resolvedPanelLotId = ensureLot(cs.panelLotId, snapshots.panelLot, "panel", "Panel", Object.values(panelRxns).some(CE.hasAnyRowEntry));
      const panelAc = normRxns(cs.panelAutocontrol);

      const donorIdMap = new Map();
      const importedDonors = Array.isArray(cs.donorUnits) ? cs.donorUnits.filter(isPlainObj).map(u => {
        const rawId = typeof u.id === "string" ? u.id : "", safeId = Utils.sanitizeId(rawId, "du");
        if (rawId && rawId !== safeId) donorIdMap.set(rawId, safeId);
        return { id: safeId, unitNumber: String(u.unitNumber ?? ""), aboRh: String(u.aboRh ?? ""), reactions: normRxns(u.reactions) };
      }) : [];

      const importedPheno = {};
      if (isPlainObj(cs.phenotyping)) {
        Object.entries(cs.phenotyping).forEach(([k, card]) => {
          if (!Utils.isSafeObjectKey(k) || !isPlainObj(card)) return;
          const cleanDonors = {};
          if (isPlainObj(card.donors)) {
            Object.entries(card.donors).forEach(([dk, dv]) => {
              const mk = donorIdMap.get(dk) || dk;
              if (Utils.isSafeObjectKey(mk) && isPlainObj(dv)) cleanDonors[mk] = { result: String(dv.result ?? ""), cc: String(dv.cc ?? "") };
            });
          }
          const normCtrl = cr => ({ lotNumber: String(cr?.lotNumber ?? ""), cellId: String(cr?.cellId ?? ""), result: String(cr?.result ?? ""), cc: String(cr?.cc ?? "") });
          importedPheno[k] = {
            manufacturer: String(card.manufacturer ?? ""), lotNumber: String(card.lotNumber ?? ""),
            method: Config.PHENO_METHODS.includes(card.method) ? card.method : "IS", previouslyTyped: Boolean(card.previouslyTyped),
            patient: { result: String(card.patient?.result ?? ""), cc: String(card.patient?.cc ?? "") },
            posCtrl: normCtrl(card.posCtrl), negCtrl: normCtrl(card.negCtrl), donors: cleanDonors,
          };
        });
      }

      const importedSelectedCells = (Array.isArray(cs.selectedCells) ? cs.selectedCells : []).filter(isPlainObj).map(sc => ({
        id: Utils.sanitizeId(sc.id, "sc"), lotId: Utils.isSafeId(sc.lotId) ? sc.lotId : "",
        name: String(sc.name ?? "").trim() || "Selected Cells", method: Config.METHOD_PHASES[sc.method] ? sc.method : "GEL IAT",
        concentration: Config.VALID_CONCENTRATIONS.has(sc.concentration) ? sc.concentration : "0.8%",
        lotNumber: String(sc.lotNumber ?? "").trim(), expDate: String(sc.expDate ?? "").trim(),
        cells: Array.isArray(sc.cells) ? sc.cells.filter(isPlainObj).map(c => ({
          cellId: String(c.cellId ?? ""), rh: String(c.rh ?? ""), donor: String(c.donor ?? ""),
          antigens: Utils.cleanAntigenMap(c.antigens), reactions: normRxns(c.reactions),
        })) : [],
      }));

      const importedCombo = Array.isArray(cs.selectedCombo) ? cs.selectedCombo.filter(Utils.isSafeObjectKey) : [];
      const rawTyping = isPlainObj(cs.aboRhTyping) ? cs.aboRhTyping : {};
      const importedTyping = {
        forward: {
          antiA: String(rawTyping.forward?.antiA ?? ""),
          antiB: String(rawTyping.forward?.antiB ?? ""),
          antiAB: String(rawTyping.forward?.antiAB ?? ""),
        },
        reverse: {
          a1Cells: String(rawTyping.reverse?.a1Cells ?? ""),
          bCells: String(rawTyping.reverse?.bCells ?? ""),
        },
        rh: {
          antiD: String(rawTyping.rh?.antiD ?? ""),
          control: String(rawTyping.rh?.control ?? ""),
        },
        weakD: {
          performed: Boolean(rawTyping.weakD?.performed),
          antiD: String(rawTyping.weakD?.antiD ?? ""),
          control: String(rawTyping.weakD?.control ?? ""),
          antiDCc: String(rawTyping.weakD?.antiDCc ?? ""),
          controlCc: String(rawTyping.weakD?.controlCc ?? ""),
        },
      };

      const rawDat = isPlainObj(cs.dat) ? cs.dat : {};
      const importedDat = {
        poly: { imm: String(rawDat.poly?.imm ?? ""), fiveMin: String(rawDat.poly?.fiveMin ?? ""), cc: String(rawDat.poly?.cc ?? "") },
        saline: { imm: String(rawDat.saline?.imm ?? ""), fiveMin: String(rawDat.saline?.fiveMin ?? "") },
        diffPerformed: Boolean(rawDat.diffPerformed),
        igg: { imm: String(rawDat.igg?.imm ?? ""), cc: String(rawDat.igg?.cc ?? "") },
        c3: { imm: String(rawDat.c3?.imm ?? ""), fiveMin: String(rawDat.c3?.fiveMin ?? ""), cc: String(rawDat.c3?.cc ?? "") },
      };

      Store.caseState = {
        patient: {
          name: String(cs.patient.name ?? ""), mrn: String(cs.patient.mrn ?? ""), dob: String(cs.patient.dob ?? ""), tsNumber: String(cs.patient.tsNumber ?? ""),
          specimenType: hasOwn(Config.SPECIMEN_TYPES, cs.patient.specimenType) ? cs.patient.specimenType : "adult",
          aboRh: Config.ABO_RH_OPTIONS.includes(cs.patient.aboRh) ? cs.patient.aboRh : "",
          collectionDate: String(cs.patient.collectionDate ?? ""), testingDate: String(cs.patient.testingDate ?? ""),
          techInitials: String(cs.patient.techInitials ?? ""), transfusedLast3Mo: Boolean(cs.patient.transfusedLast3Mo),
        },
        aboRhTyping: importedTyping,
        screenMethod, screenLotId: resolvedScreenLotId, screenLotUserSelected: Boolean(cs.screenLotUserSelected), screenReactions: screenRxns,
        panelMethod, panelLotId: resolvedPanelLotId, panelLotUserSelected: Boolean(cs.panelLotUserSelected), panelReactions: panelRxns, panelAutocontrol: panelAc,
        selectedCells: importedSelectedCells, phenotyping: importedPheno,
        phenoDismissed: Array.isArray(cs.phenoDismissed) ? cs.phenoDismissed.filter(Utils.isSafeObjectKey) : [],
        donorUnits: importedDonors,
        crossmatch: {
          method: Config.XM_METHODS[cs.crossmatch?.method] ? cs.crossmatch.method : "LISS",
          historyOfIrregularAb: Boolean(cs.crossmatch?.historyOfIrregularAb),
        },
        dat: importedDat,
        selectedCombo: importedCombo.length > 0 ? importedCombo : null,
        selectedComboIndex: Number.isInteger(cs.selectedComboIndex) ? cs.selectedComboIndex : 0, missingLotNotices,
      };

      Store.ui.activeReactionTarget = null; Store.ui.activeFieldFocus = null;
      Actions.invalidateInvestigationCache(); Actions.reconcileActiveLots();
      TM.UI.renderLibraryTable(); TM.UI.renderAll();

      if (storageSaveFailed) TM.UI.showToast("Case imported, but restored reagent lot(s) could not be saved to browser storage (quota/privacy limit).", "warn");
      else if (Object.keys(missingLotNotices).length > 0) TM.UI.showToast("Case imported with missing reagent lot(s) — check Data Validation before interpreting.", "warn");
      else if (restoredNames.length > 0) TM.UI.showToast(`Case imported and restored lot snapshot(s): ${restoredNames.join(", ")}.`, "ok");
      else TM.UI.showToast("Imported investigation case JSON.", "ok");

      if (isPlainObj(parsed.settings)) {
        const importedSettings = Storage.normalizeSettings(parsed.settings);
        if (!Storage.areSettingsEqual(Store.settings, importedSettings)) {
          TM.UI.openConfirm(
            "Apply Imported Case Settings?",
            `This case was saved with different exclusion/marking settings:\n\n${Storage.describeSettingsDiff(Store.settings, importedSettings)}\n\nApply these settings to your workbench?`,
            () => {
              Store.settings = importedSettings;
              const saved = Storage.saveSettings(Store.settings);
              Store.settingsUi.draft = Utils.deepClone(Store.settings); Store.settingsUi.dirty = false;
              Actions.invalidateInvestigationCache(); TM.UI.renderSettingsTab(); TM.UI.renderAll();
              TM.UI.showToast(saved ? "Applied imported case settings." : "Applied imported settings for this session, but browser storage save failed.", saved ? "ok" : "warn");
            },
            { confirmText: "Apply Case Settings", cancelText: "Keep Current Settings", confirmClass: "btn-primary" }
          );
        }
      }
    },
  };

  Object.assign(TM, {
    Store, Actions, createFreshCaseState, clearEditorUiState,
    bootState: { isFileBoot: _isFileBoot, bootBundle: _bootBundle },
  });
})(window.TM = window.TM || {});
