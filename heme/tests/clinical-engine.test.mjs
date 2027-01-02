import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const hemeDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const loadHeme = () => {
  const sandbox = {
    window: {},
    document: { getElementById: () => null, querySelectorAll: () => [] },
    structuredClone: globalThis.structuredClone,
    crypto: globalThis.crypto,
    console,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(hemeDir, "reference_library/library_bundle.js"), "utf8"), sandbox);
  vm.runInContext(fs.readFileSync(path.join(hemeDir, "js/config.js"), "utf8"), sandbox);
  vm.runInContext(fs.readFileSync(path.join(hemeDir, "js/clinical-engine.js"), "utf8"), sandbox);
  vm.runInContext(fs.readFileSync(path.join(hemeDir, "js/storage.js"), "utf8"), sandbox);
  vm.runInContext(fs.readFileSync(path.join(hemeDir, "js/store.js"), "utf8"), sandbox);
  return sandbox.Heme;
};

const Heme = loadHeme();
const { Config, CE, Storage, createFreshCaseState } = Heme;
const LIBRARY = Storage.loadBundledLibrary().tables;
const DEFAULTS = Config.buildDefaultSettings();

const makeCase = (overrides = {}) => {
  const base = createFreshCaseState();
  return {
    patient: { ...base.patient, ...(overrides.patient || {}) },
    specimen: { ...base.specimen, ...(overrides.specimen || {}) },
    cbc: { ...base.cbc, ...(overrides.cbc || {}) },
    morphology: {
      ...base.morphology,
      ...(overrides.morphology || {}),
      diffCounts: { ...base.morphology.diffCounts, ...(overrides.morphology?.diffCounts || {}) },
      poikilocytes: { ...(overrides.morphology?.poikilocytes || {}) },
    },
    manual: {
      ...base.manual,
      ...(overrides.manual || {}),
      bfDiff: { ...base.manual.bfDiff, ...(overrides.manual?.bfDiff || {}) },
    },
    hemostasis: { ...base.hemostasis, ...(overrides.hemostasis || {}) },
  };
};

test("CBC indices and BCIT Rule of Three worked examples", () => {
  const okCase = makeCase({ cbc: { rbc: "4.39", hb: "136", hct: "0.417" } });
  const okEv = CE.evaluateCbc(okCase, LIBRARY, DEFAULTS);
  assert.equal(okEv.calculated.mcv, 95);
  assert.equal(okEv.calculated.mch, 31);
  assert.equal(okEv.calculated.mchc, 326);
  assert.equal(okEv.ruleOfThree.status, "pass");

  const failErratum = makeCase({ cbc: { rbc: "5.3", hb: "160", hct: "0.34" } });
  assert.equal(CE.evaluateCbc(failErratum, LIBRARY, DEFAULTS).mchcAlert?.level, "error");

  const failNormo = makeCase({ cbc: { rbc: "5.7", hb: "180", hct: "0.509" } });
  assert.equal(CE.evaluateCbc(failNormo, LIBRARY, DEFAULTS).ruleOfThree.status, "fail");
  assert.equal(CE.evaluateCbc(failNormo, LIBRARY, { ...DEFAULTS, ruleOfThreeTol: 0.05 }).ruleOfThree.status, "pass");

  // Zero / unit-error guards
  assert.equal(CE.evaluateCbc(makeCase({ cbc: { hb: "0", hct: "0" } }), LIBRARY, DEFAULTS).ruleOfThree.status, "empty");
  assert.ok(CE.evaluateCbc(makeCase({ cbc: { hct: "42" } }), LIBRARY, DEFAULTS).issues.some((i) => i.location.includes("Unit Check")));
});

test("nRBC WBC correction matches BCIT Lab 14 PREST/NADEN and handles nrbcAbs + WBC flagging", () => {
  const prest = makeCase({ cbc: { wbc: "19.1", nrbcPer100: "11" } });
  assert.equal(CE.evaluateCbc(prest, LIBRARY, DEFAULTS).correctedWbc, 17.21);

  const naden = makeCase({
    cbc: { wbc: "4.55", nrbcPer100: "8" },
    morphology: { diffCounts: { segs: "72", bands: "2", lymphs: "18", monos: "7", eos: "1" } },
  });
  const nEv = CE.evaluateCase(naden, LIBRARY, DEFAULTS);
  assert.equal(nEv.cbcEval.correctedWbc, 4.21);
  assert.equal(nEv.morphEval.diffRows.find((r) => r.key === "segs").abs, 3.03);
  assert.equal(nEv.morphEval.anc, 3.12);

  // nrbcAbs exact math: TNC 20, nrbcAbs 10 -> true WBC 10, nrbcPer100 = 100
  const absEv = CE.evaluateCbc(makeCase({ cbc: { wbc: "20", nrbcAbs: "10" } }), LIBRARY, DEFAULTS);
  assert.equal(absEv.values.nrbcPer100, 100);
  assert.equal(absEv.correctedWbc, 10);

  // Critical WBC uses corrected WBC (1.5 with 100 nRBC -> 0.75 < 1.0)
  const critWbc = CE.evaluateCbc(makeCase({ cbc: { wbc: "1.5", nrbcPer100: "100" } }), LIBRARY, DEFAULTS);
  assert.equal(critWbc.flags.wbc, "CRIT-L");

  // Negative nrbcDiffCount must NOT shadow valid nrbcPer100
  const negShadow = makeCase({ cbc: { wbc: "10", nrbcPer100: "10" }, morphology: { nrbcDiffCount: "-5" } });
  assert.equal(CE.evaluateCbc(negShadow, LIBRARY, DEFAULTS).nrbcCorrected, true);
});

