(function (Heme) {
  "use strict";

  const {
    hasOwn,
    isPlainObj,
    Config,
    Utils,
    CE,
    Storage,
    makeEmptyPatient,
    makeEmptySpecimen,
    makeEmptyCbc,
    makeEmptyMorphology,
    makeEmptyManual,
    makeEmptyHemostasis,
  } = Heme;

  const createFreshCaseState = () => ({
    patient: makeEmptyPatient(),
    specimen: makeEmptySpecimen(),
    cbc: makeEmptyCbc(),
    morphology: makeEmptyMorphology(),
    manual: makeEmptyManual(),
    hemostasis: makeEmptyHemostasis(),
  });

  const parseBool = (val, fallback) => {
    if (typeof val === "boolean") return val;
    if (val === "true" || val === 1) return true;
    if (val === "false" || val === 0) return false;
    return fallback;
  };

  const mergeSchema = (base, incoming) => {
    if (!isPlainObj(incoming)) return Utils.deepClone(base);
    const out = Utils.deepClone(base);
    Object.keys(out).forEach((k) => {
      if (!Utils.isSafeObjectKey(k) || !hasOwn(incoming, k)) return;
      const bv = out[k];
      const iv = incoming[k];
      if (isPlainObj(bv) && isPlainObj(iv)) {
        out[k] = mergeSchema(bv, iv);
      } else if (Array.isArray(bv) && Array.isArray(iv)) {
        out[k] = iv.filter((x) => typeof x === "string" || typeof x === "number").map((x) => String(x));
      } else if (typeof bv === "boolean") {
        out[k] = parseBool(iv, bv);
      } else if (typeof bv === "string") {
        if (iv === null || iv === undefined || isPlainObj(iv) || Array.isArray(iv)) out[k] = bv;
        else out[k] = String(iv);
      }
    });
    return out;
  };

  const bootBundle = Storage.loadBundledLibrary();
  const savedSettings = Storage.loadSettings();
  const hadSavedLibraryOnBoot = Storage.hasSavedLibrary();
  const savedLibrary = hadSavedLibraryOnBoot ? Storage.loadLibrary() : [];

  const Store = {
    settings: savedSettings,
    library: savedLibrary.length > 0 ? savedLibrary : bootBundle.tables,
    bootBundle,
    hadSavedLibraryOnBoot,
    caseState: createFreshCaseState(),
    evalCache: null,
    ui: {
      activeTab: "cbc",
      tabScrollY: {},
      summaryBarVisible: false,
      stickyValidationVisible: false,
      stickyValidationOpen: false,
      validationOpen: true,
      renderedValidationIssues: [],
      confirmCallback: null,
      confirmCancelCallback: null,
      modalReturnFocus: new Map(),
      caseExported: false,
      printTimestamp: "",
      diffTallyMode: false,
      diffHistory: [],
    },
    settingsUi: {
      draft: Utils.deepClone(savedSettings),
      dirty: false,
    },
    libraryUi: {
      search: "",
      categoryFilter: "all",
      sort: { key: "table", dir: "asc" },
      expandedIds: new Set(),
      editingRow: null,
    },
  };

  const VALID_WBC_FLAGS = new Set(Config.WBC_MORPH_FLAGS.map((f) => f.key));
  const VALID_INCLUSIONS = new Set(Config.RBC_INCLUSIONS.map((f) => f.key));

  const Actions = {
    invalidateCache() {
      Store.evalCache = null;
      Store.ui.caseExported = false;
    },
    getEvaluation() {
      if (!Store.evalCache) {
        Store.evalCache = CE.evaluateCase(Store.caseState, Store.library, Store.settings);
      }
      return Store.evalCache;
    },
    hasUnsavedCaseData() {
      const fresh = JSON.stringify(createFreshCaseState());
      return JSON.stringify(Store.caseState) !== fresh;
    },
    clearCase() {
      Store.caseState = createFreshCaseState();
      Store.ui.diffHistory = [];
      Store.ui.caseExported = false;
      Store.evalCache = null;
    },
    setPatientField(key, val) {
      if (!hasOwn(Store.caseState.patient, key)) return;
      Store.caseState.patient[key] = val;
      if (key === "populationProfile") {
        Store.caseState.patient.pregnant = val === "pregnancy_3rd";
      }
      Actions.invalidateCache();
    },
    setSpecimenField(key, val) {
      if (!hasOwn(Store.caseState.specimen, key)) return;
      Store.caseState.specimen[key] = val;
      if (key === "unlabeled" && !val) Store.caseState.specimen.mislabelResolvedInPerson = false;
      if (key === "citrateRecollectPlt" && String(val ?? "").trim() === "") Store.caseState.specimen.citrateSmearChecked = false;
      Actions.invalidateCache();
    },
    setCbcField(key, val) {
      if (!hasOwn(Store.caseState.cbc, key)) return;
      Store.caseState.cbc[key] = val;
      Actions.invalidateCache();
    },
    setMorphField(key, val) {
      if (!hasOwn(Store.caseState.morphology, key)) return;
      Store.caseState.morphology[key] = val;
      Actions.invalidateCache();
    },
    setDiffCount(cellKey, val) {
      if (!Utils.isSafeObjectKey(cellKey) || !hasOwn(Store.caseState.morphology.diffCounts, cellKey)) return;
      Store.caseState.morphology.diffCounts[cellKey] = String(val ?? "");
      Actions.invalidateCache();
    },
    incrementDiffCell(cellKey) {
      if (!Utils.isSafeObjectKey(cellKey) || !hasOwn(Store.caseState.morphology.diffCounts, cellKey)) return 0;
      const cur = Utils.toNumOrNull(Store.caseState.morphology.diffCounts[cellKey]) ?? 0;
      const next = Math.max(0, cur) + 1;
      Store.caseState.morphology.diffCounts[cellKey] = String(next);
      Store.ui.diffHistory.push(cellKey);
      if (Store.ui.diffHistory.length > 400) Store.ui.diffHistory.shift();
      Actions.invalidateCache();
      return next;
    },
    undoLastDiffCount() {
      const last = Store.ui.diffHistory.pop();
      if (!last || !hasOwn(Store.caseState.morphology.diffCounts, last)) return null;
      const cur = Utils.toNumOrNull(Store.caseState.morphology.diffCounts[last]) ?? 0;
      Store.caseState.morphology.diffCounts[last] = cur > 1 ? String(cur - 1) : "";
      Actions.invalidateCache();
      return last;
    },
    clearDiffCounts() {
      Store.caseState.morphology.diffCounts = makeEmptyMorphology().diffCounts;
      Store.ui.diffHistory = [];
      Actions.invalidateCache();
    },
    toggleMorphFlag(section, code) {
      if (section !== "wbcFlags" && section !== "inclusions") return;
      const allowed = section === "wbcFlags" ? VALID_WBC_FLAGS : VALID_INCLUSIONS;
      if (!allowed.has(code)) return;
      const list = Array.isArray(Store.caseState.morphology[section]) ? Store.caseState.morphology[section] : [];
      Store.caseState.morphology[section] = list.includes(code)
        ? list.filter((x) => x !== code)
        : [...list, code];
      Actions.invalidateCache();
    },
    setPoikValue(poikKey, val) {
      if (!Utils.isSafeObjectKey(poikKey)) return;
      if (!Config.POIKILOCYTES.some((p) => p.key === poikKey)) return;
      const trimmed = String(val ?? "").trim();
      if (trimmed === "") delete Store.caseState.morphology.poikilocytes[poikKey];
      else Store.caseState.morphology.poikilocytes[poikKey] = trimmed;
      Actions.invalidateCache();
    },
    setManualField(key, val) {
      if (!hasOwn(Store.caseState.manual, key)) return;
      Store.caseState.manual[key] = val;
      if (key === "hemoFluidType" && hasOwn(Config.BODY_FLUID_TYPES, val)) {
        const meta = Config.BODY_FLUID_TYPES[val];
        Store.caseState.manual.hemoDilution = meta.defaultDil;
        Store.caseState.manual.hemoSquares = meta.defaultSq;
        Store.caseState.manual.hemoRbcDilution = meta.defaultRbcDil;
        Store.caseState.manual.hemoRbcSquares = meta.defaultRbcSq;
        Store.caseState.manual.hemoRbcSquareType = meta.defaultRbcSqType;
        Store.caseState.manual.bfAppearance = "clear";
        Store.caseState.manual.bfTubeClearing = "";
        Store.caseState.manual.bfXanthochromia = false;
        Store.caseState.manual.bfCrystals = "none";
        Store.caseState.manual.bfDiff = makeEmptyManual().bfDiff;
      }
      Actions.invalidateCache();
    },
    setBfDiffField(key, val) {
      if (!hasOwn(Store.caseState.manual.bfDiff, key)) return;
      Store.caseState.manual.bfDiff[key] = String(val ?? "");
      Actions.invalidateCache();
    },
    setHemostasisField(key, val) {
      if (!hasOwn(Store.caseState.hemostasis, key)) return;
      if (key === "qcStatus" && !hasOwn(Config.COAG_QC_STATUSES, val)) return;
      if (key === "anticoagContext" && !hasOwn(Config.ANTICOAGULANT_CONTEXTS, val)) return;
      if (key === "mixTarget" && val !== "aptt" && val !== "pt") return;
      if (["hitThrombocytopenia", "hitTiming", "hitThrombosis", "hitOtherCauses"].includes(key) && !["", "0", "1", "2"].includes(val)) return;
      Store.caseState.hemostasis[key] = val;
      Actions.invalidateCache();
    },
    importCasePayload(payload) {
      if (payload?.app && payload.app !== "heme-workbench") {
        throw new Error(`Unsupported workbench JSON app "${payload.app}".`);
      }
      const rawCs = payload?.caseState;
      if (!isPlainObj(rawCs)) throw new Error("Missing caseState object.");
      const fresh = createFreshCaseState();
      const safePoik = {};
      if (isPlainObj(rawCs.morphology?.poikilocytes)) {
        Object.entries(rawCs.morphology.poikilocytes).forEach(([k, v]) => {
          if (Utils.isSafeObjectKey(k) && Config.POIKILOCYTES.some((p) => p.key === k) && Utils.toNumOrNull(v) !== null) {
            safePoik[k] = String(v);
          }
        });
      }
      const nextMorph = mergeSchema(fresh.morphology, rawCs.morphology);
      nextMorph.poikilocytes = safePoik;
      nextMorph.wbcFlags = [...new Set(nextMorph.wbcFlags.filter((k) => VALID_WBC_FLAGS.has(k)))];
      nextMorph.inclusions = [...new Set(nextMorph.inclusions.filter((k) => VALID_INCLUSIONS.has(k)))];
      if (!hasOwn(Config.SLIDE_QUALITIES, nextMorph.slideQuality)) nextMorph.slideQuality = "acceptable";
      if (!hasOwn(Config.STAIN_QUALITIES, nextMorph.stainQuality)) nextMorph.stainQuality = "acceptable";
      if (nextMorph.diffTarget !== "100" && nextMorph.diffTarget !== "200") nextMorph.diffTarget = "100";

      const nextPatient = mergeSchema(fresh.patient, rawCs.patient);
      if (!hasOwn(Config.POPULATION_PROFILES, nextPatient.populationProfile)) nextPatient.populationProfile = "adult_combined";
      if (nextPatient.populationProfile === "pregnancy_3rd") nextPatient.pregnant = true;
      if (!Config.WARDS.includes(nextPatient.ward)) nextPatient.ward = Config.WARDS[0];

      const nextSpecimen = mergeSchema(fresh.specimen, rawCs.specimen);
      if (!hasOwn(Config.TUBE_TYPES, nextSpecimen.tubeType)) nextSpecimen.tubeType = "edta";
      if (!hasOwn(Config.SPECIMEN_CONTEXTS, nextSpecimen.specimenContext)) nextSpecimen.specimenContext = "peripheral_blood";
      if (!hasOwn(Config.STORAGE_TEMPS, nextSpecimen.storageTemp)) nextSpecimen.storageTemp = "RT";

      const nextManual = mergeSchema(fresh.manual, rawCs.manual);
      if (!hasOwn(Config.BODY_FLUID_TYPES, nextManual.hemoFluidType)) nextManual.hemoFluidType = "peripheral_blood";
      if (!hasOwn(Config.BF_APPEARANCES, nextManual.bfAppearance)) nextManual.bfAppearance = "clear";
      if (!hasOwn(Config.CRYSTAL_TYPES, nextManual.bfCrystals)) nextManual.bfCrystals = "none";
      if (!["", "clears", "consistent"].includes(nextManual.bfTubeClearing)) nextManual.bfTubeClearing = "";
      if (!["straw", "icteric", "cloudy", "pink"].includes(nextManual.pcvPlasmaAppearance)) nextManual.pcvPlasmaAppearance = "straw";
      if (!["small", "large"].includes(nextManual.hemoRbcSquareType)) nextManual.hemoRbcSquareType = "small";
      if (!["unspecified", "male", "female"].includes(nextManual.esrSex)) nextManual.esrSex = "unspecified";

      const nextHemo = mergeSchema(fresh.hemostasis, rawCs.hemostasis);
      if (!hasOwn(Config.COAG_QC_STATUSES, nextHemo.qcStatus)) nextHemo.qcStatus = "pass";
      if (!hasOwn(Config.ANTICOAGULANT_CONTEXTS, nextHemo.anticoagContext)) nextHemo.anticoagContext = "none";
      if (!["aptt", "pt"].includes(nextHemo.mixTarget)) nextHemo.mixTarget = "aptt";
      for (const hk of ["hitThrombocytopenia", "hitTiming", "hitThrombosis", "hitOtherCauses"]) {
        if (!["", "0", "1", "2"].includes(nextHemo[hk])) nextHemo[hk] = "";
      }

      Store.caseState = {
        patient: nextPatient,
        specimen: nextSpecimen,
        cbc: mergeSchema(fresh.cbc, rawCs.cbc),
        morphology: nextMorph,
        manual: nextManual,
        hemostasis: nextHemo,
      };
      if (isPlainObj(payload?.settings)) {
        Store.settings = Storage.normalizeSettings(payload.settings);
        Store.settingsUi.draft = Utils.deepClone(Store.settings);
        Store.settingsUi.dirty = false;
        Storage.saveSettings(Store.settings);
      }
      Store.ui.diffHistory = [];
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
        const byTable = new Map(Store.library.map((t) => [t.table, t]));
        tables.forEach((t) => {
          if (!byTable.has(t.table)) byTable.set(t.table, t);
        });
        Store.library = [...byTable.values()];
      }
      const savedLib = Storage.saveLibrary(Store.library);
      if (version) Storage.saveLibraryVersion(version);
      Store.libraryUi.editingRow = null;
      Actions.invalidateCache();
      return savedLib;
    },
    startEditLibRow(tableId, code) {
      const tbl = Store.library.find((t) => t.id === tableId);
      const row = tbl?.rows?.find((r) => r.code === code);
      if (!tbl || !row) return false;
      Store.libraryUi.editingRow = {
        tableId,
        code,
        draft: {
          refLow: row.refLow === null ? "" : String(row.refLow),
          refHigh: row.refHigh === null ? "" : String(row.refHigh),
          critLow: row.critLow === null ? "" : String(row.critLow),
          critHigh: row.critHigh === null ? "" : String(row.critHigh),
          notes: row.notes || "",
        },
      };
      return true;
    },
    updateEditLibField(field, val) {
      const er = Store.libraryUi.editingRow;
      if (!er || !hasOwn(er.draft, field)) return;
      er.draft[field] = String(val ?? "");
    },
    cancelEditLibRow() {
      Store.libraryUi.editingRow = null;
    },
    saveEditLibRow() {
      const er = Store.libraryUi.editingRow;
      if (!er) return { ok: false, error: "No row selected for editing." };
      const tbl = Store.library.find((t) => t.id === er.tableId);
      const row = tbl?.rows?.find((r) => r.code === er.code);
      if (!tbl || !row) return { ok: false, error: "Target reference row not found." };
      const parseLim = (rawVal, label) => {
        const s = String(rawVal ?? "").trim();
        if (s === "") return { ok: true, val: null };
        const n = Utils.toNumOrNull(s);
        if (n === null) return { ok: false, error: `Invalid numeric value "${s}" for ${label}.` };
        return { ok: true, val: n };
      };
      const rl = parseLim(er.draft.refLow, "Ref Low");
      const rh = parseLim(er.draft.refHigh, "Ref High");
      const cl = parseLim(er.draft.critLow, "Crit Low");
      const ch = parseLim(er.draft.critHigh, "Crit High");
      for (const p of [rl, rh, cl, ch]) if (!p.ok) return { ok: false, error: p.error };
      const boundErr = Utils.validateRefBounds(rl.val, rh.val, cl.val, ch.val);
      if (boundErr) return { ok: false, error: boundErr };
      row.refLow = rl.val;
      row.refHigh = rh.val;
      row.critLow = cl.val;
      row.critHigh = ch.val;
      row.notes = String(er.draft.notes || "").trim();
      const savedToDisk = Storage.saveLibrary(Store.library);
      Store.libraryUi.editingRow = null;
      Actions.invalidateCache();
      return { ok: true, savedToDisk, code: row.code, table: tbl.table };
    },
  };

  Object.assign(Heme, { Store, Actions, createFreshCaseState });
})(window.Heme = window.Heme || {});
