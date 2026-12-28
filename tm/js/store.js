(function (TM) {
  "use strict";

  const {
    hasOwn, isPlainObj, lowTrim,
    makeEmptyAboRhTyping, makeEmptyPhenoCard, makeEmptyDat,
    Config, Utils, CE, Storage,
  } = TM;

  const _hadSavedLibOnBoot = Storage.hasSavedLibrary();
  const _isFileBoot = typeof location === "undefined" || location.protocol === "file:";
  const _bootBundle = _isFileBoot ? Storage.loadBundledLibraryLots() : { lots: [], source: "none", failedCount: 0 };

  const copyFromSchema = (template, raw) => {
    const src = isPlainObj(raw) ? raw : {};
    return Object.fromEntries(Object.entries(template).map(([k, def]) => {
      const v = src[k];
      if (typeof def === "boolean") return [k, Boolean(v)];
      if (isPlainObj(def)) return [k, copyFromSchema(def, v)];
      return [k, v === null || v === undefined ? "" : String(v)];
    }));
  };
  const hasAnyValues = (vals) => vals.some(v => !Config.NOT_TESTED_GRADES.has(lowTrim(v)));
  const collectDroppedPhases = (rows, nextPhases) => {
    const nextSet = new Set(nextPhases), dropped = new Set();
    rows.forEach(row => Object.entries(row || {}).forEach(([p, g]) => {
      if (!nextSet.has(p) && !Config.NOT_TESTED_GRADES.has(lowTrim(g))) dropped.add(p);
    }));
    return [...dropped];
  };
  const clearTargetScopes = (...scopes) => {
    if (scopes.includes(Store.ui.activeReactionTarget?.scope)) Store.ui.activeReactionTarget = null;
  };
  const clearEditorUiState = () => Object.assign(Store.libraryUi, { editingLotId: null, editorDraft: null, editorDirty: false });
  const isMatchingLotForRole = (lotId, type, method) => {
    if (!lotId) return true;
    const lot = Store.library.find(l => l.id === lotId);
    return Boolean(lot && lot.type === type && lot.concentration === Utils.getRequiredConcentration(method));
  };

  const Store = {
    settings: Storage.loadSettings(),
    library: Storage.loadLibrary(),
    externalLibraryCache: _bootBundle.lots,
    externalLibrarySource: _bootBundle.source,
    hadSavedLibraryOnBoot: _hadSavedLibOnBoot,
    caseState: null,
    lastInvestigationResult: null,
    ui: {
      activeReactionTarget: null, confirmCallback: null, confirmCancelCallback: null, modalReturnFocus: new Map(),
      activeTab: "type-screen", tabScrollY: { "type-screen": 0, investigation: 0, crossmatch: 0, dat: 0, settings: 0 },
      summaryBarVisible: false, stickyValidationVisible: false,
      validationOpen: false, stickyValidationOpen: false,
      showTsScreenAntigram: false, showNegInvScreenAntigram: false,
      renderedValidationIssues: [], caseExported: false,
    },
    settingsUi: {
      draft: null, dirty: false,
      expandedSections: new Set(), expandedAntigens: new Set(), expandedCategories: new Set(), expandedSystems: new Set(),
      filterText: "", modifiedOnly: false,
    },
    libraryUi: {
      editingLotId: null, editorDraft: null, editorDirty: false, editorClickCycle: false,
      libSort: { key: "type", dir: "asc" }, expandedLotIds: new Set(),
      search: "", typeFilter: "ALL", concFilter: "ALL",
    },
  };
  Store.settingsUi.draft = Utils.deepClone(Store.settings);

  function createFreshCaseState() {
    const findDef = type => (
      Store.library.find(l => l.type === type && l.concentration === "0.8%" && !Utils.isExpiredDate(l.expDate)) ||
      Store.library.find(l => l.type === type && l.concentration === "0.8%")
    )?.id || "";
    return {
      patient: { name: "", mrn: "", dob: "", tsNumber: "", specimenType: "adult", collectionDate: "", testingDate: "", techInitials: "", transfusedLast3Mo: false },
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

  const Actions = {
    invalidateInvestigationCache() { Store.lastInvestigationResult = null; Store.ui.caseExported = false; },
    getLastInvestigationResult: () => (Store.lastInvestigationResult ||= CE.runInvestigation(Store.caseState, Store.library, Store.settings)),
    hasScreenReactions: () => Object.values(Store.caseState.screenReactions || {}).some(CE.hasAnyRowEntry),
    hasPanelReactions: () => Object.values(Store.caseState.panelReactions || {}).some(CE.hasAnyRowEntry) || CE.hasAnyRowEntry(Store.caseState.panelAutocontrol),
    hasCrossmatchReactions: () => (Store.caseState.donorUnits || []).some(u => CE.hasAnyRowEntry(u.reactions)),
    hasWeakDReactions() {
      const wd = Store.caseState.aboRhTyping?.weakD;
      return Boolean(wd && hasAnyValues([wd.antiD, wd.control, wd.antiDCc, wd.controlCc]));
    },
    hasDatDiffReactions() {
      const d = Store.caseState.dat;
      return Boolean(d && hasAnyValues([d.igg?.imm, d.igg?.cc, d.c3?.imm, d.c3?.fiveMin, d.c3?.cc]));
    },
    hasSelectedBlockReactions: (scId) => Boolean((Store.caseState.selectedCells || []).find(s => s.id === scId)?.cells?.some(c => CE.hasAnyRowEntry(c.reactions))),
    getDonorUnitDataSummary(unitId) {
      const unit = (Store.caseState.donorUnits || []).find(u => u.id === unitId);
      if (!unit) return { exists: false, hasXm: false, hasPheno: false, hasMeta: false, hasAnyData: false, phenoAntigens: [] };
      const hasXm = CE.hasAnyRowEntry(unit.reactions), phenoAntigens = [];
      Object.entries(Store.caseState.phenotyping || {}).forEach(([ag, card]) => {
        const dRow = card?.donors?.[unitId];
        if (dRow && CE.hasAnyRowEntry(card.method === "IAT" ? { r: dRow.result, c: dRow.cc } : { r: dRow.result })) phenoAntigens.push(ag);
      });
      const hasPheno = phenoAntigens.length > 0, hasMeta = Boolean(String(unit.unitNumber || "").trim());
      return { exists: true, unit, hasXm, hasPheno, hasMeta, hasAnyData: hasXm || hasPheno || hasMeta, phenoAntigens };
    },
    willMethodChangeDropReactions(role, nextMethod) {
      const isPanel = role === "panel", hasRxns = isPanel ? Actions.hasPanelReactions() : Actions.hasScreenReactions();
      if (!hasRxns) return { willDrop: false, scope: "none", droppedPhases: [] };
      const activeLot = Store.library.find(l => l.id === Store.caseState[`${role}LotId`]);
      if (!activeLot || activeLot.concentration !== Utils.getRequiredConcentration(nextMethod)) return { willDrop: true, scope: "all", droppedPhases: [] };
      const rows = [...Object.values(Store.caseState[`${role}Reactions`] || {}), ...(isPanel ? [Store.caseState.panelAutocontrol] : [])];
      const dropped = collectDroppedPhases(rows, Config.METHOD_PHASES[nextMethod] || ["GEL"]);
      return dropped.length > 0 ? { willDrop: true, scope: "phases", droppedPhases: dropped } : { willDrop: false, scope: "none", droppedPhases: [] };
    },
    willXmMethodChangeDropReactions(nextMethod) {
      if (!Config.XM_METHODS[nextMethod]) return { willDrop: false, droppedPhases: [] };
      const dropped = collectDroppedPhases((Store.caseState.donorUnits || []).map(u => u.reactions), Config.XM_METHODS[nextMethod].phases);
      return { willDrop: dropped.length > 0, droppedPhases: dropped };
    },
    hasUnsavedCaseData() {
      const cs = Store.caseState, p = cs.patient;
      return Boolean(
        p.name.trim() || p.mrn.trim() || p.dob?.trim() || p.tsNumber.trim() || (p.specimenType && p.specimenType !== "adult") ||
        p.collectionDate || p.testingDate || p.techInitials.trim() || p.transfusedLast3Mo ||
        CE.hasAnyAboRhEntry(cs.aboRhTyping) || Actions.hasScreenReactions() || Actions.hasPanelReactions() ||
        cs.selectedCells.length > 0 || Object.keys(cs.phenotyping || {}).length > 0 ||
        (cs.donorUnits || []).length > 0 || Boolean(cs.crossmatch?.historyOfIrregularAb) || CE.hasAnyDatEntry(cs.dat)
      );
    },
    setPatientField(key, value) { Store.caseState.patient[key] = value; Actions.invalidateInvestigationCache(); },
    clearCase() {
      Store.caseState = createFreshCaseState();
      Store.ui.activeReactionTarget = null; Store.ui.showTsScreenAntigram = false; Store.ui.showNegInvScreenAntigram = false;
      Actions.invalidateInvestigationCache();
    },
    clearAboRhTyping() { Store.caseState.aboRhTyping = makeEmptyAboRhTyping(); clearTargetScopes("abo", "weakd"); Actions.invalidateInvestigationCache(); },
    setWeakDPerformed(checked) {
      const wd = ((Store.caseState.aboRhTyping ||= makeEmptyAboRhTyping()).weakD ||= makeEmptyAboRhTyping().weakD);
      wd.performed = Boolean(checked);
      if (!checked) { Object.assign(wd, { antiD: "", control: "", antiDCc: "", controlCc: "" }); clearTargetScopes("weakd"); }
      Actions.invalidateInvestigationCache();
    },
    clearScreenReactions() { Store.caseState.screenReactions = {}; clearTargetScopes("screen"); Actions.invalidateInvestigationCache(); },
    clearPanelReactions() { Object.assign(Store.caseState, { panelReactions: {}, panelAutocontrol: {}, phenoDismissed: [], selectedCombo: null, selectedComboIndex: 0 }); clearTargetScopes("panel"); Actions.invalidateInvestigationCache(); },
    addSelectedCellsBlock(block) { Store.caseState.selectedCells.push(block); Actions.invalidateInvestigationCache(); },
    removeSelectedCellsBlock(scId) { Store.caseState.selectedCells = Store.caseState.selectedCells.filter(s => s.id !== scId); clearTargetScopes(scId); Actions.invalidateInvestigationCache(); },
    selectAntibodyCombo(comboList, comboIdx) { Store.caseState.selectedCombo = comboList; Store.caseState.selectedComboIndex = Number(comboIdx) || 0; Actions.invalidateInvestigationCache(); },
    ensurePhenotypeCard(ag) {
      Store.caseState.phenotyping ||= {};
      if (Array.isArray(Store.caseState.phenoDismissed)) Store.caseState.phenoDismissed = Store.caseState.phenoDismissed.filter(x => x !== ag);
      Store.caseState.phenotyping[ag] ||= makeEmptyPhenoCard();
      Actions.invalidateInvestigationCache();
      return Store.caseState.phenotyping[ag];
    },
    updatePhenotypeMeta(ag, field, value) {
      const card = Actions.ensurePhenotypeCard(ag); card[field] = value;
      if (field === "method" && value !== "IAT") [card.patient, card.posCtrl, card.negCtrl, ...Object.values(card.donors || {})].forEach(r => { if (r) r.cc = ""; });
      Actions.invalidateInvestigationCache(); return card;
    },
    updatePhenotypeControl(ag, ctrlKey, field, value) {
      const card = Actions.ensurePhenotypeCard(ag);
      (card[ctrlKey] ||= { lotNumber: "", cellId: "", result: "", cc: "" })[field] = value;
      Actions.invalidateInvestigationCache(); return card;
    },
    setPhenotypePreviouslyTyped(ag, checked) { const card = Actions.ensurePhenotypeCard(ag); card.previouslyTyped = Boolean(checked); Actions.invalidateInvestigationCache(); return card; },
    autofillPhenotypeControls(ag, lotId) {
      const lot = Store.library.find(l => l.id === lotId); if (!lot) return null;
      const card = Actions.ensurePhenotypeCard(ag);
      const posCells = lot.cells.filter(c => CE.normalizeAntigenVal(c.antigens?.[ag]) === "+");
      const hetPos = posCells.find(c => CE.determineZygosity(c, ag) === "/"), chosenPos = hetPos || posCells[0] || null;
      const chosenNeg = lot.cells.find(c => CE.normalizeAntigenVal(c.antigens?.[ag]) === "0") || null;
      if (chosenPos) Object.assign(card.posCtrl, { lotNumber: lot.lotNumber, cellId: chosenPos.cellId });
      if (chosenNeg) Object.assign(card.negCtrl, { lotNumber: lot.lotNumber, cellId: chosenNeg.cellId });
      Actions.invalidateInvestigationCache();
      return { lot, chosenPos, chosenNeg, hetPos };
    },
    hasPhenotypeCardData(ag) {
      const card = Store.caseState.phenotyping?.[ag]; if (!card) return false;
      const activeDonorIds = new Set((Store.caseState.donorUnits || []).map(u => u.id));
      const reqCc = card.method === "IAT", inelig = Boolean(Store.caseState.patient?.transfusedLast3Mo) || Boolean(card.previouslyTyped);
      const rowHas = r => CE.hasAnyRowEntry(reqCc ? { r: r?.result, c: r?.cc } : { r: r?.result });
      return Boolean(
        [card.manufacturer, card.lotNumber, card.posCtrl?.lotNumber, card.posCtrl?.cellId, card.negCtrl?.lotNumber, card.negCtrl?.cellId].some(v => String(v || "").trim()) ||
        card.previouslyTyped || (!inelig && rowHas(card.patient)) || rowHas(card.posCtrl) || rowHas(card.negCtrl) ||
        Object.entries(card.donors || {}).some(([uid, d]) => activeDonorIds.has(uid) && rowHas(d))
      );
    },
    hasAnyPhenotypeData: () => Object.keys(Store.caseState.phenotyping || {}).some(Actions.hasPhenotypeCardData),
    removePhenotypeCard(ag, suspectedList = []) {
      delete Store.caseState.phenotyping?.[ag];
      if (suspectedList.includes(ag)) Store.caseState.phenoDismissed = [...new Set([...(Store.caseState.phenoDismissed || []), ag])];
      clearTargetScopes(`pheno:${ag}`); Actions.invalidateInvestigationCache();
    },
    removeAllPhenotypeCards(suspectedList = []) {
      Store.caseState.phenotyping = {};
      Store.caseState.phenoDismissed = [...new Set([...(Store.caseState.phenoDismissed || []), ...suspectedList])];
      if (Store.ui.activeReactionTarget?.scope?.startsWith("pheno:")) Store.ui.activeReactionTarget = null;
      Actions.invalidateInvestigationCache();
    },
    addDonorUnit(prefill = {}) {
      const unit = { id: Utils.generateId("du"), unitNumber: prefill.unitNumber || "", aboRh: prefill.aboRh || Actions.getLastInvestigationResult().aboRhResult?.finalAboRh || "", reactions: prefill.reactions || {} };
      (Store.caseState.donorUnits ||= []).push(unit); Actions.invalidateInvestigationCache(); return unit;
    },
    updateDonorUnitField(unitId, field, value) {
      const unit = (Store.caseState.donorUnits || []).find(u => u.id === unitId); if (!unit) return null;
      unit[field] = value; Actions.invalidateInvestigationCache(); return unit;
    },
    removeDonorUnit(unitId) {
      Store.caseState.donorUnits = (Store.caseState.donorUnits || []).filter(u => u.id !== unitId);
      Object.values(Store.caseState.phenotyping || {}).forEach(c => { delete c?.donors?.[unitId]; });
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
    setCrossmatchHistoryIrregularAb(checked) { Store.caseState.crossmatch = { ...(Store.caseState.crossmatch || { method: "LISS" }), historyOfIrregularAb: Boolean(checked) }; Actions.invalidateInvestigationCache(); },
    clearCrossmatchReactions() { (Store.caseState.donorUnits || []).forEach(u => { u.reactions = {}; }); clearTargetScopes("xm"); Actions.invalidateInvestigationCache(); },
    clearDat() { Store.caseState.dat = makeEmptyDat(); clearTargetScopes("dat"); Actions.invalidateInvestigationCache(); },
    setDatDiffPerformed(checked) {
      const d = (Store.caseState.dat ||= makeEmptyDat()); d.diffPerformed = Boolean(checked);
      if (!checked) {
        d.igg = { imm: "", cc: "" }; d.c3 = { imm: "", fiveMin: "", cc: "" };
        if (Store.ui.activeReactionTarget?.scope === "dat" && ["igg", "c3"].includes(Store.ui.activeReactionTarget.rowType)) Store.ui.activeReactionTarget = null;
      }
      Actions.invalidateInvestigationCache();
    },
    reconcileActiveLots() {
      let changed = false;
      [["screen", "Screen"], ["panel", "Panel"]].forEach(([key, type]) => {
        if (Store.caseState.missingLotNotices?.[key]) return;
        const method = Store.caseState[`${key}Method`], reqConc = Utils.getRequiredConcentration(method);
        const curId = Store.caseState[`${key}LotId`];
        const matching = Store.library.filter(l => l.type === type && l.concentration === reqConc);
        if (matching.some(l => l.id === curId)) return;
        const hasCellRxns = Object.values(Store.caseState[`${key}Reactions`] || {}).some(CE.hasAnyRowEntry);
        if (hasCellRxns) {
          const curLot = Store.library.find(l => l.id === curId);
          const desc = curLot
            ? `${type} lot "${curLot.lotNumber || curLot.id}" (${curLot.type}, ${curLot.concentration}) is incompatible with ${method} (${reqConc} required)`
            : `${type} lot "${String(curId || "unselected")}" is missing from your library`;
          Store.caseState[`${key}LotId`] = "";
          Store.caseState[`${key}LotUserSelected`] = false;
          Store.caseState.missingLotNotices ||= {};
          Store.caseState.missingLotNotices[key] = `${desc}. Existing reactions were preserved and not applied to another lot — restore the original lot or select a replacement lot.`;
          changed = true;
          return;
        }
        const nextLot = matching.find(l => !Utils.isExpiredDate(l.expDate)) || matching[0];
        const nextId = nextLot?.id || "";
        if (curId !== nextId) {
          Store.caseState[`${key}LotId`] = nextId;
          Store.caseState[`${key}LotUserSelected`] = false;
          changed = true;
        }
      });
      if (changed) Actions.invalidateInvestigationCache();
    },
    setMethodFor(role, nextMethod) {
      const isPanel = role === "panel", type = isPanel ? "Panel" : "Screen";
      const reqConc = Utils.getRequiredConcentration(nextMethod), nextPhases = Config.METHOD_PHASES[nextMethod] || ["GEL"];
      const activeLot = Store.library.find(l => l.id === Store.caseState[`${role}LotId`]);
      Store.caseState[`${role}Method`] = nextMethod; delete Store.caseState.missingLotNotices[role];
      if (!activeLot || activeLot.concentration !== reqConc) {
        const nextLot = Store.library.find(l => l.type === type && l.concentration === reqConc && !Utils.isExpiredDate(l.expDate)) || Store.library.find(l => l.type === type && l.concentration === reqConc);
        Store.caseState[`${role}LotId`] = nextLot?.id || ""; Store.caseState[`${role}LotUserSelected`] = false; Store.caseState[`${role}Reactions`] = {};
        if (isPanel) Object.assign(Store.caseState, { panelAutocontrol: {}, phenoDismissed: [], selectedCombo: null, selectedComboIndex: 0 });
        Store.ui.activeReactionTarget = null;
        TM.UI.showToast(`${type} method set to ${nextMethod} (${reqConc} lots only).`, "info");
      } else {
        Store.caseState[`${role}Reactions`] = Utils.pruneReactionsToPhases(Store.caseState[`${role}Reactions`], nextPhases);
        if (isPanel) Store.caseState.panelAutocontrol = Utils.pruneSingleRowReactions(Store.caseState.panelAutocontrol, nextPhases);
      }
      Actions.invalidateInvestigationCache();
    },
    setScreenMethod: (m) => Actions.setMethodFor("screen", m),
    setPanelMethod: (m) => Actions.setMethodFor("panel", m),
    setScreenLot(lotId) {
      if (!isMatchingLotForRole(lotId, "Screen", Store.caseState.screenMethod)) return false;
      Object.assign(Store.caseState, { screenLotId: lotId, screenLotUserSelected: Boolean(lotId), screenReactions: {} });
      delete Store.caseState.missingLotNotices.screen;
      clearTargetScopes("screen");
      Actions.invalidateInvestigationCache();
      return true;
    },
    setPanelLot(lotId) {
      if (!isMatchingLotForRole(lotId, "Panel", Store.caseState.panelMethod)) return false;
      Object.assign(Store.caseState, {
        panelLotId: lotId,
        panelLotUserSelected: Boolean(lotId),
        panelReactions: {},
        phenoDismissed: [],
        selectedCombo: null,
        selectedComboIndex: 0,
      });
      delete Store.caseState.missingLotNotices.panel;
      clearTargetScopes("panel");
      Actions.invalidateInvestigationCache();
      return true;
    },
    setReactionValue(scope, rowType, cellId, phase, value) {
      if (scope === "abo" || scope === "weakd") {
        const t = (Store.caseState.aboRhTyping ||= makeEmptyAboRhTyping());
        const key = scope === "weakd" ? "weakD" : rowType;
        const row = (t[key] ||= makeEmptyAboRhTyping()[key]);
        row[phase] = value;
        if (scope === "weakd" && !Config.NOT_TESTED_GRADES.has(lowTrim(value))) row.performed = true;
      } else if (scope === "screen") (Store.caseState.screenReactions[cellId] ||= {})[phase] = value;
      else if (scope === "panel") (rowType === "autocontrol" ? (Store.caseState.panelAutocontrol ||= {}) : (Store.caseState.panelReactions[cellId] ||= {}))[phase] = value;
      else if (scope.startsWith("pheno:")) {
        const card = Actions.ensurePhenotypeCard(scope.slice(6));
        const row = rowType === "donor" ? ((card.donors ||= {})[cellId] ||= { result: "", cc: "" }) : (card[rowType] ||= makeEmptyPhenoCard()[rowType]);
        if (row) row[phase] = value;
      } else if (scope === "xm") {
        const unit = (Store.caseState.donorUnits || []).find(u => u.id === cellId);
        if (unit) (unit.reactions ||= {})[phase] = value;
      } else if (scope === "dat") {
        const d = (Store.caseState.dat ||= makeEmptyDat());
        (d[rowType] ||= makeEmptyDat()[rowType])[phase] = value;
        if ((rowType === "igg" || rowType === "c3") && !Config.NOT_TESTED_GRADES.has(lowTrim(value))) d.diffPerformed = true;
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
        const saved = Storage.saveLibrary(Store.library);
        Storage.saveSeededLotKeys(new Set(lots.map(Storage.getLotIdentityKey)));
        if (version) Storage.saveLibraryVersion(version);
        Store.hadSavedLibraryOnBoot = true; Actions.reconcileActiveLots(); Actions.invalidateInvestigationCache();
        return { addedCount: Store.library.length, updatedCount: 0, totalExternal: lots.length, saved };
      }
      const versionChanged = Boolean(version && version !== Storage.loadLibraryVersion());
      const seededKeys = Storage.loadSeededLotKeys();
      const existingByKey = new Map(Store.library.map((l, idx) => [Storage.getLotIdentityKey(l), idx]));
      const usedIds = new Set(Store.library.map(l => l.id));
      let addedCount = 0, updatedCount = 0;
      lots.forEach(ext => {
        const key = Storage.getLotIdentityKey(ext);
        if (existingByKey.has(key)) {
          seededKeys.add(key);
          if (versionChanged) { const idx = existingByKey.get(key); Store.library[idx] = { ...Utils.deepClone(ext), id: Store.library[idx].id }; updatedCount++; }
          return;
        }
        if (respectPreviouslySeeded && Store.hadSavedLibraryOnBoot && seededKeys.has(key) && !versionChanged) return;
        const copy = Utils.deepClone(ext); if (usedIds.has(copy.id)) copy.id = Utils.generateId("lot");
        usedIds.add(copy.id); Store.library.push(copy); existingByKey.set(key, Store.library.length - 1); seededKeys.add(key); addedCount++;
      });
      const saved = (addedCount > 0 || updatedCount > 0 || !Store.hadSavedLibraryOnBoot) ? (Store.hadSavedLibraryOnBoot = true, Storage.saveLibrary(Store.library)) : true;
      if (lots.length > 0) Storage.saveSeededLotKeys(seededKeys);
      if (version) Storage.saveLibraryVersion(version);
      if (addedCount > 0 || updatedCount > 0) { Actions.reconcileActiveLots(); Actions.invalidateInvestigationCache(); }
      return { addedCount, updatedCount, totalExternal: lots.length, saved };
    },
    async hydrateExternalLibraryOnStartup() {
      const loaded = await Storage.loadExternalLibraryLots();
      Store.externalLibraryCache = loaded.lots; Store.externalLibrarySource = loaded.source;
      if (!loaded.lots.length) return { ...loaded, addedCount: 0, updatedCount: 0, saved: true };
      return { ...loaded, ...Actions.syncExternalLibraryLots(loaded.lots, { respectPreviouslySeeded: true, version: loaded.version }) };
    },
    addLibraryLot(lot) { Store.library.push(lot); const saved = Storage.saveLibrary(Store.library); Actions.reconcileActiveLots(); Actions.invalidateInvestigationCache(); return saved; },
    saveEditedLot(draftLot) {
      const idx = Store.libraryUi.editingLotId ? Store.library.findIndex(l => l.id === Store.libraryUi.editingLotId) : -1;
      if (idx >= 0) Store.library[idx] = draftLot; else Store.library.push(draftLot);
      const saved = Storage.saveLibrary(Store.library);
      clearEditorUiState(); Actions.reconcileActiveLots(); Actions.invalidateInvestigationCache();
      return { saved, savedLotNum: draftLot.lotNumber };
    },
    duplicateLibraryLot(lotId) {
      const src = Store.library.find(l => l.id === lotId); if (!src) return null;
      const copy = { ...Utils.deepClone(src), id: Utils.generateId("lot"), lotNumber: src.lotNumber + "-COPY" };
      Store.library.push(copy); const saved = Storage.saveLibrary(Store.library); Actions.invalidateInvestigationCache();
      return { copy, saved };
    },
    deleteLibraryLot(lotId) {
      const lot = Store.library.find(l => l.id === lotId); if (!lot) return null;
      Store.library = Store.library.filter(l => l.id !== lot.id);
      Store.libraryUi.expandedLotIds.delete(lot.id);
      if (Store.libraryUi.editingLotId === lot.id) clearEditorUiState();
      if (Store.caseState.screenLotId === lot.id) {
        Object.assign(Store.caseState, { screenLotId: "", screenLotUserSelected: false, screenReactions: {} });
        delete Store.caseState.missingLotNotices?.screen;
        clearTargetScopes("screen");
      }
      if (Store.caseState.panelLotId === lot.id) {
        Object.assign(Store.caseState, { panelLotId: "", panelLotUserSelected: false, panelReactions: {}, panelAutocontrol: {}, phenoDismissed: [], selectedCombo: null, selectedComboIndex: 0 });
        delete Store.caseState.missingLotNotices?.panel;
        clearTargetScopes("panel");
      }
      const saved = Storage.saveLibrary(Store.library); Actions.reconcileActiveLots(); Actions.invalidateInvestigationCache();
      return { lot, saved };
    },
    async reloadExternalLibraryLots() {
      const loaded = await Storage.loadExternalLibraryLots();
      Store.externalLibraryCache = loaded.lots; Store.externalLibrarySource = loaded.source;
      if (!loaded.lots.length) return { addedCount: 0, updatedCount: 0, totalExternal: 0, source: loaded.source, saved: true };
      return { ...Actions.syncExternalLibraryLots(loaded.lots, { respectPreviouslySeeded: false, version: loaded.version }), source: loaded.source };
    },
    saveSettingsDraft() {
      Store.settings = Storage.normalizeSettings(Store.settingsUi.draft);
      const saved = Storage.saveSettings(Store.settings);
      Store.settingsUi.draft = Utils.deepClone(Store.settings); Store.settingsUi.dirty = false;
      Actions.invalidateInvestigationCache(); return saved;
    },
    discardSettingsDraft() { Store.settingsUi.draft = Utils.deepClone(Store.settings); Store.settingsUi.dirty = false; },
    resetSettingsDraftToDefaults() { Store.settingsUi.draft = Config.buildDefaultSettings(); Store.settingsUi.dirty = !Storage.areSettingsEqual(Store.settings, Store.settingsUi.draft); },
    async clearAllCache() {
      try { Object.values(Config.STORAGE_KEYS).forEach(k => localStorage.removeItem(k)); } catch (err) { console.warn("Cache clear warning:", err); }
      Store.settings = Config.buildDefaultSettings(); Store.settingsUi.draft = Utils.deepClone(Store.settings);
      Object.assign(Store.settingsUi, { dirty: false, filterText: "", modifiedOnly: false });
      ["expandedSections", "expandedAntigens", "expandedCategories", "expandedSystems"].forEach(k => Store.settingsUi[k].clear());
      Store.hadSavedLibraryOnBoot = false;
      const loaded = await Storage.loadExternalLibraryLots();
      Store.externalLibraryCache = loaded.lots; Store.externalLibrarySource = loaded.source;
      const { saved: savedLib } = Actions.syncExternalLibraryLots(loaded.lots, { replaceAll: true, version: loaded.version });
      clearEditorUiState(); Store.libraryUi.expandedLotIds.clear();
      Store.caseState = createFreshCaseState(); Store.ui.activeReactionTarget = null;
      Actions.invalidateInvestigationCache(); Actions.reconcileActiveLots(); TM.UI.renderAll();
      TM.UI.showToast(savedLib ? `Cleared browser cache, reset settings, and reloaded ${Store.library.length} lot(s) from antigram_library.` : `Cleared cache in memory (${Store.library.length} lot(s) loaded), but browser storage save failed.`, savedLib ? "ok" : "warn");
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
          restoredNames.push(`${norm.name} (${norm.lotNumber})`); return norm.id;
        }
        if (hasRxns) missingLotNotices[roleKey] = `Imported case referenced ${roleLabel} lot "${String(lotId)}", which is not in your library. Reactions were preserved but not applied to another lot — import the original lot or select a replacement lot.`;
        return "";
      };

      const screenRxns = normRxnsMap(cs.screenReactions), panelRxns = normRxnsMap(cs.panelReactions);
      const donorIdMap = new Map();
      const importedDonors = (Array.isArray(cs.donorUnits) ? cs.donorUnits : []).filter(isPlainObj).map(u => {
        const rawId = typeof u.id === "string" ? u.id : "", safeId = Utils.sanitizeId(rawId, "du");
        const rawAbo = String(u.aboRh ?? "").trim();
        if (rawId && rawId !== safeId) donorIdMap.set(rawId, safeId);
        return { id: safeId, unitNumber: String(u.unitNumber ?? ""), aboRh: Config.ABO_RH_OPTIONS.includes(rawAbo) ? rawAbo : "", reactions: normRxns(u.reactions) };
      });
      const importedPheno = {};
      if (isPlainObj(cs.phenotyping)) Object.entries(cs.phenotyping).forEach(([k, card]) => {
        if (!Utils.isSafeObjectKey(k) || !isPlainObj(card)) return;
        const cleanDonors = {};
        if (isPlainObj(card.donors)) Object.entries(card.donors).forEach(([dk, dv]) => {
          const mk = donorIdMap.get(dk) || dk;
          if (Utils.isSafeObjectKey(mk) && isPlainObj(dv)) cleanDonors[mk] = { result: String(dv.result ?? ""), cc: String(dv.cc ?? "") };
        });
        importedPheno[k] = {
          ...copyFromSchema(makeEmptyPhenoCard(), card),
          method: Config.PHENO_METHODS.includes(card.method) ? card.method : "IS",
          donors: cleanDonors,
        };
      });
      const importedCombo = Array.isArray(cs.selectedCombo) ? cs.selectedCombo.filter(Utils.isSafeObjectKey) : [];
      const freshPt = createFreshCaseState().patient;
      Store.caseState = {
        patient: {
          ...copyFromSchema(freshPt, cs.patient),
          specimenType: hasOwn(Config.SPECIMEN_TYPES, cs.patient.specimenType) ? cs.patient.specimenType : "adult",
        },
        aboRhTyping: copyFromSchema(makeEmptyAboRhTyping(), cs.aboRhTyping),
        screenMethod: Config.METHOD_PHASES[cs.screenMethod] ? cs.screenMethod : "GEL IAT",
        screenLotId: ensureLot(cs.screenLotId, snapshots.screenLot, "screen", "Screen", Object.values(screenRxns).some(CE.hasAnyRowEntry)),
        screenLotUserSelected: Boolean(cs.screenLotUserSelected), screenReactions: screenRxns,
        panelMethod: Config.METHOD_PHASES[cs.panelMethod] ? cs.panelMethod : "GEL IAT",
        panelLotId: ensureLot(cs.panelLotId, snapshots.panelLot, "panel", "Panel", Object.values(panelRxns).some(CE.hasAnyRowEntry)),
        panelLotUserSelected: Boolean(cs.panelLotUserSelected), panelReactions: panelRxns, panelAutocontrol: normRxns(cs.panelAutocontrol),
        selectedCells: (Array.isArray(cs.selectedCells) ? cs.selectedCells : []).filter(isPlainObj).map(sc => ({
          id: Utils.sanitizeId(sc.id, "sc"), lotId: Utils.isSafeId(sc.lotId) ? sc.lotId : "",
          name: String(sc.name ?? "").trim() || "Selected Cells", method: Config.METHOD_PHASES[sc.method] ? sc.method : "GEL IAT",
          concentration: Config.VALID_CONCENTRATIONS.has(sc.concentration) ? sc.concentration : "0.8%",
          lotNumber: String(sc.lotNumber ?? "").trim(), expDate: String(sc.expDate ?? "").trim(),
          cells: (Array.isArray(sc.cells) ? sc.cells : []).filter(isPlainObj).map(c => ({ cellId: String(c.cellId ?? ""), rh: String(c.rh ?? ""), donor: String(c.donor ?? ""), antigens: Utils.cleanAntigenMap(c.antigens), reactions: normRxns(c.reactions) })),
        })),
        phenotyping: importedPheno, phenoDismissed: Array.isArray(cs.phenoDismissed) ? cs.phenoDismissed.filter(Utils.isSafeObjectKey) : [],
        donorUnits: importedDonors,
        crossmatch: { method: Config.XM_METHODS[cs.crossmatch?.method] ? cs.crossmatch.method : "LISS", historyOfIrregularAb: Boolean(cs.crossmatch?.historyOfIrregularAb) },
        dat: copyFromSchema(makeEmptyDat(), cs.dat),
        selectedCombo: importedCombo.length > 0 ? importedCombo : null,
        selectedComboIndex: Number.isInteger(cs.selectedComboIndex) ? cs.selectedComboIndex : 0, missingLotNotices,
      };
      Store.ui.activeReactionTarget = null; Actions.invalidateInvestigationCache(); Actions.reconcileActiveLots(); TM.UI.renderAll();

      if (storageSaveFailed) TM.UI.showToast("Case imported, but restored reagent lot(s) could not be saved to browser storage (quota/privacy limit).", "warn");
      else if (Object.keys(missingLotNotices).length > 0) TM.UI.showToast("Case imported with missing reagent lot(s) — check Data Validation before interpreting.", "warn");
      else if (restoredNames.length > 0) TM.UI.showToast(`Case imported and restored lot snapshot(s): ${restoredNames.join(", ")}.`, "ok");
      else TM.UI.showToast("Imported investigation case JSON.", "ok");

      if (isPlainObj(parsed.settings)) {
        const importedSettings = Storage.normalizeSettings(parsed.settings);
        if (!Storage.areSettingsEqual(Store.settings, importedSettings)) {
          TM.UI.openConfirm("Apply Imported Case Settings?", `This case was saved with different exclusion/marking settings:\n\n${Storage.describeSettingsDiff(Store.settings, importedSettings)}\n\nApply these settings to your workbench?`, () => {
            Store.settings = importedSettings;
            const saved = Storage.saveSettings(Store.settings);
            Store.settingsUi.draft = Utils.deepClone(Store.settings); Store.settingsUi.dirty = false;
            Actions.invalidateInvestigationCache(); TM.UI.renderAll();
            TM.UI.showToast(saved ? "Applied imported case settings." : "Applied imported settings for this session, but browser storage save failed.", saved ? "ok" : "warn");
          }, { confirmText: "Apply Case Settings", cancelText: "Keep Current Settings", confirmClass: "btn-primary" });
        }
      }
    },
  };

  Object.assign(TM, { Store, Actions, createFreshCaseState, clearEditorUiState, bootState: { isFileBoot: _isFileBoot, bootBundle: _bootBundle } });
})(window.TM = window.TM || {});