test("pre-analytical rules: irreplaceable fluid never discard, tube incompatibility, citrate PLT ×1.1", () => {
  const csf = makeCase({ specimen: { specimenContext: "csf", tubeType: "edta", unlabeled: true }, hemostasis: { adamts13: "5" } });
  const csfEv = CE.evaluateSpecimen(csf, DEFAULTS);
  assert.equal(csfEv.suitability, "hold");
  assert.ok(csfEv.issues.some((i) => i.message.includes("NEVER discard")));
  assert.ok(csfEv.issues.some((i) => i.location === "Tube / Coag"));

  const routineUnlab = makeCase({ specimen: { specimenContext: "peripheral_blood", unlabeled: true } });
  assert.equal(CE.evaluateSpecimen(routineUnlab, DEFAULTS).suitability, "reject");

  const clumped = makeCase({ specimen: { edtaClumpsSeen: true, citrateRecollectPlt: "180" }, cbc: { plt: "42" } });
  const clEv = CE.evaluateCase(clumped, LIBRARY, DEFAULTS);
  assert.equal(clEv.specimenEval.correctedCitratePlt, 198);
  assert.equal(clEv.cbcEval.values.activePlt, 198);
  assert.equal(clEv.cbcEval.criticals.length, 0);
});

test("population-specific RIs, newborn Hb critLow 80, pregnancy FIB_PREG, and no prefix leak", () => {
  const newbornOk = makeCase({ patient: { populationProfile: "newborn" }, cbc: { hb: "190", mcv: "115" } });
  assert.equal(CE.evaluateCbc(newbornOk, LIBRARY, DEFAULTS).flags.hb, "OK");
  assert.equal(CE.evaluateCbc(newbornOk, LIBRARY, DEFAULTS).flags.mcv, "OK");

  // Newborn critLow=80 overrides default 60
  const newbornCrit = makeCase({ patient: { populationProfile: "newborn" }, cbc: { hb: "70" } });
  assert.equal(CE.evaluateCbc(newbornCrit, LIBRARY, DEFAULTS).flags.hb, "CRIT-L");

  // Pediatric anemia MCV 76 is normal for pediatric (74–95), NOT Thalassemia Trait
  const ped = makeCase({ patient: { populationProfile: "pediatric" }, cbc: { hb: "98", mcv: "76", rdw: "13.5" } });
  assert.ok(!CE.evaluateCase(ped, LIBRARY, DEFAULTS).morphEval.impressions.some((i) => i.title.includes("Thalassemia")));

  // Without RI-CBC-AC, pediatric must NOT inherit newborn RET_PCT (4–6%)
  const noAc = LIBRARY.filter((t) => t.table !== "RI-CBC-AC");
  assert.equal(CE.getProfileTableRows(noAc, "pediatric").rowMap.get("RET_PCT"), undefined);

  // Pregnancy uses FIB_PREG (3.5–6.5, critLow 1.5)
  const pregCrit = makeCase({ patient: { populationProfile: "pregnancy_3rd", pregnant: true }, hemostasis: { fibrinogen: "1.3" } });
  assert.equal(CE.evaluateCase(pregCrit, LIBRARY, DEFAULTS).hemostasisEval.flags.fib, "CRIT-L");
  const pregEarly = makeCase({ patient: { populationProfile: "pregnancy_3rd", pregnant: true }, hemostasis: { fibrinogen: "2.5" } });
  assert.equal(CE.evaluateCase(pregEarly, LIBRARY, DEFAULTS).hemostasisEval.flags.fib, "L");
});

test("morphology: APL promyelocytes, ICSH poikilocytes, ferritin AI vs IDA, and CLL smudge cells", () => {
  const apl = makeCase({ cbc: { wbc: "15" }, morphology: { diffCounts: { segs: "40", lymphs: "20", promyelos: "40" } } });
  const aplEv = CE.evaluateCase(apl, LIBRARY, DEFAULTS);
  assert.ok(aplEv.morphEval.impressions.some((i) => i.title.includes("APL")));
  assert.ok(aplEv.morphEval.criticals.some((c) => c.includes("APL")));

  // ICSH 2015: 1%/2% applies only to schistocytes; spherocyte 5/HPF (2.5%) is Rare, not 3+
  assert.equal(CE.gradePoikilocyte("5", "low", "icsh", "spherocyte"), "Rare");
  assert.equal(CE.gradePoikilocyte("4", "low", "icsh", "schistocyte"), "2+");

  // High ferritin steers away from pure IDA
  const ai = makeCase({ cbc: { hb: "100", mcv: "75", rbc: "4.0", rdw: "16", ferritin: "250", serumIron: "5", tibc: "42" } });
  assert.ok(CE.evaluateCase(ai, LIBRARY, DEFAULTS).morphEval.impressions.some((i) => i.title.includes("Inflammation")));

  // CLL smudge numeric count >=20 triggers pattern
  const cll = makeCase({ cbc: { wbc: "30" }, morphology: { diffCounts: { segs: "10", lymphs: "90" }, smudgeCells: "40" } });
  assert.ok(CE.evaluateCase(cll, LIBRARY, DEFAULTS).morphEval.impressions.some((i) => i.title.includes("CLL")));
});

test("manual hemocytometer RBC small vs large square math, rounding-free QC, retic RPI, and CLSI H21", () => {
  // 5 small RBC squares (0.04 mm² each, vol 0.02 µL) @ 1:200, avg 400 -> 4,000,000 ×10⁶/L
  const pbRbc = makeCase({
    manual: { hemoFluidType: "peripheral_blood", hemoSide1: "100", hemoSide2: "100", hemoRbcSide1: "400", hemoRbcSide2: "400", hemoRbcDilution: "200", hemoRbcSquares: "5", hemoRbcSquareType: "small" },
  });
  assert.equal(CE.evaluateManual(pbRbc, CE.evaluateCbc(pbRbc, LIBRARY, DEFAULTS), DEFAULTS).hemocytometer.rbcE6L, 4000000);

  // Rounding-before-compare bypass blocked: 1000 vs 1105.7 -> 10.039% > 10% -> FAIL
  const edgeQc = makeCase({ manual: { hemoSide1: "1000", hemoSide2: "1105.7" } });
  assert.equal(CE.evaluateManual(edgeQc, CE.evaluateCbc(edgeQc, LIBRARY, DEFAULTS), DEFAULTS).hemocytometer.qcOk, false);

  // Manual Retic Lecture Example
  const ret = makeCase({ cbc: { rbc: "3.70", hct: "0.35" }, manual: { reticSlide1: "17", reticSlide2: "19" } });
  const retEv = CE.evaluateManual(ret, CE.evaluateCbc(ret, LIBRARY, DEFAULTS), DEFAULTS);
  assert.equal(retEv.retic.relPct, 3.6);
  assert.equal(retEv.retic.absE9L, 133);
  assert.equal(retEv.retic.rpi, 1.87);

  // Citrate Hct > 1% unit error & CLSI H21
  assert.ok(CE.evaluateManual(makeCase({ manual: { citrateHct: "65" } }), CE.evaluateCbc(makeCase(), LIBRARY, DEFAULTS), DEFAULTS).issues.some((i) => i.location === "Citrate Hct Units"));
  const hiHct = makeCase({ manual: { citrateHct: "0.65", citrateBloodVolMl: "2.7" } });
  assert.equal(CE.evaluateManual(hiHct, CE.evaluateCbc(hiHct, LIBRARY, DEFAULTS), DEFAULTS).citrateAdjust.requiredCitrateMl, 0.175);
});

