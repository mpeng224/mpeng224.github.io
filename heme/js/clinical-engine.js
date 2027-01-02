(function (Heme) {
  "use strict";

  const { hasOwn, isPlainObj, addIssue, Config, Utils } = Heme;
  const num = Utils.toNumOrNull;
  const roundTo = Utils.roundTo;

  const SETTING_MINS = {
    nrbcCorrectionThreshold: 1,
    critInrHigh: 1.5,
    ptMnpt: 5,
    ptIsi: 0.5,
    ptUln: 5,
    apttUln: 15,
    wbcFieldFactor: 0.01,
    pltFieldFactor: 0.01,
    hemoQcPct: 0.01,
    rosnerCorrectMax: 1,
    rosnerInhibitorMin: 2,
  };

  const SETTING_MAX = {
    critInrHigh: 15,
    ptMnpt: 30,
    ptIsi: 3.0,
    ptUln: 30,
    apttUln: 60,
    pbfEstimateTolPct: 100,
    hemoQcPct: 50,
    rosnerCorrectMax: 50,
    rosnerInhibitorMin: 80,
  };

  const getSetting = (settings, key) => {
    const def = Config.buildDefaultSettings();
    const raw = isPlainObj(settings) ? settings[key] : undefined;
    if (key === "poikGradingStandard") return raw === "icsh" ? "icsh" : "bcit";
    const n = num(raw);
    const min = SETTING_MINS[key] ?? 0;
    const max = SETTING_MAX[key] ?? null;
    return n !== null && n >= min && (max === null || n <= max) ? n : def[key];
  };

  const parseStrictNum = (raw, location, label, target, issues, { min = 0, gtZero = false, max = null, ltMax = false, integer = false, integerSeverity = "WARNING", severity = "ERROR" } = {}) => {
    const str = raw === null || raw === undefined ? "" : String(raw).trim();
    if (str === "") return { value: null, invalid: false, present: false };
    const v = num(raw);
    if (v === null) {
      addIssue(issues, severity, location, `Invalid ${label} "${str}". Enter a finite number.`, target);
      return { value: null, invalid: true, present: true };
    }
    if (gtZero ? v <= 0 : v < min) {
      addIssue(issues, severity, location, `${label} must be ${gtZero ? "> 0" : `≥ ${min}`}.`, target);
      return { value: null, invalid: true, present: true };
    }
    if (max !== null && (ltMax ? v >= max : v > max)) {
      addIssue(issues, severity, location, `${label} must be ${ltMax ? "<" : "≤"} ${max}.`, target);
      return { value: null, invalid: true, present: true };
    }
    if (integer && !Number.isInteger(v)) {
      addIssue(issues, integerSeverity, location, `${label} (${v}) should be a whole number.`, target);
      return { value: v, invalid: integerSeverity === "ERROR", present: true };
    }
    return { value: v, invalid: false, present: true };
  };

  const ADULT_DIFF_RI_CODES = [
    "SEGS_PCT", "BANDS_PCT", "LYMPHS_PCT", "MONOS_PCT", "EOS_PCT", "BASOS_PCT",
    "SEGS_ABS", "BANDS_ABS", "LYMPHS_ABS", "MONOS_ABS", "EOS_ABS", "BASOS_ABS",
  ];

  const INCOMPATIBLE_PREGNANT_PROFILES = new Set(["adult_male", "newborn", "elderly"]);
  const resolvePregnancy = (patient) => {
    const pk = patient?.populationProfile || "adult_combined";
    const flag = Boolean(patient?.pregnant);
    const profileMismatch = INCOMPATIBLE_PREGNANT_PROFILES.has(pk) && flag;
    const isPregnant = pk === "pregnancy_3rd" || (flag && !INCOMPATIBLE_PREGNANT_PROFILES.has(pk));
    return { isPregnant, profileMismatch };
  };

  const resolveEffectiveHct = (cbc, manual) => {
    const manRaw = num(manual?.citrateHct);
    const cbcRaw = num(cbc?.hct);
    const manValid = manRaw !== null && manRaw > 0 && manRaw < 1 ? manRaw : null;
    const cbcValid = cbcRaw !== null && cbcRaw > 0 && cbcRaw < 1 ? cbcRaw : null;
    const conflict = manValid !== null && cbcValid !== null && Math.abs(manValid - cbcValid) > 0.03;
    return { value: manValid ?? cbcValid, manValid, cbcValid, conflict };
  };

  const getProfileTableRows = (library, profileKey, isPregnant = false) => {
    const profile = hasOwn(Config.POPULATION_PROFILES, profileKey)
      ? Config.POPULATION_PROFILES[profileKey]
      : Config.POPULATION_PROFILES.adult_combined;
    const list = Array.isArray(library) ? library : [];
    const tbl = list.find((t) => t.table === profile.table);
    const fallback = list.find((t) => t.table === "RI-CBC-AC");
    const coagTbl = list.find((t) => t.table === "RI-COAG");
    const pregTbl = list.find((t) => t.table === "RI-CBC-PE");
    const bfTbl = list.find((t) => t.table === "RI-BF-MAN");
    const rowMap = new Map();
    const baseCodes = new Set();
    if (coagTbl) coagTbl.rows.forEach((r) => { rowMap.set(r.code, r); });
    if (bfTbl) bfTbl.rows.forEach((r) => { rowMap.set(r.code, r); });
    if (fallback) fallback.rows.forEach((r) => { baseCodes.add(r.code); rowMap.set(r.code, r); });
    if (tbl) {
      if (profile.keyPrefix) {
        tbl.rows.forEach((r) => {
          if (r.code.startsWith(profile.keyPrefix)) {
            rowMap.set(r.code.slice(profile.keyPrefix.length), r);
          }
        });
      } else {
        const ownCodes = new Set();
        const isSharedTable = tbl.table === "RI-CBC-NP" || tbl.table === "RI-CBC-PE";
        tbl.rows.forEach((r) => {
          if (r.code === "FIB_PREG" || r.code.startsWith("PED_") || r.code.startsWith("ELD_")) return;
          if (!isSharedTable || baseCodes.size === 0 || baseCodes.has(r.code)) {
            rowMap.set(r.code, r);
            ownCodes.add(r.code);
          }
        });
        if (profileKey === "newborn" && ownCodes.has("RET_PCT") && !ownCodes.has("RET_ABS")) {
          rowMap.delete("RET_ABS");
        }
        if (profileKey === "newborn") {
          ADULT_DIFF_RI_CODES.forEach((c) => {
            if (!ownCodes.has(c)) rowMap.delete(c);
          });
        }
      }
    }
    if (profileKey === "pediatric") {
      const pedCodes = new Set();
      (tbl?.rows || []).forEach((r) => {
        if (profile.keyPrefix && r.code.startsWith(profile.keyPrefix)) {
          pedCodes.add(r.code.slice(profile.keyPrefix.length));
        }
      });
      ADULT_DIFF_RI_CODES.forEach((c) => {
        if (!pedCodes.has(c)) rowMap.delete(c);
      });
    }
    if (isPregnant || profileKey === "pregnancy_3rd") {
      const fibPreg = pregTbl?.rows?.find((r) => r.code === "FIB_PREG");
      if (fibPreg) rowMap.set("FIB", fibPreg);
    }
    return { profile, rowMap };
  };

  const flagValue = (val, row, critLowOverride = null, critHighOverride = null, { critHighInclusive = false, refHighInclusive = true } = {}) => {
    if (val === null || !Number.isFinite(val)) return "";
    const cLo = Number.isFinite(critLowOverride) ? critLowOverride : (row?.critLow ?? null);
    const cHi = Number.isFinite(critHighOverride) ? critHighOverride : (row?.critHigh ?? null);
    const rLo = row?.refLow ?? null;
    const rHi = row?.refHigh ?? null;
    if (rLo === null && rHi === null && cLo === null && cHi === null) return "";
    if (cLo !== null && val < cLo) return "CRIT-L";
    if (cHi !== null && (critHighInclusive ? val >= cHi : val > cHi)) return "CRIT-H";
    if (rLo !== null && val < rLo) return "L";
    if (rHi !== null && (refHighInclusive ? val > rHi : val >= rHi)) return "H";
    return "OK";
  };

  const computeCitratePlt = (raw) => {
    const v = num(raw);
    return v !== null && v >= 0 ? roundTo(v * 1.1, 0) : null;
  };

  const evaluateSpecimen = (caseState) => {
    const sp = caseState?.specimen || {};
    const cbc = caseState?.cbc || {};
    const morph = caseState?.morphology || {};
    const man = caseState?.manual || {};
    const hemo = caseState?.hemostasis || {};
    const issues = [];
    const rawCtx = sp.specimenContext || "peripheral_blood";
    const validCtx = hasOwn(Config.SPECIMEN_CONTEXTS, rawCtx);
    const ctx = validCtx ? Config.SPECIMEN_CONTEXTS[rawCtx] : Config.SPECIMEN_CONTEXTS.peripheral_blood;
    const isIrreplaceable = Boolean(ctx.irreplaceable);
    let suitability = "acceptable";
    const setSuit = (next) => {
      const effective = isIrreplaceable && next === "reject" ? "hold" : next;
      const rank = { acceptable: 0, warn: 1, hold: 2, reject: 3 };
      if (rank[effective] > rank[suitability]) suitability = effective;
    };
    const emit = (severity, location, message, target = null, suitOverride = null) => {
      if (suitOverride) setSuit(suitOverride);
      else if (severity === "ERROR") setSuit("reject");
      else if (severity === "WARNING") setSuit("warn");
      addIssue(issues, severity, location, message, target);
    };
    const actionPhrase = isIrreplaceable ? "Hold specimen and escalate per SOP." : "Reject and recollect.";

    if (!validCtx) {
      emit("ERROR", "Specimen Context", `Unknown specimen context "${rawCtx}".`, "spContext");
    }
    const rawTube = sp.tubeType || "edta";
    const validTube = hasOwn(Config.TUBE_TYPES, rawTube);
    if (!validTube) {
      emit("ERROR", "Tube", `Unknown collection tube "${rawTube}".`, "spTubeType");
    }
    const tube = validTube ? rawTube : "edta";
    const rawTemp = sp.storageTemp || "RT";
    const validTemp = hasOwn(Config.STORAGE_TEMPS, rawTemp);
    if (!validTemp) {
      emit("ERROR", "Storage Temp", `Unknown storage temperature "${rawTemp}".`, "spStorageTemp");
    }
    const temp = validTemp ? rawTemp : "RT";

    const hasNonPltCbc = [
      cbc.wbc, cbc.rbc, cbc.hb, cbc.hct, cbc.mcv, cbc.mch, cbc.mchc, cbc.rdw, cbc.mpv,
      cbc.reticPct, cbc.reticAbs, cbc.nrbcPer100, cbc.nrbcAbs,
      man.pcvTube1, man.pcvTube2, man.reticSlide1, man.reticSlide2, man.esrMmHr,
      ...Object.values(morph.diffCounts || {}),
    ].some((v) => num(v) !== null);
    const hasCbc = hasNonPltCbc || num(cbc.plt) !== null;
    const hasCoag = [
      hemo.pt, hemo.inr, hemo.aptt, hemo.tt, hemo.reptilase,
      hemo.fibrinogen, hemo.dDimer, hemo.antiXa, hemo.adamts13,
      hemo.mixNpp, hemo.mixPatient, hemo.mixImmediate, hemo.mixControl2h, hemo.mixIncubated2h,
    ].some((v) => num(v) !== null);

    const rawTransitStr = String(sp.transitHours ?? "").trim();
    const transit = num(sp.transitHours);
    const badTransit = rawTransitStr !== "" && transit === null;

    if (sp.unlabeled) {
      if (isIrreplaceable) {
        emit("ERROR", "Specimen", "Unlabeled irreplaceable body fluid: NEVER discard. Hold specimen and contact physician/supervisor for in-person resolution.", "spUnlabeled", "hold");
      } else if (sp.mislabelResolvedInPerson) {
        emit("WARNING", "Specimen", "Labeling discrepancy documented as resolved in person per SOP.", "spUnlabeled", "warn");
      } else {
        emit("ERROR", "Specimen", "Unlabeled or mislabeled peripheral blood specimen: reject and request recollection.", "spUnlabeled", "reject");
      }
    }

    if (sp.clotted && (tube !== "serum" || isIrreplaceable)) {
      if (isIrreplaceable) {
        emit("ERROR", "Specimen", "Clot detected in irreplaceable fluid: do NOT discard; report with comment that cell counts may be falsely decreased.", "spClotted", "hold");
      } else {
        emit("ERROR", "Specimen", "Clotted specimen invalidates CBC (trapped cells/platelets) and coagulation testing. Request recollection.", "spClotted", "reject");
      }
    }

    if (validTube && validCtx && !ctx.validTubes.includes(tube)) {
      if (isIrreplaceable) {
        emit("WARNING", "Tube / Context", `${Config.TUBE_TYPES[tube].label} is not standard for ${ctx.label}. Verify fluid integrity before reporting.`, "spTubeType");
      } else if (tube === "body_fluid" && (hasCbc || hasCoag)) {
        emit("ERROR", "Tube / Context", `Sterile body fluid tube lacks anticoagulant and cannot be used for peripheral blood CBC or coagulation studies. ${actionPhrase}`, "spTubeType");
      } else if (tube === "body_fluid") {
        emit("WARNING", "Tube / Context", `Sterile body fluid tube selected with Peripheral Blood context — verify specimen context.`, "spTubeType");
      }
    }
    if (isIrreplaceable && hasOwn(Config.BODY_FLUID_TYPES, man.hemoFluidType) && man.hemoFluidType !== "peripheral_blood" && man.hemoFluidType !== rawCtx) {
      emit("WARNING", "Fluid Context Mismatch", `Specimen context is ${rawCtx} but Manual tab fluid type is ${man.hemoFluidType}.`, "spContext");
    }

    if (tube === "edta" && hasCoag) {
      emit("ERROR", "Tube / Coag", `EDTA irreversibly chelates Ca²⁺ and invalidates coagulation tests (falsely prolonged PT/aPTT and ↓ fibrinogen). Use 3.2% sodium citrate (light blue). ${actionPhrase}`, "spTubeType");
    }
    if (tube === "citrate" && (hasNonPltCbc || (num(cbc.plt) !== null && num(sp.citrateRecollectPlt) === null))) {
      emit("WARNING", "Tube / CBC", "3.2% sodium citrate dilutes whole blood 9:1; do NOT report routine CBC counts from citrate without correcting PLT (×1.1) or recollecting in EDTA.", "spTubeType");
    }
    if (tube === "heparin" && hasCbc) {
      emit("WARNING", "Tube / CBC", "Heparin tube is unsuitable for routine CBC and Wright-Giemsa PBF (staining artefact and platelet clumping). Prefer EDTA.", "spTubeType");
    }
    if (tube === "heparin" && hasCoag) {
      emit("ERROR", "Tube / Coag", `Heparin accelerates antithrombin and invalidates PT/aPTT/TT/Anti-Xa testing. Use 3.2% sodium citrate. ${actionPhrase}`, "spTubeType");
    }
    if (tube === "serum" && (hasCbc || hasCoag)) {
      emit("ERROR", "Tube", `Serum tube contains no anticoagulant and cannot be used for CBC or coagulation studies. ${actionPhrase}`, "spTubeType");
    }
    if (tube === "citrate" && !sp.fillRatioOk) {
      emit("ERROR", "Citrate Fill Ratio", `Underfilled/overfilled light-blue citrate tube violates the required 9:1 blood:citrate ratio and alters PT/aPTT. ${actionPhrase}`, "spFillRatioOk");
    } else if (tube !== "citrate" && num(sp.citrateRecollectPlt) !== null && !sp.fillRatioOk) {
      emit("WARNING", "Citrate Fill Ratio", "Citrate 9:1 fill ratio is unchecked for the citrate recollect PLT tube; verify proper fill before applying the ×1.1 multiplier.", "spFillRatioOk");
    }

    if (sp.hemolyzed) {
      emit("WARNING", "Integrity", "Hemolyzed specimen: falsely elevates MCHC, invalidates microhematocrit (pink plasma), and may activate or shorten coagulation times.", "spHemolyzed");
    } else if (man.pcvPlasmaAppearance === "pink") {
      emit("WARNING", "Integrity", "Pink plasma observed in manual microhematocrit indicates hemolysis — verify CBC MCHC and specimen integrity.", "spHemolyzed");
    }
    if (sp.lipemic) {
      emit("WARNING", "Integrity", "Lipemic specimen: turbidity falsely elevates photometric Hb and MCHC, and interferes with optical clot detection.", "spLipemic");
    }
    if (sp.icteric) {
      emit("WARNING", "Integrity", "Icteric specimen: hyperbilirubinemia may interfere with optical Hb/MCHC and optical coagulation endpoints.", "spIcteric");
    }

    if (temp === "frozen" && hasCbc) {
      emit("ERROR", "Storage Temp", `Frozen whole blood lyses RBCs/WBCs and cannot be used for CBC or PBF. ${actionPhrase}`, "spStorageTemp");
    }
    if (temp === "4C" && hasCoag) {
      emit("WARNING", "Storage Temp (Coag)", "Whole-blood citrate refrigerated at 4–8 °C causes cold activation of FVII, vWF loss, and platelet activation — store unspun citrate at RT (18–25 °C).", "spStorageTemp");
    }

    if (badTransit) {
      emit("ERROR", "Stability", `Invalid hours since draw "${rawTransitStr}". Enter a non-negative number.`, "spTransitHours");
    } else if (transit !== null && transit < 0) {
      emit("ERROR", "Stability", "Hours since draw cannot be negative.", "spTransitHours");
    } else if (transit !== null && transit >= 0) {
      if (hasCbc && temp === "RT" && transit > 6) {
        emit("WARNING", "Stability (CBC)", `Whole blood at RT for ${transit} h exceeds the 6 h CLSI CBC stability limit (cells swell, raising MCV/Hct).`, "spTransitHours");
      } else if (hasCbc && temp === "4C" && transit > 24) {
        emit("WARNING", "Stability (CBC)", `Whole blood at 4–8 °C for ${transit} h exceeds the 24 h CLSI CBC stability limit.`, "spTransitHours");
      }
      if (hasCbc && transit > 3) {
        emit("INFO", "Stability (PBF)", `Specimen age ${transit} h exceeds the ideal 3 h window for peripheral blood film preparation.`, "spTransitHours");
      }
      if (hasCoag && temp !== "frozen") {
        const isUfh = hemo.anticoagContext === "ufh";
        const hasApttOrMix = num(hemo.aptt) !== null || (hemo.mixTarget !== "pt" && [hemo.mixNpp, hemo.mixPatient, hemo.mixImmediate, hemo.mixControl2h, hemo.mixIncubated2h].some((v) => num(v) !== null));
        const hasPtOrInr = num(hemo.pt) !== null || num(hemo.inr) !== null;
        if (isUfh && (hasApttOrMix || num(hemo.antiXa) !== null) && transit > 1) {
          emit("ERROR", "Stability (UFH)", `Unspun UFH specimen aged ${transit} h exceeds 1 h stability (PF4 neutralizes heparin → falsely shortened aPTT / low Anti-Xa). ${actionPhrase}`, "spTransitHours");
        } else if (hasApttOrMix && transit > 4) {
          emit("ERROR", "Stability (aPTT)", `aPTT / mixing specimen aged ${transit} h exceeds 4 h stability limit (labile Factors V/VIII degrade). ${actionPhrase}`, "spTransitHours");
        }
        if ((hasPtOrInr || num(hemo.tt) !== null || num(hemo.reptilase) !== null || num(hemo.fibrinogen) !== null || num(hemo.dDimer) !== null || num(hemo.antiXa) !== null || num(hemo.adamts13) !== null) && transit > 24) {
          emit("ERROR", "Stability (Coag)", `Coagulation specimen aged ${transit} h exceeds 24 h RT stability limit. ${actionPhrase}`, "spTransitHours");
        }
      }
    }

    let correctedCitratePlt = null;
    const rawCitPltStr = String(sp.citrateRecollectPlt ?? "").trim();
    const rawCitPlt = num(sp.citrateRecollectPlt);
    const hasClumps = Boolean(sp.edtaClumpsSeen) || (Array.isArray(morph.wbcFlags) && morph.wbcFlags.includes("platelet_clumps"));
    if (rawCitPltStr !== "" && rawCitPlt === null) {
      emit("ERROR", "EDTA Clumping Recollect", `Invalid citrate recollect PLT "${rawCitPltStr}". Enter a non-negative number.`, "spCitrateRecollectPlt");
    } else if (rawCitPlt !== null && rawCitPlt < 0) {
      emit("ERROR", "EDTA Clumping Recollect", "Citrate recollect PLT count cannot be negative.", "spCitrateRecollectPlt");
    } else if (rawCitPlt !== null && rawCitPlt >= 0) {
      correctedCitratePlt = computeCitratePlt(rawCitPlt);
      const smearNote = sp.citrateSmearChecked ? " Citrate smear verified free of clumps." : " Confirm citrate smear shows no residual clumps before releasing.";
      emit("INFO", "EDTA Clumping Recollect", `Citrate PLT (${rawCitPlt}) × 1.1 = ${correctedCitratePlt} ×10⁹/L. Use citrate smear STRICTLY to confirm clumping resolved — never for RBC morphology or WBC differential.${smearNote}`, "spCitrateRecollectPlt");
    } else if (hasClumps) {
      emit("WARNING", "EDTA Pseudothrombocytopenia", "EDTA platelet clumps/satellitism noted: recollect in 3.2% sodium citrate and multiply analyzer PLT × 1.1.", "spCitrateRecollectPlt");
    }

    const effHct = resolveEffectiveHct(cbc, man);
    const hctVal = effHct.value;
    if (effHct.conflict) {
      emit("WARNING", "Hct Consistency", `Tab 1 CBC Hct (${effHct.cbcValid.toFixed(2)} L/L) differs from Manual citrate Hct (${effHct.manValid.toFixed(2)} L/L). Confirm which Hct applies to the citrate tube.`, "manCitrateHct");
    }
    const critHctAdjustNeeded = hctVal !== null && hctVal > 0.55 && hasCoag && !sp.highHctAdjusted;
    if (critHctAdjustNeeded) {
      emit("ERROR", "High Hct Citrate Ratio", `Hct ${hctVal.toFixed(2)} L/L (>0.55 L/L) leaves excess free citrate in a standard 9:1 tube, falsely prolonging PT/aPTT. Adjust citrate volume (see Manual tab, CLSI H21).`, "spHighHctAdjusted");
    } else if (sp.highHctAdjusted && hctVal !== null && hctVal <= 0.55) {
      emit("WARNING", "High Hct Citrate Ratio", `Hct ${hctVal.toFixed(2)} L/L (≤0.55 L/L) does not require CLSI H21 citrate reduction; verify tube was not unnecessarily adjusted.`, "spHighHctAdjusted");
    }

    return {
      suitability,
      reportable: suitability !== "reject" && suitability !== "hold",
      isIrreplaceable,
      correctedCitratePlt,
      critHctAdjustNeeded,
      issues,
    };
  };

  const evaluateCbc = (caseState, library, settings) => {
    const pt = caseState?.patient || {};
    const sp = caseState?.specimen || {};
    const cbc = caseState?.cbc || {};
    const morph = caseState?.morphology || {};
    const issues = [];
    const criticals = [];
    const reflexTriggers = [];
    const hrTriggers = [];

    const preg = resolvePregnancy(pt);
    if (preg.profileMismatch) {
      addIssue(issues, "WARNING", "Profile / Pregnancy", `Pregnant flag is checked with ${Config.POPULATION_PROFILES[pt.populationProfile]?.label || pt.populationProfile} profile — verify patient profile (Pregnancy 3rd Tri or Adult Female).`, "ptPregnant");
    } else if (pt.populationProfile === "pregnancy_3rd" && pt.pregnant === false) {
      addIssue(issues, "WARNING", "Profile / Pregnancy", "Pregnancy 3rd Trimester profile is active while the Pregnant checkbox is unchecked — pregnancy intervals remain applied.", "ptPregnant");
    }
    const isPregnant = preg.isPregnant;
    const { profile, rowMap } = getProfileTableRows(library, pt.populationProfile || "adult_combined", isPregnant);
    const critHbLowSetting = getSetting(settings, "critHbLow");
    const defaultCritHb = Config.buildDefaultSettings().critHbLow;
    const csvCritHb = rowMap.get("HB")?.critLow ?? null;
    const isNewbornProfile = profile.table === "RI-CBC-NP" && !profile.keyPrefix;
    const critHbLow = critHbLowSetting !== defaultCritHb
      ? (isNewbornProfile ? Math.max(critHbLowSetting, csvCritHb ?? 0) : critHbLowSetting)
      : (csvCritHb ?? critHbLowSetting);
    const critPltLow = getSetting(settings, "critPltLow");
    const critPltHigh = rowMap.get("PLT")?.critHigh ?? 1000;
    const rotTol = getSetting(settings, "ruleOfThreeTol");
    const nrbcThreshold = getSetting(settings, "nrbcCorrectionThreshold");

    const posNum = (raw, label, target, { allowZero = true } = {}) =>
      parseStrictNum(raw, "Input Range", label, target, issues, { min: 0, gtZero: !allowZero }).value;

    const wbc = posNum(cbc.wbc, "WBC", "cbcWbc");
    const rbc = posNum(cbc.rbc, "RBC", "cbcRbc");
    const hb = posNum(cbc.hb, "Hemoglobin", "cbcHb");
    let hct = posNum(cbc.hct, "Hematocrit", "cbcHct");
    if (hct !== null && hct >= 1) {
      addIssue(issues, "ERROR", "Unit Check (Hct)", `Hematocrit ${hct} must be an SI decimal fraction < 1.0 L/L (e.g., 0.42 instead of 42%).`, "cbcHct");
      hct = null;
    }
    const mcvIn = posNum(cbc.mcv, "MCV", "cbcMcv", { allowZero: false });
    const mchIn = posNum(cbc.mch, "MCH", "cbcMch", { allowZero: false });
    const mchcIn = posNum(cbc.mchc, "MCHC", "cbcMchc", { allowZero: false });
    const rdw = posNum(cbc.rdw, "RDW", "cbcRdw", { allowZero: false });
    const pltRaw = posNum(cbc.plt, "PLT", "cbcPlt");
    const mpv = posNum(cbc.mpv, "MPV", "cbcMpv", { allowZero: false });
    const reticPct = posNum(cbc.reticPct, "Reticulocytes (%)", "cbcReticPct");
    const reticAbsIn = posNum(cbc.reticAbs, "Reticulocytes (Abs)", "cbcReticPct");
    const nrbcCbc = posNum(cbc.nrbcPer100, "nRBC (/100 WBC)", "cbcNrbc");
    const nrbcMorph = posNum(morph.nrbcDiffCount, "PBF nRBC (/100 WBC)", "morphNrbcDiff");
    const nrbcAbs = posNum(cbc.nrbcAbs, "nRBC (Abs)", "cbcNrbc");
    const priorHb = posNum(cbc.priorHb24h, "Prior Hb", "cbcPriorHb24h", { allowZero: false });
    const priorPlt = posNum(cbc.priorPlt24h, "Prior PLT", "cbcPriorPlt24h");

    if (rbc === 0 && ((hb !== null && hb > 0) || (hct !== null && hct > 0))) {
      addIssue(issues, "ERROR", "Input Range", "RBC cannot be 0 when Hemoglobin or Hematocrit is positive.", "cbcRbc");
    }

    const citRecPlt = computeCitratePlt(sp.citrateRecollectPlt);
    const citTubeInvalid = !sp.fillRatioOk || sp.tubeType === "serum";
    const usingCitratePlt = citRecPlt !== null && !citTubeInvalid;
    const activePlt = usingCitratePlt ? citRecPlt : pltRaw;

    const calcMcv = hct !== null && hct > 0 && rbc !== null && rbc > 0 ? roundTo((hct * 1000) / rbc, 1) : null;
    const calcMch = hb !== null && hb > 0 && rbc !== null && rbc > 0 ? roundTo(hb / rbc, 1) : null;
    const calcMchc = hb !== null && hb > 0 && hct !== null && hct > 0 ? roundTo(hb / hct, 0) : null;

    if (hb !== null && hb > 0 && calcMchc !== null && calcMchc < 150) {
      addIssue(issues, "ERROR", "Unit Check (Hb)", `Calculated MCHC ${calcMchc} g/L is implausibly low — verify Hemoglobin (${hb}) is entered in Canadian SI g/L (e.g., 136 instead of 13.6 g/dL).`, "cbcHb");
    }

    const mcv = mcvIn !== null ? mcvIn : calcMcv;
    const mch = mchIn !== null ? mchIn : calcMch;
    const mchc = mchcIn !== null ? mchcIn : calcMchc;

    const mcvMismatch = mcvIn !== null && calcMcv !== null && Math.abs(mcvIn - calcMcv) > Math.max(2.0, calcMcv * 0.03);
    const mchMismatch = mchIn !== null && calcMch !== null && Math.abs(mchIn - calcMch) > Math.max(1.0, calcMch * 0.04);
    const mchcMismatch = mchcIn !== null && calcMchc !== null && Math.abs(mchcIn - calcMchc) > 10;
    if (mcvMismatch) {
      addIssue(issues, "WARNING", "Indices Check", `Entered MCV (${mcvIn} fL) differs from calculated Hct×1000/RBC (${calcMcv} fL).`, "cbcMcv");
    }
    if (mchMismatch) {
      addIssue(issues, "WARNING", "Indices Check", `Entered MCH (${mchIn} pg) differs from calculated Hb/RBC (${calcMch} pg).`, "cbcMch");
    }
    if (mchcMismatch) {
      addIssue(issues, "WARNING", "Indices Check", `Entered MCHC (${mchcIn} g/L) differs from calculated Hb/Hct (${calcMchc} g/L).`, "cbcMchc");
    }

    if (nrbcAbs !== null && wbc !== null && nrbcAbs >= wbc) {
      addIssue(issues, "ERROR", "nRBC Count", `Absolute nRBC (${nrbcAbs}) must be less than total nucleated cell count (${wbc}).`, "cbcNrbc");
    }
    if (nrbcMorph === 0 && nrbcCbc !== null && nrbcCbc > 0) {
      addIssue(issues, "WARNING", "nRBC Consistency", `PBF nRBC (0/100 WBC) overrides CBC nRBC (${nrbcCbc}/100 WBC). Confirm whether nRBC correction should be suppressed.`, "morphNrbcDiff");
    } else if (nrbcMorph !== null && nrbcCbc !== null && Math.abs(nrbcMorph - nrbcCbc) >= 5) {
      addIssue(issues, "WARNING", "nRBC Consistency", `PBF nRBC (${nrbcMorph}/100 WBC) differs from CBC nRBC (${nrbcCbc}/100 WBC).`, "morphNrbcDiff");
    }

    let nrbcPer100 = null;
    let nrbcSource = "";
    let nrbcCorrected = false;
    let correctedWbc = null;
    if (nrbcMorph !== null) {
      nrbcPer100 = nrbcMorph;
      nrbcSource = "morph";
    } else if (nrbcCbc !== null) {
      nrbcPer100 = nrbcCbc;
      nrbcSource = "cbc";
    } else if (nrbcAbs !== null && wbc !== null && wbc > 0 && nrbcAbs < wbc) {
      const trueWbc = wbc - nrbcAbs;
      nrbcPer100 = roundTo((nrbcAbs / trueWbc) * 100, 1);
      nrbcSource = "abs";
    }
    if (nrbcSource !== "abs" && nrbcAbs !== null && wbc !== null && nrbcAbs < wbc && nrbcPer100 !== null) {
      const impliedFromAbs = roundTo((nrbcAbs / (wbc - nrbcAbs)) * 100, 1);
      if (Math.abs(impliedFromAbs - nrbcPer100) >= 5) {
        addIssue(issues, "WARNING", "nRBC Consistency", `Absolute nRBC (${nrbcAbs} ×10⁹/L) implies ${impliedFromAbs}/100 WBC vs active ${nrbcPer100}/100 WBC.`, "cbcNrbc");
      }
    }

    if (wbc !== null && wbc > 0 && nrbcPer100 !== null && nrbcPer100 > 0 && nrbcPer100 >= nrbcThreshold) {
      nrbcCorrected = true;
      correctedWbc = nrbcSource === "abs"
        ? roundTo(wbc - nrbcAbs, 2)
        : roundTo((wbc * 100) / (nrbcPer100 + 100), 2);
      addIssue(issues, "INFO", "nRBC Correction", `nRBCs ${nrbcPer100}/100 WBC (≥${nrbcThreshold}): Corrected WBC = ${correctedWbc} ×10⁹/L. Use uncorrected WBC (${wbc}) for PBF estimate QC and corrected WBC for flagging and absolute diff.`, "cbcWbc");
    }
    const effectiveWbcForDiff = nrbcCorrected && correctedWbc !== null ? correctedWbc : wbc;
    const computedRetAbs = reticAbsIn !== null ? reticAbsIn : (reticPct !== null && rbc !== null && rbc > 0 ? roundTo(reticPct * rbc * 10, 0) : null);

    const flags = {
      wbc: flagValue(effectiveWbcForDiff, rowMap.get("WBC")),
      rbc: flagValue(rbc, rowMap.get("RBC")),
      hb: flagValue(hb, rowMap.get("HB"), critHbLow, null),
      hct: flagValue(hct, rowMap.get("HCT")),
      mcv: flagValue(mcv, rowMap.get("MCV")),
      mch: flagValue(mch, rowMap.get("MCH")),
      mchc: flagValue(mchc, rowMap.get("MCHC")),
      rdw: flagValue(rdw, rowMap.get("RDW")),
      plt: flagValue(activePlt, rowMap.get("PLT"), critPltLow, critPltHigh),
      mpv: flagValue(mpv, rowMap.get("MPV")),
      reticPct: flagValue(reticPct, rowMap.get("RET_PCT")),
      reticAbs: flagValue(computedRetAbs, rowMap.get("RET_ABS")),
      nrbcAbs: flagValue(nrbcAbs, rowMap.get("NRBC_ABS")),
    };

    const hbCritHigh = rowMap.get("HB")?.critHigh ?? null;
    if (hb !== null) {
      if (flags.hb === "CRIT-L") {
        const msg = `Critical low Hemoglobin (${hb} g/L < ${critHbLow} g/L). Immediate physician notification and PBF review required.`;
        criticals.push(msg);
        reflexTriggers.push("Critical low Hb");
        addIssue(issues, "ERROR", "Critical Hb", msg, "cbcHb");
      } else if (flags.hb === "CRIT-H") {
        const msg = `Critical high Hemoglobin (${hb} g/L > ${hbCritHigh} g/L). Immediate notification and PBF review required.`;
        criticals.push(msg);
        reflexTriggers.push("Critical high Hb");
        addIssue(issues, "ERROR", "Critical Hb", msg, "cbcHb");
      } else if (!isNewbornProfile && (hb < 90 || hb > 210)) {
        reflexTriggers.push(`Abnormal Hb (${hb} g/L)`);
      } else if (isNewbornProfile && (flags.hb === "L" || flags.hb === "H")) {
        reflexTriggers.push(`Abnormal newborn Hb (${hb} g/L)`);
      }
    }

    if (hct !== null) {
      if (flags.hct === "CRIT-L") {
        const msg = `Critical low Hematocrit (${hct} L/L < ${rowMap.get("HCT").critLow}). Immediate notification required.`;
        criticals.push(msg);
        reflexTriggers.push("Critical low Hct");
        addIssue(issues, "ERROR", "Critical Hct", msg, "cbcHct");
      } else if (flags.hct === "CRIT-H") {
        const msg = `Critical high Hematocrit (${hct} L/L > ${rowMap.get("HCT").critHigh}). Hyperviscosity / polycythemia alert.`;
        criticals.push(msg);
        reflexTriggers.push("Critical high Hct");
        addIssue(issues, "ERROR", "Critical Hct", msg, "cbcHct");
      }
    }

    if (activePlt !== null) {
      if (flags.plt === "CRIT-L") {
        const msg = `Critical low Platelets (${activePlt} ×10⁹/L < ${critPltLow} ×10⁹/L). Check smear for clumps; immediate notification required.`;
        criticals.push(msg);
        reflexTriggers.push("Critical low PLT");
        addIssue(issues, "ERROR", "Critical PLT", msg, "cbcPlt");
      } else if (flags.plt === "CRIT-H") {
        const msg = `Critical high Platelets (${activePlt} ×10⁹/L > ${critPltHigh} ×10⁹/L). Immediate notification and PBF review required.`;
        criticals.push(msg);
        reflexTriggers.push("Critical high PLT");
        addIssue(issues, "ERROR", "Critical PLT", msg, "cbcPlt");
      } else if (activePlt < 100 || activePlt > 600) {
        reflexTriggers.push(`Abnormal PLT (${activePlt} ×10⁹/L)`);
      }
      if (activePlt < 100 && pt.firstTimeLowPlt) {
        hrTriggers.push(`First-time PLT < 100 ×10⁹/L (${activePlt})`);
        addIssue(issues, "WARNING", "Hematopathologist Referral", `First-time platelet count < 100 ×10⁹/L (${activePlt} ×10⁹/L) triggers Hematopathologist Referral (HR).`, "ptFirstTimeLowPlt");
      }
    }

    let pltDeltaPct = null;
    if (priorPlt !== null && priorPlt > 0 && activePlt !== null) {
      pltDeltaPct = roundTo(((priorPlt - activePlt) / priorPlt) * 100, 1);
      if (pltDeltaPct >= 50) {
        const msg = `Critical PLT delta check: ${priorPlt} → ${activePlt} ×10⁹/L (−${pltDeltaPct}% in 24 h, ≥50% drop). Rule out HIT, DIC, dilution, or specimen mix-up.`;
        criticals.push(msg);
        reflexTriggers.push("PLT delta ≥50%/24h");
        addIssue(issues, "ERROR", "Delta Check (PLT)", msg, "cbcPriorPlt24h");
      } else if (pltDeltaPct <= -100) {
        addIssue(issues, "WARNING", "Delta Check (PLT)", `PLT rose ${Math.abs(pltDeltaPct)}% in 24 h (${priorPlt} → ${activePlt} ×10⁹/L). Confirm patient ID, transfusion history, or specimen mix-up.`, "cbcPriorPlt24h");
      }
    }

    let hbDelta = null;
    if (priorHb !== null && hb !== null) {
      hbDelta = roundTo(priorHb - hb, 1);
      if (hbDelta >= 20) {
        addIssue(issues, "WARNING", "Delta Check (Hb)", `Hb fell ${hbDelta} g/L in 24 h (${priorHb} → ${hb} g/L). Confirm patient ID, IV dilution, or acute bleeding/hemolysis.`, "cbcPriorHb24h");
      } else if (hbDelta <= -20) {
        addIssue(issues, "WARNING", "Delta Check (Hb)", `Hb rose ${Math.abs(hbDelta)} g/L in 24 h (${priorHb} → ${hb} g/L). Confirm patient ID, transfusion history, or specimen mix-up.`, "cbcPriorHb24h");
      }
    }

    if (effectiveWbcForDiff !== null) {
      if (flags.wbc === "CRIT-L") {
        const msg = `Critical leukopenia (WBC ${effectiveWbcForDiff} ×10⁹/L). Immediate notification required.`;
        criticals.push(msg);
        reflexTriggers.push("Critical low WBC");
        addIssue(issues, "ERROR", "Critical WBC", msg, "cbcWbc");
      } else if (flags.wbc === "CRIT-H") {
        const msg = `Critical leukocytosis (WBC ${effectiveWbcForDiff} ×10⁹/L). Urgent PBF review for leukemia/leukostasis.`;
        criticals.push(msg);
        reflexTriggers.push("Critical high WBC");
        addIssue(issues, "ERROR", "Critical WBC", msg, "cbcWbc");
      }
      if (!isNewbornProfile && (effectiveWbcForDiff < 2.0 || effectiveWbcForDiff > 25.0)) {
        reflexTriggers.push(`Abnormal WBC (${effectiveWbcForDiff} ×10⁹/L)`);
      } else if (isNewbornProfile && (flags.wbc === "L" || flags.wbc === "H")) {
        reflexTriggers.push(`Abnormal newborn WBC (${effectiveWbcForDiff} ×10⁹/L)`);
      }
    }

    if (mcv !== null && ((!isNewbornProfile && (mcv < 75 || mcv > 105)) || (isNewbornProfile && (flags.mcv === "L" || flags.mcv === "H")))) {
      reflexTriggers.push(`Extreme MCV (${mcv} fL)`);
    }
    const rdwHighRef = rowMap.get("RDW")?.refHigh ?? 14.5;
    if (rdw !== null && rdw > (isNewbornProfile ? rdwHighRef : 18)) reflexTriggers.push(`Elevated RDW (${rdw}%)`);
    if ((!isNewbornProfile && nrbcPer100 !== null && nrbcPer100 >= 1) || (nrbcPer100 === null && nrbcAbs !== null && nrbcAbs > 0)) {
      reflexTriggers.push(nrbcPer100 !== null ? `nRBCs present (${nrbcPer100}/100 WBC)` : `nRBCs present (${nrbcAbs} ×10⁹/L)`);
    }

    const fmtTol = rotTol % 0.01 === 0 ? rotTol.toFixed(2) : rotTol.toFixed(3);
    let ruleOfThree = { status: "empty", expectedHct: null, hctDiff: null, expectedHb: null, hbDiff: null, isNormoNormo: null, message: "" };
    if (hb !== null && hb > 0 && hct !== null && hct > 0) {
      const expectedHct = roundTo(hb * 0.003, 3);
      const hctDiff = roundTo(Math.abs(hct - expectedHct), 3);
      const expectedHb = rbc !== null && rbc > 0 ? roundTo(rbc * 30, 0) : null;
      const hbDiff = expectedHb !== null ? roundTo(Math.abs(hb - expectedHb), 0) : null;
      const effMcvForRot = mcvMismatch ? calcMcv : mcv;
      const effMchcForRot = mchcMismatch ? calcMchc : mchc;
      const isNormoNormo = (effMcvForRot === null || (effMcvForRot >= 80 && effMcvForRot <= 100)) && (effMchcForRot === null || (effMchcForRot >= 320 && effMchcForRot <= 360));
      const hctOk = hctDiff <= rotTol + 1e-9;
      const hbTol = rbc !== null && rotTol > 0 ? Math.max(roundTo(rotTol * 333, 0), Math.round(rbc * 3)) : roundTo(rotTol * 333, 0);
      const hbOk = hbDiff === null || hbDiff <= hbTol;
      if (!isNormoNormo) {
        ruleOfThree = {
          status: "na_non_normo",
          expectedHct,
          hctDiff,
          expectedHb,
          hbDiff,
          isNormoNormo: false,
          message: `Abnormal MCV/MCHC (${effMcvForRot ?? "?"} fL / ${effMchcForRot ?? "?"} g/L): Rule of Three applies strictly to normocytic/normochromic RBCs.`,
        };
      } else if (hctOk && hbOk) {
        ruleOfThree = {
          status: "pass",
          expectedHct,
          hctDiff,
          expectedHb,
          hbDiff,
          isNormoNormo: true,
          message: `Passes Rule of Three (expected Hct ${expectedHct.toFixed(3)} ± ${fmtTol} L/L; measured ${hct.toFixed(3)} L/L).`,
        };
      } else {
        reflexTriggers.push("Rule of Three fail");
        const msg = `Fails Rule of Three: Hb ${hb} × 0.003 = ${expectedHct.toFixed(3)} L/L (tol ±${fmtTol}) vs Hct ${hct.toFixed(3)} L/L${hbDiff !== null && !hbOk ? `; RBC×30=${expectedHb} vs Hb ${hb}` : ""}. Make PBF, check plasma lipemia/hemolysis/icterus, or run manual microhematocrit.`;
        ruleOfThree = { status: "fail", expectedHct, hctDiff, expectedHb, hbDiff, isNormoNormo: true, message: msg };
        addIssue(issues, "WARNING", "Rule of Three", msg, "cbcHct");
      }
    }

    let mchcAlert = null;
    if (mchc !== null) {
      if (mchc > 380) {
        mchcAlert = {
          level: "error",
          message: `MCHC ${mchc} g/L (>380 g/L) indicates likely analytical/sample error (cold agglutinins → pre-warm 37 °C, lipemia, hemolysis, clot, or analyzer fault).`,
        };
        reflexTriggers.push(`High MCHC (${mchc} g/L)`);
        addIssue(issues, "ERROR", "High MCHC", mchcAlert.message, "cbcMchc");
      } else if (mchc > 360) {
        mchcAlert = {
          level: "warn",
          message: `MCHC ${mchc} g/L (>360–380 g/L): check PBF for spherocytes or plasma interference (lipemia, icterus, hemolysis, high WBC). Never report "hyperchromic".`,
        };
        reflexTriggers.push(`Elevated MCHC (${mchc} g/L)`);
        addIssue(issues, "WARNING", "Elevated MCHC", mchcAlert.message, "cbcMchc");
      }
    }

    const mcvLowRef = rowMap.get("MCV")?.refLow ?? 80;
    const mcvHighRef = rowMap.get("MCV")?.refHigh ?? 100;
    let histogramPattern = { code: "empty", label: "Insufficient Data", desc: "" };
    if (mcv !== null && rdw !== null) {
      if ((mchc !== null && mchc > 380) || (morph.agglutination && !morph.prewarmResolved)) {
        histogramPattern = { code: "C_artefact", label: "Spurious Macrocytosis / Agglutination Artefact", desc: "RBC doublets/clumps skew curve right (pre-warm 37 °C and rerun CBC before classifying)." };
      } else if (cbc.dimorphicFlag || rdw > 25) {
        histogramPattern = { code: "D", label: "Graph D — Dimorphic / Bimodal", desc: "Two RBC populations (e.g., post-transfusion, treated IDA, mixed deficiency)." };
      } else if (mcv < mcvLowRef && rdw <= rdwHighRef) {
        histogramPattern = { code: "B", label: "Graph B — Microcytic, Homogeneous", desc: "Shifted left, narrow curve (classic thalassemia trait)." };
      } else if (mcv < mcvLowRef && rdw > rdwHighRef) {
        histogramPattern = { code: "B_wide", label: "Shifted Left, Wide", desc: "Microcytic with anisocytosis (classic iron deficiency anemia)." };
      } else if (mcv > mcvHighRef && rdw > rdwHighRef) {
        histogramPattern = { code: "C", label: "Graph C — Macrocytic, Anisocytosis", desc: "Shifted right, wide curve (megaloblastic/MDS/high retic)." };
      } else if (mcv > mcvHighRef) {
        histogramPattern = { code: "C_narrow", label: "Shifted Right, Homogeneous", desc: "Macrocytic, uniform size (liver disease, alcohol, newborn)." };
      } else if (rdw > rdwHighRef) {
        histogramPattern = { code: "A_wide", label: "Normocytic, Anisocytosis", desc: "Early/evolving deficiency or mixed marrow response." };
      } else {
        histogramPattern = { code: "A", label: "Graph A — Normal Gaussian Curve", desc: "Normocytic with normal size variation." };
      }
    }

    const iron = posNum(cbc.serumIron, "Serum Iron", "cbcIron");
    const tibc = posNum(cbc.tibc, "TIBC", "cbcTibc", { allowZero: false });
    const transferrinSat = iron !== null && tibc !== null && tibc > 0 ? roundTo((iron / tibc) * 100, 1) : null;
    if (iron !== null && tibc !== null && tibc > 0 && iron > tibc) {
      addIssue(issues, "WARNING", "Iron Panel", `Serum iron (${iron} µmol/L) exceeds TIBC (${tibc} µmol/L; TSAT ${transferrinSat}%). Verify sample hemolysis, units, or entry.`, "cbcIron");
    }
    const markers = {
      ferritin: parseStrictNum(cbc.ferritin, "Input Range", "Ferritin", "cbcFerritin", issues).value,
      b12: parseStrictNum(cbc.b12, "Input Range", "Vitamin B12", "cbcB12", issues).value,
      folate: parseStrictNum(cbc.folate, "Input Range", "Folate", "cbcFolate", issues).value,
      ldh: parseStrictNum(cbc.ldh, "Input Range", "LDH", "cbcLdh", issues).value,
      haptoglobin: parseStrictNum(cbc.haptoglobin, "Input Range", "Haptoglobin", "cbcHapto", issues).value,
      indirectBili: parseStrictNum(cbc.indirectBili, "Input Range", "Indirect Bilirubin", "cbcIndirectBili", issues).value,
      creatinine: parseStrictNum(cbc.creatinine, "Input Range", "Creatinine", "cbcCreatinine", issues).value,
      ast: parseStrictNum(cbc.ast, "Input Range", "AST", "cbcAst", issues).value,
    };
    const mentzerIndex = mcv !== null && rbc !== null && rbc > 0 ? roundTo(mcv / rbc, 1) : null;

    return {
      profile,
      rowMap,
      isPregnant,
      values: { wbc, rbc, hb, hct, mcv, mch, mchc, rdw, pltRaw, activePlt, usingCitratePlt, mpv, reticPct, reticAbs: computedRetAbs, nrbcPer100, nrbcAbs },
      calculated: { mcv: calcMcv, mch: calcMch, mchc: calcMchc, transferrinSat, mentzerIndex, pltDeltaPct, hbDelta },
      markers,
      nrbcCorrected,
      correctedWbc,
      effectiveWbcForDiff,
      flags,
      ruleOfThree,
      mchcAlert,
      histogramPattern,
      reflexTriggers,
      hrTriggers,
      criticals,
      issues,
    };
  };

  const gradePoikilocyte = (avgPerHpf, tier, standard = "bcit", poikKey = "") => {
    const n = num(avgPerHpf);
    if (n === null || n <= 0) return "";
    if (standard === "icsh") {
      const pct = (n / 200) * 100;
      if (poikKey === "schistocyte") {
        if (pct < 1) return "1+ (Present)";
        if (pct <= 2) return "2+";
        return "3+";
      }
      if (pct < 5) return "Rare";
      if (pct <= 20) return "2+";
      return "3+";
    }
    if (standard !== "bcit") return "";
    if (tier === "low") {
      if (n <= 6) return "1+";
      if (n <= 10) return "2+";
      return "3+";
    }
    if (tier === "large") {
      if (n < 10) return "Rare";
      if (n <= 19) return "2+";
      return "3+";
    }
    return "";
  };

  const evaluateMorphology = (caseState, cbcEval, _library, settings, manualEval = null) => {
    const morph = caseState?.morphology || {};
    const issues = [];
    const criticals = [];
    const hrTriggers = [];

    const estTol = getSetting(settings, "pbfEstimateTolPct");
    const wbcFactor = getSetting(settings, "wbcFieldFactor");
    const pltFactor = getSetting(settings, "pltFieldFactor");
    const poikStd = getSetting(settings, "poikGradingStandard");

    const slideKey = morph.slideQuality;
    const stainKey = morph.stainQuality;
    const validSlideKey = !slideKey || hasOwn(Config.SLIDE_QUALITIES, slideKey);
    const validStainKey = !stainKey || hasOwn(Config.STAIN_QUALITIES, stainKey);
    const slideInfo = validSlideKey ? (Config.SLIDE_QUALITIES[slideKey] || Config.SLIDE_QUALITIES.acceptable) : { label: `Unknown slide quality (${slideKey})`, causes: "", fix: "Select a valid wedge smear quality." };
    const stainInfo = validStainKey ? (Config.STAIN_QUALITIES[stainKey] || Config.STAIN_QUALITIES.acceptable) : { label: `Unknown stain quality (${stainKey})`, causes: "", fix: "Select a valid stain quality." };
    if (!validSlideKey) {
      addIssue(issues, "ERROR", "Slide Quality", `Unknown slide quality key "${slideKey}".`, "morphSlideQuality");
    } else if (slideKey && slideKey !== "acceptable") {
      addIssue(issues, "WARNING", "Slide Quality", `${slideInfo.label}: ${slideInfo.fix}`, "morphSlideQuality");
    }
    if (!validStainKey) {
      addIssue(issues, "ERROR", "Stain Quality", `Unknown stain quality key "${stainKey}".`, "morphStainQuality");
    } else if (stainKey && stainKey !== "acceptable") {
      addIssue(issues, "WARNING", "Stain Quality", `${stainInfo.label}: ${stainInfo.fix}`, "morphStainQuality");
    }
    const filmUnacceptable = !validSlideKey || !validStainKey || (Boolean(slideKey) && slideKey !== "acceptable") || (Boolean(stainKey) && stainKey !== "acceptable");

    let wbcEstimate = { est: null, analyzer: cbcEval.values.wbc, lo: null, hi: null, status: "empty" };
    const wtP = parseStrictNum(morph.wbcEstTotal, "WBC Estimate QC", "WBC estimate count", "morphWbcEstTotal", issues, { integer: true });
    const wfP = parseStrictNum(morph.wbcEstFields, "WBC Estimate QC", "WBC estimate fields", "morphWbcEstFields", issues, { gtZero: true, integer: true });
    if (!wtP.invalid && !wfP.invalid && wtP.value !== null && wfP.value !== null) {
      const estRaw = (wtP.value / wfP.value) * wbcFactor;
      const est = roundTo(estRaw, 1);
      const analyzer = cbcEval.values.wbc;
      if (analyzer !== null && analyzer === 0 && estRaw > 0) {
        wbcEstimate = { est, analyzer, lo: 0, hi: 0, status: "fail" };
        addIssue(issues, "WARNING", "WBC Estimate QC", `PBF WBC estimate (${est}) conflicts with analyzer WBC (0 ×10⁹/L). Verify slide ID and recount.`, "morphWbcEstTotal");
      } else if (analyzer !== null && analyzer > 0) {
        const loRaw = analyzer * (1 - estTol / 100);
        const hiRaw = analyzer * (1 + estTol / 100);
        const lo = roundTo(loRaw, 1);
        const hi = roundTo(hiRaw, 1);
        const ok = estRaw >= loRaw - 1e-9 && estRaw <= hiRaw + 1e-9;
        wbcEstimate = { est, analyzer, lo, hi, status: ok ? "pass" : "fail" };
        if (!ok) {
          addIssue(issues, "WARNING", "WBC Estimate QC", `PBF WBC estimate (${est}) falls outside ±${estTol}% of uncorrected analyzer WBC (${analyzer}; range ${lo}–${hi} ×10⁹/L). Verify slide ID, check monolayer, recount 10 fields, or remake smear.`, "morphWbcEstTotal");
        }
      } else {
        wbcEstimate = { est, analyzer: null, lo: null, hi: null, status: "computed" };
      }
    }

    const wbcFlags = Array.isArray(morph.wbcFlags) ? morph.wbcFlags : [];
    const edtaClumpsActive = Boolean(caseState?.specimen?.edtaClumpsSeen) || wbcFlags.includes("platelet_clumps");
    let pltEstimate = { est: null, analyzer: cbcEval.values.activePlt, lo: null, hi: null, status: "empty", avgPerHpf: null };
    const ptP = parseStrictNum(morph.pltEstTotal, "PLT Estimate QC", "PLT estimate count", "morphPltEstTotal", issues, { integer: true });
    const pfP = parseStrictNum(morph.pltEstFields, "PLT Estimate QC", "PLT estimate fields", "morphPltEstFields", issues, { gtZero: true, integer: true });
    if (!ptP.invalid && !pfP.invalid && ptP.value !== null && pfP.value !== null) {
      const avgRaw = ptP.value / pfP.value;
      const avgPerHpf = roundTo(avgRaw, 1);
      const estRaw = avgRaw * pltFactor;
      const est = roundTo(estRaw, 0);
      const analyzer = cbcEval.values.activePlt;
      if (edtaClumpsActive && !cbcEval.values.usingCitratePlt) {
        pltEstimate = { est, analyzer, lo: null, hi: null, status: "invalid", avgPerHpf };
        addIssue(issues, "WARNING", "PLT Estimate QC", `EDTA platelet clumps flagged — monolayer estimate (${est} ×10⁹/L; ${avgPerHpf}/HPF) cannot validate a clumped EDTA analyzer PLT. Recollect in 3.2% sodium citrate.`, "morphPltEstTotal");
      } else if (analyzer !== null && analyzer === 0 && estRaw > 0) {
        pltEstimate = { est, analyzer, lo: 0, hi: 0, status: "fail", avgPerHpf };
        addIssue(issues, "WARNING", "PLT Estimate QC", `PBF PLT estimate (${est} ×10⁹/L; ${avgPerHpf}/HPF) conflicts with analyzer PLT (0). Inspect feathered edge or verify slide ID.`, "morphPltEstTotal");
      } else if (analyzer !== null && analyzer > 0) {
        const loRaw = analyzer * (1 - estTol / 100);
        const hiRaw = analyzer * (1 + estTol / 100);
        const lo = roundTo(loRaw, 0);
        const hi = roundTo(hiRaw, 0);
        const ok = estRaw >= loRaw - 1e-9 && estRaw <= hiRaw + 1e-9;
        const sourceLabel = cbcEval.values.usingCitratePlt ? "citrate-corrected active PLT (note: adjust ×1.1 if estimating on a citrate smear)" : "active PLT";
        pltEstimate = { est, analyzer, lo, hi, status: ok ? "pass" : "fail", avgPerHpf };
        if (!ok) {
          addIssue(issues, "WARNING", "PLT Estimate QC", `PBF PLT estimate (${est} ×10⁹/L; ${avgPerHpf}/HPF) falls outside ±${estTol}% of ${sourceLabel} (${analyzer}; range ${lo}–${hi}). Inspect feathered edge for clumps/fibrin or verify slide ID.`, "morphPltEstTotal");
        }
      } else {
        pltEstimate = { est, analyzer: null, lo: null, hi: null, status: "computed", avgPerHpf };
      }
    }

    const rawTargetStr = morph.diffTarget === null || morph.diffTarget === undefined ? "100" : String(morph.diffTarget).trim();
    const diffTargetValid = rawTargetStr === "" || rawTargetStr === "100" || rawTargetStr === "200";
    if (!diffTargetValid) {
      addIssue(issues, "ERROR", "WBC Differential", `Invalid differential target "${rawTargetStr}". Use 100 or 200 cells.`, "morphDiffTarget");
    }
    const diffTarget = rawTargetStr === "200" ? 200 : 100;
    const isPedsOrNewborn = caseState?.patient?.populationProfile === "newborn" || caseState?.patient?.populationProfile === "pediatric";
    const rawDiff = isPlainObj(morph.diffCounts) ? morph.diffCounts : {};
    let diffTotal = 0;
    let hasAnyDiff = false;
    let hasInvalidDiff = false;
    const diffRows = Config.WBC_DIFF_CELLS.map((cell) => {
      const targetId = `diff${cell.key[0].toUpperCase()}${cell.key.slice(1)}`;
      const parsed = parseStrictNum(rawDiff[cell.key], "WBC Differential", `${cell.label} count`, targetId, issues, { min: 0, integer: true, integerSeverity: "ERROR" });
      if (parsed.present) hasAnyDiff = true;
      if (parsed.invalid) {
        hasInvalidDiff = true;
        return { ...cell, count: 0 };
      }
      const count = parsed.value ?? 0;
      diffTotal += count;
      return { ...cell, count };
    });
    const effWbc = cbcEval.effectiveWbcForDiff;
    const diffComplete = hasAnyDiff && !hasInvalidDiff && diffTotal === diffTarget;

    if (hasAnyDiff && !hasInvalidDiff && diffTotal !== diffTarget) {
      const msg = diffTotal === 0
        ? `Differential sums to 0 cells (target: ${diffTarget}). Enter counted cells to calculate percentages and absolute counts.`
        : `Differential sums to ${diffTotal} cells (target: ${diffTarget}). Percentages and absolute counts use current total.`;
      addIssue(issues, "WARNING", "WBC Differential", msg, "diffSegs");
    }

    const rawSegs = diffRows.find((c) => c.key === "segs")?.count ?? 0;
    const rawBands = diffRows.find((c) => c.key === "bands")?.count ?? 0;
    const anc = effWbc !== null && !hasInvalidDiff && diffTotal >= diffTarget
      ? roundTo(((rawSegs + rawBands) / diffTotal) * effWbc, 2)
      : null;

    const diffWithAbs = diffRows.map((row) => {
      const pct = !hasInvalidDiff && diffTotal > 0 ? roundTo((row.count / diffTotal) * 100, 1) : 0;
      const abs = !hasInvalidDiff && effWbc !== null && diffTotal > 0 ? roundTo((row.count / diffTotal) * effWbc, 2) : null;
      const pctRow = row.riPctCode ? cbcEval.rowMap.get(row.riPctCode) : null;
      const absRow = row.riAbsCode ? cbcEval.rowMap.get(row.riAbsCode) : null;
      const riPct = pctRow && (pctRow.refLow !== null || pctRow.refHigh !== null) ? [pctRow.refLow ?? 0, pctRow.refHigh ?? ""] : (isPedsOrNewborn ? null : row.riPct);
      const riAbs = absRow && (absRow.refLow !== null || absRow.refHigh !== null) ? [absRow.refLow ?? 0, absRow.refHigh ?? ""] : (isPedsOrNewborn ? null : row.riAbs);
      let absFlag = !hasInvalidDiff && abs !== null && absRow ? flagValue(abs, absRow) : "";
      if (row.key === "segs" && absFlag === "CRIT-L" && anc !== null && anc >= (absRow?.critLow ?? 0.5)) {
        absFlag = "L";
      }
      return { ...row, pct, abs, riPct, riAbs, absFlag };
    });

    if (anc !== null && anc < 0.5) {
      const msg = `Critical severe neutropenia (ANC ${anc} ×10⁹/L < 0.5). High infection risk — immediate clinical alert.`;
      criticals.push(msg);
      addIssue(issues, "ERROR", "Critical ANC", msg, "diffSegs");
    } else if (anc !== null && anc < 1.5) {
      const tier = anc < 1.0 ? "Moderate neutropenia (<1.0)" : "Mild neutropenia (1.0–1.49)";
      addIssue(issues, "WARNING", "Neutropenia", `${tier}: ANC ${anc} ×10⁹/L.`, "diffSegs");
    }

    const getCell = (k) => diffWithAbs.find((c) => c.key === k) || { count: 0, pct: 0, abs: null };
    const blastsCount = getCell("blasts").count;
    const promyelosCount = getCell("promyelos").count;
    const blastsPct = getCell("blasts").pct;
    const promyelosPct = getCell("promyelos").pct;
    const blastEqCount = blastsCount + promyelosCount;
    const blastEqPct = diffTotal > 0 ? roundTo((blastEqCount / diffTotal) * 100, 1) : 0;
    const blastThreshCount = Math.ceil(diffTarget * 0.2);
    const aplConcern = !hasInvalidDiff && promyelosCount > 0 && (wbcFlags.includes("auer_rods") || (diffTotal >= diffTarget ? promyelosPct >= 20 : promyelosCount >= blastThreshCount));
    const acuteLeukemiaBlasts = !hasInvalidDiff && (diffTotal >= diffTarget ? blastsPct >= 20 : blastsCount >= blastThreshCount);
    const acuteLeukemiaBlastEq = !hasInvalidDiff && !aplConcern && !acuteLeukemiaBlasts && blastsCount > 0 && promyelosCount > 0 && (diffTotal >= diffTarget ? blastEqPct >= 20 : blastEqCount >= blastThreshCount);

    if (acuteLeukemiaBlasts) {
      const pctNote = diffTotal >= diffTarget ? `${blastsPct}% (≥20%)` : `${blastsCount}/${diffTarget} target (≥20% of target)`;
      const msg = `Blasts ${pctNote}: acute leukemia threshold. Immediate Hematopathologist Referral (HR) and flow cytometry workup.`;
      criticals.push(msg);
      hrTriggers.push(`Blasts ${blastsPct}%`);
      addIssue(issues, "ERROR", "Blasts ≥20%", msg, "diffBlasts");
    } else if (acuteLeukemiaBlastEq) {
      const pctNote = diffTotal >= diffTarget ? `${blastEqPct}%` : `${blastEqCount}/${diffTarget} target`;
      const msg = `Blast-equivalents (blasts ${blastsCount} + promyelocytes ${promyelosCount} = ${pctNote}): acute leukemia threshold. Immediate Hematopathologist Referral (HR) and rule out APL.`;
      criticals.push(msg);
      hrTriggers.push(`Blast-equivalents ${blastEqPct}%`);
      addIssue(issues, "ERROR", "Blasts + Promyelocytes ≥20%", msg, "diffBlasts");
    } else if (!hasInvalidDiff && blastsCount > 0) {
      hrTriggers.push(`Circulating blasts (${blastsCount} cell${blastsCount === 1 ? "" : "s"}, ${blastsPct}%)`);
      addIssue(issues, "ERROR", "Circulating Blasts", `Circulating blasts detected (${blastsCount} counted). Immediate Hematopathologist Referral (HR) required.`, "diffBlasts");
    }

    if (aplConcern) {
      const msg = `Abnormal promyelocytes (${promyelosPct}% / ${promyelosCount} counted): blast-equivalent threshold — urgently rule out Acute Promyelocytic Leukemia (APL, PML::RARA) and DIC.`;
      criticals.push(msg);
      hrTriggers.push(`Promyelocytes ${promyelosPct}% (Rule out APL)`);
      addIssue(issues, "ERROR", "Rule Out APL", msg, "diffPromyelos");
    } else if (!hasInvalidDiff && !acuteLeukemiaBlastEq && promyelosCount > 0) {
      hrTriggers.push(`Circulating promyelocytes (${promyelosCount} cell${promyelosCount === 1 ? "" : "s"}, ${promyelosPct}%)`);
      addIssue(issues, "WARNING", "Circulating Promyelocytes", `Circulating promyelocytes detected (${promyelosCount} counted, ${promyelosPct}%). Hematopathologist Referral (HR) recommended to exclude early APL or left shift.`, "diffPromyelos");
    }

    const validWbcFlagKeys = new Set(Config.WBC_MORPH_FLAGS.map((f) => f.key));
    const unknownWbcFlags = wbcFlags.filter((k) => !validWbcFlagKeys.has(k));
    if (unknownWbcFlags.length > 0) {
      addIssue(issues, "WARNING", "Morphology Flags", `Unrecognized WBC morphology flag(s): ${unknownWbcFlags.join(", ")}.`, "morphWbcFlags");
    }

    if (wbcFlags.includes("hairy_cells")) {
      hrTriggers.push("Hairy / villous lymphocytes");
      addIssue(issues, "WARNING", "Hairy / Villous Lymphocytes", "Hairy/villous lymphocytes noted — recommend peripheral blood flow cytometry and BRAF V600E testing.", "morphWbcFlags");
    }

    if (!hasInvalidDiff && diffTotal >= diffTarget && getCell("bands").pct > 10) {
      addIssue(issues, "INFO", "Left Shift", `Elevated band neutrophils (${getCell("bands").pct}%) — left shift.`, "diffBands");
    }
    if (!hasInvalidDiff && !isPedsOrNewborn && diffTotal >= diffTarget && getCell("lymphs").abs !== null && getCell("lymphs").abs > 5.0) {
      hrTriggers.push(`Absolute lymphocytosis (${getCell("lymphs").abs} ×10⁹/L)`);
      addIssue(issues, "WARNING", "Lymphocytosis", `Absolute lymphocytosis (${getCell("lymphs").abs} ×10⁹/L > 5.0). Evaluate for reactive vs CLL (smudge cells, flow cytometry).`, "diffLymphs");
    }
    if (wbcFlags.includes("platelet_clumps") && num(caseState?.specimen?.citrateRecollectPlt) === null) {
      addIssue(issues, "WARNING", "EDTA Pseudothrombocytopenia", "Platelet clumps/satellitism noted on PBF: recollect in 3.2% sodium citrate and multiply analyzer PLT × 1.1.", "spCitrateRecollectPlt");
    }

    const poikRaw = isPlainObj(morph.poikilocytes) ? morph.poikilocytes : {};
    const poikGrades = {};
    let hasSchistocytes = false;
    Config.POIKILOCYTES.forEach((p) => {
      const parsed = parseStrictNum(poikRaw[p.key], "Poikilocytes", `${p.label} count`, `poik_${p.key}`, issues, { min: 0 });
      if (parsed.invalid) {
        poikGrades[p.key] = { avg: null, grade: "" };
        return;
      }
      const v = parsed.value;
      const grade = v !== null && v > 0 ? gradePoikilocyte(v, p.tier, poikStd, p.key) : "";
      poikGrades[p.key] = { avg: v, grade };
      if (p.key === "schistocyte" && v !== null && v > 0) {
        const icshPct = (v / 200) * 100;
        if (poikStd === "icsh" && icshPct < 1) {
          hrTriggers.push(`Schistocytes <1% (${grade})`);
          addIssue(issues, "WARNING", "Schistocytes", `Occasional schistocytes (${v}/HPF ≈ ${roundTo(icshPct, 2)}%, below ICSH 1% threshold). Correlate with PLT, hemolysis labs, and repeat smear.`, `poik_${p.key}`);
        } else {
          hasSchistocytes = true;
          const msg = `CRITICAL: Schistocytes present (${v}/HPF, ${grade}). Suspect MAHA (DIC, TTP, HUS, HELLP) — check PLT, coagulation panel, LDH, and haptoglobin immediately!`;
          criticals.push(msg);
          hrTriggers.push(`Schistocytes (${grade})`);
          addIssue(issues, "ERROR", "Schistocytes", msg, `poik_${p.key}`);
        }
      } else if (p.key === "sickle" && v !== null && v > 0) {
        hrTriggers.push(`Sickle cells (${grade})`);
        addIssue(issues, "WARNING", "Sickle Cells", `Sickle cells (${v}/HPF, ${grade}) significant even in low numbers. Confirm Hb S / electrophoresis history.`, `poik_${p.key}`);
      }
    });
    if (stainKey === "water_drying" && ((poikGrades.echinocyte?.avg ?? 0) > 0 || (poikGrades.stomatocyte?.avg ?? 0) > 0)) {
      addIssue(issues, "WARNING", "Drying Artefact", "Echinocytes/stomatocytes reported on a slide with water/drying artefact — verify on a freshly prepared air-dried smear before reporting.", "morphStainQuality");
    }

    if (morph.rouleaux) {
      hrTriggers.push("Rouleaux (HR required)");
      const salineNote = morph.agglutination ? " Perform saline replacement to distinguish rouleaux from true cold agglutination." : "";
      addIssue(issues, "WARNING", "Rouleaux", `Rouleaux reported: Abnormal, consistent with indices/high protein — Hematopathologist Referral (HR) required per BCIT SOP.${salineNote}`, "morphRouleaux");
    }
    const { hb, mcv, mchc, rdw, activePlt, reticAbs } = cbcEval.values;
    if (morph.agglutination) {
      if (morph.prewarmResolved) {
        if (mchc !== null && mchc > 380) {
          hrTriggers.push("Persistent high MCHC despite pre-warming");
          addIssue(issues, "ERROR", "Cold Agglutinin", `Pre-warm resolved flag is checked, but MCHC remains ${mchc} g/L (>380 g/L). Do NOT report warmed CBC until interference is resolved or saline replacement is performed.`, "cbcMchc");
        } else {
          addIssue(issues, "INFO", "Cold Agglutinin", "RBC agglutination resolved with 37 °C pre-warming — report warmed CBC results.", "morphAgglutination");
        }
      } else {
        hrTriggers.push("RBC agglutination");
        addIssue(issues, "WARNING", "RBC Agglutination", "RBC agglutination observed (suspect Cold Agglutinin Disease): pre-warm EDTA sample to 37 °C for 15–30 min and rerun CBC.", "morphAgglutination");
      }
    } else if (morph.prewarmResolved) {
      addIssue(issues, "INFO", "Cold Agglutinin", "37 °C pre-warm resolved flag is checked without RBC agglutination selected — verify smear finding.", "morphPrewarm");
    }

    const inclusions = Array.isArray(morph.inclusions) ? morph.inclusions : [];
    const validInclusionKeys = new Set(Config.RBC_INCLUSIONS.map((i) => i.key));
    const unknownInclusions = inclusions.filter((k) => !validInclusionKeys.has(k));
    if (unknownInclusions.length > 0) {
      addIssue(issues, "WARNING", "Morphology Flags", `Unrecognized RBC inclusion flag(s): ${unknownInclusions.join(", ")}.`, "morphWbcFlags");
    }
    if (wbcFlags.includes("auer_rods")) {
      hrTriggers.push("Auer rods (AML/APL emergency)");
      criticals.push("Auer rods identified: myeloid acute leukemia (rule out APL/t(15;17) immediately due to DIC bleeding risk).");
      addIssue(issues, "ERROR", "Auer Rods", "Auer rods confirm myeloid lineage (AML). Immediately evaluate for Acute Promyelocytic Leukemia (APL) & DIC.", "morphWbcFlags");
    }

    let parasitemiaPct = null;
    const speciesStr = String(morph.parasiteSpecies || "").trim();
    const isBabesia = /babesia/i.test(speciesStr);
    if (!morph.parasitesSeen && speciesStr !== "") {
      addIssue(issues, "WARNING", "Parasites", `Suspected parasite species "${speciesStr}" entered, but Intraerythrocytic Parasites checkbox is unchecked.`, "morphParasites");
    }
    if (morph.parasitesSeen) {
      const infP = parseStrictNum(morph.parasiteInfectedRbcs, "Parasitemia", "Infected RBC count", "morphParasiteInf", issues, { min: 0 });
      const totP = parseStrictNum(morph.parasiteTotalRbcs, "Parasitemia", "Total RBCs counted", "morphParasiteTot", issues, { gtZero: true });
      if (infP.invalid || totP.invalid) {
        hrTriggers.push("Intraerythrocytic parasites seen (verify count)");
      } else if (infP.value !== null && totP.value !== null) {
        if (infP.value > totP.value) {
          hrTriggers.push("Intraerythrocytic parasites seen (verify count)");
          addIssue(issues, "ERROR", "Parasitemia", `Infected RBC count (${infP.value}) cannot exceed total RBCs counted (${totP.value}).`, "morphParasiteInf");
        } else {
          if (totP.value < 1000) {
            addIssue(issues, "WARNING", "Parasitemia", `Only ${totP.value} RBCs counted (<1000 minimum recommended for accurate % parasitemia).`, "morphParasiteTot");
          }
          const rawPct = (infP.value / totP.value) * 100;
          parasitemiaPct = roundTo(rawPct, 2);
          if (infP.value === 0) {
            hrTriggers.push("Intraerythrocytic parasites flagged (0 infected counted)");
            addIssue(issues, "WARNING", "Parasitemia", "Parasites checkbox is checked, but infected RBC count is 0. Verify smear or uncheck.", "morphParasiteInf");
          } else if (rawPct >= 5) {
            const label = isBabesia ? "severe Babesia infection" : "severe P. falciparum malaria";
            const msg = `CRITICAL: Severe parasitemia ${parasitemiaPct}% (≥5%). Urgent medical alert for ${label}.`;
            criticals.push(msg);
            hrTriggers.push(`${isBabesia ? "Babesia" : "Malaria"} parasitemia ${parasitemiaPct}%`);
            addIssue(issues, "ERROR", "Parasitemia", msg, "morphParasiteInf");
          } else if (rawPct >= 2) {
            hrTriggers.push(`Parasitemia ${parasitemiaPct}%`);
            addIssue(issues, "WARNING", "Parasitemia", `High parasitemia ${parasitemiaPct}% (≥2%). Confirm speciation (thick/thin Giemsa + rapid Ag / Alethia DNA).`, "morphParasiteInf");
          } else {
            hrTriggers.push(`Intraerythrocytic parasites (${parasitemiaPct}%)`);
            addIssue(issues, "INFO", "Parasitemia", `Parasitemia ${parasitemiaPct}% (<2%). Confirm speciation (thick/thin Giemsa; differentiate Babesia vs Plasmodium).`, "morphParasiteInf");
          }
        }
      } else {
        hrTriggers.push("Intraerythrocytic parasites seen");
        addIssue(issues, "WARNING", "Parasites", "Parasites flagged — count ring forms per ≥1000 RBCs for % parasitemia and differentiate Babesia (tetrads, neg. malaria RDT).", "morphParasiteInf");
      }
    }

    const impressions = [];
    const { mentzerIndex, transferrinSat } = cbcEval.calculated;
    const { ferritin, b12, folate, ldh, haptoglobin, indirectBili } = cbcEval.markers || {};
    const validManRetic = manualEval?.retic?.qcOk === true ? manualEval.retic : null;
    const effectiveReticAbs = reticAbs ?? validManRetic?.absE9L ?? null;
    const reticRpiOkForHemolysis = reticAbs !== null || validManRetic?.rpi === null || validManRetic?.rpi === undefined || validManRetic.rpi >= 2.0;
    const hbLowRef = cbcEval.rowMap.get("HB")?.refLow ?? 120;
    const wbcLowRef = cbcEval.rowMap.get("WBC")?.refLow ?? 4.0;
    const wbcHighRef = cbcEval.rowMap.get("WBC")?.refHigh ?? 11.0;
    const pltLowRef = cbcEval.rowMap.get("PLT")?.refLow ?? 150;
    const mcvLowRef = cbcEval.rowMap.get("MCV")?.refLow ?? 80;
    const mcvHighRef = cbcEval.rowMap.get("MCV")?.refHigh ?? 100;
    const rdwHighRef = cbcEval.rowMap.get("RDW")?.refHigh ?? 14.5;
    const reticAbsHighRef = cbcEval.rowMap.get("RET_ABS")?.refHigh ?? 115;
    const isAnemic = hb !== null && hb < hbLowRef;
    const isPancytopenic = isAnemic && effWbc !== null && effWbc < wbcLowRef && activePlt !== null && activePlt < pltLowRef;
    const hasHemolysisLabs = (ldh !== null && ldh > 250) || (haptoglobin !== null && haptoglobin < 0.3) || (indirectBili !== null && indirectBili > 17);
    const smudgeP = parseStrictNum(morph.smudgeCells, "Smudge Cells", "Smudge cell count", "morphSmudge", issues, { min: 0 });
    const smudgeCount = !smudgeP.invalid && smudgeP.value !== null ? smudgeP.value : 0;

    let emittedHemolysis = false;
    let emittedMega = false;

    if (isPancytopenic) {
      impressions.push({ title: "Pancytopenia / Bone Marrow Failure Pattern", tone: "err", detail: "Low Hb, WBC, and PLT for patient profile. Differential: aplastic anemia, MDS, acute leukemia, megaloblastic anemia, hypersplenism (BM biopsy / HR)." });
    }

    if (isAnemic && mcv !== null) {
      if (cbcEval.histogramPattern?.code === "C_artefact") {
        impressions.push({ title: "Anemia Classification Held (Agglutination / High MCHC Artefact)", tone: "warn", detail: "MCV/MCHC are unreliable due to cold agglutination or analytical interference (MCHC >380 g/L). Pre-warm 37 °C / resolve interference before classifying." });
      } else if (mcv < mcvLowRef) {
        if (ferritin !== null && ferritin >= 100) {
          impressions.push({ title: "Anemia of Inflammation (AI) / Non-IDA Microcytic Pattern", tone: "info", detail: `Microcytic (${mcv} fL) with ferritin ${ferritin} µg/L (≥100). Consider AI/CKD, thalassemia, sideroblastic anemia, or mixed IDA + inflammation.` });
        } else if (ferritin !== null && ferritin >= 30 && ferritin < 100 && transferrinSat !== null && transferrinSat < 15) {
          impressions.push({ title: "Possible Iron Deficiency with Concurrent Inflammation", tone: "warn", detail: `Microcytic (${mcv} fL) with indeterminate ferritin (${ferritin} µg/L, 30–99) and low TSAT (${transferrinSat}% < 15%). Check soluble transferrin receptor / CRP.` });
        } else if ((ferritin !== null && ferritin < 30) || (ferritin === null && ((transferrinSat !== null && transferrinSat < 15) || (mentzerIndex !== null && mentzerIndex > 13 && rdw !== null && rdw > rdwHighRef)))) {
          impressions.push({ title: "Iron Deficiency Anemia (IDA)", tone: "warn", detail: `Microcytic (${mcv} fL)${mentzerIndex !== null ? `, Mentzer ${mentzerIndex}` : ""}${transferrinSat !== null ? `, TSAT ${transferrinSat}%` : ""}${ferritin !== null ? `, ferritin ${ferritin} µg/L` : ""}. Follow up iron panel/GI blood loss.` });
        } else if ((mentzerIndex !== null && mentzerIndex < 13) || (rdw !== null && rdw <= rdwHighRef)) {
          const homoNote = rdw !== null && rdw <= rdwHighRef ? " homogeneous" : "";
          const mentzerNote = mentzerIndex !== null ? `, Mentzer ${mentzerIndex}${mentzerIndex < 13 ? " <13" : ""}` : "";
          impressions.push({ title: "Thalassemia Trait (Differential)", tone: "info", detail: `Microcytic${homoNote} (${mcv} fL, RDW ${rdw ?? "?"}%${mentzerNote}). Consider Hb electrophoresis/HPLC.` });
        } else {
          impressions.push({ title: "Microcytic Anemia Workup", tone: "info", detail: "Differential: IDA, Anemia of Inflammation (AI), thalassemia, sideroblastic anemia, lead toxicity (check ferritin, TIBC, retic, Hb electrophoresis)." });
        }
      } else if (mcv > mcvHighRef) {
        const hasMegaMorph = (poikGrades.macro_ovalocyte?.avg ?? 0) > 0 || wbcFlags.includes("hyperseg_neut");
        if (hasMegaMorph || (b12 !== null && b12 < 150) || (folate !== null && folate < 10)) {
          emittedMega = true;
          impressions.push({ title: "Megaloblastic Anemia", tone: "warn", detail: "Macrocytic with oval-macrocytes/hypersegmented neutrophils or low B₁₂/folate. Check B₁₂, folate, MMA, homocysteine." });
        } else {
          impressions.push({ title: "Non-Megaloblastic Macrocytic Anemia", tone: "info", detail: "Differential: liver disease, alcohol, reticulocytosis, MDS, hypothyroidism, drugs (check retics, LFTs, TSH)." });
        }
      } else {
        if ((effectiveReticAbs !== null && effectiveReticAbs > reticAbsHighRef && reticRpiOkForHemolysis) || hasHemolysisLabs || hasSchistocytes) {
          emittedHemolysis = true;
          impressions.push({ title: "Normocytic — Hemolytic / Acute Blood Loss Pattern", tone: "warn", detail: "Elevated reticulocytes or hemolysis markers. Review DAT, LDH, haptoglobin, bilirubin, and poikilocytes." });
        } else if (!isPancytopenic) {
          impressions.push({ title: "Normocytic Hypoproliferative / Mixed Anemia", tone: "info", detail: "Differential: Anemia of Inflammation/CKD, early IDA, acute bleeding before retic rise, or marrow suppression." });
        }
      }
    }

    if (!emittedHemolysis && hasHemolysisLabs) {
      impressions.push({ title: "Hemolysis Markers Abnormal", tone: "warn", detail: "Elevated LDH/indirect bilirubin or low haptoglobin detected outside a normocytic anemia branch. Review DAT, reticulocytes, and PBF for spherocytes/schistocytes." });
    }
    if (!emittedMega) {
      if ((b12 !== null && b12 < 150) || (folate !== null && folate < 10)) {
        impressions.push({ title: "Low Vitamin B₁₂ / Folate", tone: "warn", detail: "Deficient B₁₂ (<150 pmol/L) or folate (<10 nmol/L) — can occur with masked/normal MCV (e.g., mixed iron deficiency). Check MMA and homocysteine." });
      } else if (b12 !== null && b12 >= 150 && b12 < 220) {
        impressions.push({ title: "Borderline Vitamin B₁₂ (150–219 pmol/L)", tone: "info", detail: "Indeterminate B₁₂ level — order methylmalonic acid (MMA) or homocysteine to evaluate functional deficiency." });
      }
    }
    if (ferritin !== null && ((ferritin >= 300) || (ferritin >= 200 && transferrinSat !== null && transferrinSat >= 45))) {
      impressions.push({ title: "Elevated Ferritin / Possible Iron Overload", tone: "info", detail: `Ferritin ${ferritin} µg/L${transferrinSat !== null ? ` (TSAT ${transferrinSat}%)` : ""} — consider acute-phase inflammation, liver disease, transfusional overload, or hereditary hemochromatosis.` });
    }

    if ((poikGrades.spherocyte?.avg ?? 0) > 0 && (mchc ?? 0) > 360) {
      impressions.push({ title: "Spherocytosis (HS vs Warm AIHA)", tone: "warn", detail: "Spherocytes + ↑ MCHC. Perform DAT (Blood Bank) to separate immune (AIHA) from hereditary spherocytosis (EMA binding)." });
    }
    if ((poikGrades.bite_blister?.avg ?? 0) > 0 || inclusions.includes("heinz")) {
      impressions.push({ title: "Oxidative Hemolysis (G6PD Pattern)", tone: "warn", detail: "Bite/blister cells or Heinz bodies — check G6PD activity (wait post-acute crisis) and oxidant drug history." });
    }
    if ((poikGrades.dacryocyte?.avg ?? 0) > 0 && cbcEval.values.nrbcPer100 !== null && cbcEval.values.nrbcPer100 > 0) {
      impressions.push({ title: "Leukoerythroblastic / Myelophthisic Clue", tone: "warn", detail: "Teardrops + circulating nRBCs suggest marrow fibrosis/infiltration (check JAK2 V617F / BM biopsy)." });
    }
    if (wbcFlags.includes("pelger_huet")) {
      impressions.push({ title: "Pseudo-Pelger-Huët / Granulocytic Dysplasia", tone: "warn", detail: "Bilobed hyposegmented neutrophils — correlate with cytopenias to separate MDS/acquired dysplasia from benign inherited Pelger-Huët anomaly." });
    }
    if (wbcFlags.includes("toxic_gran") && ((!hasInvalidDiff && diffTotal >= diffTarget && getCell("bands").pct > 10) || (effWbc !== null && effWbc > wbcHighRef))) {
      impressions.push({ title: "Reactive Neutrophilia / Left Shift", tone: "info", detail: "Toxic granulation/Döhle bodies/vacuoles with leukocytosis or left shift favors bacterial infection or acute inflammation." });
    }
    if (inclusions.includes("polychromasia")) {
      impressions.push({ title: "Polychromasia (Increased Reticulocytosis Clue)", tone: "info", detail: "Shift/polychromatophilic RBCs indicate active erythropoiesis (acute blood loss, hemolysis, or response to hematinic therapy). Correlate with absolute reticulocyte count." });
    }
    if (inclusions.includes("howell_jolly")) {
      impressions.push({ title: "Hyposplenism / Asplenia Clue (Howell-Jolly Bodies)", tone: "info", detail: "Nuclear DNA remnants suggest post-splenectomy state, functional hyposplenism (e.g., sickle cell disease), or severe megaloblastic anemia." });
    }
    if (inclusions.includes("basophilic_stippling")) {
      impressions.push({ title: "Basophilic Stippling", tone: "info", detail: "Precipitated RNA ribosomes — evaluate lead toxicity, thalassemia, sideroblastic anemia, or pyrimidine 5'-nucleotidase deficiency." });
    }
    if (inclusions.includes("pappenheimer")) {
      impressions.push({ title: "Siderotic Granules (Pappenheimer Bodies)", tone: "info", detail: "Confirm iron inclusions with Prussian blue (Perl's) stain — consider sideroblastic anemia, MDS, or hyposplenism." });
    }
    if (inclusions.includes("hbh")) {
      impressions.push({ title: "Hemoglobin H Disease (α-Thalassemia)", tone: "warn", detail: "Golf-ball Hb H inclusions on supravital stain indicate 3-gene α-thalassemia deletion." });
    }
    if (inclusions.includes("hbc_crystals")) {
      impressions.push({ title: "Hemoglobin C / SC Disease Clue", tone: "info", detail: "Intracellular hexagonal crystals — confirm via Hb HPLC / electrophoresis." });
    }
    if (inclusions.includes("cabot_rings")) {
      impressions.push({ title: "Cabot Rings (Dyserythropoiesis Clue)", tone: "info", detail: "Figure-eight/ringed mitotic spindle remnants suggest severe anemia, megaloblastic anemia, MDS, or lead toxicity." });
    }
    if (aplConcern) {
      impressions.push({ title: "Suspect Acute Promyelocytic Leukemia (APL)", tone: "err", detail: "Abnormal promyelocytes ≥20% or with Auer rods. Medical emergency: check PML::RARA, coagulation panel, and DIC status immediately." });
    } else if (acuteLeukemiaBlasts || acuteLeukemiaBlastEq) {
      impressions.push({ title: wbcFlags.includes("auer_rods") ? "Acute Myeloid Leukemia (AML)" : (acuteLeukemiaBlastEq ? "Acute Leukemia (≥20% Blast-Equivalents)" : "Acute Leukemia (≥20% Blasts)"), tone: "err", detail: "Urgent flow cytometry, cytogenetics, and molecular profiling." });
    } else if (wbcFlags.includes("hairy_cells")) {
      impressions.push({ title: "Suspect Hairy Cell Leukemia / Splenic Lymphoma", tone: "warn", detail: "Hairy/villous lymphocytes noted — recommend peripheral blood flow cytometry and BRAF V600E testing." });
    } else if (!hasInvalidDiff && diffTotal >= diffTarget && effWbc !== null && effWbc > 25 && getCell("myelos").count > 0 && getCell("basos").pct >= 2) {
      impressions.push({ title: "Myeloproliferative Pattern (Rule Out CML)", tone: "warn", detail: "Marked leukocytosis with myelocyte bulge and basophilia — test BCR::ABL1." });
    } else if (!hasInvalidDiff && !isPedsOrNewborn && diffTotal >= diffTarget && (getCell("lymphs").abs ?? 0) > 5.0 && (wbcFlags.includes("smudge_many") || smudgeCount >= 20)) {
      impressions.push({ title: "CLL / Mature Lymphoid Neoplasm Pattern", tone: "warn", detail: "Persistent absolute lymphocytosis + smudge cells — recommend peripheral blood flow cytometry." });
    }

    return {
      slideInfo,
      stainInfo,
      filmUnacceptable,
      wbcEstimate,
      pltEstimate,
      diffTotal,
      diffTarget,
      diffComplete,
      diffInvalid: hasInvalidDiff,
      hasAnyDiff,
      diffRows: diffWithAbs,
      anc,
      poikGrades,
      hasSchistocytes,
      parasitemiaPct,
      impressions,
      hrTriggers,
      criticals,
      issues,
    };
  };

  const evaluateManual = (caseState, cbcEval, settings, library = []) => {
    const man = caseState?.manual || {};
    const cbc = caseState?.cbc || {};
    const sp = caseState?.specimen || {};
    const issues = [];
    const hrTriggers = [];
    const hemoQcLimit = getSetting(settings, "hemoQcPct");
    const bfTbl = Array.isArray(library) ? library.find((t) => t.table === "RI-BF-MAN") : null;
    const bfMap = new Map();
    (bfTbl?.rows || []).forEach((r) => {
      bfMap.set(String(r.code || "").toUpperCase(), r);
    });
    const csfRefHigh = bfMap.get("CSF_WBC")?.refHigh ?? 5;
    const csfCritHigh = bfMap.get("CSF_WBC")?.critHigh ?? 10;
    const serRefHigh = bfMap.get("SER_WBC")?.refHigh ?? 1000;
    const synRefHigh = bfMap.get("SYN_WBC")?.refHigh ?? 200;
    const retQcLimit = bfMap.get("RET_QC")?.refHigh ?? 25;
    const pcvQcLimit = bfMap.get("PCV_QC")?.refHigh ?? 0.01;
    const esrStabLimit = bfMap.get("ESR_STAB")?.refHigh ?? 4;

    const fluidKey = man.hemoFluidType;
    const validFluidType = !fluidKey || hasOwn(Config.BODY_FLUID_TYPES, fluidKey);
    if (!validFluidType) {
      addIssue(issues, "ERROR", "Hemocytometer Fluid", `Unknown fluid type "${fluidKey}". Select Peripheral Blood, CSF, Serous, or Synovial.`, "manFluidType");
    }
    const bfMeta = validFluidType && fluidKey ? Config.BODY_FLUID_TYPES[fluidKey] : Config.BODY_FLUID_TYPES.peripheral_blood;
    const fmtFailDiff = (rawVal, roundedVal, limit, dec = 2) => (roundedVal <= limit ? rawVal.toFixed(dec) : String(roundedVal));

    const s1P = parseStrictNum(man.hemoSide1, "Hemocytometer Input", "Side 1 count", "manHemoSide1", issues, { min: 0, integer: true, integerSeverity: "INFO" });
    const s2P = parseStrictNum(man.hemoSide2, "Hemocytometer Input", "Side 2 count", "manHemoSide2", issues, { min: 0, integer: true, integerSeverity: "INFO" });
    const dilP = parseStrictNum(man.hemoDilution, "Hemocytometer Input", "Hemocytometer dilution", "manHemoDil", issues, { gtZero: true });
    const sqP = parseStrictNum(man.hemoSquares, "Hemocytometer Input", "Hemocytometer squares", "manHemoSq", issues, { gtZero: true });
    const depthP = parseStrictNum(man.hemoDepth, "Hemocytometer Input", "Chamber depth", "manHemoSide1", issues, { gtZero: true });

    let hemocytometer = { status: "empty", avg: null, diffPctMax: null, diffPctMean: null, qcOk: null, tncE6L: null, tncE9L: null, tncDisplay: null, rbcE6L: null, rbcQcOk: null, rbcDiffPct: null, correctedCsfWbc: null, bfInterpretation: "", crystalNote: "", appearanceNote: "", unit: bfMeta.unit };

    if ((s1P.present && !s2P.present) || (!s1P.present && s2P.present)) {
      addIssue(issues, "WARNING", "Hemocytometer Input", "Enter both Side 1 and Side 2 counts to verify duplicate chamber QC.", "manHemoSide1");
    }

    let wbcQcOk = null;
    let wbcTncE6L = null;
    let wbcTncE9L = null;
    let wbcTncDisplay = null;
    let wbcAvg = null;
    let wbcDiffPctMax = null;
    let wbcDiffPctMean = null;
    let wbcStatus = "empty";
    let bfInterpretation = "";

    if (validFluidType && !s1P.invalid && !s2P.invalid && s1P.value !== null && s2P.value !== null) {
      if (dilP.invalid || sqP.invalid || depthP.invalid || dilP.value === null || sqP.value === null || depthP.value === null) {
        addIssue(issues, "ERROR", "Hemocytometer Input", "Hemocytometer counts must be ≥0 and dilution, squares, and depth must be >0.", "manHemoSide1");
      } else {
        const avgRaw = (s1P.value + s2P.value) / 2;
        wbcAvg = roundTo(avgRaw, 2);
        const maxVal = Math.max(s1P.value, s2P.value);
        const diff = Math.abs(s1P.value - s2P.value);
        const diffPctMaxRaw = maxVal > 0 ? (diff / maxVal) * 100 : 0;
        const diffPctMeanRaw = avgRaw > 0 ? (diff / avgRaw) * 100 : 0;
        wbcDiffPctMax = roundTo(diffPctMaxRaw, 1);
        wbcDiffPctMean = roundTo(diffPctMeanRaw, 1);
        wbcQcOk = diffPctMeanRaw <= hemoQcLimit + 1e-9;
        wbcTncE6L = roundTo((avgRaw * dilP.value) / (sqP.value * depthP.value), 1);
        const tncE9Raw = wbcTncE6L / 1000;
        wbcTncE9L = wbcTncE6L > 0 && roundTo(tncE9Raw, 2) === 0 ? roundTo(tncE9Raw, 3) : roundTo(tncE9Raw, 2);
        wbcTncDisplay = bfMeta.unit === "×10⁹/L" ? wbcTncE9L : wbcTncE6L;
        wbcStatus = wbcQcOk ? "pass" : "fail";
        if (!wbcQcOk) {
          const dispMean = fmtFailDiff(diffPctMeanRaw, wbcDiffPctMean, hemoQcLimit);
          addIssue(issues, "ERROR", "Hemocytometer QC", `Chamber sides differ by ${dispMean}% (mean basis; ${wbcDiffPctMax}% max basis), exceeding ±${hemoQcLimit}%. Clean, recharge, and repeat manual count.`, "manHemoSide1");
        }
      }
    }

    let rbcE6L = null;
    let rbcQcOk = null;
    let rbcDiffPct = null;
    const rs1P = parseStrictNum(man.hemoRbcSide1, "RBC Chamber Input", "RBC Side 1 count", "manRbcS1", issues, { min: 0, integer: true, integerSeverity: "INFO" });
    const rs2P = parseStrictNum(man.hemoRbcSide2, "RBC Chamber Input", "RBC Side 2 count", "manRbcS2", issues, { min: 0, integer: true, integerSeverity: "INFO" });
    const rDilP = parseStrictNum(man.hemoRbcDilution, "RBC Chamber Input", "RBC dilution", "manRbcDil", issues, { gtZero: true });
    const rSqP = parseStrictNum(man.hemoRbcSquares, "RBC Chamber Input", "RBC squares", "manRbcSq", issues, { gtZero: true });
    if ((rs1P.present && !rs2P.present) || (!rs1P.present && rs2P.present)) {
      addIssue(issues, "WARNING", "RBC Chamber Input", "Enter both RBC Side 1 and Side 2 counts to verify duplicate chamber QC.", "manRbcS1");
    }
    const validSqType = man.hemoRbcSquareType === "small" || man.hemoRbcSquareType === "large";
    if (!validSqType && (rs1P.present || rs2P.present)) {
      addIssue(issues, "ERROR", "RBC Chamber Input", `Invalid RBC square size "${man.hemoRbcSquareType}". Use "small" (0.04 mm²) or "large" (1.0 mm²).`, "manRbcSqType");
    }
    if (validFluidType && validSqType && !rs1P.invalid && !rs2P.invalid && rs1P.value !== null && rs2P.value !== null) {
      if (rDilP.invalid || rSqP.invalid || depthP.invalid || rDilP.value === null || rSqP.value === null || depthP.value === null) {
        addIssue(issues, "ERROR", "RBC Chamber Input", "RBC chamber counts must be ≥0 and RBC dilution, squares, and chamber depth must be >0.", "manRbcS1");
      } else {
        const sqArea = man.hemoRbcSquareType === "large" ? 1.0 : 0.04;
        const rAvgRaw = (rs1P.value + rs2P.value) / 2;
        const rDiffPctRaw = rAvgRaw > 0 ? (Math.abs(rs1P.value - rs2P.value) / rAvgRaw) * 100 : 0;
        rbcDiffPct = roundTo(rDiffPctRaw, 1);
        rbcQcOk = rDiffPctRaw <= hemoQcLimit + 1e-9;
        rbcE6L = roundTo((rAvgRaw * rDilP.value) / (rSqP.value * sqArea * depthP.value), 0);
        if (!rbcQcOk) {
          const dispRbc = fmtFailDiff(rDiffPctRaw, rbcDiffPct, hemoQcLimit);
          addIssue(issues, "ERROR", "RBC Hemocytometer QC", `RBC chamber sides differ by ${dispRbc}% (> ±${hemoQcLimit}%). Clean, recharge, and repeat.`, "manRbcS1");
        }
      }
    }

    let correctedCsfWbc = null;
    let csfOverCorrected = false;
    if (fluidKey === "csf") {
      const bWbcOvP = parseStrictNum(man.bfBloodWbc, "CSF Correction Input", "Blood WBC override", "manBfBloodWbc", issues, { min: 0 });
      const bRbcOvP = parseStrictNum(man.bfBloodRbc, "CSF Correction Input", "Blood RBC override", "manBfBloodRbc", issues, { gtZero: true });
      const bWbc = bWbcOvP.invalid ? null : (bWbcOvP.present ? bWbcOvP.value : cbcEval.values.wbc);
      const bRbc = bRbcOvP.invalid ? null : (bRbcOvP.present ? bRbcOvP.value : cbcEval.values.rbc);
      if (wbcQcOk === true && rbcQcOk === true && rbcE6L !== null && rbcE6L > 0 && bWbc !== null && bRbc !== null && bRbc > 0) {
        const expectedWbc = (bWbc * rbcE6L) / (bRbc * 1000);
        if (expectedWbc > wbcTncE6L) {
          csfOverCorrected = true;
          addIssue(issues, "WARNING", "CSF Traumatic Tap", `Traumatic-tap correction (${roundTo(expectedWbc, 1)} ×10⁶/L) exceeds measured CSF TNC (${wbcTncE6L} ×10⁶/L). Verify dilutions, blood counts, and RBC/WBC chamber accuracy before calling CSF normal.`, "manBfBloodWbc");
        }
        if (man.bfXanthochromia || man.bfTubeClearing === "consistent") {
          addIssue(issues, "WARNING", "CSF Traumatic Tap", "Traumatic-tap WBC subtraction applied despite xanthochromia or non-clearing bloody tubes (suspect SAH). Interpret corrected WBC with extreme caution.", "manBfXanthochromia");
        }
        correctedCsfWbc = roundTo(Math.max(0, wbcTncE6L - expectedWbc), 1);
      }
    }

    if (wbcStatus !== "empty") {
      if (!wbcQcOk) {
        bfInterpretation = fluidKey !== "peripheral_blood" ? "Held — hemocytometer chamber QC failed (clean, recharge, and repeat)." : "";
      } else if (fluidKey === "csf") {
        const effectiveWbc = correctedCsfWbc !== null ? correctedCsfWbc : wbcTncE6L;
        const isNewborn = cbcEval.profile.table === "RI-CBC-NP" && !cbcEval.profile.keyPrefix;
        const overNote = csfOverCorrected ? " (Over-corrected from raw TNC — verify before releasing.)" : "";
        if (isNewborn) {
          bfInterpretation = effectiveWbc > 30
            ? `Elevated neonatal CSF TNC (${effectiveWbc} ×10⁶/L > 30): evaluate for neonatal meningitis.${overNote}`
            : `Within neonatal CSF TNC interval (${effectiveWbc} ×10⁶/L; RI 0–30).${overNote}`;
        } else if (effectiveWbc > csfCritHigh) {
          bfInterpretation = `Elevated CSF TNC (${effectiveWbc} ×10⁶/L > ${csfCritHigh}): evaluate for meningitis/CNS process with 5-part cytospin diff & Gram stain.${overNote}`;
        } else if (effectiveWbc > csfRefHigh) {
          bfInterpretation = `Borderline elevated CSF TNC (${effectiveWbc} ×10⁶/L; adult RI 0–${csfRefHigh}, neonate up to 30).${overNote}`;
        } else {
          bfInterpretation = `Normal adult CSF TNC (${effectiveWbc} ×10⁶/L; RI 0–${csfRefHigh}).${overNote}`;
        }
      } else if (fluidKey === "serous") {
        bfInterpretation = wbcTncE6L > serRefHigh ? `Elevated serous WBC (${wbcTncE6L} ×10⁶/L > ${serRefHigh}): exudative/inflammatory/infectious process.` : `Serous WBC (${wbcTncE6L} ×10⁶/L ≤ ${serRefHigh}).`;
      } else if (fluidKey === "synovial") {
        if (wbcTncE6L > 50000) bfInterpretation = "Synovial WBC >50,000 ×10⁶/L: Septic arthritis (Group IV) until proven otherwise!";
        else if (wbcTncE6L >= 2000) bfInterpretation = "Synovial WBC 2,000–50,000 ×10⁶/L: Inflammatory (Group II/III — check crystals!).";
        else if (wbcTncE6L >= synRefHigh) bfInterpretation = `Synovial WBC ${synRefHigh}–2,000 ×10⁶/L: Non-inflammatory (Group I — OA/trauma).`;
        else bfInterpretation = `Normal synovial WBC (<${synRefHigh} ×10⁶/L).`;
      }
    }

    hemocytometer = { status: wbcStatus, avg: wbcAvg, diffPctMax: wbcDiffPctMax, diffPctMean: wbcDiffPctMean, qcOk: wbcQcOk, tncE6L: wbcTncE6L, tncE9L: wbcTncE9L, tncDisplay: wbcTncDisplay, rbcE6L, rbcQcOk, rbcDiffPct, correctedCsfWbc, bfInterpretation, crystalNote: "", appearanceNote: "", unit: bfMeta.unit };

    if (validFluidType && fluidKey !== "peripheral_blood" && man.bfAppearance && man.bfAppearance !== "clear") {
      if (man.bfAppearance === "cloudy") {
        hemocytometer.appearanceNote = "Cloudy/turbid fluid suggests elevated WBCs, bacteria, crystals, or high protein.";
        addIssue(issues, "INFO", "Fluid Appearance", hemocytometer.appearanceNote, "manBfAppearance");
      } else if (man.bfAppearance === "bloody") {
        hemocytometer.appearanceNote = "Bloody fluid — evaluate traumatic tap vs true hemorrhage (check Tube 1→4 clearing & RBC correction).";
        addIssue(issues, "INFO", "Fluid Appearance", hemocytometer.appearanceNote, "manBfAppearance");
        if (rbcQcOk === true && rbcE6L === 0) {
          addIssue(issues, "WARNING", "Fluid Appearance", "Fluid appearance is marked bloody, but RBC chamber count is 0. Verify specimen labeling and appearance.", "manRbcS1");
        }
      } else if (man.bfAppearance === "milky") {
        hemocytometer.appearanceNote = "Milky/chylous fluid — consider chylous (triglycerides) or pseudochylous (cholesterol) effusion.";
        addIssue(issues, "INFO", "Fluid Appearance", hemocytometer.appearanceNote, "manBfAppearance");
      } else if (man.bfAppearance === "xanthochromic") {
        hemocytometer.appearanceNote = "Xanthochromic appearance suggests in vivo RBC breakdown (SAH), hyperbilirubinemia, or high protein.";
        if (fluidKey === "csf" && !man.bfXanthochromia) {
          addIssue(issues, "WARNING", "CSF Xanthochromia", hemocytometer.appearanceNote, "manBfAppearance");
        } else {
          addIssue(issues, "INFO", "Fluid Appearance", hemocytometer.appearanceNote, "manBfAppearance");
        }
      }
    }

    if (man.bfCrystals && man.bfCrystals !== "none") {
      if (!hasOwn(Config.CRYSTAL_TYPES, man.bfCrystals)) {
        addIssue(issues, "ERROR", "Synovial Crystals", `Unknown crystal type "${man.bfCrystals}".`, "manBfCrystals");
      } else if (fluidKey !== "synovial") {
        addIssue(issues, "WARNING", "Synovial Crystals", `Crystal finding "${man.bfCrystals}" ignored on non-synovial fluid (${fluidKey}).`, "manBfCrystals");
      } else {
        hemocytometer.crystalNote = Config.CRYSTAL_TYPES[man.bfCrystals];
        if (man.bfCrystals === "msu") addIssue(issues, "INFO", "Synovial Crystals", "Monosodium urate (MSU) crystals identified — compatible with gout.", "manBfCrystals");
        else if (man.bfCrystals === "cppd") addIssue(issues, "INFO", "Synovial Crystals", "CPPD crystals identified — compatible with pseudogout.", "manBfCrystals");
        else if (man.bfCrystals === "cholesterol") addIssue(issues, "INFO", "Synovial Crystals", "Cholesterol crystals identified — associated with chronic inflammatory/rheumatoid effusions.", "manBfCrystals");
      }
    }

    let bfDiffTotal = 0;
    let hasBfDiff = false;
    let hasInvalidBfDiff = false;
    const bfDiff = isPlainObj(man.bfDiff) ? man.bfDiff : {};
    if (validFluidType && bfMeta.diffMode !== "none") {
      const bfKeys = bfMeta.diffMode === "5part"
        ? ["pmn", "lymph", "mono", "eos", "baso", "abnormal"]
        : ["pmn", "macrophageOther", "abnormal"];
      const allBfKeys = ["pmn", "lymph", "mono", "eos", "baso", "macrophageOther", "abnormal"];
      allBfKeys.filter((k) => !bfKeys.includes(k)).forEach((k) => {
        if (String(bfDiff[k] ?? "").trim() !== "") {
          addIssue(issues, "WARNING", "Body Fluid Diff", `Cytospin key "${k}" is not used in ${bfMeta.diffMode === "5part" ? "5-part" : "2-part"} mode and was ignored.`, "bfDiffPmn");
        }
      });
      const parsedBf = {};
      bfKeys.forEach((k) => {
        const parsed = parseStrictNum(bfDiff[k], "Body Fluid Diff", `Cytospin percentage (${k})`, "bfDiffPmn", issues, { min: 0, max: 100 });
        parsedBf[k] = parsed.value;
        if (parsed.invalid) {
          hasInvalidBfDiff = true;
        } else if (parsed.value !== null) {
          hasBfDiff = true;
          bfDiffTotal += parsed.value;
        }
      });
      bfDiffTotal = roundTo(bfDiffTotal, 2);
      if (hasBfDiff && !hasInvalidBfDiff && Math.abs(bfDiffTotal - 100) > 1e-6) {
        addIssue(issues, "WARNING", "Body Fluid Diff", `Cytospin ${bfMeta.diffMode === "5part" ? "5-part" : "2-part"} differential sums to ${bfDiffTotal}% (expected 100%).`, "bfDiffPmn");
      }
      if (!hasInvalidBfDiff && parsedBf.abnormal !== null && parsedBf.abnormal > 0) {
        hrTriggers.push(`Body fluid abnormal/malignant cells (${parsedBf.abnormal}%)`);
        addIssue(issues, "ERROR", "Body Fluid Abnormal Cells", `Abnormal/malignant cells reported on cytospin (${parsedBf.abnormal}%). Immediate Hematopathologist Referral (HR) required.`, "bfDiffAbn");
      }
      if (fluidKey === "csf" && !hasInvalidBfDiff && parsedBf.eos !== null && parsedBf.eos > 10) {
        addIssue(issues, "WARNING", "CSF Eosinophilia", `Elevated CSF eosinophils (${parsedBf.eos}% > 10%) — evaluate for parasitic infection, shunt/foreign body reaction, fungal, or drug etiology.`, "bfDiffEos");
      }
    }
    if (fluidKey === "csf" && man.bfXanthochromia) {
      if (man.bfAppearance === "clear") {
        addIssue(issues, "WARNING", "Fluid Appearance", "Appearance is set to clear while CSF xanthochromia is checked — verify supernatant color.", "manBfAppearance");
      }
      addIssue(issues, "WARNING", "CSF Xanthochromia", "Supernatant xanthochromia suggests subarachnoid hemorrhage (in vivo RBC breakdown) or hyperbilirubinemia/high protein — NOT a simple traumatic tap.", "manBfXanthochromia");
    }
    if (fluidKey === "csf" && man.bfTubeClearing === "consistent") {
      if (man.bfAppearance === "clear") {
        addIssue(issues, "WARNING", "Fluid Appearance", "Tube 1→4 consistent bloody clearing selected while appearance is marked clear — verify CSF tube observations.", "manBfTubeClearing");
      }
      addIssue(issues, "WARNING", "CSF Tube Clearing", "Bloody appearance unchanged from Tube 1 → Tube 4 favors subarachnoid hemorrhage over traumatic tap.", "manBfTubeClearing");
    }

    let retic = { status: "empty", relPct: null, absE9L: null, crc: null, maturationFactor: null, rpi: null, diffPct: null, qcOk: null, interpretation: "" };
    const r1P = parseStrictNum(man.reticSlide1, "Manual Retic Input", "Retic Slide 1 count", "manReticSlide1", issues, { min: 0, integer: true, integerSeverity: "INFO" });
    const r2P = parseStrictNum(man.reticSlide2, "Manual Retic Input", "Retic Slide 2 count", "manReticSlide2", issues, { min: 0, integer: true, integerSeverity: "INFO" });
    const perSlideP = parseStrictNum(man.reticRbcsPerSlide, "Manual Retic Input", "RBCs/slide", "manReticPerSlide", issues, { gtZero: true });
    if ((r1P.present && !r2P.present) || (!r1P.present && r2P.present)) {
      addIssue(issues, "WARNING", "Manual Retic Input", "Enter both Slide 1 and Slide 2 reticulocyte counts to verify duplicate slide QC.", "manReticSlide1");
    }
    if (!r1P.invalid && !r2P.invalid && r1P.value !== null && r2P.value !== null) {
      if (perSlideP.invalid || perSlideP.value === null) {
        addIssue(issues, "ERROR", "Manual Retic Input", "Reticulocyte counts must be ≥0 and RBCs/slide must be >0.", "manReticSlide1");
      } else if (r1P.value > perSlideP.value || r2P.value > perSlideP.value) {
        addIssue(issues, "ERROR", "Manual Retic Input", "Reticulocyte count per slide cannot exceed RBCs counted per slide.", "manReticSlide1");
      } else {
        if (perSlideP.value < 500) {
          addIssue(issues, "INFO", "Manual Retic Input", `Only ${perSlideP.value} RBCs/slide entered (standard SOP recommends ≥500 RBCs/slide, 1000 total).`, "manReticPerSlide");
        }
        const total = r1P.value + r2P.value;
        const totalRbcs = perSlideP.value * 2;
        const avg = total / 2;
        const diffPctRaw = avg > 0 ? (Math.abs(r1P.value - r2P.value) / avg) * 100 : 0;
        const diffPct = roundTo(diffPctRaw, 1);
        const qcOk = diffPctRaw <= retQcLimit + 1e-9;
        const relPct = roundTo((total / totalRbcs) * 100, 2);
        const rbcVal = cbcEval.values.rbc;
        const hctVal = cbcEval.values.hct;
        const absE9L = rbcVal !== null ? roundTo(relPct * rbcVal * 10, 0) : null;
        let crc = null;
        let maturationFactor = null;
        let rpi = null;
        let interpretation = "";
        if (!qcOk) {
          interpretation = "Held — duplicate slide QC failed (remix and recount).";
          const dispRet = fmtFailDiff(diffPctRaw, diffPct, retQcLimit);
          addIssue(issues, "WARNING", "Manual Retic QC", `Retic slide duplicates differ by ${dispRet}% (>${retQcLimit}% tolerance). Remix and recount 1000 RBCs.`, "manReticSlide1");
        } else if (hctVal !== null && hctVal > 0.45) {
          interpretation = "CRC/RPI applies to anemia (Hct ≤0.45 L/L); evaluate absolute reticulocyte count instead.";
          addIssue(issues, "INFO", "Manual Retic RPI", `Hct ${hctVal} L/L > 0.45 — CRC/RPI is reserved for anemia and was not calculated.`, "manReticSlide1");
        } else if (hctVal !== null && hctVal > 0) {
          crc = roundTo(relPct * (hctVal / 0.45), 2);
          maturationFactor = hctVal >= 0.40 ? 1.0 : (hctVal >= 0.30 ? 1.5 : (hctVal >= 0.20 ? 2.0 : 2.5));
          rpi = roundTo(crc / maturationFactor, 2);
          interpretation = rpi >= 2.0
            ? `Adequate marrow response (RPI ${rpi} ≥ 2.0): favors hemolysis or acute blood loss.`
            : `Inadequate marrow response (RPI ${rpi} < 2.0): favors hypoproliferative or ineffective erythropoiesis.`;
        }
        retic = { status: qcOk ? "pass" : "fail", relPct, absE9L, crc, maturationFactor, rpi, diffPct, qcOk, interpretation };
      }
    }

    let pcv = { status: "empty", mean: null, diff: null, qcOk: null };
    const validPcvPlasma = !man.pcvPlasmaAppearance || ["straw", "icteric", "cloudy", "pink"].includes(man.pcvPlasmaAppearance);
    if (!validPcvPlasma) {
      addIssue(issues, "ERROR", "Microhematocrit Input", `Unknown plasma appearance "${man.pcvPlasmaAppearance}".`, "manPcvPlasma");
    }
    const p1P = parseStrictNum(man.pcvTube1, "Microhematocrit Input", "PCV Tube 1", "manPcvTube1", issues, { gtZero: true, max: 1, ltMax: true });
    const p2P = parseStrictNum(man.pcvTube2, "Microhematocrit Input", "PCV Tube 2", "manPcvTube2", issues, { gtZero: true, max: 1, ltMax: true });
    if ((p1P.present && !p2P.present) || (!p1P.present && p2P.present)) {
      addIssue(issues, "WARNING", "Microhematocrit Input", "Enter both PCV Tube 1 and Tube 2 values to verify duplicate spin QC.", "manPcvTube1");
    }
    if (p1P.invalid || p2P.invalid) {
      pcv = { status: "invalid", mean: null, diff: null, qcOk: false };
    } else if (p1P.value !== null && p2P.value !== null) {
      const mean = roundTo((p1P.value + p2P.value) / 2, 3);
      const diffRaw = Math.abs(p1P.value - p2P.value);
      const diff = roundTo(diffRaw, 3);
      const hemolyzed = man.pcvPlasmaAppearance === "pink" || Boolean(sp.hemolyzed);
      const qcOk = validPcvPlasma && !hemolyzed && diffRaw <= pcvQcLimit + 1e-9;
      pcv = { status: (!validPcvPlasma || hemolyzed) ? "invalid" : (qcOk ? "pass" : "fail"), mean: (!validPcvPlasma || hemolyzed) ? null : mean, diff, qcOk };
      if (hemolyzed) {
        addIssue(issues, "ERROR", "Microhematocrit Invalid", "Hemolyzed specimen / pink-tinged plasma — lysed RBCs falsely lower PCV. Reject manual microhematocrit result.", "manPcvPlasma");
      } else if (!qcOk && validPcvPlasma) {
        const shownDiff = fmtFailDiff(diffRaw, diff, pcvQcLimit, 4);
        addIssue(issues, "WARNING", "Microhematocrit QC", `Duplicate capillary tubes differ by ${shownDiff} L/L (>${pcvQcLimit} L/L tolerance). Repeat spin.`, "manPcvTube1");
      }
    }

    let esr = { status: "empty", val: null, limit: null };
    const esrP = parseStrictNum(man.esrMmHr, "ESR Input", "ESR", "manEsrVal", issues, { min: 0, max: 200 });
    const esrAgeOvP = parseStrictNum(man.esrAgeYears, "ESR Input", "ESR age", "manEsrAge", issues, { min: 0 });
    const esrHrsOvP = parseStrictNum(man.esrHoursSinceDraw, "ESR Input", "ESR hours since draw", "manEsrHours", issues, { min: 0 });
    const validEsrSex = !man.esrSex || ["unspecified", "male", "female"].includes(man.esrSex);
    if (!validEsrSex) {
      addIssue(issues, "ERROR", "ESR Input", `Unknown ESR sex limit "${man.esrSex}". Use unspecified, male, or female.`, "manEsrSex");
    }
    if (!esrP.invalid && esrP.value !== null) {
      if (sp.storageTemp === "frozen") {
        addIssue(issues, "ERROR", "ESR Stability", "Frozen whole blood lyses RBCs and is invalid for Westergren ESR.", "spStorageTemp");
      } else {
        const esrHrs = esrHrsOvP.invalid ? null : (esrHrsOvP.present ? esrHrsOvP.value : num(sp.transitHours));
        const effStabLimit = sp.storageTemp === "4C" ? 24 : esrStabLimit;
        if (esrHrs !== null && esrHrs > effStabLimit) {
          addIssue(issues, "WARNING", "ESR Stability", `ESR performed at ${esrHrs} h (>${effStabLimit} h ${sp.storageTemp === "4C" ? "4–8 °C" : "RT"} stability). Aging RBCs swell and settle slower (falsely low).`, "manEsrHours");
        }
        const esrAge = esrAgeOvP.invalid ? null : (esrAgeOvP.present ? esrAgeOvP.value : num(caseState?.patient?.ageYears));
        const isAge50Plus = (esrAge !== null && esrAge >= 50) || (esrAge === null && caseState?.patient?.populationProfile === "elderly");
        const sex = validEsrSex && man.esrSex && man.esrSex !== "unspecified" ? man.esrSex : (cbcEval.profile.sex || "unspecified");
        const limit = sex === "male" ? (isAge50Plus ? 20 : 15) : (sex === "female" ? (isAge50Plus ? 30 : 20) : 20);
        esr = { status: esrP.value > limit ? "high" : "normal", val: esrP.value, limit };
      }
    }

    let citrateAdjust = { status: "empty", hct: null, requiredCitrateMl: null, standardCitrateMl: null, removeCitrateMl: null, totalVolMl: null };
    const manHctP = parseStrictNum(man.citrateHct, "Citrate Hct Units", "Citrate Hct", "manCitrateHct", issues, { gtZero: true, max: 1, ltMax: true });
    const vBloodP = parseStrictNum(man.citrateBloodVolMl, "Citrate Volume", "Blood volume (mL)", "manCitrateVol", issues, { gtZero: true });
    const ratioP = parseStrictNum(man.citrateStandardRatio, "Citrate Ratio", "Standard blood:citrate ratio", "manCitrateVol", issues, { gtZero: true });
    const cHct = manHctP.invalid ? null : (manHctP.present ? manHctP.value : resolveEffectiveHct(cbc, man).cbcValid);
    if (!manHctP.invalid && !vBloodP.invalid && !ratioP.invalid && cHct !== null && vBloodP.value !== null && ratioP.value !== null) {
      if (Math.abs(ratioP.value - 9) > 1e-6) {
        addIssue(issues, "WARNING", "Citrate Ratio", `Standard ratio ${ratioP.value}:1 differs from 9:1 — verify CLSI H21 3.2% sodium citrate formula applicability.`, "manCitrateVol");
      }
      if (cHct > 0.80) {
        addIssue(issues, "WARNING", "Citrate Hct Units", `Extreme Hct (${cHct} L/L > 0.80) — confirm specimen hematocrit before adjusting citrate tube.`, "manCitrateHct");
      }
      const hctPct = cHct * 100;
      const standardCitrateMl = roundTo(vBloodP.value / ratioP.value, 3);
      if (cHct > 0.55) {
        const requiredCitrateMl = roundTo(0.00185 * (100 - hctPct) * vBloodP.value, 3);
        const rawRemove = standardCitrateMl - requiredCitrateMl;
        if (rawRemove < 0) {
          addIssue(issues, "WARNING", "Citrate Volume", `Required citrate (${requiredCitrateMl} mL) exceeds standard tube citrate (${standardCitrateMl} mL); add citrate rather than removing.`, "manCitrateVol");
        }
        const removeCitrateMl = roundTo(Math.max(0, rawRemove), 3);
        citrateAdjust = {
          status: "adjust",
          hct: cHct,
          requiredCitrateMl,
          standardCitrateMl,
          removeCitrateMl,
          totalVolMl: roundTo(vBloodP.value + requiredCitrateMl, 3),
        };
      } else {
        citrateAdjust = { status: "standard", hct: cHct, requiredCitrateMl: standardCitrateMl, standardCitrateMl, removeCitrateMl: 0, totalVolMl: roundTo(vBloodP.value + standardCitrateMl, 3) };
      }
    }

    return { hemocytometer, bfDiffTotal, hasBfDiff, retic, pcv, esr, citrateAdjust, hrTriggers, issues };
  };

  const evaluateHemostasis = (caseState, cbcEval, morphEval, library, settings) => {
    const ptState = caseState?.patient || {};
    const hemo = caseState?.hemostasis || {};
    const issues = [];
    const criticals = [];
    const isPregnant = resolvePregnancy(ptState).isPregnant;
    const { rowMap } = getProfileTableRows(library, ptState.populationProfile || "adult_combined", isPregnant);

    const critInrHigh = getSetting(settings, "critInrHigh");
    const ptMnpt = getSetting(settings, "ptMnpt");
    const ptIsi = getSetting(settings, "ptIsi");
    const ptUln = getSetting(settings, "ptUln");
    const apttUln = getSetting(settings, "apttUln");
    const rosnerMax = getSetting(settings, "rosnerCorrectMax");
    const rosnerMin = Math.max(getSetting(settings, "rosnerInhibitorMin"), rosnerMax);
    const normZero = (v) => (v === 0 ? 0 : v);

    const posCoag = (raw, label, target, allowZero = false) =>
      parseStrictNum(raw, "Coag Input", label, target, issues, { min: 0, gtZero: !allowZero }).value;

    const pt = posCoag(hemo.pt, "PT", "hemoPt", false);
    const inrIn = posCoag(hemo.inr, "INR", "hemoInr", false);
    const aptt = posCoag(hemo.aptt, "aPTT", "hemoAptt", false);
    const tt = posCoag(hemo.tt, "Thrombin Time", "hemoTt", false);
    const rt = posCoag(hemo.reptilase, "Reptilase Time", "hemoRt", false);
    const fib = posCoag(hemo.fibrinogen, "Fibrinogen", "hemoFib", true);
    const dDimer = posCoag(hemo.dDimer, "D-dimer", "hemoDdimer", true);
    const antiXa = posCoag(hemo.antiXa, "Anti-Xa", "hemoAntiXa", true);
    const adamts13 = posCoag(hemo.adamts13, "ADAMTS-13", "hemoAdamts13", true);

    const rawCalcInr = pt !== null && pt > 0 && ptMnpt > 0 && ptIsi > 0 ? (pt / ptMnpt) ** ptIsi : null;
    if (rawCalcInr !== null && !Number.isFinite(rawCalcInr)) {
      addIssue(issues, "ERROR", "Coag Input", `PT (${pt} s) with ISI (${ptIsi}) produced a non-finite INR. Verify input and reagent settings.`, "hemoPt");
    }
    const calcInr = rawCalcInr !== null && Number.isFinite(rawCalcInr) ? roundTo(rawCalcInr, 2) : null;
    const inr = inrIn !== null ? inrIn : calcInr;

    const hasAnyMixRaw = [hemo.mixNpp, hemo.mixPatient, hemo.mixImmediate, hemo.mixControl2h, hemo.mixIncubated2h].some((v) => String(v ?? "").trim() !== "");
    const hasAnyCoag = [pt, inr, aptt, tt, rt, fib, dDimer, antiXa, adamts13].some((v) => v !== null) || hasAnyMixRaw;
    const validQcStatus = hasOwn(Config.COAG_QC_STATUSES, hemo.qcStatus);
    if (!validQcStatus) {
      addIssue(issues, "ERROR", "Coag QC Status", `Invalid coagulation QC status "${hemo.qcStatus}". Holding patient results until valid QC status is selected.`, "hemoQcStatus");
    }
    const qcBlocked = !validQcStatus || (hemo.qcStatus === "fail" && hasAnyCoag);
    if (qcBlocked) {
      if (validQcStatus) {
        addIssue(issues, "ERROR", "Coag QC Fail", "Coagulation analyzer 2-level q8h QC FAILED — STOP reporting patient results! Troubleshoot QC, reagents, and instrument before releasing.", "hemoQcStatus");
      }
      return {
        rowMap,
        qcBlocked: true,
        values: { pt, inr, calcInr, aptt, tt, rt, fib, dDimer, antiXa, adamts13 },
        flags: { pt: "", inr: "", aptt: "", tt: "", rt: "", fib: "", dDimer: "", antiXa: "", adamts13: "" },
        pathways: { extrinsic: "empty", intrinsic: "empty", common: "empty", fibrin: "empty" },
        pattern: { title: "Results Held — QC Failure", detail: "Interpretations and flags are suppressed while 2-level q8h QC is in Fail or invalid state.", suggestedFactors: ["Troubleshoot QC / reagents / analyzer", "Rerun QC and verify in control"] },
        mixing: { status: "empty", rosnerImm: null, changPct: null, rosnerInc: null, interpretation: "", detail: "" },
        dic: { status: "empty", score: null, label: "", components: [], overt: false, complete: false },
        hit: { status: "empty", score: null, risk: "", recommendation: "" },
        tma: null,
        criticals: [],
        issues,
      };
    }
    if (hemo.qcStatus === "warn" && hasAnyCoag) {
      addIssue(issues, "WARNING", "Coag QC Warning", "1₂s QC warning — review Levey-Jennings chart backwards across both levels before reporting.", "hemoQcStatus");
    }

    const validAnticoag = !hemo.anticoagContext || hasOwn(Config.ANTICOAGULANT_CONTEXTS, hemo.anticoagContext);
    if (!validAnticoag) {
      addIssue(issues, "ERROR", "Anticoagulant Context", `Unknown anticoagulant context "${hemo.anticoagContext}".`, "hemoAnticoag");
    }
    const acCtx = validAnticoag && hemo.anticoagContext ? hemo.anticoagContext : "none";

    const antiXaRow = acCtx === "lmwh"
      ? rowMap.get("ANTIXA_LMWH")
      : (acCtx === "ufh" ? rowMap.get("ANTIXA_UFH") : undefined);
    const apttCritHigh = rowMap.get("APTT")?.critHigh ?? 100;
    const admRow = rowMap.get("ADAMTS13");
    const admCritLow = admRow?.critLow ?? 10;
    const flags = {
      pt: flagValue(pt, rowMap.get("PT")),
      inr: flagValue(inr, rowMap.get("INR"), null, critInrHigh, { critHighInclusive: true }),
      aptt: flagValue(aptt, rowMap.get("APTT"), null, apttCritHigh, { critHighInclusive: true }),
      tt: flagValue(tt, rowMap.get("TT")),
      rt: flagValue(rt, rowMap.get("RT")),
      fib: flagValue(fib, rowMap.get("FIB")),
      dDimer: flagValue(dDimer, rowMap.get("DDIMER"), null, null, { refHighInclusive: false }),
      antiXa: antiXaRow ? flagValue(antiXa, antiXaRow) : "",
      adamts13: flagValue(adamts13, admRow, admCritLow, null),
    };

    if (inrIn !== null && calcInr !== null && Math.abs(inrIn - calcInr) > Math.max(0.5, calcInr * 0.25)) {
      addIssue(issues, "WARNING", "INR Consistency", `Entered INR (${inrIn}) diverges substantially from calculated INR (${calcInr}) for PT ${pt} s (MNPT ${ptMnpt}, ISI ${ptIsi}). Verify inputs and reagent ISI.`, "hemoInr");
    }
    if (pt !== null && flags.pt === "CRIT-H") {
      const msg = `Critical high PT (${pt} s > ${rowMap.get("PT").critHigh} s). Immediate physician notification.`;
      criticals.push(msg);
      addIssue(issues, "ERROR", "Critical PT", msg, "hemoPt");
    }
    if (inr !== null && flags.inr === "CRIT-H") {
      const msg = `Critical high INR (${inr} ≥ ${critInrHigh}). High bleeding risk — immediate physician notification.`;
      criticals.push(msg);
      addIssue(issues, "ERROR", "Critical INR", msg, inrIn !== null ? "hemoInr" : "hemoPt");
    }
    if (aptt !== null && flags.aptt === "CRIT-H") {
      const msg = `Critical high aPTT (${aptt} s ≥ ${apttCritHigh} s). Immediate notification; rule out heparin overdose, severe factor deficiency, or inhibitor.`;
      criticals.push(msg);
      addIssue(issues, "ERROR", "Critical aPTT", msg, "hemoAptt");
    }
    if (tt !== null && flags.tt === "CRIT-H") {
      const msg = `Critical high Thrombin Time (${tt} s > ${rowMap.get("TT").critHigh} s). Check heparin/DTI excess or severe hypofibrinogenemia.`;
      criticals.push(msg);
      addIssue(issues, "ERROR", "Critical TT", msg, "hemoTt");
    }
    const fibRow = rowMap.get("FIB");
    const isPregFibRow = fibRow?.code === "FIB_PREG";
    const fibCritLow = isPregnant ? (isPregFibRow ? fibRow.critLow : 1.5) : (fibRow?.critLow ?? 1.0);
    const fibPregLow = isPregFibRow ? fibRow.refLow : 3.5;
    if (fib !== null && (isPregnant ? fib < fibCritLow : flags.fib === "CRIT-L")) {
      const msg = `Critical low Fibrinogen (${fib} g/L < ${fibCritLow} g/L${isPregnant ? " pregnancy threshold" : ""}). Severe hypofibrinogenemia / bleeding risk.`;
      criticals.push(msg);
      addIssue(issues, "ERROR", "Critical Fibrinogen", msg, "hemoFib");
    } else if (isPregnant && fib !== null && fib < fibPregLow) {
      addIssue(issues, "WARNING", "Obstetric Fibrinogen", `Fibrinogen ${fib} g/L is below the 3rd-trimester RI (${fibPregLow}–${isPregFibRow ? fibRow.refHigh : 6.5} g/L). Normal non-pregnant levels can represent early obstetric DIC.`, "hemoFib");
    }
    if (fib !== null && flags.fib === "CRIT-H") {
      const msg = `Critical high Fibrinogen (${fib} g/L > ${fibRow.critHigh} g/L). Severe acute-phase / prothrombotic elevation.`;
      criticals.push(msg);
      addIssue(issues, "ERROR", "Critical Fibrinogen", msg, "hemoFib");
    }
    if (adamts13 !== null && flags.adamts13 === "CRIT-L") {
      const msg = `Critical low ADAMTS-13 (${adamts13}% < ${admCritLow}%): confirms Thrombotic Thrombocytopenic Purpura (TTP).`;
      criticals.push(msg);
      addIssue(issues, "ERROR", "ADAMTS-13", msg, "hemoAdamts13");
    }
    if (antiXa !== null && flags.antiXa === "CRIT-H") {
      const msg = `Critical high Anti-Xa (${antiXa} IU/mL > ${antiXaRow.critHigh} IU/mL). Supratherapeutic anticoagulation — bleeding risk.`;
      criticals.push(msg);
      addIssue(issues, "ERROR", "Critical Anti-Xa", msg, "hemoAntiXa");
    }
    if (acCtx === "doac_xa" && antiXa !== null) {
      addIssue(issues, "INFO", "Anti-Xa Calibration", "Direct Xa inhibitor Anti-Xa requires a drug-specific chromogenic calibrator (apixaban/rivaroxaban/edoxaban); UFH/LMWH reference flags are not applied.", "hemoAntiXa");
    }

    const ttUln = rowMap.get("TT")?.refHigh ?? 20.0;
    const rtUln = rowMap.get("RT")?.refHigh ?? 21.0;
    const fibLowRef = isPregnant ? fibPregLow : (fibRow?.refLow ?? 2.0);
    const ddRefHigh = rowMap.get("DDIMER")?.refHigh ?? 0.5;

    const ptHigh = pt !== null && pt > ptUln;
    const inrHigh = inr !== null && inr > (rowMap.get("INR")?.refHigh ?? 1.2);
    const extrinsicHigh = ptHigh || inrHigh;
    const hasExtrinsic = pt !== null || inr !== null;
    const apttHigh = aptt !== null && aptt > apttUln;
    const ttHigh = tt !== null && tt > ttUln;
    const rtHigh = rt !== null && rt > rtUln;
    const fibLow = fib !== null && fib < fibLowRef;

    const pathways = {
      extrinsic: !hasExtrinsic ? "empty" : (extrinsicHigh ? "prolonged" : "normal"),
      intrinsic: aptt === null ? "empty" : (apttHigh ? "prolonged" : "normal"),
      common: !hasExtrinsic && aptt === null ? "empty" : (extrinsicHigh && apttHigh ? "prolonged" : "normal"),
      fibrin: tt === null && rt === null && fib === null ? "empty" : (ttHigh || rtHigh || fibLow ? "prolonged" : "normal"),
    };

    const patternParts = [];
    const suggestedFactors = [];
    const histBleed = Boolean(ptState.historyBleeding);
    const histThromb = Boolean(ptState.historyThrombosis);
    const creatinine = cbcEval.markers?.creatinine ?? null;
    const ast = cbcEval.markers?.ast ?? null;
    let title = "";
    if (extrinsicHigh && apttHigh) {
      title = "Combined Prolonged PT & aPTT (Common / Multiple Factors)";
      patternParts.push("Differential: DIC, severe liver disease, severe Vitamin K deficiency, warfarin overdose, DOAC, heparin excess, or Factor X/V/II/I deficiency.");
      suggestedFactors.push("Fibrinogen & D-dimer", "Factors X, V, II (FV normal in Vit K def, ↓ in liver/DIC)", "1:1 Mixing Study");
    } else if (extrinsicHigh && !apttHigh) {
      title = "Isolated Prolonged PT/INR (Extrinsic Pathway)";
      patternParts.push(acCtx === "warfarin"
        ? "Consistent with warfarin therapy (Factor VII shortest t½)."
        : "Differential: early Vitamin K deficiency, early liver disease, Factor VII deficiency, or warfarin/DOAC.");
      suggestedFactors.push("Factor VII", "1:1 PT Mixing Study", "Vitamin K / LFTs");
    } else if (apttHigh && !extrinsicHigh) {
      title = "Isolated Prolonged aPTT (Intrinsic Pathway)";
      const laClue = acCtx === "none" && histThromb && !histBleed
        ? " Thrombosis history without bleeding favors Lupus Anticoagulant / APS over a bleeding factor deficiency."
        : "";
      patternParts.push((acCtx === "ufh"
        ? "Consistent with unfractionated heparin (UFH) therapy."
        : "Differential: Hemophilia A (VIII), B (IX), XI, XII/Pre-K/HMWK deficiency, Lupus Anticoagulant, FVIII inhibitor, vWD, or heparin.") + laClue);
      suggestedFactors.push("1:1 aPTT Mixing Study", "Factors VIII, IX, XI, XII", "Lupus Anticoagulant (dRVVT)");
    } else if (hasExtrinsic && aptt !== null && !ttHigh && !rtHigh && !fibLow) {
      title = "Normal Screening PT / aPTT";
      patternParts.push(histBleed
        ? "Coagulation screen intact despite reported clinical bleeding — prioritize platelet function/vWD, Factor XIII deficiency, or vascular disorder."
        : "Coagulation screen intact. If clinical bleeding persists, consider platelet function/vWD, Factor XIII deficiency, or vascular disorder.");
      if (histBleed) {
        addIssue(issues, "WARNING", "Bleeding History", "Normal PT/aPTT with clinical bleeding history — evaluate vWD, platelet function defect, Factor XIII deficiency, or vascular disorder.", "ptHistBleed");
      }
      suggestedFactors.push("vWF panel", "Platelet function / PFA", "Factor XIII screen");
    } else if (hasExtrinsic || aptt !== null) {
      const missing = !hasExtrinsic ? "PT/INR" : (aptt === null ? "aPTT" : "");
      if (missing) {
        title = `Incomplete Coagulation Screen (Missing ${missing})`;
        patternParts.push(`Entered screening result is normal, but ${missing} is pending before calling the coagulation screen intact.`);
      }
    }

    if (ttHigh && rt !== null && !rtHigh) {
      const note = fibLow
        ? "Prolonged TT with normal Reptilase Time despite low fibrinogen — consider heparin/DTI effect masking dysfibrinogenemia or verify Clauss fibrinogen."
        : "Prolonged TT with normal Reptilase Time: classic heparin (UFH) or DTI (dabigatran) effect.";
      title = title ? `${title} + Heparin/DTI TT Pattern` : "Prolonged TT with Normal Reptilase Time";
      patternParts.push(note);
      if (acCtx === "doac_dti") {
        suggestedFactors.push("Confirm dabigatran timing / last dose");
      } else {
        suggestedFactors.push("Check line draw / heparin history", "Anti-Xa");
      }
    } else if (ttHigh && rtHigh) {
      const note = "Prolonged TT & Reptilase Time: hypofibrinogenemia, dysfibrinogenemia, or elevated FDPs/DIC.";
      title = title ? `${title} + Dysfibrinogenemia/FDP` : "Prolonged TT & Reptilase Time";
      patternParts.push(note);
      suggestedFactors.push("Clauss Fibrinogen", "D-dimer / FDP");
    } else if (ttHigh) {
      title = title && title !== "Normal Screening PT / aPTT" ? `${title} + Prolonged TT` : "Isolated Prolonged Thrombin Time";
      patternParts.push("Order Reptilase Time to separate heparin/DTI (normal RT) from fibrinogen defect/FDP (prolonged RT).");
      suggestedFactors.push("Reptilase Time", "Clauss Fibrinogen");
    } else if (rtHigh) {
      title = title ? `${title} + Prolonged Reptilase Time` : "Isolated Prolonged Reptilase Time";
      patternParts.push("Prolonged Reptilase Time (heparin/DTI-insensitive): evaluate dysfibrinogenemia, hypofibrinogenemia, or elevated FDPs.");
      suggestedFactors.push("Clauss Fibrinogen", "D-dimer / FDP");
    }

    if (acCtx === "warfarin") {
      if (hasExtrinsic && !extrinsicHigh) {
        addIssue(issues, "WARNING", "Anticoagulant Consistency", "Warfarin context selected, but PT/INR is within normal limits — verify adherence, dose, or drug selection.", "hemoAnticoag");
      }
      if (ttHigh && rt !== null && !rtHigh) {
        addIssue(issues, "WARNING", "Anticoagulant Consistency", "Prolonged TT with normal Reptilase Time suggests heparin/DTI contamination or bridging, not warfarin effect alone.", "hemoTt");
      }
      if (antiXa !== null && antiXa >= 0.1) {
        addIssue(issues, "WARNING", "Anticoagulant Consistency", `Detectable Anti-Xa (${antiXa} IU/mL) reported under warfarin context — check for heparin/LMWH/DOAC overlap.`, "hemoAntiXa");
      }
    } else if (acCtx === "ufh" && apttHigh && tt !== null && !ttHigh) {
      addIssue(issues, "WARNING", "Anticoagulant Consistency", "UFH context with prolonged aPTT but normal TT — evaluate lupus anticoagulant, factor deficiency, or non-UFH cause.", "hemoTt");
    } else if (acCtx === "doac_dti") {
      if (apttHigh && tt !== null && !ttHigh) {
        addIssue(issues, "WARNING", "Anticoagulant Consistency", "Dabigatran (DTI) context with prolonged aPTT but normal TT makes clinically significant DTI effect unlikely.", "hemoTt");
      }
      if (antiXa !== null && antiXa >= 0.1) {
        addIssue(issues, "WARNING", "Anticoagulant Consistency", `Detectable Anti-Xa (${antiXa} IU/mL) reported under DTI (dabigatran) context — verify anticoagulant drug.`, "hemoAntiXa");
      }
    } else if (acCtx === "doac_xa" && ttHigh) {
      addIssue(issues, "WARNING", "Anticoagulant Consistency", "Direct Xa inhibitors do not typically prolong Thrombin Time — rule out heparin/DTI contamination or fibrinogen defect.", "hemoTt");
    } else if (acCtx === "lmwh" && ((aptt !== null && aptt > apttUln + 15) || ttHigh)) {
      addIssue(issues, "WARNING", "Anticoagulant Consistency", "Markedly prolonged aPTT/TT exceeds typical LMWH effect — rule out UFH contamination, supratherapeutic dose, or underlying coagulopathy.", "hemoAptt");
    }

    const pattern = { title, detail: patternParts.join(" "), suggestedFactors: [...new Set(suggestedFactors)] };

    const validMixTarget = !hemo.mixTarget || hemo.mixTarget === "aptt" || hemo.mixTarget === "pt";
    if (!validMixTarget) {
      addIssue(issues, "ERROR", "Mixing Study", `Invalid mixing study target "${hemo.mixTarget}". Select aPTT or PT.`, "hemoMixTarget");
    }
    const isPtMix = hemo.mixTarget === "pt";
    const mixTarget = isPtMix ? "pt" : "aptt";
    const mixLabel = isPtMix ? "PT" : "aPTT";
    const mixNppP = parseStrictNum(hemo.mixNpp, "Mixing Study Input", "NPP control time", "hemoMixNpp", issues, { gtZero: true });
    const mixPtP = parseStrictNum(hemo.mixPatient, "Mixing Study Input", "Patient baseline time", "hemoMixPatient", issues, { gtZero: true });
    const mixImmP = parseStrictNum(hemo.mixImmediate, "Mixing Study Input", "Immediate 1:1 mix time", "hemoMixImm", issues, { gtZero: true });
    const mixCtrl2hP = parseStrictNum(hemo.mixControl2h, "Mixing Study Input", "2 h control mix time", "hemoMixCtrl2h", issues, { gtZero: true });
    const mixInc2hP = parseStrictNum(hemo.mixIncubated2h, "Mixing Study Input", "2 h incubated mix time", "hemoMixInc2h", issues, { gtZero: true });

    const immPresentCount = [mixNppP.present, mixPtP.present, mixImmP.present].filter(Boolean).length;
    if (immPresentCount > 0 && immPresentCount < 3) {
      addIssue(issues, "INFO", "Mixing Study Input", "Enter NPP, Patient, and Immediate 1:1 Mix times to calculate Rosner ICA.", !mixNppP.present ? "hemoMixNpp" : (!mixPtP.present ? "hemoMixPatient" : "hemoMixImm"));
    }
    if (mixCtrl2hP.present && !mixInc2hP.present) {
      addIssue(issues, "INFO", "Mixing Study Control", "2 h NPP control entered without 2 h incubated patient mix.", "hemoMixInc2h");
    }

    let mixing = { status: "empty", target: mixTarget, rosnerImm: null, changPct: null, rosnerInc: null, interpretation: "", detail: "" };
    if (validMixTarget && !mixNppP.invalid && !mixPtP.invalid && !mixImmP.invalid && mixNppP.value !== null && mixPtP.value !== null && mixImmP.value !== null) {
      const mixNpp = mixNppP.value;
      const mixPt = mixPtP.value;
      const mixImm = mixImmP.value;
      const targetUln = isPtMix ? ptUln : apttUln;
      const screenVal = isPtMix ? pt : aptt;
      if (mixPt <= mixNpp) {
        mixing = {
          status: "invalid_baseline",
          target: mixTarget,
          rosnerImm: null,
          changPct: null,
          rosnerInc: null,
          interpretation: "Patient Baseline Not Prolonged vs NPP",
          detail: `Patient (${mixPt} s) must exceed NPP (${mixNpp} s) before interpreting a 1:1 ${mixLabel} mixing study.`,
        };
        addIssue(issues, "WARNING", "Mixing Study", mixing.detail, "hemoMixPatient");
      } else {
        if (mixPt <= targetUln) {
          addIssue(issues, "WARNING", "Mixing Study", `Mixing baseline ${mixLabel} (${mixPt} s) does not exceed ULN (${targetUln} s). Verify clinical indication for mixing study.`, "hemoMixPatient");
        }
        if (screenVal !== null && Math.abs(mixPt - screenVal) > Math.max(3, screenVal * 0.15)) {
          addIssue(issues, "WARNING", "Mixing Study", `Mixing baseline ${mixLabel} (${mixPt} s) diverges from screening ${mixLabel} (${screenVal} s). Confirm assay target and specimen match.`, "hemoMixPatient");
        }
        const rosnerImmRaw = ((mixImm - mixNpp) / mixPt) * 100;
        const changPctRaw = ((mixPt - mixImm) / (mixPt - mixNpp)) * 100;
        const rosnerImm = normZero(roundTo(rosnerImmRaw, 1));
        const changPct = normZero(roundTo(changPctRaw, 1));
        const invalid2h = mixCtrl2hP.invalid || mixInc2hP.invalid;
        const mixCtrl2h = invalid2h ? null : mixCtrl2hP.value;
        const mixInc2h = invalid2h ? null : mixInc2hP.value;

        if (!invalid2h && mixCtrl2h !== null) {
          const ctrlDrift = mixCtrl2h - mixNpp;
          if (ctrlDrift < -2) {
            addIssue(issues, "WARNING", "Mixing Study Control", `2 h control (${mixCtrl2h} s) is >2 s shorter than baseline NPP (${mixNpp} s). Verify incubated control integrity.`, "hemoMixCtrl2h");
          } else if (ctrlDrift > 10) {
            addIssue(issues, "WARNING", "Mixing Study Control", `2 h control (${mixCtrl2h} s) drifted +${roundTo(ctrlDrift, 1)} s above baseline NPP (${mixNpp} s). Labile factor decay may invalidate 2 h mixing interpretation.`, "hemoMixCtrl2h");
          }
        }

        const missing2hCtrl = !invalid2h && mixInc2h !== null && mixCtrl2h === null;
        if (missing2hCtrl) {
          addIssue(issues, "WARNING", "Mixing Study Control", "Paired 2 h incubated NPP control is required before diagnosing a time-dependent inhibitor (labile FV/FVIII decay at 37 °C can mimic an inhibitor).", "hemoMixCtrl2h");
        }

        const hasPaired2h = !invalid2h && mixInc2h !== null && mixCtrl2h !== null;
        const rosnerIncRaw = hasPaired2h ? ((mixInc2h - mixCtrl2h) / mixPt) * 100 : null;
        const incDeltaRaw = hasPaired2h ? (mixInc2h - mixImm) - (mixCtrl2h - mixNpp) : null;
        const rosnerInc = rosnerIncRaw !== null ? normZero(roundTo(rosnerIncRaw, 1)) : null;
        const incDeltaOverCtrl = incDeltaRaw !== null ? normZero(roundTo(incDeltaRaw, 1)) : null;
        const driftFmt = incDeltaOverCtrl !== null ? `${incDeltaOverCtrl >= 0 ? "+" : ""}${incDeltaOverCtrl} s` : "";
        const delayedInhibitor = hasPaired2h && mixInc2h > mixCtrl2h && mixInc2h > mixImm && (rosnerIncRaw > rosnerMin || incDeltaRaw >= 5.0 - 1e-9);
        const delayedBorderline = hasPaired2h && !delayedInhibitor && rosnerIncRaw >= rosnerMax && rosnerIncRaw <= rosnerMin;
        const delayedLabel = isPtMix ? "Time- & Temp-Dependent Inhibitor (Extrinsic/Common)" : "Time- & Temp-Dependent Inhibitor (Suspect FVIII Inhibitor)";
        const delayedWorkup = isPtMix ? "Order specific extrinsic/common factor assays (VII, X, V, II) and inhibitor workup." : "Order Factor VIII activity and Bethesda inhibitor titer.";

        if (mixImm < mixNpp) {
          addIssue(issues, "WARNING", "Mixing Study", `Immediate 1:1 mix (${mixImm} s) is shorter than NPP (${mixNpp} s), producing negative ICA (${rosnerImm}%). Check assay precision/control.`, "hemoMixImm");
        } else if (mixImm > mixPt) {
          addIssue(issues, "WARNING", "Mixing Study", `Immediate 1:1 mix (${mixImm} s) is longer than patient baseline (${mixPt} s; Chang ${changPct}%). Consider lupus cofactor effect or sample error.`, "hemoMixImm");
        }
        if (rosnerImmRaw < rosnerMax && changPctRaw < 58) {
          addIssue(issues, "WARNING", "Mixing Study", `Rosner ICA (${rosnerImm}%) indicates correction while Chang correction (${changPct}%) is <58%. Review borderline/low-baseline mix with specific factor assays.`, "hemoMixImm");
        } else if (rosnerImmRaw > rosnerMin && changPctRaw >= 70) {
          addIssue(issues, "WARNING", "Mixing Study", `Rosner ICA (${rosnerImm}%) indicates non-correction while Chang correction (${changPct}%) is ≥70%. Review high-baseline mix with factor assays and LA testing.`, "hemoMixImm");
        }
        if (hasPaired2h && rosnerIncRaw < 0) {
          addIssue(issues, "WARNING", "Mixing Study", `2 h incubated mix (${mixInc2h} s) is shorter than 2 h control (${mixCtrl2h} s), yielding negative 2 h ICA (${rosnerInc}%).`, "hemoMixInc2h");
        }

        if (rosnerImmRaw > rosnerMin) {
          const delayedNote = delayedInhibitor
            ? ` Also prolonged further after 2 h @ 37 °C (ICA ${rosnerInc}%, net drift ${driftFmt}) — consider coexisting time-dependent ${isPtMix ? "extrinsic/common inhibitor" : "FVIII inhibitor / Bethesda titer"}.`
            : (hasPaired2h && rosnerIncRaw > rosnerMin && incDeltaRaw <= 0 ? ` Remained elevated at 2 h (ICA ${rosnerInc}%, net drift ${driftFmt}) without further prolongation.` : "");
          mixing = {
            status: "inhibitor_immediate",
            target: mixTarget,
            rosnerImm,
            changPct,
            rosnerInc,
            interpretation: "Immediate-Acting Inhibitor (Does Not Correct)",
            detail: `Rosner ICA ${rosnerImm}% (> ${rosnerMin}%): suspect Lupus Anticoagulant (dRVVT), heparin contamination, DOAC, or potent factor inhibitor.${delayedNote}`,
          };
        } else if (missing2hCtrl) {
          mixing = {
            status: "indeterminate_2h",
            target: mixTarget,
            rosnerImm,
            changPct,
            rosnerInc: null,
            interpretation: "2 h Incubation Held — Missing 2 h NPP Control",
            detail: `Immediate ICA ${rosnerImm}% (Chang ${changPct}%). Enter a paired 2 h incubated NPP control before classifying 2 h ${mixLabel} mix results.`,
          };
        } else if (delayedInhibitor) {
          mixing = {
            status: "inhibitor_delayed",
            target: mixTarget,
            rosnerImm,
            changPct,
            rosnerInc,
            interpretation: delayedLabel,
            detail: `Immediate ICA ${rosnerImm}%, prolonged after 2 h @ 37 °C (ICA ${rosnerInc}%, net drift ${driftFmt}). ${delayedWorkup}`,
          };
          addIssue(issues, "WARNING", "Mixing Study", `${mixing.interpretation}: ${delayedWorkup}`, "hemoMixInc2h");
        } else if (rosnerImmRaw < rosnerMax && delayedBorderline) {
          mixing = {
            status: "borderline",
            target: mixTarget,
            rosnerImm,
            changPct,
            rosnerInc,
            interpretation: "Borderline at 2 h Incubation",
            detail: `Immediate ICA ${rosnerImm}% corrected, but 2 h ICA (${rosnerInc}%) lies between ${rosnerMax}% and ${rosnerMin}%. ${delayedWorkup}`,
          };
        } else if (rosnerImmRaw < rosnerMax) {
          mixing = {
            status: "factor_deficiency",
            target: mixTarget,
            rosnerImm,
            changPct,
            rosnerInc,
            interpretation: hasPaired2h ? "Factor Deficiency (Corrected Immediate & 2 h)" : (isPtMix ? "Immediate Correction — Factor Assay Indicated" : "Corrected Immediately — Perform 2 h Incubation"),
            detail: hasPaired2h
              ? `Rosner ICA ${rosnerImm}% (< ${rosnerMax}%) and remained corrected at 2 h (${rosnerInc}%). Assay deficient ${isPtMix ? "extrinsic/common (VII, X, V, II)" : "intrinsic/common (VIII, IX, XI, XII)"} factors.`
              : (isPtMix
                ? `Rosner ICA ${rosnerImm}% (< ${rosnerMax}%). Assay deficient extrinsic/common factors (VII, X, V, II).`
                : `Rosner ICA ${rosnerImm}% (< ${rosnerMax}%). Incubate 2 h @ 37 °C to exclude a time-dependent Factor VIII inhibitor.`),
          };
        } else {
          mixing = {
            status: "borderline",
            target: mixTarget,
            rosnerImm,
            changPct,
            rosnerInc,
            interpretation: "Borderline / Indeterminate Mixing Study",
            detail: `Rosner ICA ${rosnerImm}% lies between ${rosnerMax}% and ${rosnerMin}%. Perform specific factor assays and Lupus Anticoagulant testing.`,
          };
        }
      }
    }

    const activePlt = cbcEval.values.activePlt;
    const edtaClumpsActive = Boolean(caseState?.specimen?.edtaClumpsSeen) || (Array.isArray(caseState?.morphology?.wbcFlags) && caseState.morphology.wbcFlags.includes("platelet_clumps"));
    const underlying = Boolean(hemo.dicUnderlyingDisorder);
    let dic = { status: "empty", score: null, label: "", components: [], overt: false, complete: false };
    const dicHasData = activePlt !== null || pt !== null || fib !== null || dDimer !== null;
    if (dicHasData) {
      const comps = [];
      let score = 0;
      if (activePlt !== null) {
        const pts = activePlt < 50 ? 2 : (activePlt < 100 ? 1 : 0);
        score += pts;
        comps.push({ label: "Platelets", value: `${activePlt} ×10⁹/L`, pts });
      }
      if (dDimer !== null) {
        const pts = dDimer > 4.0 ? 3 : (dDimer >= ddRefHigh ? 2 : 0);
        score += pts;
        comps.push({ label: "D-dimer", value: `${dDimer} mg/L FEU`, pts });
      }
      if (pt !== null) {
        const prolongRaw = pt - ptUln;
        const prolong = roundTo(prolongRaw, 1);
        const pts = prolongRaw >= 6 - 1e-9 ? 2 : (prolongRaw >= 3 - 1e-9 ? 1 : 0);
        score += pts;
        comps.push({ label: "PT Prolongation", value: `${prolong > 0 ? `+${prolong}` : prolong} s`, pts });
      }
      if (fib !== null) {
        const pts = fib <= 1.0 + 1e-9 ? 1 : 0;
        score += pts;
        comps.push({ label: "Fibrinogen", value: `${fib} g/L`, pts });
      }
      const complete = comps.length === 4;
      const overt = underlying && score >= 5;
      let dicLabel;
      if (!underlying) dicLabel = complete ? "Ungated" : `Ungated (${comps.length}/4)`;
      else if (overt) dicLabel = complete ? "Overt DIC" : `Provisional Overt DIC (${comps.length}/4)`;
      else dicLabel = complete ? "Non-Overt" : `Incomplete (${comps.length}/4)`;
      dic = {
        status: !underlying ? "ungated" : (overt ? "overt" : "non_overt"),
        score,
        label: dicLabel,
        components: comps,
        overt,
        complete,
      };
      if (overt) {
        addIssue(issues, "ERROR", "ISTH Overt DIC", `ISTH Overt DIC score ${score}/8${complete ? "" : ` (${comps.length}/4 partial)`} (≥5 with underlying trigger). Urgent management and repeat monitoring q6–24h.`, "hemoDicUnderlying");
      } else if (!underlying && score >= 5) {
        addIssue(issues, "INFO", "ISTH DIC Gate", `Calculated DIC components sum to ${score}/8, but ISTH Overt DIC criteria apply ONLY when a known underlying DIC-associated disorder is checked.`, "hemoDicUnderlying");
      }
      if (underlying && !complete) {
        const inrNote = pt === null && inrIn !== null ? " Note: INR does not substitute for PT prolongation in seconds." : "";
        addIssue(issues, "INFO", "ISTH DIC Incomplete", `Only ${comps.length}/4 DIC parameters entered — enter PLT, PT, fibrinogen, and D-dimer for a complete score.${inrNote}`, "hemoFib");
      }
      if (isPregnant) {
        addIssue(issues, "WARNING", "ISTH DIC Caveat", "Standard Taylor 2001 ISTH DIC criteria are not validated in pregnancy (physiologic D-dimer and fibrinogen rise; consider pregnancy-modified Erez DIC criteria).", "hemoFib");
      }
      if (edtaClumpsActive && !cbcEval.values.usingCitratePlt && activePlt !== null) {
        addIssue(issues, "WARNING", "ISTH DIC Caveat", "Unresolved EDTA platelet clumps — DIC platelet points rely on an unverified EDTA PLT. Recollect in 3.2% sodium citrate.", "spCitrateRecollectPlt");
      }
    }

    const hitFieldMeta = [
      ["hemoHitThrombo", "Thrombocytopenia", hemo.hitThrombocytopenia],
      ["hemoHitTiming", "Timing", hemo.hitTiming],
      ["hemoHitThrombosis", "Thrombosis", hemo.hitThrombosis],
      ["hemoHitOther", "Other Causes", hemo.hitOtherCauses],
    ];
    let hitInvalid = false;
    let hitPresentCount = 0;
    const hitNums = hitFieldMeta.map(([target, label, raw]) => {
      const str = String(raw ?? "").trim();
      if (str === "") return null;
      hitPresentCount++;
      const parsed = parseStrictNum(raw, "4Ts HIT Input", `4Ts ${label}`, target, issues, { min: 0, max: 2, integer: true, integerSeverity: "ERROR" });
      if (parsed.invalid) hitInvalid = true;
      return parsed.value;
    });
    let hit = { status: "empty", score: null, risk: "", recommendation: "" };
    if (!hitInvalid && hitNums.every((v) => v !== null)) {
      const score = hitNums.reduce((a, b) => a + b, 0);
      if (score >= 6) {
        hit = { status: "high", score, risk: "High Probability (6–8)", recommendation: "Stop ALL heparin immediately, start non-heparin anticoagulant, order PF4 ELISA + SRA." };
        addIssue(issues, "ERROR", "4Ts HIT Score", `High HIT probability (${score}/8). Stop heparin and order PF4/SRA.`, "hemoHitThrombo");
      } else if (score >= 4) {
        hit = { status: "intermediate", score, risk: "Intermediate Probability (4–5)", recommendation: "Strongly consider halting heparin and ordering PF4 immunoassay + confirmatory SRA." };
        addIssue(issues, "WARNING", "4Ts HIT Score", `Intermediate HIT probability (${score}/8). Consider PF4 ELISA.`, "hemoHitThrombo");
      } else {
        hit = { status: "low", score, risk: "Low Probability (0–3)", recommendation: "HIT unlikely (<5% probability). Evaluate alternative causes of thrombocytopenia." };
      }
      if (hitNums[0] === 2 && activePlt !== null && activePlt < 20) {
        addIssue(issues, "WARNING", "4Ts HIT Consistency", `4Ts Thrombocytopenia = 2 requires nadir ≥20 ×10⁹/L, but active PLT is ${activePlt} ×10⁹/L (nadir <10 = 0 pts; 10–19 = 1 pt).`, "hemoHitThrombo");
      } else if (hitNums[0] === 2 && activePlt !== null && activePlt >= 150 && (cbcEval.calculated.pltDeltaPct === null || cbcEval.calculated.pltDeltaPct < 50)) {
        addIssue(issues, "WARNING", "4Ts HIT Consistency", `4Ts Thrombocytopenia = 2 expects >50% PLT fall, but active PLT is ${activePlt} ×10⁹/L without a documented ≥50% drop.`, "hemoHitThrombo");
      }
      if (edtaClumpsActive && !cbcEval.values.usingCitratePlt) {
        addIssue(issues, "WARNING", "4Ts HIT Consistency", "EDTA platelet clumps flagged — exclude pseudothrombocytopenia with a citrate PLT before finalizing 4Ts score.", "spCitrateRecollectPlt");
      }
      if (score >= 4 && acCtx === "warfarin") {
        addIssue(issues, "WARNING", "4Ts HIT Consistency", "High/intermediate HIT score selected under warfarin context — avoid unopposed warfarin in acute HIT due to venous limb gangrene risk.", "hemoAnticoag");
      }
    } else if (!hitInvalid && hitPresentCount > 0) {
      addIssue(issues, "INFO", "4Ts HIT Incomplete", `Only ${hitPresentCount}/4 4Ts HIT parameters selected — complete all 4 items to calculate risk.`, "hemoHitThrombo");
    }

    let tma = null;
    if (morphEval?.hasSchistocytes && activePlt !== null && activePlt < 150) {
      const ddHigh = dDimer !== null && dDimer >= ddRefHigh;
      const confirmedTtp = adamts13 !== null && adamts13 < admCritLow;
      const clues = [];
      if (confirmedTtp) clues.push(`Severe ADAMTS-13 deficiency (${adamts13}% < ${admCritLow}%) confirms TTP.`);
      if (isPregnant && ast !== null && ast >= 70) clues.push(`HELLP clue: pregnancy + AST ${ast} U/L (≥70).`);
      if (creatinine !== null && creatinine >= 130) clues.push(`HUS clue: creatinine ${creatinine} µmol/L (≥130).`);
      if (isPregnant) clues.push("Obstetric context: compare against gestational PLT (130–400) and 3rd-trimester fibrinogen (3.5–6.5 g/L).");
      if (edtaClumpsActive && !cbcEval.values.usingCitratePlt) clues.push("Verify true thrombocytopenia with citrate recollect (EDTA clumps flagged).");
      const clueText = clues.length ? ` ${clues.join(" ")}` : "";

      if (dic.overt || extrinsicHigh || apttHigh || fibLow) {
        tma = {
          category: "dic_maha",
          tone: "err",
          title: confirmedTtp ? `Confirmed TTP (ADAMTS-13 <${admCritLow}%) with Abnormal Coagulation` : "MAHA with Abnormal Coagulation — Suspect DIC",
          detail: `${confirmedTtp ? "Urgent hematology / plasma exchange management while evaluating concurrent DIC or anticoagulant effect." : "Schistocytes + thrombocytopenia + abnormal PT/INR/aPTT/fibrinogen distinguishes DIC from TTP/HUS/HELLP."}${clueText}`,
        };
      } else if (hasExtrinsic && aptt !== null && fib !== null && dDimer !== null && !extrinsicHigh && !apttHigh && !fibLow && !ddHigh) {
        if (confirmedTtp) {
          tma = {
            category: "ttp_hus_hellp",
            tone: "err",
            title: `Confirmed TTP (ADAMTS-13 <${admCritLow}%) — MAHA with Normal Coags`,
            detail: `Severe ADAMTS-13 deficiency (${adamts13}% < ${admCritLow}%) with schistocytes, thrombocytopenia, and normal PT/aPTT/fibrinogen/D-dimer confirms TTP. Urgent hematology / plasma exchange management.${clueText}`,
          };
        } else {
          tma = {
            category: "ttp_hus_hellp",
            tone: "err",
            title: "MAHA with Normal Coagulation — Suspect TTP / HUS / HELLP",
            detail: `Schistocytes + thrombocytopenia + normal PT/aPTT/fibrinogen/D-dimer: check urgent ADAMTS-13 (<${admCritLow}% = TTP), creatinine/Shiga toxin (HUS), and AST/pregnancy (HELLP).${clueText}`,
          };
        }
      } else if (hasExtrinsic && aptt !== null && fib !== null && ddHigh) {
        tma = {
          category: "indeterminate_ddimer",
          tone: confirmedTtp ? "err" : "warn",
          title: confirmedTtp ? `Confirmed TTP (ADAMTS-13 <${admCritLow}%) — Elevated D-dimer` : "MAHA with Normal PT/aPTT/Fib but Elevated D-dimer",
          detail: confirmedTtp
            ? `D-dimer (${dDimer} mg/L FEU) is elevated alongside severe ADAMTS-13 deficiency; evaluate concurrent DIC while initiating urgent TTP management.${clueText}`
            : `D-dimer (${dDimer} mg/L FEU) is elevated: evaluate early/compensated DIC alongside TTP/HUS/HELLP (check ADAMTS-13, Cr, AST).${clueText}`,
        };
      } else {
        tma = {
          category: "pending_coag",
          tone: confirmedTtp ? "err" : "warn",
          title: confirmedTtp ? `Confirmed TTP (ADAMTS-13 <${admCritLow}%) — Coag Panel Pending` : "MAHA Pending Complete Coagulation Panel",
          detail: `${confirmedTtp ? "Initiate urgent TTP evaluation; complete PT, aPTT, fibrinogen, and D-dimer to exclude concurrent DIC." : "Enter PT, aPTT, fibrinogen, and D-dimer to distinguish DIC (abnormal coags) from TTP/HUS/HELLP (normal coags)."}${clueText}`,
        };
      }
      addIssue(issues, tma.tone === "err" ? "ERROR" : "WARNING", "TMA / MAHA", `${tma.title}: ${tma.detail}`, "hemoAdamts13");
    }

    return {
      rowMap,
      qcBlocked: false,
      values: { pt, inr, calcInr, aptt, tt, rt, fib, dDimer, antiXa, adamts13 },
      flags,
      pathways,
      pattern,
      mixing,
      dic,
      hit,
      tma,
      criticals,
      issues,
    };
  };

  const evaluateCase = (caseState, library, settings) => {
    const specimenEval = evaluateSpecimen(caseState);
    const cbcEval = evaluateCbc(caseState, library, settings);
    const manualEval = evaluateManual(caseState, cbcEval, settings, library);
    const morphEval = evaluateMorphology(caseState, cbcEval, library, settings, manualEval);
    const hemostasisEval = evaluateHemostasis(caseState, cbcEval, morphEval, library, settings);

    const allIssues = [
      ...specimenEval.issues,
      ...cbcEval.issues,
      ...morphEval.issues,
      ...manualEval.issues,
      ...hemostasisEval.issues,
    ];
    const criticals = [
      ...cbcEval.criticals,
      ...morphEval.criticals,
      ...hemostasisEval.criticals,
    ];
    const hrTriggers = [...new Set([...cbcEval.hrTriggers, ...morphEval.hrTriggers, ...manualEval.hrTriggers])];

    const errorCount = allIssues.filter((i) => i.severity === "ERROR").length;
    const warnCount = allIssues.filter((i) => i.severity === "WARNING").length;

    return {
      specimenEval,
      cbcEval,
      morphEval,
      manualEval,
      hemostasisEval,
      allIssues,
      criticals,
      hrTriggers,
      summary: {
        errorCount,
        warnCount,
        criticalCount: criticals.length,
        hrCount: hrTriggers.length,
        reflexCount: cbcEval.reflexTriggers.length,
        specimenBlocked: !specimenEval.reportable,
      },
    };
  };

  const CE = {
    getProfileTableRows,
    flagValue,
    gradePoikilocyte,
    evaluateSpecimen,
    evaluateCbc,
    evaluateMorphology,
    evaluateManual,
    evaluateHemostasis,
    evaluateCase,
  };

  Object.assign(Heme, { CE });
})(window.Heme = window.Heme || {});
