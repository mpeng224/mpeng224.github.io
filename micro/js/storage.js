(function (Micro) {
  "use strict";

  const { isPlainObj, Config, Utils } = Micro;

  const lsGet = (key, fallback = null) => { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } };
  const lsSet = (key, val, label) => {
    try { localStorage.setItem(key, val); return true; }
    catch (err) { if (label) console.warn(`${label} save error:`, err); return false; }
  };

  const toNumOrNull = (v) => {
    const s = String(v ?? "").trim();
    if (!s) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  };

  const downloadCsv = (filename, rows) => {
    const csv = `${rows.map(r => r.map(Utils.csvEscape).join(",")).join("\n")}\n`;
    Utils.downloadFile(filename, csv, "text/csv;charset=utf-8");
  };

  const Storage = {
    saveJson: (key, data, label) => lsSet(key, JSON.stringify(data), label),
    normalizeSettings(raw) {
      const def = Config.buildDefaultSettings();
      if (!isPlainObj(raw)) return def;
      return {
        cascadeReporting: raw.cascadeReporting !== false,
        highMdroFacility: Boolean(raw.highMdroFacility),
        selectiveReporting: raw.selectiveReporting !== false,
        esblOverridePolicy: raw.esblOverridePolicy === "revised_bp_comment" ? "revised_bp_comment" : "override_all_r",
        autoRoundEtestUp: raw.autoRoundEtestUp !== false,
        showUrineCaret: raw.showUrineCaret !== false,
      };
    },
    areSettingsEqual(a, b) {
      if (!a || !b) return false;
      return Object.keys(Config.buildDefaultSettings()).every(k => a[k] === b[k]);
    },
    describeSettingsDiff(cur, next) {
      const labels = {
        cascadeReporting: "Cascade Reporting",
        highMdroFacility: "High-MDRO Facility (Tier 3)",
        selectiveReporting: "Selective Reporting",
        esblOverridePolicy: "ESBL Override Policy",
        autoRoundEtestUp: "Auto-Round Etest Half-Stops UP",
        showUrineCaret: "Show Urine Caret (I^)",
      };
      const lines = [];
      Object.entries(labels).forEach(([k, label]) => {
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
            return parsed.filter(isPlainObj).map(Storage.normalizeTableRecord).filter(t => t.rows.length > 0);
          }
        }
      } catch (err) {
        console.warn("Library load error:", err);
      }
      return [];
    },
    saveLibrary: (tables) => Storage.saveJson(Config.STORAGE_KEYS.LIBRARY, tables, "Library"),
    loadLibraryVersion: () => String(lsGet(Config.STORAGE_KEYS.LIBRARY_VERSION, "")),
    saveLibraryVersion: (ver) => ver ? lsSet(Config.STORAGE_KEYS.LIBRARY_VERSION, String(ver)) : true,
    loadSeededKeys() {
      try {
        const raw = lsGet(Config.STORAGE_KEYS.LIBRARY_SEEDED);
        const parsed = raw ? JSON.parse(raw) : [];
        return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
      } catch {
        return new Set();
      }
    },
    saveSeededKeys: (set) => Storage.saveJson(Config.STORAGE_KEYS.LIBRARY_SEEDED, [...set], "Library Seeded"),
    normalizeTableRecord(tbl) {
      const src = isPlainObj(tbl) ? tbl : {};
      return {
        id: Utils.sanitizeId(src.id || `tbl_${Utils.sanitizeFilename(src.table || "custom", "tbl")}`, "tbl"),
        table: String(src.table || "Custom").trim(),
        name: String(src.name || "Custom Table").trim(),
        group: String(src.group || "Custom").trim(),
        mediaKb: String(src.mediaKb || "MHA").trim(),
        mediaMic: String(src.mediaMic || "CAMHB").trim(),
        atmosphere: String(src.atmosphere || "Ambient").trim(),
        tempC: String(src.tempC || "35").trim(),
        hoursKb: String(src.hoursKb || "16-18").trim(),
        hoursMic: String(src.hoursMic || "16-20").trim(),
        edition: String(src.edition || "M100-Ed36 (2026)").trim(),
        rows: Array.isArray(src.rows) ? src.rows.filter(isPlainObj).map(r => ({
          code: String(r.code || "").trim(),
          agent: String(r.agent || "").trim(),
          drugClass: String(r.drugClass || "").trim(),
          tier: String(r.tier || "1").trim(),
          diskContent: String(r.diskContent || "").trim(),
          kbS: toNumOrNull(r.kbS),
          kbILow: toNumOrNull(r.kbILow),
          kbIHigh: toNumOrNull(r.kbIHigh),
          kbR: toNumOrNull(r.kbR),
          kbIType: String(r.kbIType || "").trim(),
          micS: toNumOrNull(r.micS),
          micILow: toNumOrNull(r.micILow),
          micIHigh: toNumOrNull(r.micIHigh),
          micR: toNumOrNull(r.micR),
          micIType: String(r.micIType || "").trim(),
          urineCaret: r.urineCaret === true || String(r.urineCaret).toLowerCase() === "true",
          siteRule: String(r.siteRule || "").trim(),
          surrogateOf: String(r.surrogateOf || "").trim(),
          notes: String(r.notes || "").trim(),
        })).filter(r => r.code && r.agent) : [],
      };
    },
    parseImportedTableCsv(text, fileName = "clsi_table.csv") {
      const errors = [];
      const meta = {};
      const lines = String(text ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n").map(l => l.trim()).filter(Boolean);
      let headerIdx = -1;
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].startsWith("#")) {
          const cols = Utils.parseCsvLine(lines[i].slice(1));
          const k = String(cols[0] || "").trim().toLowerCase();
          if (k) meta[k] = String(cols.slice(1).join(",") || "").trim();
        } else {
          headerIdx = i;
          break;
        }
      }
      if (headerIdx === -1) return { table: null, errors: [`${fileName}: missing CSV header row.`] };
      const headers = Utils.parseCsvLine(lines[headerIdx]);
      const colIdx = Object.fromEntries(headers.map((h, i) => [h.trim(), i]));
      ["code", "agent"].forEach(req => {
        if (!(req in colIdx)) errors.push(`${fileName}: missing required column "${req}".`);
      });
      if (errors.length > 0) return { table: null, errors };

      const rows = [];
      for (let i = headerIdx + 1; i < lines.length; i++) {
        const vals = Utils.parseCsvLine(lines[i]);
        const get = (c) => (c in colIdx ? vals[colIdx[c]] ?? "" : "");
        const code = get("code");
        const agent = get("agent");
        if (!code || !agent) continue;
        rows.push({
          code,
          agent,
          drugClass: get("drugClass"),
          tier: get("tier") || "1",
          diskContent: get("diskContent"),
          kbS: toNumOrNull(get("kbS")),
          kbILow: toNumOrNull(get("kbILow")),
          kbIHigh: toNumOrNull(get("kbIHigh")),
          kbR: toNumOrNull(get("kbR")),
          kbIType: get("kbIType"),
          micS: toNumOrNull(get("micS")),
          micILow: toNumOrNull(get("micILow")),
          micIHigh: toNumOrNull(get("micIHigh")),
          micR: toNumOrNull(get("micR")),
          micIType: get("micIType"),
          urineCaret: get("urineCaret").toLowerCase() === "true",
          siteRule: get("siteRule"),
          surrogateOf: get("surrogateOf"),
          notes: get("notes"),
        });
      }
      if (rows.length === 0) errors.push(`${fileName}: no valid breakpoint rows found.`);
      if (errors.length > 0) return { table: null, errors };

      const table = Storage.normalizeTableRecord({
        id: `tbl_${Utils.sanitizeFilename(meta.table || fileName.replace(/\.csv$/i, ""), "clsi")}`,
        table: meta.table || fileName.replace(/\.csv$/i, ""),
        name: meta.name || fileName.replace(/\.csv$/i, ""),
        group: meta.group || "CLSI M100",
        mediaKb: meta.mediakb || "MHA",
        mediaMic: meta.mediamic || "CAMHB",
        atmosphere: meta.atmosphere || "Ambient",
        tempC: meta.tempc || "35",
        hoursKb: meta.hourskb || "16-18",
        hoursMic: meta.hoursmic || "16-20",
        edition: meta.edition || "M100-Ed36 (2026)",
        rows,
      });
      return { table, errors: [] };
    },
    exportTableToCsv(tbl) {
      const rows = [
        ["# Table", tbl.table],
        ["# Name", tbl.name],
        ["# Group", tbl.group],
        ["# MediaKB", tbl.mediaKb],
        ["# MediaMIC", tbl.mediaMic],
        ["# Atmosphere", tbl.atmosphere],
        ["# TempC", tbl.tempC],
        ["# HoursKB", tbl.hoursKb],
        ["# HoursMIC", tbl.hoursMic],
        ["# Edition", tbl.edition],
        Config.REQUIRED_CSV_COLS,
        ...tbl.rows.map(r => Config.REQUIRED_CSV_COLS.map(c => r[c] === null || r[c] === undefined ? "" : r[c])),
      ];
      return `${rows.map(r => r.map(Utils.csvEscape).join(",")).join("\n")}\n`;
    },
    parseExternalEntries(entries) {
      const tables = [];
      let failedCount = 0;
      (Array.isArray(entries) ? entries : []).forEach(entry => {
        const rel = String(entry?.path || "table.csv");
        const { table, errors } = Storage.parseImportedTableCsv(entry?.csv || "", rel);
        if (errors.length > 0) {
          failedCount++;
          console.warn(`Skipped invalid CLSI CSV ${rel}:`, errors);
        } else {
          tables.push(table);
        }
      });
      return { tables, failedCount };
    },
    loadBundledLibrary() {
      const bundle = typeof window !== "undefined" ? window.CLSI_LIBRARY_BUNDLE : null;
      if (!bundle?.files?.length) return { tables: [], version: "", source: "none", failedCount: 0 };
      const { tables, failedCount } = Storage.parseExternalEntries(bundle.files);
      return { tables, version: String(bundle.version || ""), source: "bundle", failedCount };
    },
    async loadExternalLibrary({ skipIfVersionMatches = "" } = {}) {
      const isHttp = typeof location !== "undefined" && /^https?:$/.test(location.protocol);
      if (isHttp && typeof fetch === "function") {
        try {
          const res = await fetch(Config.EXTERNAL_LIBRARY_MANIFEST, { cache: "no-store" });
          if (res.ok) {
            const manifest = await res.json();
            const version = String(manifest?.version || "");
            const files = Array.isArray(manifest?.files) ? manifest.files : [];
            if (skipIfVersionMatches && version === skipIfVersionMatches && Storage.loadSeededKeys().size > 0) {
              return { tables: [], version, source: "cached", failedCount: 0, skipped: true };
            }
            const fetched = await Promise.all(files.map(async relPath => {
              const cleanRel = String(relPath || "").replace(/^\/+/, "");
              const csvRes = await fetch(`${Config.EXTERNAL_LIBRARY_DIR}/${cleanRel.split("/").map(encodeURIComponent).join("/")}`, { cache: "no-store" });
              if (!csvRes.ok) throw new Error(`HTTP ${csvRes.status} for ${cleanRel}`);
              return { path: cleanRel, csv: await csvRes.text() };
            }));
            const parsed = Storage.parseExternalEntries(fetched);
            if (parsed.tables.length || !files.length) return { ...parsed, version, source: "fetch", skipped: false };
          }
        } catch (err) {
          console.warn("HTTP clsi_library fetch failed; falling back to bundle:", err);
        }
      }
      return Storage.loadBundledLibrary();
    },
    buildCaseExportPayload(caseState, settings) {
      return {
        title: Config.APP_TITLE,
        version: Config.APP_VERSION,
        exportedAt: new Date().toISOString(),
        caseState: Utils.deepClone(caseState),
        settingsSnapshot: Utils.deepClone(settings),
      };
    },
    exportCaseJson(caseState, settings) {
      const payload = Storage.buildCaseExportPayload(caseState, settings);
      const slug = Utils.sanitizeFilename(caseState?.patient?.accession || caseState?.patient?.name, "micro_case");
      Utils.downloadFile(`${slug}.json`, JSON.stringify(payload, null, 2), "application/json");
    },
    exportWorksheetCsv(caseState, evaluation) {
      const pt = caseState?.patient || {};
      const rows = [
        ["Microbiology Workbench", Config.APP_VERSION],
        ["Patient", pt.name || "", "MRN", pt.mrn || "", "Accession", pt.accession || ""],
        ["Specimen", evaluation.specimenEval.src?.label || "", "Priority", evaluation.specimenEval.priorityLabel, "Suitability", evaluation.specimenEval.suitabilityLabel],
        [],
        ["Isolate", "Organism", "CLSI Table", "Drug Code", "Agent", "Method", "Raw Value", "Final Interp", "Status", "Note"],
      ];
      evaluation.isolateEvals.forEach(({ id, label, astEval }) => {
        const iso = (caseState?.isolates || []).find(i => i.id === id);
        const orgName = astEval.organism?.name || "Unconfirmed";
        const tbl = astEval.table?.table || "";
        astEval.rows.filter(r => !r.empty || r.overrideReason).forEach(r => {
          rows.push([
            label,
            orgName,
            tbl,
            r.row.code,
            r.row.agent,
            r.rawVal ? (iso?.ast?.method || "Measured") : "Override",
            r.displayValue || r.rawVal || "",
            r.displayInterp || r.finalInterp || "",
            r.suppressed ? "Suppressed" : "Reported",
            r.overrideReason || r.suppressReason || r.roundedNote || "",
          ]);
        });
      });
      const slug = Utils.sanitizeFilename(pt.accession || pt.name, "micro_worksheet");
      downloadCsv(`${slug}_ast.csv`, rows);
      return true;
    },
    clearAllStorage() {
      Object.values(Config.STORAGE_KEYS).forEach(k => {
        try { localStorage.removeItem(k); } catch { /* ignore */ }
      });
    },
  };

  Object.assign(Micro, { Storage });
})(window.Micro = window.Micro || {});