test("hemostasis: NaN PT guard, QC fail hold, combined TT/RT, mixing edge cases, DIC PLT 100, TMA", () => {
  // Negative PT never yields NaN INR
  const negPt = CE.evaluateCase(makeCase({ hemostasis: { pt: "-10" } }), LIBRARY, DEFAULTS);
  assert.equal(negPt.hemostasisEval.values.calcInr, null);
  assert.equal(negPt.hemostasisEval.flags.inr, "");

  // QC fail blocks reporting and catches adamts13-only case
  const qcFail = CE.evaluateCase(makeCase({ hemostasis: { qcStatus: "fail", adamts13: "5" } }), LIBRARY, DEFAULTS);
  assert.equal(qcFail.hemostasisEval.qcBlocked, true);
  assert.equal(qcFail.hemostasisEval.criticals.length, 0);

  // Combined PT + aPTT + TT/RT discordance reports BOTH
  const combo = CE.evaluateCase(makeCase({ hemostasis: { pt: "25", aptt: "70", tt: "40", reptilase: "17" } }), LIBRARY, DEFAULTS);
  assert.ok(combo.hemostasisEval.pattern.title.includes("Combined Prolonged PT & aPTT"));
  assert.ok(combo.hemostasisEval.pattern.title.includes("Heparin/DTI"));

  // Mixing baseline not prolonged & borderline + 2h delayed inhibitor
  assert.equal(CE.evaluateCase(makeCase({ hemostasis: { mixNpp: "30", mixPatient: "30", mixImmediate: "30" } }), LIBRARY, DEFAULTS).hemostasisEval.mixing.status, "invalid_baseline");
  const borderDel = CE.evaluateCase(makeCase({ hemostasis: { mixNpp: "30", mixPatient: "70", mixImmediate: "39", mixControl2h: "31", mixIncubated2h: "62" } }), LIBRARY, DEFAULTS);
  assert.equal(borderDel.hemostasisEval.mixing.status, "inhibitor_delayed");

  // ISTH DIC: PLT === 100 gives 0 pts (Taylor et al. 2001)
  const dic100 = CE.evaluateCase(makeCase({ cbc: { plt: "100" }, hemostasis: { pt: "12.0", dDimer: "0.5", fibrinogen: "2.5", dicUnderlyingDisorder: true } }), LIBRARY, DEFAULTS);
  assert.equal(dic100.hemostasisEval.dic.score, 2);

  // TMA missing fibrinogen -> pending_coag (NOT Normal Coagulation)
  const tmaPend = CE.evaluateCase(makeCase({ cbc: { plt: "40" }, morphology: { poikilocytes: { schistocyte: "2" } }, hemostasis: { pt: "12.0", aptt: "30" } }), LIBRARY, DEFAULTS);
  assert.equal(tmaPend.hemostasisEval.tma.category, "pending_coag");

  // Critical aPTT === 100 flag matches critical alert
  const aptt100 = CE.evaluateCase(makeCase({ hemostasis: { aptt: "100" } }), LIBRARY, DEFAULTS);
  assert.equal(aptt100.hemostasisEval.flags.aptt, "CRIT-H");
  assert.ok(aptt100.hemostasisEval.criticals.some((c) => c.includes("aPTT")));

  // 2h mixing study <= 0 rejected without corrupting immediate classification
  const bad2h = CE.evaluateCase(makeCase({ hemostasis: { mixNpp: "30", mixPatient: "70", mixImmediate: "35", mixControl2h: "0", mixIncubated2h: "-5" } }), LIBRARY, DEFAULTS);
  assert.ok(bad2h.hemostasisEval.issues.some((i) => i.location === "Mixing Study Input" && i.target === "hemoMixCtrl2h"));
  assert.ok(bad2h.hemostasisEval.issues.some((i) => i.location === "Mixing Study Input" && i.target === "hemoMixInc2h"));
  assert.equal(bad2h.hemostasisEval.mixing.rosnerInc, null);

  // TMA missing D-dimer stays pending_coag
  const tmaNoDd = CE.evaluateCase(makeCase({ cbc: { plt: "40" }, morphology: { poikilocytes: { schistocyte: "2" } }, hemostasis: { pt: "12.0", aptt: "30", fibrinogen: "2.5" } }), LIBRARY, DEFAULTS);
  assert.equal(tmaNoDd.hemostasisEval.tma.category, "pending_coag");
});

