import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const hemeDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const makeApp = () => {
  const mem = new Map();
  const sandbox = {
    window: {},
    document: { getElementById: () => null, querySelectorAll: () => [] },
    localStorage: {
      getItem: (k) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => mem.set(k, String(v)),
      removeItem: (k) => mem.delete(k),
    },
    structuredClone: globalThis.structuredClone,
    crypto: globalThis.crypto,
    console,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const rel of [
    "reference_library/library_bundle.js",
    "js/config.js",
    "js/clinical-engine.js",
    "js/storage.js",
    "js/store.js",
  ]) {
    vm.runInContext(fs.readFileSync(path.join(hemeDir, rel), "utf8"), sandbox);
  }
  const { Heme } = sandbox;
  Heme.Store.library = Heme.Storage.loadBundledLibrary().tables;
  return Heme;
};

test("scenario 1: cold agglutinin disease triggers MCHC >380 alert and Rule of Three fail", () => {
  const { Actions, Storage, Store } = makeApp();
  Actions.setPatientField("name", "CAD Patient");
  Actions.setCbcField("rbc", "2.10");
  Actions.setCbcField("hb", "112");
  Actions.setCbcField("hct", "0.265");
  const ev = Actions.getEvaluation();
  assert.ok(ev.cbcEval.calculated.mchc > 380);
  assert.equal(ev.cbcEval.mchcAlert?.level, "error");
  assert.match(ev.cbcEval.mchcAlert.message, /cold agglutinin|37/i);
  assert.ok(ev.cbcEval.ruleOfThree.status !== "pass");
  const summary = Storage.buildClinicalSummaryText(Store.caseState, ev);
  assert.match(summary, /MCHC 423 g\/L/);
});

test("scenario 2: APL with Auer rods and overt ISTH DIC with TMA DIC branch", () => {
  const { Actions, Storage, Store } = makeApp();
  Actions.setPatientField("name", "APL Case");
  Actions.setCbcField("wbc", "18.5");
  Actions.setCbcField("hb", "82");
  Actions.setCbcField("plt", "28");
  Actions.setDiffCount("segs", "30");
  Actions.setDiffCount("lymphs", "20");
  Actions.setDiffCount("promyelos", "50");
  Actions.toggleMorphFlag("wbcFlags", "auer_rods");
  Actions.setPoikValue("schistocyte", "3");
  Actions.setHemostasisField("pt", "21.5");
  Actions.setHemostasisField("aptt", "49.0");
  Actions.setHemostasisField("fibrinogen", "0.7");
  Actions.setHemostasisField("dDimer", "6.2");
  Actions.setHemostasisField("dicUnderlyingDisorder", true);

  const ev = Actions.getEvaluation();
  assert.ok(ev.morphEval.impressions.some((i) => i.title.includes("APL")));
  assert.ok(ev.morphEval.criticals.some((c) => c.includes("APL")));
  assert.equal(ev.hemostasisEval.dic.overt, true);
  assert.equal(ev.hemostasisEval.dic.score, 8);
  assert.equal(ev.hemostasisEval.tma.category, "dic_maha");

  const summary = Storage.buildClinicalSummaryText(Store.caseState, ev);
  assert.match(summary, /ISTH DIC: 8\/8 \(Overt DIC\)/);
  assert.match(summary, /TMA: MAHA with Abnormal Coagulation — Suspect DIC/);
});

test("scenario 3: newborn macrocytosis, Hb critLow 80, and CLSI H21 high-Hct citrate adjustment", () => {
  const { Actions, Storage, Store } = makeApp();
  Actions.setPatientField("populationProfile", "newborn");
  Actions.setCbcField("hb", "75");
  Actions.setCbcField("mcv", "118");
  Actions.setCbcField("hct", "0.65");
  Actions.setHemostasisField("pt", "13.0");
  Actions.setManualField("citrateBloodVolMl", "2.7");

  const ev = Actions.getEvaluation();
  assert.equal(ev.cbcEval.flags.hb, "CRIT-L");
  assert.equal(ev.cbcEval.flags.mcv, "OK");
  assert.equal(ev.specimenEval.critHctAdjustNeeded, true);
  assert.equal(ev.specimenEval.suitability, "reject");
  assert.equal(ev.manualEval.citrateAdjust.status, "adjust");
  assert.equal(ev.manualEval.citrateAdjust.requiredCitrateMl, 0.175);

  const csv = Storage.buildWorksheetCsv(Store.caseState, ev);
  assert.match(csv, /CLSI H21 Adjusted Citrate/);
  assert.match(csv, /0\.175/);
});

