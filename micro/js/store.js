(function (Micro) {
  "use strict";

  const {
    hasOwn, isPlainObj,
    makeEmptyPatient, makeEmptySpecimen, makeEmptyPlate, makeEmptyIsolate,
    Config, Utils, CE, Storage,
  } = Micro;

  const _hadSavedLibOnBoot = Storage.hasSavedLibrary();
  const _isFileBoot = typeof location === "undefined" || location.protocol === "file:";
  const _bootBundle = _isFileBoot ? Storage.loadBundledLibrary() : { tables: [], version: "", source: "none", failedCount: 0 };

  const mergeSchema = (template, raw) => {
    const src = isPlainObj(raw) ? raw : {};
    const out = {};
    Object.entries(template).forEach(([k, def]) => {
      const v = src[k];
      if (typeof def === "boolean") out[k] = Boolean(v);
      else if (Array.isArray(def)) out[k] = Array.isArray(v) ? [...v] : [...def];
      else if (isPlainObj(def)) out[k] = mergeSchema(def, v);
      else out[k] = v === null || v === undefined ? def : String(v);
    });
    return out;
  };

  function computeNextIsolateNumber(isolates, storedNext = 2) {
    let maxFound = 1;
    for (const iso of isolates || []) {
      const m = String(iso?.label ?? "").trim().match(/^isolate\s+(\d+)$/i);
      if (m) {
        const n = Number(m[1]);
        if (Number.isSafeInteger(n) && n > maxFound) maxFound = n;
      }
    }
    const baseNext = Number.isSafeInteger(storedNext) && storedNext >= 2 ? storedNext : 2;
    return Math.max(baseNext, maxFound + 1);
  }

  function getDefaultAstParams(org, method) {
    const isAgar = method === "KB" || method === "Etest";
    if (org?.clsiTable === "2E") {
      return { media: "HTM", atmosphere: "5% CO2", hours: method === "KB" ? "16-18" : "20-24" };
    }
    if (org?.clsiTable === "2G" || org?.clsiTable === "2H-1") {
      return { media: isAgar ? "BMHA" : "LHB", atmosphere: "5% CO2", hours: "20-24" };
    }
    return { media: isAgar ? "MHA" : "CAMHB", atmosphere: "Ambient", hours: isAgar ? "16-18" : "16-20" };
  }

  function createFreshCaseState() {
    const isoId = Utils.generateId("iso");
    return {
      patient: makeEmptyPatient(),
      specimen: makeEmptySpecimen(),
      culture: { plates: [] },
      isolates: [makeEmptyIsolate(isoId, "Isolate 1")],
      activeIsolateId: isoId,
      nextIsolateNumber: 2,
    };
  }

  const Store = {
    settings: Storage.loadSettings(),
    library: Storage.loadLibrary(),
    hadSavedLibraryOnBoot: _hadSavedLibOnBoot,
    bootBundle: _bootBundle,
    caseState: createFreshCaseState(),
    lastEval: null,
    ui: {
      activeTab: "culture",
      tabScrollY: { culture: 0, identification: 0, ast: 0, mdro: 0, settings: 0 },
      activeAstTarget: null,
      confirmCallback: null,
      confirmCancelCallback: null,
      modalReturnFocus: new Map(),
      summaryBarVisible: false,
      stickyValidationVisible: false,
      validationOpen: false,
      stickyValidationOpen: false,
      renderedValidationIssues: [],
      caseExported: false,
      printTimestamp: "",
    },
    settingsUi: {
      draft: null,
      dirty: false,
      expandedSections: new Set(["policy", "library"]),
    },
    libraryUi: {
      search: "",
      groupFilter: "ALL",
      sort: { key: "table", dir: "asc" },
      expandedIds: new Set(),
    },
  };
  Store.settingsUi.draft = Utils.deepClone(Store.settings);

  const Actions = {
    invalidateCache() { Store.lastEval = null; Store.ui.caseExported = false; },
    getEvaluation() {
      if (!Store.lastEval) {
        Store.lastEval = CE.runWorkbenchEvaluation(Store.caseState, Store.library, Store.settings);
      }
      return Store.lastEval;
    },
    getActiveIsolate() {
      const list = Store.caseState.isolates || [];
      return list.find(i => i.id === Store.caseState.activeIsolateId) || list[0] || null;
    },
    setActiveIsolate(id) {
      if ((Store.caseState.isolates || []).some(i => i.id === id)) {
        Store.caseState.activeIsolateId = id;
        Store.ui.activeAstTarget = null;
      }
    },
    addIsolate() {
      const num = computeNextIsolateNumber(Store.caseState.isolates, Store.caseState.nextIsolateNumber);
      Store.caseState.nextIsolateNumber = num + 1;
      const iso = makeEmptyIsolate(Utils.generateId("iso"), `Isolate ${num}`);
      Store.caseState.isolates.push(iso);
      Store.caseState.activeIsolateId = iso.id;
      Store.ui.activeAstTarget = null;
      Actions.invalidateCache();
      return iso;
    },
    removeIsolate(id) {
      if ((Store.caseState.isolates || []).length <= 1) return false;
      Store.caseState.isolates = Store.caseState.isolates.filter(i => i.id !== id);
      if (Store.caseState.activeIsolateId === id) {
        Store.caseState.activeIsolateId = Store.caseState.isolates[0].id;
      }
      Store.ui.activeAstTarget = null;
      Actions.invalidateCache();
      return true;
    },
    hasUnsavedCaseData() {
      const ev = Actions.getEvaluation();
      return ev.hasAnyDemoInput || ev.hasAnyTestingEntry;
    },
    clearCase() {
      Store.caseState = createFreshCaseState();
      Store.ui.activeAstTarget = null;
      Actions.invalidateCache();
    },
    setPatientField(key, val) {
      Store.caseState.patient[key] = val;
      Actions.invalidateCache();
    },
    setSpecimenField(key, val) {
      Store.caseState.specimen[key] = val;
      Actions.invalidateCache();
    },
    toggleGrossFinding(code) {
      const list = Store.caseState.specimen.grossFindings || [];
      Store.caseState.specimen.grossFindings = list.includes(code)
        ? list.filter(x => x !== code)
        : [...list, code];
      Actions.invalidateCache();
    },
    setDirectSmearField(key, val) {
      const ds = Store.caseState.specimen.directSmear;
      ds[key] = val;
      if (key !== "performed") {
        ds.performed = Boolean(ds.pmnGrade || ds.secGrade || ds.organismsSeen?.trim() || ds.charcoalSwabUsed);
      }
      Actions.invalidateCache();
    },
    applySiteMediaPreset() {
      const src = Config.SPECIMEN_SOURCES[Store.caseState.specimen.source];
      if (!src) return 0;
      const media = src.defaultMedia || ["BAP/CO2", "CHOC/CO2"];
      Store.caseState.culture.plates = media.map(m => makeEmptyPlate(Utils.generateId("pl"), m));
      Actions.invalidateCache();
      return media.length;
    },
    addPlate(media = "BAP/CO2") {
      const p = makeEmptyPlate(Utils.generateId("pl"), media);
      Store.caseState.culture.plates.push(p);
      Actions.invalidateCache();
      return p;
    },
    updatePlateField(plateId, field, val) {
      const p = (Store.caseState.culture.plates || []).find(x => x.id === plateId);
      if (p) {
        p[field] = val;
        Actions.invalidateCache();
      }
    },
    removePlate(plateId) {
      Store.caseState.culture.plates = (Store.caseState.culture.plates || []).filter(x => x.id !== plateId);
      Actions.invalidateCache();
    },
    setIsolateField(key, val) {
      const iso = Actions.getActiveIsolate();
      if (!iso) return;
      if (key === "idMethod" && !hasOwn(Config.ID_METHODS, val)) return;
      const prevVal = iso[key];
      iso[key] = val;
      if (key === "label") {
        Store.caseState.nextIsolateNumber = computeNextIsolateNumber(Store.caseState.isolates, Store.caseState.nextIsolateNumber);
      }
      if (key === "confirmedOrganismId") {
        const prevOrg = Config.ORGANISM_MAP[prevVal];
        const nextOrg = Config.ORGANISM_MAP[val];
        if (prevOrg?.clsiTable !== nextOrg?.clsiTable && Object.keys(iso.ast.results || {}).length > 0) {
          iso.ast.results = {};
        }
        Object.assign(iso.ast, getDefaultAstParams(nextOrg, iso.ast.method));
        Store.ui.activeAstTarget = null;
      }
      Actions.invalidateCache();
    },
    setIsolateSubField(section, key, val) {
      const iso = Actions.getActiveIsolate();
      if (!iso?.[section]) return;
      iso[section][key] = val;
      Actions.invalidateCache();
    },
    setAstField(key, val) {
      const iso = Actions.getActiveIsolate();
      if (!iso) return;
      const prevMethod = iso.ast.method;
      iso.ast[key] = val;
      if (key === "method") {
        if ((prevMethod === "KB") !== (val === "KB") && Object.keys(iso.ast.results || {}).length > 0) {
          iso.ast.results = {};
        }
        const org = Config.ORGANISM_MAP[iso.confirmedOrganismId];
        Object.assign(iso.ast, getDefaultAstParams(org, val));
        Store.ui.activeAstTarget = null;
      }
      Actions.invalidateCache();
    },
    setAstQcField(key, val) {
      const iso = Actions.getActiveIsolate();
      if (!iso) return;
      iso.ast.qc[key] = val;
      Actions.invalidateCache();
    },
    setAstResult(code, val) {
      const iso = Actions.getActiveIsolate();
      if (!iso) return;
      iso.ast.results ||= {};
      if (String(val ?? "").trim() === "") delete iso.ast.results[code];
      else iso.ast.results[code] = String(val);
      Actions.invalidateCache();
    },
    clearAstResults() {
      const iso = Actions.getActiveIsolate();
      if (!iso) return;
      iso.ast.results = {};
      Store.ui.activeAstTarget = null;
      Actions.invalidateCache();
    },
    setMdroField(panel, key, val) {
      const iso = Actions.getActiveIsolate();
      if (!iso?.mdro?.[panel]) return;
      const prev = iso.mdro[panel][key];
      iso.mdro[panel][key] = val;
      if (panel === "vreHlar" && key === "hlarGenMethod" && prev !== val) {
        iso.mdro.vreHlar.hlarGenVal = "";
      }
      if (panel === "vreHlar" && key === "hlarStrMethod" && prev !== val) {
        iso.mdro.vreHlar.hlarStrVal = "";
        if (val !== "BHI") iso.mdro.vreHlar.hlarStr48hConfirmed = false;
      }
      Actions.invalidateCache();
    },
    toggleCarba5Band(band) {
      const iso = Actions.getActiveIsolate();
      if (!iso) return;
      const list = Array.isArray(iso.mdro.cro.carba5Bands) ? iso.mdro.cro.carba5Bands : [];
      iso.mdro.cro.carba5Bands = list.includes(band) ? list.filter(x => x !== band) : [...list, band];
      Actions.invalidateCache();
    },
    clearMdroPanel(panel) {
      const iso = Actions.getActiveIsolate();
      if (!iso) return;
      const fresh = Micro.makeEmptyMdro();
      if (fresh[panel]) iso.mdro[panel] = fresh[panel];
      Actions.invalidateCache();
    },
    importCasePayload(payload) {
      const rawCs = payload?.caseState;
      if (!isPlainObj(rawCs)) throw new Error("Missing caseState object.");
      const fresh = createFreshCaseState();
      const rawIsolates = Array.isArray(rawCs.isolates) && rawCs.isolates.length > 0
        ? rawCs.isolates.filter(isPlainObj)
        : [makeEmptyIsolate(Utils.generateId("iso"), "Isolate 1")];
      const usedIds = new Set();
      let activeCandidate = rawCs.activeIsolateId;
      const normalizedIsolates = rawIsolates.map((rawIso, idx) => {
        const rawId = Utils.sanitizeId(rawIso.id, `iso_${idx + 1}`);
        let uniqueId = rawId;
        if (usedIds.has(uniqueId)) {
          uniqueId = Utils.generateId("iso");
          while (usedIds.has(uniqueId)) uniqueId = Utils.generateId("iso");
        }
        usedIds.add(uniqueId);
        if (idx === 0 && !usedIds.has(activeCandidate)) activeCandidate = rawCs.activeIsolateId;
        const base = makeEmptyIsolate(uniqueId, rawIso.label || `Isolate ${idx + 1}`);
        const merged = mergeSchema(base, rawIso);
        merged.id = uniqueId;
        if (!hasOwn(Config.ID_METHODS, merged.idMethod)) {
          merged.idMethod = "Manual Phenotypic";
        }
        if (isPlainObj(rawIso?.ast?.results)) {
          merged.ast.results = Object.fromEntries(
            Object.entries(rawIso.ast.results).filter(([k]) => Utils.isSafeObjectKey(k)).map(([k, v]) => [k, String(v ?? "")])
          );
        }
        return merged;
      });
      const plates = Array.isArray(rawCs.culture?.plates)
        ? rawCs.culture.plates.filter(isPlainObj).map(p => mergeSchema(makeEmptyPlate(Utils.sanitizeId(p.id, "pl"), p.media || "BAP/CO2"), p))
        : [];
      const nextIsolateNumber = computeNextIsolateNumber(normalizedIsolates, Number(rawCs.nextIsolateNumber));
      Store.caseState = {
        patient: mergeSchema(fresh.patient, rawCs.patient),
        specimen: mergeSchema(fresh.specimen, rawCs.specimen),
        culture: { plates },
        isolates: normalizedIsolates,
        activeIsolateId: normalizedIsolates.some(i => i.id === activeCandidate) ? activeCandidate : normalizedIsolates[0].id,
        nextIsolateNumber,
      };
      Store.ui.activeAstTarget = null;
      Actions.invalidateCache();
    },
    saveSettingsDraft() {
      Store.settings = Storage.normalizeSettings(Utils.deepClone(Store.settingsUi.draft));
      Store.settingsUi.draft = Utils.deepClone(Store.settings);
      Store.settingsUi.dirty = false;
      Actions.invalidateCache();
      return Storage.saveSettings(Store.settings);
    },
    discardSettingsDraft() {
      Store.settingsUi.draft = Utils.deepClone(Store.settings);
      Store.settingsUi.dirty = false;
    },
    resetSettingsDefaults() {
      Store.settingsUi.draft = Config.buildDefaultSettings();
      Store.settingsUi.dirty = !Storage.areSettingsEqual(Store.settings, Store.settingsUi.draft);
    },
    applyExternalLibrary(tables, version, { forceReplace = false } = {}) {
      if (forceReplace || Store.library.length === 0) {
        Store.library = tables;
      } else {
        const byTable = new Map(Store.library.map(t => [t.table, t]));
        tables.forEach(t => { if (!byTable.has(t.table)) byTable.set(t.table, t); });
        Store.library = [...byTable.values()];
      }
      const savedLib = Storage.saveLibrary(Store.library);
      Storage.saveSeededKeys(new Set(Store.library.map(t => t.table)));
      if (version) Storage.saveLibraryVersion(version);
      Actions.invalidateCache();
      return savedLib;
    },
  };

  Object.assign(Micro, { Store, Actions, createFreshCaseState });
})(window.Micro = window.Micro || {});