test("Pass 4 regressions: negative diff guard, retic >100%, nRBC-corrected synthesis, synovial crystals, platelet_clumps pill", () => {
  // Negative diff cell must suppress ANC/blast/lymph thresholds
  const negDiff = CE.evaluateCase(makeCase({ cbc: { wbc: "10" }, morphology: { diffCounts: { segs: "100", lymphs: "-5", blasts: "1" } } }), LIBRARY, DEFAULTS);
  assert.equal(negDiff.morphEval.anc, null);
  assert.equal(negDiff.morphEval.hrTriggers.length, 0);

  // Manual retic count > RBCs counted per slide rejected
  const badRet = CE.evaluateManual(makeCase({ manual: { reticSlide1: "600", reticSlide2: "50", reticRbcsPerSlide: "500" } }), CE.evaluateCbc(makeCase(), LIBRARY, DEFAULTS), DEFAULTS);
  assert.equal(badRet.retic.status, "empty");
  assert.ok(badRet.issues.some((i) => i.location === "Manual Retic Input"));

  // Manual retic absE9L feeds Tab 2 hemolytic normocytic pattern when Tab 1 retic is blank
  const manRet = CE.evaluateCase(makeCase({ cbc: { hb: "100", rbc: "3.5", hct: "0.31", mcv: "89" }, manual: { reticSlide1: "25", reticSlide2: "25" } }), LIBRARY, DEFAULTS);
  assert.ok(manRet.morphEval.impressions.some((i) => i.title.includes("Hemolytic")));

  // nRBC-corrected WBC drives pancytopenia (TNC 5.0 -> corr 2.5 < 4.0) and avoids false CML (TNC 28 -> corr 18.67 < 25)
  const panc = CE.evaluateCase(makeCase({ cbc: { wbc: "5.0", nrbcPer100: "100", hb: "85", plt: "90" } }), LIBRARY, DEFAULTS);
  assert.ok(panc.morphEval.impressions.some((i) => i.title.includes("Pancytopenia")));
  const noCml = CE.evaluateCase(makeCase({ cbc: { wbc: "28", nrbcPer100: "50" }, morphology: { diffCounts: { segs: "70", myelos: "25", basos: "5" } } }), LIBRARY, DEFAULTS);
  assert.ok(!noCml.morphEval.impressions.some((i) => i.title.includes("CML")));

  // Synovial crystals emit INFO even when TNC counts are blank
  const cryst = CE.evaluateManual(makeCase({ manual: { hemoFluidType: "synovial", bfCrystals: "msu" } }), CE.evaluateCbc(makeCase(), LIBRARY, DEFAULTS), DEFAULTS);
  assert.ok(cryst.issues.some((i) => i.location === "Synovial Crystals"));

  // Tab 2 platelet_clumps pill prompts citrate recollection when none entered
  const clump = CE.evaluateCase(makeCase({ morphology: { wbcFlags: ["platelet_clumps"] } }), LIBRARY, DEFAULTS);
  assert.ok(clump.morphEval.issues.some((i) => i.location === "EDTA Pseudothrombocytopenia"));
});

