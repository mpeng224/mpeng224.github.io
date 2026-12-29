(function (TM) {
  "use strict";

  const {
    isPlainObj, addIssue, makeEmptyAboRhTyping, makeEmptyDat,
    Config, Utils, CE, SCREEN_STATUS_MAP,
  } = TM;

  const lsGet = (key, fallback = null) => { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } };
  const lsSet = (key, val, label) => {
    try { localStorage.setItem(key, val); return true; }
    catch (err) { if (label) console.warn(`${label} save error:`, err); return false; }
  };
  const META_KEY_MAP = {
    name: "name", "reagent name": "name",
    type: "type", "reagent type": "type",
    concentration: "concentration", conc: "concentration",
    lot: "lotNumber", "lot #": "lotNumber", "lot#": "lotNumber", "lot number": "lotNumber", lotnumber: "lotNumber",
    exp: "expDate", "exp date": "expDate", expdate: "expDate", expiration: "expDate", "expiration date": "expDate",
  };

  const downloadCsv = (filename, rows) => {
    const csv = `${rows.map(r => r.map(Utils.csvEscape).join(",")).join("\n")}\n`;
    Utils.downloadFile(filename, csv, "text/csv;charset=utf-8");
  };
  const caseExportSlug = (tsNumber, fallback) => {
    const trimmed = String(tsNumber ?? "").trim();
    return Utils.sanitizeFilename(trimmed ? `TS${trimmed}` : "", fallback);
  };

  const Storage = {
    saveJson: (key, data, label) => lsSet(key, JSON.stringify(data), label),
    normalizeSettings(raw) {
      const def = Config.buildDefaultSettings();
      if (!raw || typeof raw !== "object") return def;
      const globalDosageRule = raw.globalDosageRule ? CE.normalizeRuleSpec(raw.globalDosageRule, null) : def.globalDosageRule;
      const stopMarkingWhenExcluded = raw.stopMarkingWhenExcluded !== false;
      const cleanOverrides = {}, temp = { globalDosageRule, stopMarkingWhenExcluded, antigenOverrides: {} };
      Object.entries(isPlainObj(raw.antigenOverrides) ? raw.antigenOverrides : {}).forEach(([ag, spec]) => {
        if (!Utils.isSafeObjectKey(ag) || !spec || typeof spec !== "object") return;
        const defInfo = CE.getDefaultRuleForAntigen(ag, temp);
        if (spec.inheritGlobal) { if (!defInfo.inheritsGlobal && CE.supportsHomozygosity(ag)) cleanOverrides[ag] = { inheritGlobal: true }; return; }
        const cleanRule = CE.normalizeRuleSpec(spec, ag);
        if (!(!defInfo.inheritsGlobal && CE.rulesEqual(cleanRule, defInfo.rule))) cleanOverrides[ag] = cleanRule;
      });
      return { globalDosageRule, stopMarkingWhenExcluded, antigenOverrides: cleanOverrides };
    },
    areSettingsEqual(a, b) {
      if (!a || !b || Boolean(a.stopMarkingWhenExcluded) !== Boolean(b.stopMarkingWhenExcluded) || !CE.rulesEqual(a.globalDosageRule, b.globalDosageRule)) return false;
      const ovA = a.antigenOverrides || {}, ovB = b.antigenOverrides || {}, keysA = Object.keys(ovA);
      return keysA.length === Object.keys(ovB).length && keysA.every(k => k in ovB && Boolean(ovA[k]?.inheritGlobal) === Boolean(ovB[k]?.inheritGlobal) && (ovA[k]?.inheritGlobal || CE.rulesEqual(ovA[k], ovB[k])));
    },
    describeSettingsDiff(cur, next) {
      const lines = [], lbl = v => v ? "Stop Marking When Excluded" : "Mark All Negative Cells";
      if (!CE.rulesEqual(cur.globalDosageRule, next.globalDosageRule)) lines.push(`• Global Dosage Rule: ${CE.describeRule(cur.globalDosageRule)} → ${CE.describeRule(next.globalDosageRule)}`);
      if (Boolean(cur.stopMarkingWhenExcluded) !== Boolean(next.stopMarkingWhenExcluded)) lines.push(`• Marking Behavior: ${lbl(cur.stopMarkingWhenExcluded)} → ${lbl(next.stopMarkingWhenExcluded)}`);
      [...new Set([...Object.keys(cur.antigenOverrides || {}), ...Object.keys(next.antigenOverrides || {})])].forEach(ag => {
        const eC = CE.getEffectiveRule(ag, cur), eN = CE.getEffectiveRule(ag, next);
        if (eC.inheritsGlobal !== eN.inheritsGlobal || !CE.rulesEqual(eC.rule, eN.rule)) {
          const fmt = e => e.inheritsGlobal ? `Global (${CE.describeRule(e.rule)})` : CE.describeRule(e.rule);
          lines.push(`• ${ag}: ${fmt(eC)} → ${fmt(eN)}`);
        }
      });
      return lines.length > 0 ? lines.join("\n") : "• Settings configuration differs.";
    },
    loadSettings() {
      try { const raw = lsGet(Config.STORAGE_KEYS.SETTINGS); if (raw) return Storage.normalizeSettings(JSON.parse(raw)); }
      catch (err) { console.warn("Settings load error:", err); }
      return Config.buildDefaultSettings();
    },
    saveSettings: (settingsObj) => Storage.saveJson(Config.STORAGE_KEYS.SETTINGS, settingsObj, "Settings"),
    hasSavedLibrary: () => lsGet(Config.STORAGE_KEYS.LIBRARY) !== null,
    loadLibrary() {
      try {
        const raw = lsGet(Config.STORAGE_KEYS.LIBRARY);
        if (raw !== null) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            const cleaned = parsed
              .filter(entry => isPlainObj(entry) && Array.isArray(entry.cells) && entry.cells.some(isPlainObj))
              .map(Storage.normalizeLotRecord)
              .filter(l => l.cells.length > 0);
            if (cleaned.length !== parsed.length) Storage.saveLibrary(cleaned);
            return cleaned;
          }
        }
      } catch (err) { console.warn("Library load error:", err); }
      return [];
    },
    saveLibrary: (lots) => Storage.saveJson(Config.STORAGE_KEYS.LIBRARY, lots, "Library"),
    loadLibraryVersion: () => String(lsGet(Config.STORAGE_KEYS.LIBRARY_VERSION, "")),
    saveLibraryVersion: (ver) => ver ? lsSet(Config.STORAGE_KEYS.LIBRARY_VERSION, String(ver)) : true,
    getLotIdentityKey: (lot) => `${String(lot?.type || "").trim()}|${String(lot?.lotNumber || "").trim()}`,
    loadSeededLotKeys() {
      try {
        const raw = lsGet(Config.STORAGE_KEYS.LIBRARY_SEEDED);
        const parsed = raw ? JSON.parse(raw) : [];
        return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
      } catch { return new Set(); }
    },
    saveSeededLotKeys: (keySet) => Storage.saveJson(Config.STORAGE_KEYS.LIBRARY_SEEDED, [...keySet], "Library Seeded"),
    parseExternalCsvEntries(entries) {
      const lots = [], usedIds = new Set(); let failedCount = 0;
      (Array.isArray(entries) ? entries : []).forEach(entry => {
        const relPath = String(entry?.path || entry?.fileName || "antigram.csv");
        const fileName = relPath.split("/").pop() || "antigram.csv";
        try {
          const { lot, errors } = Storage.parseImportedLotFile(entry?.csv || "", fileName);
          if (errors.length > 0) { failedCount++; console.warn(`Skipped invalid external antigram ${relPath}:`, errors); return; }
          const baseId = `lot_${Utils.sanitizeFilename(lot.lotNumber || fileName.replace(/\.csv$/i, ""), "csv")}`;
          let detId = baseId, n = 2;
          while (usedIds.has(detId)) detId = `${baseId}_${n++}`;
          usedIds.add(detId); lots.push({ ...lot, id: detId });
        } catch (err) { failedCount++; console.warn(`Failed to parse external antigram ${relPath}:`, err); }
      });
      return { lots, failedCount };
    },
    loadBundledLibraryLots() {
      const bundle = typeof window !== "undefined" ? window.ANTIGRAM_LIBRARY_BUNDLE : null;
      if (!bundle?.files?.length) return { lots: [], version: "", source: "none", failedCount: 0 };
      const { lots, failedCount } = Storage.parseExternalCsvEntries(bundle.files);
      return { lots, version: String(bundle.version || ""), source: "bundle", failedCount };
    },
    async loadExternalLibraryLots({ skipIfVersionMatches = "", allowMatchingBundle = false } = {}) {
      const isHttp = typeof location !== "undefined" && /^https?:$/.test(location.protocol);
      if (isHttp && typeof fetch === "function") {
        try {
          const res = await fetch(Config.EXTERNAL_LIBRARY_MANIFEST, { cache: "no-store" });
          if (res.ok) {
            const manifest = await res.json();
            const version = String(manifest?.version || "");
            const files = Array.isArray(manifest?.files) ? manifest.files : [];
            if (skipIfVersionMatches && version === skipIfVersionMatches && Storage.loadSeededLotKeys().size > 0) {
              return { lots: [], version, source: "cached", failedCount: 0, skipped: true };
            }
            const bundle = allowMatchingBundle && version && typeof window !== "undefined" ? window.ANTIGRAM_LIBRARY_BUNDLE : null;
            if (bundle?.version === version && bundle.files?.length) {
              const parsed = Storage.parseExternalCsvEntries(bundle.files);
              if (parsed.lots.length || !files.length) return { ...parsed, version, source: "bundle", skipped: false };
            }
            const fetched = await Promise.all(files.map(async relPath => {
              const cleanRel = String(relPath || "").replace(/^\/+/, "");
              const csvRes = await fetch(`${Config.EXTERNAL_LIBRARY_DIR}/${cleanRel.split("/").map(encodeURIComponent).join("/")}`, { cache: "no-store" });
              if (!csvRes.ok) throw new Error(`HTTP ${csvRes.status} for ${cleanRel}`);
              return { path: cleanRel, csv: await csvRes.text() };
            }));
            const parsed = Storage.parseExternalCsvEntries(fetched);
            if (parsed.lots.length || !files.length) return { ...parsed, version, source: "fetch", skipped: false };
          }
        } catch (err) {
          console.warn("HTTP antigram_library fetch failed; falling back to bundled CSVs:", err);
        }
      }
      return Storage.loadBundledLibraryLots();
    },
    normalizeLotRecord(lot) {
      const src = isPlainObj(lot) ? lot : {}, name = String(src.name || "").trim();
      const rawAgs = Array.isArray(src.antigens) ? src.antigens.map(a => String(a ?? "").trim()).filter(Utils.isSafeObjectKey) : [];
      return {
        id: Utils.sanitizeId(src.id, "lot"), name,
        type: Config.VALID_LOT_TYPES.has(src.type) ? src.type : "Panel",
        concentration: Config.VALID_CONCENTRATIONS.has(src.concentration) ? src.concentration : Utils.inferConcentration(name),
        lotNumber: String(src.lotNumber || "").trim(), expDate: String(src.expDate || "").trim(),
        antigens: rawAgs.length > 0 ? rawAgs : [...Config.STANDARD_ANTIGENS],
        cells: Array.isArray(src.cells) ? src.cells.filter(isPlainObj).map(c => ({
          cellId: String(c.cellId ?? ""), rh: String(c.rh ?? ""), donor: String(c.donor ?? ""), antigens: Utils.cleanAntigenMap(c.antigens),
        })) : [],
      };
    },
    exportLotToCsv(lot) {
      const rows = [
        ["# Name", lot.name || ""],
        ["# Type", lot.type || "Panel"],
        ["# Concentration", lot.concentration],
        ["# Lot", lot.lotNumber || ""],
        ["# Exp", lot.expDate || ""],
        ["Cell", "Rh-hr", "Donor", ...lot.antigens],
        ...lot.cells.map(c => [c.cellId, c.rh, c.donor, ...lot.antigens.map(ag => {
          const raw = String(c.antigens?.[ag] ?? "/").trim();
          return Config.VALID_ANTIGEN_VALUES.has(raw.toLowerCase()) ? (raw || "/") : "/";
        })]),
      ];
      downloadCsv(`${Utils.sanitizeFilename(lot.lotNumber, "lot")}_antigram.csv`, rows);
    },
    parseImportedLotFile(rawText, fileName) {
      const cleanText = String(rawText || "").replace(/^\uFEFF/, ""), issues = [];
      let candidateLot = null, needsMetadataReview = false;
      if (fileName.toLowerCase().endsWith(".json")) {
        const parsed = JSON.parse(cleanText);
        const validCells = isPlainObj(parsed) && Array.isArray(parsed.cells) ? parsed.cells.filter(isPlainObj) : [];
        if (validCells.length === 0) throw new Error("JSON lot must contain a cells array with at least one valid cell object.");
        candidateLot = Storage.normalizeLotRecord({
          ...parsed, id: Utils.generateId("lot"), name: parsed.name || fileName.replace(/\.json$/i, ""),
          antigens: parsed.antigens || Object.keys(validCells[0]?.antigens || {}), cells: validCells,
        });
      } else {
        const allLines = cleanText.split(/\r?\n/).filter(l => l.trim()), csvMeta = {};
        let dataStartIdx = 0;
        while (dataStartIdx < allLines.length) {
          const cols = Utils.parseCsvLine(allLines[dataStartIdx]), first = String(cols[0] || "").trim();
          if (!first.startsWith("#")) break;
          const stripped = first.replace(/^#+\s*/, "").trim();
          const hasCol2 = cols.length >= 2 && String(cols[1] ?? "").trim() !== "";
          const ci = hasCol2 ? -1 : stripped.indexOf(":");
          const key = (hasCol2 ? stripped.replace(/:$/, "") : ci >= 0 ? stripped.slice(0, ci) : stripped.replace(/:$/, "")).trim().toLowerCase();
          const val = hasCol2 ? String(cols[1] ?? "").trim() : ci >= 0 ? stripped.slice(ci + 1).trim() : "";
          if (META_KEY_MAP[key]) csvMeta[META_KEY_MAP[key]] = val;
          dataStartIdx++;
        }
        const lines = allLines.slice(dataStartIdx);
        if (lines.length < 2) throw new Error("CSV must include a header row and at least 1 cell row.");
        const rawHeaders = Utils.parseCsvLine(lines[0]);
        while (rawHeaders.length > 0 && !String(rawHeaders[rawHeaders.length - 1] || "").trim()) rawHeaders.pop();
        const roles = { cell: -1, rh: -1, donor: -1 }, agCols = [], seenAgs = new Set(), dupAgs = new Set();
        rawHeaders.forEach((h, idx) => {
          const agName = h.trim(), norm = agName.toLowerCase();
          if (!norm || norm === "flag") return;
          if (["cell", "cell #", "cell#", "cell id", "cellid"].includes(norm)) roles.cell = idx;
          else if (["rh-hr", "rh", "rh phenotype", "rhesus"].includes(norm)) roles.rh = idx;
          else if (["donor", "donor #", "donor#", "donor id", "donorid"].includes(norm)) roles.donor = idx;
          else if (Utils.isSafeObjectKey(agName)) {
            if (seenAgs.has(agName)) {
              if (!dupAgs.has(agName)) {
                dupAgs.add(agName);
                addIssue(issues, "ERROR", `CSV Header [${agName}]`, `Duplicate antigen column "${agName}" in CSV header.`);
              }
            } else {
              seenAgs.add(agName);
              agCols.push({ name: agName, idx });
            }
          }
        });
        if (roles.cell === -1) throw new Error('CSV is missing a "Cell" header column.');
        if (agCols.length === 0) throw new Error("CSV contains no antigen columns.");
        const cells = lines.slice(1).map((line, rIdx) => {
          const cols = Utils.parseCsvLine(line);
          while (cols.length > rawHeaders.length && !String(cols[cols.length - 1] || "").trim()) cols.pop();
          const cellId = cols[roles.cell] ?? "";
          if (cellId && cols.length !== rawHeaders.length) addIssue(issues, "ERROR", `CSV Row ${dataStartIdx + rIdx + 2} (Cell ${cellId})`, `Row has ${cols.length} column(s), expected ${rawHeaders.length} to match the header (check for missing or extra commas).`);
          return {
            cellId, rh: roles.rh >= 0 ? (cols[roles.rh] ?? "") : "", donor: roles.donor >= 0 ? (cols[roles.donor] ?? "") : "",
            antigens: Object.fromEntries(agCols.map(a => [a.name, cols[a.idx] === undefined || cols[a.idx] === "" ? "/" : cols[a.idx]])),
          };
        }).filter(c => c.cellId);
        if (cells.length === 0) throw new Error("No valid cell rows found in CSV.");
        needsMetadataReview = !(csvMeta.name && Config.VALID_LOT_TYPES.has(csvMeta.type) && Config.VALID_CONCENTRATIONS.has(csvMeta.concentration) && csvMeta.lotNumber);
        const resolvedName = csvMeta.name || fileName.replace(/\.csv$/i, "").trim();
        candidateLot = Storage.normalizeLotRecord({
          id: Utils.generateId("lot"), name: resolvedName,
          type: Config.VALID_LOT_TYPES.has(csvMeta.type) ? csvMeta.type : (/selected|panel\s*b/i.test(resolvedName) ? "Selected Cells" : cells.length <= 4 ? "Screen" : "Panel"),
          concentration: Config.VALID_CONCENTRATIONS.has(csvMeta.concentration) ? csvMeta.concentration : Utils.inferConcentration(resolvedName),
          lotNumber: csvMeta.lotNumber || `IMP-${String(Date.now()).slice(-4)}`, expDate: csvMeta.expDate || "", antigens: agCols.map(a => a.name), cells,
        });
      }
      if (!candidateLot.name) addIssue(issues, "ERROR", "Lot", "Missing Reagent Name.");
      if (!candidateLot.lotNumber) addIssue(issues, "ERROR", "Lot", "Missing Lot Number.");
      CE.validateAntigramData(candidateLot.cells, candidateLot.antigens, candidateLot.name || fileName, null, false, issues);
      return { lot: candidateLot, errors: issues.filter(i => i.severity === "ERROR"), needsMetadataReview };
    },
    exportInvestigationCsv(caseState, res, settings) {
      const pt = caseState.patient, rows = [], abo = res.aboRhResult, t = caseState.aboRhTyping || makeEmptyAboRhTyping();
      const datRes = res.datResult || { hasAnyEntry: false };
      if (!res.panelLot && !res.screenLot && !abo.hasAnyEntry && !datRes.hasAnyEntry && (res.crossmatchResult?.unitResults?.length || 0) === 0) return false;
      const rowFlag = rxns => CE.isRowInvalid(rxns) ? "INVALID" : CE.isCellValidPositive(rxns) ? "*" : "";
      const pushCellRows = (cells, ags, phases, marks) => cells.forEach(c => { rows.push([
        rowFlag(c.reactions), c.cellId, c.rh, c.donor, ...ags.map(ag => `${c.antigens[ag] ?? "/"}${marks[c.cellId]?.[ag] || ""}`), ...phases.map(p => c.reactions[p] ?? ""),
      ]); });
      const customPairs = Object.keys(settings.antigenOverrides || {}).map(ag => {
        const eff = CE.getEffectiveRule(ag, settings); return `${ag}=${eff.inheritsGlobal ? "Global" : CE.describeRule(eff.rule)}`;
      });
      rows.push(
        [Config.APP_TITLE, `v${Config.APP_VERSION}`],
        ["Patient", pt.name, "MRN", pt.mrn, "DOB", pt.dob || "", pt.specimenType === "donor" ? "Donor #" : "TS#", pt.tsNumber, "Specimen Type", Config.SPECIMEN_TYPES[abo.specimenType] || "Adult Patient", "ABO/Rh", abo.overallLabel],
        ["Collection Date", pt.collectionDate, "Testing Date", pt.testingDate, "Tech", pt.techInitials, "Transfused Last 3 Mo", pt.transfusedLast3Mo ? "Yes (Ineligible)" : "No (Eligible)"],
        ["Exclusion Policy", `Global: ${CE.describeRule(settings.globalDosageRule)}`, "Marking", settings.stopMarkingWhenExcluded ? "Stop When Excluded" : "Mark All Negative", "Custom Overrides", customPairs.join("; ") || "None"], [],
        ["ABO & RH (D) TYPING"],
        ["Anti-A", "Anti-B", "Anti-A,B", "A1 Cells", "B Cells", "ABO Interpretation", "Anti-D", "Diluent Control", "Rh (D) Interpretation", "Final ABO/Rh"],
        [t.forward?.antiA ?? "", t.forward?.antiB ?? "", t.forward?.antiAB ?? "", t.reverse?.a1Cells ?? "", t.reverse?.bCells ?? "", abo.aboGroup || abo.aboNote || "Awaiting", t.rh?.antiD ?? "", t.rh?.control ?? "", abo.finalRhLabel, abo.overallLabel],
      );
      if (abo.weakDActive) rows.push(
        ["WEAK D TESTING (IAT)", "Weak D Anti-D", "Anti-D CC", "Weak D Control", "Control CC", "Weak D Interpretation"],
        ["", t.weakD?.antiD ?? "", t.weakD?.antiDCc ?? "", t.weakD?.control ?? "", t.weakD?.controlCc ?? "", abo.weakDNote || abo.weakDStatus],
      );
      rows.push([]);
      const screenAntigens = res.panelLot ? res.antigens : (res.screenLot?.antigens || [...Config.STANDARD_ANTIGENS]);
      if (res.screenLot) {
        rows.push([`ANTIBODY SCREEN: ${res.screenLot.name} (Lot ${res.screenLot.lotNumber}, ${caseState.screenMethod})`, "Status", (SCREEN_STATUS_MAP[res.screenStatus]?.[1] || res.screenStatus)], ["Flag", "Cell", "Rh-hr", "Donor", ...screenAntigens, ...res.screenPhases]);
        pushCellRows(res.screenCells, screenAntigens, res.screenPhases, res.screenFollowup.markings); rows.push([]);
      }
      if (res.panelLot) {
        const { antigens, panelPhases: phases, initialCells, initialStates, initialMarkings, followupTracking, hasAnyTested } = res;
        rows.push(
          [`ANTIBODY PANEL: ${res.panelLot.name} (Lot ${res.panelLot.lotNumber}, ${caseState.panelMethod})`],
          ["", "Top Marking", "", "", ...antigens.map(ag => {
            if (!hasAnyTested) return "";
            if (initialStates[ag]?.excluded) return "X";
            const ft = followupTracking[ag];
            if (ft?.cells.length > 0) return ft.conflict ? `${ft.cells.join("; ")} (CONFLICT)` : ft.complete ? ft.cells.join("; ") : `${ft.cells.join("; ")} (partial)`;
            return CE.getTopExclusionSymbol(initialStates[ag]);
          }), ...phases.map(() => "")],
          ["Flag", "Cell", "Rh-hr", "Donor", ...antigens, ...phases],
        );
        pushCellRows(initialCells, antigens, phases, initialMarkings);
        rows.push(
          [rowFlag(res.acReactions), "AC", "Patient", "Autocontrol", ...antigens.map(() => ""), ...phases.map(p => res.acReactions[p] ?? "")],
          ["", "Still Needed", "", "", ...antigens.map(ag => hasAnyTested ? CE.getRemainingExclusionCount(initialStates[ag]) : ""), ...phases.map(() => "")], [],
        );
        res.selectedCellResults.forEach(sc => {
          rows.push([`SELECTED CELLS: ${sc.block.name} (Lot ${sc.block.lotNumber}, ${sc.method})`], ["Flag", "Cell", "Rh-hr", "Donor", ...antigens, ...sc.phases]);
          pushCellRows(sc.cells, antigens, sc.phases, sc.markings); rows.push([]);
        });
        rows.push(
          ["CLINICAL SUMMARY"],
          ["Antibody Investigation Indicated", res.investigationIndicated ? "Yes (Positive Screen)" : res.screenStatus === "negative" ? "No (Negative Screen)" : "Pending / Invalid Screen"],
          ["Suspected Antibody ID", res.suspected.map(ag => CE.formatSuspectedAntibodyText(ag, Boolean(res.ro3[ag]?.met))).join("\n") || "None"],
          ["Autocontrol", Utils.formatPhaseReactions(res.panelPhases, res.acReactions) || "Not Entered"],
          ["Initial CROs (untouched)", res.initialCros.map(a => `Anti-${a}`).join(", ") || "None"],
          ["Remaining CROs", res.remainingCros.map(a => `Anti-${a}`).join(", ") || "None"],
        );
        if (res.phenoExcludedCros.length > 0) rows.push(["CROs Ruled Out by Patient Phenotype", res.phenoExcludedCros.map(a => `Anti-${a} (Pt Ag+)`).join(", ")]);
        rows.push(["Low-Freq Unexcluded", res.lowFreq.map(a => `Anti-${a}`).join(", ") || "None"]);
        if (res.contradictions.length > 0) rows.push(["Clinical Discrepancies", res.contradictions.map(c => `Anti-${c.antigen} neg on ${c.cellLabel}`).join("; ")]);
        rows.push([]);
      }
      if (res.phenoDisplayAntigens.length > 0) {
        rows.push(["RED CELL PHENOTYPING"]);
        res.phenoDisplayAntigens.forEach(ag => {
          const pr = res.phenoResults[ag], c = pr.card;
          const ccOf = (row, ok = pr.requiresCc) => ok ? (row?.cc || "") : "N/A";
          const ctrlRow = (lbl, ctrl, ev) => [lbl, ctrl?.lotNumber || "", ctrl?.cellId || "", ctrl?.result || "", ccOf(ctrl), ev.status];
          rows.push(
            [`Anti-${ag}`, "Manufacturer", c.manufacturer || "", "Lot #", c.lotNumber || "", "Method", pr.method, "QC Status", pr.qcStatus === "cc_pending" ? "CC REQUIRED" : pr.qcStatus.toUpperCase()],
            ["Sample", "Control Lot #", "Control Cell #", "Result", "CC", "Interpretation"],
            ["Patient Cells", "", "", pr.patientIneligible ? "Ineligible" : (c.patient?.result || ""), ccOf(c.patient, pr.requiresCc && !pr.patientIneligible), pr.patientStatus],
            ctrlRow("Positive Control", c.posCtrl, pr.posEval),
            ctrlRow("Negative Control", c.negCtrl, pr.negEval),
            ...(caseState.donorUnits || []).map((u, idx) => { const d = c.donors?.[u.id] || {}; return [`Donor #${idx + 1}: ${u.unitNumber || "Unlabelled"}`, "", "", d.result || "", ccOf(d), pr.donorResults[u.id]?.status || "pending"]; }), [],
          );
        });
      }
      const xm = res.crossmatchResult;
      if (xm?.unitResults.length > 0) {
        rows.push(
          [
            xm.methodType === "IS" ? "IMMEDIATE SPIN (IS) CROSSMATCH" : `IAT CROSSMATCH (${xm.method})`,
            "History of Irregular Ab", xm.historyOfIrregularAb ? "Yes" : "No",
            "IS XM Eligible", xm.isEligible ? "Yes" : "No",
          ],
          ["Donor Unit #", "Donor ABO/Rh", "Required Phenotypes", ...xm.phases, "Xmatch Compat", "Notes"]
        );
        xm.unitResults.forEach(ur => { rows.push([ur.unit.unitNumber || ur.unitLabel, ur.unit.aboRh || "", ur.reqPhenos.map(p => `${p.antigen}: ${p.label}`).join("; ") || "None required", ...xm.phases.map(p => ur.reactions[p] ?? ""), ur.compat, [...ur.reasons, ...ur.warnings].join("; ")]); });
        rows.push([]);
      }
      if (datRes.hasAnyEntry) {
        const d = caseState.dat || makeEmptyDat();
        rows.push(
          ["DIRECT ANTIGLOBULIN TEST (DAT)", "DAT Interpretation", datRes.interpretation],
          ["Tube / Reagent", "Immediate", "Five Minutes (RT)", "Check Cells (CC)", "Status"],
          ["Polyspecific AHG (poly)", d.poly?.imm ?? "", d.poly?.fiveMin ?? "", d.poly?.cc ?? "", datRes.polyStatus],
          ["Saline Control (sal)", d.saline?.imm ?? "", d.saline?.fiveMin ?? "", "N/A", datRes.salStatus],
        );
        if (datRes.diffActive) rows.push(
          ["Differential DAT — Anti-IgG", d.igg?.imm ?? "", "N/A", d.igg?.cc ?? "", datRes.iggStatus],
          ["Differential DAT — Anti-C3", d.c3?.imm ?? "", d.c3?.fiveMin ?? "", d.c3?.cc ?? "", datRes.c3Status],
        );
        rows.push([]);
      }
      downloadCsv(`${caseExportSlug(pt.tsNumber, "type_screen_workup")}_worksheet.csv`, rows);
      return true;
    },
    exportInvestigationJson(caseState, res, settings) {
      const cleanPheno = {}, ptTransfused = Boolean(caseState.patient?.transfusedLast3Mo);
      Object.entries(caseState.phenotyping || {}).forEach(([ag, card]) => {
        if (!card || typeof card !== "object") return;
        const copy = Utils.deepClone(card);
        if (ptTransfused || copy.previouslyTyped) copy.patient = { result: "", cc: "" };
        if (copy.method !== "IAT") [copy.patient, copy.posCtrl, copy.negCtrl, ...Object.values(copy.donors || {})].forEach(r => { if (r) r.cc = ""; });
        cleanPheno[ag] = copy;
      });
      const abo = res.aboRhResult, xm = res.crossmatchResult, dat = res.datResult;
      const payload = {
        title: Config.APP_TITLE, version: Config.APP_VERSION,
        caseState: { ...caseState, phenotyping: cleanPheno, missingLotNotices: undefined },
        lotSnapshots: { screenLot: res.screenLot ? Utils.deepClone(res.screenLot) : null, panelLot: res.panelLot ? Utils.deepClone(res.panelLot) : null },
        settings,
        summary: {
          aboRh: { specimenType: abo.specimenType, aboGroup: abo.aboGroup, aboStatus: abo.aboStatus, rhFinal: abo.rhFinal, finalRhStatus: abo.finalRhStatus, weakDStatus: abo.weakDStatus, finalAboRh: abo.finalAboRh, overallLabel: abo.overallLabel },
          screenStatus: res.screenStatus, investigationIndicated: res.investigationIndicated,
          suspectedAntibodies: res.suspected.map(ag => CE.formatSuspectedAntibodyText(ag, Boolean(res.ro3[ag]?.met))),
          autocontrol: res.acReactions,
          initialCros: res.initialCros.map(a => `Anti-${a}`), remainingCros: res.remainingCros.map(a => `Anti-${a}`),
          phenoExcludedCros: res.phenoExcludedCros.map(a => `Anti-${a}`), lowFrequency: res.lowFreq.map(a => `Anti-${a}`),
          contradictions: res.contradictions, unexplainedPositives: res.unexplainedPos,
          ro3: Object.fromEntries(Object.entries(res.ro3).map(([ag, r]) => [CE.formatSuspectedAntibodyText(ag, r.met), { met: r.met, posCells: r.allPos, negCells: r.allNeg }])),
          crossmatch: { method: xm.method, methodType: xm.methodType, historyOfIrregularAb: xm.historyOfIrregularAb, isEligible: xm.isEligible, units: xm.unitResults.map(u => ({ unitNumber: u.unit.unitNumber, aboRh: u.unit.aboRh, compat: u.compat, reasons: u.reasons, warnings: u.warnings })) },
          dat: { hasAnyEntry: dat.hasAnyEntry, overallStatus: dat.overallStatus, interpretation: dat.interpretation, polyStatus: dat.polyStatus, diffActive: dat.diffActive, iggStatus: dat.iggStatus, c3Status: dat.c3Status },
          validationIssues: res.issues.map(({ severity, location, message }) => ({ severity, location, message })),
          documentationIncomplete: (res.documentation?.missing || []).map(m => m.message),
        },
      };
      Utils.downloadFile(`${caseExportSlug(caseState.patient.tsNumber, "antibody_workup")}_case.json`, JSON.stringify(payload, null, 2), "application/json");
    },
  };

  Object.assign(TM, { Storage });
})(window.TM = window.TM || {});
