(function (Heme) {
  "use strict";

  const { hasOwn, isPlainObj, addIssue, Config, Utils } = Heme;
  const num = Utils.toNumOrNull;
  const roundTo = Utils.roundTo;

  const SETTING_MINS = {
    nrbcCorrectionThreshold: 1,
    ptMnpt: 0.01,
    ptIsi: 0.01,
    ptUln: 0.01,
    apttUln: 0.01,
    wbcFieldFactor: 0.01,
    pltFieldFactor: 0.01,
    hemoQcPct: 0.01,
  };

  const getSetting = (settings, key) => {
    const def = Config.buildDefaultSettings();
    const raw = isPlainObj(settings) ? settings[key] : undefined;
    if (key === "poikGradingStandard") return raw === "icsh" ? "icsh" : "bcit";
    const n = num(raw);
    const min = SETTING_MINS[key] ?? 0;
    return n !== null && n >= min ? n : def[key];
  };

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
      }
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
        const hasApttOrMix = [hemo.aptt, hemo.mixNpp, hemo.mixPatient, hemo.mixImmediate, hemo.mixControl2h, hemo.mixIncubated2h].some((v) => num(v) !== null);
        const hasPtOrInr = num(hemo.pt) !== null || num(hemo.inr) !== null;
        if (isUfh && (hasApttOrMix || num(hemo.antiXa) !== null) && transit > 1) {
          emit("ERROR", "Stability (UFH)", `Unspun UFH specimen aged ${transit} h exceeds 1 h stability (PF4 neutralizes heparin → falsely shortened aPTT / low Anti-Xa). ${actionPhrase}`, "spTransitHours");
        } else if (hasApttOrMix && transit > 4) {
          emit("ERROR", "Stability (aPTT)", `aPTT / mixing specimen aged ${transit} h exceeds 4 h stability limit (labile Factors V/VIII degrade). ${actionPhrase}`, "spTransitHours");
        }
        if ((hasPtOrInr || num(hemo.tt) !== null || num(hemo.fibrinogen) !== null || num(hemo.adamts13) !== null) && transit > 24) {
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

    const posNum = (raw, label, target, { allowZero = true } = {}) => {
      const v = num(raw);
      if (v !== null && (allowZero ? v < 0 : v <= 0)) {
        addIssue(issues, "ERROR", "Input Range", `${label} ${allowZero ? "cannot be negative" : "must be > 0"}.`, target);
        return null;
      }
      return v;
    };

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
    const citTubeInvalid = (sp.tubeType === "citrate" && !sp.fillRatioOk) || sp.tubeType === "serum";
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
    const tibc = posNum(cbc.tibc, "TIBC", "cbcTibc");
    const transferrinSat = iron !== null && tibc !== null && tibc > 0 ? roundTo((iron / tibc) * 100, 1) : null;
    const mentzerIndex = mcv !== null && rbc !== null && rbc > 0 ? roundTo(mcv / rbc, 1) : null;

    return {
      profile,
      rowMap,
      isPregnant,
      values: { wbc, rbc, hb, hct, mcv, mch, mchc, rdw, pltRaw, activePlt, usingCitratePlt, mpv, reticPct, reticAbs: computedRetAbs, nrbcPer100, nrbcAbs },
      calculated: { mcv: calcMcv, mch: calcMch, mchc: calcMchc, transferrinSat, mentzerIndex, pltDeltaPct, hbDelta },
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
      // ICSH 2015: 1%/2% cutoffs apply strictly to schistocytes; others use 5–20% (2+) and >20% (3+)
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
    if (tier === "low") {
      if (n <= 6) return "1+";
      if (n <= 10) return "2+";
      return "3+";
    }
    if (n < 10) return "Rare";
    if (n <= 19) return "2+";
    return "3+";
  };

  const evaluateMorphology = (caseState, cbcEval, _library, settings, manualEval = null) => {
    const morph = caseState?.morphology || {};
    const cbc = caseState?.cbc || {};
    const issues = [];
    const criticals = [];
    const hrTriggers = [];

    const estTol = getSetting(settings, "pbfEstimateTolPct");
    const wbcFactor = getSetting(settings, "wbcFieldFactor");
    const pltFactor = getSetting(settings, "pltFieldFactor");
    const poikStd = getSetting(settings, "poikGradingStandard");

    const slideInfo = Config.SLIDE_QUALITIES[morph.slideQuality] || Config.SLIDE_QUALITIES.acceptable;
    const stainInfo = Config.STAIN_QUALITIES[morph.stainQuality] || Config.STAIN_QUALITIES.acceptable;
    if (morph.slideQuality && morph.slideQuality !== "acceptable") {
      addIssue(issues, "WARNING", "Slide Quality", `${slideInfo.label}: ${slideInfo.fix}`, "morphSlideQuality");
    }
    if (morph.stainQuality && morph.stainQuality !== "acceptable") {
      addIssue(issues, "WARNING", "Stain Quality", `${stainInfo.label}: ${stainInfo.fix}`, "morphStainQuality");
    }

    // PBF WBC Estimate QC (compared to UNCORRECTED analyzer WBC per BCIT Review Q4 #10)
    let wbcEstimate = { est: null, analyzer: cbcEval.values.wbc, lo: null, hi: null, status: "empty" };
    const wt = num(morph.wbcEstTotal);
    const wf = num(morph.wbcEstFields);
    if (wt !== null && wt < 0) {
      addIssue(issues, "ERROR", "WBC Estimate QC", "WBC estimate count cannot be negative.", "morphWbcEstTotal");
    } else if (wt !== null && wf !== null && wf > 0) {
      const est = roundTo((wt / wf) * wbcFactor, 1);
      const analyzer = cbcEval.values.wbc;
      if (analyzer !== null && analyzer > 0) {
        const lo = roundTo(analyzer * (1 - estTol / 100), 1);
        const hi = roundTo(analyzer * (1 + estTol / 100), 1);
        const ok = est >= lo - 0.05 && est <= hi + 0.05;
        wbcEstimate = { est, analyzer, lo, hi, status: ok ? "pass" : "fail" };
        if (!ok) {
          addIssue(issues, "WARNING", "WBC Estimate QC", `PBF WBC estimate (${est}) falls outside ±${estTol}% of uncorrected analyzer WBC (${analyzer}; range ${lo}–${hi} ×10⁹/L). Verify slide ID, check monolayer, recount 10 fields, or remake smear.`, "morphWbcEstTotal");
        }
      } else {
        wbcEstimate = { est, analyzer: null, lo: null, hi: null, status: "computed" };
      }
    }

    // PBF PLT Estimate QC
    let pltEstimate = { est: null, analyzer: cbcEval.values.activePlt, lo: null, hi: null, status: "empty", avgPerHpf: null };
    const ptTot = num(morph.pltEstTotal);
    const pf = num(morph.pltEstFields);
    if (ptTot !== null && ptTot < 0) {
      addIssue(issues, "ERROR", "PLT Estimate QC", "PLT estimate count cannot be negative.", "morphPltEstTotal");
    } else if (ptTot !== null && pf !== null && pf > 0) {
      const avgPerHpf = roundTo(ptTot / pf, 1);
      const est = roundTo(avgPerHpf * pltFactor, 0);
      const analyzer = cbcEval.values.activePlt;
      if (analyzer !== null && analyzer > 0) {
        const lo = roundTo(analyzer * (1 - estTol / 100), 0);
        const hi = roundTo(analyzer * (1 + estTol / 100), 0);
        const ok = est >= lo - 1 && est <= hi + 1;
        pltEstimate = { est, analyzer, lo, hi, status: ok ? "pass" : "fail", avgPerHpf };
        if (!ok) {
          addIssue(issues, "WARNING", "PLT Estimate QC", `PBF PLT estimate (${est} ×10⁹/L; ${avgPerHpf}/HPF) falls outside ±${estTol}% of active PLT (${analyzer}; range ${lo}–${hi}). Inspect feathered edge for clumps/fibrin or verify slide ID.`, "morphPltEstTotal");
        }
      } else {
        pltEstimate = { est, analyzer: null, lo: null, hi: null, status: "computed", avgPerHpf };
      }
    }

    // WBC differential
    const rawTarget = num(morph.diffTarget);
    const diffTarget = rawTarget !== null && rawTarget > 0 ? rawTarget : 100;
    const rawDiff = isPlainObj(morph.diffCounts) ? morph.diffCounts : {};
    let diffTotal = 0;
    let hasAnyDiff = false;
    let hasNegativeDiff = false;
    const diffRows = Config.WBC_DIFF_CELLS.map((cell) => {
      const parsed = num(rawDiff[cell.key]);
      if (parsed !== null && parsed < 0) {
        hasNegativeDiff = true;
        addIssue(issues, "ERROR", "WBC Differential", `${cell.label} count cannot be negative (${parsed}).`, `diff${cell.key[0].toUpperCase()}${cell.key.slice(1)}`);
        return { ...cell, count: 0 };
      }
      const count = parsed ?? 0;
      if (parsed !== null) hasAnyDiff = true;
      diffTotal += count;
      return { ...cell, count };
    });
    const effWbc = cbcEval.effectiveWbcForDiff;
    const diffWithAbs = diffRows.map((row) => {
      const pct = diffTotal > 0 ? roundTo((row.count / diffTotal) * 100, 1) : 0;
      const abs = effWbc !== null && diffTotal > 0 ? roundTo((row.count / diffTotal) * effWbc, 2) : null;
      const pctRow = row.riPctCode ? cbcEval.rowMap.get(row.riPctCode) : null;
      const absRow = row.riAbsCode ? cbcEval.rowMap.get(row.riAbsCode) : null;
      const riPct = pctRow && (pctRow.refLow !== null || pctRow.refHigh !== null) ? [pctRow.refLow ?? 0, pctRow.refHigh ?? ""] : row.riPct;
      const riAbs = absRow && (absRow.refLow !== null || absRow.refHigh !== null) ? [absRow.refLow ?? 0, absRow.refHigh ?? ""] : row.riAbs;
      const absFlag = !hasNegativeDiff && abs !== null && absRow ? flagValue(abs, absRow) : "";
      return { ...row, pct, abs, riPct, riAbs, absFlag };
    });
    const diffComplete = hasAnyDiff && !hasNegativeDiff && diffTotal === diffTarget;

    if (hasAnyDiff && !hasNegativeDiff && diffTotal !== diffTarget) {
      addIssue(issues, "WARNING", "WBC Differential", `Differential sums to ${diffTotal} cells (target: ${diffTarget}). Percentages and absolute counts use current total.`, "diffSegs");
    }

    const getCell = (k) => diffWithAbs.find((c) => c.key === k) || { count: 0, pct: 0, abs: null };
    const anc = effWbc !== null && !hasNegativeDiff && (diffComplete || (diffTotal > 0 && diffTotal >= diffTarget))
      ? roundTo(((getCell("segs").count + getCell("bands").count) / diffTotal) * effWbc, 2)
      : null;

    if (anc !== null && anc < 0.5) {
      const msg = `Critical severe neutropenia (ANC ${anc} ×10⁹/L < 0.5). High infection risk — immediate clinical alert.`;
      criticals.push(msg);
      addIssue(issues, "ERROR", "Critical ANC", msg, "diffSegs");
    }

    const wbcFlags = Array.isArray(morph.wbcFlags) ? morph.wbcFlags : [];
    const blastsCount = getCell("blasts").count;
    const promyelosCount = getCell("promyelos").count;
    const blastsPct = getCell("blasts").pct;
    const promyelosPct = getCell("promyelos").pct;
    const aplConcern = !hasNegativeDiff && (promyelosCount > 0 && (promyelosPct >= 20 || wbcFlags.includes("auer_rods"))) && (diffTotal >= diffTarget || promyelosCount >= 20);

    if (!hasNegativeDiff && ((diffTotal >= diffTarget && blastsPct >= 20) || blastsCount >= Math.ceil(diffTarget * 0.2))) {
      const msg = `Blasts ${blastsPct}% (≥20%): acute leukemia threshold. Immediate Hematopathologist Referral (HR) and flow cytometry workup.`;
      criticals.push(msg);
      hrTriggers.push(`Blasts ${blastsPct}%`);
      addIssue(issues, "ERROR", "Blasts ≥20%", msg, "diffBlasts");
    } else if (!hasNegativeDiff && blastsCount > 0) {
      hrTriggers.push(`Circulating blasts (${blastsCount} cell${blastsCount === 1 ? "" : "s"}, ${blastsPct}%)`);
      addIssue(issues, "ERROR", "Circulating Blasts", `Circulating blasts detected (${blastsCount} counted). Immediate Hematopathologist Referral (HR) required.`, "diffBlasts");
    }

    if (aplConcern) {
      const msg = `Abnormal promyelocytes (${promyelosPct}% / ${promyelosCount} counted): blast-equivalent threshold — urgently rule out Acute Promyelocytic Leukemia (APL, PML::RARA) and DIC.`;
      criticals.push(msg);
      hrTriggers.push(`Promyelocytes ${promyelosPct}% (Rule out APL)`);
      addIssue(issues, "ERROR", "Rule Out APL", msg, "diffPromyelos");
    }

    if (wbcFlags.includes("hairy_cells")) {
      hrTriggers.push("Hairy / villous lymphocytes");
      addIssue(issues, "WARNING", "Hairy / Villous Lymphocytes", "Hairy/villous lymphocytes noted — recommend peripheral blood flow cytometry and BRAF V600E testing.", "morphWbcFlags");
    }

    if (!hasNegativeDiff && diffTotal >= diffTarget && getCell("bands").pct > 10) {
      addIssue(issues, "INFO", "Left Shift", `Elevated band neutrophils (${getCell("bands").pct}%) — left shift.`, "diffBands");
    }
    const isPedsOrNewborn = caseState?.patient?.populationProfile === "newborn" || caseState?.patient?.populationProfile === "pediatric";
    if (!hasNegativeDiff && !isPedsOrNewborn && diffTotal >= diffTarget && getCell("lymphs").abs !== null && getCell("lymphs").abs > 5.0) {
      hrTriggers.push(`Absolute lymphocytosis (${getCell("lymphs").abs} ×10⁹/L)`);
      addIssue(issues, "WARNING", "Lymphocytosis", `Absolute lymphocytosis (${getCell("lymphs").abs} ×10⁹/L > 5.0). Evaluate for reactive vs CLL (smudge cells, flow cytometry).`, "diffLymphs");
    }
    if (wbcFlags.includes("platelet_clumps") && num(caseState?.specimen?.citrateRecollectPlt) === null) {
      addIssue(issues, "WARNING", "EDTA Pseudothrombocytopenia", "Platelet clumps/satellitism noted on PBF: recollect in 3.2% sodium citrate and multiply analyzer PLT × 1.1.", "spCitrateRecollectPlt");
    }

    // Poikilocytes
    const poikRaw = isPlainObj(morph.poikilocytes) ? morph.poikilocytes : {};
    const poikGrades = {};
    let hasSchistocytes = false;
    Config.POIKILOCYTES.forEach((p) => {
      const v = num(poikRaw[p.key]);
      if (v !== null && v < 0) {
        addIssue(issues, "ERROR", "Poikilocytes", `${p.label} count cannot be negative.`, `poik_${p.key}`);
        poikGrades[p.key] = { avg: null, grade: "" };
        return;
      }
      const grade = v !== null && v > 0 ? gradePoikilocyte(v, p.tier, poikStd, p.key) : "";
      poikGrades[p.key] = { avg: v, grade };
      if (p.key === "schistocyte" && v !== null && v > 0) {
        hasSchistocytes = true;
        const msg = `CRITICAL: Schistocytes present (${v}/HPF, ${grade}). Suspect MAHA (DIC, TTP, HUS, HELLP) — check PLT, coagulation panel, LDH, and haptoglobin immediately!`;
        criticals.push(msg);
        hrTriggers.push(`Schistocytes (${grade})`);
        addIssue(issues, "ERROR", "Schistocytes", msg, `poik_${p.key}`);
      } else if (p.key === "sickle" && v !== null && v > 0) {
        hrTriggers.push(`Sickle cells (${grade})`);
        addIssue(issues, "WARNING", "Sickle Cells", `Sickle cells (${v}/HPF, ${grade}) significant even in low numbers. Confirm Hb S / electrophoresis history.`, `poik_${p.key}`);
      }
    });

    if (morph.rouleaux) {
      hrTriggers.push("Rouleaux (HR required)");
      addIssue(issues, "WARNING", "Rouleaux", "Rouleaux reported: Abnormal, consistent with indices/high protein — Hematopathologist Referral (HR) required per BCIT SOP.", "morphRouleaux");
    }
    if (morph.agglutination) {
      if (morph.prewarmResolved) {
        addIssue(issues, "INFO", "Cold Agglutinin", "RBC agglutination resolved with 37 °C pre-warming — report warmed CBC results.", "morphAgglutination");
      } else {
        hrTriggers.push("RBC agglutination");
        addIssue(issues, "WARNING", "RBC Agglutination", "RBC agglutination observed (suspect Cold Agglutinin Disease): pre-warm EDTA sample to 37 °C for 15–30 min and rerun CBC.", "morphAgglutination");
      }
    }

    const inclusions = Array.isArray(morph.inclusions) ? morph.inclusions : [];
    if (wbcFlags.includes("auer_rods")) {
      hrTriggers.push("Auer rods (AML/APL emergency)");
      criticals.push("Auer rods identified: myeloid acute leukemia (rule out APL/t(15;17) immediately due to DIC bleeding risk).");
      addIssue(issues, "ERROR", "Auer Rods", "Auer rods confirm myeloid lineage (AML). Immediately evaluate for Acute Promyelocytic Leukemia (APL) & DIC.", "morphWbcFlags");
    }

    // Parasitemia
    let parasitemiaPct = null;
    if (morph.parasitesSeen) {
      const inf = num(morph.parasiteInfectedRbcs);
      const tot = num(morph.parasiteTotalRbcs);
      if (inf !== null && inf < 0) {
        addIssue(issues, "ERROR", "Parasitemia", "Infected RBC count cannot be negative.", "morphParasiteInf");
      } else if (inf !== null && tot !== null && tot > 0 && inf > tot) {
        addIssue(issues, "ERROR", "Parasitemia", `Infected RBC count (${inf}) cannot exceed total RBCs counted (${tot}).`, "morphParasiteInf");
      } else if (inf !== null && tot !== null && tot > 0) {
        parasitemiaPct = roundTo((inf / tot) * 100, 2);
        if (parasitemiaPct >= 5) {
          const msg = `CRITICAL: Severe parasitemia ${parasitemiaPct}% (≥5%). Urgent medical alert for severe P. falciparum malaria.`;
          criticals.push(msg);
          hrTriggers.push(`Malaria parasitemia ${parasitemiaPct}%`);
          addIssue(issues, "ERROR", "Parasitemia", msg, "morphParasiteInf");
        } else if (parasitemiaPct >= 2) {
          hrTriggers.push(`Parasitemia ${parasitemiaPct}%`);
          addIssue(issues, "WARNING", "Parasitemia", `High parasitemia ${parasitemiaPct}% (≥2%). Confirm speciation (thick/thin Giemsa + rapid Ag / Alethia DNA).`, "morphParasiteInf");
        } else {
          hrTriggers.push(`Intraerythrocytic parasites (${parasitemiaPct}%)`);
        }
      } else {
        hrTriggers.push("Intraerythrocytic parasites seen");
        addIssue(issues, "WARNING", "Parasites", "Parasites flagged — count ring forms per ≥1000 RBCs for % parasitemia and differentiate Babesia (tetrads, neg. malaria RDT).", "morphParasiteInf");
      }
    }

    // Anemia, Hemolysis & Neoplasm Pattern Synthesis (using profile-aware MCV/Hb/WBC/PLT RIs!)
    const impressions = [];
    const { hb, mcv, mchc, rdw, activePlt, reticAbs } = cbcEval.values;
    const { mentzerIndex, transferrinSat } = cbcEval.calculated;
    const ferritin = num(cbc.ferritin);
    const b12 = num(cbc.b12);
    const folate = num(cbc.folate);
    const ldh = num(cbc.ldh);
    const haptoglobin = num(cbc.haptoglobin);
    const indirectBili = num(cbc.indirectBili);
    const effectiveReticAbs = reticAbs ?? manualEval?.retic?.absE9L ?? null;
    const hbLowRef = cbcEval.rowMap.get("HB")?.refLow ?? 120;
    const wbcLowRef = cbcEval.rowMap.get("WBC")?.refLow ?? 4.0;
    const pltLowRef = cbcEval.rowMap.get("PLT")?.refLow ?? 150;
    const mcvLowRef = cbcEval.rowMap.get("MCV")?.refLow ?? 80;
    const mcvHighRef = cbcEval.rowMap.get("MCV")?.refHigh ?? 100;
    const isAnemic = hb !== null && hb < hbLowRef;
    const isPancytopenic = isAnemic && effWbc !== null && effWbc < wbcLowRef && activePlt !== null && activePlt < pltLowRef;
    const hasHemolysisLabs = (ldh !== null && ldh > 250) || (haptoglobin !== null && haptoglobin < 0.3) || (indirectBili !== null && indirectBili > 17);
    const smudgeCount = num(morph.smudgeCells) ?? 0;

    if (isPancytopenic) {
      impressions.push({ title: "Pancytopenia / Bone Marrow Failure Pattern", tone: "err", detail: "Low Hb, WBC, and PLT for patient profile. Differential: aplastic anemia, MDS, acute leukemia, megaloblastic anemia, hypersplenism (BM biopsy / HR)." });
    }

    if (isAnemic && mcv !== null) {
      if (mcv < mcvLowRef) {
        if (ferritin !== null && ferritin >= 100) {
          impressions.push({ title: "Anemia of Inflammation (AI) / Non-IDA Microcytic Pattern", tone: "info", detail: `Microcytic (${mcv} fL) with ferritin ${ferritin} µg/L (≥100). Consider AI/CKD, thalassemia, sideroblastic anemia, or mixed IDA + inflammation.` });
        } else if ((ferritin !== null && ferritin < 30) || (ferritin === null && ((transferrinSat !== null && transferrinSat < 15) || (mentzerIndex !== null && mentzerIndex > 13 && rdw !== null && rdw > 14.5)))) {
          impressions.push({ title: "Iron Deficiency Anemia (IDA)", tone: "warn", detail: `Microcytic (${mcv} fL)${mentzerIndex !== null ? `, Mentzer ${mentzerIndex}` : ""}${transferrinSat !== null ? `, TSAT ${transferrinSat}%` : ""}${ferritin !== null ? `, ferritin ${ferritin} µg/L` : ""}. Follow up iron panel/GI blood loss.` });
        } else if ((mentzerIndex !== null && mentzerIndex < 13) || (rdw !== null && rdw <= 14.5)) {
          impressions.push({ title: "Thalassemia Trait (Differential)", tone: "info", detail: `Microcytic homogeneous (${mcv} fL, RDW ${rdw ?? "?"}%${mentzerIndex !== null ? `, Mentzer ${mentzerIndex} <13` : ""}). Consider Hb electrophoresis/HPLC.` });
        } else {
          impressions.push({ title: "Microcytic Anemia Workup", tone: "info", detail: "Differential: IDA, Anemia of Inflammation (AI), thalassemia, sideroblastic anemia, lead toxicity (check ferritin, TIBC, retic, Hb electrophoresis)." });
        }
      } else if (mcv > mcvHighRef) {
        const hasMegaMorph = (poikGrades.macro_ovalocyte?.avg ?? 0) > 0 || wbcFlags.includes("hyperseg_neut");
        if (hasMegaMorph || (b12 !== null && b12 < 150) || (folate !== null && folate < 10)) {
          impressions.push({ title: "Megaloblastic Anemia", tone: "warn", detail: "Macrocytic with oval-macrocytes/hypersegmented neutrophils or low B₁₂/folate. Check B₁₂, folate, MMA, homocysteine." });
        } else {
          impressions.push({ title: "Non-Megaloblastic Macrocytic Anemia", tone: "info", detail: "Differential: liver disease, alcohol, reticulocytosis, MDS, hypothyroidism, drugs (check retics, LFTs, TSH)." });
        }
      } else {
        if ((effectiveReticAbs !== null && effectiveReticAbs > 115) || hasHemolysisLabs || hasSchistocytes) {
          impressions.push({ title: "Normocytic — Hemolytic / Acute Blood Loss Pattern", tone: "warn", detail: "Elevated reticulocytes or hemolysis markers. Review DAT, LDH, haptoglobin, bilirubin, and poikilocytes." });
        } else if (!isPancytopenic) {
          impressions.push({ title: "Normocytic Hypoproliferative / Mixed Anemia", tone: "info", detail: "Differential: Anemia of Inflammation/CKD, early IDA, acute bleeding before retic rise, or marrow suppression." });
        }
      }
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
    if (wbcFlags.includes("toxic_gran") && ((diffTotal >= diffTarget && getCell("bands").pct > 10) || (effWbc !== null && effWbc > 11))) {
      impressions.push({ title: "Reactive Neutrophilia / Left Shift", tone: "info", detail: "Toxic granulation/Döhle bodies/vacuoles with leukocytosis or left shift favors bacterial infection or acute inflammation." });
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
    if (aplConcern) {
      impressions.push({ title: "Suspect Acute Promyelocytic Leukemia (APL)", tone: "err", detail: "Abnormal promyelocytes ≥20% or with Auer rods. Medical emergency: check PML::RARA, coagulation panel, and DIC status immediately." });
    } else if (!hasNegativeDiff && ((diffTotal >= diffTarget && blastsPct >= 20) || blastsCount >= Math.ceil(diffTarget * 0.2))) {
      impressions.push({ title: wbcFlags.includes("auer_rods") ? "Acute Myeloid Leukemia (AML)" : "Acute Leukemia (≥20% Blasts)", tone: "err", detail: "Urgent flow cytometry, cytogenetics, and molecular profiling." });
    } else if (wbcFlags.includes("hairy_cells")) {
      impressions.push({ title: "Suspect Hairy Cell Leukemia / Splenic Lymphoma", tone: "warn", detail: "Hairy/villous lymphocytes noted — recommend peripheral blood flow cytometry and BRAF V600E testing." });
    } else if (effWbc !== null && effWbc > 25 && getCell("myelos").count > 0 && getCell("basos").pct >= 2) {
      impressions.push({ title: "Myeloproliferative Pattern (Rule Out CML)", tone: "warn", detail: "Marked leukocytosis with myelocyte bulge and basophilia — test BCR::ABL1." });
    } else if ((getCell("lymphs").abs ?? 0) > 5.0 && (wbcFlags.includes("smudge_many") || smudgeCount >= 20)) {
      impressions.push({ title: "CLL / Mature Lymphoid Neoplasm Pattern", tone: "warn", detail: "Persistent absolute lymphocytosis + smudge cells — recommend peripheral blood flow cytometry." });
    }

    return {
      slideInfo,
      stainInfo,
      wbcEstimate,
      pltEstimate,
      diffTotal,
      diffTarget,
      diffComplete,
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
    const issues = [];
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

    // 1. Hemocytometer (Neubauer)
    const s1 = num(man.hemoSide1);
    const s2 = num(man.hemoSide2);
    const dil = num(man.hemoDilution);
    const sq = num(man.hemoSquares);
    const depth = num(man.hemoDepth);
    const bfMeta = Config.BODY_FLUID_TYPES[man.hemoFluidType] || Config.BODY_FLUID_TYPES.peripheral_blood;
    let hemocytometer = { status: "empty", avg: null, diffPctMax: null, diffPctMean: null, qcOk: null, tncE6L: null, tncE9L: null, rbcE6L: null, rbcQcOk: null, rbcDiffPct: null, correctedCsfWbc: null, bfInterpretation: "", crystalNote: "", appearanceNote: "" };
    if (s1 !== null && s2 !== null) {
      if (s1 < 0 || s2 < 0 || dil === null || dil <= 0 || sq === null || sq <= 0 || depth === null || depth <= 0) {
        addIssue(issues, "ERROR", "Hemocytometer Input", "Hemocytometer counts must be ≥0 and dilution, squares, and depth must be >0.", "manHemoSide1");
      } else {
        const avgRaw = (s1 + s2) / 2;
        const avg = roundTo(avgRaw, 2);
        const maxVal = Math.max(s1, s2);
        const diff = Math.abs(s1 - s2);
        const diffPctMaxRaw = maxVal > 0 ? (diff / maxVal) * 100 : 0;
        const diffPctMeanRaw = avgRaw > 0 ? (diff / avgRaw) * 100 : 0;
        const diffPctMax = roundTo(diffPctMaxRaw, 1);
        const diffPctMean = roundTo(diffPctMeanRaw, 1);
        const qcOk = diffPctMeanRaw <= hemoQcLimit;
        const tncE6L = roundTo((avgRaw * dil) / (sq * depth), 1);
        const tncE9L = roundTo(tncE6L / 1000, 2);

        let rbcE6L = null;
        let rbcQcOk = null;
        let rbcDiffPct = null;
        const rs1 = num(man.hemoRbcSide1);
        const rs2 = num(man.hemoRbcSide2);
        const rDil = num(man.hemoRbcDilution);
        const rSq = num(man.hemoRbcSquares);
        const sqArea = man.hemoRbcSquareType === "large" ? 1.0 : 0.04;
        if (rs1 !== null && rs2 !== null) {
          if (rs1 < 0 || rs2 < 0 || rDil === null || rDil <= 0 || rSq === null || rSq <= 0) {
            addIssue(issues, "ERROR", "RBC Chamber Input", "RBC chamber counts must be ≥0 and RBC dilution/squares must be >0.", "manRbcS1");
          } else {
            const rAvgRaw = (rs1 + rs2) / 2;
            const rDiffPctRaw = rAvgRaw > 0 ? (Math.abs(rs1 - rs2) / rAvgRaw) * 100 : 0;
            rbcDiffPct = roundTo(rDiffPctRaw, 1);
            rbcQcOk = rDiffPctRaw <= hemoQcLimit;
            // Exact Neubauer volume (mm³ = µL) = rSq * sqArea (0.04 small or 1.0 large) * depth
            rbcE6L = roundTo((rAvgRaw * rDil) / (rSq * sqArea * depth), 0);
            if (!rbcQcOk) {
              addIssue(issues, "ERROR", "RBC Hemocytometer QC", `RBC chamber sides differ by ${rbcDiffPct}% (> ±${hemoQcLimit}%). Clean, recharge, and repeat.`, "manRbcS1");
            }
          }
        }

        let correctedCsfWbc = null;
        const bWbc = num(man.bfBloodWbc) ?? cbcEval.values.wbc;
        const bRbc = num(man.bfBloodRbc) ?? cbcEval.values.rbc;
        if (man.hemoFluidType === "csf" && rbcE6L !== null && rbcE6L > 0 && bWbc !== null && bRbc !== null && bRbc > 0) {
          const expectedWbc = (bWbc * rbcE6L) / (bRbc * 1000);
          correctedCsfWbc = roundTo(Math.max(0, tncE6L - expectedWbc), 1);
        }

        let bfInterpretation = "";
        if (man.hemoFluidType === "csf") {
          const effectiveWbc = correctedCsfWbc !== null ? correctedCsfWbc : tncE6L;
          const isNewborn = cbcEval.profile.table === "RI-CBC-NP" && !cbcEval.profile.keyPrefix;
          if (isNewborn) {
            bfInterpretation = effectiveWbc > 30
              ? `Elevated neonatal CSF TNC (${effectiveWbc} ×10⁶/L > 30): evaluate for neonatal meningitis.`
              : `Within neonatal CSF TNC interval (${effectiveWbc} ×10⁶/L; RI 0–30).`;
          } else if (effectiveWbc > csfCritHigh) {
            bfInterpretation = `Elevated CSF TNC (${effectiveWbc} ×10⁶/L > ${csfCritHigh}): evaluate for meningitis/CNS process with 5-part cytospin diff & Gram stain.`;
          } else if (effectiveWbc > csfRefHigh) {
            bfInterpretation = `Borderline elevated CSF TNC (${effectiveWbc} ×10⁶/L; adult RI 0–${csfRefHigh}, neonate up to 30).`;
          } else {
            bfInterpretation = `Normal adult CSF TNC (${effectiveWbc} ×10⁶/L; RI 0–${csfRefHigh}).`;
          }
        } else if (man.hemoFluidType === "serous") {
          bfInterpretation = tncE6L > serRefHigh ? `Elevated serous WBC (${tncE6L} ×10⁶/L > ${serRefHigh}): exudative/inflammatory/infectious process.` : `Serous WBC (${tncE6L} ×10⁶/L ≤ ${serRefHigh}).`;
        } else if (man.hemoFluidType === "synovial") {
          if (tncE6L > 50000) bfInterpretation = "Synovial WBC >50,000 ×10⁶/L: Septic arthritis (Group IV) until proven otherwise!";
          else if (tncE6L >= 2000) bfInterpretation = "Synovial WBC 2,000–50,000 ×10⁶/L: Inflammatory (Group II/III — check crystals!).";
          else if (tncE6L >= synRefHigh) bfInterpretation = `Synovial WBC ${synRefHigh}–2,000 ×10⁶/L: Non-inflammatory (Group I — OA/trauma).`;
          else bfInterpretation = `Normal synovial WBC (<${synRefHigh} ×10⁶/L).`;
        }

        hemocytometer = { status: qcOk ? "pass" : "fail", avg, diffPctMax, diffPctMean, qcOk, tncE6L, tncE9L, rbcE6L, rbcQcOk, rbcDiffPct, correctedCsfWbc, bfInterpretation, crystalNote: "", appearanceNote: "", unit: bfMeta.unit };
        if (!qcOk) {
          addIssue(issues, "ERROR", "Hemocytometer QC", `Chamber sides differ by ${diffPctMean}% (mean basis; ${diffPctMax}% max basis), exceeding ±${hemoQcLimit}%. Clean, recharge, and repeat manual count.`, "manHemoSide1");
        }
      }
    }

    if (man.hemoFluidType !== "peripheral_blood" && man.bfAppearance && man.bfAppearance !== "clear") {
      if (man.bfAppearance === "cloudy") {
        hemocytometer.appearanceNote = "Cloudy/turbid fluid suggests elevated WBCs, bacteria, crystals, or high protein.";
        addIssue(issues, "INFO", "Fluid Appearance", hemocytometer.appearanceNote, "manBfAppearance");
      } else if (man.bfAppearance === "bloody") {
        hemocytometer.appearanceNote = "Bloody fluid — evaluate traumatic tap vs true hemorrhage (check Tube 1→4 clearing & RBC correction).";
        addIssue(issues, "INFO", "Fluid Appearance", hemocytometer.appearanceNote, "manBfAppearance");
      } else if (man.bfAppearance === "milky") {
        hemocytometer.appearanceNote = "Milky/chylous fluid — consider chylous (triglycerides) or pseudochylous (cholesterol) effusion.";
        addIssue(issues, "INFO", "Fluid Appearance", hemocytometer.appearanceNote, "manBfAppearance");
      } else if (man.bfAppearance === "xanthochromic") {
        hemocytometer.appearanceNote = "Xanthochromic appearance suggests in vivo RBC breakdown (SAH), hyperbilirubinemia, or high protein.";
        if (man.hemoFluidType === "csf" && !man.bfXanthochromia) {
          addIssue(issues, "WARNING", "CSF Xanthochromia", hemocytometer.appearanceNote, "manBfAppearance");
        } else {
          addIssue(issues, "INFO", "Fluid Appearance", hemocytometer.appearanceNote, "manBfAppearance");
        }
      }
    }

    if (man.hemoFluidType === "synovial" && man.bfCrystals && man.bfCrystals !== "none") {
      hemocytometer.crystalNote = Config.CRYSTAL_TYPES[man.bfCrystals] || "";
      if (man.bfCrystals === "msu") addIssue(issues, "INFO", "Synovial Crystals", "Monosodium urate (MSU) crystals identified — compatible with gout.", "manBfCrystals");
      else if (man.bfCrystals === "cppd") addIssue(issues, "INFO", "Synovial Crystals", "CPPD crystals identified — compatible with pseudogout.", "manBfCrystals");
    }

    // Body fluid differential validation
    let bfDiffTotal = 0;
    let hasBfDiff = false;
    let hasNegBfDiff = false;
    const bfDiff = isPlainObj(man.bfDiff) ? man.bfDiff : {};
    const bfKeys = bfMeta.diffMode === "5part"
      ? ["pmn", "lymph", "mono", "eos", "baso", "abnormal"]
      : ["pmn", "macrophageOther", "abnormal"];
    bfKeys.forEach((k) => {
      const v = num(bfDiff[k]);
      if (v !== null && v < 0) {
        hasNegBfDiff = true;
        addIssue(issues, "ERROR", "Body Fluid Diff", `Cytospin percentage (${k}) cannot be negative.`, "bfDiffPmn");
      } else if (v !== null) {
        hasBfDiff = true;
        bfDiffTotal += v;
      }
    });
    if (bfMeta.diffMode !== "none" && hasBfDiff && !hasNegBfDiff && bfDiffTotal !== 100) {
      addIssue(issues, "WARNING", "Body Fluid Diff", `Cytospin ${bfMeta.diffMode === "5part" ? "5-part" : "2-part"} differential sums to ${bfDiffTotal}% (expected 100%).`, "bfDiffPmn");
    }
    if (man.hemoFluidType === "csf" && man.bfXanthochromia) {
      addIssue(issues, "WARNING", "CSF Xanthochromia", "Supernatant xanthochromia suggests subarachnoid hemorrhage (in vivo RBC breakdown) or hyperbilirubinemia/high protein — NOT a simple traumatic tap.", "manBfXanthochromia");
    }
    if (man.hemoFluidType === "csf" && man.bfTubeClearing === "consistent") {
      addIssue(issues, "WARNING", "CSF Tube Clearing", "Bloody appearance unchanged from Tube 1 → Tube 4 favors subarachnoid hemorrhage over traumatic tap.", "manBfTubeClearing");
    }

    // 2. Manual Reticulocyte Count, CRC & RPI
    let retic = { status: "empty", relPct: null, absE9L: null, crc: null, maturationFactor: null, rpi: null, diffPct: null, qcOk: null, interpretation: "" };
    const r1 = num(man.reticSlide1);
    const r2 = num(man.reticSlide2);
    const perSlide = num(man.reticRbcsPerSlide);
    if (r1 !== null && r2 !== null) {
      if (r1 < 0 || r2 < 0 || perSlide === null || perSlide <= 0) {
        addIssue(issues, "ERROR", "Manual Retic Input", "Reticulocyte counts must be ≥0 and RBCs/slide must be >0.", "manReticSlide1");
      } else if (r1 > perSlide || r2 > perSlide) {
        addIssue(issues, "ERROR", "Manual Retic Input", "Reticulocyte count per slide cannot exceed RBCs counted per slide.", "manReticSlide1");
      } else {
        const total = r1 + r2;
        const totalRbcs = perSlide * 2;
        const avg = total / 2;
        const diffPctRaw = avg > 0 ? (Math.abs(r1 - r2) / avg) * 100 : 0;
        const diffPct = roundTo(diffPctRaw, 1);
        const qcOk = diffPctRaw <= retQcLimit;
        const relPct = roundTo((total / totalRbcs) * 100, 2);
        const rbcVal = cbcEval.values.rbc;
        const hctVal = cbcEval.values.hct;
        const absE9L = rbcVal !== null ? roundTo(relPct * rbcVal * 10, 0) : null;
        let crc = null;
        let maturationFactor = null;
        let rpi = null;
        let interpretation = "";
        if (hctVal !== null && hctVal > 0) {
          crc = roundTo(relPct * (hctVal / 0.45), 2);
          maturationFactor = hctVal >= 0.40 ? 1.0 : (hctVal >= 0.30 ? 1.5 : (hctVal >= 0.20 ? 2.0 : 2.5));
          rpi = roundTo(crc / maturationFactor, 2);
          interpretation = rpi >= 2.0
            ? `Adequate marrow response (RPI ${rpi} ≥ 2.0): favors hemolysis or acute blood loss.`
            : `Inadequate marrow response (RPI ${rpi} < 2.0): favors hypoproliferative or ineffective erythropoiesis.`;
        }
        retic = { status: qcOk ? "pass" : "fail", relPct, absE9L, crc, maturationFactor, rpi, diffPct, qcOk, interpretation };
        if (!qcOk) {
          addIssue(issues, "WARNING", "Manual Retic QC", `Retic slide duplicates differ by ${diffPct}% (>${retQcLimit}% tolerance). Remix and recount 1000 RBCs.`, "manReticSlide1");
        }
      }
    }

    // 3. Manual Microhematocrit (PCV)
    let pcv = { status: "empty", mean: null, diff: null, qcOk: null };
    const p1 = num(man.pcvTube1);
    const p2 = num(man.pcvTube2);
    if (p1 !== null && p2 !== null) {
      if (p1 < 0 || p2 < 0 || p1 > 1 || p2 > 1) {
        pcv = { status: "invalid", mean: null, diff: null, qcOk: false };
        addIssue(issues, "ERROR", "Microhematocrit Input", "PCV values must be SI decimal fractions between 0 and 1 L/L (e.g., 0.42).", "manPcvTube1");
      } else {
        const mean = roundTo((p1 + p2) / 2, 3);
        const diffRaw = Math.abs(p1 - p2);
        const diff = roundTo(diffRaw, 3);
        const hemolyzed = man.pcvPlasmaAppearance === "pink" || Boolean(caseState?.specimen?.hemolyzed);
        const qcOk = !hemolyzed && diffRaw <= pcvQcLimit + 1e-9;
        pcv = { status: hemolyzed ? "invalid" : (qcOk ? "pass" : "fail"), mean, diff, qcOk };
        if (hemolyzed) {
          addIssue(issues, "ERROR", "Microhematocrit Invalid", "Hemolyzed specimen / pink-tinged plasma — lysed RBCs falsely lower PCV. Reject manual microhematocrit result.", "manPcvPlasma");
        } else if (!qcOk) {
          addIssue(issues, "WARNING", "Microhematocrit QC", `Duplicate capillary tubes differ by ${diff.toFixed(3)} L/L (>${pcvQcLimit} L/L tolerance). Repeat spin.`, "manPcvTube1");
        }
      }
    }

    // 4. Westergren ESR
    let esr = { status: "empty", val: null, limit: null };
    const esrVal = num(man.esrMmHr);
    const esrAge = num(man.esrAgeYears) ?? num(caseState?.patient?.ageYears);
    const esrHrs = num(man.esrHoursSinceDraw);
    if (esrVal !== null && esrVal < 0) {
      addIssue(issues, "ERROR", "ESR Input", "ESR cannot be negative.", "manEsrVal");
    } else if (esrVal !== null) {
      if (esrHrs !== null && esrHrs > esrStabLimit) {
        addIssue(issues, "WARNING", "ESR Stability", `ESR performed at ${esrHrs} h (>${esrStabLimit} h stability). Aging RBCs swell and settle slower (falsely low).`, "manEsrHours");
      }
      const sex = man.esrSex !== "unspecified" ? man.esrSex : (cbcEval.profile.sex || "unspecified");
      const limit = sex === "male" ? (esrAge !== null && esrAge >= 50 ? 20 : 15) : (sex === "female" ? (esrAge !== null && esrAge >= 50 ? 30 : 20) : 20);
      esr = { status: esrVal > limit ? "high" : "normal", val: esrVal, limit };
    }

    // 5. Citrate High-Hct Adjustment (CLSI H21: C = 0.00185 * (100 - Hct%) * V_blood)
    let citrateAdjust = { status: "empty", hct: null, requiredCitrateMl: null, standardCitrateMl: null, removeCitrateMl: null, totalVolMl: null };
    const manHctRaw = num(man.citrateHct);
    const cHct = resolveEffectiveHct(cbc, man).value;
    const vBlood = num(man.citrateBloodVolMl);
    const ratio = num(man.citrateStandardRatio);
    if (manHctRaw !== null && (manHctRaw < 0 || manHctRaw >= 1)) {
      addIssue(issues, "ERROR", "Citrate Hct Units", `Hct ${manHctRaw} must be an SI decimal fraction < 1.0 L/L (e.g., 0.65 instead of 65%).`, "manCitrateHct");
    } else if (cHct !== null && cHct > 0 && cHct < 1 && vBlood !== null && vBlood > 0 && ratio !== null && ratio > 0) {
      const hctPct = cHct * 100;
      const standardCitrateMl = roundTo(vBlood / ratio, 3);
      if (cHct > 0.55) {
        const requiredCitrateMl = roundTo(0.00185 * (100 - hctPct) * vBlood, 3);
        const removeCitrateMl = roundTo(Math.max(0, standardCitrateMl - requiredCitrateMl), 3);
        citrateAdjust = {
          status: "adjust",
          hct: cHct,
          requiredCitrateMl,
          standardCitrateMl,
          removeCitrateMl,
          totalVolMl: roundTo(vBlood + requiredCitrateMl, 3),
        };
      } else {
        citrateAdjust = { status: "standard", hct: cHct, requiredCitrateMl: standardCitrateMl, standardCitrateMl, removeCitrateMl: 0, totalVolMl: roundTo(vBlood + standardCitrateMl, 3) };
      }
    }

    return { hemocytometer, bfDiffTotal, hasBfDiff, retic, pcv, esr, citrateAdjust, issues };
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
    const rosnerMin = getSetting(settings, "rosnerInhibitorMin");

    const posCoag = (raw, label, target, allowZero = false) => {
      const v = num(raw);
      if (v !== null && (allowZero ? v < 0 : v <= 0)) {
        addIssue(issues, "ERROR", "Coag Input", `${label} must be ${allowZero ? "≥ 0" : "> 0"} (got ${v}).`, target);
        return null;
      }
      return v;
    };

    const pt = posCoag(hemo.pt, "PT", "hemoPt", false);
    const inrIn = posCoag(hemo.inr, "INR", "hemoInr", false);
    const aptt = posCoag(hemo.aptt, "aPTT", "hemoAptt", false);
    const tt = posCoag(hemo.tt, "Thrombin Time", "hemoTt", false);
    const rt = posCoag(hemo.reptilase, "Reptilase Time", "hemoRt", false);
    const fib = posCoag(hemo.fibrinogen, "Fibrinogen", "hemoFib", true);
    const dDimer = posCoag(hemo.dDimer, "D-dimer", "hemoDdimer", true);
    const antiXa = posCoag(hemo.antiXa, "Anti-Xa", "hemoAntiXa", true);
    const adamts13 = posCoag(hemo.adamts13, "ADAMTS-13", "hemoAdamts13", true);

    const calcInr = pt !== null && pt > 0 && ptMnpt > 0 && ptIsi > 0 ? roundTo((pt / ptMnpt) ** ptIsi, 2) : null;
    const inr = inrIn !== null ? inrIn : calcInr;

    const hasAnyMixing = [hemo.mixNpp, hemo.mixPatient, hemo.mixImmediate, hemo.mixControl2h, hemo.mixIncubated2h].some((v) => num(v) !== null);
    const hasAnyCoag = [pt, inr, aptt, tt, rt, fib, dDimer, antiXa, adamts13].some((v) => v !== null) || hasAnyMixing;
    const qcBlocked = hemo.qcStatus === "fail" && hasAnyCoag;
    if (qcBlocked) {
      addIssue(issues, "ERROR", "Coag QC Fail", "Coagulation analyzer 2-level q8h QC FAILED — STOP reporting patient results! Troubleshoot QC, reagents, and instrument before releasing.", "hemoQcStatus");
      return {
        rowMap,
        qcBlocked: true,
        values: { pt, inr, calcInr, aptt, tt, rt, fib, dDimer, antiXa, adamts13 },
        flags: { pt: "", inr: "", aptt: "", tt: "", rt: "", fib: "", dDimer: "", antiXa: "", adamts13: "" },
        pathways: { extrinsic: "empty", intrinsic: "empty", common: "empty", fibrin: "empty" },
        pattern: { title: "Results Held — QC Failure", detail: "Interpretations and flags are suppressed while 2-level q8h QC is in Fail state.", suggestedFactors: ["Troubleshoot QC / reagents / analyzer", "Rerun QC and verify in control"] },
        mixing: { status: "empty", rosnerImm: null, changPct: null, rosnerInc: null, interpretation: "", detail: "" },
        dic: { status: "empty", score: null, components: [], overt: false, complete: false },
        hit: { status: "empty", score: null, risk: "", recommendation: "" },
        tma: null,
        criticals: [],
        issues,
      };
    }
    if (hemo.qcStatus === "warn" && hasAnyCoag) {
      addIssue(issues, "WARNING", "Coag QC Warning", "1₂s QC warning — review Levey-Jennings chart backwards across both levels before reporting.", "hemoQcStatus");
    }

    const antiXaRow = hemo.anticoagContext === "lmwh"
      ? rowMap.get("ANTIXA_LMWH")
      : (hemo.anticoagContext === "ufh" ? rowMap.get("ANTIXA_UFH") : undefined);
    const apttCritHigh = rowMap.get("APTT")?.critHigh ?? 100;
    const flags = {
      pt: flagValue(pt, rowMap.get("PT")),
      inr: flagValue(inr, rowMap.get("INR"), null, critInrHigh, { critHighInclusive: true }),
      aptt: flagValue(aptt, rowMap.get("APTT"), null, apttCritHigh, { critHighInclusive: true }),
      tt: flagValue(tt, rowMap.get("TT")),
      rt: flagValue(rt, rowMap.get("RT")),
      fib: flagValue(fib, rowMap.get("FIB")),
      dDimer: flagValue(dDimer, rowMap.get("DDIMER"), null, null, { refHighInclusive: false }),
      antiXa: antiXaRow ? flagValue(antiXa, antiXaRow) : "",
      adamts13: flagValue(adamts13, rowMap.get("ADAMTS13")),
    };

    if (pt !== null && flags.pt === "CRIT-H") {
      const msg = `Critical high PT (${pt} s > ${rowMap.get("PT").critHigh} s). Immediate physician notification.`;
      criticals.push(msg);
      addIssue(issues, "ERROR", "Critical PT", msg, "hemoPt");
    }
    if (inr !== null && flags.inr === "CRIT-H") {
      const msg = `Critical high INR (${inr} ≥ ${critInrHigh}). High bleeding risk — immediate physician notification.`;
      criticals.push(msg);
      addIssue(issues, "ERROR", "Critical INR", msg, "hemoPt");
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
    const fibCritLow = fibRow?.critLow ?? 1.0;
    const fibPregLow = fibRow?.refLow ?? 3.5;
    if (fib !== null && flags.fib === "CRIT-L") {
      const msg = `Critical low Fibrinogen (${fib} g/L < ${fibCritLow} g/L${isPregnant ? " pregnancy threshold" : ""}). Severe hypofibrinogenemia / bleeding risk.`;
      criticals.push(msg);
      addIssue(issues, "ERROR", "Critical Fibrinogen", msg, "hemoFib");
    } else if (isPregnant && fib !== null && fib < fibPregLow) {
      addIssue(issues, "WARNING", "Obstetric Fibrinogen", `Fibrinogen ${fib} g/L is below the 3rd-trimester RI (${fibPregLow}–${fibRow?.refHigh ?? 6.5} g/L). Normal non-pregnant levels can represent early obstetric DIC.`, "hemoFib");
    }
    if (fib !== null && flags.fib === "CRIT-H") {
      const msg = `Critical high Fibrinogen (${fib} g/L > ${fibRow.critHigh} g/L). Severe acute-phase / prothrombotic elevation.`;
      criticals.push(msg);
      addIssue(issues, "ERROR", "Critical Fibrinogen", msg, "hemoFib");
    }
    const admRow = rowMap.get("ADAMTS13");
    const admCritLow = admRow?.critLow ?? 10;
    if (adamts13 !== null && (admRow ? flags.adamts13 === "CRIT-L" : adamts13 < 10)) {
      const msg = `Critical low ADAMTS-13 (${adamts13}% < ${admCritLow}%): confirms Thrombotic Thrombocytopenic Purpura (TTP).`;
      criticals.push(msg);
      addIssue(issues, "ERROR", "ADAMTS-13", msg, "hemoAdamts13");
    }
    if (antiXa !== null && flags.antiXa === "CRIT-H") {
      const msg = `Critical high Anti-Xa (${antiXa} IU/mL > ${antiXaRow.critHigh} IU/mL). Supratherapeutic anticoagulation — bleeding risk.`;
      criticals.push(msg);
      addIssue(issues, "ERROR", "Critical Anti-Xa", msg, "hemoAntiXa");
    }

    const ttUln = rowMap.get("TT")?.refHigh ?? 20.0;
    const rtUln = rowMap.get("RT")?.refHigh ?? 21.0;
    const fibLowRef = rowMap.get("FIB")?.refLow ?? 2.0;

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
      fibrin: tt === null && fib === null ? "empty" : (ttHigh || fibLow ? "prolonged" : "normal"),
    };

    const patternParts = [];
    const suggestedFactors = [];
    const histBleed = Boolean(ptState.historyBleeding);
    const histThromb = Boolean(ptState.historyThrombosis);
    const creatinine = num(caseState?.cbc?.creatinine);
    const ast = num(caseState?.cbc?.ast);
    let title = "";
    if (extrinsicHigh && apttHigh) {
      title = "Combined Prolonged PT & aPTT (Common / Multiple Factors)";
      patternParts.push("Differential: DIC, severe liver disease, severe Vitamin K deficiency, warfarin overdose, DOAC, heparin excess, or Factor X/V/II/I deficiency.");
      suggestedFactors.push("Fibrinogen & D-dimer", "Factors X, V, II (FV normal in Vit K def, ↓ in liver/DIC)", "1:1 Mixing Study");
    } else if (extrinsicHigh && !apttHigh) {
      title = "Isolated Prolonged PT/INR (Extrinsic Pathway)";
      patternParts.push(hemo.anticoagContext === "warfarin"
        ? "Consistent with warfarin therapy (Factor VII shortest t½)."
        : "Differential: early Vitamin K deficiency, early liver disease, Factor VII deficiency, or warfarin/DOAC.");
      suggestedFactors.push("Factor VII", "1:1 PT Mixing Study", "Vitamin K / LFTs");
    } else if (apttHigh && !extrinsicHigh) {
      title = "Isolated Prolonged aPTT (Intrinsic Pathway)";
      const laClue = hemo.anticoagContext !== "ufh" && histThromb && !histBleed
        ? " Thrombosis history without bleeding favors Lupus Anticoagulant / APS over a bleeding factor deficiency."
        : "";
      patternParts.push((hemo.anticoagContext === "ufh"
        ? "Consistent with unfractionated heparin (UFH) therapy."
        : "Differential: Hemophilia A (VIII), B (IX), XI, XII/Pre-K/HMWK deficiency, Lupus Anticoagulant, FVIII inhibitor, vWD, or heparin.") + laClue);
      suggestedFactors.push("1:1 aPTT Mixing Study", "Factors VIII, IX, XI, XII", "Lupus Anticoagulant (dRVVT)");
    } else if (hasExtrinsic || aptt !== null) {
      title = "Normal Screening PT / aPTT";
      patternParts.push(histBleed
        ? "Coagulation screen intact despite reported clinical bleeding — prioritize platelet function/vWD, Factor XIII deficiency, or vascular disorder."
        : "Coagulation screen intact. If clinical bleeding persists, consider platelet function/vWD, Factor XIII deficiency, or vascular disorder.");
      if (histBleed) {
        addIssue(issues, "WARNING", "Bleeding History", "Normal PT/aPTT with clinical bleeding history — evaluate vWD, platelet function defect, Factor XIII deficiency, or vascular disorder.", "ptHistBleed");
      }
      suggestedFactors.push("vWF panel", "Platelet function / PFA", "Factor XIII screen");
    }

    if (ttHigh && rt !== null && !rtHigh) {
      const note = "Prolonged TT with normal Reptilase Time: classic heparin (UFH) or DTI (dabigatran) effect.";
      title = title ? `${title} + Heparin/DTI TT Pattern` : "Prolonged TT with Normal Reptilase Time";
      patternParts.push(note);
      suggestedFactors.push("Check line draw / heparin history", "Anti-Xa");
    } else if (ttHigh && rtHigh) {
      const note = "Prolonged TT & Reptilase Time: hypofibrinogenemia, dysfibrinogenemia, or elevated FDPs/DIC.";
      title = title ? `${title} + Dysfibrinogenemia/FDP` : "Prolonged TT & Reptilase Time";
      patternParts.push(note);
      suggestedFactors.push("Clauss Fibrinogen", "D-dimer / FDP");
    } else if (ttHigh) {
      title = title && title !== "Normal Screening PT / aPTT" ? `${title} + Prolonged TT` : "Isolated Prolonged Thrombin Time";
      patternParts.push("Order Reptilase Time to separate heparin/DTI (normal RT) from fibrinogen defect/FDP (prolonged RT).");
      suggestedFactors.push("Reptilase Time", "Clauss Fibrinogen");
    }

    const pattern = { title, detail: patternParts.join(" "), suggestedFactors: [...new Set(suggestedFactors)] };

    // 1:1 Mixing Study (Rosner ICA + Chang % Correction + 2h Incubation)
    const mixNpp = num(hemo.mixNpp);
    const mixPt = num(hemo.mixPatient);
    const mixImm = num(hemo.mixImmediate);
    const mixCtrl2h = num(hemo.mixControl2h);
    const mixInc2h = num(hemo.mixIncubated2h);
    let mixing = { status: "empty", rosnerImm: null, changPct: null, rosnerInc: null, interpretation: "", detail: "" };
    if (mixNpp !== null && mixPt !== null && mixImm !== null) {
      if (mixNpp <= 0 || mixPt <= 0 || mixImm <= 0) {
        addIssue(issues, "ERROR", "Mixing Study Input", "Mixing study clotting times must be > 0 s.", "hemoMixPatient");
      } else if (mixPt <= mixNpp) {
        mixing = {
          status: "invalid_baseline",
          rosnerImm: 0,
          changPct: null,
          rosnerInc: null,
          interpretation: "Patient Baseline Not Prolonged vs NPP",
          detail: `Patient (${mixPt} s) must exceed NPP (${mixNpp} s) before interpreting a 1:1 mixing study.`,
        };
        addIssue(issues, "WARNING", "Mixing Study", mixing.detail, "hemoMixPatient");
      } else {
        const rosnerImm = roundTo(((mixImm - mixNpp) / mixPt) * 100, 1);
        const changPct = roundTo(((mixPt - mixImm) / (mixPt - mixNpp)) * 100, 1);
        let invalid2h = false;
        if ((mixCtrl2h !== null && mixCtrl2h <= 0) || (mixInc2h !== null && mixInc2h <= 0)) {
          invalid2h = true;
          addIssue(issues, "ERROR", "Mixing Study Input", "2 h mixing study clotting times must be > 0 s.", "hemoMixInc2h");
        }
        if (!invalid2h && mixInc2h !== null && mixCtrl2h === null) {
          addIssue(issues, "INFO", "Mixing Study Control", "2 h incubated mix entered without 2 h NPP control; using baseline NPP as reference.", "hemoMixCtrl2h");
        }
        const ctrlRef2h = !invalid2h && mixCtrl2h !== null ? mixCtrl2h : mixNpp;
        const rosnerInc = !invalid2h && mixInc2h !== null ? roundTo(((mixInc2h - ctrlRef2h) / mixPt) * 100, 1) : null;
        const incDeltaOverCtrl = !invalid2h && mixInc2h !== null ? roundTo((mixInc2h - mixImm) - (ctrlRef2h - mixNpp), 1) : null;
        const driftFmt = incDeltaOverCtrl !== null ? `${incDeltaOverCtrl >= 0 ? "+" : ""}${incDeltaOverCtrl} s` : "";
        const delayedInhibitor = !invalid2h && rosnerInc !== null && (rosnerInc > rosnerMin || (incDeltaOverCtrl !== null && incDeltaOverCtrl >= 5.0));

        if (mixImm < mixNpp) {
          addIssue(issues, "WARNING", "Mixing Study", `Immediate 1:1 mix (${mixImm} s) is shorter than NPP (${mixNpp} s), producing negative ICA (${rosnerImm}%). Check assay precision/control.`, "hemoMixImm");
        }

        if (rosnerImm > rosnerMin) {
          const delayedNote = delayedInhibitor ? ` Also prolonged further after 2 h @ 37 °C (ICA ${rosnerInc}%, net drift ${driftFmt}) — consider coexisting time-dependent FVIII inhibitor / Bethesda titer.` : "";
          mixing = {
            status: "inhibitor_immediate",
            rosnerImm,
            changPct,
            rosnerInc,
            interpretation: "Immediate-Acting Inhibitor (Does Not Correct)",
            detail: `Rosner ICA ${rosnerImm}% (> ${rosnerMin}%): suspect Lupus Anticoagulant (dRVVT), heparin contamination, DOAC, or potent factor inhibitor.${delayedNote}`,
          };
        } else if (delayedInhibitor) {
          mixing = {
            status: "inhibitor_delayed",
            rosnerImm,
            changPct,
            rosnerInc,
            interpretation: "Time- & Temp-Dependent Inhibitor (Suspect FVIII Inhibitor)",
            detail: `Immediate ICA ${rosnerImm}%, prolonged after 2 h @ 37 °C (ICA ${rosnerInc}%, net drift ${driftFmt}). Order Bethesda inhibitor titer.`,
          };
          addIssue(issues, "WARNING", "Mixing Study", `${mixing.interpretation}: order Factor VIII activity and Bethesda assay.`, "hemoMixInc2h");
        } else if (rosnerImm < rosnerMax) {
          mixing = {
            status: "factor_deficiency",
            rosnerImm,
            changPct,
            rosnerInc,
            interpretation: !invalid2h && mixInc2h !== null ? "Factor Deficiency (Corrected Immediate & 2 h)" : "Corrected Immediately — Perform 2 h Incubation",
            detail: !invalid2h && mixInc2h !== null
              ? `Rosner ICA ${rosnerImm}% (< ${rosnerMax}%) and remained corrected at 2 h (${rosnerInc}%). Assay deficient ${hemo.mixTarget === "pt" ? "extrinsic/common (VII, X, V, II)" : "intrinsic/common (VIII, IX, XI, XII)"} factors.`
              : `Rosner ICA ${rosnerImm}% (< ${rosnerMax}%). Incubate 2 h @ 37 °C to exclude a time-dependent Factor VIII inhibitor.`,
          };
        } else {
          mixing = {
            status: "borderline",
            rosnerImm,
            changPct,
            rosnerInc,
            interpretation: "Borderline / Indeterminate Mixing Study",
            detail: `Rosner ICA ${rosnerImm}% lies between ${rosnerMax}% and ${rosnerMin}%. Perform specific factor assays and Lupus Anticoagulant testing.`,
          };
        }
      }
    }

    // ISTH Overt DIC Score (Taylor et al. 2001: PLT >100 = 0, <100 = 1, <50 = 2)
    const activePlt = cbcEval.values.activePlt;
    const underlying = Boolean(hemo.dicUnderlyingDisorder);
    let dic = { status: "empty", score: null, components: [], overt: false, complete: false };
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
        const pts = dDimer > 4.0 ? 3 : (dDimer >= 0.5 ? 2 : 0);
        score += pts;
        comps.push({ label: "D-dimer", value: `${dDimer} mg/L FEU`, pts });
      }
      if (pt !== null) {
        const prolong = roundTo(pt - ptUln, 1);
        const pts = prolong >= 6 ? 2 : (prolong >= 3 ? 1 : 0);
        score += pts;
        comps.push({ label: "PT Prolongation", value: `${prolong > 0 ? `+${prolong}` : prolong} s`, pts });
      }
      if (fib !== null) {
        const pts = fib < 1.0 ? 1 : 0;
        score += pts;
        comps.push({ label: "Fibrinogen", value: `${fib} g/L`, pts });
      }
      const complete = comps.length === 4;
      const overt = underlying && score >= 5;
      dic = {
        status: !underlying ? "ungated" : (overt ? "overt" : "non_overt"),
        score,
        components: comps,
        overt,
        complete,
      };
      if (overt) {
        addIssue(issues, "ERROR", "ISTH Overt DIC", `ISTH Overt DIC score ${score}/8${complete ? "" : " (partial)"} (≥5 with underlying trigger). Urgent management and repeat monitoring q6–24h.`, "hemoDicUnderlying");
      } else if (!underlying && score >= 5) {
        addIssue(issues, "INFO", "ISTH DIC Gate", `Calculated DIC components sum to ${score}/8, but ISTH Overt DIC criteria apply ONLY when a known underlying DIC-associated disorder is checked.`, "hemoDicUnderlying");
      }
      if (underlying && !complete) {
        addIssue(issues, "INFO", "ISTH DIC Incomplete", `Only ${comps.length}/4 DIC parameters entered — enter PLT, PT, fibrinogen, and D-dimer for a complete score.`, "hemoFib");
      }
    }

    // 4Ts HIT Score (0–8)
    const hitFields = [hemo.hitThrombocytopenia, hemo.hitTiming, hemo.hitThrombosis, hemo.hitOtherCauses];
    const hitNums = hitFields.map((v) => num(v));
    let hit = { status: "empty", score: null, risk: "", recommendation: "" };
    if (hitNums.every((v) => v !== null && v >= 0 && v <= 2)) {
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
    }

    // TMA / MAHA Cross-Synthesis (requires fibrinogen and D-dimer before claiming Normal Coagulation)
    let tma = null;
    if (morphEval?.hasSchistocytes && activePlt !== null && activePlt < 150) {
      const ddHigh = dDimer !== null && dDimer >= 0.5;
      if (dic.overt || extrinsicHigh || apttHigh || fibLow) {
        tma = {
          category: "dic_maha",
          tone: "err",
          title: "MAHA with Abnormal Coagulation — Suspect DIC",
          detail: "Schistocytes + thrombocytopenia + abnormal PT/INR/aPTT/fibrinogen distinguishes DIC from TTP/HUS/HELLP.",
        };
      } else if (hasExtrinsic && aptt !== null && fib !== null && dDimer !== null && !extrinsicHigh && !apttHigh && !fibLow && !ddHigh) {
        if (adamts13 !== null && adamts13 < 10) {
          tma = {
            category: "ttp_hus_hellp",
            tone: "err",
            title: "Confirmed TTP (ADAMTS-13 <10%) — MAHA with Normal Coags",
            detail: `Severe ADAMTS-13 deficiency (${adamts13}%) with schistocytes, thrombocytopenia, and normal PT/aPTT/fibrinogen/D-dimer confirms TTP. Urgent hematology / plasma exchange management.`,
          };
        } else {
          const clues = [];
          if (isPregnant && ast !== null && ast >= 70) clues.push(`HELLP clue: pregnancy + AST ${ast} U/L (≥70).`);
          if (creatinine !== null && creatinine >= 130) clues.push(`HUS clue: creatinine ${creatinine} µmol/L (≥130).`);
          tma = {
            category: "ttp_hus_hellp",
            tone: "err",
            title: "MAHA with Normal Coagulation — Suspect TTP / HUS / HELLP",
            detail: `Schistocytes + thrombocytopenia + normal PT/aPTT/fibrinogen/D-dimer: check urgent ADAMTS-13 (<10% = TTP), creatinine/Shiga toxin (HUS), and AST/pregnancy (HELLP).${clues.length ? ` ${clues.join(" ")}` : ""}`,
          };
        }
      } else if (hasExtrinsic && aptt !== null && fib !== null && ddHigh) {
        tma = {
          category: "indeterminate_ddimer",
          tone: "warn",
          title: "MAHA with Normal PT/aPTT/Fib but Elevated D-dimer",
          detail: `D-dimer (${dDimer} mg/L FEU) is elevated: evaluate early/compensated DIC alongside TTP/HUS/HELLP (check ADAMTS-13, Cr, AST).${adamts13 !== null && adamts13 < 10 ? ` Severe ADAMTS-13 deficiency (${adamts13}% < 10%) confirms TTP.` : ""}`,
        };
      } else {
        tma = {
          category: "pending_coag",
          tone: "warn",
          title: "MAHA Pending Complete Coagulation Panel",
          detail: "Enter PT, aPTT, fibrinogen, and D-dimer to distinguish DIC (abnormal coags) from TTP/HUS/HELLP (normal coags).",
        };
      }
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
    const hrTriggers = [...new Set([...cbcEval.hrTriggers, ...morphEval.hrTriggers])];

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