test("Pass 5 regressions: critHbLow override, adult_male+pregnant, citrate smear, live CSV diff/CSF, inclusions, bfAppearance, coag history & TMA clues", () => {
  // Lowering critHbLow=50 un-flags adult Hb=55, while newborn Hb=75 remains CRIT-L from CSV critLow=80
  const adult55 = CE.evaluateCbc(makeCase({ patient: { populationProfile: "adult_combined" }, cbc: { hb: "55" } }), LIBRARY, { ...DEFAULTS, critHbLow: 50 });
  const nb75 = CE.evaluateCbc(makeCase({ patient: { populationProfile: "newborn" }, cbc: { hb: "75" } }), LIBRARY, { ...DEFAULTS, critHbLow: 50 });
  assert.notEqual(adult55.flags.hb, "CRIT-L");
  assert.equal(nb75.flags.hb, "CRIT-L");

  // adult_male + pregnant warning
  const malePreg = CE.evaluateCbc(makeCase({ patient: { populationProfile: "adult_male", pregnant: true } }), LIBRARY, DEFAULTS);
  assert.ok(malePreg.issues.some((i) => i.location === "Profile / Pregnancy"));

  // citrateSmearChecked toggles INFO note
  const citUnchecked = CE.evaluateSpecimen(makeCase({ specimen: { citrateRecollectPlt: "180", citrateSmearChecked: false } }));
  const citChecked = CE.evaluateSpecimen(makeCase({ specimen: { citrateRecollectPlt: "180", citrateSmearChecked: true } }));
  assert.match(citUnchecked.issues.find((i) => i.location === "EDTA Clumping Recollect").message, /Confirm citrate smear/);
  assert.match(citChecked.issues.find((i) => i.location === "EDTA Clumping Recollect").message, /verified free of clumps/);

  // Live CSV SEGS_ABS override changes diffRows.segs.absFlag
  const customLib = structuredClone(LIBRARY);
  const segsAbsRow = customLib.find((t) => t.table === "RI-CBC-AC").rows.find((r) => r.code === "SEGS_ABS");
  segsAbsRow.refHigh = 5.0;
  const diffDef = CE.evaluateCase(makeCase({ cbc: { wbc: "10" }, morphology: { diffCounts: { segs: "60", lymphs: "40" } } }), LIBRARY, DEFAULTS);
  const diffMod = CE.evaluateCase(makeCase({ cbc: { wbc: "10" }, morphology: { diffCounts: { segs: "60", lymphs: "40" } } }), customLib, DEFAULTS);
  assert.equal(diffDef.morphEval.diffRows.find((r) => r.key === "segs").absFlag, "OK");
  assert.equal(diffMod.morphEval.diffRows.find((r) => r.key === "segs").absFlag, "H");

  // Live CSV CSF_WBC override changes bfInterpretation
  const csfLib = structuredClone(LIBRARY);
  csfLib.find((t) => t.table === "RI-BF-MAN").rows.find((r) => r.code === "CSF_WBC").refHigh = 2;
  const csfBase = CE.evaluateCase(makeCase({ manual: { hemoFluidType: "csf", hemoDilution: "1", hemoSquares: "9", hemoSide1: "3", hemoSide2: "3" } }), LIBRARY, DEFAULTS);
  const csfCustom = CE.evaluateCase(makeCase({ manual: { hemoFluidType: "csf", hemoDilution: "1", hemoSquares: "9", hemoSide1: "3", hemoSide2: "3" } }), csfLib, DEFAULTS);
  assert.match(csfBase.manualEval.hemocytometer.bfInterpretation, /Normal adult CSF/);
  assert.match(csfCustom.manualEval.hemocytometer.bfInterpretation, /Borderline elevated CSF/);

  // indirectBili > 17 triggers hemolysis synthesis
  const bili = CE.evaluateCase(makeCase({ cbc: { hb: "100", mcv: "90", indirectBili: "35" } }), LIBRARY, DEFAULTS);
  assert.ok(bili.morphEval.impressions.some((i) => i.title.includes("Hemolytic")));

  // hairy_cells, pelger_huet, toxic_gran, and RBC inclusions produce impressions
  const morphEv = CE.evaluateCase(makeCase({
    cbc: { wbc: "14" },
    morphology: {
      wbcFlags: ["hairy_cells", "pelger_huet", "toxic_gran"],
      inclusions: ["howell_jolly", "basophilic_stippling", "pappenheimer", "hbh", "hbc_crystals"],
    },
  }), LIBRARY, DEFAULTS).morphEval;
  for (const needle of ["Hairy Cell", "Pelger-Huët", "Reactive Neutrophilia", "Howell-Jolly", "Basophilic Stippling", "Pappenheimer", "Hemoglobin H", "Hemoglobin C"]) {
    assert.ok(morphEv.impressions.some((i) => i.title.includes(needle)), `missing impression for ${needle}`);
  }

  // bfAppearance warns on CSF xanthochromic when checkbox unchecked, and adds appearanceNote for cloudy/milky
  const csfXan = CE.evaluateManual(makeCase({ manual: { hemoFluidType: "csf", bfAppearance: "xanthochromic", bfXanthochromia: false } }), CE.evaluateCbc(makeCase(), LIBRARY, DEFAULTS), DEFAULTS, LIBRARY);
  assert.ok(csfXan.issues.some((i) => i.severity === "WARNING" && i.location === "CSF Xanthochromia"));
  const serMilky = CE.evaluateManual(makeCase({ manual: { hemoFluidType: "serous", bfAppearance: "milky" } }), CE.evaluateCbc(makeCase(), LIBRARY, DEFAULTS), DEFAULTS, LIBRARY);
  assert.match(serMilky.hemocytometer.appearanceNote, /chylous/i);

  // Coag bleeding/thrombosis history rules
  const bleedNorm = CE.evaluateCase(makeCase({ patient: { historyBleeding: true }, hemostasis: { pt: "12.0", aptt: "30.0" } }), LIBRARY, DEFAULTS);
  assert.ok(bleedNorm.hemostasisEval.issues.some((i) => i.severity === "WARNING" && i.location === "Bleeding History"));
  const thrombAptt = CE.evaluateCase(makeCase({ patient: { historyThrombosis: true, historyBleeding: false }, hemostasis: { pt: "12.0", aptt: "48.0" } }), LIBRARY, DEFAULTS);
  assert.match(thrombAptt.hemostasisEval.pattern.detail, /Lupus Anticoagulant \/ APS/);

  // TMA sub-differentiation: Confirmed TTP, HELLP clue, HUS clue
  const ttpConf = CE.evaluateCase(makeCase({ cbc: { plt: "25" }, morphology: { poikilocytes: { schistocyte: "2" } }, hemostasis: { pt: "12.0", aptt: "30.0", fibrinogen: "2.8", dDimer: "0.2", adamts13: "4" } }), LIBRARY, DEFAULTS);
  assert.match(ttpConf.hemostasisEval.tma.title, /Confirmed TTP/);
  const hellp = CE.evaluateCase(makeCase({ patient: { populationProfile: "pregnancy_3rd", pregnant: true }, cbc: { plt: "65", ast: "120" }, morphology: { poikilocytes: { schistocyte: "2" } }, hemostasis: { pt: "12.0", aptt: "30.0", fibrinogen: "4.0", dDimer: "0.2" } }), LIBRARY, DEFAULTS);
  assert.match(hellp.hemostasisEval.tma.detail, /HELLP clue/);
  const hus = CE.evaluateCase(makeCase({ cbc: { plt: "65", creatinine: "220" }, morphology: { poikilocytes: { schistocyte: "2" } }, hemostasis: { pt: "12.0", aptt: "30.0", fibrinogen: "2.8", dDimer: "0.2" } }), LIBRARY, DEFAULTS);
  assert.match(hus.hemostasisEval.tma.detail, /HUS clue/);
});

test("flagValue returns empty string when reference row and critical overrides are missing", () => {
  assert.equal(CE.flagValue(1.5, undefined), "");
  assert.equal(CE.flagValue(1.5, { code: "X", refLow: null, refHigh: null, critLow: null, critHigh: null }), "");
  assert.equal(CE.flagValue(50, undefined, 60, null), "CRIT-L");

  const noAc = LIBRARY.filter((t) => t.table !== "RI-CBC-AC");
  const ev = CE.evaluateCbc(makeCase({ patient: { populationProfile: "pediatric" }, cbc: { reticPct: "1.5" } }), noAc, DEFAULTS);
  assert.equal(ev.flags.reticPct, "");
});

