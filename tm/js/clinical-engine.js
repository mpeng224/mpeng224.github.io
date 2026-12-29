(function (TM) {
  "use strict";

  const {
    hasOwn, lowTrim, addIssue,
    makeEmptyAboRhTyping, makeEmptyPhenoCard, makeEmptyDat, ruleOf,
    Config, Utils,
  } = TM;

  const isWeakOrSpecial = (s, minPos) => (typeof s === "number" && s > 0 && s < minPos) || s === "mf" || s === "h";
  const isStrongPos = (s, minPos) => typeof s === "number" && s >= minPos;
  const isPosStrength = (s) => s !== null && s !== "invalid" && s !== 0;
  const classifyRow = (rxns) => (!CE.hasAnyRowEntry(rxns) || CE.isRowInvalid(rxns)) ? "" : CE.isCellPositive(rxns) ? "pos" : "neg";

  const emptyFollowup = () => ({ newlyRuledOut: {}, partialContributed: {}, duplicateExclusionDonors: {}, ro3Additions: {}, contradictions: [], unexplainedPos: [], markings: {} });
  const recordRo3WithClass = (r, cell, ag, others, label, donorKey, isFollowup, addedPos, addedNeg, cls) => {
    const expr = CE.normalizeAntigenVal(cell.antigens?.[ag]);
    if ((!isFollowup || r.allPos.length < 3) && cls === "pos" && expr === "+") {
      if (others.length === 0 || others.every(o => CE.normalizeAntigenVal(cell.antigens?.[o]) === "0")) {
        if (r.posDonorKeys.has(donorKey)) r.duplicateDonorsSkipped.push(label);
        else {
          r.posDonorKeys.add(donorKey);
          (isFollowup ? r.followupPosCells : r.posCells).push(label);
          addedPos?.push(label);
        }
      }
    } else if ((!isFollowup || r.allNeg.length < 3) && cls === "neg" && expr === "0") {
      if (r.negDonorKeys.has(donorKey)) r.duplicateDonorsSkipped.push(label);
      else {
        r.negDonorKeys.add(donorKey);
        (isFollowup ? r.followupNegCells : r.negCells).push(label);
        addedNeg?.push(label);
      }
    }
  };

  const ClinicalEngine = {
    normalizeAntigenVal(val) {
      if (val === null || val === undefined) return "/";
      const s = String(val).trim(), low = s.toLowerCase();
      if (s === "" || s === "/" || low === "nt" || s === "?") return "/";
      if (s === "0" || s === "-" || low === "neg") return "0";
      return s.startsWith("+") || ["pos", "w", "+s", "+w"].includes(low) ? "+" : "/";
    },
    isPositiveReaction: (grade) => grade !== null && grade !== undefined && Config.POSITIVE_REACTION_GRADES.has(lowTrim(grade)),
    hasAnyRowEntry: (rxns) => Object.values(rxns || {}).some(g => !Config.NOT_TESTED_GRADES.has(lowTrim(g))),
    hasInvalidReactionGrade: (rxns) => Object.values(rxns || {}).some(g => { const s = lowTrim(g); return s === "o" || !Config.VALID_REACTION_GRADES.has(s); }),
    getMissingRequiredPhases: (rxns) => !CE.hasAnyRowEntry(rxns) ? []
      : Object.entries(rxns || {}).filter(([p, g]) => !Config.NON_REACTION_PHASES.has(lowTrim(p)) && Config.NOT_TESTED_GRADES.has(lowTrim(g))).map(([p]) => p),
    isCellPositive: (rxns) => Object.entries(rxns || {}).some(([p, g]) => !Config.NON_REACTION_PHASES.has(lowTrim(p)) && CE.isPositiveReaction(g)),
    isValidCheckCellGrade: (grade) => grade !== null && grade !== undefined && Config.VALID_CC_GRADES.has(lowTrim(grade)),
    evaluateCheckCell({ isNeg, isPos, ccRaw, loc, issues, target, missingMsg, lowMsg, unnecMsg, onInvalid, warnOnUnnec = true, skipInvalidLowMsg = false }) {
      const ccLow = lowTrim(ccRaw), hasCc = !Config.NOT_TESTED_GRADES.has(ccLow);
      if (isNeg) {
        if (!hasCc) {
          onInvalid?.();
          if (issues && missingMsg) addIssue(issues, "ERROR", loc, missingMsg, target);
          return "missing";
        }
        if (!CE.isValidCheckCellGrade(ccRaw)) {
          onInvalid?.();
          if (issues && lowMsg && !skipInvalidLowMsg) addIssue(issues, "ERROR", loc, lowMsg, target);
          return "invalid_low";
        }
        return "valid";
      }
      if (isPos && hasCc && CE.isPositiveReaction(ccRaw)) {
        if (issues && warnOnUnnec && unnecMsg) addIssue(issues, "WARNING", loc, unnecMsg, target);
        return "unnecessary_positive";
      }
      return "not_required";
    },
    getCheckCellStatus(rxns) {
      const entries = Object.entries(rxns || {});
      const ahg = entries.find(([p]) => lowTrim(p) === "ahg");
      const cc = entries.find(([p]) => Config.NON_REACTION_PHASES.has(lowTrim(p)));
      if (!ahg || !cc) return "not_required";
      const ahgVal = lowTrim(ahg[1]);
      return CE.evaluateCheckCell({
        isNeg: Config.NEGATIVE_REACTION_GRADES.has(ahgVal),
        isPos: CE.isPositiveReaction(ahgVal),
        ccRaw: cc[1],
      });
    },
    hasInvalidCheckCells(rxns) { const s = CE.getCheckCellStatus(rxns); return s === "missing" || s === "invalid_low"; },
    isRowInvalid: (rxns) => CE.hasAnyRowEntry(rxns) && (CE.hasInvalidReactionGrade(rxns) || CE.getMissingRequiredPhases(rxns).length > 0 || CE.hasInvalidCheckCells(rxns)),
    isCellValidPositive: (rxns) => CE.hasAnyRowEntry(rxns) && !CE.isRowInvalid(rxns) && CE.isCellPositive(rxns),
    isCellValidNegative: (rxns) => CE.hasAnyRowEntry(rxns) && !CE.isRowInvalid(rxns) && !CE.isCellPositive(rxns),
    supportsHomozygosity: (ag) => ag === "D" || hasOwn(Config.ALLELIC_PAIRS, ag),
    determineZygosity(cell, antigen) {
      if (CE.normalizeAntigenVal(cell.antigens?.[antigen]) !== "+") return null;
      if (antigen === "D") return ((String(cell.rh || "").trim().match(/R/g) || []).length >= 2) ? "X" : "/";
      const allele = hasOwn(Config.ALLELIC_PAIRS, antigen) ? Config.ALLELIC_PAIRS[antigen] : null;
      return allele && CE.normalizeAntigenVal(cell.antigens?.[allele]) === "0" ? "X" : "/";
    },

    normalizeRuleSpec(ruleSpec, ag = null) {
      const allowAllelic = ag === null || CE.supportsHomozygosity(ag);
      const cleanPathways = (Array.isArray(ruleSpec?.pathways) ? ruleSpec.pathways : [])
        .map(pw => !Array.isArray(pw) ? [] : pw.map(cl => {
          const rawCount = Math.floor(Number(cl?.count));
          const count = Number.isFinite(rawCount) ? Math.max(1, Math.min(20, rawCount)) : 1;
          const rawType = String(cl?.type || "any").toLowerCase();
          return { count, type: allowAllelic && ["homo", "hetero", "any"].includes(rawType) ? rawType : "any" };
        }).filter(Boolean))
        .filter(pw => pw.length > 0);
      if (cleanPathways.length === 0) cleanPathways.push([{ count: 1, type: "any" }]);
      return { pathways: cleanPathways, lowFreq: Boolean(ruleSpec?.lowFreq) };
    },
    canonicalizeRuleKey(rule) {
      if (!rule) return "";
      const pathways = (rule.pathways || []).map(pw => (pw || []).map(cl => `${Number(cl.count)}:${String(cl.type)}`).sort().join("&")).sort();
      return `${rule.lowFreq ? "1" : "0"}|${pathways.join("|")}`;
    },
    rulesEqual: (r1, r2) => Boolean(r1 && r2) && CE.canonicalizeRuleKey(r1) === CE.canonicalizeRuleKey(r2),
    describeRule(rule) {
      if (!rule?.pathways?.length) return "1 Any";
      const w = { homo: "Homo", hetero: "Hetero", any: "Any" };
      const pwText = rule.pathways.map(pw => pw.map(cl => `${cl.count} ${w[cl.type] || "Any"}`).join(" AND ")).join(" OR ");
      return rule.lowFreq ? `Low-Freq (■, ${pwText})` : pwText;
    },
    getDefaultRuleForAntigen(ag, settingsObj) {
      const eff = settingsObj || Config.buildDefaultSettings();
      if (Config.DOSAGE_DEPENDENT_ANTIGENS.has(ag)) return { rule: CE.normalizeRuleSpec(eff.globalDosageRule, ag), inheritsGlobal: true };
      const base = hasOwn(Config.DEFAULT_ANTIGEN_RULES, ag) ? Config.DEFAULT_ANTIGEN_RULES[ag] : ruleOf([[[1, "any"]]]);
      return { rule: CE.normalizeRuleSpec(base, ag), inheritsGlobal: false };
    },
    getEffectiveRule(ag, settingsObj) {
      const eff = settingsObj || Config.buildDefaultSettings();
      const defInfo = CE.getDefaultRuleForAntigen(ag, eff);
      const ov = eff.antigenOverrides && hasOwn(eff.antigenOverrides, ag) ? eff.antigenOverrides[ag] : null;
      if (!ov) return { rule: defInfo.rule, inheritsGlobal: defInfo.inheritsGlobal, isModified: false };
      if (ov.inheritGlobal) return { rule: CE.normalizeRuleSpec(eff.globalDosageRule, ag), inheritsGlobal: true, isModified: !defInfo.inheritsGlobal };
      const clean = CE.normalizeRuleSpec(ov, ag);
      return { rule: clean, inheritsGlobal: false, isModified: !(!defInfo.inheritsGlobal && CE.rulesEqual(clean, defInfo.rule)) };
    },
    matchRulePresetKey(rule, inheritsGlobal, ag = null) {
      if (inheritsGlobal) return "follow_global";
      const clean = CE.normalizeRuleSpec(rule, ag);
      return Config.RULE_PRESETS.find(p => CE.rulesEqual(clean, CE.normalizeRuleSpec(p.makeRule(), ag)))?.key || "custom";
    },
    isClauseMet: (cl, h, het) => (cl.type === "homo" ? h : cl.type === "hetero" ? het : h + het) >= cl.count,
    isPathwayMet: (pw, h, het) => pw.every(cl => CE.isClauseMet(cl, h, het)),
    isAntigenExcluded: (st) => (st.ruleObj?.pathways || []).some(pw => CE.isPathwayMet(pw, st.homoCells.length, st.heteroCells.length)),
    pathwayRemaining(pw, h, het) {
      let reqH = 0, reqHet = 0, reqAny = 0;
      for (const cl of pw || []) {
        if (cl.type === "homo") reqH = Math.max(reqH, cl.count);
        else if (cl.type === "hetero") reqHet = Math.max(reqHet, cl.count);
        else reqAny = Math.max(reqAny, cl.count);
      }
      return Math.max(Math.max(0, reqH - h) + Math.max(0, reqHet - het), Math.max(0, reqAny - (h + het)));
    },
    canMarkContribute(ruleObj, mark, h, het) {
      const nh = h + (mark === "X" ? 1 : 0), nhet = het + (mark === "/" ? 1 : 0);
      return (ruleObj?.pathways || []).some(pw => CE.pathwayRemaining(pw, nh, nhet) < CE.pathwayRemaining(pw, h, het));
    },
    getContributingExclusionRecords(ruleObj, records, excludedOnly = true) {
      const pathways = ruleObj?.pathways || [];
      if (!records?.length || !pathways.length) return [];
      let activePathways = pathways;
      if (excludedOnly) {
        let totalH = 0, totalHet = 0;
        for (const r of records) { if (r.mark === "X") totalH++; else if (r.mark === "/") totalHet++; }
        let winPw = null, winCost = Infinity;
        for (const pw of pathways) {
          if (CE.pathwayRemaining(pw, totalH, totalHet) !== 0) continue;
          const cost = CE.pathwayRemaining(pw, 0, 0);
          if (cost < winCost) { winCost = cost; winPw = pw; }
        }
        if (!winPw) return [];
        activePathways = [winPw];
      }
      let ch = 0, chet = 0;
      const kept = [];
      for (const r of records) {
        if (CE.canMarkContribute({ pathways: activePathways }, r.mark, ch, chet)) {
          kept.push(r);
          if (r.mark === "X") ch++; else if (r.mark === "/") chet++;
          if (excludedOnly && CE.pathwayRemaining(activePathways[0], ch, chet) === 0) break;
        }
      }
      return kept;
    },
    pruneMarkingsToRecords(markings, ag, records, sourceKey) {
      const allowed = new Set(records.filter(r => r.sourceKey === sourceKey).map(r => String(r.cellId)));
      for (const [cid, rowMarks] of Object.entries(markings || {})) {
        if (rowMarks && hasOwn(rowMarks, ag) && !allowed.has(String(cid))) delete rowMarks[ag];
      }
    },
    getTopExclusionSymbol: (st) => !st ? "" : st.excluded ? "X" : st.ruleObj?.lowFreq ? "■" : "O",
    getRemainingExclusionInfo(state) {
      if (!state || state.excluded || state.ruleObj?.lowFreq) return { short: "", full: "" };
      const h = state.homoCells.length, het = state.heteroCells.length, total = h + het;
      const pathways = state.ruleObj?.pathways || [];
      if (pathways.length === 0) return { short: "", full: "" };
      const shortParts = [], fullParts = [], single = pathways.length === 1;
      pathways.forEach(pw => {
        const cS = [], cF = [], one = single && pw.length === 1;
        pw.forEach(cl => {
          const rem = Math.max(0, cl.count - (cl.type === "homo" ? h : cl.type === "hetero" ? het : total));
          if (!rem) return;
          if (cl.type === "homo") { cS.push(one ? String(rem) : `${rem}H`); cF.push(`${rem} Homo`); }
          else if (cl.type === "hetero") { cS.push(`${rem}h`); cF.push(`${rem} Hetero`); }
          else { cS.push(one ? String(rem) : `${rem}A`); cF.push(`${rem} Any`); }
        });
        if (cS.length > 0) { shortParts.push(cS.join("+")); fullParts.push(cF.join(" AND ")); }
      });
      if (shortParts.length === 0) return { short: "", full: "" };
      let short = shortParts.join("/");
      if (shortParts.length === 2 && shortParts.includes("1H") && shortParts.includes("1h")) short = "1";
      else if (shortParts.length >= 3 && short.length > 7) short = "*";
      return { short, full: fullParts.join(" OR ") };
    },
    getRemainingExclusionCount: (state) => CE.getRemainingExclusionInfo(state).short,
    getDonorDedupKey: (cell, lotNumber) => { const d = lowTrim(cell.donor); return d ? `donor:${d}` : `cell:${lotNumber}-${cell.cellId}`; },
    getQualifyingFollowupCells(st) {
      if (Array.isArray(st.exclusionRecords)) {
        const recs = st.excluded && st.contributingRecords
          ? st.contributingRecords
          : CE.getContributingExclusionRecords(st.ruleObj, st.exclusionRecords, Boolean(st.excluded));
        return recs.filter(r => r.isFollowup).map(r => r.label);
      }
      const pathways = st.ruleObj?.pathways || [];
      const pick = (types) => types.size === 1 && types.has("homo") ? [...st.followupHomoCells]
        : types.size === 1 && types.has("hetero") ? [...st.followupHeteroCells] : [...st.followupAllCells];
      const sat = st.excluded ? pathways.find(pw => CE.isPathwayMet(pw, st.homoCells.length, st.heteroCells.length)) : null;
      return pick(new Set((sat ? sat : pathways.flat()).map(cl => cl.type)));
    },
    formatSuspectedAntibodyText: (ag, ro3Met) => ro3Met ? `Anti-${ag}` : `Probable Anti-${ag}`,

    parseReactionStrength(grade) {
      const low = lowTrim(grade);
      if (Config.NOT_TESTED_GRADES.has(low)) return null;
      if (Config.NEGATIVE_REACTION_GRADES.has(low)) return 0;
      if (["w", "wk", "wk+", "+w", "w+", "±", "+/-", "0.5", "m+", "+m"].includes(low)) return 0.5;
      for (const n of [1, 2, 3, 4]) if ([`${n}`, `${n}+`, `${n}s`, `${n}w`].includes(low)) return n;
      if (low === "mf") return "mf";
      if (["h", "ph", "hem"].includes(low)) return "h";
      return "invalid";
    },
    hasAnyAboRhEntry(typing) {
      if (!typing || typeof typing !== "object") return false;
      const { forward, reverse, rh, weakD } = typing;
      return Boolean(weakD?.performed) || [
        forward?.antiA, forward?.antiB, forward?.antiAB,
        reverse?.a1Cells, reverse?.bCells,
        rh?.antiD, rh?.control,
        weakD?.antiD, weakD?.control, weakD?.antiDCc, weakD?.controlCc,
      ].some(v => !Config.NOT_TESTED_GRADES.has(lowTrim(v)));
    },
    evaluateAboRhTyping(caseState, issues) {
      const t = caseState.aboRhTyping || makeEmptyAboRhTyping();
      const fwd = t.forward || {}, rev = t.reverse || {}, rh = t.rh || {}, wd = t.weakD || {};
      const specimenType = hasOwn(Config.SPECIMEN_TYPES, caseState.patient?.specimenType) ? caseState.patient.specimenType : "adult";
      const isWeakDEligibleSpecimen = specimenType === "donor" || specimenType === "neonate";
      const fieldErrors = {};
      const aboTarget = phase => ({ tab: "type-screen", scope: "abo", phase });
      const wdTarget = phase => ({ tab: "type-screen", scope: "weakd", phase });
      const parseField = (raw, key, loc, target) => {
        const s = CE.parseReactionStrength(raw);
        if (s === "invalid") {
          fieldErrors[key] = true;
          CE.validateReactionGrade(raw, loc, issues, target);
        }
        return s;
      };
      const [sA, sB, sAB, sA1, sB1, sD, sCon] = [
        [fwd.antiA, "antiA", "ABO Forward [Anti-A]"],
        [fwd.antiB, "antiB", "ABO Forward [Anti-B]"],
        [fwd.antiAB, "antiAB", "ABO Forward [Anti-A,B]"],
        [rev.a1Cells, "a1Cells", "ABO Reverse [A1 Cells]"],
        [rev.bCells, "bCells", "ABO Reverse [B Cells]"],
        [rh.antiD, "antiD", "Rh (D) Typing [Anti-D]"],
        [rh.control, "control", "Rh (D) Typing [Diluent Control]"],
      ].map(([raw, key, loc]) => parseField(raw, key, loc, aboTarget(key)));

      const hasAnyAbo = [sA, sB, sAB, sA1, sB1].some(s => s !== null);
      const hasAnyDirectRh = sD !== null || sCon !== null;
      const hasAnyWeakDEntry = [wd.antiD, wd.control, wd.antiDCc, wd.controlCc].some(v => !Config.NOT_TESTED_GRADES.has(lowTrim(v)));
      const weakDActive = Boolean(wd.performed) || hasAnyWeakDEntry;

      const patKey = (x, minPos) => x === 0 ? "0" : isStrongPos(x, minPos) ? "+" : "?";
      const FWD_MAP = { "00": "O", "+0": "A", "0+": "B", "++": "AB" };
      const REV_MAP = { "++": "O", "0+": "A", "+0": "B", "00": "AB" };
      const findFirstWeak = () => [["antiA", sA, 3], ["antiB", sB, 3], ["antiAB", sAB, 3], ["a1Cells", sA1, 2], ["bCells", sB1, 2]].find(([, s, m]) => isWeakOrSpecial(s, m))?.[0] || null;

      let aboStatus = "awaiting", aboGroup = "", aboNote = "";
      const aboDiscrepancyReasons = [];
      if (hasAnyAbo) {
        if ([sA, sB, sAB, sA1, sB1].includes("invalid")) { aboStatus = "invalid"; aboNote = "Invalid reaction grade entered"; }
        else {
          const neonateFwdOnly = specimenType === "neonate" && sA1 === null && sB1 === null;
          const req = [["antiA", "Anti-A", sA], ["antiB", "Anti-B", sB], ...(neonateFwdOnly ? [] : [["a1Cells", "A1 Cells", sA1], ["bCells", "B Cells", sB1]])];
          const missing = req.filter(([, , s]) => s === null);
          if (missing.length > 0) {
            missing.forEach(([k]) => { fieldErrors[k] = true; });
            aboStatus = "incomplete"; aboNote = `Missing ${missing.map(([, l]) => l).join(", ")}`;
            addIssue(issues, "ERROR", "ABO Grouping", `Incomplete ABO grouping — missing ${missing.map(([, l]) => l).join(", ")}.`, { ...aboTarget(missing[0][0]), phases: missing.map(([k]) => k) });
          } else {
            const fBase = FWD_MAP[patKey(sA, 3) + patKey(sB, 3)] || null;
            const fwdGroup = fBase && (sAB === null || (fBase === "O" ? sAB === 0 : isStrongPos(sAB, 3))) ? fBase : null;
            if (neonateFwdOnly) {
              if (fwdGroup) { aboStatus = "valid"; aboGroup = fwdGroup; aboNote = "Neonate forward-only"; }
              else {
                aboStatus = "discrepancy"; aboNote = "Discrepancy — do not report";
                if ([sA, sB, sAB].some(s => isWeakOrSpecial(s, 3))) aboDiscrepancyReasons.push("Forward ABO reaction < 3+ (or mf/H).");
                if (sAB !== null && ((sA === 0 && sB === 0 && sAB !== 0) || ((isStrongPos(sA, 3) || isStrongPos(sB, 3)) && sAB === 0))) aboDiscrepancyReasons.push("Anti-A,B does not agree with Anti-A / Anti-B.");
                const wk = findFirstWeak();
                addIssue(issues, "ERROR", "ABO Grouping", `ABO Discrepancy — do not report ABO until resolved. ${aboDiscrepancyReasons.join(" ")}`.trim(), wk ? aboTarget(wk) : { tab: "type-screen", selector: "[data-abo-interp-td]" });
              }
            } else {
              const revGroup = REV_MAP[patKey(sA1, 2) + patKey(sB1, 2)] || null;
              if (fwdGroup && revGroup && fwdGroup === revGroup) { aboStatus = "valid"; aboGroup = fwdGroup; aboNote = "Forward & reverse concordant"; }
              else {
                aboStatus = "discrepancy"; aboNote = "Discrepancy — do not report";
                if ([sA, sB, sAB].some(s => isWeakOrSpecial(s, 3))) aboDiscrepancyReasons.push("Forward grouping reaction < 3+ (weak/mf/H).");
                if (sAB !== null && ((sA === 0 && sB === 0 && sAB !== 0) || ((isStrongPos(sA, 3) || isStrongPos(sB, 3)) && !isStrongPos(sAB, 3)))) aboDiscrepancyReasons.push("Anti-A,B disagrees with Anti-A / Anti-B.");
                if ([sA1, sB1].some(s => isWeakOrSpecial(s, 2))) aboDiscrepancyReasons.push("Reverse grouping reaction < 2+ (weak/mf/H).");
                if (fwdGroup && revGroup && fwdGroup !== revGroup) aboDiscrepancyReasons.push(`Forward (${fwdGroup}) and reverse (${revGroup}) do not complement each other.`);
                if (!aboDiscrepancyReasons.length) aboDiscrepancyReasons.push("Forward and reverse ABO reactions are discrepant.");
                const wk = findFirstWeak();
                addIssue(issues, "ERROR", "ABO Grouping", `ABO Discrepancy — document and investigate; do not report ABO until resolved (${aboDiscrepancyReasons.join(" ")}).`, wk ? aboTarget(wk) : { tab: "type-screen", selector: "[data-abo-interp-td]" });
              }
            }
          }
        }
      }

      let directRhStatus = "awaiting", directRhNote = "";
      const needsRtIncubationNote = sD === 0 || sD === 0.5 || sD === 1;
      if (hasAnyDirectRh) {
        if (sD === "invalid" || sCon === "invalid") { directRhStatus = "invalid"; directRhNote = "Invalid reaction grade"; }
        else if (sD === null || sCon === null) {
          directRhStatus = "incomplete";
          const mRh = [];
          if (sD === null) { fieldErrors.antiD = true; mRh.push("antiD"); }
          if (sCon === null) { fieldErrors.control = true; mRh.push("control"); }
          directRhNote = sD === null ? "Missing Anti-D" : "Missing Diluent Control";
          addIssue(issues, "ERROR", "Rh (D) Typing", "Both Anti-D and Diluent Control results are required for Rh (D) typing.", { ...aboTarget(mRh[0]), phases: mRh });
        } else if (sCon !== 0) {
          directRhStatus = "invalid"; fieldErrors.control = true; directRhNote = "Diluent Control ≥ 1+ (Invalid)";
          addIssue(issues, "ERROR", "Rh (D) Typing", "Diluent Control reacted positive (≥ 1+): interpret Rh (D) as Invalid. Further testing is required.", aboTarget("control"));
          if (aboStatus === "valid") addIssue(issues, "WARNING", "ABO Grouping", "Positive Rh Diluent Control may indicate spontaneous RBC agglutination — verify forward ABO reactions are valid.", aboTarget("control"));
        } else if (isStrongPos(sD, 2)) { directRhStatus = "positive"; directRhNote = "Direct Anti-D ≥ 2+, Control 0"; }
        else if (sD === 0) { directRhStatus = "negative"; directRhNote = "Direct Anti-D 0, Control 0"; }
        else { directRhStatus = "pending_consult"; directRhNote = "Anti-D < 2+ — do not interpret yet"; }
      }

      const weakDIndicated = isWeakDEligibleSpecimen && (directRhStatus === "negative" || directRhStatus === "pending_consult");
      let weakDStatus = "not_performed", weakDNote = "", weakDDCcStatus = "not_required", weakDConCcStatus = "not_required";
      if (weakDActive) {
        if (directRhStatus === "positive") addIssue(issues, "WARNING", "Weak D Testing", "Direct Anti-D is already ≥ 2+ (Rh Positive); Weak D testing is not indicated.", { tab: "type-screen", selector: "[data-weakd-box]" });
        else if (!isWeakDEligibleSpecimen) addIssue(issues, "WARNING", "Weak D Testing", "At BCIT, Weak D testing is routinely indicated only for donor and neonate samples — check with an instructor before proceeding.", { tab: "type-screen", selector: "[data-weakd-box]" });
        const sWdD = parseField(wd.antiD, "weakDAntiD", "Weak D IAT [Anti-D]", wdTarget("antiD"));
        const sWdCon = parseField(wd.control, "weakDControl", "Weak D IAT [Diluent Control]", wdTarget("control"));
        const sWdDCc = parseField(wd.antiDCc, "weakDAntiDCc", "Weak D Check Cells [Anti-D CC]", wdTarget("antiDCc"));
        const sWdConCc = parseField(wd.controlCc, "weakDControlCc", "Weak D Check Cells [Control CC]", wdTarget("controlCc"));
        if (sWdD === 0.5 || sWdCon === 0.5) addIssue(issues, "WARNING", "Weak D Testing", "Weak D (IAT) is read macroscopically only per SOP — confirm macroscopic grading (0, 1+, 2+, 3+, 4+).", wdTarget(sWdD === 0.5 ? "antiD" : "control"));
        if (!hasAnyWeakDEntry) {
          weakDStatus = "awaiting"; weakDNote = "Enter Weak D Anti-D & Control results";
          addIssue(issues, "WARNING", "Weak D Testing", "Weak D testing is enabled — enter Weak D Anti-D, Diluent Control, and required Check Cells (≥ 2+).", wdTarget("antiD"));
        } else if ([sWdD, sWdCon, sWdDCc, sWdConCc].includes("invalid")) { weakDStatus = "invalid"; weakDNote = "Invalid reaction grade entered"; }
        else if (sWdD === null || sWdCon === null) {
          weakDStatus = "incomplete";
          const mWd = [];
          if (sWdD === null) { fieldErrors.weakDAntiD = true; mWd.push("antiD"); }
          if (sWdCon === null) { fieldErrors.weakDControl = true; mWd.push("control"); }
          weakDNote = sWdD === null ? "Missing Weak D Anti-D" : "Missing Weak D Diluent Control";
          addIssue(issues, "ERROR", "Weak D Testing", "Enter both Weak D Anti-D and Diluent Control results.", { ...wdTarget(mWd[0]), phases: mWd });
        } else if (sWdCon !== 0) {
          weakDStatus = "invalid"; fieldErrors.weakDControl = true; weakDNote = "Control ≥ 1+ — Invalid (additional investigation required)";
          addIssue(issues, "ERROR", "Weak D Testing", "Weak D Diluent Control reacted positive (≥ 1+) — unable to determine Rh (D); test is Invalid. Additional investigation required.", wdTarget("control"));
        } else {
          const checkWdCc = (name, ccRaw, key, phase) => CE.evaluateCheckCell({
            isNeg: true, isPos: false, ccRaw, loc: "Weak D Testing", issues, target: wdTarget(phase),
            missingMsg: `Check Cells (CC ≥ 2+) are required for the negative Weak D ${name} tube.`,
            lowMsg: `Weak D ${name} Check Cells are not ≥ 2+ — test is invalid and both Anti-D and Control tubes must be repeated from the beginning.`,
            onInvalid: () => { fieldErrors[key] = true; },
          });
          weakDConCcStatus = checkWdCc("Diluent Control", wd.controlCc, "weakDControlCc", "controlCc");
          if (sWdD === 0) {
            weakDDCcStatus = checkWdCc("Anti-D", wd.antiDCc, "weakDAntiDCc", "antiDCc");
            [weakDStatus, weakDNote] = (weakDConCcStatus === "valid" && weakDDCcStatus === "valid") ? ["negative", "D antigen absent — Report Rh (D) Negative"]
              : (weakDConCcStatus === "invalid_low" || weakDDCcStatus === "invalid_low") ? ["invalid", "CC < 2+ — Invalid; repeat both tubes"]
              : ["cc_missing", "Check Cells (≥ 2+) required on negative tube(s)"];
          } else {
            weakDDCcStatus = CE.evaluateCheckCell({
              isNeg: false, isPos: true, ccRaw: wd.antiDCc, loc: "Weak D Testing", issues, target: wdTarget("antiDCc"),
              unnecMsg: "Positive Check Cells recorded on a reactive Weak D Anti-D tube.",
            });
            if (weakDConCcStatus === "invalid_low") { weakDStatus = "invalid"; weakDNote = "Control CC < 2+ — Invalid; repeat both tubes"; }
            else if (weakDConCcStatus === "missing") { weakDStatus = "cc_missing"; weakDNote = "Control Check Cells (≥ 2+) required"; }
            else if (isStrongPos(sWdD, 1)) { weakDStatus = "positive"; weakDNote = "D antigen present — Report Rh (D) Positive"; }
            else {
              weakDStatus = "invalid"; fieldErrors.weakDAntiD = true; weakDNote = "Must be ≥ 1+ macroscopically to report Weak D Positive";
              addIssue(issues, "ERROR", "Weak D Testing", "Weak D Anti-D must be ≥ 1+ macroscopically (not microscopic Wk, mf, or H) to report Rh (D) Positive.", wdTarget("antiD"));
            }
          }
        }
      }

      let finalRhStatus = "awaiting", rhFinal = "", finalRhLabel = "Awaiting", finalRhNote = "";
      if (directRhStatus === "invalid" || directRhStatus === "incomplete") {
        finalRhStatus = directRhStatus; finalRhLabel = directRhStatus === "invalid" ? "Invalid" : "Incomplete"; finalRhNote = directRhNote;
      } else if (directRhStatus === "positive") {
        finalRhStatus = "positive"; rhFinal = "Pos"; finalRhLabel = "Positive"; finalRhNote = directRhNote;
      } else if (weakDActive) {
        if (weakDStatus === "positive" || weakDStatus === "negative") {
          const isP = weakDStatus === "positive";
          finalRhStatus = isP ? "weak_d_pos" : "weak_d_neg"; rhFinal = isP ? "Pos" : "Neg";
          finalRhLabel = isP ? "Positive (Weak D)" : "Negative (Weak D Neg)";
          finalRhNote = isP ? "D antigen present by IAT Weak D" : "D antigen absent by IAT Weak D";
          if (directRhStatus === "pending_consult") addIssue(issues, "WARNING", "Rh (D) Typing", isP
            ? "Direct Anti-D was < 2+; verify grading was reviewed with an instructor alongside the Weak D Positive result."
            : "Direct Anti-D was < 2+ but Weak D IAT was negative — investigate discrepancy with an instructor.", aboTarget("antiD"));
        } else if (weakDStatus === "cc_missing") { finalRhStatus = "weak_d_cc_missing"; finalRhLabel = "CC Required"; finalRhNote = weakDNote; }
        else if (weakDStatus === "invalid") { finalRhStatus = "invalid"; finalRhLabel = "Invalid (Repeat)"; finalRhNote = weakDNote; }
        else { finalRhStatus = "weak_d_pending"; finalRhLabel = "Weak D Pending"; finalRhNote = weakDNote || "Complete Weak D IAT"; }
      } else if (directRhStatus === "negative") {
        if (weakDIndicated) {
          finalRhStatus = "weak_d_indicated"; finalRhLabel = "Neg — Weak D Indicated"; finalRhNote = `Required for ${Config.SPECIMEN_TYPES[specimenType].toLowerCase()} samples`;
          addIssue(issues, "WARNING", "Rh (D) Typing", `Direct Anti-D is 0 on a ${Config.SPECIMEN_TYPES[specimenType].toLowerCase()} sample — perform Weak D testing (IAT) before finalizing Rh (D) Negative.`, { tab: "type-screen", selector: "[data-weakd-box]" });
        } else { finalRhStatus = "negative"; rhFinal = "Neg"; finalRhLabel = "Negative"; finalRhNote = directRhNote; }
      } else if (directRhStatus === "pending_consult") {
        finalRhStatus = "pending_consult"; finalRhLabel = "n/a — Consult Instructor"; finalRhNote = "Do not interpret Rh (D) yet";
        addIssue(issues, "ERROR", "Rh (D) Typing", "Direct Anti-D is < 2+ (1+): document result, do not interpret Rh (D) yet. Consult an instructor to verify grading, then proceed to Weak D testing only if indicated.", aboTarget("antiD"));
      }

      const hasAnyEntry = hasAnyAbo || hasAnyDirectRh || weakDActive;
      const finalAboRh = (aboStatus === "valid" && aboGroup && rhFinal) ? `${aboGroup} ${rhFinal}` : "";

      const [overallStatus, overallLabel] = finalAboRh ? ["valid", finalRhStatus === "weak_d_pos" ? `${finalAboRh} (Weak D)` : finalAboRh]
        : (aboStatus === "discrepancy" || aboStatus === "invalid" || finalRhStatus === "invalid") ? ["error", aboStatus === "discrepancy" ? "ABO Discrepancy — Do Not Report" : finalRhStatus === "invalid" ? "Rh (D) Invalid — Repeat / Investigate" : "Invalid ABO/Rh Grade"]
        : hasAnyEntry ? ["pending",
          finalRhStatus === "weak_d_indicated" ? `${aboGroup ? `Group ${aboGroup} • ` : ""}Weak D Indicated`
          : finalRhStatus === "pending_consult" ? `${aboGroup ? `Group ${aboGroup} • ` : ""}Rh Pending (Consult)`
          : finalRhStatus === "weak_d_cc_missing" ? "Weak D Check Cells Required" : "ABO/Rh Incomplete"]
        : ["awaiting", "Awaiting ABO/Rh Reactions"];

      return {
        specimenType, isWeakDEligibleSpecimen, hasAnyEntry, hasAnyAbo, hasAnyDirectRh,
        aboStatus, aboGroup, aboNote, aboDiscrepancyReasons,
        directRhStatus, directRhNote, needsRtIncubationNote,
        weakDActive, weakDIndicated, weakDStatus, weakDNote, weakDDCcStatus, weakDConCcStatus,
        finalRhStatus, rhFinal, finalRhLabel, finalRhNote,
        finalAboRh, overallStatus, overallLabel, fieldErrors,
      };
    },

    isPhenoPositiveGrade(grade) { const s = lowTrim(grade); return s === "+" || s === "+s" || s === "pos" || CE.isPositiveReaction(s); },
    isValidPhenoGrade(grade) { const s = lowTrim(grade); return s !== "o" && (s === "+" || s === "+s" || s === "pos" || Config.VALID_REACTION_GRADES.has(s)); },
    evaluatePhenotypeSampleRow(rowData, requiresCc, label, issues, _isNegativeExpected = false, targetBase = null) {
      const mkTarget = phase => targetBase ? { ...targetBase, phase } : null;
      const resRaw = String(rowData?.result ?? "").trim(), ccRaw = String(rowData?.cc ?? "").trim();
      const resLow = resRaw.toLowerCase(), ccLow = ccRaw.toLowerCase();
      const hasRes = !Config.NOT_TESTED_GRADES.has(resLow), hasCc = requiresCc && !Config.NOT_TESTED_GRADES.has(ccLow);
      if (!hasRes && !hasCc) return { status: "pending", hasEntry: false, ccStatus: "not_required", ccInvalid: false, gradeInvalid: false };

      let gradeInvalid = false, ccGradeInvalid = false;
      if (hasRes && !CE.isValidPhenoGrade(resRaw)) {
        gradeInvalid = true;
        addIssue(issues, "ERROR", label, resLow === "o" ? `Result "${resRaw}" looks like letter O instead of digit 0.` : `Unrecognized phenotyping grade "${resRaw}". Use 0, w, 1+, 2+, 3+, 4+, +, mf, or h.`, mkTarget("result"));
      }
      if (requiresCc && hasCc && (ccLow === "o" || !Config.VALID_REACTION_GRADES.has(ccLow))) {
        gradeInvalid = true; ccGradeInvalid = true;
        addIssue(issues, "ERROR", `${label} [CC]`, ccLow === "o" ? `Check Cells "${ccRaw}" looks like letter O instead of digit 0.` : `Unrecognized Check Cells grade "${ccRaw}". Use 0, w, 1+, 2+, 3+, 4+, mf, h, or /.`, mkTarget("cc"));
      }
      if (!hasRes) {
        addIssue(issues, "ERROR", label, "Phenotyping result is missing.", mkTarget("result"));
        return { status: "invalid", hasEntry: true, ccStatus: "not_required", ccInvalid: ccGradeInvalid, gradeInvalid: true };
      }
      if (gradeInvalid) return { status: "invalid", hasEntry: true, ccStatus: "not_required", ccInvalid: ccGradeInvalid, gradeInvalid: true };

      const isPos = CE.isPhenoPositiveGrade(resRaw), isNeg = Config.NEGATIVE_REACTION_GRADES.has(resLow);
      if (requiresCc) {
        const ccStatus = CE.evaluateCheckCell({
          isNeg, isPos, ccRaw, loc: label, issues, target: mkTarget("cc"),
          missingMsg: "Check Cells (CC) are required whenever IAT phenotyping is negative; row is invalid until CC ≥ 2+ is entered.",
          lowMsg: "Testing is not valid and needs to be repeated as check cells were not ≥ 2+.",
          unnecMsg: "Positive Check Cells recorded on a reactive IAT phenotyping tube.",
        });
        if (isNeg) return { status: ccStatus === "valid" ? "neg" : ccStatus === "missing" ? "cc_missing" : "invalid", hasEntry: true, ccStatus, ccInvalid: ccStatus !== "valid", gradeInvalid: false };
        return { status: "pos", hasEntry: true, ccStatus, ccInvalid: false, gradeInvalid: false };
      }
      return { status: isPos ? "pos" : "neg", hasEntry: true, ccStatus: "not_required", ccInvalid: false, gradeInvalid: false };
    },
    evaluatePhenotypeCard(ag, cardData, caseState, library, isSuspected, issues, _isCroCandidate = false) {
      const card = cardData || makeEmptyPhenoCard();
      const method = Config.PHENO_METHODS.includes(card.method) ? card.method : "IS";
      const requiresCc = method === "IAT", locPrefix = `Phenotyping Anti-${ag}`, pScope = `pheno:${ag}`;
      const patientIneligible = Boolean(caseState.patient.transfusedLast3Mo) || Boolean(card.previouslyTyped);
      const rowHasEntry = (row) => CE.hasAnyRowEntry(requiresCc ? { r: row?.result, c: row?.cc } : { r: row?.result });
      const activeDonorIds = new Set((caseState.donorUnits || []).map(u => u.id));
      const hasAnyResult = (!patientIneligible && rowHasEntry(card.patient)) || rowHasEntry(card.posCtrl) || rowHasEntry(card.negCtrl)
        || Object.entries(card.donors || {}).some(([uid, d]) => activeDonorIds.has(uid) && rowHasEntry(d));
      const requiresDoc = hasAnyResult || [card.manufacturer, card.lotNumber, card.posCtrl?.lotNumber, card.posCtrl?.cellId, card.negCtrl?.lotNumber, card.negCtrl?.cellId].some(v => String(v || "").trim());

      if (requiresDoc) {
        if (!String(card.manufacturer || "").trim()) addIssue(issues, "WARNING", locPrefix, "Antisera manufacturer is not entered.", { tab: "investigation", focusKey: `${pScope}:manufacturer` });
        if (!String(card.lotNumber || "").trim()) addIssue(issues, "WARNING", locPrefix, "Antisera Lot # is not entered.", { tab: "investigation", focusKey: `${pScope}:lotNumber` });
      }
      const checkCtrl = (ctrl, expectedPos, ctrlLabel, focusPref) => {
        const lotNum = String(ctrl?.lotNumber || "").trim(), cellId = String(ctrl?.cellId || "").trim(), loc = `${locPrefix} ${ctrlLabel}`;
        const lotTarget = { tab: "investigation", focusKey: `${pScope}:${focusPref}Lot` }, cellTarget = { tab: "investigation", focusKey: `${pScope}:${focusPref}Cell` };
        if (!lotNum && !cellId) { if (requiresDoc) addIssue(issues, "WARNING", loc, "Control Lot # and Cell # are not recorded.", lotTarget); return false; }
        if (!lotNum || !cellId) { addIssue(issues, "WARNING", loc, "Record both Lot # and Cell # for control cell.", !lotNum ? lotTarget : cellTarget); return false; }
        const matchedLot = library.find(l => l.lotNumber.toLowerCase() === lotNum.toLowerCase());
        if (!matchedLot) return false;
        if (matchedLot.concentration !== "3-5%") addIssue(issues, "WARNING", loc, `Control lot ${matchedLot.lotNumber} is ${matchedLot.concentration}; tube phenotyping SOP specifies 3-5% screen or panel cells.`, lotTarget);
        const matchedCell = matchedLot.cells.find(c => lowTrim(c.cellId) === cellId.toLowerCase());
        if (!matchedCell) { addIssue(issues, "WARNING", loc, `Cell #${cellId} was not found in library lot ${matchedLot.lotNumber}.`, cellTarget); return false; }
        const expr = CE.normalizeAntigenVal(matchedCell.antigens?.[ag]);
        if (expr === "/") addIssue(issues, "WARNING", loc, `Selected cell ${matchedLot.lotNumber}-${cellId} is untested (/) for ${ag}.`, cellTarget);
        else if (expectedPos && expr === "0") {
          addIssue(issues, "ERROR", loc, `Selected cell ${matchedLot.lotNumber}-${cellId} is ${ag}-negative (0) and cannot serve as a Positive Control.`, cellTarget);
          return true;
        }
        else if (expectedPos && CE.supportsHomozygosity(ag) && CE.determineZygosity(matchedCell, ag) === "X") {
          addIssue(issues, "WARNING", loc,
            `Positive control ${matchedLot.lotNumber}-${cellId} is homozygous (X) for ${ag}; SOP requires heterozygous (single-dose) expression whenever applicable.`,
            cellTarget);
        }
        else if (!expectedPos && expr === "+") {
          addIssue(issues, "ERROR", loc, `Selected cell ${matchedLot.lotNumber}-${cellId} is ${ag}-positive (+) and cannot serve as a Negative Control.`, cellTarget);
          return true;
        }
        return false;
      };
      const posCtrlWrongAg = checkCtrl(card.posCtrl, true, "Positive Control", "pos");
      const negCtrlWrongAg = checkCtrl(card.negCtrl, false, "Negative Control", "neg");

      const posEval = CE.evaluatePhenotypeSampleRow(card.posCtrl, requiresCc, `${locPrefix} Positive Control`, issues, false, { tab: "investigation", scope: pScope, rowType: "posCtrl", cellId: "POS" });
      const negEval = CE.evaluatePhenotypeSampleRow(card.negCtrl, requiresCc, `${locPrefix} Negative Control`, issues, true, { tab: "investigation", scope: pScope, rowType: "negCtrl", cellId: "NEG" });
      const posRxnFailed = ["neg", "cc_missing", "invalid"].includes(posEval.status);
      const negRxnFailed = negEval.status === "pos" || negEval.status === "invalid";
      const posFailed = posCtrlWrongAg || posRxnFailed;
      const negFailed = negCtrlWrongAg || negRxnFailed;
      let qcStatus = "pending";
      if (posFailed || negFailed) {
        qcStatus = "failed";
        const reasons = [];
        if (posCtrlWrongAg) reasons.push(`Positive control cell is ${ag}-negative (0)`);
        if (negCtrlWrongAg) reasons.push(`Negative control cell is ${ag}-positive (+)`);
        if (posEval.status === "neg" || posEval.status === "cc_missing") reasons.push("Positive control reacted negative");
        else if (posEval.status === "invalid") reasons.push("Positive control invalid");
        if (negEval.status === "pos") reasons.push("Negative control reacted positive");
        else if (negEval.status === "invalid") reasons.push(negEval.ccStatus === "invalid_low" ? "Negative control Check Cells < 2+" : "Negative control invalid");
        const qcTarget = (posRxnFailed || negRxnFailed)
          ? { tab: "investigation", scope: pScope, rowType: posRxnFailed ? "posCtrl" : "negCtrl", cellId: posRxnFailed ? "POS" : "NEG", phase: "result" }
          : { tab: "investigation", focusKey: `${pScope}:${posCtrlWrongAg ? "pos" : "neg"}Cell` };
        addIssue(issues, "ERROR", `${locPrefix} QC`, `QC FAILED (${reasons.join("; ")}). All samples tested with this antisera must be repeated with both controls.`, qcTarget);
      } else if (negEval.status === "cc_missing") qcStatus = "cc_pending";
      else if (posEval.status === "pos" && negEval.status === "neg") qcStatus = "passed";

      if (requiresDoc && (!posEval.hasEntry || !negEval.hasEntry)) {
        const which = !posEval.hasEntry && !negEval.hasEntry ? "Positive and Negative Control reactions are" : !posEval.hasEntry ? "Positive Control reaction is" : "Negative Control reaction is";
        addIssue(issues, "WARNING", `${locPrefix} QC`, `${which} not entered (QC required to validate phenotyping results).`,
          { tab: "investigation", scope: pScope, rowType: !posEval.hasEntry ? "posCtrl" : "negCtrl", cellId: !posEval.hasEntry ? "POS" : "NEG", phase: "result" });
      }

      const mapSt = (ev, reqEntry) => (qcStatus === "failed" && (!reqEntry || ev.hasEntry)) ? "qc_failed"
        : (ev.status === "cc_missing" || ev.status === "invalid") ? ev.status
        : (ev.status === "pos" || ev.status === "neg") ? (qcStatus === "passed" ? ev.status : "qc_pending") : "pending";
      let patientEval = { status: "pending", hasEntry: false, ccStatus: "not_required", ccInvalid: false, gradeInvalid: false }, patientStatus = "ineligible";
      if (!patientIneligible) {
        patientEval = CE.evaluatePhenotypeSampleRow(card.patient, requiresCc, `${locPrefix} Patient Cells`, issues, false, { tab: "investigation", scope: pScope, rowType: "patient", cellId: "PT" });
        patientStatus = mapSt(patientEval, true);
      }
      if (patientStatus === "pos" && isSuspected) addIssue(issues, "ERROR", `${locPrefix} Patient Cells`, `Patient phenotyped ${ag}-positive (+), contradicting suspected allo-Anti-${ag}.`, { tab: "investigation", scope: pScope, rowType: "patient", cellId: "PT", phase: "result" });

      const donorResults = Object.fromEntries((caseState.donorUnits || []).map((unit, idx) => {
        const dEval = CE.evaluatePhenotypeSampleRow(card.donors?.[unit.id] || { result: "", cc: "" }, requiresCc, `${locPrefix} ${unit.unitNumber.trim() || `Donor #${idx + 1}`}`, issues, false, { tab: "investigation", scope: pScope, rowType: "donor", cellId: unit.id });
        return [unit.id, { status: mapSt(dEval, false), rawStatus: dEval.status, ccStatus: dEval.ccStatus, ccInvalid: dEval.ccInvalid, gradeInvalid: dEval.gradeInvalid, hasEntry: dEval.hasEntry }];
      }));
      return { antigen: ag, card, method, requiresCc, qcStatus, posEval, negEval, posCtrlWrongAg, negCtrlWrongAg, patientIneligible, patientEval, patientStatus, donorResults };
    },
    evaluateAboRhCompatibility(patientAboRh, donorAboRh) {
      const pt = String(patientAboRh || "").trim(), dn = String(donorAboRh || "").trim();
      const validPt = !pt || Config.ABO_RH_OPTIONS.includes(pt), validDn = !dn || Config.ABO_RH_OPTIONS.includes(dn);
      if (!validPt || !validDn) {
        const message = !validPt && !validDn ? `Invalid Patient ("${pt}") and Donor ("${dn}") ABO/Rh`
          : !validPt ? `Invalid Patient ABO/Rh ("${pt}")` : `Invalid Donor ABO/Rh ("${dn}")`;
        return { status: "invalid", message };
      }
      if (!pt || !dn) return { status: "missing", message: !pt ? "Patient ABO/Rh not entered" : "Donor ABO/Rh not entered" };
      if (pt === dn) return { status: "identical", message: "ABO/Rh identical" };
      const [ptAbo, ptRh] = pt.split(/\s+/), [dnAbo, dnRh] = dn.split(/\s+/);
      const allowed = { O: new Set(["O"]), A: new Set(["A", "O"]), B: new Set(["B", "O"]), AB: new Set(["A", "B", "AB", "O"]) }[ptAbo];
      if (allowed && !allowed.has(dnAbo)) return { status: "abo_incompatible", message: `ABO Incompatible (${dn} donor for ${pt} patient)` };
      return { status: "compatible_non_identical", message: ptRh === "Neg" && dnRh === "Pos" ? `Non-identical Rh: D+ donor (${dn}) for D− patient (${pt})` : `Non-identical but ABO-compatible (${dn} for ${pt})` };
    },
    evaluateCrossmatch(caseState, requiredAntigens, phenoResults, issues, patientAboRh = "", screenStatus = "awaiting") {
      const method = Config.XM_METHODS[caseState.crossmatch?.method] ? caseState.crossmatch.method : "LISS";
      const methodInfo = Config.XM_METHODS[method], phases = methodInfo.phases, units = caseState.donorUnits || [];
      const isIsMethod = methodInfo.type === "IS", historyOfIrregularAb = Boolean(caseState.crossmatch?.historyOfIrregularAb);
      const isIneligibleBlockers = [], isPendingReasons = [];
      if (historyOfIrregularAb) isIneligibleBlockers.push("Patient has a history of irregular antibodies");
      if (screenStatus === "positive") isIneligibleBlockers.push("Antibody Screen is Positive");
      else if (screenStatus === "invalid") isIneligibleBlockers.push("Antibody Screen is Invalid");
      else if (screenStatus === "incomplete") isPendingReasons.push("Antibody Screen is Incomplete");
      else if (screenStatus !== "negative") isPendingReasons.push("Antibody Screen is not yet completed");
      if (requiredAntigens.length > 0) isIneligibleBlockers.push(`Antigen-negative units required (${requiredAntigens.join(", ")})`);
      const isEligible = isIneligibleBlockers.length === 0 && isPendingReasons.length === 0;

      if (isIsMethod && isIneligibleBlockers.length > 0 && (units.length > 0 || historyOfIrregularAb || screenStatus === "positive" || requiredAntigens.length > 0)) {
        addIssue(issues, "ERROR", "Immediate Spin Crossmatch", `Patient is NOT eligible for Immediate Spin (IS) Crossmatch (${isIneligibleBlockers.join("; ")}). Perform an IAT Crossmatch (Saline SIAT, LISS, or PEG).`, { tab: "crossmatch", id: "xmMethodSelect" });
      } else if (isIsMethod && isPendingReasons.length > 0 && units.length > 0) {
        addIssue(issues, "WARNING", "Immediate Spin Crossmatch", `Immediate Spin (IS) Crossmatch requires a Negative Antibody Screen (${isPendingReasons.join("; ")}) — complete Antibody Screen in Type & Screen.`, { tab: "type-screen", id: "screenWorksheetContainer" });
      }
      if (units.length > 0 && !String(patientAboRh || "").trim()) {
        addIssue(issues, "WARNING", isIsMethod ? "Immediate Spin Crossmatch" : "IAT Crossmatch", "Patient ABO/Rh is not resolved in Type & Screen; donor ABO/Rh compatibility cannot be verified.", { tab: "type-screen", selector: "[data-abo-table]" });
      }
      const PHENO_LABELS = { qc_failed: "QC Failed", cc_missing: "CC Req", invalid: "Invalid", neg: "0 ✓", pos: "+ ✕" };
      const unitResults = units.map((unit, idx) => {
        const unitLabel = unit.unitNumber.trim() || `Donor #${idx + 1}`, loc = `Crossmatch (${unitLabel})`;
        const reactions = Object.fromEntries(phases.map(p => [p, unit.reactions?.[p] ?? ""]));
        const hasXmEntry = CE.hasAnyRowEntry(reactions), xmTargetBase = { tab: "crossmatch", scope: "xm", rowType: "donor", cellId: unit.id };
        if (hasXmEntry) {
          phases.forEach(p => { CE.validateReactionGrade(reactions[p], `${loc} [${p}]`, issues, { ...xmTargetBase, phase: p }); });
          CE.validateRowCompletenessAndCheckCells(reactions, phases, loc, issues, xmTargetBase);
          if (isIsMethod && CE.parseReactionStrength(reactions["I.S."]) === 0.5) addIssue(issues, "WARNING", `${loc} [I.S.]`, "Immediate Spin (IS) crossmatch is read macroscopically only (0, 1+, 2+, 3+, 4+, or H) per SOP — confirm macroscopic grading.", { ...xmTargetBase, phase: "I.S." });
        }
        const unitTouched = hasXmEntry || Boolean(unit.unitNumber.trim()) || Object.values(phenoResults || {}).some(pr => pr?.donorResults?.[unit.id]?.hasEntry);
        if (unitTouched && !unit.unitNumber.trim()) addIssue(issues, "WARNING", loc, "Full donor unit number is not entered.", { tab: "crossmatch", focusKey: `xm:${unit.id}:unitNumber` });
        const aboCheck = CE.evaluateAboRhCompatibility(patientAboRh, unit.aboRh);
        const xmAboTarget = { tab: "crossmatch", selector: `select[data-xm-unit="${unit.id}"][data-xm-field="aboRh"]` };
        if (aboCheck.status === "abo_incompatible" || aboCheck.status === "invalid") addIssue(issues, "ERROR", loc, aboCheck.message, xmAboTarget);
        else if (aboCheck.status === "compatible_non_identical") addIssue(issues, "WARNING", loc, `${aboCheck.message} (SOP recommends identical ABO/Rh).`, xmAboTarget);
        else if (unitTouched && !String(unit.aboRh || "").trim()) addIssue(issues, "WARNING", loc, "Donor ABO/Rh is not selected.", xmAboTarget);

        const xmInvalid = CE.isRowInvalid(reactions), xmPos = CE.isCellValidPositive(reactions), xmNeg = CE.isCellValidNegative(reactions);
        const reqPhenos = requiredAntigens.map(ag => {
          const pRes = phenoResults[ag];
          if (!pRes) return { antigen: ag, status: "missing_card", label: "Not Typed" };
          const dRes = pRes.donorResults[unit.id];
          if (!dRes || dRes.status === "pending") return { antigen: ag, status: "pending", label: "Pending" };
          return { antigen: ag, status: dRes.status, label: dRes.status === "qc_pending" ? (pRes.qcStatus === "cc_pending" ? "QC CC Req" : "QC Pending") : (PHENO_LABELS[dRes.status] || "+ ✕") };
        });
        const bySt = (...sts) => reqPhenos.filter(p => sts.includes(p.status));
        const pInv = bySt("qc_failed", "invalid"), pCc = bySt("cc_missing"), pPos = bySt("pos"), pPend = bySt("missing_card", "pending", "qc_pending");
        const mItems = bySt("missing_card", "pending");
        if (mItems.length > 0) {
          const fp = mItems.find(p => p.status === "pending");
          addIssue(issues, "WARNING", loc, `Donor phenotyping required for ${mItems.map(p => p.antigen).join(", ")} (antigen-negative unit required).`,
            fp ? { tab: "investigation", scope: `pheno:${fp.antigen}`, rowType: "donor", cellId: unit.id, phase: "result", fallbackId: "phenotypeContainer" } : { tab: "investigation", id: "phenotypeContainer" });
        }

        let compat = "Pending"; const reasons = [], warnings = [];
        if (aboCheck.status === "compatible_non_identical") warnings.push(aboCheck.message);
        const xmCcStatus = CE.getCheckCellStatus(reactions);
        const isInvalidBranch = xmInvalid || pInv.length > 0 || pCc.length > 0 || aboCheck.status === "invalid";
        const isIncompatBranch = !isInvalidBranch && (aboCheck.status === "abo_incompatible" || xmPos || pPos.length > 0);
        if ((isInvalidBranch || isIncompatBranch || (isIsMethod && isIneligibleBlockers.length > 0)) && aboCheck.status === "missing") warnings.push(aboCheck.message);
        if ((isInvalidBranch || isIncompatBranch) && isIsMethod && isIneligibleBlockers.length > 0) warnings.push("IS XM Ineligible — IAT Required");
        if (isInvalidBranch) {
          compat = "Invalid";
          if (aboCheck.status === "invalid") reasons.push(aboCheck.message);
          if (xmInvalid) reasons.push(xmCcStatus === "missing" ? "XM Check Cells Required" : isIsMethod ? "Invalid IS XM Grade" : "Invalid XM / Check Cells < 2+");
          if (pCc.length > 0) reasons.push(`Phenotype CC required (${pCc.map(p => p.antigen).join(", ")})`);
          if (pInv.length > 0) reasons.push(`Phenotype QC/CC invalid (${pInv.map(p => p.antigen).join(", ")})`);
        } else if (isIncompatBranch) {
          compat = "No";
          if (aboCheck.status === "abo_incompatible") reasons.push("ABO Incompatible");
          if (xmPos) reasons.push(isIsMethod ? "IS XM Reactive" : "XM Reactive");
          if (pPos.length > 0) { reasons.push(`Donor Ag+ (${pPos.map(p => p.antigen).join(", ")})`); if (!isIsMethod && !hasXmEntry) warnings.push("Per SOP, also perform IAT XM even when donor is Ag+"); }
        } else if (isIsMethod && isIneligibleBlockers.length > 0) {
          compat = "Invalid"; reasons.push("IS XM Not Eligible — IAT Required");
        } else if (!xmNeg || pPend.length > 0 || aboCheck.status === "missing" || (isIsMethod && isPendingReasons.length > 0)) {
          compat = "Pending";
          if (aboCheck.status === "missing") { const mPt = !String(patientAboRh || "").trim(), mDn = !String(unit.aboRh || "").trim(); reasons.push(mPt && mDn ? "Patient & Donor ABO/Rh required" : mPt ? "Patient ABO/Rh required" : "Donor ABO/Rh required"); }
          if (isIsMethod && isPendingReasons.length > 0) reasons.push("Negative Screen required for IS XM");
          if (!xmNeg) reasons.push(isIsMethod ? "Awaiting IS XM reaction" : "Awaiting XM reactions");
          if (pPend.length > 0) reasons.push(`Pending phenotype: ${pPend.map(p => p.antigen).join(", ")}`);
        } else {
          compat = "Yes";
          reasons.push(isIsMethod ? "IS XM Negative (Compatible)" : requiredAntigens.length > 0 ? "IAT XM Negative & Ag−" : "IAT XM Negative");
          if (!isIsMethod && historyOfIrregularAb && requiredAntigens.length === 0) warnings.push("History of irregular Ab: confirm unit is Ag− for historical specificities");
        }
        return { unit, unitLabel, reactions, hasXmEntry, xmInvalid, xmPos, xmNeg, aboCheck, reqPhenos, compat, reasons, warnings };
      });
      return {
        method, methodType: methodInfo.type, methodCode: methodInfo.code, methodRef: methodInfo.ref, phases,
        historyOfIrregularAb, screenStatus, isEligible, isIneligibleBlockers, isPendingReasons, requiredAntigens, unitResults,
      };
    },

    hasAnyDatEntry(dat) {
      if (!dat || typeof dat !== "object") return false;
      const { poly, saline, igg, c3 } = dat;
      return Boolean(dat.diffPerformed) || [
        poly?.imm, poly?.fiveMin, poly?.cc,
        saline?.imm, saline?.fiveMin,
        igg?.imm, igg?.cc,
        c3?.imm, c3?.fiveMin, c3?.cc,
      ].some(v => !Config.NOT_TESTED_GRADES.has(lowTrim(v)));
    },
    evaluateDat(caseState, issues) {
      const d = caseState.dat || makeEmptyDat();
      const poly = d.poly || {}, sal = d.saline || {}, igg = d.igg || {}, c3 = d.c3 || {};
      const fieldErrors = {};
      const CELL_IDS = { poly: "POLY", saline: "SAL", igg: "IGG", c3: "C3" };
      const datTarget = (rowType, phase) => ({ tab: "dat", scope: "dat", rowType, cellId: CELL_IDS[rowType], phase });
      const parse = (raw, key, loc, rowType, phase) => {
        const s = CE.parseReactionStrength(raw);
        if (s === "invalid") {
          fieldErrors[key] = true;
          CE.validateReactionGrade(raw, loc, issues, datTarget(rowType, phase));
        }
        return s;
      };
      const [sPolyImm, sPoly5, sPolyCc, sSalImm, sSal5, sIggImm, sIggCc, sC3Imm, sC35, sC3Cc] = [
        [poly.imm, "polyImm", "DAT Polyspecific [Immediate]", "poly", "imm"],
        [poly.fiveMin, "polyFiveMin", "DAT Polyspecific [Five Minutes]", "poly", "fiveMin"],
        [poly.cc, "polyCc", "DAT Polyspecific [Check Cells]", "poly", "cc"],
        [sal.imm, "salImm", "DAT Saline Control [Immediate]", "saline", "imm"],
        [sal.fiveMin, "salFiveMin", "DAT Saline Control [Five Minutes]", "saline", "fiveMin"],
        [igg.imm, "iggImm", "Differential DAT Anti-IgG [Immediate]", "igg", "imm"],
        [igg.cc, "iggCc", "Differential DAT Anti-IgG [Check Cells]", "igg", "cc"],
        [c3.imm, "c3Imm", "Differential DAT Anti-C3 [Immediate]", "c3", "imm"],
        [c3.fiveMin, "c3FiveMin", "Differential DAT Anti-C3 [Five Minutes]", "c3", "fiveMin"],
        [c3.cc, "c3Cc", "Differential DAT Anti-C3 [Check Cells]", "c3", "cc"],
      ].map(args => parse(...args));

      const hasAnyPoly = [sPolyImm, sPoly5, sPolyCc, sSalImm, sSal5].some(s => s !== null);
      const hasAnyDiffEntry = [sIggImm, sIggCc, sC3Imm, sC35, sC3Cc].some(s => s !== null);
      const hasAnyEntry = hasAnyPoly || hasAnyDiffEntry || Boolean(d.diffPerformed);

      let polyStatus = "awaiting", polyNote = "Enter Immediate Poly & Saline Control", salStatus = "awaiting", polyCcStatus = "not_required";
      let polyFiveMinNeeded = false, polyCcNeeded = false, diffIndicated = false, salinePositive = false;
      const flagSalinePos = (when, fieldKey, phase, detail) => {
        salinePositive = true; salStatus = "positive"; polyStatus = "saline_positive"; fieldErrors[fieldKey] = true;
        polyNote = `Saline Control positive at ${when} — Unable to report`;
        addIssue(issues, "ERROR", "DAT (Saline Control)", `Saline Control reacted positive at ${when} — ${detail}`, datTarget("saline", phase));
        CE.evaluateCheckCell({ isNeg: false, isPos: true, ccRaw: poly.cc, loc: "DAT (Check Cells)", issues, target: datTarget("poly", "cc"), unnecMsg: "Check Cells are not required when Saline Control is positive." });
      };
      if (hasAnyPoly) {
        if ([sPolyImm, sPoly5, sPolyCc, sSalImm, sSal5].includes("invalid")) {
          polyStatus = "invalid_grade"; polyNote = "Invalid reaction grade entered";
          if (sSalImm === "invalid" || sSal5 === "invalid") salStatus = "invalid";
        } else if (sPolyImm === null || sSalImm === null) {
          polyStatus = "incomplete"; const miss = [];
          if (sPolyImm === null) { fieldErrors.polyImm = true; miss.push(datTarget("poly", "imm")); }
          if (sSalImm === null) { fieldErrors.salImm = true; salStatus = "incomplete"; miss.push(datTarget("saline", "imm")); }
          polyNote = sPolyImm === null ? "Missing Polyspecific Immediate" : "Missing Saline Control Immediate";
          addIssue(issues, "ERROR", "DAT (Immediate)", "Both Polyspecific AHG and Saline Control Immediate results are required.", { ...miss[0], extraTargets: miss.slice(1) });
        } else if (isPosStrength(sSalImm)) {
          flagSalinePos("Immediate", "salImm", "imm", "confirm reagents and sample were added to the correct tubes. Repeat if error suspected; otherwise report DAT as 'Unable to report'. No additional testing required.");
        } else if (isPosStrength(sPolyImm)) {
          salStatus = "negative"; polyStatus = "positive_imm"; diffIndicated = true;
          polyNote = "Positive at Immediate (Saline Control 0) — Proceed to Differential DAT";
          if (sPoly5 !== null || sSal5 !== null) addIssue(issues, "WARNING", "DAT (5-Minute RT)", "5-minute RT incubation is only performed when both Polyspecific AHG and Saline Control are negative at Immediate.", datTarget(sPoly5 !== null ? "poly" : "saline", "fiveMin"));
          polyCcStatus = CE.evaluateCheckCell({ isNeg: false, isPos: true, ccRaw: poly.cc, loc: "DAT (Check Cells)", issues, target: datTarget("poly", "cc"), unnecMsg: "Check Cells are not added to a positive Polyspecific AHG tube." });
        } else {
          polyFiveMinNeeded = true;
          if (sPoly5 === null && sSal5 === null) {
            polyStatus = "five_min_pending"; salStatus = "five_min_pending"; fieldErrors.polyFiveMin = true; fieldErrors.salFiveMin = true;
            polyNote = "Incubate both Poly & Saline Control 5 min at RT";
            addIssue(issues, "ERROR", "DAT (5-Minute RT)",
              "Polyspecific AHG and Saline Control are negative (0) at Immediate — incubate BOTH tubes for 5 minutes at RT, re-read macroscopically & microscopically, and record in the Five Minutes column.",
              { ...datTarget("poly", "fiveMin"), extraTargets: [datTarget("saline", "fiveMin")] });
          } else if (sPoly5 === null || sSal5 === null) {
            polyStatus = "incomplete";
            if (sPoly5 === null) fieldErrors.polyFiveMin = true;
            if (sSal5 === null) { fieldErrors.salFiveMin = true; salStatus = "incomplete"; }
            polyNote = sPoly5 === null ? "Missing Poly 5-Minute result" : "Missing Saline Control 5-Minute result";
            addIssue(issues, "ERROR", "DAT (5-Minute RT)", "Saline Control must be incubated and read in parallel with Polyspecific AHG at 5 minutes.", datTarget(sPoly5 === null ? "poly" : "saline", "fiveMin"));
          } else if (isPosStrength(sSal5)) {
            flagSalinePos("5 minutes", "salFiveMin", "fiveMin", "confirm no procedural error (repeat if suspected); if no error suspected, report DAT as 'Unable to report'. No additional testing required.");
          } else if (isPosStrength(sPoly5)) {
            salStatus = "negative"; polyStatus = "positive_5min"; diffIndicated = true;
            polyNote = "Positive at 5 minutes (Saline Control 0) — Proceed to Differential DAT";
            polyCcStatus = CE.evaluateCheckCell({ isNeg: false, isPos: true, ccRaw: poly.cc, loc: "DAT (Check Cells)", issues, target: datTarget("poly", "cc"), unnecMsg: "Check Cells are not added to a positive Polyspecific AHG tube." });
          } else {
            salStatus = "negative"; polyCcNeeded = true;
            polyCcStatus = CE.evaluateCheckCell({
              isNeg: true, isPos: false, ccRaw: poly.cc, loc: "DAT (Check Cells)", issues, target: datTarget("poly", "cc"),
              missingMsg: "Add 1 drop of IgG-coated Check Cells to the negative Poly tube and record macroscopic result (must be ≥ 2+).",
              lowMsg: "Poly tube Check Cells are < 2+ — DAT results are invalid and testing must be repeated.",
              onInvalid: () => { fieldErrors.polyCc = true; },
            });
            [polyStatus, polyNote] = polyCcStatus === "valid" ? ["negative", "Negative at Immediate & 5 min with valid Check Cells (≥ 2+)"]
              : polyCcStatus === "missing" ? ["cc_missing", "Add Check Cells to negative Poly tube (must be ≥ 2+)"]
              : ["invalid_cc", "Poly Check Cells < 2+ — Invalid; repeat DAT testing"];
          }
        }
      }

      const evalDiffTube = ({ rowType, label, sImm, s5, sCc, ccRaw, has5Min, immKey, f5Key, ccKey, ccMissMsg, ccLowMsg, unnecCcMsg }) => {
        if (sImm === "invalid" || (has5Min && s5 === "invalid") || sCc === "invalid") return { status: "invalid", ccStatus: "not_required", fiveMinNeeded: false, ccNeeded: false };
        if (sImm === null) {
          if (hasAnyDiffEntry) { fieldErrors[immKey] = true; addIssue(issues, "ERROR", `Differential DAT (${label})`, `Enter monospecific ${label} Immediate result.`, datTarget(rowType, "imm")); }
          return { status: "awaiting", ccStatus: "not_required", fiveMinNeeded: false, ccNeeded: false };
        }
        if (isPosStrength(sImm)) {
          if (has5Min && s5 !== null) addIssue(issues, "WARNING", `Differential DAT (${label} 5-Min)`, `5-minute RT incubation for ${label} is only required when ${label} Immediate is negative (0).`, datTarget(rowType, "fiveMin"));
          const ccStatus = CE.evaluateCheckCell({ isNeg: false, isPos: true, ccRaw, loc: `Differential DAT (${label} CC)`, issues, target: datTarget(rowType, "cc"), unnecMsg: unnecCcMsg });
          return { status: has5Min ? "positive_imm" : "positive", ccStatus, fiveMinNeeded: false, ccNeeded: false };
        }
        if (has5Min) {
          if (s5 === null) {
            fieldErrors[f5Key] = true;
            addIssue(issues, "ERROR", `Differential DAT (${label} 5-Min)`, `${label} is negative (0) at Immediate — incubate the C3 tube for 5 minutes at RT, re-read macroscopically & microscopically, and record in the Five Minutes column.`, datTarget(rowType, "fiveMin"));
            return { status: "five_min_pending", ccStatus: "not_required", fiveMinNeeded: true, ccNeeded: false };
          }
          if (isPosStrength(s5)) {
            const ccStatus = CE.evaluateCheckCell({ isNeg: false, isPos: true, ccRaw, loc: `Differential DAT (${label} CC)`, issues, target: datTarget(rowType, "cc"), unnecMsg: unnecCcMsg });
            return { status: "positive_5min", ccStatus, fiveMinNeeded: true, ccNeeded: false };
          }
        }
        const ccStatus = CE.evaluateCheckCell({
          isNeg: true, isPos: false, ccRaw, loc: `Differential DAT (${label} CC)`, issues, target: datTarget(rowType, "cc"),
          missingMsg: ccMissMsg, lowMsg: ccLowMsg, onInvalid: () => { fieldErrors[ccKey] = true; },
        });
        return { status: ccStatus === "valid" ? "negative" : ccStatus === "missing" ? "cc_missing" : "invalid_cc", ccStatus, fiveMinNeeded: has5Min, ccNeeded: true };
      };

      const diffActive = Boolean(diffIndicated || d.diffPerformed || hasAnyDiffEntry);
      let iggRes = { status: "awaiting", ccStatus: "not_required", ccNeeded: false };
      let c3Res = { status: "awaiting", ccStatus: "not_required", fiveMinNeeded: false, ccNeeded: false };
      if (diffActive) {
        if (salinePositive && hasAnyDiffEntry) addIssue(issues, "WARNING", "Differential DAT", "Saline Control is positive — Differential DAT is not indicated unless testing is repeated.", { tab: "dat", selector: "[data-diff-dat-card]" });
        else if (polyStatus === "negative" && hasAnyDiffEntry) addIssue(issues, "WARNING", "Differential DAT", "Polyspecific DAT is Negative — Differential DAT is only indicated following a positive Polyspecific DAT.", { tab: "dat", selector: "[data-diff-dat-card]" });
        if (!hasAnyDiffEntry && diffIndicated) addIssue(issues, "WARNING", "Differential DAT", "Polyspecific DAT is positive — perform Differential DAT (monospecific Anti-IgG and Anti-C3) to determine final DAT interpretation.", datTarget("igg", "imm"));
        else if (hasAnyDiffEntry || d.diffPerformed) {
          iggRes = evalDiffTube({ rowType: "igg", label: "Anti-IgG", sImm: sIggImm, s5: null, sCc: sIggCc, ccRaw: igg.cc, has5Min: false, immKey: "iggImm", ccKey: "iggCc",
            ccMissMsg: "Anti-IgG is negative (0) — add 1 drop of IgG-coated Check Cells to the Anti-IgG tube (must be ≥ 2+).",
            ccLowMsg: "Anti-IgG Check Cells are < 2+ — repeat Differential DAT Anti-IgG testing.",
            unnecCcMsg: "Check Cells are not required on a positive Anti-IgG tube." });
          c3Res = evalDiffTube({ rowType: "c3", label: "Anti-C3", sImm: sC3Imm, s5: sC35, sCc: sC3Cc, ccRaw: c3.cc, has5Min: true, immKey: "c3Imm", f5Key: "c3FiveMin", ccKey: "c3Cc",
            ccMissMsg: "Anti-C3 is negative (0) at 5 minutes — add Check Cells to the negative C3 tube (must be ≥ 2+).",
            ccLowMsg: "Anti-C3 Check Cells are < 2+ — repeat Differential DAT Anti-C3 testing.",
            unnecCcMsg: "Check Cells are not required on a positive Anti-C3 tube." });
        }
      }

      const iggStatus = iggRes.status, iggCcStatus = iggRes.ccStatus, iggCcNeeded = iggRes.ccNeeded;
      const c3Status = c3Res.status, c3FiveMinNeeded = c3Res.fiveMinNeeded, c3CcStatus = c3Res.ccStatus, c3CcNeeded = c3Res.ccNeeded;
      const iggPos = iggStatus === "positive", iggNeg = iggStatus === "negative";
      const c3Pos = c3Status === "positive_imm" || c3Status === "positive_5min", c3Neg = c3Status === "negative";

      let overallStatus = "awaiting", interpretation = "Awaiting DAT Reactions", nextStep = "Enter Polyspecific AHG and Saline Control Immediate results.";
      if (!hasAnyEntry) overallStatus = "awaiting";
      else if (salinePositive) { overallStatus = "unable_to_report"; interpretation = "Unable to report"; nextStep = "Confirm reagents/sample were added to correct tubes. Repeat if error suspected; if no error suspected, report as 'Unable to report' (no additional testing required)."; }
      else if (polyStatus === "invalid_grade" || polyStatus === "invalid_cc" || iggStatus === "invalid" || iggStatus === "invalid_cc" || c3Status === "invalid" || c3Status === "invalid_cc") {
        overallStatus = "invalid"; interpretation = "Invalid — Repeat Testing";
        nextStep = polyStatus === "invalid_cc" ? "Poly Check Cells < 2+ — repeat DAT testing."
          : iggStatus === "invalid_cc" ? "Anti-IgG Check Cells < 2+ — repeat Differential DAT Anti-IgG testing."
          : c3Status === "invalid_cc" ? "Anti-C3 Check Cells < 2+ — repeat Differential DAT Anti-C3 testing."
          : "Correct invalid reaction grade(s) before interpreting.";
      } else if (polyStatus === "negative" && !hasAnyDiffEntry) { overallStatus = "negative"; interpretation = "Negative"; nextStep = "Polyspecific DAT negative (Immediate & 5 min, Saline Control 0, Check Cells ≥ 2+). Report DAT Interpretation as Negative."; }
      else if (polyStatus === "negative") {
        if (iggPos || c3Pos) {
          [overallStatus, interpretation, nextStep] = ["discrepancy", "Discrepancy — Poly Neg / Diff Pos", "Polyspecific AHG was negative (CC ≥ 2+), but monospecific Differential DAT reacted positive. Verify reagents/labeling and repeat testing."];
          addIssue(issues, "ERROR", "DAT Interpretation",
            "Polyspecific AHG was negative (CC ≥ 2+), but monospecific Differential DAT reacted positive — verify reagents/labeling and repeat testing.",
            { tab: "dat", selector: "[data-diff-dat-card]" });
        } else if (iggNeg && c3Neg) {
          [overallStatus, interpretation, nextStep] = ["negative", "Negative", "Polyspecific DAT and monospecific Differential DAT are negative with valid Check Cells (≥ 2+)."];
        } else {
          overallStatus = "pending"; interpretation = "Differential DAT Incomplete";
          nextStep = iggStatus === "cc_missing" ? "Add 1 drop of Check Cells to the negative Anti-IgG tube (must be ≥ 2+)."
            : c3Status === "five_min_pending" ? "Incubate the negative Anti-C3 tube for 5 minutes at RT and record under Five Minutes."
            : c3Status === "cc_missing" ? "Add Check Cells to the negative Anti-C3 tube (must be ≥ 2+)."
            : "Complete all required Differential DAT phases or clear the unindicated Differential DAT.";
        }
      } else if (diffActive && (diffIndicated || (!hasAnyPoly && hasAnyDiffEntry))) {
        if (iggPos && c3Neg) [overallStatus, interpretation, nextStep] = ["positive_igg", "Positive due to IgG", "Monospecific Anti-IgG positive; Anti-C3 negative (Immediate & 5 min, CC ≥ 2+)."];
        else if (iggNeg && c3Pos) [overallStatus, interpretation, nextStep] = ["positive_c3", "Positive due to C3", "Monospecific Anti-IgG negative (CC ≥ 2+); Anti-C3 positive."];
        else if (iggPos && c3Pos) [overallStatus, interpretation, nextStep] = ["positive_both", "Positive due to IgG and C3", "Both monospecific Anti-IgG and Anti-C3 are positive."];
        else if (iggNeg && c3Neg) {
          [overallStatus, interpretation, nextStep] = ["discrepancy", "Discrepancy — Poly Pos / Diff Neg", "Polyspecific AHG was positive, but both Anti-IgG (CC ≥ 2+) and Anti-C3 (Imm & 5 min, CC ≥ 2+) are negative. Verify reagents and repeat testing."];
          if (diffIndicated) {
            addIssue(issues, "ERROR", "DAT Interpretation",
              "Polyspecific AHG was positive, but both monospecific Anti-IgG (CC ≥ 2+) and Anti-C3 (Immediate & 5 min, CC ≥ 2+) are negative — verify reagents/labeling and repeat testing.",
              { tab: "dat", selector: "[data-diff-dat-card]" });
          }
        } else {
          overallStatus = "pending"; interpretation = diffIndicated ? "Positive Poly — Differential Pending" : "Differential DAT Incomplete";
          nextStep = !hasAnyDiffEntry ? "Perform Differential DAT (monospecific Anti-IgG and Anti-C3) and enter Immediate results."
            : iggStatus === "cc_missing" ? "Add 1 drop of Check Cells to the negative Anti-IgG tube (must be ≥ 2+)."
            : c3Status === "five_min_pending" ? "Incubate the negative Anti-C3 tube for 5 minutes at RT and record under Five Minutes."
            : c3Status === "cc_missing" ? "Add Check Cells to the negative Anti-C3 tube (must be ≥ 2+)."
            : "Complete all required Differential DAT phases to finalize interpretation.";
        }
      } else { overallStatus = "pending"; interpretation = polyStatus === "five_min_pending" ? "5-Min RT Incubation Required" : polyStatus === "cc_missing" ? "Check Cells Required" : "DAT Incomplete"; nextStep = polyNote; }

      return {
        hasAnyEntry, hasAnyPoly, hasAnyDiffEntry, polyStatus, polyNote, salStatus, salinePositive, polyCcStatus,
        polyFiveMinNeeded, polyCcNeeded, diffIndicated, diffActive, iggStatus, iggCcStatus, iggCcNeeded,
        c3Status, c3FiveMinNeeded, c3CcStatus, c3CcNeeded, overallStatus, interpretation, nextStep, fieldErrors,
      };
    },

    validateReactionGrade(grade, location, issues, target = null) {
      const raw = String(grade ?? "").trim(), low = raw.toLowerCase();
      if (low === "o") addIssue(issues, "ERROR", location, `Reaction grade "${raw}" looks like letter O instead of digit 0.`, target);
      else if (!Config.VALID_REACTION_GRADES.has(low)) addIssue(issues, "ERROR", location, `Unrecognized reaction grade "${raw}". Use 0, Wk, M+, 1+, 2+, 3+, 4+, mf, H, or /.`, target);
    },
    validateRowCompletenessAndCheckCells(reactions, phases, location, issues, targetBase = null) {
      const missing = CE.getMissingRequiredPhases(reactions);
      if (missing.length > 0) addIssue(issues, "ERROR", location, missing.length === 1 ? `${missing[0]} phase is required.` : `${missing.join(" and ")} phases are required.`, targetBase ? { ...targetBase, phase: missing[0], phases: missing } : null);
      const ahgEntry = Object.entries(reactions || {}).find(([p]) => lowTrim(p) === "ahg");
      const ccPhase = phases.find(p => Config.NON_REACTION_PHASES.has(p.toLowerCase()));
      if (!ahgEntry || !ccPhase) return;
      const ahgVal = lowTrim(ahgEntry[1]);
      CE.evaluateCheckCell({
        isNeg: Config.NEGATIVE_REACTION_GRADES.has(ahgVal), isPos: CE.isPositiveReaction(ahgVal),
        ccRaw: reactions[ccPhase], loc: location, issues, target: targetBase ? { ...targetBase, phase: ccPhase } : null,
        missingMsg: "Check Cells (CC) are required whenever AHG is negative; row is invalid until CC ≥ 2+ is entered.",
        lowMsg: "Testing is not valid and needs to be repeated as check cells were not ≥ 2+.",
        unnecMsg: "Positive Check Cells recorded on an AHG-reactive cell.",
        skipInvalidLowMsg: !Config.VALID_REACTION_GRADES.has(lowTrim(reactions[ccPhase])),
      });
    },
    validateAntigenValue(val, location, issues, target = null) {
      const raw = String(val ?? "").trim(), low = raw.toLowerCase();
      if (low === "o") addIssue(issues, "ERROR", location, `Antigen value "${raw}" looks like letter O instead of digit 0.`, target);
      else if (!Config.VALID_ANTIGEN_VALUES.has(low)) addIssue(issues, "ERROR", location, `Unrecognized antigen expression "${raw}". Use +, +s, +w, 0, -, or /.`, target);
    },
    validateAntigramData(cells, antigens, panelLabel, phases, isInitialPanel, issues, targetCtx = null) {
      const blockTarget = targetCtx?.containerId ? { tab: targetCtx.tab, id: targetCtx.containerId } : targetCtx?.blockSelector ? { tab: targetCtx.tab, selector: targetCtx.blockSelector } : null;
      if (!cells?.length) { addIssue(issues, "ERROR", panelLabel, "Antigram contains no donor cells.", blockTarget); return; }
      const seenIds = new Set(), agSet = new Set(antigens || []);
      cells.forEach((cell, idx) => {
        const cid = String(cell.cellId || "").trim(), loc = `${panelLabel} Cell ${cid || `#${idx + 1}`}`;
        const rowTarget = targetCtx && cid ? { tab: targetCtx.tab, scope: targetCtx.scope, rowType: "cell", cellId: cid, fallbackSelector: targetCtx.blockSelector } : blockTarget;
        if (!cid) addIssue(issues, "ERROR", loc, "Missing Cell ID.", blockTarget);
        else if (seenIds.has(cid)) addIssue(issues, "ERROR", loc, `Duplicate Cell ID "${cid}".`, rowTarget);
        else seenIds.add(cid);
        (antigens || []).forEach(ag => { CE.validateAntigenValue(cell.antigens?.[ag], `${loc} [${ag}]`, issues, rowTarget); });
        if (agSet.has("D")) {
          const dVal = CE.normalizeAntigenVal(cell.antigens?.D), rh = String(cell.rh || "").trim();
          if (dVal === "+" && !rh) addIssue(issues, "WARNING", loc, "D is '+' but Rh-hr notation is blank (D zygosity defaults to '/').", rowTarget);
          else if (rh) {
            const hasR = rh.includes("R"), hasr = rh.includes("r");
            if (hasR && dVal === "0") addIssue(issues, "WARNING", loc, `Rh-hr "${rh}" implies D+, but D is 0.`, rowTarget);
            else if (!hasR && hasr && dVal === "+") addIssue(issues, "WARNING", loc, `Rh-hr "${rh}" implies D-, but D is +.`, rowTarget);
          }
        }
        Config.RARE_DOUBLE_NULL_PAIRS.forEach(([a1, a2]) => {
          if (agSet.has(a1) && agSet.has(a2) && CE.normalizeAntigenVal(cell.antigens?.[a1]) === "0" && CE.normalizeAntigenVal(cell.antigens?.[a2]) === "0") addIssue(issues, "WARNING", loc, `Both ${a1} and ${a2} are '0'. Confirm rare null donor and not a transcription error.`, rowTarget);
        });
        if (phases && cell.reactions) {
          phases.forEach(p => { CE.validateReactionGrade(cell.reactions[p], `${loc} [${p}]`, issues, rowTarget ? { ...rowTarget, phase: p } : null); });
          CE.validateRowCompletenessAndCheckCells(cell.reactions, phases, loc, issues, rowTarget);
        }
      });
      const seenAgs = new Set();
      (antigens || []).forEach(ag => {
        if (seenAgs.has(ag)) addIssue(issues, "ERROR", `${panelLabel} [${ag}]`, `Duplicate antigen column "${ag}".`, blockTarget);
        else seenAgs.add(ag);
        if (!Config.DOSAGE_DEPENDENT_ANTIGENS.has(ag) && !hasOwn(Config.DEFAULT_ANTIGEN_RULES, ag)) addIssue(issues, "WARNING", `${panelLabel} [${ag}]`, `Custom antigen "${ag}" is not in the standard chart (defaults to 1-cell exclusion).`, blockTarget);
        const partner = hasOwn(Config.ALLELIC_PAIRS, ag) ? Config.ALLELIC_PAIRS[ag] : null;
        if (partner && !agSet.has(partner)) addIssue(issues, "WARNING", `${panelLabel} [${ag}]`, `Antigen "${ag}" lacks allelic partner "${partner}"; homozygosity cannot be proven.`, blockTarget);
      });
      if (isInitialPanel && cells.length < 3) addIssue(issues, "WARNING", panelLabel, `Initial panel has only ${cells.length} cell(s); Rule of 3 cannot be met on this panel alone.`, blockTarget);
    },

    recordExclusionMark(st, cell, ag, lotNumber, label, isFollowup, markings, onDup, onExcluded, { stopWhenExcluded = false, sourceKey = "", onContributed = null } = {}) {
      const mark = CE.determineZygosity(cell, ag);
      if (!mark) return null;
      const donorKey = CE.getDonorDedupKey(cell, lotNumber);
      if (!st.excluded && st.seenDonorKeys.has(donorKey)) {
        if (!st.duplicateDonorsSkipped.includes(label)) st.duplicateDonorsSkipped.push(label);
        onDup?.(label);
        return null;
      }
      const contributed = !st.excluded && CE.canMarkContribute(st.ruleObj, mark, st.homoCells.length, st.heteroCells.length);
      if (!stopWhenExcluded || contributed) markings[cell.cellId][ag] = mark;
      if (!st.excluded) {
        st.seenDonorKeys.add(donorKey);
        if (mark === "X") { st.homoCells.push(label); if (isFollowup) st.followupHomoCells.push(label); }
        else { st.heteroCells.push(label); if (isFollowup) st.followupHeteroCells.push(label); }
        if (isFollowup) st.followupAllCells.push(label);
        st.exclusionRecords.push({ sourceKey, cellId: String(cell.cellId), label, mark, isFollowup });
        if (CE.isAntigenExcluded(st)) {
          st.excluded = true;
          st.contributingRecords = CE.getContributingExclusionRecords(st.ruleObj, st.exclusionRecords, true);
          if (stopWhenExcluded) CE.pruneMarkingsToRecords(markings, ag, st.contributingRecords, sourceKey);
          onExcluded?.(st.contributingRecords);
        } else if (contributed) {
          onContributed?.();
        }
      }
      return mark;
    },
    evaluateInitialPanelExclusions(initialCells, antigens, settings, panelLotNumber = "PANEL") {
      const states = {};
      const initialMarkings = {};
      for (const ag of antigens) {
        states[ag] = {
          antigen: ag,
          ruleObj: CE.getEffectiveRule(ag, settings).rule,
          homoCells: [],
          heteroCells: [],
          followupHomoCells: [],
          followupHeteroCells: [],
          followupAllCells: [],
          exclusionRecords: [],
          contributingRecords: null,
          seenDonorKeys: new Set(),
          duplicateDonorsSkipped: [],
          excluded: false,
          excludedOnSource: null,
          excludedByCells: [],
        };
      }
      for (const c of initialCells) initialMarkings[c.cellId] = {};
      const validNegCells = initialCells.filter(c => CE.isCellValidNegative(c.reactions));
      for (const ag of antigens) {
        const st = states[ag];
        for (const cell of validNegCells) {
          if (settings.stopMarkingWhenExcluded && st.excluded) break;
          CE.recordExclusionMark(st, cell, ag, panelLotNumber, cell.cellId, false, initialMarkings, null, (contributing) => {
            st.excludedOnSource = "Antibody Panel";
            st.excludedByCells = contributing.map(r => r.label);
          }, { stopWhenExcluded: Boolean(settings.stopMarkingWhenExcluded), sourceKey: "panel" });
        }
      }
      return { states, initialMarkings };
    },
    resolveActiveComboIndex(matchingCombos, selectedCombo, selectedComboIndex) {
      if (!matchingCombos?.length) return 0;
      if (selectedCombo?.length) {
        const selSet = new Set(selectedCombo);
        const exact = matchingCombos.findIndex(c => Utils.setsEqual(new Set(c), selSet));
        if (exact >= 0) return exact;
        const sup = matchingCombos.findIndex(c => { const s = new Set(c); for (const ag of selSet) if (!s.has(ag)) return false; return true; });
        if (sup >= 0) return sup;
        const sub = matchingCombos.findIndex(c => c.every(ag => selSet.has(ag)));
        if (sub >= 0) return sub;
      }
      return Number.isInteger(selectedComboIndex) && selectedComboIndex >= 0 && selectedComboIndex < matchingCombos.length ? selectedComboIndex : 0;
    },
    matchAntibodyPatterns(testedCells, antigens, initialStates, selectedCombo, selectedComboIndex) {
      const hasAnyTested = testedCells.length > 0;
      let posMask = 0n;
      const cellBits = testedCells.map((_, i) => 1n << BigInt(i)), cellLabels = testedCells.map(c => c.displayLabel || c.cellId);
      testedCells.forEach((c, i) => { if (CE.isCellPositive(c.reactions)) posMask |= cellBits[i]; });
      const circled = hasAnyTested ? antigens.filter(ag => CE.getTopExclusionSymbol(initialStates[ag]) === "O") : [];
      const lowFreqInitial = hasAnyTested ? antigens.filter(ag => CE.getTopExclusionSymbol(initialStates[ag]) === "■") : [];
      let suspected = [], matchingCombos = [], activeComboIndex = 0; const unexplainedPos = [];
      if (posMask !== 0n) {
        const agMasks = Object.create(null);
        for (const ag of [...circled, ...lowFreqInitial]) {
          let m = 0n;
          testedCells.forEach((c, i) => { if (CE.normalizeAntigenVal(c.antigens?.[ag]) === "+") m |= cellBits[i]; });
          agMasks[ag] = m;
        }
        const exactSingles = circled.filter(ag => agMasks[ag] === posMask);
        if (exactSingles.length > 0) {
          if (exactSingles.length === 1) suspected = exactSingles;
          else { matchingCombos = exactSingles.map(ag => [ag]); activeComboIndex = CE.resolveActiveComboIndex(matchingCombos, selectedCombo, selectedComboIndex); suspected = matchingCombos[activeComboIndex]; }
        } else {
          const notPosMask = ~posMask, t2Ags = [], t2Masks = [];
          for (const ag of circled) { const m = agMasks[ag]; if (m !== 0n && (m & notPosMask) === 0n) { t2Ags.push(ag); t2Masks.push(m); } }
          const n = t2Ags.length;
          for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if ((t2Masks[i] | t2Masks[j]) === posMask && t2Masks[i] !== posMask && t2Masks[j] !== posMask) matchingCombos.push([t2Ags[i], t2Ags[j]]);
          if (matchingCombos.length === 0 && n >= 3) {
            for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
              const mij = t2Masks[i] | t2Masks[j]; if (mij === t2Masks[i] || mij === t2Masks[j]) continue;
              for (let k = j + 1; k < n; k++) { const mk = t2Masks[k]; if ((mij | mk) === posMask && mij !== posMask && (t2Masks[i] | mk) !== posMask && (t2Masks[j] | mk) !== posMask) matchingCombos.push([t2Ags[i], t2Ags[j], t2Ags[k]]); }
            }
          }
          if (matchingCombos.length > 0) { activeComboIndex = CE.resolveActiveComboIndex(matchingCombos, selectedCombo, selectedComboIndex); suspected = matchingCombos[activeComboIndex]; }
          else {
            const lfExact = lowFreqInitial.filter(ag => agMasks[ag] === posMask);
            if (lfExact.length > 0) suspected = lfExact;
            else {
              const scored = circled.map(ag => ({ ag, overlap: Utils.popcountBigInt(agMasks[ag] & posMask), extraNeg: Utils.popcountBigInt(agMasks[ag] & notPosMask) })).filter(s => s.overlap > 0);
              if (scored.length > 0) { scored.sort((a, b) => (b.overlap - a.overlap) || (a.extraNeg - b.extraNeg)); suspected = scored.filter(s => s.overlap === scored[0].overlap && s.extraNeg === scored[0].extraNeg).map(s => s.ag); }
            }
          }
        }
        const unexplainedMask = posMask & ~suspected.reduce((acc, ag) => acc | (agMasks[ag] || 0n), 0n);
        if (unexplainedMask !== 0n) testedCells.forEach((_, i) => { if ((unexplainedMask & cellBits[i]) !== 0n) unexplainedPos.push(cellLabels[i]); });
      }
      return { hasAnyTested, circled, lowFreqInitial, suspected, matchingCombos, activeComboIndex, unexplainedPos };
    },
    recordRo3Cell: (r, cell, ag, others, label, donorKey, isFollowup, addedPos, addedNeg) =>
      recordRo3WithClass(r, cell, ag, others, label, donorKey, isFollowup, addedPos, addedNeg, classifyRow(cell.reactions)),
    initializeRuleOf3(initialCells, panelLotNumber, suspected) {
      if (!suspected.length) return {};
      const classes = initialCells.map(c => classifyRow(c.reactions));
      return Object.fromEntries(suspected.map(ag => {
        const others = suspected.filter(o => o !== ag);
        const r = {
          posCells: [], negCells: [], followupPosCells: [], followupNegCells: [],
          posDonorKeys: new Set(), negDonorKeys: new Set(), duplicateDonorsSkipped: [],
          get allPos() { return [...this.posCells, ...this.followupPosCells]; },
          get allNeg() { return [...this.negCells, ...this.followupNegCells]; },
          get met() { return this.allPos.length >= 3 && this.allNeg.length >= 3; },
        };
        initialCells.forEach((c, i) => {
          if (classes[i]) recordRo3WithClass(r, c, ag, others, c.cellId, CE.getDonorDedupKey(c, panelLotNumber), false, null, null, classes[i]);
        });
        return [ag, r];
      }));
    },
    evaluateFollowupExclusionsAndRo3(blockMeta, blockCells, antigens, states, ro3, suspected, followupTracking, settings, sourceKey = `followup:${blockMeta.lotNumber || ""}`) {
      const suspectedSet = new Set(suspected), res = emptyFollowup();
      const classes = blockCells.map(c => classifyRow(c.reactions));
      const validNeg = [], validPos = [];
      blockCells.forEach((c, i) => {
        res.markings[c.cellId] = {};
        if (classes[i] === "neg") validNeg.push(c);
        else if (classes[i] === "pos") validPos.push(c);
      });
      for (const ag of antigens) {
        const st = states[ag];
        if (!st || (settings.stopMarkingWhenExcluded && st.excluded)) continue;
        if (!(st.seenDonorKeys instanceof Set)) st.seenDonorKeys = new Set();
        if (!Array.isArray(st.duplicateDonorsSkipped)) st.duplicateDonorsSkipped = [];
        for (const c of validNeg) {
          const lbl = `${blockMeta.lotNumber}-${c.cellId}`;
          if (suspectedSet.has(ag)) {
            const mark = CE.determineZygosity(c, ag);
            if (!mark) continue;
            res.markings[c.cellId][ag] = mark;
            res.contradictions.push({ antigen: ag, cellLabel: lbl, zygosity: mark });
            followupTracking[ag] = { cells: [...(followupTracking[ag]?.cells || []), lbl], complete: false, conflict: true };
            continue;
          }
          if (settings.stopMarkingWhenExcluded && st.excluded) break;
          CE.recordExclusionMark(st, c, ag, blockMeta.lotNumber, lbl, true, res.markings,
            (dup) => { const arr = (res.duplicateExclusionDonors[ag] ||= []); if (!arr.includes(dup)) arr.push(dup); },
            (contributing) => {
              st.excludedOnSource = `${blockMeta.name} (${blockMeta.lotNumber})`;
              const used = contributing.filter(r => r.isFollowup).map(r => r.label);
              st.excludedByCells = used; res.newlyRuledOut[ag] = used;
              followupTracking[ag] = { cells: used, complete: true, conflict: false };
            },
            {
              stopWhenExcluded: Boolean(settings.stopMarkingWhenExcluded),
              sourceKey,
              onContributed: () => {
                const partial = CE.getQualifyingFollowupCells(st);
                if (partial.length > 0) {
                  followupTracking[ag] = { cells: partial, complete: false, conflict: false };
                  (res.partialContributed[ag] ||= []).push(lbl);
                }
              },
            }
          );
        }
        if (res.newlyRuledOut[ag]) delete res.partialContributed[ag];
      }
      if (suspected.length > 0) {
        for (const c of validPos) {
          if (!suspected.some(ag => CE.normalizeAntigenVal(c.antigens?.[ag]) === "+")) res.unexplainedPos.push(`${blockMeta.lotNumber}-${c.cellId}`);
        }
      }
      for (const ag of suspected) {
        const r = ro3[ag];
        if (!r || r.met) continue;
        const others = suspected.filter(o => o !== ag), addedPos = [], addedNeg = [];
        blockCells.forEach((c, i) => {
          if (classes[i]) recordRo3WithClass(r, c, ag, others, `${blockMeta.lotNumber}-${c.cellId}`, CE.getDonorDedupKey(c, blockMeta.lotNumber), true, addedPos, addedNeg, classes[i]);
        });
        if (addedPos.length > 0 || addedNeg.length > 0) res.ro3Additions[ag] = { pos: addedPos, neg: addedNeg };
      }
      return res;
    },
    runInvestigation(caseState, library, settings) {
      const issues = [], pt = caseState.patient, isDonorSpec = pt.specimenType === "donor", demoFieldErrors = {};
      if (!isDonorSpec && pt.tsNumber.trim() && !/^\d+$/.test(pt.tsNumber.trim())) { demoFieldErrors.ptTs = "TS# must contain digits only (e.g., 156)."; addIssue(issues, "ERROR", "Documentation", demoFieldErrors.ptTs, { tab: "type-screen", id: "ptTs" }); }
      if (pt.collectionDate && pt.testingDate && pt.collectionDate > pt.testingDate) {
        demoFieldErrors.ptTestDate = `Specimen collection date (${pt.collectionDate}) is later than testing date (${pt.testingDate}).`;
        addIssue(issues, "ERROR", "Documentation", demoFieldErrors.ptTestDate, { tab: "type-screen", id: "ptTestDate" });
      }

      const missingDocFields = [
        ...(!isDonorSpec && !pt.name.trim() ? [{ fieldId: "ptName", label: "Patient Name", message: "Patient name is not entered." }] : []),
        ...(!isDonorSpec && !pt.mrn.trim() ? [{ fieldId: "ptMrn", label: "MRN", message: "Patient MRN is not entered." }] : []),
        ...(!pt.tsNumber.trim() ? [{ fieldId: "ptTs", label: isDonorSpec ? "Donor Unit #" : "TS#", message: isDonorSpec ? "Donor Unit # is not entered." : "TS# is not entered." }] : []),
        ...(!pt.collectionDate ? [{ fieldId: "ptCollDate", label: "Collection Date", message: "Specimen collection date is not entered." }] : []),
        ...(!pt.testingDate ? [{ fieldId: "ptTestDate", label: "Testing Date", message: "Testing date is not entered." }] : []),
        ...(!pt.techInitials.trim() ? [{ fieldId: "ptTech", label: "Tech Initials", message: "Tech initials are not entered." }] : []),
      ];
      const totalDoc = isDonorSpec ? 4 : 6;
      const documentation = { total: totalDoc, completed: totalDoc - missingDocFields.length, missing: missingDocFields };
      const hasAnyDemoInput = Boolean([pt.name, pt.mrn, pt.dob, pt.tsNumber, pt.collectionDate, pt.testingDate, pt.techInitials].some(v => String(v || "").trim()) || pt.transfusedLast3Mo || (pt.specimenType && pt.specimenType !== "adult"));
      const aboRhResult = CE.evaluateAboRhTyping(caseState, issues);

      const checkLot = (conc, reqConc, expDate, concLoc, concMsg, expLoc, target = null, checkExpiry = true) => {
        let valid = true;
        if (conc !== reqConc) { addIssue(issues, "ERROR", concLoc, concMsg, target); valid = false; }
        if (checkExpiry && Utils.isExpiredDate(expDate)) {
          addIssue(issues, "ERROR", expLoc, `Reagent lot expired on ${expDate}. Expired reagents must not be used for routine clinical testing.`, target);
          valid = false;
        }
        return valid;
      };
      const mapRxns = (cells, phases, getStored) => cells.map(c => { const st = getStored(c) || {}; return { ...c, reactions: Object.fromEntries(phases.map(p => [p, st[p] ?? ""])) }; });

      const screenPhases = Config.METHOD_PHASES[caseState.screenMethod] || ["GEL"], screenReqConc = Utils.getRequiredConcentration(caseState.screenMethod);
      const screenLot = library.find(l => l.id === caseState.screenLotId) || null, hasAnyScreenRaw = Object.values(caseState.screenReactions || {}).some(CE.hasAnyRowEntry);
      let screenCells = [], screenStatus = "awaiting", screenLotValid = true;
      if (caseState.missingLotNotices?.screen) addIssue(issues, "ERROR", "Screen Lot Missing", caseState.missingLotNotices.screen, { tab: "type-screen", id: "screenLotSelect" });
      if (screenLot) {
        screenLotValid = checkLot(
          screenLot.concentration, screenReqConc, screenLot.expDate,
          "Screen Concentration",
          `Screen method ${caseState.screenMethod} requires ${screenReqConc} cells, but lot ${screenLot.lotNumber} is ${screenLot.concentration}.`,
          `Screen Lot ${screenLot.lotNumber}`,
          { tab: "type-screen", id: "screenLotSelect" },
          hasAnyScreenRaw || Boolean(caseState.screenLotUserSelected)
        );
        screenCells = mapRxns(screenLot.cells, screenPhases, c => caseState.screenReactions[c.cellId]);
        CE.validateAntigramData(screenCells, screenLot.antigens, `Antibody Screen (${screenLot.lotNumber})`, screenPhases, false, issues, { tab: "type-screen", scope: "screen", containerId: "screenWorksheetContainer" });
        const validScreen = screenCells.filter(c => CE.hasAnyRowEntry(c.reactions) && !CE.isRowInvalid(c.reactions));
        if (!screenLotValid) screenStatus = "invalid";
        else if (validScreen.some(c => CE.isCellPositive(c.reactions))) screenStatus = "positive";
        else if (screenCells.some(c => CE.isRowInvalid(c.reactions))) screenStatus = "invalid";
        else if (validScreen.length > 0 && validScreen.length < screenCells.length) {
          screenStatus = "incomplete"; const miss = screenCells.find(c => !CE.hasAnyRowEntry(c.reactions));
          addIssue(issues, "WARNING", "Antibody Screen", `Only ${validScreen.length} of ${screenCells.length} screening cells entered — complete all screening cells before interpreting as Negative.`,
            miss ? { tab: "type-screen", scope: "screen", rowType: "cell", cellId: miss.cellId, phase: screenPhases[0] } : { tab: "type-screen", id: "screenWorksheetContainer" });
        } else if (validScreen.length > 0) screenStatus = "negative";
      }

      const panelPhases = Config.METHOD_PHASES[caseState.panelMethod] || ["GEL"], panelReqConc = Utils.getRequiredConcentration(caseState.panelMethod);
      const panelLot = library.find(l => l.id === caseState.panelLotId) || null;
      const acReactions = Object.fromEntries(panelPhases.map(p => [p, caseState.panelAutocontrol?.[p] ?? ""]));
      const hasAnyPanelRaw = Object.values(caseState.panelReactions || {}).some(CE.hasAnyRowEntry) || CE.hasAnyRowEntry(acReactions);
      const investigationIndicated = screenStatus === "positive", acTargetBase = { tab: "investigation", scope: "panel", rowType: "autocontrol", cellId: "AC" };
      panelPhases.forEach(p => { CE.validateReactionGrade(acReactions[p], `Autocontrol [${p}]`, issues, { ...acTargetBase, phase: p }); });
      if (!CE.hasAnyRowEntry(acReactions)) { if (investigationIndicated || hasAnyPanelRaw) addIssue(issues, "WARNING", "Autocontrol", "Autocontrol reaction is not entered.", { ...acTargetBase, phase: panelPhases[0] }); }
      else CE.validateRowCompletenessAndCheckCells(acReactions, panelPhases, "Autocontrol", issues, acTargetBase);
      if (caseState.missingLotNotices?.panel) addIssue(issues, "ERROR", "Panel Lot Missing", caseState.missingLotNotices.panel, { tab: "investigation", id: "panelLotSelect" });

      const finish = (extras) => {
        const testedSections = [
          aboRhResult.hasAnyEntry && "ABO/Rh", hasAnyScreenRaw && "Antibody Screen", hasAnyPanelRaw && "Antibody Panel",
          extras.selectedCellResults.length > 0 && "Selected Cells", extras.phenoDisplayAntigens.length > 0 && "Phenotyping",
          ((extras.crossmatchResult?.unitResults?.length || 0) > 0 || Boolean(extras.crossmatchResult?.historyOfIrregularAb)) && "Crossmatch",
          extras.datResult?.hasAnyEntry && "DAT",
        ].filter(Boolean);
        const hasAnyTestingEntry = testedSections.length > 0;
        const errCnt = issues.filter(i => i.severity === "ERROR").length, warnCnt = issues.filter(i => i.severity === "WARNING").length;
        const validationState = errCnt > 0 ? "errors" : warnCnt > 0 ? "warnings" : hasAnyTestingEntry ? "passed" : hasAnyDemoInput ? "no_tests" : "awaiting";
        return {
          aboRhResult, investigationIndicated, screenLot, screenLotValid, screenPhases, screenCells, screenStatus, panelLot, panelLotValid: true, panelPhases, acReactions,
          screenFollowup: emptyFollowup(), antigens: [...Config.STANDARD_ANTIGENS], initialCells: [], states: {}, initialStates: {}, initialMarkings: {},
          followupTracking: {}, suspected: [], matchingCombos: [], activeComboIndex: 0, initialCros: [], remainingCros: [], phenoExcludedCros: [],
          lowFreq: [], unexplainedPos: [], contradictions: [], ro3: {}, hasAnyTested: false,
          documentation, demoFieldErrors, hasAnyDemoInput, testedSections, hasAnyTestingEntry, validationState, issues, ...extras,
        };
      };

      if (!panelLot) {
        if (investigationIndicated) addIssue(issues, "WARNING", "Antibody Panel", `No ${panelReqConc} Panel lot selected for ${caseState.panelMethod}.`, { tab: "investigation", id: "panelLotSelect" });
        return finish({
          phenoDisplayAntigens: Object.keys(caseState.phenotyping || {}), phenoResults: {}, selectedCellResults: [],
          crossmatchResult: CE.evaluateCrossmatch(caseState, [], {}, issues, aboRhResult.finalAboRh, screenStatus),
          datResult: CE.evaluateDat(caseState, issues),
        });
      }

      const panelLotValid = checkLot(
        panelLot.concentration, panelReqConc, panelLot.expDate,
        "Panel Concentration",
        `Panel method ${caseState.panelMethod} requires ${panelReqConc} cells, but lot ${panelLot.lotNumber} is ${panelLot.concentration}.`,
        `Panel Lot ${panelLot.lotNumber}`,
        { tab: "investigation", id: "panelLotSelect" },
        investigationIndicated || hasAnyPanelRaw || Boolean(caseState.panelLotUserSelected)
      );
      const antigens = [...panelLot.antigens], initialCells = mapRxns(panelLot.cells, panelPhases, c => caseState.panelReactions[c.cellId]);
      CE.validateAntigramData(initialCells, antigens, `Antibody Panel (${panelLot.lotNumber})`, panelPhases, true, issues, { tab: "investigation", scope: "panel", containerId: "initialAntigramContainer" });
      const { states, initialMarkings } = CE.evaluateInitialPanelExclusions(panelLotValid ? initialCells : [], antigens, settings, panelLot.lotNumber);
      initialCells.forEach(c => { initialMarkings[c.cellId] ||= {}; });
      const initialStates = Utils.deepClone(states);

      const preparedSelectedBlocks = caseState.selectedCells.map(sc => {
        const scMethod = Config.METHOD_PHASES[sc.method] ? sc.method : "GEL IAT", scPhases = Config.METHOD_PHASES[scMethod];
        const matched = library.find(l => (sc.lotId && l.id === sc.lotId) || (sc.lotNumber && l.lotNumber === sc.lotNumber && l.type === "Selected Cells"));
        const scExpDate = String(sc.expDate || matched?.expDate || "").trim();
        const lotValid = checkLot(
          sc.concentration, Utils.getRequiredConcentration(scMethod), scExpDate,
          `Selected Cells (${sc.lotNumber})`,
          `${scMethod} requires ${Utils.getRequiredConcentration(scMethod)} cells, but lot ${sc.lotNumber} is ${sc.concentration}.`,
          `Selected Cells Lot ${sc.lotNumber}`,
          { tab: "investigation", selector: `[data-sc-id="${sc.id}"]` }
        );
        const scCells = mapRxns(sc.cells, scPhases, c => c.reactions);
        CE.validateAntigramData(scCells, antigens, `${sc.name} (${sc.lotNumber})`, scPhases, false, issues, { tab: "investigation", scope: sc.id, blockSelector: `[data-sc-id="${sc.id}"]` });
        return { block: sc, method: scMethod, phases: scPhases, expDate: scExpDate, cells: scCells, lotValid };
      });

      const toValid = (cells, mkKey, mkLbl) => cells.filter(c => CE.hasAnyRowEntry(c.reactions) && !CE.isRowInvalid(c.reactions)).map(c => ({ ...c, matchKey: mkKey(c), displayLabel: mkLbl(c) }));
      const initialTested = panelLotValid ? toValid(initialCells, c => `panel:${c.cellId}`, c => c.cellId) : [], hasAnyTested = initialTested.length > 0;
      if (hasAnyTested && (screenStatus === "negative" || screenStatus === "invalid")) {
        addIssue(issues, "WARNING", "Antibody Investigation",
          screenStatus === "negative"
            ? "Antibody Panel reactions are entered while the Antibody Screen is Negative — verify clinical indication for investigation."
            : "Antibody Panel reactions are entered while the Antibody Screen is Invalid — repeat/resolve the Antibody Screen in Type & Screen.",
          { tab: "type-screen", selector: "[data-screen-ws-table]", fallbackId: "screenWorksheetContainer" });
      }
      const initialPattern = CE.matchAntibodyPatterns(initialTested, antigens, initialStates, caseState.selectedCombo, caseState.selectedComboIndex || 0);
      const pooledTested = [...initialTested];
      if (hasAnyTested && screenLotValid && screenLot && screenCells.length > 0) pooledTested.push(...toValid(screenCells, c => `screen:${c.cellId}`, c => `${screenLot.lotNumber}-${c.cellId}`));
      if (hasAnyTested) preparedSelectedBlocks.forEach(ps => { if (ps.lotValid) pooledTested.push(...toValid(ps.cells, c => `sc:${ps.block.id}:${c.cellId}`, c => `${ps.block.lotNumber}-${c.cellId}`)); });
      const pooledPattern = hasAnyTested ? CE.matchAntibodyPatterns(pooledTested, antigens, initialStates, caseState.selectedCombo, caseState.selectedComboIndex || 0) : initialPattern;
      const { circled, lowFreqInitial, suspected, matchingCombos, activeComboIndex } = pooledPattern;
      let initialSuspected = initialPattern.suspected;
      if (initialPattern.matchingCombos.length > 1 && !caseState.selectedCombo && suspected.length > 0) initialSuspected = initialPattern.matchingCombos[CE.resolveActiveComboIndex(initialPattern.matchingCombos, suspected, activeComboIndex)] || initialPattern.suspected;

      const ro3 = CE.initializeRuleOf3(panelLotValid ? initialCells : [], panelLot.lotNumber, suspected), followupTracking = {}, contradictions = [];
      let screenFollowup = emptyFollowup();
      if (hasAnyTested && screenLotValid && screenLot && screenCells.length > 0) {
        screenFollowup = CE.evaluateFollowupExclusionsAndRo3(screenLot, screenCells, antigens, states, ro3, suspected, followupTracking, settings, "screen");
        contradictions.push(...screenFollowup.contradictions.map(c => ({ ...c, sourceType: "screen" })));
      }
      const selectedCellResults = preparedSelectedBlocks.map(ps => {
        const ev = (hasAnyTested && ps.lotValid) ? CE.evaluateFollowupExclusionsAndRo3(ps.block, ps.cells, antigens, states, ro3, suspected, followupTracking, settings, `sc:${ps.block.id}`) : emptyFollowup();
        contradictions.push(...ev.contradictions.map(c => ({ ...c, sourceType: "sc", scId: ps.block.id })));
        return { id: ps.block.id, block: ps.block, method: ps.method, phases: ps.phases, expDate: ps.expDate, cells: ps.cells, lotValid: ps.lotValid, ...ev };
      });
      const followupEntries = [
        ...(hasAnyTested && screenLotValid && screenLot && screenCells.length > 0 ? [{ sourceKey: "screen", ev: screenFollowup }] : []),
        ...selectedCellResults.map(sc => ({ sourceKey: `sc:${sc.id}`, ev: sc })),
      ];
      for (const ag of antigens) {
        const st = states[ag];
        if (!st?.excluded || !Array.isArray(st.contributingRecords)) continue;
        const contribBySource = new Map();
        for (const r of st.contributingRecords) {
          let labels = contribBySource.get(r.sourceKey);
          if (!labels) { labels = new Set(); contribBySource.set(r.sourceKey, labels); }
          labels.add(r.label);
        }
        if (settings.stopMarkingWhenExcluded) {
          CE.pruneMarkingsToRecords(initialMarkings, ag, st.contributingRecords, "panel");
          for (const { sourceKey, ev } of followupEntries) CE.pruneMarkingsToRecords(ev.markings, ag, st.contributingRecords, sourceKey);
        }
        for (const { sourceKey, ev } of followupEntries) {
          if (ev.partialContributed[ag]) {
            const allowedLabels = contribBySource.get(sourceKey);
            const kept = allowedLabels ? ev.partialContributed[ag].filter(lbl => allowedLabels.has(lbl)) : [];
            if (kept.length > 0) ev.partialContributed[ag] = kept;
            else delete ev.partialContributed[ag];
          }
        }
      }
      const skippedDups = new Set();
      antigens.forEach(ag => { (states[ag]?.duplicateDonorsSkipped || []).forEach(lbl => { skippedDups.add(lbl); }); });
      if (skippedDups.size > 0) addIssue(issues, "WARNING", "Exclusion Donor Deduplication", `Duplicate donor cell(s) (${[...skippedDups].join(", ")}) were not double-counted toward antibody exclusions.`, { tab: "investigation", id: "initialAntigramContainer" });
      contradictions.forEach(con => {
        const cid = String(con.cellLabel || "").split("-").pop();
        const tgt = con.sourceType === "screen"
          ? { tab: "type-screen", scope: "screen", rowType: "cell", cellId: cid, fallbackId: "screenWorksheetContainer" }
          : con.scId ? { tab: "investigation", scope: con.scId, rowType: "cell", cellId: cid, fallbackSelector: `[data-sc-id="${con.scId}"]` }
          : { tab: "investigation", id: "resultsSummaryGrid" };
        addIssue(issues, "ERROR", `Clinical Discrepancy (${con.cellLabel})`, `Follow-up cell ${con.cellLabel} is ${con.antigen}+ (${con.zygosity}) but reacted negative, contradicting suspected Anti-${con.antigen} (evaluate dosage or alternate antibody specificity).`, tgt);
      });

      const suspectedSet = new Set(suspected), dismissedSet = new Set(caseState.phenoDismissed || []);
      const phenoDisplayAntigens = [...new Set([...(pooledTested.some(c => !CE.isCellPositive(c.reactions)) ? suspected.filter(ag => !dismissedSet.has(ag)) : []), ...Object.keys(caseState.phenotyping || {})])];
      const prePhenoCroSet = new Set(hasAnyTested ? circled.filter(ag => !states[ag].excluded && !suspectedSet.has(ag)) : []);
      const phenoResults = Object.fromEntries(phenoDisplayAntigens.map(ag => [ag, CE.evaluatePhenotypeCard(ag, caseState.phenotyping?.[ag], caseState, library, suspectedSet.has(ag), issues, prePhenoCroSet.has(ag))]));
      const phenoExcludedCros = [];
      if (hasAnyTested) circled.forEach(ag => {
        if (!suspectedSet.has(ag) && !states[ag].excluded && phenoResults[ag]?.patientStatus === "pos") {
          states[ag].excluded = true; states[ag].excludedOnSource = "Patient Phenotype"; states[ag].excludedByCells = ["Pt Ag+"];
          followupTracking[ag] = { cells: ["Pt Ag+"], complete: true, conflict: false }; phenoExcludedCros.push(ag);
        }
      });
      const remainingCros = hasAnyTested ? circled.filter(ag => !states[ag].excluded && !suspectedSet.has(ag)) : [];
      return finish({
        panelLotValid, screenFollowup, antigens, initialCells, states, initialStates, initialMarkings, followupTracking, suspected, matchingCombos, activeComboIndex,
        initialCros: hasAnyTested ? circled.filter(ag => !initialSuspected.includes(ag)) : [], remainingCros, phenoExcludedCros,
        lowFreq: hasAnyTested ? lowFreqInitial.filter(ag => !suspected.includes(ag)) : [], unexplainedPos: [...pooledPattern.unexplainedPos], contradictions, ro3,
        selectedCellResults, phenoDisplayAntigens, phenoResults,
        crossmatchResult: CE.evaluateCrossmatch(caseState, [...suspected, ...remainingCros], phenoResults, issues, aboRhResult.finalAboRh, screenStatus),
        datResult: CE.evaluateDat(caseState, issues), hasAnyTested,
      });
    },
  };
  const CE = ClinicalEngine;
  Object.assign(TM, { ClinicalEngine, CE });
})(window.TM = window.TM || {});
