(function (Heme) {
  "use strict";

  const { hasOwn, isPlainObj, Config, Utils } = Heme;
  const toNumOrNull = Utils.toNumOrNull;

  const lsGet = (key, fallback = null) => {
    try {
      const v = window.localStorage?.getItem(key);
      return v === null || v === undefined ? fallback : v;
    } catch {
      return fallback;
    }
  };
  const lsSet = (key, val) => {
    try {
      const ls = window.localStorage;
      if (!ls || typeof ls.setItem !== "function") return false;
      ls.setItem(key, val);
      return true;
    } catch (err) {
      console.warn(`Storage write error (${key}):`, err);
      return false;
    }
  };
  const lsRemove = (key) => {
    try {
      const ls = window.localStorage;
      if (!ls || typeof ls.removeItem !== "function") return false;
      ls.removeItem(key);
      return true;
    } catch (err) {
      console.warn(`Storage remove error (${key}):`, err);
      return false;
    }
  };
  const stripNeutralizedPrefix = (s) => (s.startsWith("'") && Utils.isFormulaCell(s.slice(1)) ? s.slice(1) : s);

  const SETTINGS_LABELS = {
    ruleOfThreeTol: "Rule of Three Tolerance (L/L)",
    nrbcCorrectionThreshold: "nRBC Correction Threshold (/100 WBC)",
    critHbLow: "Critical Low Hb (g/L)",
    critPltLow: "Critical Low PLT (×10⁹/L)",
    critInrHigh: "Critical High INR",
    pbfEstimateTolPct: "PBF Estimate QC Tolerance (%)",
    wbcFieldFactor: "WBC Estimate Field Factor",
    pltFieldFactor: "PLT Estimate Field Factor",
    hemoQcPct: "Hemocytometer QC Tolerance (%)",
    rosnerCorrectMax: "Rosner Corrected Max (%)",
    rosnerInhibitorMin: "Rosner Inhibitor Min (%)",
    ptMnpt: "PT MNPT (s)",
    ptIsi: "PT Reagent ISI",
    ptUln: "PT Upper Limit of Normal (s)",
    apttUln: "aPTT Upper Limit of Normal (s)",
    poikGradingStandard: "Poikilocyte Grading Standard",
  };

  const normalizeNumSetting = (raw, fallback, min = 0, max = Number.POSITIVE_INFINITY) => {
    const n = Utils.toNumOrNull(raw);
    return n !== null && n >= min && n <= max ? n : fallback;
  };

  const triggerDownload = (filename, content, mimeType) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const Storage = {
    saveJson(key, obj, label = "Data") {
      try {
        return lsSet(key, JSON.stringify(obj));
      } catch (err) {
        console.warn(`${label} save error:`, err);
        return false;
      }
    },
    normalizeSettings(raw) {
      const def = Config.buildDefaultSettings();
      if (!isPlainObj(raw)) return def;
      const rosnerCorrectMax = normalizeNumSetting(raw.rosnerCorrectMax, def.rosnerCorrectMax, 1, 50);
      let rosnerInhibitorMin = normalizeNumSetting(raw.rosnerInhibitorMin, def.rosnerInhibitorMin, 2, 80);
      if (rosnerInhibitorMin < rosnerCorrectMax) rosnerInhibitorMin = Math.max(rosnerCorrectMax, def.rosnerInhibitorMin);
      const ptMnpt = normalizeNumSetting(raw.ptMnpt, def.ptMnpt, 5, 30);
      const ptUlnRaw = normalizeNumSetting(raw.ptUln, def.ptUln, 5, 30);
      const ptUln = ptUlnRaw < ptMnpt ? Math.max(ptMnpt, def.ptUln) : ptUlnRaw;
      return {
        ruleOfThreeTol: normalizeNumSetting(raw.ruleOfThreeTol, def.ruleOfThreeTol, 0, 0.2),
        nrbcCorrectionThreshold: normalizeNumSetting(raw.nrbcCorrectionThreshold, def.nrbcCorrectionThreshold, 1, 100),
        critHbLow: normalizeNumSetting(raw.critHbLow, def.critHbLow, 10, 120),
        critPltLow: normalizeNumSetting(raw.critPltLow, def.critPltLow, 5, 100),
        critInrHigh: normalizeNumSetting(raw.critInrHigh, def.critInrHigh, 1.5, 15),
        pbfEstimateTolPct: normalizeNumSetting(raw.pbfEstimateTolPct, def.pbfEstimateTolPct, 5, 100),
        wbcFieldFactor: normalizeNumSetting(raw.wbcFieldFactor, def.wbcFieldFactor, 0.1, 10),
        pltFieldFactor: normalizeNumSetting(raw.pltFieldFactor, def.pltFieldFactor, 1, 50),
        hemoQcPct: normalizeNumSetting(raw.hemoQcPct, def.hemoQcPct, 1, 50),
        rosnerCorrectMax,
        rosnerInhibitorMin,
        ptMnpt,
        ptIsi: normalizeNumSetting(raw.ptIsi, def.ptIsi, 0.5, 3.0),
        ptUln,
        apttUln: normalizeNumSetting(raw.apttUln, def.apttUln, 15, 60),
        poikGradingStandard: raw.poikGradingStandard === "icsh" ? "icsh" : "bcit",
      };
    },
    areSettingsEqual(a, b) {
      if (!isPlainObj(a) || !isPlainObj(b)) return false;
      return Object.keys(Config.buildDefaultSettings()).every((k) => a[k] === b[k]);
    },
    describeSettingsDiff(cur, next) {
      const lines = [];
      Object.entries(SETTINGS_LABELS).forEach(([k, label]) => {
        if (cur[k] !== next[k]) lines.push(`• ${label}: ${cur[k]} → ${next[k]}`);
      });
      return lines.length > 0 ? lines.join("\n") : "• Settings configuration differs.";
    },
    loadSettings() {
      try {
        const raw = lsGet(Config.STORAGE_KEYS.SETTINGS);
        if (raw) return Storage.normalizeSettings(JSON.parse(raw));
      } catch (err) {
        console.warn("Settings load error:", err);
      }
      return Config.buildDefaultSettings();
    },
    saveSettings: (obj) => Storage.saveJson(Config.STORAGE_KEYS.SETTINGS, obj, "Settings"),
    hasSavedLibrary: () => lsGet(Config.STORAGE_KEYS.LIBRARY) !== null,
    loadLibrary() {
      try {
        const raw = lsGet(Config.STORAGE_KEYS.LIBRARY);
        if (raw !== null) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            return parsed.filter(isPlainObj).map(Storage.normalizeTableRecord).filter((t) => t.rows.length > 0);
          }
        }
      } catch (err) {
        console.warn("Library load error:", err);
      }
      return [];
    },
    saveLibrary: (tables) => Storage.saveJson(Config.STORAGE_KEYS.LIBRARY, tables, "Library"),
    loadLibraryVersion: () => String(lsGet(Config.STORAGE_KEYS.LIBRARY_VERSION, "")),
    saveLibraryVersion: (ver) => (ver ? lsSet(Config.STORAGE_KEYS.LIBRARY_VERSION, String(ver)) : lsRemove(Config.STORAGE_KEYS.LIBRARY_VERSION)),
    triggerDownload,
    clearAllCache() {
      return Object.values(Config.STORAGE_KEYS).every((k) => lsRemove(k));
    },
    normalizeTableRecord(tbl) {
      const src = isPlainObj(tbl) ? tbl : {};
      const seenCodes = new Set();
      const validRows = [];
      if (Array.isArray(src.rows)) {
        src.rows.filter(isPlainObj).forEach((r) => {
          const code = String(r.code || "").trim();
          const name = String(r.name || "").trim();
          const codeKey = code.toUpperCase();
          if (!code || !name || seenCodes.has(codeKey)) return;
          const refLow = toNumOrNull(r.refLow);
          const refHigh = toNumOrNull(r.refHigh);
          const critLow = toNumOrNull(r.critLow);
          const critHigh = toNumOrNull(r.critHigh);
          if (Utils.validateRefBounds(refLow, refHigh, critLow, critHigh)) return;
          seenCodes.add(codeKey);
          validRows.push({
            code,
            name,
            unit: String(r.unit || "").trim(),
            refLow,
            refHigh,
            critLow,
            critHigh,
            deltaRule: String(r.deltaRule || "").trim(),
            notes: String(r.notes || "").trim(),
          });
        });
      }
      return {
        id: Utils.sanitizeId(src.id || `tbl_${Utils.sanitizeFilename(src.table || "custom", "tbl")}`, "tbl"),
        table: String(src.table || "Custom").trim(),
        name: String(src.name || "Custom Reference Table").trim(),
        category: String(src.category || "Custom").trim(),
        population: String(src.population || "all").trim(),
        unitSystem: String(src.unitSystem || "Canadian SI").trim(),
        edition: String(src.edition || "BCIT MLS 2300/3300").trim(),
        rows: validRows,
      };
    },
    parseImportedTableCsv(text, fileName = "reference_table.csv") {
      const errors = [];
      const meta = {};
      let allRows;
      try {
        allRows = Utils.parseCsvRows(text);
      } catch (err) {
        return { table: null, errors: [`${fileName}: ${err.message}`] };
      }
      let headerIdx = -1;
      for (let i = 0; i < allRows.length; i++) {
        const first = String(allRows[i][0] || "").trim();
        if (first.startsWith("#")) {
          const key = first.slice(1).trim().toLowerCase();
          if (key) {
            if (hasOwn(meta, key)) {
              errors.push(`${fileName}: duplicate metadata header "# ${key}".`);
            } else {
              meta[key] = stripNeutralizedPrefix(allRows[i].slice(1).join(",").trim());
            }
          }
        } else {
          headerIdx = i;
          break;
        }
      }
      if (headerIdx === -1) return { table: null, errors: [...errors, `${fileName}: missing CSV header row.`] };
      const headers = allRows[headerIdx];
      const allowedHeaders = new Set(Config.REQUIRED_CSV_COLS.map((c) => c.toLowerCase()));
      const colIdx = {};
      headers.forEach((h, i) => {
        const key = h.trim().toLowerCase();
        if (!key) errors.push(`${fileName}: blank column header at index ${i + 1}.`);
        else if (hasOwn(colIdx, key)) errors.push(`${fileName}: duplicate column header "${h.trim()}".`);
        else if (!allowedHeaders.has(key)) errors.push(`${fileName}: unknown column header "${h.trim()}".`);
        else colIdx[key] = i;
      });
      ["code", "name"].forEach((req) => {
        if (!hasOwn(colIdx, req)) errors.push(`${fileName}: missing required column "${req}".`);
      });
      if (errors.length > 0) return { table: null, errors };

      const parseLimit = (rawVal, fieldLabel, rowNum) => {
        const s = String(rawVal ?? "").trim();
        if (s === "") return null;
        const n = toNumOrNull(s);
        if (n === null) errors.push(`${fileName} row ${rowNum}: invalid numeric value "${s}" in "${fieldLabel}".`);
        return n;
      };

      const rows = [];
      const seenCodes = new Set();
      for (let i = headerIdx + 1; i < allRows.length; i++) {
        const vals = allRows[i];
        if (vals.length !== headers.length) {
          errors.push(`${fileName} row ${i + 1}: expected ${headers.length} columns, got ${vals.length}.`);
          continue;
        }
        const get = (c) => (hasOwn(colIdx, c.toLowerCase()) ? stripNeutralizedPrefix(vals[colIdx[c.toLowerCase()]] ?? "") : "");
        const code = get("code");
        const name = get("name");
        if (!code || !name) {
          errors.push(`${fileName} row ${i + 1}: both "code" and "name" are required.`);
          continue;
        }
        const codeKey = code.toUpperCase();
        if (seenCodes.has(codeKey)) {
          errors.push(`${fileName} row ${i + 1}: duplicate analyte code "${code}".`);
          continue;
        }
        seenCodes.add(codeKey);
        const refLow = parseLimit(get("refLow"), "refLow", i + 1);
        const refHigh = parseLimit(get("refHigh"), "refHigh", i + 1);
        const critLow = parseLimit(get("critLow"), "critLow", i + 1);
        const critHigh = parseLimit(get("critHigh"), "critHigh", i + 1);
        const boundErr = Utils.validateRefBounds(refLow, refHigh, critLow, critHigh);
        if (boundErr) {
          errors.push(`${fileName} row ${i + 1} (${code}): ${boundErr}`);
        }
        rows.push({
          code,
          name,
          unit: get("unit"),
          refLow,
          refHigh,
          critLow,
          critHigh,
          deltaRule: get("deltaRule"),
          notes: get("notes"),
        });
      }
      if (rows.length === 0) errors.push(`${fileName}: no valid reference interval rows found.`);
      if (errors.length > 0) return { table: null, errors };

      const rawIdKey = meta.table || fileName.replace(/\.csv$/i, "") || "Custom";
      const table = Storage.normalizeTableRecord({
        id: Utils.sanitizeId(`tbl_${rawIdKey}`, "tbl"),
        table: rawIdKey,
        name: meta.name || fileName.replace(/\.csv$/i, "") || "Custom Reference Table",
        category: meta.category || "CBC & Differential",
        population: meta.population || "all",
        unitSystem: meta.unitsystem || "Canadian SI",
        edition: meta.edition || "BCIT MLS 2300/3300",
        rows,
      });
      return { table, errors: [] };
    },
    exportTableToCsv(tbl) {
      if (!tbl || !Array.isArray(tbl.rows)) return "";
      const rows = [
        ["# Table", tbl.table],
        ["# Name", tbl.name],
        ["# Category", tbl.category],
        ["# Population", tbl.population],
        ["# UnitSystem", tbl.unitSystem],
        ["# Edition", tbl.edition],
        Config.REQUIRED_CSV_COLS,
        ...tbl.rows.map((r) =>
          Config.REQUIRED_CSV_COLS.map((c) => (r[c] === null || r[c] === undefined ? "" : r[c])),
        ),
      ];
      return `${rows.map((r) => r.map(Utils.csvSafeCell).join(",")).join("\n")}\n`;
    },
    parseExternalEntries(entries) {
      const tables = [];
      const errors = [];
      (Array.isArray(entries) ? entries : []).forEach((ent) => {
        if (!ent?.csv) return;
        const { table, errors: e } = Storage.parseImportedTableCsv(ent.csv, ent.path || "table.csv");
        if (table) tables.push(table);
        errors.push(...e);
      });
      return { tables, errors };
    },
    loadBundledLibrary() {
      const bundle = typeof window !== "undefined" ? window.HEME_LIBRARY_BUNDLE : null;
      if (!bundle || !Array.isArray(bundle.files)) return { tables: [], version: "", errors: [] };
      const parsed = Storage.parseExternalEntries(bundle.files);
      return { tables: parsed.tables, version: String(bundle.version || ""), errors: parsed.errors };
    },
    async loadExternalLibrary({ skipIfVersionMatches = "" } = {}) {
      if (typeof window !== "undefined" && window.location?.protocol === "file:") {
        const bundled = Storage.loadBundledLibrary();
        if (skipIfVersionMatches && bundled.version === skipIfVersionMatches) {
          return { skipped: true, tables: [], version: bundled.version, errors: [] };
        }
        return { skipped: false, ...bundled };
      }
      try {
        const res = await fetch("reference_library/manifest.json", { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const manifest = await res.json();
        const ver = String(manifest?.version || "");
        if (skipIfVersionMatches && ver && ver === skipIfVersionMatches) {
          return { skipped: true, tables: [], version: ver, errors: [] };
        }
        const entries = [];
        const fetchErrors = [];
        for (const rel of (Array.isArray(manifest?.files) ? manifest.files : [])) {
          const r = await fetch(`reference_library/${rel}`, { cache: "no-store" });
          if (r.ok) entries.push({ path: rel, csv: await r.text() });
          else fetchErrors.push(`${rel}: HTTP ${r.status}`);
        }
        const parsed = Storage.parseExternalEntries(entries);
        return { skipped: false, tables: parsed.tables, version: ver, errors: [...fetchErrors, ...parsed.errors] };
      } catch {
        const bundled = Storage.loadBundledLibrary();
        if (skipIfVersionMatches && bundled.version === skipIfVersionMatches) {
          return { skipped: true, tables: [], version: bundled.version, errors: [] };
        }
        return { skipped: false, ...bundled };
      }
    },
    buildCaseExportPayload(caseState, settings) {
      const safeClone = (obj) => {
        try { return Utils.deepClone(obj); }
        catch { return JSON.parse(JSON.stringify(obj ?? {})); }
      };
      return {
        app: "heme-workbench",
        version: Config.APP_VERSION,
        exportedAt: new Date().toISOString(),
        settings: safeClone(settings),
        caseState: safeClone(caseState),
      };
    },
    exportCaseJson(caseState, settings) {
      const payload = Storage.buildCaseExportPayload(caseState, settings);
      const id = Utils.sanitizeFilename(caseState?.patient?.accession || caseState?.patient?.name || "case", "heme_case");
      triggerDownload(`heme_${id}.json`, JSON.stringify(payload, null, 2), "application/json;charset=utf-8");
    },
    buildWorksheetCsv(caseState, evaluation) {
      const pt = caseState?.patient || {};
      const se = evaluation?.specimenEval || {};
      const ce = evaluation?.cbcEval || {};
      const me = evaluation?.morphEval || {};
      const man = evaluation?.manualEval || {};
      const he = evaluation?.hemostasisEval || {};
      const rows = [
        ["Section", "Parameter", "Value", "Flag / Note"],
        ["Patient", "Name", pt.name || "", pt.mrn || ""],
        ["Patient", "Accession", pt.accession || "", pt.ward || ""],
        ["Patient", "Population Profile", ce.profile?.label || "", ""],
        ["Specimen", "Suitability", se.suitability || "", caseState?.specimen?.tubeType || ""],
        ["CBC", "WBC (×10⁹/L)", ce.values?.wbc ?? "", ce.flags?.wbc || ""],
        ["CBC", "Corrected WBC (×10⁹/L)", ce.nrbcCorrected ? ce.correctedWbc : "", ce.nrbcCorrected ? "nRBC corrected" : ""],
        ["CBC", "RBC (×10¹²/L)", ce.values?.rbc ?? "", ce.flags?.rbc || ""],
        ["CBC", "Hemoglobin (g/L)", ce.values?.hb ?? "", ce.flags?.hb || ""],
        ["CBC", "Hematocrit (L/L)", ce.values?.hct ?? "", ce.flags?.hct || ""],
        ["CBC", "MCV (fL)", ce.values?.mcv ?? "", ce.flags?.mcv || ""],
        ["CBC", "MCH (pg)", ce.values?.mch ?? "", ce.flags?.mch || ""],
        ["CBC", "MCHC (g/L)", ce.values?.mchc ?? "", ce.flags?.mchc || ""],
        ["CBC", "RDW (%)", ce.values?.rdw ?? "", ce.flags?.rdw || ""],
        ["CBC", "PLT (×10⁹/L)", ce.values?.activePlt ?? "", ce.values?.usingCitratePlt ? [ce.flags?.plt, "Citrate ×1.1"].filter(Boolean).join(" ") : (ce.flags?.plt || "")],
        ["CBC", "Rule of Three", ce.ruleOfThree?.status || "", ce.ruleOfThree?.message || ""],
      ];
      if (se.reportable === false) {
        rows.splice(5, 0, ["Specimen", "STATUS", "RESULTS HELD", `Specimen ${se.suitability} — resolve pre-analytical errors before reporting`]);
      }
      if (ce.isPregnant) rows.push(["Patient", "Pregnant", "Yes", "Pregnancy intervals applied"]);
      if (pt.historyBleeding) rows.push(["Patient", "Bleeding History", "Yes", ""]);
      if (pt.historyThrombosis) rows.push(["Patient", "Thrombosis History", "Yes", ""]);
      if (me.filmUnacceptable) {
        rows.push(["Morphology", "Film / Stain Quality", `${me.slideInfo?.label || "Check"} | ${me.stainInfo?.label || "Check"}`, ""]);
      }
      if (me.impressions?.length > 0) {
        rows.push(["Morphology", "Morphology Synthesis", me.impressions.map((i) => i.title).join("; "), ""]);
      }
      if (man.hemocytometer && man.hemocytometer.status !== "empty" && caseState?.manual?.hemoFluidType !== "peripheral_blood" && caseState?.manual?.bfAppearance && caseState.manual.bfAppearance !== "clear") {
        rows.push(["Manual", "Fluid Appearance", Config.BF_APPEARANCES[caseState.manual.bfAppearance] || caseState.manual.bfAppearance, ""]);
      }
      if (evaluation?.criticals?.length > 0) rows.push(["Alert", "CRITICALS", evaluation.criticals.join(" | "), ""]);
      if (evaluation?.hrTriggers?.length > 0) rows.push(["Alert", "HR Triggers", evaluation.hrTriggers.join("; "), ""]);
      if (ce.reflexTriggers?.length > 0) rows.push(["Alert", "Reflex Triggers", ce.reflexTriggers.join("; "), ""]);
      if (me.hasAnyDiff) {
        if (me.diffInvalid) {
          rows.push(["WBC Diff", "Differential", "HELD", "Invalid count entry — correct errors before reporting"]);
        } else {
          (me.diffRows || []).filter((r) => r.count > 0).forEach((r) => {
            rows.push(["WBC Diff", r.label, `${r.pct}%`, r.abs !== null ? `${r.abs} ×10⁹/L` : ""]);
          });
          if (me.anc !== null && me.anc !== undefined) rows.push(["WBC Diff", "ANC (×10⁹/L)", me.anc, me.anc < 0.5 ? "CRITICAL" : ""]);
        }
      }
      if (man.hemocytometer && man.hemocytometer.status !== "empty") {
        rows.push(["Manual", `Hemocytometer TNC (${man.hemocytometer.unit})`, man.hemocytometer.tncDisplay ?? "", man.hemocytometer.qcOk ? "QC Pass" : "QC Fail"]);
        if (man.hemocytometer.correctedCsfWbc !== null) rows.push(["Manual", "Corrected CSF WBC (×10⁶/L)", man.hemocytometer.correctedCsfWbc, "Traumatic tap adjustment"]);
      }
      if (man.retic && man.retic.status !== "empty") {
        const retQc = man.retic.qcOk ? "QC Pass" : "QC Fail";
        rows.push(["Manual", "Reticulocyte (% / Abs / RPI)", `${man.retic.relPct}%`, `Abs ${man.retic.absE9L ?? "—"} ×10⁹/L | RPI ${man.retic.rpi ?? "—"} (${retQc})`]);
      }
      if (man.pcv && man.pcv.status !== "empty") {
        const pcvVal = man.pcv.status === "invalid" ? "INVALID" : (man.pcv.mean ?? "");
        const pcvNote = man.pcv.status === "invalid" ? "INVALID" : (man.pcv.qcOk ? "QC Pass" : "QC Fail");
        rows.push(["Manual", "Manual Microhematocrit PCV (L/L)", pcvVal, pcvNote]);
      }
      if (man.esr && man.esr.status !== "empty") rows.push(["Manual", "Westergren ESR (mm/h)", man.esr.val ?? "", `Limit ≤${man.esr.limit} (${man.esr.status})`]);
      if (man.citrateAdjust?.status === "adjust") rows.push(["Manual", "CLSI H21 Adjusted Citrate (mL)", man.citrateAdjust.requiredCitrateMl ?? "", `Remove ${man.citrateAdjust.removeCitrateMl} mL`]);
      if (he.qcBlocked) {
        rows.push(["Coag", "Coagulation QC", "RESULTS HELD", "2-level q8h QC FAILED — do not report"]);
      } else {
        if (caseState?.hemostasis?.anticoagContext && caseState.hemostasis.anticoagContext !== "none") {
          rows.push(["Coag", "Anticoagulant Context", Config.ANTICOAGULANT_CONTEXTS[caseState.hemostasis.anticoagContext] || caseState.hemostasis.anticoagContext, ""]);
        }
        if (he.values?.pt !== null && he.values?.pt !== undefined) rows.push(["Coag", "PT (s)", he.values.pt, he.flags?.pt || ""]);
        if (he.values?.inr !== null && he.values?.inr !== undefined) rows.push(["Coag", "INR", he.values.inr, he.flags?.inr || ""]);
        if (he.values?.aptt !== null && he.values?.aptt !== undefined) rows.push(["Coag", "aPTT (s)", he.values.aptt, he.flags?.aptt || ""]);
        if (he.values?.tt !== null && he.values?.tt !== undefined) rows.push(["Coag", "TT (s)", he.values.tt, he.flags?.tt || ""]);
        if (he.values?.rt !== null && he.values?.rt !== undefined) rows.push(["Coag", "Reptilase Time (s)", he.values.rt, he.flags?.rt || ""]);
        if (he.values?.fib !== null && he.values?.fib !== undefined) rows.push(["Coag", "Fibrinogen (g/L)", he.values.fib, he.flags?.fib || ""]);
        if (he.values?.dDimer !== null && he.values?.dDimer !== undefined) rows.push(["Coag", "D-dimer (mg/L FEU)", he.values.dDimer, he.flags?.dDimer || ""]);
        if (he.values?.antiXa !== null && he.values?.antiXa !== undefined) rows.push(["Coag", "Anti-Xa (IU/mL)", he.values.antiXa, he.flags?.antiXa || ""]);
        if (he.values?.adamts13 !== null && he.values?.adamts13 !== undefined) rows.push(["Coag", "ADAMTS-13 (%)", he.values.adamts13, he.flags?.adamts13 || ""]);
        if (he.mixing && he.mixing.status !== "empty") {
          const mixAssay = he.mixing.target === "pt" ? "PT" : "aPTT";
          const mixVal = he.mixing.rosnerImm !== null ? `${he.mixing.rosnerImm}%` : "N/A";
          const mixParts = [he.mixing.interpretation || ""];
          if (he.mixing.changPct !== null) mixParts.push(`Chang ${he.mixing.changPct}%`);
          if (he.mixing.rosnerInc !== null) mixParts.push(`2 h ICA ${he.mixing.rosnerInc}%`);
          rows.push(["Coag", `1:1 ${mixAssay} Mixing Study (Rosner ICA)`, mixVal, mixParts.filter(Boolean).join(" | ")]);
        }
        if (he.dic && he.dic.status !== "empty") {
          rows.push(["Coag", "ISTH DIC Score", `${he.dic.score}/8`, he.dic.label]);
        }
        if (he.hit && he.hit.status !== "empty") rows.push(["Coag", "4Ts HIT Score", `${he.hit.score}/8`, he.hit.risk || ""]);
        if (he.tma) rows.push(["Coag", "TMA / MAHA", he.tma.title, he.tma.detail]);
        if (he.pattern?.title) rows.push(["Coag", "Coag Pattern", he.pattern.title, he.pattern.detail || ""]);
      }
      (evaluation?.allIssues || []).forEach((iss) => {
        rows.push(["Validation", `${iss.severity} — ${iss.location}`, iss.message, ""]);
      });
      return `${rows.map((r) => r.map(Utils.csvSafeCell).join(",")).join("\n")}\n`;
    },
    exportWorksheetCsv(caseState, evaluation) {
      const csv = Storage.buildWorksheetCsv(caseState, evaluation);
      const id = Utils.sanitizeFilename(caseState?.patient?.accession || caseState?.patient?.name || "worksheet", "heme_worksheet");
      triggerDownload(`heme_${id}_worksheet.csv`, csv, "text/csv;charset=utf-8");
    },
    buildClinicalSummaryText(caseState, evaluation) {
      const pt = caseState?.patient || {};
      const se = evaluation?.specimenEval || {};
      const ce = evaluation?.cbcEval || {};
      const me = evaluation?.morphEval || {};
      const man = evaluation?.manualEval || {};
      const he = evaluation?.hemostasisEval || {};
      const metaBits = [
        `Profile: ${ce.profile?.label || "Adult Combined"}`,
        `Specimen: ${caseState?.specimen?.tubeType || "edta"} (${se.suitability || "acceptable"})`,
      ];
      if (pt.collectionDate) metaBits.push(`Collected: ${pt.collectionDate}`);
      if (pt.techInitials) metaBits.push(`Tech: ${pt.techInitials}`);
      const lines = [
        `Hematology & Hemostasis Summary — ${pt.name || "Unnamed Patient"}${pt.mrn ? ` (MRN: ${pt.mrn})` : ""}${pt.accession ? ` | ACC: ${pt.accession}` : ""}`,
        metaBits.join(" | "),
      ];
      if (se.reportable === false) {
        lines.push(`SPECIMEN HELD (${se.suitability.toUpperCase()}): ${(se.issues || []).filter((i) => i.severity === "ERROR").map((i) => i.message).join(" | ") || "Resolve pre-analytical errors before reporting."}`);
      }
      if (ce.isPregnant) lines.push("Context: Pregnant (pregnancy reference intervals applied)");
      if (pt.historyBleeding || pt.historyThrombosis) {
        lines.push(`History: ${[pt.historyBleeding ? "Bleeding" : "", pt.historyThrombosis ? "Thrombosis/VTE/APS" : ""].filter(Boolean).join(", ")}`);
      }
      const cbcParts = [];
      if (ce.values) {
        if (ce.values.wbc !== null && ce.values.wbc !== undefined) cbcParts.push(`WBC ${ce.values.wbc}${ce.nrbcCorrected ? ` (corr ${ce.correctedWbc})` : ""}`);
        if (ce.values.hb !== null && ce.values.hb !== undefined) cbcParts.push(`Hb ${ce.values.hb} g/L`);
        if (ce.values.hct !== null && ce.values.hct !== undefined) cbcParts.push(`Hct ${ce.values.hct} L/L`);
        if (ce.values.mcv !== null && ce.values.mcv !== undefined) cbcParts.push(`MCV ${ce.values.mcv} fL`);
        if (ce.values.mchc !== null && ce.values.mchc !== undefined) cbcParts.push(`MCHC ${ce.values.mchc} g/L`);
        if (ce.values.activePlt !== null && ce.values.activePlt !== undefined) cbcParts.push(`PLT ${ce.values.activePlt}${ce.values.usingCitratePlt ? " (citrate ×1.1)" : ""}`);
      }
      if (cbcParts.length > 0) lines.push(`CBC: ${cbcParts.join(" | ")}`);
      if (ce.ruleOfThree?.status && ce.ruleOfThree.status !== "empty") lines.push(`Rule of Three: ${ce.ruleOfThree.status.toUpperCase()}`);
      if (me.filmUnacceptable) {
        lines.push(`Film Quality: ${me.slideInfo?.label || "Check slide"} | Stain: ${me.stainInfo?.label || "Check stain"}`);
      }
      if (me.hasAnyDiff) {
        if (me.diffInvalid) {
          lines.push("Diff: HELD — invalid count entry");
        } else {
          const diffSummary = (me.diffRows || []).filter((r) => r.count > 0).map((r) => `${r.short} ${r.pct}%`).join(", ");
          lines.push(`Diff (${me.diffTotal}/${me.diffTarget}): ${diffSummary || "0 cells counted"}${me.anc !== null && me.anc !== undefined ? ` | ANC ${me.anc} ×10⁹/L` : ""}`);
        }
      }
      if (me.impressions?.length > 0) lines.push(`Morphology Synthesis: ${me.impressions.map((i) => i.title).join("; ")}`);
      if (man.hemocytometer && man.hemocytometer.status !== "empty") {
        const appStr = caseState?.manual?.hemoFluidType !== "peripheral_blood" && caseState?.manual?.bfAppearance && caseState.manual.bfAppearance !== "clear"
          ? ` | Appearance: ${Config.BF_APPEARANCES[caseState.manual.bfAppearance] || caseState.manual.bfAppearance}`
          : "";
        lines.push(`Hemocytometer TNC: ${man.hemocytometer.tncDisplay} ${man.hemocytometer.unit} (${man.hemocytometer.qcOk ? "QC Pass" : "QC Fail"})${man.hemocytometer.correctedCsfWbc !== null ? ` | Corr CSF WBC ${man.hemocytometer.correctedCsfWbc} ×10⁶/L` : ""}${appStr}`);
      }
      if (man.retic && man.retic.status !== "empty") lines.push(`Manual Retic: ${man.retic.relPct}%${man.retic.rpi !== null ? ` | RPI ${man.retic.rpi}` : ""} (${man.retic.qcOk ? "QC Pass" : "QC Fail"})`);
      if (man.pcv && man.pcv.status !== "empty") {
        lines.push(man.pcv.status === "invalid"
          ? "Manual PCV: INVALID"
          : `Manual PCV: ${man.pcv.mean} L/L (${man.pcv.qcOk ? "QC Pass" : "QC Fail"})`);
      }
      if (man.esr && man.esr.status !== "empty") lines.push(`ESR: ${man.esr.val} mm/h (limit ≤${man.esr.limit})`);
      if (man.citrateAdjust?.status === "adjust") lines.push(`CLSI H21 Citrate Adjust: ${man.citrateAdjust.requiredCitrateMl} mL (remove ${man.citrateAdjust.removeCitrateMl} mL)`);
      if (he.qcBlocked) {
        lines.push("Coagulation: RESULTS HELD — 2-level q8h QC FAILED.");
      } else {
        const coagParts = [];
        if (he.values) {
          if (he.values.pt !== null && he.values.pt !== undefined) coagParts.push(`PT ${he.values.pt} s`);
          if (he.values.inr !== null && he.values.inr !== undefined) coagParts.push(`INR ${he.values.inr}`);
          if (he.values.aptt !== null && he.values.aptt !== undefined) coagParts.push(`aPTT ${he.values.aptt} s`);
          if (he.values.tt !== null && he.values.tt !== undefined) coagParts.push(`TT ${he.values.tt} s`);
          if (he.values.rt !== null && he.values.rt !== undefined) coagParts.push(`RT ${he.values.rt} s`);
          if (he.values.fib !== null && he.values.fib !== undefined) coagParts.push(`Fib ${he.values.fib} g/L`);
          if (he.values.dDimer !== null && he.values.dDimer !== undefined) coagParts.push(`D-dimer ${he.values.dDimer} mg/L FEU`);
          if (he.values.antiXa !== null && he.values.antiXa !== undefined) coagParts.push(`Anti-Xa ${he.values.antiXa} IU/mL`);
          if (he.values.adamts13 !== null && he.values.adamts13 !== undefined) coagParts.push(`ADAMTS-13 ${he.values.adamts13}%`);
        }
        if (caseState?.hemostasis?.anticoagContext && caseState.hemostasis.anticoagContext !== "none") {
          lines.push(`Anticoagulant: ${Config.ANTICOAGULANT_CONTEXTS[caseState.hemostasis.anticoagContext] || caseState.hemostasis.anticoagContext}`);
        }
        if (coagParts.length > 0) lines.push(`Coag: ${coagParts.join(" | ")}`);
        if (he.pattern?.title) lines.push(`Coag Pattern: ${he.pattern.title}`);
        if (he.mixing && he.mixing.status !== "empty") {
          const mixAssay = he.mixing.target === "pt" ? "PT" : "aPTT";
          const mixIca = he.mixing.rosnerImm !== null ? `ICA ${he.mixing.rosnerImm}%` : "ICA N/A";
          const mixExtras = [he.mixing.changPct !== null ? `Chang ${he.mixing.changPct}%` : "", he.mixing.rosnerInc !== null ? `2 h ICA ${he.mixing.rosnerInc}%` : ""].filter(Boolean).join(" | ");
          lines.push(`1:1 ${mixAssay} Mix: ${mixIca}${mixExtras ? ` | ${mixExtras}` : ""} — ${he.mixing.interpretation}`);
        }
        if (he.dic && he.dic.status !== "empty") {
          lines.push(`ISTH DIC: ${he.dic.score}/8 (${he.dic.label})`);
        }
        if (he.hit && he.hit.status !== "empty") lines.push(`4Ts HIT: ${he.hit.score}/8 (${he.hit.risk})`);
        if (he.tma) lines.push(`TMA: ${he.tma.title}`);
      }
      if (ce.reflexTriggers?.length > 0) lines.push(`REFLEX TRIGGERS: ${ce.reflexTriggers.join("; ")}`);
      if (evaluation?.criticals?.length > 0) lines.push(`CRITICALS (${evaluation.criticals.length}): ${evaluation.criticals.join(" | ")}`);
      if (evaluation?.hrTriggers?.length > 0) lines.push(`HR TRIGGERS: ${evaluation.hrTriggers.join("; ")}`);
      return lines.join("\n");
    },
  };

  Object.assign(Heme, { Storage });
})(window.Heme = window.Heme || {});