test("Round 1 regressions: getSetting coercion, tube/context/Hct parity, frozen coag, Hb unit check, nRBC conflicts, delta rises, newborn RIs", () => {
  // getSetting rejects null/""/false/true coercion
  const evBadSet = CE.evaluateCbc(makeCase({ cbc: { hb: "30", plt: "5", wbc: "10", nrbcPer100: "0" } }), LIBRARY, { ...DEFAULTS, critHbLow: null, critPltLow: "", nrbcCorrectionThreshold: false });
  assert.equal(evBadSet.flags.hb, "CRIT-L");
  assert.equal(evBadSet.flags.plt, "CRIT-L");
  assert.equal(evBadSet.nrbcCorrected, false);

  // Tube x context, negative transit suit bump, frozen coag plasma allowed, body_fluid x PB rejected
  const bfPb = CE.evaluateSpecimen(makeCase({ specimen: { tubeType: "body_fluid", specimenContext: "peripheral_blood" }, cbc: { hb: "130" } }));
  assert.equal(bfPb.suitability, "reject");
  assert.equal(bfPb.reportable, false);
  const negTr = CE.evaluateSpecimen(makeCase({ specimen: { transitHours: "-2" }, cbc: { wbc: "7" } }));
  assert.equal(negTr.suitability, "reject");
  const frzCoag = CE.evaluateSpecimen(makeCase({ specimen: { tubeType: "citrate", storageTemp: "frozen", transitHours: "48" }, hemostasis: { pt: "12", aptt: "30" } }));
  assert.equal(frzCoag.suitability, "acceptable");
  const rt72Mix = CE.evaluateSpecimen(makeCase({ specimen: { tubeType: "citrate", storageTemp: "RT", transitHours: "72" }, hemostasis: { mixImmediate: "45" } }));
  assert.equal(rt72Mix.suitability, "reject");

  // Unfilled citrate tube does not mask critical PLT=25 via citrateRecollectPlt
  const unfilledCit = CE.evaluateCase(makeCase({ specimen: { tubeType: "citrate", fillRatioOk: false, citrateRecollectPlt: "180" }, cbc: { plt: "25", priorPlt24h: "200" } }), LIBRARY, DEFAULTS);
  assert.equal(unfilledCit.cbcEval.values.activePlt, 25);
  assert.equal(unfilledCit.cbcEval.flags.plt, "CRIT-L");

  // Consistent Hct resolution between specimen & manual, invalid Hb g/dL unit check, and nRBC contradictions
  const hctRes = CE.evaluateCase(makeCase({ specimen: { tubeType: "citrate" }, cbc: { hct: "65" }, manual: { citrateHct: "0.65" }, hemostasis: { pt: "12" } }), LIBRARY, DEFAULTS);
  assert.equal(hctRes.specimenEval.critHctAdjustNeeded, true);
  assert.equal(hctRes.manualEval.citrateAdjust.status, "adjust");
  const hbGdl = CE.evaluateCbc(makeCase({ cbc: { hb: "13.6", rbc: "4.5", hct: "0.41" } }), LIBRARY, DEFAULTS);
  assert.ok(hbGdl.issues.some((i) => i.location === "Unit Check (Hb)"));
  const nrbcShadow = CE.evaluateCbc(makeCase({ cbc: { wbc: "10", nrbcPer100: "10", nrbcAbs: "15" } }), LIBRARY, DEFAULTS);
  assert.ok(nrbcShadow.issues.some((i) => i.location === "nRBC Count"));
  const nrbcZeroOverride = CE.evaluateCbc(makeCase({ cbc: { wbc: "10", nrbcPer100: "50" }, morphology: { nrbcDiffCount: "0" } }), LIBRARY, DEFAULTS);
  assert.ok(nrbcZeroOverride.issues.some((i) => i.location === "nRBC Consistency"));

  // Upward 24 h delta check warnings, valid normo/normo Rule of Three (MCV=81.8, MCH=27.3), newborn RET_ABS & CLL guard
  const rise = CE.evaluateCbc(makeCase({ cbc: { priorPlt24h: "50", plt: "200", priorHb24h: "70", hb: "140" } }), LIBRARY, DEFAULTS);
  assert.ok(rise.issues.some((i) => i.location === "Delta Check (PLT)"));
  assert.ok(rise.issues.some((i) => i.location === "Delta Check (Hb)"));
  assert.equal(CE.evaluateCbc(makeCase({ cbc: { hb: "120", hct: "0.360", rbc: "4.4" } }), LIBRARY, DEFAULTS).ruleOfThree.status, "pass");
  const nbNorm = CE.evaluateCase(makeCase({ patient: { populationProfile: "newborn" }, cbc: { wbc: "20", rbc: "5.0", hb: "190", hct: "0.57", mcv: "114", rdw: "16.0", reticPct: "5.0" }, morphology: { diffCounts: { segs: "60", lymphs: "30", monos: "10" } } }), LIBRARY, DEFAULTS);
  assert.equal(nbNorm.cbcEval.flags.reticAbs, "");
  assert.equal(nbNorm.cbcEval.histogramPattern.code, "A");
  assert.equal(nbNorm.hrTriggers.length, 0);

  // Anti-Xa flags only on ufh/lmwh; cross-bound ref validation rejects critLow > refLow
  assert.equal(CE.evaluateCase(makeCase({ hemostasis: { anticoagContext: "doac_xa", antiXa: "0.85" } }), LIBRARY, DEFAULTS).hemostasisEval.flags.antiXa, "");
  assert.ok(Heme.Utils.validateRefBounds(120, 180, 140, 240));
  assert.ok(Heme.Utils.validateRefBounds(120, 180, 60, 160));
  assert.equal(CE.flagValue(50, { refLow: 120, refHigh: 180, critLow: 60, critHigh: 240 }, Number.NaN, null), "CRIT-L");

  // Incompatible pregnant profile warns and suppresses FIB_PREG override
  const nbPreg = CE.evaluateCase(makeCase({ patient: { populationProfile: "newborn", pregnant: true }, hemostasis: { fibrinogen: "2.5" } }), LIBRARY, DEFAULTS);
  assert.ok(nbPreg.cbcEval.issues.some((i) => i.location === "Profile / Pregnancy"));
  assert.equal(nbPreg.hemostasisEval.flags.fib, "OK");
});

