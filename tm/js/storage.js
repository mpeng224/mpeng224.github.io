(function (TM) {
  "use strict";

  const {
    isPlainObj, addIssue, makeEmptyAboRhTyping, makeEmptyDat,
    Config, Utils, CE, SCREEN_STATUS_MAP,
  } = TM;

  /* MODULE 4: STORAGE, SERIALIZATION & IMPORT / EXPORT */
  const Storage = {
    saveJson(key, data, label) {
      try { localStorage.setItem(key, JSON.stringify(data)); return true; }
      catch (err) { console.warn(`${label} save error:`, err); return false; }
    },
    normalizeSettings(raw) {
      const def = Config.buildDefaultSettings();
      if (!raw || typeof raw !== "object") return def;
      const globalDosageRule = raw.globalDosageRule ? CE.normalizeRuleSpec(raw.globalDosageRule, null) : def.globalDosageRule;
      const stopMarkingWhenExcluded = raw.stopMarkingWhenExcluded !== false;
      const cleanOverrides = {}, tempSettings = { globalDosageRule, stopMarkingWhenExcluded, antigenOverrides: {} };
      Object.entries(raw.antigenOverrides && typeof raw.antigenOverrides === "object" ? raw.antigenOverrides : {}).forEach(([ag, spec]) => {
        if (!Utils.isSafeObjectKey(ag) || !spec || typeof spec !== "object") return;
        const defInfo = CE.getDefaultRuleForAntigen(ag, tempSettings);
        if (spec.inheritGlobal) {
          if (!defInfo.inheritsGlobal && CE.supportsHomozygosity(ag)) cleanOverrides[ag] = { inheritGlobal: true };
          return;
        }
        const cleanRule = CE.normalizeRuleSpec(spec, ag);
        if (!(!defInfo.inheritsGlobal && CE.rulesEqual(cleanRule, defInfo.rule))) cleanOverrides[ag] = cleanRule;
      });
      return { globalDosageRule, stopMarkingWhenExcluded, antigenOverrides: cleanOverrides };
    },
    areSettingsEqual(a, b) {
      if (!a || !b || Boolean(a.stopMarkingWhenExcluded) !== Boolean(b.stopMarkingWhenExcluded) || !CE.rulesEqual(a.globalDosageRule, b.globalDosageRule)) return false;
      const ovA = a.antigenOverrides || {}, ovB = b.antigenOverrides || {}, keysA = Object.keys(ovA);
      if (keysA.length !== Object.keys(ovB).length) return false;
      return keysA.every(k => k in ovB && Boolean(ovA[k]?.inheritGlobal) === Boolean(ovB[k]?.inheritGlobal) && (ovA[k]?.inheritGlobal || CE.rulesEqual(ovA[k], ovB[k])));
    },
    describeSettingsDiff(cur, next) {
      const lines = [];
      if (!CE.rulesEqual(cur.globalDosageRule, next.globalDosageRule)) {
        lines.push(`• Global Dosage Rule: ${CE.describeRule(cur.globalDosageRule)} → ${CE.describeRule(next.globalDosageRule)}`);
      }
      if (Boolean(cur.stopMarkingWhenExcluded) !== Boolean(next.stopMarkingWhenExcluded)) {
        const lbl = v => v ? "Stop Marking When Excluded" : "Mark All Negative Cells";
        lines.push(`• Marking Behavior: ${lbl(cur.stopMarkingWhenExcluded)} → ${lbl(next.stopMarkingWhenExcluded)}`);
      }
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
      try {
        const raw = localStorage.getItem(Config.STORAGE_KEYS.SETTINGS);
        if (raw) return Storage.normalizeSettings(JSON.parse(raw));
      } catch (err) { console.warn("Settings load error:", err); }
      return Config.buildDefaultSettings();
    },
    saveSettings: (settingsObj) => Storage.saveJson(Config.STORAGE_KEYS.SETTINGS, settingsObj, "Settings"),
    hasSavedLibrary() {
      try { return localStorage.getItem(Config.STORAGE_KEYS.LIBRARY) !== null; }
      catch { return false; }
    },
    loadLibrary() {
      try {
        const raw = localStorage.getItem(Config.STORAGE_KEYS.LIBRARY);
        if (raw !== null) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            const cleaned = parsed
              .filter(entry => isPlainObj(entry) && Array.isArray(entry.cells) && entry.cells.some(isPlainObj))
              .map(Storage.normalizeLotRecord)
              .filter(l => l.cells.length > 0 && !Config.LEGACY_REMOVED_LOTS.has(l.lotNumber));
            if (cleaned.length !== parsed.length) Storage.saveLibrary(cleaned);
            return cleaned;
          }
        }
      } catch (err) { console.warn("Library load error:", err); }
      return [];
    },
    saveLibrary: (lots) => Storage.saveJson(Config.STORAGE_KEYS.LIBRARY, lots, "Library"),
    loadLibraryVersion() {
      try { return String(localStorage.getItem(Config.STORAGE_KEYS.LIBRARY_VERSION) || ""); }
      catch { return ""; }
    },
    saveLibraryVersion(ver) {
      try { if (ver) localStorage.setItem(Config.STORAGE_KEYS.LIBRARY_VERSION, String(ver)); return true; }
      catch { return false; }
    },
    getLotIdentityKey: (lot) => `${String(lot?.type || "").trim()}|${String(lot?.lotNumber || "").trim()}`,
    loadSeededLotKeys() {
      try {
        const raw = localStorage.getItem(Config.STORAGE_KEYS.LIBRARY_SEEDED);
        const parsed = raw ? JSON.parse(raw) : [];
        return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
      } catch { return new Set(); }
    },
    saveSeededLotKeys: (keySet) => Storage.saveJson(Config.STORAGE_KEYS.LIBRARY_SEEDED, [...keySet], "Library Seeded"),
    parseExternalCsvEntries(entries) {
      const lots = [], usedIds = new Set();
      let failedCount = 0;
      (Array.isArray(entries) ? entries : []).forEach(entry => {
        const relPath = String(entry?.path || entry?.fileName || "antigram.csv");
        const fileName = relPath.split("/").pop() || "antigram.csv";
        try {
          const { lot, errors } = Storage.parseImportedLotFile(entry?.csv || "", fileName);
          if (errors.length > 0) {
            failedCount++;
            console.warn(`Skipped invalid external antigram ${relPath}:`, errors);
            return;
          }
          const baseId = `lot_${Utils.sanitizeFilename(lot.lotNumber || fileName.replace(/\.csv$/i, ""), "csv")}`;
          let detId = baseId, n = 2;
          while (usedIds.has(detId)) detId = `${baseId}_${n++}`;
          usedIds.add(detId);
          lots.push({ ...lot, id: detId });
        } catch (err) {
          failedCount++;
          console.warn(`Failed to parse external antigram ${relPath}:`, err);
        }
      });
      return { lots, failedCount };
    },
    loadBundledLibraryLots() {
      const bundle = typeof window !== "undefined" ? window.ANTIGRAM_LIBRARY_BUNDLE : null;
      if (!bundle || !Array.isArray(bundle.files) || bundle.files.length === 0) {
        return { lots: [], version: "", source: "none", failedCount: 0 };
      }
      const { lots, failedCount } = Storage.parseExternalCsvEntries(bundle.files);
      return { lots, version: String(bundle.version || ""), source: "bundle", failedCount };
    },
    async loadExternalLibraryLots() {
      const isHttp = typeof location !== "undefined" && (location.protocol === "http:" || location.protocol === "https:");
      if (isHttp && typeof fetch === "function") {
        try {
          const res = await fetch(Config.EXTERNAL_LIBRARY_MANIFEST, { cache: "no-store" });
          if (res.ok) {
            const manifest = await res.json();
            const files = Array.isArray(manifest?.files) ? manifest.files : [];
            const fetched = await Promise.all(files.map(async relPath => {
              const cleanRel = String(relPath || "").replace(/^\/+/, "");
              const url = `${Config.EXTERNAL_LIBRARY_DIR}/${cleanRel.split("/").map(encodeURIComponent).join("/")}`;
              const csvRes = await fetch(url, { cache: "no-store" });
              if (!csvRes.ok) throw new Error(`HTTP ${csvRes.status} for ${cleanRel}`);
              return { path: cleanRel, csv: await csvRes.text() };
            }));
            const { lots, failedCount } = Storage.parseExternalCsvEntries(fetched);
            if (lots.length > 0 || files.length === 0) return { lots, version: String(manifest?.version || ""), source: "fetch", failedCount };
          }
        } catch (err) {
          console.warn("HTTP antigram_library fetch failed; falling back to bundled CSVs:", err);
        }
      }
      return Storage.loadBundledLibraryLots();
    },
    normalizeLotRecord(lot) {
      const src = isPlainObj(lot) ? lot : {};
      const name = String(src.name || "").trim();
      const rawAgs = Array.isArray(src.antigens) ? src.antigens.map(a => String(a ?? "").trim()).filter(Utils.isSafeObjectKey) : [];
      return {
        id: Utils.sanitizeId(src.id, "lot"),
        name,
        type: Config.VALID_LOT_TYPES.has(src.type) ? src.type : "Panel",
        concentration: Config.VALID_CONCENTRATIONS.has(src.concentration) ? src.concentration : Utils.inferConcentration(name),
        lotNumber: String(src.lotNumber || "").trim(),
        expDate: String(src.expDate || "").trim(),
        antigens: rawAgs.length > 0 ? rawAgs : [...Config.STANDARD_ANTIGENS],
        cells: Array.isArray(src.cells) ? src.cells.filter(isPlainObj).map(c => ({
          cellId: String(c.cellId ?? ""), rh: String(c.rh ?? ""), donor: String(c.donor ?? ""), antigens: Utils.cleanAntigenMap(c.antigens),
        })) : [],
      };
    },
    exportLotToCsv(lot) {
      const escRow = r => r.map(Utils.csvEscape).join(",");
      const rows = [
        ["# Name", lot.name || ""], ["# Type", lot.type || "Panel"],
        ["# Concentration", lot.concentration],
        ["# Lot", lot.lotNumber || ""], ["# Exp", lot.expDate || ""],
        ["Cell", "Rh-hr", "Donor", ...lot.antigens],
        ...lot.cells.map(c => [c.cellId, c.rh, c.donor, ...lot.antigens.map(ag => {
          const raw = String(c.antigens?.[ag] ?? "/").trim();
          return Config.VALID_ANTIGEN_VALUES.has(raw.toLowerCase()) ? (raw || "/") : "/";
        })]),
      ].map(escRow);
      Utils.downloadFile(`${Utils.sanitizeFilename(lot.lotNumber, "lot")}_antigram.csv`, rows.join("\n") + "\n", "text/csv;charset=utf-8");
    },
    parseImportedLotFile(rawText, fileName) {
      const cleanText = String(rawText || "").replace(/^\uFEFF/, "");
      let candidateLot = null, needsMetadataReview = false;
      const issues = [];
      if (fileName.toLowerCase().endsWith(".json")) {
        const parsed = JSON.parse(cleanText);
        const validCells = isPlainObj(parsed) && Array.isArray(parsed.cells) ? parsed.cells.filter(isPlainObj) : [];
        if (validCells.length === 0) throw new Error("JSON lot must contain a cells array with at least one valid cell object.");
        candidateLot = Storage.normalizeLotRecord({
          ...parsed, id: Utils.generateId("lot"), name: parsed.name || fileName.replace(/\.json$/i, ""),
          antigens: parsed.antigens || Object.keys(validCells[0]?.antigens || {}),
          cells: validCells,
        });
      } else {
        const allLines = cleanText.split(/\r?\n/).filter(l => l.trim()), csvMeta = {};
        let dataStartIdx = 0;
        while (dataStartIdx < allLines.length) {
          const cols = Utils.parseCsvLine(allLines[dataStartIdx]);
          const firstCell = String(cols[0] || "").trim();
          if (!firstCell.startsWith("#")) break;
          const stripped = firstCell.replace(/^#+\s*/, "").trim();
          let key = "", val = "";
          if (cols.length >= 2 && String(cols[1] ?? "").trim() !== "") {
            key = stripped.replace(/:$/, "").trim().toLowerCase(); val = String(cols[1] ?? "").trim();
          } else {
            const ci = stripped.indexOf(":");
            key = (ci >= 0 ? stripped.slice(0, ci) : stripped.replace(/:$/, "")).trim().toLowerCase();
            val = ci >= 0 ? stripped.slice(ci + 1).trim() : "";
          }
          if (key === "name" || key === "reagent name") csvMeta.name = val;
          else if (key === "type" || key === "reagent type") csvMeta.type = val;
          else if (key === "concentration" || key === "conc") csvMeta.concentration = val;
          else if (["lot", "lot #", "lot#", "lot number", "lotnumber"].includes(key)) csvMeta.lotNumber = val;
          else if (["exp", "exp date", "expdate", "expiration", "expiration date"].includes(key)) csvMeta.expDate = val;
          dataStartIdx++;
        }
        const lines = allLines.slice(dataStartIdx);
        if (lines.length < 2) throw new Error("CSV must include a header row and at least 1 cell row.");
        const rawHeaders = Utils.parseCsvLine(lines[0]);
        while (rawHeaders.length > 0 && !String(rawHeaders[rawHeaders.length - 1] || "").trim()) rawHeaders.pop();
        const roles = { cell: -1, rh: -1, donor: -1 }, agCols = [];
        rawHeaders.forEach((h, idx) => {
          const norm = h.trim().toLowerCase();
          if (!norm || norm === "flag") return;
          if (["cell", "cell #", "cell#", "cell id", "cellid"].includes(norm)) roles.cell = idx;
          else if (["rh-hr", "rh", "rh phenotype", "rhesus"].includes(norm)) roles.rh = idx;
          else if (["donor", "donor #", "donor#", "donor id", "donorid"].includes(norm)) roles.donor = idx;
          else if (Utils.isSafeObjectKey(h.trim())) agCols.push({ name: h.trim(), idx });
        });
        if (roles.cell === -1) throw new Error('CSV is missing a "Cell" header column.');
        if (agCols.length === 0) throw new Error("CSV contains no antigen columns.");
        const cells = lines.slice(1).map((line, rIdx) => {
          const cols = Utils.parseCsvLine(line);
          while (cols.length > rawHeaders.length && !String(cols[cols.length - 1] || "").trim()) cols.pop();
          const cellId = cols[roles.cell] ?? "";
          if (cellId && cols.length !== rawHeaders.length) {
            addIssue(issues, "ERROR", `CSV Row ${dataStartIdx + rIdx + 2} (Cell ${cellId})`,
              `Row has ${cols.length} column(s), expected ${rawHeaders.length} to match the header (check for missing or extra commas).`);
          }
          return {
            cellId, rh: roles.rh >= 0 ? (cols[roles.rh] ?? "") : "",
            donor: roles.donor >= 0 ? (cols[roles.donor] ?? "") : "",
            antigens: Object.fromEntries(agCols.map(a => {
              const v = cols[a.idx];
              return [a.name, v === undefined || v === "" ? "/" : v];
            })),
          };
        }).filter(c => c.cellId);
        if (cells.length === 0) throw new Error("No valid cell rows found in CSV.");
        needsMetadataReview = !(csvMeta.name && Config.VALID_LOT_TYPES.has(csvMeta.type) && Config.VALID_CONCENTRATIONS.has(csvMeta.concentration) && csvMeta.lotNumber);
        const resolvedName = csvMeta.name || fileName.replace(/\.csv$/i, "").trim();
        candidateLot = Storage.normalizeLotRecord({
          id: Utils.generateId("lot"), name: resolvedName,
          type: Config.VALID_LOT_TYPES.has(csvMeta.type) ? csvMeta.type : (/selected|panel\s*b/i.test(resolvedName) ? "Selected Cells" : cells.length <= 4 ? "Screen" : "Panel"),
          concentration: Config.VALID_CONCENTRATIONS.has(csvMeta.concentration) ? csvMeta.concentration : Utils.inferConcentration(resolvedName),
          lotNumber: csvMeta.lotNumber || ("IMP-" + String(Date.now()).slice(-4)),
          expDate: csvMeta.expDate || "", antigens: agCols.map(a => a.name), cells,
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
      const pushCellRows = (cells, cellAntigens, cellPhases, markings) => {
        cells.forEach(c => rows.push([
          rowFlag(c.reactions), c.cellId, c.rh, c.donor,
          ...cellAntigens.map(ag => `${c.antigens[ag] ?? "/"}${markings[c.cellId]?.[ag] || ""}`),
          ...cellPhases.map(p => c.reactions[p] ?? ""),
        ]));
      };
      const customPairs = Object.keys(settings.antigenOverrides || {}).map(ag => {
        const eff = CE.getEffectiveRule(ag, settings);
        return `${ag}=${eff.inheritsGlobal ? "Global" : CE.describeRule(eff.rule)}`;
      });
      rows.push(
        [Config.APP_TITLE, `v${Config.APP_VERSION}`],
        ["Patient", pt.name, "MRN", pt.mrn, "DOB", pt.dob || "", pt.specimenType === "donor" ? "Donor #" : "TS#", pt.tsNumber, "Specimen Type", Config.SPECIMEN_TYPES[abo.specimenType] || "Adult Patient", "ABO/Rh", abo.overallLabel],
        ["Collection Date", pt.collectionDate, "Testing Date", pt.testingDate, "Tech", pt.techInitials, "Transfused Last 3 Mo", pt.transfusedLast3Mo ? "Yes (Ineligible)" : "No (Eligible)"],
        ["Exclusion Policy", `Global: ${CE.describeRule(settings.globalDosageRule)}`, "Marking", settings.stopMarkingWhenExcluded ? "Stop When Excluded" : "Mark All Negative", "Custom Overrides", customPairs.join("; ") || "None"],
        [],
      );
      rows.push(
        ["ABO & RH (D) TYPING"],
        ["Anti-A", "Anti-B", "Anti-A,B", "A1 Cells", "B Cells", "ABO Interpretation", "Anti-D", "Diluent Control", "Rh (D) Interpretation", "Final ABO/Rh"],
        [t.forward?.antiA ?? "", t.forward?.antiB ?? "", t.forward?.antiAB ?? "", t.reverse?.a1Cells ?? "", t.reverse?.bCells ?? "", abo.aboGroup || abo.aboNote || "Awaiting", t.rh?.antiD ?? "", t.rh?.control ?? "", abo.finalRhLabel, abo.overallLabel],
      );
      if (abo.weakDActive) {
        rows.push(
          ["WEAK D TESTING (IAT)", "Weak D Anti-D", "Anti-D CC", "Weak D Control", "Control CC", "Weak D Interpretation"],
          ["", t.weakD?.antiD ?? "", t.weakD?.antiDCc ?? "", t.weakD?.control ?? "", t.weakD?.controlCc ?? "", abo.weakDNote || abo.weakDStatus],
        );
      }
      rows.push([]);

      const screenAntigens = res.panelLot ? res.antigens : (res.screenLot?.antigens || [...Config.STANDARD_ANTIGENS]);
      if (res.screenLot) {
        rows.push(
          [`ANTIBODY SCREEN: ${res.screenLot.name} (Lot ${res.screenLot.lotNumber}, ${caseState.screenMethod})`, "Status", (SCREEN_STATUS_MAP[res.screenStatus]?.[1] || res.screenStatus)],
          ["Flag", "Cell", "Rh-hr", "Donor", ...screenAntigens, ...res.screenPhases],
        );
        pushCellRows(res.screenCells, screenAntigens, res.screenPhases, res.screenFollowup.markings);
        rows.push([]);
      }
      if (res.panelLot) {
        const { antigens, panelPhases: phases, initialCells, initialStates, initialMarkings, followupTracking, hasAnyTested } = res;
        rows.push(
          [`ANTIBODY PANEL: ${res.panelLot.name} (Lot ${res.panelLot.lotNumber}, ${caseState.panelMethod})`],
          ["", "Top Marking", "", "", ...antigens.map(ag => {
            if (!hasAnyTested) return "";
            if (initialStates[ag]?.excluded) return "X";
            const ft = followupTracking[ag];
            if (ft && ft.cells.length > 0) return ft.conflict ? `${ft.cells.join("; ")} (CONFLICT)` : ft.complete ? ft.cells.join("; ") : `${ft.cells.join("; ")} (partial)`;
            return CE.getTopExclusionSymbol(initialStates[ag]);
          }), ...phases.map(() => "")],
          ["Flag", "Cell", "Rh-hr", "Donor", ...antigens, ...phases],
        );
        pushCellRows(initialCells, antigens, phases, initialMarkings);
        rows.push(
          [rowFlag(res.acReactions), "AC", "Patient", "Autocontrol", ...antigens.map(() => ""), ...phases.map(p => res.acReactions[p] ?? "")],
          ["", "Still Needed", "", "", ...antigens.map(ag => hasAnyTested ? CE.getRemainingExclusionCount(initialStates[ag]) : ""), ...phases.map(() => "")],
          [],
        );
        res.selectedCellResults.forEach(sc => {
          rows.push([`SELECTED CELLS: ${sc.block.name} (Lot ${sc.block.lotNumber}, ${sc.method})`], ["Flag", "Cell", "Rh-hr", "Donor", ...antigens, ...sc.phases]);
          pushCellRows(sc.cells, antigens, sc.phases, sc.markings);
          rows.push([]);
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
          rows.push(
            [`Anti-${ag}`, "Manufacturer", c.manufacturer || "", "Lot #", c.lotNumber || "", "Method", pr.method, "QC Status", pr.qcStatus === "cc_pending" ? "CC REQUIRED" : pr.qcStatus.toUpperCase()],
            ["Sample", "Control Lot #", "Control Cell #", "Result", "CC", "Interpretation"],
            ["Patient Cells", "", "", pr.patientIneligible ? "Ineligible" : (c.patient?.result || ""), pr.requiresCc && !pr.patientIneligible ? (c.patient?.cc || "") : "N/A", pr.patientStatus],
            ["Positive Control", c.posCtrl?.lotNumber || "", c.posCtrl?.cellId || "", c.posCtrl?.result || "", pr.requiresCc ? (c.posCtrl?.cc || "") : "N/A", pr.posEval.status],
            ["Negative Control", c.negCtrl?.lotNumber || "", c.negCtrl?.cellId || "", c.negCtrl?.result || "", pr.requiresCc ? (c.negCtrl?.cc || "") : "N/A", pr.negEval.status],
            ...(caseState.donorUnits || []).map((u, idx) => {
              const d = c.donors?.[u.id] || {};
              return [`Donor #${idx + 1}: ${u.unitNumber || "Unlabelled"}`, "", "", d.result || "", pr.requiresCc ? (d.cc || "") : "N/A", pr.donorResults[u.id]?.status || "pending"];
            }),
            [],
          );
        });
      }
      const xm = res.crossmatchResult;
      if (xm && xm.unitResults.length > 0) {
        const xmHeading = xm.methodType === "IS" ? "IMMEDIATE SPIN (IS) CROSSMATCH" : `IAT CROSSMATCH (${xm.method})`;
        rows.push(
          [xmHeading, "History of Irregular Ab", xm.historyOfIrregularAb ? "Yes" : "No", "IS XM Eligible", xm.isEligible ? "Yes" : "No"],
          ["Donor Unit #", "Donor ABO/Rh", "Required Phenotypes", ...xm.phases, "Xmatch Compat", "Notes"],
        );
        xm.unitResults.forEach(ur => rows.push([
          ur.unit.unitNumber || ur.unitLabel, ur.unit.aboRh || "",
          ur.reqPhenos.map(p => `${p.antigen}: ${p.label}`).join("; ") || "None required",
          ...xm.phases.map(p => ur.reactions[p] ?? ""), ur.compat, [...ur.reasons, ...ur.warnings].join("; "),
        ]));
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
        if (datRes.diffActive) {
          rows.push(
            ["Differential DAT — Anti-IgG", d.igg?.imm ?? "", "N/A", d.igg?.cc ?? "", datRes.iggStatus],
            ["Differential DAT — Anti-C3", d.c3?.imm ?? "", d.c3?.fiveMin ?? "", d.c3?.cc ?? "", datRes.c3Status],
          );
        }
        rows.push([]);
      }
      const csvText = rows.map(r => r.map(Utils.csvEscape).join(",")).join("\n") + "\n";
      const tsSlug = pt.tsNumber.trim() ? `TS${pt.tsNumber.trim()}` : "";
      Utils.downloadFile(`${Utils.sanitizeFilename(tsSlug, "type_screen_workup")}_worksheet.csv`, csvText, "text/csv;charset=utf-8");
      return true;
    },
    exportInvestigationJson(caseState, res, settings) {
      const cleanPhenotyping = {}, ptTransfused = Boolean(caseState.patient?.transfusedLast3Mo);
      Object.entries(caseState.phenotyping || {}).forEach(([ag, card]) => {
        if (!card || typeof card !== "object") return;
        const copy = Utils.deepClone(card);
        if (ptTransfused || copy.previouslyTyped) copy.patient = { result: "", cc: "" };
        if (copy.method !== "IAT") {
          [copy.patient, copy.posCtrl, copy.negCtrl, ...Object.values(copy.donors || {})].forEach(r => { if (r) r.cc = ""; });
        }
        cleanPhenotyping[ag] = copy;
      });
      const exportedCase = {
        ...caseState,
        patient: { ...caseState.patient, aboRh: res.aboRhResult.effectiveAboRh || "" },
        phenotyping: cleanPhenotyping,
        missingLotNotices: undefined,
      };
      const payload = {
        title: Config.APP_TITLE, version: Config.APP_VERSION,
        caseState: exportedCase,
        lotSnapshots: { screenLot: res.screenLot ? Utils.deepClone(res.screenLot) : null, panelLot: res.panelLot ? Utils.deepClone(res.panelLot) : null },
        settings,
        summary: {
          aboRh: {
            specimenType: res.aboRhResult.specimenType,
            aboGroup: res.aboRhResult.aboGroup,
            aboStatus: res.aboRhResult.aboStatus,
            rhFinal: res.aboRhResult.rhFinal,
            finalRhStatus: res.aboRhResult.finalRhStatus,
            weakDStatus: res.aboRhResult.weakDStatus,
            finalAboRh: res.aboRhResult.finalAboRh,
            effectiveAboRh: res.aboRhResult.effectiveAboRh,
            overallLabel: res.aboRhResult.overallLabel,
          },
          screenStatus: res.screenStatus,
          investigationIndicated: res.investigationIndicated,
          suspectedAntibodies: res.suspected.map(ag => CE.formatSuspectedAntibodyText(ag, Boolean(res.ro3[ag]?.met))),
          autocontrol: res.acReactions,
          initialCros: res.initialCros.map(a => `Anti-${a}`), remainingCros: res.remainingCros.map(a => `Anti-${a}`),
          phenoExcludedCros: res.phenoExcludedCros.map(a => `Anti-${a}`), lowFrequency: res.lowFreq.map(a => `Anti-${a}`),
          contradictions: res.contradictions, unexplainedPositives: res.unexplainedPos,
          ro3: Object.fromEntries(Object.entries(res.ro3).map(([ag, r]) => [CE.formatSuspectedAntibodyText(ag, r.met), { met: r.met, posCells: r.allPos, negCells: r.allNeg }])),
          crossmatch: {
            method: res.crossmatchResult.method,
            methodType: res.crossmatchResult.methodType,
            historyOfIrregularAb: res.crossmatchResult.historyOfIrregularAb,
            isEligible: res.crossmatchResult.isEligible,
            units: res.crossmatchResult.unitResults.map(u => ({ unitNumber: u.unit.unitNumber, aboRh: u.unit.aboRh, compat: u.compat, reasons: u.reasons, warnings: u.warnings })),
          },
          dat: {
            hasAnyEntry: res.datResult.hasAnyEntry,
            overallStatus: res.datResult.overallStatus,
            interpretation: res.datResult.interpretation,
            polyStatus: res.datResult.polyStatus,
            diffActive: res.datResult.diffActive,
            iggStatus: res.datResult.iggStatus,
            c3Status: res.datResult.c3Status,
          },
          validationIssues: res.issues.map(({ severity, location, message }) => ({ severity, location, message })),
          documentationIncomplete: (res.documentation?.missing || []).map(m => m.message),
        },
      };
      const tsSlug = caseState.patient.tsNumber.trim() ? `TS${caseState.patient.tsNumber.trim()}` : "";
      Utils.downloadFile(`${Utils.sanitizeFilename(tsSlug, "antibody_workup")}_case.json`, JSON.stringify(payload, null, 2), "application/json");
    },
  };

  Object.assign(TM, { Storage });
})(window.TM = window.TM || {});
