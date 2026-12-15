(function (TM) {
  "use strict";

  const {
    hasOwn, lowTrim, addIssue,
    makeEmptyAboRhTyping, makeEmptyPhenoCard, makeEmptyDat, ruleOf,
    Config, Utils,
  } = TM;

  /* MODULE 3: PURE CLINICAL ENGINE (ZERO DOM ACCESS, COMPOSABLE RULES) */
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
    getMissingRequiredPhases(rxns) {
      if (!CE.hasAnyRowEntry(rxns)) return [];
      return Object.entries(rxns || {}).filter(([p, g]) => !Config.NON_REACTION_PHASES.has(lowTrim(p)) && Config.NOT_TESTED_GRADES.has(lowTrim(g))).map(([p]) => p);
    },
    isCellPositive: (rxns) => Object.entries(rxns || {}).some(([p, g]) => !Config.NON_REACTION_PHASES.has(lowTrim(p)) && CE.isPositiveReaction(g)),
    isValidCheckCellGrade: (grade) => grade !== null && grade !== undefined && Config.VALID_CC_GRADES.has(lowTrim(grade)),
    getCheckCellStatus(rxns) {
      const entries = Object.entries(rxns || {});
      const ahg = entries.find(([p]) => lowTrim(p) === "ahg");
      const cc = entries.find(([p]) => Config.NON_REACTION_PHASES.has(lowTrim(p)));
      if (!ahg || !cc) return "not_required";
      const ahgVal = lowTrim(ahg[1]), ccVal = lowTrim(cc[1]);
      if (Config.NEGATIVE_REACTION_GRADES.has(ahgVal)) {
        if (Config.NOT_TESTED_GRADES.has(ccVal)) return "missing";
        return CE.isValidCheckCellGrade(ccVal) ? "valid" : "invalid_low";
      }
      return CE.isPositiveReaction(ahgVal) && CE.isPositiveReaction(ccVal) ? "unnecessary_positive" : "not_required";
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

    /* Composable Exclusion Rules */
    normalizeRuleSpec(ruleSpec, ag = null) {
      const allowAllelic = ag === null || CE.supportsHomozygosity(ag);
      const cleanPathways = (Array.isArray(ruleSpec?.pathways) ? ruleSpec.pathways : [])
        .map(pw => !Array.isArray(pw) ? [] : pw.map(cl => {
          const rawCount = Math.floor(Number(cl?.count));
          const count = Number.isFinite(rawCount) ? Math.max(1, Math.min(20, rawCount)) : 1;
          const rawType = String(cl?.type || "any").toLowerCase();
          const type = allowAllelic && ["homo", "hetero", "any"].includes(rawType) ? rawType : "any";
          return { count, type };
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
      if (!rule || !Array.isArray(rule.pathways) || rule.pathways.length === 0) return "1 Any";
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
      const hit = Config.RULE_PRESETS.find(p => CE.rulesEqual(clean, CE.normalizeRuleSpec(p.makeRule(), ag)));
      return hit ? hit.key : "custom";
    },
    isClauseMet: (cl, h, het) => (cl.type === "homo" ? h : cl.type === "hetero" ? het : h + het) >= cl.count,
    isPathwayMet: (pw, h, het) => pw.every(cl => CE.isClauseMet(cl, h, het)),
    isAntigenExcluded: (st) => (st.ruleObj?.pathways || []).some(pw => CE.isPathwayMet(pw, st.homoCells.length, st.heteroCells.length)),
    doesMarkAdvanceRule: (ruleObj, mark) => (ruleObj?.pathways || []).some(pw => pw.some(cl => cl.type === "any" || (cl.type === "homo" && mark === "X") || (cl.type === "hetero" && mark === "/"))),
    getTopExclusionSymbol: (st) => !st ? "" : st.excluded ? "X" : st.ruleObj?.lowFreq ? "■" : "O",
    getRemainingExclusionInfo(state) {
      if (!state || state.excluded || state.ruleObj?.lowFreq) return { short: "", full: "" };
      const h = state.homoCells.length, het = state.heteroCells.length, total = h + het;
      const pathways = state.ruleObj?.pathways || [];
      if (pathways.length === 0) return { short: "", full: "" };
      const shortParts = [], fullParts = [];
      pathways.forEach(pw => {
        const cShorts = [], cFulls = [];
        pw.forEach(cl => {
          const rem = Math.max(0, cl.count - (cl.type === "homo" ? h : cl.type === "hetero" ? het : total));
          if (rem === 0) return;
          const single = pathways.length === 1 && pw.length === 1;
          if (cl.type === "homo") { cShorts.push(single ? String(rem) : `${rem}H`); cFulls.push(`${rem} Homo`); }
          else if (cl.type === "hetero") { cShorts.push(`${rem}h`); cFulls.push(`${rem} Hetero`); }
          else { cShorts.push(single ? String(rem) : `${rem}A`); cFulls.push(`${rem} Any`); }
        });
        if (cShorts.length > 0) { shortParts.push(cShorts.join("+")); fullParts.push(cFulls.join(" AND ")); }
      });
      if (shortParts.length === 0) return { short: "", full: "" };
      let short = shortParts.join("/");
      if (shortParts.length === 2 && shortParts.includes("1H") && shortParts.includes("1h")) short = "1";
      else if (shortParts.length >= 3 && short.length > 7) short = "*";
      return { short, full: fullParts.join(" OR ") };
    },
    getRemainingExclusionCount: (state) => CE.getRemainingExclusionInfo(state).short,
    getDonorDedupKey(cell, lotNumber) {
      const donor = lowTrim(cell.donor);
      return donor ? `donor:${donor}` : `cell:${lotNumber}-${cell.cellId}`;
    },
    getQualifyingFollowupCells(st) {
      const pathways = st.ruleObj?.pathways || [];
      const pickForTypes = (types) => types.size === 1 && types.has("homo") ? [...st.followupHomoCells] : types.size === 1 && types.has("hetero") ? [...st.followupHeteroCells] : [...st.followupAllCells];
      if (st.excluded) {
        const sat = pathways.find(pw => CE.isPathwayMet(pw, st.homoCells.length, st.heteroCells.length));
        if (sat) return pickForTypes(new Set(sat.map(cl => cl.type)));
      }
      return pickForTypes(new Set(pathways.flatMap(pw => pw.map(cl => cl.type))));
    },
    formatSuspectedAntibodyText: (ag, ro3Met) => ro3Met ? `Anti-${ag}` : `Probable Anti-${ag}`,

    /* ABO & Rh (D) Typing + Weak D (IAT) Engine */
    parseReactionStrength(grade) {
      const low = lowTrim(grade);
      if (Config.NOT_TESTED_GRADES.has(low)) return null;
      if (Config.NEGATIVE_REACTION_GRADES.has(low)) return 0;
      if (["w", "wk", "wk+", "+w", "w+", "±", "+/-", "0.5", "m+", "+m"].includes(low)) return 0.5;
      if (["1", "1+", "1s", "1w"].includes(low)) return 1;
      if (["2", "2+", "2s", "2w"].includes(low)) return 2;
      if (["3", "3+", "3s", "3w"].includes(low)) return 3;
      if (["4", "4+", "4s", "4w"].includes(low)) return 4;
      if (low === "mf") return "mf";
      if (["h", "ph", "hem"].includes(low)) return "h";
      return "invalid";
    },
    hasAnyAboRhEntry(typing) {
      if (!typing || typeof typing !== "object") return false;
      const vals = [
        typing.forward?.antiA, typing.forward?.antiB, typing.forward?.antiAB,
        typing.reverse?.a1Cells, typing.reverse?.bCells,
        typing.rh?.antiD, typing.rh?.control,
        typing.weakD?.antiD, typing.weakD?.control, typing.weakD?.antiDCc, typing.weakD?.controlCc,
      ];
      return Boolean(typing.weakD?.performed) || vals.some(v => !Config.NOT_TESTED_GRADES.has(lowTrim(v)));
    },
    evaluateAboRhTyping(caseState, issues) {
      const t = caseState.aboRhTyping || makeEmptyAboRhTyping();
      const fwd = t.forward || {}, rev = t.reverse || {}, rh = t.rh || {}, wd = t.weakD || {};
      const specimenType = hasOwn(Config.SPECIMEN_TYPES, caseState.patient?.specimenType) ? caseState.patient.specimenType : "adult";
      const isWeakDEligibleSpecimen = specimenType === "donor" || specimenType === "neonate";
      const fieldErrors = {};

      const parseAndValidate = (raw, key, loc, target = null) => {
        const s = CE.parseReactionStrength(raw);
        if (s === "invalid") {
          fieldErrors[key] = true;
          CE.validateReactionGrade(raw, loc, issues, target);
        }
        return s;
      };

      const aboTarget = phase => ({ tab: "type-screen", scope: "abo", phase });
      const wdTarget = phase => ({ tab: "type-screen", scope: "weakd", phase });
      const sA = parseAndValidate(fwd.antiA, "antiA", "ABO Forward [Anti-A]", aboTarget("antiA"));
      const sB = parseAndValidate(fwd.antiB, "antiB", "ABO Forward [Anti-B]", aboTarget("antiB"));
      const sAB = parseAndValidate(fwd.antiAB, "antiAB", "ABO Forward [Anti-A,B]", aboTarget("antiAB"));
      const sA1 = parseAndValidate(rev.a1Cells, "a1Cells", "ABO Reverse [A1 Cells]", aboTarget("a1Cells"));
      const sB1 = parseAndValidate(rev.bCells, "bCells", "ABO Reverse [B Cells]", aboTarget("bCells"));
      const sD = parseAndValidate(rh.antiD, "antiD", "Rh (D) Typing [Anti-D]", aboTarget("antiD"));
      const sCon = parseAndValidate(rh.control, "control", "Rh (D) Typing [Diluent Control]", aboTarget("control"));

      const hasAnyAbo = [sA, sB, sAB, sA1, sB1].some(s => s !== null);
      const hasAnyDirectRh = sD !== null || sCon !== null;
      const hasAnyWeakDEntry = [wd.antiD, wd.control, wd.antiDCc, wd.controlCc].some(v => !Config.NOT_TESTED_GRADES.has(lowTrim(v)));
      const weakDActive = Boolean(wd.performed) || hasAnyWeakDEntry;

      let aboStatus = "awaiting", aboGroup = "", aboNote = "";
      const aboDiscrepancyReasons = [];
      const isValidFwdPos = s => typeof s === "number" && s >= 3;
      const isValidRevPos = s => typeof s === "number" && s >= 2;
      const findFirstWeakAboPhase = () => {
        if ((typeof sA === "number" && sA > 0 && sA < 3) || sA === "mf" || sA === "h") return "antiA";
        if ((typeof sB === "number" && sB > 0 && sB < 3) || sB === "mf" || sB === "h") return "antiB";
        if ((typeof sAB === "number" && sAB > 0 && sAB < 3) || sAB === "mf" || sAB === "h") return "antiAB";
        if ((typeof sA1 === "number" && sA1 > 0 && sA1 < 2) || sA1 === "mf" || sA1 === "h") return "a1Cells";
        if ((typeof sB1 === "number" && sB1 > 0 && sB1 < 2) || sB1 === "mf" || sB1 === "h") return "bCells";
        return null;
      };

      if (hasAnyAbo) {
        if ([sA, sB, sAB, sA1, sB1].includes("invalid")) {
          aboStatus = "invalid";
          aboNote = "Invalid reaction grade entered";
        } else {
          const neonateForwardOnly = specimenType === "neonate" && sA1 === null && sB1 === null;
          const missingAbo = [], missingAboKeys = [];
          if (sA === null) { missingAbo.push("Anti-A"); missingAboKeys.push("antiA"); fieldErrors.antiA = true; }
          if (sB === null) { missingAbo.push("Anti-B"); missingAboKeys.push("antiB"); fieldErrors.antiB = true; }
          if (!neonateForwardOnly) {
            if (sA1 === null) { missingAbo.push("A1 Cells"); missingAboKeys.push("a1Cells"); fieldErrors.a1Cells = true; }
            if (sB1 === null) { missingAbo.push("B Cells"); missingAboKeys.push("bCells"); fieldErrors.bCells = true; }
          }
          if (missingAbo.length > 0) {
            aboStatus = "incomplete";
            aboNote = `Missing ${missingAbo.join(", ")}`;
            addIssue(issues, "ERROR", "ABO Grouping", `Incomplete ABO grouping — missing ${missingAbo.join(", ")}.`, { ...aboTarget(missingAboKeys[0]), phases: missingAboKeys });
          } else {
            const fwdGroup =
              (sA === 0 && sB === 0 && (sAB === null || sAB === 0)) ? "O"
              : (isValidFwdPos(sA) && sB === 0 && (sAB === null || isValidFwdPos(sAB))) ? "A"
              : (sA === 0 && isValidFwdPos(sB) && (sAB === null || isValidFwdPos(sAB))) ? "B"
              : (isValidFwdPos(sA) && isValidFwdPos(sB) && (sAB === null || isValidFwdPos(sAB))) ? "AB"
              : null;
            if (neonateForwardOnly) {
              if (fwdGroup) {
                aboStatus = "valid"; aboGroup = fwdGroup; aboNote = "Neonate forward-only";
              } else {
                aboStatus = "discrepancy";
                if ([sA, sB, sAB].some(s => (typeof s === "number" && s > 0 && s < 3) || s === "mf" || s === "h")) {
                  aboDiscrepancyReasons.push("Forward ABO reaction < 3+ (or mf/H).");
                }
                if (sAB !== null && ((sA === 0 && sB === 0 && sAB !== 0) || ((isValidFwdPos(sA) || isValidFwdPos(sB)) && sAB === 0))) {
                  aboDiscrepancyReasons.push("Anti-A,B does not agree with Anti-A / Anti-B.");
                }
                aboNote = "Discrepancy — do not report";
                const wk = findFirstWeakAboPhase();
                addIssue(issues, "ERROR", "ABO Grouping", `ABO Discrepancy — do not report ABO until resolved. ${aboDiscrepancyReasons.join(" ")}`.trim(),
                  wk ? aboTarget(wk) : { tab: "type-screen", selector: "[data-abo-interp-td]" });
              }
            } else {
              const revGroup =
                (isValidRevPos(sA1) && isValidRevPos(sB1)) ? "O"
                : (sA1 === 0 && isValidRevPos(sB1)) ? "A"
                : (isValidRevPos(sA1) && sB1 === 0) ? "B"
                : (sA1 === 0 && sB1 === 0) ? "AB"
                : null;
              if (fwdGroup && revGroup && fwdGroup === revGroup) {
                aboStatus = "valid"; aboGroup = fwdGroup; aboNote = "Forward & reverse concordant";
              } else {
                aboStatus = "discrepancy";
                if ([sA, sB, sAB].some(s => (typeof s === "number" && s > 0 && s < 3) || s === "mf" || s === "h")) {
                  aboDiscrepancyReasons.push("Forward grouping reaction < 3+ (weak/mf/H).");
                }
                if (sAB !== null && ((sA === 0 && sB === 0 && sAB !== 0) || ((isValidFwdPos(sA) || isValidFwdPos(sB)) && !isValidFwdPos(sAB)))) {
                  aboDiscrepancyReasons.push("Anti-A,B disagrees with Anti-A / Anti-B.");
                }
                if ([sA1, sB1].some(s => (typeof s === "number" && s > 0 && s < 2) || s === "mf" || s === "h")) {
                  aboDiscrepancyReasons.push("Reverse grouping reaction < 2+ (weak/mf/H).");
                }
                if (fwdGroup && revGroup && fwdGroup !== revGroup) {
                  aboDiscrepancyReasons.push(`Forward (${fwdGroup}) and reverse (${revGroup}) do not complement each other.`);
                }
                if (aboDiscrepancyReasons.length === 0) aboDiscrepancyReasons.push("Forward and reverse ABO reactions are discrepant.");
                aboNote = "Discrepancy — do not report";
                const wk = findFirstWeakAboPhase();
                addIssue(issues, "ERROR", "ABO Grouping", `ABO Discrepancy — document and investigate; do not report ABO until resolved (${aboDiscrepancyReasons.join(" ")}).`,
                  wk ? aboTarget(wk) : { tab: "type-screen", selector: "[data-abo-interp-td]" });
              }
            }
          }
        }
      }

      let directRhStatus = "awaiting", directRhNote = "";
      const needsRtIncubationNote = sD === 0 || sD === 0.5 || sD === 1;
      if (hasAnyDirectRh) {
        if (sD === "invalid" || sCon === "invalid") {
          directRhStatus = "invalid"; directRhNote = "Invalid reaction grade";
        } else if (sD === null || sCon === null) {
          directRhStatus = "incomplete";
          const missingRh = [];
          if (sD === null) { fieldErrors.antiD = true; missingRh.push("antiD"); }
          if (sCon === null) { fieldErrors.control = true; missingRh.push("control"); }
          directRhNote = sD === null ? "Missing Anti-D" : "Missing Diluent Control";
          addIssue(issues, "ERROR", "Rh (D) Typing", "Both Anti-D and Diluent Control results are required for Rh (D) typing.", { ...aboTarget(missingRh[0]), phases: missingRh });
        } else if (sCon !== 0) {
          directRhStatus = "invalid"; fieldErrors.control = true;
          directRhNote = "Diluent Control ≥ 1+ (Invalid)";
          addIssue(issues, "ERROR", "Rh (D) Typing", "Diluent Control reacted positive (≥ 1+): interpret Rh (D) as Invalid. Further testing is required.", aboTarget("control"));
          if (aboStatus === "valid") {
            addIssue(issues, "WARNING", "ABO Grouping", "Positive Rh Diluent Control may indicate spontaneous RBC agglutination — verify forward ABO reactions are valid.", aboTarget("control"));
          }
        } else if (typeof sD === "number" && sD >= 2) {
          directRhStatus = "positive"; directRhNote = "Direct Anti-D ≥ 2+, Control 0";
        } else if (sD === 0) {
          directRhStatus = "negative"; directRhNote = "Direct Anti-D 0, Control 0";
        } else {
          directRhStatus = "pending_consult"; directRhNote = "Anti-D < 2+ — do not interpret yet";
        }
      }

      const weakDIndicated = isWeakDEligibleSpecimen && (directRhStatus === "negative" || directRhStatus === "pending_consult");
      let weakDStatus = "not_performed", weakDNote = "";
      let weakDDCcStatus = "not_required", weakDConCcStatus = "not_required";

      if (weakDActive) {
        if (directRhStatus === "positive") {
          addIssue(issues, "WARNING", "Weak D Testing", "Direct Anti-D is already ≥ 2+ (Rh Positive); Weak D testing is not indicated.", { tab: "type-screen", selector: "[data-weakd-box]" });
        } else if (!isWeakDEligibleSpecimen) {
          addIssue(issues, "WARNING", "Weak D Testing", "At BCIT, Weak D testing is routinely indicated only for donor and neonate samples — check with an instructor before proceeding.", { tab: "type-screen", selector: "[data-weakd-box]" });
        }
        const sWdD = parseAndValidate(wd.antiD, "weakDAntiD", "Weak D IAT [Anti-D]", wdTarget("antiD"));
        const sWdCon = parseAndValidate(wd.control, "weakDControl", "Weak D IAT [Diluent Control]", wdTarget("control"));
        const sWdDCc = parseAndValidate(wd.antiDCc, "weakDAntiDCc", "Weak D Check Cells [Anti-D CC]", wdTarget("antiDCc"));
        const sWdConCc = parseAndValidate(wd.controlCc, "weakDControlCc", "Weak D Check Cells [Control CC]", wdTarget("controlCc"));

        if (sWdD === 0.5 || sWdCon === 0.5) {
          addIssue(issues, "WARNING", "Weak D Testing", "Weak D (IAT) is read macroscopically only per SOP — confirm macroscopic grading (0, 1+, 2+, 3+, 4+).", wdTarget(sWdD === 0.5 ? "antiD" : "control"));
        }
        if (!hasAnyWeakDEntry) {
          weakDStatus = "awaiting"; weakDNote = "Enter Weak D Anti-D & Control results";
          addIssue(issues, "WARNING", "Weak D Testing", "Weak D testing is enabled — enter Weak D Anti-D, Diluent Control, and required Check Cells (≥ 2+).", wdTarget("antiD"));
        } else if ([sWdD, sWdCon, sWdDCc, sWdConCc].includes("invalid")) {
          weakDStatus = "invalid"; weakDNote = "Invalid reaction grade entered";
        } else if (sWdD === null || sWdCon === null) {
          weakDStatus = "incomplete";
          const missingWd = [];
          if (sWdD === null) { fieldErrors.weakDAntiD = true; missingWd.push("antiD"); }
          if (sWdCon === null) { fieldErrors.weakDControl = true; missingWd.push("control"); }
          weakDNote = sWdD === null ? "Missing Weak D Anti-D" : "Missing Weak D Diluent Control";
          addIssue(issues, "ERROR", "Weak D Testing", "Enter both Weak D Anti-D and Diluent Control results.", { ...wdTarget(missingWd[0]), phases: missingWd });
        } else if (sWdCon !== 0) {
          weakDStatus = "invalid"; fieldErrors.weakDControl = true;
          weakDNote = "Control ≥ 1+ — Invalid (additional investigation required)";
          addIssue(issues, "ERROR", "Weak D Testing", "Weak D Diluent Control reacted positive (≥ 1+) — unable to determine Rh (D); test is Invalid. Additional investigation required.", wdTarget("control"));
        } else {
          // Control is 0 -> Control CC is strictly required (>= 2+)
          if (sWdConCc === null) {
            weakDConCcStatus = "missing"; fieldErrors.weakDControlCc = true;
            addIssue(issues, "ERROR", "Weak D Testing", "Check Cells (CC ≥ 2+) are required for the negative Weak D Diluent Control tube.", wdTarget("controlCc"));
          } else if (!CE.isValidCheckCellGrade(wd.controlCc)) {
            weakDConCcStatus = "invalid_low"; fieldErrors.weakDControlCc = true;
            addIssue(issues, "ERROR", "Weak D Testing", "Weak D Diluent Control Check Cells are not ≥ 2+ — test is invalid and both Anti-D and Control tubes must be repeated from the beginning.", wdTarget("controlCc"));
          } else {
            weakDConCcStatus = "valid";
          }

          if (sWdD === 0) {
            if (sWdDCc === null) {
              weakDDCcStatus = "missing"; fieldErrors.weakDAntiDCc = true;
              addIssue(issues, "ERROR", "Weak D Testing", "Check Cells (CC ≥ 2+) are required for the negative Weak D Anti-D tube.", wdTarget("antiDCc"));
            } else if (!CE.isValidCheckCellGrade(wd.antiDCc)) {
              weakDDCcStatus = "invalid_low"; fieldErrors.weakDAntiDCc = true;
              addIssue(issues, "ERROR", "Weak D Testing", "Weak D Anti-D Check Cells are not ≥ 2+ — test is invalid and both Anti-D and Control tubes must be repeated from the beginning.", wdTarget("antiDCc"));
            } else {
              weakDDCcStatus = "valid";
            }
            if (weakDConCcStatus === "valid" && weakDDCcStatus === "valid") {
              weakDStatus = "negative"; weakDNote = "D antigen absent — Report Rh (D) Negative";
            } else if (weakDConCcStatus === "invalid_low" || weakDDCcStatus === "invalid_low") {
              weakDStatus = "invalid"; weakDNote = "CC < 2+ — Invalid; repeat both tubes";
            } else {
              weakDStatus = "cc_missing"; weakDNote = "Check Cells (≥ 2+) required on negative tube(s)";
            }
          } else {
            if (sWdDCc !== null && CE.isPositiveReaction(wd.antiDCc)) {
              weakDDCcStatus = "unnecessary_positive";
              addIssue(issues, "WARNING", "Weak D Testing", "Positive Check Cells recorded on a reactive Weak D Anti-D tube.", wdTarget("antiDCc"));
            }
            if (weakDConCcStatus === "invalid_low") {
              weakDStatus = "invalid"; weakDNote = "Control CC < 2+ — Invalid; repeat both tubes";
            } else if (weakDConCcStatus === "missing") {
              weakDStatus = "cc_missing"; weakDNote = "Control Check Cells (≥ 2+) required";
            } else if (typeof sWdD === "number" && sWdD >= 1) {
              weakDStatus = "positive"; weakDNote = "D antigen present — Report Rh (D) Positive";
            } else {
              weakDStatus = "invalid"; fieldErrors.weakDAntiD = true;
              weakDNote = "Must be ≥ 1+ macroscopically to report Weak D Positive";
              addIssue(issues, "ERROR", "Weak D Testing", "Weak D Anti-D must be ≥ 1+ macroscopically (not microscopic Wk, mf, or H) to report Rh (D) Positive.", wdTarget("antiD"));
            }
          }
        }
      }

      let finalRhStatus = "awaiting", rhFinal = "", finalRhLabel = "Awaiting", finalRhNote = "";
      if (directRhStatus === "invalid") {
        finalRhStatus = "invalid"; finalRhLabel = "Invalid"; finalRhNote = directRhNote;
      } else if (directRhStatus === "incomplete") {
        finalRhStatus = "incomplete"; finalRhLabel = "Incomplete"; finalRhNote = directRhNote;
      } else if (directRhStatus === "positive") {
        finalRhStatus = "positive"; rhFinal = "Pos"; finalRhLabel = "Positive"; finalRhNote = directRhNote;
      } else if (weakDActive) {
        if (weakDStatus === "positive") {
          finalRhStatus = "weak_d_pos"; rhFinal = "Pos"; finalRhLabel = "Positive (Weak D)"; finalRhNote = "D antigen present by IAT Weak D";
          if (directRhStatus === "pending_consult") {
            addIssue(issues, "WARNING", "Rh (D) Typing", "Direct Anti-D was < 2+; verify grading was reviewed with an instructor alongside the Weak D Positive result.", aboTarget("antiD"));
          }
        } else if (weakDStatus === "negative") {
          finalRhStatus = "weak_d_neg"; rhFinal = "Neg"; finalRhLabel = "Negative (Weak D Neg)"; finalRhNote = "D antigen absent by IAT Weak D";
          if (directRhStatus === "pending_consult") {
            addIssue(issues, "WARNING", "Rh (D) Typing", "Direct Anti-D was < 2+ but Weak D IAT was negative — investigate discrepancy with an instructor.", aboTarget("antiD"));
          }
        } else if (weakDStatus === "cc_missing") {
          finalRhStatus = "weak_d_cc_missing"; finalRhLabel = "CC Required"; finalRhNote = weakDNote;
        } else if (weakDStatus === "invalid") {
          finalRhStatus = "invalid"; finalRhLabel = "Invalid (Repeat)"; finalRhNote = weakDNote;
        } else {
          finalRhStatus = "weak_d_pending"; finalRhLabel = "Weak D Pending"; finalRhNote = weakDNote || "Complete Weak D IAT";
        }
      } else if (directRhStatus === "negative") {
        if (weakDIndicated) {
          finalRhStatus = "weak_d_indicated"; finalRhLabel = "Neg — Weak D Indicated"; finalRhNote = `Required for ${Config.SPECIMEN_TYPES[specimenType].toLowerCase()} samples`;
          addIssue(issues, "WARNING", "Rh (D) Typing", `Direct Anti-D is 0 on a ${Config.SPECIMEN_TYPES[specimenType].toLowerCase()} sample — perform Weak D testing (IAT) before finalizing Rh (D) Negative.`, { tab: "type-screen", selector: "[data-weakd-box]" });
        } else {
          finalRhStatus = "negative"; rhFinal = "Neg"; finalRhLabel = "Negative"; finalRhNote = directRhNote;
        }
      } else if (directRhStatus === "pending_consult") {
        finalRhStatus = "pending_consult"; finalRhLabel = "n/a — Consult Instructor"; finalRhNote = "Do not interpret Rh (D) yet";
        addIssue(issues, "ERROR", "Rh (D) Typing", "Direct Anti-D is < 2+ (1+): document result, do not interpret Rh (D) yet. Consult an instructor to verify grading, then proceed to Weak D testing only if indicated.", aboTarget("antiD"));
      }

      const hasAnyEntry = hasAnyAbo || hasAnyDirectRh || weakDActive;
      const finalAboRh = (aboStatus === "valid" && aboGroup && rhFinal) ? `${aboGroup} ${rhFinal}` : "";
      const legacyAboRh = String(caseState.patient?.aboRh || "").trim();
      const isLegacyFallback = !hasAnyEntry && Boolean(legacyAboRh);
      const effectiveAboRh = finalAboRh || (isLegacyFallback ? legacyAboRh : "");

      let overallStatus = "awaiting", overallLabel = "Awaiting ABO/Rh Reactions";
      if (finalAboRh) {
        overallStatus = "valid";
        overallLabel = finalRhStatus === "weak_d_pos" ? `${finalAboRh} (Weak D)` : finalAboRh;
      } else if (isLegacyFallback) {
        overallStatus = "legacy";
        overallLabel = `${legacyAboRh} (Imported — Enter Typing)`;
      } else if (aboStatus === "discrepancy" || aboStatus === "invalid" || finalRhStatus === "invalid") {
        overallStatus = "error";
        overallLabel = aboStatus === "discrepancy" ? "ABO Discrepancy — Do Not Report"
          : finalRhStatus === "invalid" ? "Rh (D) Invalid — Repeat / Investigate" : "Invalid ABO/Rh Grade";
      } else if (hasAnyEntry) {
        overallStatus = "pending";
        overallLabel = finalRhStatus === "weak_d_indicated" ? `${aboGroup ? `Group ${aboGroup} • ` : ""}Weak D Indicated`
          : finalRhStatus === "pending_consult" ? `${aboGroup ? `Group ${aboGroup} • ` : ""}Rh Pending (Consult)`
          : finalRhStatus === "weak_d_cc_missing" ? "Weak D Check Cells Required"
          : "ABO/Rh Incomplete";
      }

      return {
        specimenType, isWeakDEligibleSpecimen, hasAnyEntry, hasAnyAbo, hasAnyDirectRh,
        aboStatus, aboGroup, aboNote, aboDiscrepancyReasons,
        directRhStatus, directRhNote, needsRtIncubationNote,
        weakDActive, weakDIndicated, weakDStatus, weakDNote, weakDDCcStatus, weakDConCcStatus,
        finalRhStatus, rhFinal, finalRhLabel, finalRhNote,
        finalAboRh, effectiveAboRh, isLegacyFallback, overallStatus, overallLabel, fieldErrors,
      };
    },

    /* Red Cell Phenotyping & IAT Crossmatch */
    isPhenoPositiveGrade(grade) { const s = lowTrim(grade); return s === "+" || s === "+s" || s === "pos" || CE.isPositiveReaction(s); },
    isValidPhenoGrade(grade) { const s = lowTrim(grade); return s !== "o" && (s === "+" || s === "+s" || s === "pos" || Config.VALID_REACTION_GRADES.has(s)); },
    evaluatePhenotypeSampleRow(rowData, requiresCc, label, issues, isNegativeExpected = false, targetBase = null) {
      const mkTarget = phase => targetBase ? { ...targetBase, phase } : null;
      const resRaw = String(rowData?.result ?? "").trim(), ccRaw = String(rowData?.cc ?? "").trim();
      const resLow = resRaw.toLowerCase(), ccLow = ccRaw.toLowerCase();
      const hasRes = !Config.NOT_TESTED_GRADES.has(resLow), hasCc = requiresCc && !Config.NOT_TESTED_GRADES.has(ccLow);
      if (!hasRes && !hasCc) return { status: "pending", hasEntry: false, ccStatus: "not_required", ccInvalid: false, gradeInvalid: false };

      let gradeInvalid = false, ccGradeInvalid = false;
      if (hasRes && !CE.isValidPhenoGrade(resRaw)) {
        gradeInvalid = true;
        addIssue(issues, "ERROR", label, resLow === "o"
          ? `Result "${resRaw}" looks like letter O instead of digit 0.`
          : `Unrecognized phenotyping grade "${resRaw}". Use 0, w, 1+, 2+, 3+, 4+, +, mf, or h.`, mkTarget("result"));
      }
      if (requiresCc && hasCc && (ccLow === "o" || !Config.VALID_REACTION_GRADES.has(ccLow))) {
        gradeInvalid = true; ccGradeInvalid = true;
        addIssue(issues, "ERROR", `${label} [CC]`, ccLow === "o"
          ? `Check Cells "${ccRaw}" looks like letter O instead of digit 0.`
          : `Unrecognized Check Cells grade "${ccRaw}". Use 0, w, 1+, 2+, 3+, 4+, mf, h, or /.`, mkTarget("cc"));
      }
      if (!hasRes) {
        addIssue(issues, "ERROR", label, "Phenotyping result is missing.", mkTarget("result"));
        return { status: "invalid", hasEntry: true, ccStatus: "not_required", ccInvalid: ccGradeInvalid, gradeInvalid: true };
      }
      if (gradeInvalid) return { status: "invalid", hasEntry: true, ccStatus: "not_required", ccInvalid: ccGradeInvalid, gradeInvalid: true };

      const isPos = CE.isPhenoPositiveGrade(resRaw), isNeg = Config.NEGATIVE_REACTION_GRADES.has(resLow);
      if (isNeg && requiresCc) {
        if (!hasCc) {
          addIssue(issues, "ERROR", label, "Check Cells (CC) are required whenever IAT phenotyping is negative; row is invalid until CC ≥ 2+ is entered.", mkTarget("cc"));
          return { status: "cc_missing", hasEntry: true, ccStatus: "missing", ccInvalid: true, gradeInvalid: false };
        }
        if (!CE.isValidCheckCellGrade(ccRaw)) {
          addIssue(issues, "ERROR", label, "Testing is not valid and needs to be repeated as check cells were not ≥ 2+.", mkTarget("cc"));
          return { status: "invalid", hasEntry: true, ccStatus: "invalid_low", ccInvalid: true, gradeInvalid: false };
        }
        return { status: "neg", hasEntry: true, ccStatus: "valid", ccInvalid: false, gradeInvalid: false };
      }
      let ccStatus = "not_required";
      if (isPos && requiresCc && CE.isPositiveReaction(ccRaw)) {
        ccStatus = "unnecessary_positive";
        addIssue(issues, "WARNING", label, "Positive Check Cells recorded on a reactive IAT phenotyping tube.", mkTarget("cc"));
      }
      return { status: isPos ? "pos" : "neg", hasEntry: true, ccStatus, ccInvalid: false, gradeInvalid: false };
    },
    evaluatePhenotypeCard(ag, cardData, caseState, library, isSuspected, issues, isCroCandidate = false) {
      const card = cardData || makeEmptyPhenoCard();
      const method = Config.PHENO_METHODS.includes(card.method) ? card.method : "IS";
      const requiresCc = method === "IAT", locPrefix = `Phenotyping Anti-${ag}`;
      const patientIneligible = Boolean(caseState.patient.transfusedLast3Mo) || Boolean(card.previouslyTyped);
      const rowHasEntry = (row) => CE.hasAnyRowEntry(requiresCc ? { r: row?.result, c: row?.cc } : { r: row?.result });
      const activeDonorIds = new Set((caseState.donorUnits || []).map(u => u.id));
      const hasAnyResult = (!patientIneligible && rowHasEntry(card.patient)) || rowHasEntry(card.posCtrl) || rowHasEntry(card.negCtrl)
        || Object.entries(card.donors || {}).some(([uid, d]) => activeDonorIds.has(uid) && rowHasEntry(d));
      const hasAnyMeta = [card.manufacturer, card.lotNumber, card.posCtrl?.lotNumber, card.posCtrl?.cellId, card.negCtrl?.lotNumber, card.negCtrl?.cellId].some(v => String(v || "").trim());
      const requiresDoc = hasAnyResult || hasAnyMeta;
      const pScope = `pheno:${ag}`;

      if (requiresDoc) {
        if (!String(card.manufacturer || "").trim()) addIssue(issues, "WARNING", locPrefix, "Antisera manufacturer is not entered.", { tab: "investigation", focusKey: `pheno:${ag}:manufacturer` });
        if (!String(card.lotNumber || "").trim()) addIssue(issues, "WARNING", locPrefix, "Antisera Lot # is not entered.", { tab: "investigation", focusKey: `pheno:${ag}:lotNumber` });
      }

      const checkCtrl = (ctrl, expectedPos, ctrlLabel, focusPref) => {
        const lotNum = String(ctrl?.lotNumber || "").trim(), cellId = String(ctrl?.cellId || "").trim();
        const loc = `${locPrefix} ${ctrlLabel}`;
        const lotTarget = { tab: "investigation", focusKey: `pheno:${ag}:${focusPref}Lot` };
        const cellTarget = { tab: "investigation", focusKey: `pheno:${ag}:${focusPref}Cell` };
        if (!lotNum && !cellId) { if (requiresDoc) addIssue(issues, "WARNING", loc, "Control Lot # and Cell # are not recorded.", lotTarget); return; }
        if (!lotNum || !cellId) { addIssue(issues, "WARNING", loc, "Record both Lot # and Cell # for control cell.", !lotNum ? lotTarget : cellTarget); return; }
        const matchedLot = library.find(l => l.lotNumber.toLowerCase() === lotNum.toLowerCase());
        if (!matchedLot) return;
        if (matchedLot.concentration !== "3-5%") addIssue(issues, "WARNING", loc, `Control lot ${matchedLot.lotNumber} is ${matchedLot.concentration}; tube phenotyping SOP specifies 3-5% screen or panel cells.`, lotTarget);
        const matchedCell = matchedLot.cells.find(c => lowTrim(c.cellId) === cellId.toLowerCase());
        if (!matchedCell) { addIssue(issues, "WARNING", loc, `Cell #${cellId} was not found in library lot ${matchedLot.lotNumber}.`, cellTarget); return; }
        const expr = CE.normalizeAntigenVal(matchedCell.antigens?.[ag]);
        if (expr === "/") addIssue(issues, "WARNING", loc, `Selected cell ${matchedLot.lotNumber}-${cellId} is untested (/) for ${ag}.`, cellTarget);
        else if (expectedPos) {
          if (expr === "0") addIssue(issues, "ERROR", loc, `Selected cell ${matchedLot.lotNumber}-${cellId} is ${ag}-negative (0) and cannot serve as a Positive Control.`, cellTarget);
          else if (CE.supportsHomozygosity(ag) && CE.determineZygosity(matchedCell, ag) === "X") {
            addIssue(issues, "WARNING", loc, `Positive control ${matchedLot.lotNumber}-${cellId} is homozygous (X) for ${ag}; SOP requires heterozygous (single-dose) expression whenever applicable.`, cellTarget);
          }
        } else if (expr === "+") {
          addIssue(issues, "ERROR", loc, `Selected cell ${matchedLot.lotNumber}-${cellId} is ${ag}-positive (+) and cannot serve as a Negative Control.`, cellTarget);
        }
      };
      checkCtrl(card.posCtrl, true, "Positive Control", "pos");
      checkCtrl(card.negCtrl, false, "Negative Control", "neg");

      const posEval = CE.evaluatePhenotypeSampleRow(card.posCtrl, requiresCc, `${locPrefix} Positive Control`, issues, false, { tab: "investigation", scope: pScope, rowType: "posCtrl", cellId: "POS" });
      const negEval = CE.evaluatePhenotypeSampleRow(card.negCtrl, requiresCc, `${locPrefix} Negative Control`, issues, true, { tab: "investigation", scope: pScope, rowType: "negCtrl", cellId: "NEG" });
      const posFailed = ["neg", "cc_missing", "invalid"].includes(posEval.status);
      const negFailed = negEval.status === "pos" || negEval.status === "invalid";

      let qcStatus = "pending";
      if (posFailed || negFailed) {
        qcStatus = "failed";
        const reasons = [];
        if (posEval.status === "neg" || posEval.status === "cc_missing") reasons.push("Positive control reacted negative");
        else if (posEval.status === "invalid") reasons.push("Positive control invalid");
        if (negEval.status === "pos") reasons.push("Negative control reacted positive");
        else if (negEval.status === "invalid") reasons.push(negEval.ccStatus === "invalid_low" ? "Negative control Check Cells < 2+" : "Negative control invalid");
        addIssue(issues, "ERROR", `${locPrefix} QC`, `QC FAILED (${reasons.join("; ")}). All samples tested with this antisera must be repeated with both controls.`,
          { tab: "investigation", scope: pScope, rowType: posFailed ? "posCtrl" : "negCtrl", cellId: posFailed ? "POS" : "NEG", phase: "result" });
      } else if (negEval.status === "cc_missing") qcStatus = "cc_pending";
      else if (posEval.status === "pos" && negEval.status === "neg") qcStatus = "passed";

      if (requiresDoc && (!posEval.hasEntry || !negEval.hasEntry)) {
        const which = !posEval.hasEntry && !negEval.hasEntry ? "Positive and Negative Control reactions are" : !posEval.hasEntry ? "Positive Control reaction is" : "Negative Control reaction is";
        addIssue(issues, "WARNING", `${locPrefix} QC`, `${which} not entered (QC required to validate phenotyping results).`,
          { tab: "investigation", scope: pScope, rowType: !posEval.hasEntry ? "posCtrl" : "negCtrl", cellId: !posEval.hasEntry ? "POS" : "NEG", phase: "result" });
      }

      const mapSampleStatus = (ev, requireEntryForQcFail) => {
        if (qcStatus === "failed" && (!requireEntryForQcFail || ev.hasEntry)) return "qc_failed";
        if (ev.status === "cc_missing" || ev.status === "invalid") return ev.status;
        if (ev.status === "pos" || ev.status === "neg") return qcStatus === "passed" ? ev.status : "qc_pending";
        return "pending";
      };

      let patientEval = { status: "pending", hasEntry: false, ccStatus: "not_required", ccInvalid: false, gradeInvalid: false };
      let patientStatus = "ineligible";
      if (!patientIneligible) {
        patientEval = CE.evaluatePhenotypeSampleRow(card.patient, requiresCc, `${locPrefix} Patient Cells`, issues, false, { tab: "investigation", scope: pScope, rowType: "patient", cellId: "PT" });
        patientStatus = mapSampleStatus(patientEval, true);
      }
      if (patientStatus === "pos" && isSuspected) {
        addIssue(issues, "ERROR", `${locPrefix} Patient Cells`, `Patient phenotyped ${ag}-positive (+), contradicting suspected allo-Anti-${ag}.`,
          { tab: "investigation", scope: pScope, rowType: "patient", cellId: "PT", phase: "result" });
      }

      const donorResults = {};
      (caseState.donorUnits || []).forEach((unit, idx) => {
        const dEval = CE.evaluatePhenotypeSampleRow(card.donors?.[unit.id] || { result: "", cc: "" }, requiresCc, `${locPrefix} ${unit.unitNumber.trim() || `Donor #${idx + 1}`}`, issues, false,
          { tab: "investigation", scope: pScope, rowType: "donor", cellId: unit.id });
        donorResults[unit.id] = { status: mapSampleStatus(dEval, false), rawStatus: dEval.status, ccStatus: dEval.ccStatus, ccInvalid: dEval.ccInvalid, gradeInvalid: dEval.gradeInvalid, hasEntry: dEval.hasEntry };
      });
      return { antigen: ag, card, method, requiresCc, qcStatus, posEval, negEval, patientIneligible, patientEval, patientStatus, donorResults };
    },
    evaluateAboRhCompatibility(patientAboRh, donorAboRh) {
      const pt = String(patientAboRh || "").trim(), dn = String(donorAboRh || "").trim();
      if (!pt || !dn) return { status: "missing", message: !pt ? "Patient ABO/Rh not entered" : "Donor ABO/Rh not entered" };
      if (pt === dn) return { status: "identical", message: "ABO/Rh identical" };
      const [ptAbo, ptRh] = pt.split(/\s+/), [dnAbo, dnRh] = dn.split(/\s+/);
      const allowed = { O: new Set(["O"]), A: new Set(["A", "O"]), B: new Set(["B", "O"]), AB: new Set(["A", "B", "AB", "O"]) }[ptAbo];
      if (allowed && !allowed.has(dnAbo)) return { status: "abo_incompatible", message: `ABO Incompatible (${dn} donor for ${pt} patient)` };
      if (ptRh === "Neg" && dnRh === "Pos") return { status: "compatible_non_identical", message: `Non-identical Rh: D+ donor (${dn}) for D− patient (${pt})` };
      return { status: "compatible_non_identical", message: `Non-identical but ABO-compatible (${dn} for ${pt})` };
    },
    evaluateCrossmatch(caseState, requiredAntigens, phenoResults, issues, patientAboRhOverride = null, screenStatus = "awaiting") {
      const method = Config.XM_METHODS[caseState.crossmatch?.method] ? caseState.crossmatch.method : "LISS";
      const methodInfo = Config.XM_METHODS[method], phases = methodInfo.phases, units = caseState.donorUnits || [];
      const isIsMethod = methodInfo.type === "IS";
      const historyOfIrregularAb = Boolean(caseState.crossmatch?.historyOfIrregularAb);
      const effectivePatientAboRh = patientAboRhOverride !== null ? patientAboRhOverride : (caseState.patient.aboRh || "");

      const isIneligibleBlockers = [];
      const isPendingReasons = [];
      if (historyOfIrregularAb) isIneligibleBlockers.push("Patient has a history of irregular antibodies");
      if (screenStatus === "positive") isIneligibleBlockers.push("Antibody Screen is Positive");
      else if (screenStatus === "invalid") isIneligibleBlockers.push("Antibody Screen is Invalid");
      else if (screenStatus === "incomplete") isPendingReasons.push("Antibody Screen is Incomplete");
      else if (screenStatus !== "negative") isPendingReasons.push("Antibody Screen is not yet completed");
      if (requiredAntigens.length > 0) isIneligibleBlockers.push(`Antigen-negative units required (${requiredAntigens.join(", ")})`);
      const isEligible = isIneligibleBlockers.length === 0 && isPendingReasons.length === 0;

      if (isIsMethod && isIneligibleBlockers.length > 0 && (units.length > 0 || historyOfIrregularAb || screenStatus === "positive" || requiredAntigens.length > 0)) {
        addIssue(issues, "ERROR", "Immediate Spin Crossmatch",
          `Patient is NOT eligible for Immediate Spin (IS) Crossmatch (${isIneligibleBlockers.join("; ")}). Perform an IAT Crossmatch (Saline SIAT, LISS, or PEG).`,
          { tab: "crossmatch", id: "xmMethodSelect" });
      } else if (isIsMethod && isPendingReasons.length > 0 && units.length > 0) {
        addIssue(issues, "WARNING", "Immediate Spin Crossmatch",
          `Immediate Spin (IS) Crossmatch requires a Negative Antibody Screen (${isPendingReasons.join("; ")}) — complete Antibody Screen in Type & Screen.`,
          { tab: "type-screen", id: "screenWorksheetContainer" });
      }
      if (units.length > 0 && !String(effectivePatientAboRh || "").trim()) {
        addIssue(issues, "WARNING", isIsMethod ? "Immediate Spin Crossmatch" : "IAT Crossmatch",
          "Patient ABO/Rh is not resolved in Type & Screen; donor ABO/Rh compatibility cannot be verified.",
          { tab: "type-screen", selector: "[data-abo-table]" });
      }

      const unitResults = units.map((unit, idx) => {
        const unitLabel = unit.unitNumber.trim() || `Donor #${idx + 1}`, loc = `Crossmatch (${unitLabel})`;
        const reactions = Object.fromEntries(phases.map(p => [p, unit.reactions?.[p] ?? ""]));
        const hasXmEntry = CE.hasAnyRowEntry(reactions);
        const xmTargetBase = { tab: "crossmatch", scope: "xm", rowType: "donor", cellId: unit.id };
        if (hasXmEntry) {
          phases.forEach(p => CE.validateReactionGrade(reactions[p], `${loc} [${p}]`, issues, { ...xmTargetBase, phase: p }));
          CE.validateRowCompletenessAndCheckCells(reactions, phases, loc, issues, xmTargetBase);
          if (isIsMethod && CE.parseReactionStrength(reactions["I.S."]) === 0.5) {
            addIssue(issues, "WARNING", `${loc} [I.S.]`,
              "Immediate Spin (IS) crossmatch is read macroscopically only (0, 1+, 2+, 3+, 4+, or H) per SOP — confirm macroscopic grading.",
              { ...xmTargetBase, phase: "I.S." });
          }
        }
        const hasAnyUnitPheno = Object.values(phenoResults || {}).some(pr => pr?.donorResults?.[unit.id]?.hasEntry);
        const unitTouched = hasXmEntry || Boolean(unit.unitNumber.trim()) || hasAnyUnitPheno;
        if (unitTouched && !unit.unitNumber.trim()) addIssue(issues, "WARNING", loc, "Full donor unit number is not entered.", { tab: "crossmatch", focusKey: `xm:${unit.id}:unitNumber` });
        const aboCheck = CE.evaluateAboRhCompatibility(effectivePatientAboRh, unit.aboRh);
        const xmAboTarget = { tab: "crossmatch", selector: `select[data-xm-unit="${unit.id}"][data-xm-field="aboRh"]` };
        if (aboCheck.status === "abo_incompatible") addIssue(issues, "ERROR", loc, aboCheck.message, xmAboTarget);
        else if (aboCheck.status === "compatible_non_identical") addIssue(issues, "WARNING", loc, `${aboCheck.message} (SOP recommends identical ABO/Rh).`, xmAboTarget);
        else if (unitTouched && !String(unit.aboRh || "").trim()) addIssue(issues, "WARNING", loc, "Donor ABO/Rh is not selected.", xmAboTarget);

        const xmInvalid = CE.isRowInvalid(reactions), xmPos = CE.isCellValidPositive(reactions), xmNeg = CE.isCellValidNegative(reactions);
        const reqPhenos = requiredAntigens.map(ag => {
          const pRes = phenoResults[ag];
          if (!pRes) return { antigen: ag, status: "missing_card", label: "Not Typed" };
          const dRes = pRes.donorResults[unit.id];
          if (!dRes || dRes.status === "pending") return { antigen: ag, status: "pending", label: "Pending" };
          const labels = {
            qc_failed: "QC Failed", qc_pending: pRes.qcStatus === "cc_pending" ? "QC CC Req" : "QC Pending",
            cc_missing: "CC Req", invalid: "Invalid", neg: "0 ✓", pos: "+ ✕",
          };
          return { antigen: ag, status: dRes.status, label: labels[dRes.status] || "+ ✕" };
        });

        const bySt = (...sts) => reqPhenos.filter(p => sts.includes(p.status));
        const phenoInvalidOrQcFail = bySt("qc_failed", "invalid"), phenoCcMissing = bySt("cc_missing");
        const phenoPosList = bySt("pos"), phenoPendingList = bySt("missing_card", "pending", "qc_pending");
        const missingDonorItems = bySt("missing_card", "pending");
        const missingDonorAgs = missingDonorItems.map(p => p.antigen);
        if (missingDonorAgs.length > 0) {
          const firstPending = missingDonorItems.find(p => p.status === "pending");
          const phenoTarget = firstPending
            ? { tab: "investigation", scope: `pheno:${firstPending.antigen}`, rowType: "donor", cellId: unit.id, phase: "result", fallbackId: "phenotypeContainer" }
            : { tab: "investigation", id: "phenotypeContainer" };
          addIssue(issues, "WARNING", loc, `Donor phenotyping required for ${missingDonorAgs.join(", ")} (antigen-negative unit required).`, phenoTarget);
        }

        let compat = "Pending";
        const reasons = [], warnings = [];
        if (aboCheck.status === "compatible_non_identical") warnings.push(aboCheck.message);
        const xmCcStatus = CE.getCheckCellStatus(reactions);

        if (xmInvalid || phenoInvalidOrQcFail.length > 0 || phenoCcMissing.length > 0) {
          compat = "Invalid";
          if (aboCheck.status === "missing") warnings.push(aboCheck.message);
          if (isIsMethod && isIneligibleBlockers.length > 0) warnings.push("IS XM Ineligible — IAT Required");
          if (xmInvalid) reasons.push(xmCcStatus === "missing" ? "XM Check Cells Required" : isIsMethod ? "Invalid IS XM Grade" : "Invalid XM / Check Cells < 2+");
          if (phenoCcMissing.length > 0) reasons.push(`Phenotype CC required (${phenoCcMissing.map(p => p.antigen).join(", ")})`);
          if (phenoInvalidOrQcFail.length > 0) reasons.push(`Phenotype QC/CC invalid (${phenoInvalidOrQcFail.map(p => p.antigen).join(", ")})`);
        } else if (aboCheck.status === "abo_incompatible" || xmPos || phenoPosList.length > 0) {
          compat = "No";
          if (aboCheck.status === "missing") warnings.push(aboCheck.message);
          if (isIsMethod && isIneligibleBlockers.length > 0) warnings.push("IS XM Ineligible — IAT Required");
          if (aboCheck.status === "abo_incompatible") reasons.push("ABO Incompatible");
          if (xmPos) reasons.push(isIsMethod ? "IS XM Reactive" : "XM Reactive");
          if (phenoPosList.length > 0) {
            reasons.push(`Donor Ag+ (${phenoPosList.map(p => p.antigen).join(", ")})`);
            if (!isIsMethod && !hasXmEntry) warnings.push("Per SOP, also perform IAT XM even when donor is Ag+");
          }
        } else if (isIsMethod && isIneligibleBlockers.length > 0) {
          compat = "Invalid";
          reasons.push("IS XM Not Eligible — IAT Required");
          if (aboCheck.status === "missing") warnings.push(aboCheck.message);
        } else if (!xmNeg || phenoPendingList.length > 0 || aboCheck.status === "missing" || (isIsMethod && isPendingReasons.length > 0)) {
          compat = "Pending";
          if (aboCheck.status === "missing") {
            const mPt = !String(effectivePatientAboRh || "").trim(), mDn = !String(unit.aboRh || "").trim();
            reasons.push(mPt && mDn ? "Patient & Donor ABO/Rh required" : mPt ? "Patient ABO/Rh required" : "Donor ABO/Rh required");
          }
          if (isIsMethod && isPendingReasons.length > 0) reasons.push("Negative Screen required for IS XM");
          if (!xmNeg) reasons.push(isIsMethod ? "Awaiting IS XM reaction" : "Awaiting XM reactions");
          if (phenoPendingList.length > 0) reasons.push(`Pending phenotype: ${phenoPendingList.map(p => p.antigen).join(", ")}`);
        } else {
          compat = "Yes";
          if (isIsMethod) reasons.push("IS XM Negative (Compatible)");
          else {
            reasons.push(requiredAntigens.length > 0 ? "IAT XM Negative & Ag−" : "IAT XM Negative");
            if (historyOfIrregularAb && requiredAntigens.length === 0) {
              warnings.push("History of irregular Ab: confirm unit is Ag− for historical specificities");
            }
          }
        }
        return { unit, unitLabel, reactions, hasXmEntry, xmInvalid, xmPos, xmNeg, aboCheck, reqPhenos, compat, reasons, warnings };
      });
      return {
        method, methodType: methodInfo.type, methodCode: methodInfo.code, methodRef: methodInfo.ref, phases,
        historyOfIrregularAb, screenStatus, isEligible, isIneligibleBlockers, isPendingReasons, requiredAntigens, unitResults,
      };
    },

    /* Direct Antiglobulin Test (DAT) & Differential DAT Engine */
    hasAnyDatEntry(dat) {
      if (!dat || typeof dat !== "object") return false;
      const vals = [
        dat.poly?.imm, dat.poly?.fiveMin, dat.poly?.cc,
        dat.saline?.imm, dat.saline?.fiveMin,
        dat.igg?.imm, dat.igg?.cc,
        dat.c3?.imm, dat.c3?.fiveMin, dat.c3?.cc,
      ];
      return Boolean(dat.diffPerformed) || vals.some(v => !Config.NOT_TESTED_GRADES.has(lowTrim(v)));
    },
    evaluateDat(caseState, issues) {
      const d = caseState.dat || makeEmptyDat();
      const poly = d.poly || {}, sal = d.saline || {}, igg = d.igg || {}, c3 = d.c3 || {};
      const fieldErrors = {};
      const datTarget = (rowType, phase) => ({
        tab: "dat", scope: "dat", rowType,
        cellId: rowType === "poly" ? "POLY" : rowType === "saline" ? "SAL" : rowType === "igg" ? "IGG" : "C3",
        phase,
      });
      const parseField = (raw, key, loc, target) => {
        const s = CE.parseReactionStrength(raw);
        if (s === "invalid") {
          fieldErrors[key] = true;
          CE.validateReactionGrade(raw, loc, issues, target);
        }
        return s;
      };
      const isPos = s => s !== null && s !== "invalid" && s !== 0;

      const sPolyImm = parseField(poly.imm, "polyImm", "DAT Polyspecific [Immediate]", datTarget("poly", "imm"));
      const sPoly5 = parseField(poly.fiveMin, "polyFiveMin", "DAT Polyspecific [Five Minutes]", datTarget("poly", "fiveMin"));
      const sPolyCc = parseField(poly.cc, "polyCc", "DAT Polyspecific [Check Cells]", datTarget("poly", "cc"));
      const sSalImm = parseField(sal.imm, "salImm", "DAT Saline Control [Immediate]", datTarget("saline", "imm"));
      const sSal5 = parseField(sal.fiveMin, "salFiveMin", "DAT Saline Control [Five Minutes]", datTarget("saline", "fiveMin"));

      const sIggImm = parseField(igg.imm, "iggImm", "Differential DAT Anti-IgG [Immediate]", datTarget("igg", "imm"));
      const sIggCc = parseField(igg.cc, "iggCc", "Differential DAT Anti-IgG [Check Cells]", datTarget("igg", "cc"));
      const sC3Imm = parseField(c3.imm, "c3Imm", "Differential DAT Anti-C3 [Immediate]", datTarget("c3", "imm"));
      const sC35 = parseField(c3.fiveMin, "c3FiveMin", "Differential DAT Anti-C3 [Five Minutes]", datTarget("c3", "fiveMin"));
      const sC3Cc = parseField(c3.cc, "c3Cc", "Differential DAT Anti-C3 [Check Cells]", datTarget("c3", "cc"));

      const hasAnyPoly = [sPolyImm, sPoly5, sPolyCc, sSalImm, sSal5].some(s => s !== null);
      const hasAnyDiffEntry = [sIggImm, sIggCc, sC3Imm, sC35, sC3Cc].some(s => s !== null);
      const hasAnyEntry = hasAnyPoly || hasAnyDiffEntry || Boolean(d.diffPerformed);

      let polyStatus = "awaiting", polyNote = "Enter Immediate Poly & Saline Control";
      let salStatus = "awaiting", polyCcStatus = "not_required";
      let polyFiveMinNeeded = false, polyCcNeeded = false;
      let diffIndicated = false, salinePositive = false;

      if (hasAnyPoly) {
        if ([sPolyImm, sPoly5, sPolyCc, sSalImm, sSal5].includes("invalid")) {
          polyStatus = "invalid_grade"; polyNote = "Invalid reaction grade entered";
          if (sSalImm === "invalid" || sSal5 === "invalid") salStatus = "invalid";
        } else if (sPolyImm === null || sSalImm === null) {
          polyStatus = "incomplete";
          const missingImmTargets = [];
          if (sPolyImm === null) { fieldErrors.polyImm = true; missingImmTargets.push(datTarget("poly", "imm")); }
          if (sSalImm === null) { fieldErrors.salImm = true; salStatus = "incomplete"; missingImmTargets.push(datTarget("saline", "imm")); }
          polyNote = sPolyImm === null ? "Missing Polyspecific Immediate" : "Missing Saline Control Immediate";
          addIssue(issues, "ERROR", "DAT (Immediate)", "Both Polyspecific AHG and Saline Control Immediate results are required.",
            { ...missingImmTargets[0], extraTargets: missingImmTargets.slice(1) });
        } else if (isPos(sSalImm)) {
          salinePositive = true; salStatus = "positive"; polyStatus = "saline_positive";
          fieldErrors.salImm = true;
          polyNote = "Saline Control positive at Immediate — Unable to report";
          addIssue(issues, "ERROR", "DAT (Saline Control)",
            "Saline Control reacted positive at Immediate — confirm reagents and sample were added to the correct tubes. Repeat if error suspected; otherwise report DAT as 'Unable to report'. No additional testing required.",
            datTarget("saline", "imm"));
          if (sPolyCc !== null && CE.isPositiveReaction(poly.cc)) {
            addIssue(issues, "WARNING", "DAT (Check Cells)", "Check Cells are not required when Saline Control is positive.", datTarget("poly", "cc"));
          }
        } else if (isPos(sPolyImm)) {
          salStatus = "negative"; polyStatus = "positive_imm"; diffIndicated = true;
          polyNote = "Positive at Immediate (Saline Control 0) — Proceed to Differential DAT";
          if (sPoly5 !== null || sSal5 !== null) {
            addIssue(issues, "WARNING", "DAT (5-Minute RT)", "5-minute RT incubation is only performed when both Polyspecific AHG and Saline Control are negative at Immediate.",
              datTarget(sPoly5 !== null ? "poly" : "saline", "fiveMin"));
          }
          if (sPolyCc !== null && CE.isPositiveReaction(poly.cc)) {
            polyCcStatus = "unnecessary_positive";
            addIssue(issues, "WARNING", "DAT (Check Cells)", "Check Cells are not added to a positive Polyspecific AHG tube.", datTarget("poly", "cc"));
          }
        } else {
          // Both Poly and Saline Control are 0 at Immediate -> 5-minute RT incubation required for BOTH tubes
          polyFiveMinNeeded = true;
          if (sPoly5 === null && sSal5 === null) {
            polyStatus = "five_min_pending"; salStatus = "five_min_pending";
            fieldErrors.polyFiveMin = true; fieldErrors.salFiveMin = true;
            polyNote = "Incubate both Poly & Saline Control 5 min at RT";
            addIssue(issues, "ERROR", "DAT (5-Minute RT)",
              "Polyspecific AHG and Saline Control are negative (0) at Immediate — incubate BOTH tubes for 5 minutes at RT, re-read macroscopically & microscopically, and record in the Five Minutes column.",
              { ...datTarget("poly", "fiveMin"), extraTargets: [datTarget("saline", "fiveMin")] });
          } else if (sPoly5 === null || sSal5 === null) {
            polyStatus = "incomplete";
            if (sPoly5 === null) fieldErrors.polyFiveMin = true;
            if (sSal5 === null) { fieldErrors.salFiveMin = true; salStatus = "incomplete"; }
            polyNote = sPoly5 === null ? "Missing Poly 5-Minute result" : "Missing Saline Control 5-Minute result";
            addIssue(issues, "ERROR", "DAT (5-Minute RT)",
              "Saline Control must be incubated and read in parallel with Polyspecific AHG at 5 minutes.",
              datTarget(sPoly5 === null ? "poly" : "saline", "fiveMin"));
          } else if (isPos(sSal5)) {
            salinePositive = true; salStatus = "positive"; polyStatus = "saline_positive";
            fieldErrors.salFiveMin = true;
            polyNote = "Saline Control positive at 5 minutes — Unable to report";
            addIssue(issues, "ERROR", "DAT (Saline Control)",
              "Saline Control reacted positive at 5 minutes — confirm no procedural error (repeat if suspected); if no error suspected, report DAT as 'Unable to report'. No additional testing required.",
              datTarget("saline", "fiveMin"));
            if (sPolyCc !== null && CE.isPositiveReaction(poly.cc)) {
              addIssue(issues, "WARNING", "DAT (Check Cells)", "Check Cells are not required when Saline Control is positive.", datTarget("poly", "cc"));
            }
          } else if (isPos(sPoly5)) {
            salStatus = "negative"; polyStatus = "positive_5min"; diffIndicated = true;
            polyNote = "Positive at 5 minutes (Saline Control 0) — Proceed to Differential DAT";
            if (sPolyCc !== null && CE.isPositiveReaction(poly.cc)) {
              polyCcStatus = "unnecessary_positive";
              addIssue(issues, "WARNING", "DAT (Check Cells)", "Check Cells are not added to a positive Polyspecific AHG tube.", datTarget("poly", "cc"));
            }
          } else {
            // Both Poly and Saline Control still 0 at 5 minutes -> Check Cells required on negative Poly tube
            salStatus = "negative"; polyCcNeeded = true;
            if (sPolyCc === null) {
              polyCcStatus = "missing"; polyStatus = "cc_missing"; fieldErrors.polyCc = true;
              polyNote = "Add Check Cells to negative Poly tube (must be ≥ 2+)";
              addIssue(issues, "ERROR", "DAT (Check Cells)",
                "Add 1 drop of IgG-coated Check Cells to the negative Poly tube and record macroscopic result (must be ≥ 2+).",
                datTarget("poly", "cc"));
            } else if (!CE.isValidCheckCellGrade(poly.cc)) {
              polyCcStatus = "invalid_low"; polyStatus = "invalid_cc"; fieldErrors.polyCc = true;
              polyNote = "Poly Check Cells < 2+ — Invalid; repeat DAT testing";
              addIssue(issues, "ERROR", "DAT (Check Cells)",
                "Poly tube Check Cells are < 2+ — DAT results are invalid and testing must be repeated.",
                datTarget("poly", "cc"));
            } else {
              polyCcStatus = "valid"; polyStatus = "negative";
              polyNote = "Negative at Immediate & 5 min with valid Check Cells (≥ 2+)";
            }
          }
        }
      }

      const diffActive = Boolean(diffIndicated || d.diffPerformed || hasAnyDiffEntry);
      let iggStatus = "awaiting", iggCcStatus = "not_required", iggCcNeeded = false;
      let c3Status = "awaiting", c3FiveMinNeeded = false, c3CcStatus = "not_required", c3CcNeeded = false;

      if (diffActive) {
        if (salinePositive && hasAnyDiffEntry) {
          addIssue(issues, "WARNING", "Differential DAT", "Saline Control is positive — Differential DAT is not indicated unless testing is repeated.", { tab: "dat", selector: "[data-diff-dat-card]" });
        } else if (polyStatus === "negative" && hasAnyDiffEntry) {
          addIssue(issues, "WARNING", "Differential DAT", "Polyspecific DAT is Negative — Differential DAT is only indicated following a positive Polyspecific DAT.", { tab: "dat", selector: "[data-diff-dat-card]" });
        }

        if (!hasAnyDiffEntry && diffIndicated) {
          addIssue(issues, "WARNING", "Differential DAT",
            "Polyspecific DAT is positive — perform Differential DAT (monospecific Anti-IgG and Anti-C3) to determine final DAT interpretation.",
            datTarget("igg", "imm"));
        } else if (hasAnyDiffEntry || d.diffPerformed) {
          if (sIggImm === "invalid" || sIggCc === "invalid") {
            iggStatus = "invalid";
          } else if (sIggImm === null) {
            iggStatus = "awaiting";
            if (hasAnyDiffEntry) {
              fieldErrors.iggImm = true;
              addIssue(issues, "ERROR", "Differential DAT (Anti-IgG)", "Enter monospecific Anti-IgG Immediate result.", datTarget("igg", "imm"));
            }
          } else if (isPos(sIggImm)) {
            iggStatus = "positive";
            if (sIggCc !== null && CE.isPositiveReaction(igg.cc)) {
              iggCcStatus = "unnecessary_positive";
              addIssue(issues, "WARNING", "Differential DAT (Anti-IgG CC)", "Check Cells are not required on a positive Anti-IgG tube.", datTarget("igg", "cc"));
            }
          } else {
            // Anti-IgG is negative (0) -> Check Cells required (>= 2+)
            iggCcNeeded = true;
            if (sIggCc === null) {
              iggCcStatus = "missing"; iggStatus = "cc_missing"; fieldErrors.iggCc = true;
              addIssue(issues, "ERROR", "Differential DAT (Anti-IgG CC)",
                "Anti-IgG is negative (0) — add 1 drop of IgG-coated Check Cells to the Anti-IgG tube (must be ≥ 2+).",
                datTarget("igg", "cc"));
            } else if (!CE.isValidCheckCellGrade(igg.cc)) {
              iggCcStatus = "invalid_low"; iggStatus = "invalid_cc"; fieldErrors.iggCc = true;
              addIssue(issues, "ERROR", "Differential DAT (Anti-IgG CC)",
                "Anti-IgG Check Cells are < 2+ — repeat Differential DAT Anti-IgG testing.",
                datTarget("igg", "cc"));
            } else {
              iggCcStatus = "valid"; iggStatus = "negative";
            }
          }

          if (sC3Imm === "invalid" || sC35 === "invalid" || sC3Cc === "invalid") {
            c3Status = "invalid";
          } else if (sC3Imm === null) {
            c3Status = "awaiting";
            if (hasAnyDiffEntry) {
              fieldErrors.c3Imm = true;
              addIssue(issues, "ERROR", "Differential DAT (Anti-C3)", "Enter monospecific Anti-C3 Immediate result.", datTarget("c3", "imm"));
            }
          } else if (isPos(sC3Imm)) {
            c3Status = "positive_imm";
            if (sC35 !== null) {
              addIssue(issues, "WARNING", "Differential DAT (Anti-C3 5-Min)", "5-minute RT incubation for Anti-C3 is only required when Anti-C3 Immediate is negative (0).", datTarget("c3", "fiveMin"));
            }
            if (sC3Cc !== null && CE.isPositiveReaction(c3.cc)) {
              c3CcStatus = "unnecessary_positive";
              addIssue(issues, "WARNING", "Differential DAT (Anti-C3 CC)", "Check Cells are not required on a positive Anti-C3 tube.", datTarget("c3", "cc"));
            }
          } else {
            // Anti-C3 is negative (0) at Immediate -> 5-minute RT incubation required
            c3FiveMinNeeded = true;
            if (sC35 === null) {
              c3Status = "five_min_pending"; fieldErrors.c3FiveMin = true;
              addIssue(issues, "ERROR", "Differential DAT (Anti-C3 5-Min)",
                "Anti-C3 is negative (0) at Immediate — incubate the C3 tube for 5 minutes at RT, re-read macroscopically & microscopically, and record in the Five Minutes column.",
                datTarget("c3", "fiveMin"));
            } else if (isPos(sC35)) {
              c3Status = "positive_5min";
              if (sC3Cc !== null && CE.isPositiveReaction(c3.cc)) {
                c3CcStatus = "unnecessary_positive";
                addIssue(issues, "WARNING", "Differential DAT (Anti-C3 CC)", "Check Cells are not required on a positive Anti-C3 tube.", datTarget("c3", "cc"));
              }
            } else {
              // Anti-C3 still negative (0) at 5 minutes -> Check Cells required (>= 2+)
              c3CcNeeded = true;
              if (sC3Cc === null) {
                c3CcStatus = "missing"; c3Status = "cc_missing"; fieldErrors.c3Cc = true;
                addIssue(issues, "ERROR", "Differential DAT (Anti-C3 CC)",
                  "Anti-C3 is negative (0) at 5 minutes — add Check Cells to the negative C3 tube (must be ≥ 2+).",
                  datTarget("c3", "cc"));
              } else if (!CE.isValidCheckCellGrade(c3.cc)) {
                c3CcStatus = "invalid_low"; c3Status = "invalid_cc"; fieldErrors.c3Cc = true;
                addIssue(issues, "ERROR", "Differential DAT (Anti-C3 CC)",
                  "Anti-C3 Check Cells are < 2+ — repeat Differential DAT Anti-C3 testing.",
                  datTarget("c3", "cc"));
              } else {
                c3CcStatus = "valid"; c3Status = "negative";
              }
            }
          }
        }
      }

      const iggPos = iggStatus === "positive", iggNeg = iggStatus === "negative";
      const c3Pos = c3Status === "positive_imm" || c3Status === "positive_5min", c3Neg = c3Status === "negative";

      let overallStatus = "awaiting", interpretation = "Awaiting DAT Reactions", nextStep = "Enter Polyspecific AHG and Saline Control Immediate results.";
      if (!hasAnyEntry) {
        overallStatus = "awaiting";
      } else if (salinePositive) {
        overallStatus = "unable_to_report";
        interpretation = "Unable to report";
        nextStep = "Confirm reagents/sample were added to correct tubes. Repeat if error suspected; if no error suspected, report as 'Unable to report' (no additional testing required).";
      } else if (polyStatus === "invalid_grade" || polyStatus === "invalid_cc" || iggStatus === "invalid" || iggStatus === "invalid_cc" || c3Status === "invalid" || c3Status === "invalid_cc") {
        overallStatus = "invalid";
        interpretation = "Invalid — Repeat Testing";
        nextStep = polyStatus === "invalid_cc" ? "Poly Check Cells < 2+ — repeat DAT testing."
          : iggStatus === "invalid_cc" ? "Anti-IgG Check Cells < 2+ — repeat Differential DAT Anti-IgG testing."
          : c3Status === "invalid_cc" ? "Anti-C3 Check Cells < 2+ — repeat Differential DAT Anti-C3 testing."
          : "Correct invalid reaction grade(s) before interpreting.";
      } else if (polyStatus === "negative" && !hasAnyDiffEntry) {
        overallStatus = "negative";
        interpretation = "Negative";
        nextStep = "Polyspecific DAT negative (Immediate & 5 min, Saline Control 0, Check Cells ≥ 2+). Report DAT Interpretation as Negative.";
      } else if (diffActive && (diffIndicated || (!hasAnyPoly && hasAnyDiffEntry))) {
        if (iggPos && c3Neg) {
          overallStatus = "positive_igg"; interpretation = "Positive due to IgG";
          nextStep = "Monospecific Anti-IgG positive; Anti-C3 negative (Immediate & 5 min, CC ≥ 2+).";
        } else if (iggNeg && c3Pos) {
          overallStatus = "positive_c3"; interpretation = "Positive due to C3";
          nextStep = "Monospecific Anti-IgG negative (CC ≥ 2+); Anti-C3 positive.";
        } else if (iggPos && c3Pos) {
          overallStatus = "positive_both"; interpretation = "Positive due to IgG and C3";
          nextStep = "Both monospecific Anti-IgG and Anti-C3 are positive.";
        } else if (iggNeg && c3Neg) {
          overallStatus = "discrepancy"; interpretation = "Discrepancy — Poly Pos / Diff Neg";
          nextStep = "Polyspecific AHG was positive, but both Anti-IgG (CC ≥ 2+) and Anti-C3 (Imm & 5 min, CC ≥ 2+) are negative. Verify reagents and repeat testing.";
          if (diffIndicated) {
            addIssue(issues, "ERROR", "DAT Interpretation",
              "Polyspecific AHG was positive, but both monospecific Anti-IgG (CC ≥ 2+) and Anti-C3 (Immediate & 5 min, CC ≥ 2+) are negative — verify reagents/labeling and repeat testing.",
              { tab: "dat", selector: "[data-diff-dat-card]" });
          }
        } else {
          overallStatus = "pending";
          interpretation = diffIndicated ? "Positive Poly — Differential Pending" : "Differential DAT Incomplete";
          if (!hasAnyDiffEntry) nextStep = "Perform Differential DAT (monospecific Anti-IgG and Anti-C3) and enter Immediate results.";
          else if (iggStatus === "cc_missing") nextStep = "Add 1 drop of Check Cells to the negative Anti-IgG tube (must be ≥ 2+).";
          else if (c3Status === "five_min_pending") nextStep = "Incubate the negative Anti-C3 tube for 5 minutes at RT and record under Five Minutes.";
          else if (c3Status === "cc_missing") nextStep = "Add Check Cells to the negative Anti-C3 tube (must be ≥ 2+).";
          else nextStep = "Complete all required Differential DAT phases to finalize interpretation.";
        }
      } else if (polyStatus === "negative") {
        overallStatus = "negative";
        interpretation = "Negative";
        nextStep = "Polyspecific DAT negative with valid Check Cells (≥ 2+).";
      } else {
        overallStatus = "pending";
        interpretation = polyStatus === "five_min_pending" ? "5-Min RT Incubation Required"
          : polyStatus === "cc_missing" ? "Check Cells Required"
          : "DAT Incomplete";
        nextStep = polyNote;
      }

      return {
        hasAnyEntry, hasAnyPoly, hasAnyDiffEntry,
        polyStatus, polyNote, salStatus, salinePositive, polyCcStatus, polyFiveMinNeeded, polyCcNeeded,
        diffIndicated, diffActive, iggStatus, iggCcStatus, iggCcNeeded, c3Status, c3FiveMinNeeded, c3CcStatus, c3CcNeeded,
        overallStatus, interpretation, nextStep, fieldErrors,
      };
    },

    /* Validation Sub-Functions */
    validateReactionGrade(grade, location, issues, target = null) {
      const raw = String(grade ?? "").trim(), low = raw.toLowerCase();
      if (low === "o") addIssue(issues, "ERROR", location, `Reaction grade "${raw}" looks like letter O instead of digit 0.`, target);
      else if (!Config.VALID_REACTION_GRADES.has(low)) addIssue(issues, "ERROR", location, `Unrecognized reaction grade "${raw}". Use 0, Wk, M+, 1+, 2+, 3+, 4+, mf, H, or /.`, target);
    },
    validateRowCompletenessAndCheckCells(reactions, phases, location, issues, targetBase = null) {
      const missing = CE.getMissingRequiredPhases(reactions);
      if (missing.length > 0) {
        addIssue(issues, "ERROR", location, missing.length === 1 ? `${missing[0]} phase is required.` : `${missing.join(" and ")} phases are required.`,
          targetBase ? { ...targetBase, phase: missing[0], phases: missing } : null);
      }
      const ccStatus = CE.getCheckCellStatus(reactions);
      const ccPhase = phases.find(p => Config.NON_REACTION_PHASES.has(p.toLowerCase()));
      const ccTarget = targetBase && ccPhase ? { ...targetBase, phase: ccPhase } : targetBase;
      if (ccStatus === "missing") addIssue(issues, "ERROR", location, "Check Cells (CC) are required whenever AHG is negative; row is invalid until CC ≥ 2+ is entered.", ccTarget);
      else if (ccStatus === "invalid_low") {
        if (Config.VALID_REACTION_GRADES.has(lowTrim(reactions[ccPhase]))) {
          addIssue(issues, "ERROR", location, "Testing is not valid and needs to be repeated as check cells were not ≥ 2+.", ccTarget);
        }
      } else if (ccStatus === "unnecessary_positive") addIssue(issues, "WARNING", location, "Positive Check Cells recorded on an AHG-reactive cell.", ccTarget);
    },
    validateAntigenValue(val, location, issues, target = null) {
      const raw = String(val ?? "").trim(), low = raw.toLowerCase();
      if (low === "o") addIssue(issues, "ERROR", location, `Antigen value "${raw}" looks like letter O instead of digit 0.`, target);
      else if (/^=["']/.test(raw)) addIssue(issues, "ERROR", location, `Antigen value "${raw}" appears Excel-escaped; use bare values (+, +s, +w, 0, -, or /).`, target);
      else if (!Config.VALID_ANTIGEN_VALUES.has(low)) addIssue(issues, "ERROR", location, `Unrecognized antigen expression "${raw}". Use +, +s, +w, 0, -, or /.`, target);
    },
    validateAntigramData(cells, antigens, panelLabel, phases, isInitialPanel, issues, targetCtx = null) {
      const blockTarget = targetCtx?.containerId ? { tab: targetCtx.tab, id: targetCtx.containerId }
        : targetCtx?.blockSelector ? { tab: targetCtx.tab, selector: targetCtx.blockSelector } : null;
      if (!cells || cells.length === 0) { addIssue(issues, "ERROR", panelLabel, "Antigram contains no donor cells.", blockTarget); return; }
      const seenIds = new Set(), agSet = new Set(antigens || []);
      cells.forEach((cell, idx) => {
        const cid = String(cell.cellId || "").trim(), loc = `${panelLabel} Cell ${cid || "#" + (idx + 1)}`;
        const rowTarget = targetCtx && cid ? { tab: targetCtx.tab, scope: targetCtx.scope, rowType: "cell", cellId: cid, fallbackSelector: targetCtx.blockSelector } : blockTarget;
        if (!cid) addIssue(issues, "ERROR", loc, "Missing Cell ID.", blockTarget);
        else if (seenIds.has(cid)) addIssue(issues, "ERROR", loc, `Duplicate Cell ID "${cid}".`, rowTarget);
        else seenIds.add(cid);
        (antigens || []).forEach(ag => CE.validateAntigenValue(cell.antigens?.[ag], `${loc} [${ag}]`, issues, rowTarget));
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
          if (agSet.has(a1) && agSet.has(a2) && CE.normalizeAntigenVal(cell.antigens?.[a1]) === "0" && CE.normalizeAntigenVal(cell.antigens?.[a2]) === "0") {
            addIssue(issues, "WARNING", loc, `Both ${a1} and ${a2} are '0'. Confirm rare null donor and not a transcription error.`, rowTarget);
          }
        });
        if (phases && cell.reactions) {
          phases.forEach(p => CE.validateReactionGrade(cell.reactions[p], `${loc} [${p}]`, issues, rowTarget ? { ...rowTarget, phase: p } : null));
          CE.validateRowCompletenessAndCheckCells(cell.reactions, phases, loc, issues, rowTarget);
        }
      });
      (antigens || []).forEach(ag => {
        if (!Config.DOSAGE_DEPENDENT_ANTIGENS.has(ag) && !hasOwn(Config.DEFAULT_ANTIGEN_RULES, ag)) {
          addIssue(issues, "WARNING", `${panelLabel} [${ag}]`, `Custom antigen "${ag}" is not in the standard chart (defaults to 1-cell exclusion).`, blockTarget);
        }
        const partner = hasOwn(Config.ALLELIC_PAIRS, ag) ? Config.ALLELIC_PAIRS[ag] : null;
        if (partner && !agSet.has(partner)) addIssue(issues, "WARNING", `${panelLabel} [${ag}]`, `Antigen "${ag}" lacks allelic partner "${partner}"; homozygosity cannot be proven.`, blockTarget);
      });
      if (isInitialPanel && cells.length < 3) addIssue(issues, "WARNING", panelLabel, `Initial panel has only ${cells.length} cell(s); Rule of 3 cannot be met on this panel alone.`, blockTarget);
    },

    /* Core Investigation Stages */
    evaluateInitialPanelExclusions(initialCells, antigens, settings, panelLotNumber = "PANEL") {
      const states = {}, initialMarkings = {};
      antigens.forEach(ag => {
        states[ag] = {
          antigen: ag, ruleObj: CE.getEffectiveRule(ag, settings).rule,
          homoCells: [], heteroCells: [], followupHomoCells: [], followupHeteroCells: [], followupAllCells: [],
          seenDonorKeys: new Set(), duplicateDonorsSkipped: [], excluded: false, excludedOnSource: null, excludedByCells: [],
        };
      });
      initialCells.forEach(c => { initialMarkings[c.cellId] = {}; });
      antigens.forEach(ag => {
        const st = states[ag];
        for (const cell of initialCells) {
          if (!CE.isCellValidNegative(cell.reactions) || (settings.stopMarkingWhenExcluded && st.excluded)) continue;
          const mark = CE.determineZygosity(cell, ag);
          if (!mark) continue;
          const donorKey = CE.getDonorDedupKey(cell, panelLotNumber);
          if (!st.excluded && st.seenDonorKeys.has(donorKey)) {
            if (!st.duplicateDonorsSkipped.includes(cell.cellId)) st.duplicateDonorsSkipped.push(cell.cellId);
            continue;
          }
          initialMarkings[cell.cellId][ag] = mark;
          if (!st.excluded) {
            st.seenDonorKeys.add(donorKey);
            (mark === "X" ? st.homoCells : st.heteroCells).push(cell.cellId);
            if (CE.isAntigenExcluded(st)) {
              st.excluded = true; st.excludedOnSource = "Antibody Panel"; st.excludedByCells = [...st.homoCells, ...st.heteroCells];
            }
          }
        }
      });
      return { states, initialMarkings };
    },
    resolveActiveComboIndex(matchingCombos, selectedCombo, selectedComboIndex) {
      if (!Array.isArray(matchingCombos) || matchingCombos.length === 0) return 0;
      if (Array.isArray(selectedCombo) && selectedCombo.length > 0) {
        const selSet = new Set(selectedCombo);
        const exact = matchingCombos.findIndex(c => Utils.setsEqual(new Set(c), selSet));
        if (exact >= 0) return exact;
        const superset = matchingCombos.findIndex(c => { const s = new Set(c); for (const ag of selSet) if (!s.has(ag)) return false; return true; });
        if (superset >= 0) return superset;
        const subset = matchingCombos.findIndex(c => c.every(ag => selSet.has(ag)));
        if (subset >= 0) return subset;
      }
      return Number.isInteger(selectedComboIndex) && selectedComboIndex >= 0 && selectedComboIndex < matchingCombos.length ? selectedComboIndex : 0;
    },
    matchAntibodyPatterns(testedCells, antigens, initialStates, selectedCombo, selectedComboIndex) {
      const hasAnyTested = testedCells.length > 0;
      let posMask = 0n;
      const cellBits = new Array(testedCells.length), cellLabels = new Array(testedCells.length);
      for (let i = 0; i < testedCells.length; i++) {
        const bit = 1n << BigInt(i);
        cellBits[i] = bit; cellLabels[i] = testedCells[i].displayLabel || testedCells[i].cellId;
        if (CE.isCellPositive(testedCells[i].reactions)) posMask |= bit;
      }
      const circled = hasAnyTested ? antigens.filter(ag => CE.getTopExclusionSymbol(initialStates[ag]) === "O") : [];
      const lowFreqInitial = hasAnyTested ? antigens.filter(ag => CE.getTopExclusionSymbol(initialStates[ag]) === "■") : [];
      let suspected = [], matchingCombos = [], activeComboIndex = 0;
      const unexplainedPos = [];

      if (posMask !== 0n) {
        const agMasks = Object.create(null);
        for (const ag of [...circled, ...lowFreqInitial]) {
          let mask = 0n;
          for (let i = 0; i < testedCells.length; i++) if (CE.normalizeAntigenVal(testedCells[i].antigens?.[ag]) === "+") mask |= cellBits[i];
          agMasks[ag] = mask;
        }
        const exactSingles = circled.filter(ag => agMasks[ag] === posMask);
        if (exactSingles.length > 0) {
          if (exactSingles.length === 1) suspected = exactSingles;
          else {
            matchingCombos = exactSingles.map(ag => [ag]);
            activeComboIndex = CE.resolveActiveComboIndex(matchingCombos, selectedCombo, selectedComboIndex);
            suspected = matchingCombos[activeComboIndex];
          }
        } else {
          const notPosMask = ~posMask, tier2Ags = [], tier2Masks = [];
          for (const ag of circled) {
            const m = agMasks[ag];
            if (m !== 0n && (m & notPosMask) === 0n) { tier2Ags.push(ag); tier2Masks.push(m); }
          }
          const n = tier2Ags.length;
          for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
            if ((tier2Masks[i] | tier2Masks[j]) === posMask && tier2Masks[i] !== posMask && tier2Masks[j] !== posMask) matchingCombos.push([tier2Ags[i], tier2Ags[j]]);
          }
          if (matchingCombos.length === 0 && n >= 3) {
            for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
              const mij = tier2Masks[i] | tier2Masks[j];
              if (mij === tier2Masks[i] || mij === tier2Masks[j]) continue;
              for (let k = j + 1; k < n; k++) {
                const mk = tier2Masks[k];
                if ((mij | mk) === posMask && mij !== posMask && (tier2Masks[i] | mk) !== posMask && (tier2Masks[j] | mk) !== posMask) {
                  matchingCombos.push([tier2Ags[i], tier2Ags[j], tier2Ags[k]]);
                }
              }
            }
          }
          if (matchingCombos.length > 0) {
            activeComboIndex = CE.resolveActiveComboIndex(matchingCombos, selectedCombo, selectedComboIndex);
            suspected = matchingCombos[activeComboIndex];
          } else {
            const lfExact = lowFreqInitial.filter(ag => agMasks[ag] === posMask);
            if (lfExact.length > 0) suspected = lfExact;
            else {
              const scored = circled.map(ag => ({ ag, overlap: Utils.popcountBigInt(agMasks[ag] & posMask), extraNeg: Utils.popcountBigInt(agMasks[ag] & notPosMask) })).filter(s => s.overlap > 0);
              if (scored.length > 0) {
                scored.sort((a, b) => (b.overlap - a.overlap) || (a.extraNeg - b.extraNeg));
                suspected = scored.filter(s => s.overlap === scored[0].overlap && s.extraNeg === scored[0].extraNeg).map(s => s.ag);
              }
            }
          }
        }
        const explainedMask = suspected.reduce((acc, ag) => acc | (agMasks[ag] || 0n), 0n);
        const unexplainedMask = posMask & ~explainedMask;
        if (unexplainedMask !== 0n) for (let i = 0; i < testedCells.length; i++) if ((unexplainedMask & cellBits[i]) !== 0n) unexplainedPos.push(cellLabels[i]);
      }
      return { hasAnyTested, circled, lowFreqInitial, suspected, matchingCombos, activeComboIndex, unexplainedPos };
    },
    recordRo3Cell(r, cell, ag, others, label, donorKey, isFollowup, addedPos, addedNeg) {
      const expr = CE.normalizeAntigenVal(cell.antigens?.[ag]);
      if ((!isFollowup || r.allPos.length < 3) && CE.isCellValidPositive(cell.reactions) && expr === "+") {
        if (others.length === 0 || others.every(o => CE.normalizeAntigenVal(cell.antigens?.[o]) === "0")) {
          if (r.posDonorKeys.has(donorKey)) r.duplicateDonorsSkipped.push(label);
          else { r.posDonorKeys.add(donorKey); (isFollowup ? r.followupPosCells : r.posCells).push(label); if (addedPos) addedPos.push(label); }
        }
      } else if ((!isFollowup || r.allNeg.length < 3) && CE.isCellValidNegative(cell.reactions) && expr === "0") {
        if (r.negDonorKeys.has(donorKey)) r.duplicateDonorsSkipped.push(label);
        else { r.negDonorKeys.add(donorKey); (isFollowup ? r.followupNegCells : r.negCells).push(label); if (addedNeg) addedNeg.push(label); }
      }
    },
    initializeRuleOf3(initialCells, panelLotNumber, suspected) {
      const ro3 = {};
      suspected.forEach(ag => {
        const others = suspected.filter(o => o !== ag);
        const r = {
          posCells: [], negCells: [], followupPosCells: [], followupNegCells: [],
          posDonorKeys: new Set(), negDonorKeys: new Set(), duplicateDonorsSkipped: [],
          get allPos() { return [...this.posCells, ...this.followupPosCells]; },
          get allNeg() { return [...this.negCells, ...this.followupNegCells]; },
          get met() { return this.allPos.length >= 3 && this.allNeg.length >= 3; },
        };
        initialCells.forEach(c => CE.recordRo3Cell(r, c, ag, others, c.cellId, CE.getDonorDedupKey(c, panelLotNumber), false));
        ro3[ag] = r;
      });
      return ro3;
    },
    evaluateFollowupExclusionsAndRo3(blockMeta, blockCells, antigens, states, ro3, suspected, followupTracking, settings) {
      const suspectedSet = new Set(suspected);
      const newlyRuledOut = {}, partialContributed = {}, duplicateExclusionDonors = {}, ro3Additions = {}, markings = {};
      const contradictions = [], unexplainedPos = [];
      blockCells.forEach(c => { markings[c.cellId] = {}; });

      antigens.forEach(ag => {
        const st = states[ag];
        if (!st || (settings.stopMarkingWhenExcluded && st.excluded)) return;
        if (!(st.seenDonorKeys instanceof Set)) st.seenDonorKeys = new Set();
        if (!Array.isArray(st.duplicateDonorsSkipped)) st.duplicateDonorsSkipped = [];
        for (const c of blockCells) {
          if (!CE.isCellValidNegative(c.reactions)) continue;
          const mark = CE.determineZygosity(c, ag);
          if (!mark) continue;
          const lbl = `${blockMeta.lotNumber}-${c.cellId}`;
          if (suspectedSet.has(ag)) {
            markings[c.cellId][ag] = mark;
            contradictions.push({ antigen: ag, cellLabel: lbl, zygosity: mark });
            followupTracking[ag] = { cells: [...(followupTracking[ag]?.cells || []), lbl], complete: false, conflict: true };
            continue;
          }
          if (settings.stopMarkingWhenExcluded && st.excluded) break;
          const donorKey = CE.getDonorDedupKey(c, blockMeta.lotNumber);
          if (!st.excluded && st.seenDonorKeys.has(donorKey)) {
            if (!st.duplicateDonorsSkipped.includes(lbl)) st.duplicateDonorsSkipped.push(lbl);
            (duplicateExclusionDonors[ag] ||= []);
            if (!duplicateExclusionDonors[ag].includes(lbl)) duplicateExclusionDonors[ag].push(lbl);
            continue;
          }
          markings[c.cellId][ag] = mark;
          if (!st.excluded) {
            st.seenDonorKeys.add(donorKey);
            if (mark === "X") { st.homoCells.push(lbl); st.followupHomoCells.push(lbl); }
            else { st.heteroCells.push(lbl); st.followupHeteroCells.push(lbl); }
            st.followupAllCells.push(lbl);
            if (CE.isAntigenExcluded(st)) {
              st.excluded = true; st.excludedOnSource = `${blockMeta.name} (${blockMeta.lotNumber})`;
              const usedCells = CE.getQualifyingFollowupCells(st);
              st.excludedByCells = usedCells; newlyRuledOut[ag] = usedCells;
              followupTracking[ag] = { cells: usedCells, complete: true, conflict: false };
            } else {
              const partialCells = CE.getQualifyingFollowupCells(st);
              if (partialCells.length > 0 && CE.doesMarkAdvanceRule(st.ruleObj, mark)) {
                followupTracking[ag] = { cells: partialCells, complete: false, conflict: false };
                (partialContributed[ag] ||= []).push(lbl);
              }
            }
          }
        }
        if (newlyRuledOut[ag]) delete partialContributed[ag];
      });

      if (suspected.length > 0) {
        blockCells.forEach(c => {
          if (CE.isCellValidPositive(c.reactions) && !suspected.some(ag => CE.normalizeAntigenVal(c.antigens?.[ag]) === "+")) {
            unexplainedPos.push(`${blockMeta.lotNumber}-${c.cellId}`);
          }
        });
      }

      suspected.forEach(ag => {
        const r = ro3[ag];
        if (!r || r.met) return;
        const others = suspected.filter(o => o !== ag), addedPos = [], addedNeg = [];
        blockCells.forEach(c => CE.recordRo3Cell(r, c, ag, others, `${blockMeta.lotNumber}-${c.cellId}`, CE.getDonorDedupKey(c, blockMeta.lotNumber), true, addedPos, addedNeg));
        if (addedPos.length > 0 || addedNeg.length > 0) ro3Additions[ag] = { pos: addedPos, neg: addedNeg };
      });
      return { newlyRuledOut, partialContributed, duplicateExclusionDonors, ro3Additions, contradictions, unexplainedPos, markings };
    },
    runInvestigation(caseState, library, settings) {
      const issues = [], pt = caseState.patient;
      const isDonorSpec = pt.specimenType === "donor";
      const demoFieldErrors = {};

      // Demographic format & chronological integrity errors (always validated immediately)
      if (!isDonorSpec && pt.tsNumber.trim() && !/^\d+$/.test(pt.tsNumber.trim())) {
        const msg = "TS# must contain digits only (e.g., 156).";
        demoFieldErrors.ptTs = msg;
        addIssue(issues, "ERROR", "Documentation", msg, { tab: "type-screen", id: "ptTs" });
      }
      if (pt.collectionDate && pt.testingDate && pt.collectionDate > pt.testingDate) {
        const msg = `Specimen collection date (${pt.collectionDate}) is later than testing date (${pt.testingDate}).`;
        demoFieldErrors.ptTestDate = msg;
        addIssue(issues, "ERROR", "Documentation", msg, { tab: "type-screen", id: "ptTestDate" });
      }

      // Track documentation completeness separately from clinical/data-integrity warnings
      const missingDocFields = [
        ...(!isDonorSpec && !pt.name.trim() ? [{ fieldId: "ptName", label: "Patient Name", message: "Patient name is not entered." }] : []),
        ...(!isDonorSpec && !pt.mrn.trim() ? [{ fieldId: "ptMrn", label: "MRN", message: "Patient MRN is not entered." }] : []),
        ...(!pt.tsNumber.trim() ? [{ fieldId: "ptTs", label: isDonorSpec ? "Donor Unit #" : "TS#", message: isDonorSpec ? "Donor Unit # is not entered." : "TS# is not entered." }] : []),
        ...(!pt.collectionDate ? [{ fieldId: "ptCollDate", label: "Collection Date", message: "Specimen collection date is not entered." }] : []),
        ...(!pt.testingDate ? [{ fieldId: "ptTestDate", label: "Testing Date", message: "Testing date is not entered." }] : []),
        ...(!pt.techInitials.trim() ? [{ fieldId: "ptTech", label: "Tech Initials", message: "Tech initials are not entered." }] : []),
      ];
      const totalDocFields = isDonorSpec ? 4 : 6;
      const documentation = {
        total: totalDocFields,
        completed: totalDocFields - missingDocFields.length,
        missing: missingDocFields,
      };
      const hasAnyDemoInput = Boolean(
        [pt.name, pt.mrn, pt.dob, pt.tsNumber, pt.collectionDate, pt.testingDate, pt.techInitials].some(v => String(v || "").trim()) ||
        pt.transfusedLast3Mo || (pt.specimenType && pt.specimenType !== "adult")
      );

      const aboRhResult = CE.evaluateAboRhTyping(caseState, issues);

      const checkLotConcExp = (conc, reqConc, expDate, concLoc, concMsg, expLoc, target = null, checkExpiry = true) => {
        if (conc !== reqConc) addIssue(issues, "ERROR", concLoc, concMsg, target);
        if (checkExpiry && Utils.isExpiredDate(expDate)) {
          addIssue(issues, "ERROR", expLoc, `Reagent lot expired on ${expDate}. Expired reagents must not be used for routine clinical testing.`, target);
        }
      };
      const mapReactions = (cells, phases, getStored) => cells.map(c => {
        const stored = getStored(c) || {};
        return { ...c, reactions: Object.fromEntries(phases.map(p => [p, stored[p] ?? ""])) };
      });

      const screenPhases = Config.METHOD_PHASES[caseState.screenMethod] || ["GEL"];
      const screenReqConc = Utils.getRequiredConcentration(caseState.screenMethod);
      const screenLot = library.find(l => l.id === caseState.screenLotId) || null;
      const hasAnyScreenRaw = Object.values(caseState.screenReactions || {}).some(CE.hasAnyRowEntry);
      let screenCells = [], screenStatus = "awaiting";
      if (caseState.missingLotNotices?.screen) addIssue(issues, "ERROR", "Screen Lot Missing", caseState.missingLotNotices.screen, { tab: "type-screen", id: "screenLotSelect" });
      if (screenLot) {
        checkLotConcExp(screenLot.concentration, screenReqConc, screenLot.expDate, "Screen Concentration",
          `Screen method ${caseState.screenMethod} requires ${screenReqConc} cells, but lot ${screenLot.lotNumber} is ${screenLot.concentration}.`,
          `Screen Lot ${screenLot.lotNumber}`, { tab: "type-screen", id: "screenLotSelect" },
          hasAnyScreenRaw || Boolean(caseState.screenLotUserSelected));
        screenCells = mapReactions(screenLot.cells, screenPhases, c => caseState.screenReactions[c.cellId]);
        CE.validateAntigramData(screenCells, screenLot.antigens, `Antibody Screen (${screenLot.lotNumber})`, screenPhases, false, issues,
          { tab: "type-screen", scope: "screen", containerId: "screenWorksheetContainer" });
        const validScreen = screenCells.filter(c => CE.hasAnyRowEntry(c.reactions) && !CE.isRowInvalid(c.reactions));
        const anyInvalidScreen = screenCells.some(c => CE.isRowInvalid(c.reactions));
        if (validScreen.some(c => CE.isCellPositive(c.reactions))) screenStatus = "positive";
        else if (anyInvalidScreen) screenStatus = "invalid";
        else if (validScreen.length > 0 && validScreen.length < screenCells.length) {
          screenStatus = "incomplete";
          const firstMissingCell = screenCells.find(c => !CE.hasAnyRowEntry(c.reactions));
          addIssue(issues, "WARNING", "Antibody Screen", `Only ${validScreen.length} of ${screenCells.length} screening cells entered — complete all screening cells before interpreting as Negative.`,
            firstMissingCell ? { tab: "type-screen", scope: "screen", rowType: "cell", cellId: firstMissingCell.cellId, phase: screenPhases[0] } : { tab: "type-screen", id: "screenWorksheetContainer" });
        } else if (validScreen.length > 0) screenStatus = "negative";
      }

      const panelPhases = Config.METHOD_PHASES[caseState.panelMethod] || ["GEL"];
      const panelReqConc = Utils.getRequiredConcentration(caseState.panelMethod);
      const panelLot = library.find(l => l.id === caseState.panelLotId) || null;
      const acReactions = Object.fromEntries(panelPhases.map(p => [p, caseState.panelAutocontrol?.[p] ?? ""]));
      const hasAnyPanelRaw = Object.values(caseState.panelReactions || {}).some(CE.hasAnyRowEntry) || CE.hasAnyRowEntry(acReactions);
      const investigationIndicated = screenStatus === "positive";
      const acTargetBase = { tab: "investigation", scope: "panel", rowType: "autocontrol", cellId: "AC" };
      panelPhases.forEach(p => CE.validateReactionGrade(acReactions[p], `Autocontrol [${p}]`, issues, { ...acTargetBase, phase: p }));
      if (!CE.hasAnyRowEntry(acReactions)) {
        if (investigationIndicated || hasAnyPanelRaw) addIssue(issues, "WARNING", "Autocontrol", "Autocontrol reaction is not entered.", { ...acTargetBase, phase: panelPhases[0] });
      } else CE.validateRowCompletenessAndCheckCells(acReactions, panelPhases, "Autocontrol", issues, acTargetBase);
      if (caseState.missingLotNotices?.panel) addIssue(issues, "ERROR", "Panel Lot Missing", caseState.missingLotNotices.panel, { tab: "investigation", id: "panelLotSelect" });

      const buildTestingSummary = (xmRes, datRes, scCount, phenoKeys) => {
        const testedSections = [];
        if (aboRhResult.hasAnyEntry) testedSections.push("ABO/Rh");
        if (hasAnyScreenRaw) testedSections.push("Antibody Screen");
        if (hasAnyPanelRaw) testedSections.push("Antibody Panel");
        if (scCount > 0) testedSections.push("Selected Cells");
        if (phenoKeys.length > 0) testedSections.push("Phenotyping");
        if ((xmRes?.unitResults?.length || 0) > 0 || Boolean(xmRes?.historyOfIrregularAb)) testedSections.push("Crossmatch");
        if (datRes?.hasAnyEntry) testedSections.push("DAT");
        const hasAnyTestingEntry = testedSections.length > 0;
        const errCnt = issues.filter(i => i.severity === "ERROR").length;
        const warnCnt = issues.filter(i => i.severity === "WARNING").length;
        const validationState = errCnt > 0 ? "errors" : warnCnt > 0 ? "warnings" : hasAnyTestingEntry ? "passed" : hasAnyDemoInput ? "no_tests" : "awaiting";
        return { testedSections, hasAnyTestingEntry, validationState };
      };

      const emptyFollowup = () => ({ newlyRuledOut: {}, partialContributed: {}, duplicateExclusionDonors: {}, ro3Additions: {}, contradictions: [], unexplainedPos: [], markings: {} });
      if (!panelLot) {
        if (investigationIndicated) addIssue(issues, "WARNING", "Antibody Panel", `No ${panelReqConc} Panel lot selected for ${caseState.panelMethod}.`, { tab: "investigation", id: "panelLotSelect" });
        const crossmatchResult = CE.evaluateCrossmatch(caseState, [], {}, issues, aboRhResult.effectiveAboRh, screenStatus);
        const datResult = CE.evaluateDat(caseState, issues);
        const phenoDisplayAntigens = Object.keys(caseState.phenotyping || {});
        const testSummary = buildTestingSummary(crossmatchResult, datResult, (caseState.selectedCells || []).length, phenoDisplayAntigens);
        return {
          aboRhResult, investigationIndicated,
          screenLot, screenPhases, screenCells, screenStatus, screenFollowup: emptyFollowup(),
          panelLot: null, panelPhases, acReactions, antigens: [...Config.STANDARD_ANTIGENS],
          initialCells: [], states: {}, initialStates: {}, initialMarkings: {}, followupTracking: {},
          suspected: [], matchingCombos: [], activeComboIndex: 0, initialCros: [], remainingCros: [], phenoExcludedCros: [],
          lowFreq: [], unexplainedPos: [], contradictions: [], ro3: {}, selectedCellResults: [],
          phenoDisplayAntigens, phenoResults: {},
          crossmatchResult, datResult,
          hasAnyTested: false, documentation, demoFieldErrors, hasAnyDemoInput, ...testSummary, issues,
        };
      }

      if (investigationIndicated || hasAnyPanelRaw || Boolean(caseState.panelLotUserSelected)) {
        checkLotConcExp(panelLot.concentration, panelReqConc, panelLot.expDate, "Panel Concentration",
          `Panel method ${caseState.panelMethod} requires ${panelReqConc} cells, but lot ${panelLot.lotNumber} is ${panelLot.concentration}.`,
          `Panel Lot ${panelLot.lotNumber}`, { tab: "investigation", id: "panelLotSelect" });
      }
      const antigens = [...panelLot.antigens];
      const initialCells = mapReactions(panelLot.cells, panelPhases, c => caseState.panelReactions[c.cellId]);
      CE.validateAntigramData(initialCells, antigens, `Antibody Panel (${panelLot.lotNumber})`, panelPhases, true, issues,
        { tab: "investigation", scope: "panel", containerId: "initialAntigramContainer" });

      const { states, initialMarkings } = CE.evaluateInitialPanelExclusions(initialCells, antigens, settings, panelLot.lotNumber);
      const initialStates = Utils.deepClone(states);

      const preparedSelectedBlocks = caseState.selectedCells.map(sc => {
        const scMethod = Config.METHOD_PHASES[sc.method] ? sc.method : "GEL IAT";
        const scPhases = Config.METHOD_PHASES[scMethod], scReqConc = Utils.getRequiredConcentration(scMethod);
        const scConc = sc.concentration;
        const matched = library.find(l => (sc.lotId && l.id === sc.lotId) || (sc.lotNumber && l.lotNumber === sc.lotNumber && l.type === "Selected Cells"));
        const scExpDate = String(sc.expDate || matched?.expDate || "").trim();
        checkLotConcExp(scConc, scReqConc, scExpDate, `Selected Cells (${sc.lotNumber})`,
          `${scMethod} requires ${scReqConc} cells, but lot ${sc.lotNumber} is ${scConc}.`, `Selected Cells Lot ${sc.lotNumber}`,
          { tab: "investigation", selector: `[data-sc-id="${sc.id}"]` });
        const scCells = mapReactions(sc.cells, scPhases, c => c.reactions);
        CE.validateAntigramData(scCells, antigens, `${sc.name} (${sc.lotNumber})`, scPhases, false, issues,
          { tab: "investigation", scope: sc.id, blockSelector: `[data-sc-id="${sc.id}"]` });
        return { block: sc, method: scMethod, phases: scPhases, expDate: scExpDate, cells: scCells };
      });

      const toValidTested = (cells, mkKey, mkLabel) => cells
        .filter(c => CE.hasAnyRowEntry(c.reactions) && !CE.isRowInvalid(c.reactions))
        .map(c => ({ ...c, matchKey: mkKey(c), displayLabel: mkLabel(c) }));
      const initialTestedCells = toValidTested(initialCells, c => `panel:${c.cellId}`, c => c.cellId);
      const hasAnyTested = initialTestedCells.length > 0;
      if (hasAnyTested && screenStatus === "negative") {
        addIssue(issues, "WARNING", "Antibody Investigation", "Antibody Panel reactions are entered while the Antibody Screen is Negative — verify clinical indication for investigation.",
          { tab: "type-screen", selector: "[data-screen-ws-table]", fallbackId: "screenWorksheetContainer" });
      } else if (hasAnyTested && screenStatus === "invalid") {
        addIssue(issues, "WARNING", "Antibody Investigation", "Antibody Panel reactions are entered while the Antibody Screen is Invalid — repeat/resolve the Antibody Screen in Type & Screen.",
          { tab: "type-screen", selector: "[data-screen-ws-table]", fallbackId: "screenWorksheetContainer" });
      }
      const initialPattern = CE.matchAntibodyPatterns(initialTestedCells, antigens, initialStates, caseState.selectedCombo, caseState.selectedComboIndex || 0);

      const pooledTestedCells = [...initialTestedCells];
      if (hasAnyTested && screenLot && screenCells.length > 0) {
        pooledTestedCells.push(...toValidTested(screenCells, c => `screen:${c.cellId}`, c => `${screenLot.lotNumber}-${c.cellId}`));
      }
      if (hasAnyTested) {
        preparedSelectedBlocks.forEach(ps => pooledTestedCells.push(...toValidTested(ps.cells, c => `sc:${ps.block.id}:${c.cellId}`, c => `${ps.block.lotNumber}-${c.cellId}`)));
      }

      const pooledPattern = hasAnyTested ? CE.matchAntibodyPatterns(pooledTestedCells, antigens, initialStates, caseState.selectedCombo, caseState.selectedComboIndex || 0) : initialPattern;
      const { circled, lowFreqInitial, suspected, matchingCombos, activeComboIndex } = pooledPattern;
      const unexplainedPos = [...pooledPattern.unexplainedPos];

      let initialSuspected = initialPattern.suspected;
      if (initialPattern.matchingCombos.length > 1 && !caseState.selectedCombo && suspected.length > 0) {
        initialSuspected = initialPattern.matchingCombos[CE.resolveActiveComboIndex(initialPattern.matchingCombos, suspected, activeComboIndex)] || initialPattern.suspected;
      }
      const initialCros = hasAnyTested ? circled.filter(ag => !initialSuspected.includes(ag)) : [];
      const lowFreq = hasAnyTested ? lowFreqInitial.filter(ag => !suspected.includes(ag)) : [];

      const ro3 = CE.initializeRuleOf3(initialCells, panelLot.lotNumber, suspected);
      const followupTracking = {}, contradictions = [];
      let screenFollowup = emptyFollowup();
      if (hasAnyTested && screenLot && screenCells.length > 0) {
        screenFollowup = CE.evaluateFollowupExclusionsAndRo3(screenLot, screenCells, antigens, states, ro3, suspected, followupTracking, settings);
        contradictions.push(...screenFollowup.contradictions.map(c => ({ ...c, sourceType: "screen" })));
      }
      const selectedCellResults = preparedSelectedBlocks.map(ps => {
        const ev = hasAnyTested ? CE.evaluateFollowupExclusionsAndRo3(ps.block, ps.cells, antigens, states, ro3, suspected, followupTracking, settings) : emptyFollowup();
        contradictions.push(...ev.contradictions.map(c => ({ ...c, sourceType: "sc", scId: ps.block.id })));
        return { id: ps.block.id, block: ps.block, method: ps.method, phases: ps.phases, expDate: ps.expDate, cells: ps.cells, ...ev };
      });

      const skippedDupLabels = new Set();
      antigens.forEach(ag => (states[ag]?.duplicateDonorsSkipped || []).forEach(lbl => skippedDupLabels.add(lbl)));
      if (skippedDupLabels.size > 0) {
        addIssue(issues, "WARNING", "Exclusion Donor Deduplication", `Duplicate donor cell(s) (${[...skippedDupLabels].join(", ")}) were not double-counted toward antibody exclusions.`,
          { tab: "investigation", id: "initialAntigramContainer" });
      }
      contradictions.forEach(con => {
        const cid = String(con.cellLabel || "").split("-").pop();
        const conTarget = con.sourceType === "screen"
          ? { tab: "type-screen", scope: "screen", rowType: "cell", cellId: cid, fallbackId: "screenWorksheetContainer" }
          : con.scId ? { tab: "investigation", scope: con.scId, rowType: "cell", cellId: cid, fallbackSelector: `[data-sc-id="${con.scId}"]` }
          : { tab: "investigation", id: "resultsSummaryGrid" };
        addIssue(issues, "ERROR", `Clinical Discrepancy (${con.cellLabel})`,
          `Follow-up cell ${con.cellLabel} is ${con.antigen}+ (${con.zygosity}) but reacted negative, contradicting suspected Anti-${con.antigen} (evaluate dosage or alternate antibody specificity).`, conTarget);
      });

      const suspectedSet = new Set(suspected);
      const hasValidNegTested = pooledTestedCells.some(c => !CE.isCellPositive(c.reactions));
      const dismissedSet = new Set(caseState.phenoDismissed || []);
      const phenoDisplayAntigens = [...new Set([...(hasValidNegTested ? suspected.filter(ag => !dismissedSet.has(ag)) : []), ...Object.keys(caseState.phenotyping || {})])];
      const prePhenoCroSet = new Set(hasAnyTested ? circled.filter(ag => !states[ag].excluded && !suspectedSet.has(ag)) : []);
      const phenoResults = Object.fromEntries(phenoDisplayAntigens.map(ag => [
        ag, CE.evaluatePhenotypeCard(ag, caseState.phenotyping?.[ag], caseState, library, suspectedSet.has(ag), issues, prePhenoCroSet.has(ag)),
      ]));

      const phenoExcludedCros = [];
      if (hasAnyTested) {
        circled.forEach(ag => {
          if (!suspectedSet.has(ag) && !states[ag].excluded && phenoResults[ag]?.patientStatus === "pos") {
            states[ag].excluded = true; states[ag].excludedOnSource = "Patient Phenotype"; states[ag].excludedByCells = ["Pt Ag+"];
            followupTracking[ag] = { cells: ["Pt Ag+"], complete: true, conflict: false };
            phenoExcludedCros.push(ag);
          }
        });
      }
      const remainingCros = hasAnyTested ? circled.filter(ag => !states[ag].excluded && !suspectedSet.has(ag)) : [];
      const crossmatchResult = CE.evaluateCrossmatch(caseState, [...suspected, ...remainingCros], phenoResults, issues, aboRhResult.effectiveAboRh, screenStatus);
      const datResult = CE.evaluateDat(caseState, issues);
      const testSummary = buildTestingSummary(crossmatchResult, datResult, selectedCellResults.length, phenoDisplayAntigens);

      return {
        aboRhResult, investigationIndicated,
        screenLot, screenPhases, screenCells, screenStatus, screenFollowup, panelLot, panelPhases, acReactions, antigens,
        initialCells, states, initialStates, initialMarkings, followupTracking, suspected, matchingCombos, activeComboIndex,
        initialCros, remainingCros, phenoExcludedCros, lowFreq, unexplainedPos, contradictions, ro3, selectedCellResults,
        phenoDisplayAntigens, phenoResults, crossmatchResult, datResult,
        hasAnyTested, documentation, demoFieldErrors, hasAnyDemoInput, ...testSummary, issues,
      };
    },
  };
  const CE = ClinicalEngine;

  Object.assign(TM, { ClinicalEngine, CE });
})(window.TM = window.TM || {});