test("Round 2 regressions: markers, parasitemia, blast-equivalents, QC-gated synthesis, manual/fluid safety & exports", () => {
  const negMarkers = CE.evaluateCase(makeCase({
    cbc: { hb: "95", mcv: "72", ferritin: "-5", b12: "-10", ldh: "-1", haptoglobin: "-0.2", indirectBili: "-5", creatinine: "-10", ast: "-5" },
  }), LIBRARY, DEFAULTS);
  assert.ok(negMarkers.cbcEval.issues.filter((i) => i.location === "Input Range").length >= 7);
  assert.ok(!negMarkers.morphEval.impressions.some((i) => i.title.includes("Hemolysis") || i.title.includes("Vitamin B₁₂")));

  const qcFailRetCase = makeCase({
    cbc: { hb: "90", mcv: "90", rbc: "3.0", hct: "0.31" },
    manual: { reticSlide1: "40", reticSlide2: "0", reticRbcsPerSlide: "500" },
  });
  const qcFailRetEv = CE.evaluateCase(qcFailRetCase, LIBRARY, DEFAULTS);
  assert.equal(qcFailRetEv.manualEval.retic.qcOk, false);
  assert.ok(!qcFailRetEv.morphEval.impressions.some((i) => i.title.includes("Hemolytic")));
  assert.match(qcFailRetEv.manualEval.retic.interpretation, /Held/);
  assert.match(Storage.buildClinicalSummaryText(qcFailRetCase, qcFailRetEv), /Manual Retic:.*QC Fail/);

  const badPrewarm = CE.evaluateCase(makeCase({
    cbc: { hb: "95", mcv: "112", mchc: "420", rdw: "14" },
    morphology: { agglutination: true, prewarmResolved: true },
  }), LIBRARY, DEFAULTS);
  assert.ok(badPrewarm.morphEval.issues.some((i) => i.severity === "ERROR" && i.location === "Cold Agglutinin"));
  assert.ok(badPrewarm.morphEval.impressions.some((i) => i.title.includes("Classification Held")));

  const blastEq = CE.evaluateCase(makeCase({
    cbc: { wbc: "10" },
    morphology: { diffCounts: { segs: "80", blasts: "10", promyelos: "10" } },
  }), LIBRARY, DEFAULTS);
  assert.ok(blastEq.morphEval.criticals.some((c) => c.includes("Blast-equivalents")));
  const prom10 = CE.evaluateCase(makeCase({
    cbc: { wbc: "10" },
    morphology: { diffCounts: { segs: "90", promyelos: "10" } },
  }), LIBRARY, DEFAULTS);
  assert.ok(prom10.morphEval.issues.some((i) => i.location === "Circulating Promyelocytes"));

  const clumpedPlt = CE.evaluateCase(makeCase({
    specimen: { edtaClumpsSeen: true },
    cbc: { plt: "42" },
    morphology: { pltEstTotal: "30", pltEstFields: "10" },
  }), LIBRARY, DEFAULTS);
  assert.equal(clumpedPlt.morphEval.pltEstimate.status, "invalid");

  const negDiffCase = makeCase({ cbc: { wbc: "10" }, morphology: { diffCounts: { segs: "10", lymphs: "-5" } } });
  const negDiffEv = CE.evaluateCase(negDiffCase, LIBRARY, DEFAULTS);
  assert.equal(negDiffEv.morphEval.diffInvalid, true);
  assert.equal(negDiffEv.morphEval.diffRows.find((r) => r.key === "segs").pct, 0);
  assert.match(Storage.buildClinicalSummaryText(negDiffCase, negDiffEv), /Diff: HELD/);

  const icshLow = CE.evaluateCase(makeCase({
    cbc: { plt: "80" },
    morphology: { poikilocytes: { schistocyte: "0.5" } },
  }), LIBRARY, { ...DEFAULTS, poikGradingStandard: "icsh" });
  assert.equal(icshLow.morphEval.hasSchistocytes, false);
  assert.ok(icshLow.morphEval.issues.some((i) => i.severity === "WARNING" && i.location === "Schistocytes"));

  const orphanSp = CE.evaluateCase(makeCase({ morphology: { parasitesSeen: false, parasiteSpecies: "Babesia" } }), LIBRARY, DEFAULTS);
  assert.ok(orphanSp.morphEval.issues.some((i) => i.location === "Parasites"));
  const babHigh = CE.evaluateCase(makeCase({ morphology: { parasitesSeen: true, parasiteSpecies: "Babesia", parasiteInfectedRbcs: "60", parasiteTotalRbcs: "1000" } }), LIBRARY, DEFAULTS);
  assert.ok(babHigh.morphEval.criticals.some((c) => c.includes("Babesia")));

  const badFluid = CE.evaluateCase(makeCase({ manual: { hemoFluidType: "pleural", hemoDilution: "10", hemoSide1: "10", hemoSide2: "10" } }), LIBRARY, DEFAULTS);
  assert.ok(badFluid.manualEval.issues.some((i) => i.location === "Hemocytometer Fluid"));
  const badRbcCsf = CE.evaluateCase(makeCase({
    manual: { hemoFluidType: "csf", hemoDilution: "1", hemoSide1: "18", hemoSide2: "18", hemoRbcSide1: "0", hemoRbcSide2: "9000", hemoRbcDilution: "1", hemoRbcSquares: "9", hemoRbcSquareType: "large", bfBloodWbc: "10", bfBloodRbc: "5" },
  }), LIBRARY, DEFAULTS);
  assert.equal(badRbcCsf.manualEval.hemocytometer.correctedCsfWbc, null);

  const csfAbn = CE.evaluateCase(makeCase({ manual: { hemoFluidType: "csf", bfDiff: { abnormal: "5", lymph: "95" } } }), LIBRARY, DEFAULTS);
  assert.ok(csfAbn.hrTriggers.some((t) => t.includes("abnormal/malignant")));
  const oorPcvCase = makeCase({ manual: { pcvTube1: "1.5", pcvTube2: "1.5" } });
  const oorPcvEv = CE.evaluateCase(oorPcvCase, LIBRARY, DEFAULTS);
  assert.equal(oorPcvEv.manualEval.pcv.status, "invalid");
  assert.match(Storage.buildClinicalSummaryText(oorPcvCase, oorPcvEv), /Manual PCV: INVALID/);

  assert.ok(CE.evaluateCase(makeCase({ manual: { esrMmHr: "250" } }), LIBRARY, DEFAULTS).manualEval.issues.some((i) => i.location === "ESR Input"));
  assert.ok(CE.evaluateCase(makeCase({ specimen: { storageTemp: "frozen" }, manual: { esrMmHr: "10" } }), LIBRARY, DEFAULTS).manualEval.issues.some((i) => i.location === "ESR Stability"));
  assert.ok(!CE.evaluateCase(makeCase({ specimen: { storageTemp: "4C" }, manual: { esrMmHr: "10", esrHoursSinceDraw: "6" } }), LIBRARY, DEFAULTS).manualEval.issues.some((i) => i.location === "ESR Stability"));
  assert.equal(CE.evaluateCase(makeCase({ patient: { populationProfile: "elderly" }, manual: { esrMmHr: "18", esrSex: "male" } }), LIBRARY, DEFAULTS).manualEval.esr.limit, 20);
});