test("scenario 4: acquired FVIII delayed inhibitor vs lupus anticoagulant and blank-PT high-INR pattern", () => {
  const { Actions } = makeApp();
  Actions.setHemostasisField("mixNpp", "30");
  Actions.setHemostasisField("mixPatient", "70");
  Actions.setHemostasisField("mixImmediate", "35");
  Actions.setHemostasisField("mixControl2h", "32");
  Actions.setHemostasisField("mixIncubated2h", "55");
  assert.equal(Actions.getEvaluation().hemostasisEval.mixing.status, "inhibitor_delayed");

  // Immediate inhibitor (lupus anticoagulant pattern) + coexisting 2h drift mention
  Actions.setHemostasisField("mixImmediate", "52");
  Actions.setHemostasisField("mixIncubated2h", "65");
  const imm = Actions.getEvaluation().hemostasisEval.mixing;
  assert.equal(imm.status, "inhibitor_immediate");
  assert.match(imm.detail, /coexisting time-dependent FVIII inhibitor/);

  // Blank PT + critical INR must classify as extrinsic prolonged, NOT normal screen
  Actions.setHemostasisField("pt", "");
  Actions.setHemostasisField("inr", "6.0");
  Actions.setHemostasisField("aptt", "30");
  const ext = Actions.getEvaluation().hemostasisEval;
  assert.equal(ext.pathways.extrinsic, "prolonged");
  assert.match(ext.pattern.title, /Isolated Prolonged PT\/INR/);
});

test("scenario 5: TTP with normal complete coags + coag QC fail holds exports and mixing-only study", () => {
  const { Actions, Storage, Store } = makeApp();
  Actions.setCbcField("plt", "22");
  Actions.setPoikValue("schistocyte", "3");
  Actions.setHemostasisField("pt", "12.0");
  Actions.setHemostasisField("aptt", "30.0");
  Actions.setHemostasisField("fibrinogen", "2.8");
  Actions.setHemostasisField("dDimer", "0.2");
  Actions.setHemostasisField("adamts13", "4");

  const ttp = Actions.getEvaluation();
  assert.equal(ttp.hemostasisEval.tma.category, "ttp_hus_hellp");
  assert.ok(ttp.hemostasisEval.criticals.some((c) => c.includes("ADAMTS-13")));

  // Coag QC fail holds CSV export and summary text
  Actions.setHemostasisField("qcStatus", "fail");
  const held = Actions.getEvaluation();
  assert.equal(held.hemostasisEval.qcBlocked, true);
  const csv = Storage.buildWorksheetCsv(Store.caseState, held);
  assert.match(csv, /RESULTS HELD/);
  assert.doesNotMatch(csv, /ADAMTS-13/);
  const summary = Storage.buildClinicalSummaryText(Store.caseState, held);
  assert.match(summary, /RESULTS HELD/);
  assert.doesNotMatch(summary, /ADAMTS-13/);

  // Mixing-only case is also blocked by QC fail
  Actions.clearCase();
  Actions.setHemostasisField("qcStatus", "fail");
  Actions.setHemostasisField("mixNpp", "30");
  Actions.setHemostasisField("mixPatient", "70");
  Actions.setHemostasisField("mixImmediate", "50");
  assert.equal(Actions.getEvaluation().hemostasisEval.qcBlocked, true);
});

test("scenario 6: CSF traumatic tap override, frozen CBC reject without transitHours, and PB TNC unit parity", () => {
  const { Actions, Storage, Store } = makeApp();
  Actions.setSpecimenField("specimenContext", "csf");
  Actions.setSpecimenField("unlabeled", true);
  Actions.setManualField("hemoFluidType", "csf");
  Actions.setManualField("hemoSide1", "200");
  Actions.setManualField("hemoSide2", "200");
  Actions.setManualField("hemoRbcSide1", "400");
  Actions.setManualField("hemoRbcSide2", "400");
  Actions.setManualField("hemoRbcDilution", "1");
  Actions.setManualField("bfBloodWbc", "10");
  Actions.setManualField("bfBloodRbc", "5");

  const csfEv = Actions.getEvaluation();
  assert.equal(csfEv.specimenEval.suitability, "hold");
  assert.ok(csfEv.manualEval.hemocytometer.correctedCsfWbc !== null);
  assert.ok(csfEv.manualEval.hemocytometer.correctedCsfWbc < csfEv.manualEval.hemocytometer.tncE6L);

  // Frozen whole blood CBC with blank transitHours must reject
  Actions.clearCase();
  Actions.setSpecimenField("storageTemp", "frozen");
  Actions.setCbcField("hb", "130");
  assert.equal(Actions.getEvaluation().specimenEval.suitability, "reject");

  // Manual peripheral blood TNC must export tncE9L (NOT 1000x inflated tncE6L) with ×10⁹/L
  Actions.clearCase();
  Actions.setManualField("hemoFluidType", "peripheral_blood");
  Actions.setManualField("hemoDilution", "20");
  Actions.setManualField("hemoSquares", "4");
  Actions.setManualField("hemoSide1", "130");
  Actions.setManualField("hemoSide2", "130");
  const pbEv = Actions.getEvaluation();
  assert.equal(pbEv.manualEval.hemocytometer.tncE9L, 6.5);
  assert.equal(pbEv.manualEval.hemocytometer.tncE6L, 6500);
  const csv = Storage.buildWorksheetCsv(Store.caseState, pbEv);
  const summary = Storage.buildClinicalSummaryText(Store.caseState, pbEv);
  assert.match(csv, /Hemocytometer TNC \(×10⁹\/L\),6\.5,/);
  assert.match(summary, /Hemocytometer TNC: 6\.5 ×10⁹\/L/);
  assert.doesNotMatch(summary, /6500 ×10⁹\/L/);
});