test("Round 3 regressions: coag QC fail-closed, anticoag contradictions, mixing safety, DIC/HIT/TMA & exports", () => {
  const badQc = CE.evaluateCase(makeCase({ hemostasis: { qcStatus: "FAIL", pt: "50", inr: "6.0", adamts13: "5" } }), LIBRARY, DEFAULTS);
  assert.equal(badQc.hemostasisEval.qcBlocked, true);
  assert.equal(badQc.hemostasisEval.criticals.length, 0);

  const hugePt = CE.evaluateCase(makeCase({ hemostasis: { pt: "1e300" } }), LIBRARY, DEFAULTS);
  assert.equal(hugePt.hemostasisEval.values.calcInr, null);
  assert.ok(hugePt.hemostasisEval.issues.some((i) => i.location === "Coag Input" && i.message.includes("non-finite")));

  const warfNorm = CE.evaluateCase(makeCase({ hemostasis: { anticoagContext: "warfarin", pt: "12.0", aptt: "30.0", antiXa: "0.9" } }), LIBRARY, DEFAULTS);
  assert.ok(warfNorm.hemostasisEval.issues.filter((i) => i.location === "Anticoagulant Consistency").length >= 2);
  const ptOnlyBleed = CE.evaluateCase(makeCase({ patient: { historyBleeding: true }, hemostasis: { pt: "12.0" } }), LIBRARY, DEFAULTS);
  assert.match(ptOnlyBleed.hemostasisEval.pattern.title, /Incomplete Coagulation Screen/);
  assert.ok(!ptOnlyBleed.hemostasisEval.issues.some((i) => i.location === "Bleeding History"));

  const unfilledEdtaRec = CE.evaluateCase(makeCase({ specimen: { tubeType: "edta", fillRatioOk: false, edtaClumpsSeen: true, citrateRecollectPlt: "180" }, cbc: { plt: "25" }, morphology: { poikilocytes: { schistocyte: "2" } }, hemostasis: { dDimer: "5.0", dicUnderlyingDisorder: true } }), LIBRARY, DEFAULTS);
  assert.equal(unfilledEdtaRec.cbcEval.values.activePlt, 25);
  assert.equal(unfilledEdtaRec.cbcEval.flags.plt, "CRIT-L");
  assert.ok(unfilledEdtaRec.hemostasisEval.tma !== null);

  const noCtrlMix = CE.evaluateCase(makeCase({ hemostasis: { mixNpp: "30", mixPatient: "70", mixImmediate: "33", mixIncubated2h: "38" } }), LIBRARY, DEFAULTS);
  assert.equal(noCtrlMix.hemostasisEval.mixing.status, "indeterminate_2h");
  const ptMix = CE.evaluateCase(makeCase({ specimen: { tubeType: "citrate", storageTemp: "RT", transitHours: "5" }, hemostasis: { mixTarget: "pt", mixNpp: "12", mixPatient: "28", mixImmediate: "14", mixControl2h: "12.5", mixIncubated2h: "20" } }), LIBRARY, DEFAULTS);
  assert.ok(!ptMix.specimenEval.issues.some((i) => i.location === "Stability (aPTT)"));
  assert.ok(!ptMix.hemostasisEval.mixing.interpretation.includes("FVIII"));
  assert.equal(CE.evaluateCase(makeCase({ hemostasis: { mixNpp: "30", mixPatient: "25", mixImmediate: "28" } }), LIBRARY, DEFAULTS).hemostasisEval.mixing.rosnerImm, null);

  const dicFib1 = CE.evaluateCase(makeCase({ hemostasis: { fibrinogen: "1.0", dicUnderlyingDisorder: true } }), LIBRARY, DEFAULTS);
  assert.equal(dicFib1.hemostasisEval.dic.components.find((c) => c.label === "Fibrinogen").pts, 1);
  const badHit = CE.evaluateCase(makeCase({ hemostasis: { hitThrombocytopenia: "3", hitTiming: "2", hitThrombosis: "2", hitOtherCauses: "2" } }), LIBRARY, DEFAULTS);
  assert.ok(badHit.hemostasisEval.issues.some((i) => i.location === "4Ts HIT Input"));

  const ttpPendCase = makeCase({ patient: { populationProfile: "pregnancy_3rd", pregnant: true }, specimen: { tubeType: "citrate" }, cbc: { plt: "40", ast: "120", creatinine: "220" }, morphology: { poikilocytes: { schistocyte: "2" } }, hemostasis: { pt: "12.0", aptt: "30.0", adamts13: "4" } });
  const ttpPendEv = CE.evaluateCase(ttpPendCase, LIBRARY, DEFAULTS);
  assert.equal(ttpPendEv.hemostasisEval.tma.tone, "err");
  assert.match(ttpPendEv.hemostasisEval.tma.title, /Confirmed TTP/);
  assert.match(ttpPendEv.hemostasisEval.tma.detail, /HELLP clue/);
  assert.match(ttpPendEv.hemostasisEval.tma.detail, /HUS clue/);
  assert.ok(ttpPendEv.hemostasisEval.issues.some((i) => i.location === "TMA / MAHA"));
  const csv = Storage.buildWorksheetCsv(ttpPendCase, ttpPendEv);
  assert.match(csv, /Coag,TMA \/ MAHA,/);
  assert.match(csv, /Alert,CRITICALS,/);
});



