import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const tmDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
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
vm.runInContext(fs.readFileSync(path.join(tmDir, "js/config.js"), "utf8"), sandbox);
vm.runInContext(fs.readFileSync(path.join(tmDir, "js/clinical-engine.js"), "utf8"), sandbox);

const { CE, makeEmptyAboRhTyping, makeEmptyDat } = sandbox.TM;

test("reaction grade classification handles positive, negative, invalid, and check cells", () => {
  assert.equal(CE.isPositiveReaction("2+"), true);
  assert.equal(CE.isPositiveReaction("w+"), true);
  assert.equal(CE.isPositiveReaction("0"), false);
  assert.equal(CE.hasInvalidReactionGrade({ AHG: "xyz" }, ["AHG"]), true);
  assert.equal(CE.hasInvalidReactionGrade({ AHG: "0" }, ["AHG"]), false);
  assert.equal(CE.isCellValidPositive({ AHG: "2+", CC: "" }), true);
  assert.equal(CE.isCellValidPositive({ AHG: "0", CC: "2+" }), false);
  assert.equal(CE.isRowInvalid({ AHG: "0", CC: "0" }, ["AHG"]), true);
});

test("dosage exclusion: 1 homozygous vs 2 heterozygous non-reacting cells", () => {
  const settings = {
    globalDosageRule: { pathways: [[{ count: 1, type: "homo" }], [{ count: 2, type: "hetero" }]], lowFreq: false },
    stopMarkingWhenExcluded: true,
    antigenOverrides: {},
  };
  const cellHomo = {
    cellId: "1",
    rh: "R1R1",
    antigens: { Fya: "+", Fyb: "0" },
    reactions: { AHG: "0", CC: "2+" },
  };
  const cellHet = {
    cellId: "2",
    rh: "R1r",
    antigens: { Fya: "+", Fyb: "+" },
    reactions: { AHG: "0", CC: "2+" },
  };
  assert.equal(CE.determineZygosity(cellHomo, "Fya", ["Fya", "Fyb"]), "X");
  assert.equal(CE.determineZygosity(cellHet, "Fya", ["Fya", "Fyb"]), "/");

  const stHomo = CE.evaluateInitialPanelExclusions([cellHomo], ["Fya", "Fyb"], settings, "TEST").states.Fya;
  assert.equal(stHomo.excluded, true);

  const stOneHet = CE.evaluateInitialPanelExclusions([cellHet], ["Fya", "Fyb"], settings, "TEST").states.Fya;
  assert.equal(stOneHet.excluded, false);

  const stTwoHet = CE.evaluateInitialPanelExclusions([cellHet, { ...cellHet, cellId: "3" }], ["Fya", "Fyb"], settings, "TEST").states.Fya;
  assert.equal(stTwoHet.excluded, true);

  const strictHeteroSettings = {
    globalDosageRule: { pathways: [[{ count: 2, type: "hetero" }]], lowFreq: false },
    stopMarkingWhenExcluded: true,
    antigenOverrides: {},
  };
  const stHomoPlusHet = CE.evaluateInitialPanelExclusions([cellHomo, cellHet], ["Fya", "Fyb"], strictHeteroSettings, "TEST").states.Fya;
  assert.equal(stHomoPlusHet.excluded, false);
});

test("ABO/Rh typing & Weak D edge cases", () => {
  const typing = makeEmptyAboRhTyping();
  typing.forward = { antiA: "4+", antiB: "0", antiAB: "4+" };
  typing.reverse = { a1Cells: "0", bCells: "4+" };
  typing.rh = { antiD: "0", control: "0" };
  typing.weakD = { performed: true, antiD: "2+", control: "0", antiDCc: "", controlCc: "2+" };

  const issues = [];
  const res = CE.evaluateAboRhTyping({ patient: { specimenType: "donor" }, aboRhTyping: typing }, issues);
  assert.equal(res.aboGroup, "A");
  assert.equal(res.rhFinal, "Pos");
  assert.equal(res.weakDStatus, "positive");
  assert.equal(res.finalAboRh, "A Pos");
});

test("Rule of 3 requires 3 Ag+ reactive cells and 3 Ag- non-reactive cells", () => {
  const makeCell = (id, kVal, ahgVal, ccVal = "") => ({
    cellId: id,
    donor: `D${id}`,
    antigens: { K: kVal },
    reactions: { AHG: ahgVal, CC: ccVal },
  });
  const cells5 = [
    makeCell("1", "+", "2+"),
    makeCell("2", "+", "2+"),
    makeCell("3", "0", "0", "2+"),
    makeCell("4", "0", "0", "2+"),
    makeCell("5", "0", "0", "2+"),
  ];
  const ro3NotMet = CE.initializeRuleOf3(cells5, "LOT1", ["K"]).K;
  assert.equal(ro3NotMet.met, false);
  assert.equal(ro3NotMet.allPos.length, 2);
  assert.equal(ro3NotMet.allNeg.length, 3);

  const cells6 = [...cells5, makeCell("6", "+", "2+")];
  const ro3Met = CE.initializeRuleOf3(cells6, "LOT1", ["K"]).K;
  assert.equal(ro3Met.met, true);
  assert.equal(ro3Met.allPos.length, 3);
});

test("Crossmatch compatibility checks ABO and IAT reactions", () => {
  const caseState = {
    patient: { transfusedLast3Mo: false },
    crossmatch: {
      method: "LISS",
      historyOfIrregularAb: false,
    },
    donorUnits: [
      { id: "u1", unitNumber: "U100", aboRh: "A Pos", reactions: { "37°C": "0", AHG: "0", CC: "2+" } },
      { id: "u2", unitNumber: "U200", aboRh: "O Pos", reactions: { "37°C": "0", AHG: "2+", CC: "" } },
    ],
  };
  const issues = [];
  const xm = CE.evaluateCrossmatch(caseState, [], {}, issues, "A Pos", "negative");
  assert.equal(xm.unitResults[0].compat, "Yes");
  assert.equal(xm.unitResults[1].compat, "No");
});

test("DAT evaluation distinguishes negative vs IgG-positive results", () => {
  const datNeg = makeEmptyDat();
  datNeg.poly = { imm: "0", fiveMin: "0", cc: "2+" };
  datNeg.saline = { imm: "0", fiveMin: "0" };
  const resNeg = CE.evaluateDat({ dat: datNeg }, []);
  assert.equal(resNeg.polyStatus, "negative");

  const datPos = makeEmptyDat();
  datPos.poly = { imm: "2+", fiveMin: "", cc: "" };
  datPos.saline = { imm: "0", fiveMin: "0" };
  datPos.diffPerformed = true;
  datPos.igg = { imm: "2+", cc: "" };
  datPos.c3 = { imm: "0", fiveMin: "0", cc: "2+" };
  const resPos = CE.evaluateDat({ dat: datPos }, []);
  assert.equal(resPos.polyStatus, "positive_imm");
  assert.equal(resPos.iggStatus, "positive");
  assert.equal(resPos.overallStatus, "positive_igg");
});

test("unified check-cell validation covers Weak D, Pheno IAT, XM IAT, and DAT", () => {
  const weakDMiss = makeEmptyAboRhTyping();
  weakDMiss.forward = { antiA: "4+", antiB: "0", antiAB: "4+" };
  weakDMiss.reverse = { a1Cells: "0", bCells: "4+" };
  weakDMiss.rh = { antiD: "0", control: "0" };
  weakDMiss.weakD = { performed: true, antiD: "0", control: "0", antiDCc: "", controlCc: "" };
  const wdIssues = [];
  const wdRes = CE.evaluateAboRhTyping({ patient: { specimenType: "donor" }, aboRhTyping: weakDMiss }, wdIssues);
  assert.equal(wdRes.weakDDCcStatus, "missing");
  assert.equal(wdRes.weakDConCcStatus, "missing");
  assert.ok(wdIssues.some(i => i.severity === "ERROR" && /Check Cells/i.test(i.message)));

  const phenoLowIssues = [];
  const pLow = CE.evaluatePhenotypeSampleRow({ result: "0", cc: "1+" }, true, "Anti-K", phenoLowIssues);
  assert.equal(pLow.ccStatus, "invalid_low");
  assert.equal(pLow.status, "invalid");
  const pUnnecIssues = [];
  const pPosCc = CE.evaluatePhenotypeSampleRow({ result: "2+", cc: "2+" }, true, "Anti-K", pUnnecIssues);
  assert.equal(pPosCc.status, "pos");
  assert.equal(pPosCc.ccStatus, "unnecessary_positive");
  assert.ok(pUnnecIssues.some(i => i.severity === "WARNING"));

  const xmIssues = [];
  const xm = CE.evaluateCrossmatch({
    patient: { transfusedLast3Mo: false },
    crossmatch: { method: "LISS", historyOfIrregularAb: false },
    donorUnits: [
      { id: "u1", unitNumber: "U1", aboRh: "O Pos", reactions: { "37°C": "0", AHG: "0", CC: "1+" } },
      { id: "u2", unitNumber: "U2", aboRh: "O Pos", reactions: { "37°C": "0", AHG: "0", CC: "" } },
    ],
  }, [], {}, xmIssues, "O Pos", "negative");
  assert.equal(xm.unitResults[0].compat, "Invalid");
  assert.equal(xm.unitResults[1].compat, "Invalid");

  const datLow = makeEmptyDat();
  datLow.poly = { imm: "0", fiveMin: "0", cc: "1+" };
  datLow.saline = { imm: "0", fiveMin: "0" };
  assert.equal(CE.evaluateDat({ dat: datLow }, []).polyStatus, "invalid_cc");
});

test("DAT handles 5-min RT pending, Saline Control positive, and Poly Pos / Diff Neg discrepancy", () => {
  const dat5 = makeEmptyDat();
  dat5.poly = { imm: "0", fiveMin: "", cc: "" };
  dat5.saline = { imm: "0", fiveMin: "" };
  assert.equal(CE.evaluateDat({ dat: dat5 }, []).polyStatus, "five_min_pending");

  const datSal = makeEmptyDat();
  datSal.poly = { imm: "2+", fiveMin: "", cc: "" };
  datSal.saline = { imm: "1+", fiveMin: "" };
  const resSal = CE.evaluateDat({ dat: datSal }, []);
  assert.equal(resSal.salinePositive, true);
  assert.equal(resSal.overallStatus, "unable_to_report");
  assert.equal(resSal.interpretation, "Unable to report");

  const datDisc = makeEmptyDat();
  datDisc.poly = { imm: "2+", fiveMin: "", cc: "" };
  datDisc.saline = { imm: "0", fiveMin: "0" };
  datDisc.diffPerformed = true;
  datDisc.igg = { imm: "0", cc: "2+" };
  datDisc.c3 = { imm: "0", fiveMin: "0", cc: "2+" };
  const discIssues = [];
  const resDisc = CE.evaluateDat({ dat: datDisc }, discIssues);
  assert.equal(resDisc.overallStatus, "discrepancy");
  assert.ok(discIssues.some(i => i.severity === "ERROR" && /negative/i.test(i.message)));
});

test("ABO discrepancy and neonate forward-only typing behave per SOP", () => {
  const disc = makeEmptyAboRhTyping();
  disc.forward = { antiA: "4+", antiB: "0", antiAB: "4+" };
  disc.reverse = { a1Cells: "2+", bCells: "4+" };
  disc.rh = { antiD: "4+", control: "0" };
  const resDisc = CE.evaluateAboRhTyping({ patient: { specimenType: "adult" }, aboRhTyping: disc }, []);
  assert.equal(resDisc.aboStatus, "discrepancy");
  assert.equal(resDisc.overallStatus, "error");

  const neo = makeEmptyAboRhTyping();
  neo.forward = { antiA: "0", antiB: "4+", antiAB: "4+" };
  neo.reverse = { a1Cells: "", bCells: "" };
  neo.rh = { antiD: "0", control: "0" };
  const resNeo = CE.evaluateAboRhTyping({ patient: { specimenType: "neonate" }, aboRhTyping: neo }, []);
  assert.equal(resNeo.aboGroup, "B");
  assert.equal(resNeo.aboStatus, "valid");
  assert.equal(resNeo.weakDIndicated, true);
});

const devCasesDir = path.resolve(tmDir, "..", "dev-cases");
test("all 5 dev-cases evaluate cleanly with expected clinical invariants", { skip: !fs.existsSync(devCasesDir) }, () => {
  vm.runInContext(fs.readFileSync(path.join(tmDir, "js/storage.js"), "utf8"), sandbox);
  vm.runInContext(fs.readFileSync(path.join(tmDir, "antigram_library/library_bundle.js"), "utf8"), sandbox);
  const lib = sandbox.ANTIGRAM_LIBRARY_BUNDLE.files.map(f => sandbox.TM.Storage.parseImportedLotFile(f.csv, path.basename(f.path)).lot);
  const settings = sandbox.TM.Config.buildDefaultSettings();
  const loadCase = (name) => JSON.parse(fs.readFileSync(path.join(devCasesDir, name), "utf8"));
  const runWithCase = (name) => {
    const payload = loadCase(name);
    const snapLots = Object.values(payload.lotSnapshots || {}).filter(Boolean).map(l => sandbox.TM.Storage.normalizeLotRecord(l));
    const merged = [...lib, ...snapLots.filter(s => !lib.some(l => l.id === s.id))];
    return CE.runInvestigation(payload.caseState, merged, settings);
  };

  const doe = runWithCase("doe_john_anti_k.json");
  assert.equal(doe.screenStatus, "positive");
  assert.deepEqual([...doe.suspected], ["K"]);

  const chen = runWithCase("chen_david_anti_e_fya_transfused_tube.json");
  assert.equal(chen.screenStatus, "positive");
  assert.deepEqual([...chen.suspected].sort(), ["E", "Fya"]);

  const kim = runWithCase("kim_baby_neonate_weak_d_pos_dat_igg.json");
  assert.equal(kim.aboRhResult.weakDStatus, "positive");
  assert.equal(kim.aboRhResult.overallLabel, "A Pos (Weak D)");
  assert.equal(kim.datResult.overallStatus, "positive_igg");

  const garcia = runWithCase("garcia_elena_neg_screen_is_xm.json");
  assert.equal(garcia.screenStatus, "negative");
  assert.equal(garcia.crossmatchResult.isEligible, true);

  const patel = runWithCase("patel_priya_warm_auto_pos_dat.json");
  assert.equal(patel.screenStatus, "positive");
  assert.deepEqual([...patel.suspected], ["k"]);
  assert.equal(patel.datResult.overallStatus, "positive_both");
});

test("malformed ABO/Rh strings are rejected in compatibility and crossmatch", () => {
  assert.equal(CE.evaluateAboRhCompatibility("O Pos", "O").status, "invalid");
  assert.equal(CE.evaluateAboRhCompatibility("Z Pos", "A Pos").status, "invalid");
  assert.equal(CE.evaluateAboRhCompatibility("A Pos", "A Weak").status, "invalid");

  const xmIssues = [];
  const xm = CE.evaluateCrossmatch({
    patient: { transfusedLast3Mo: false },
    crossmatch: { method: "LISS", historyOfIrregularAb: false },
    donorUnits: [
      { id: "u1", unitNumber: "U100", aboRh: "O", reactions: { "37°C": "0", AHG: "0", CC: "2+" } },
    ],
  }, [], {}, xmIssues, "O Pos", "negative");
  assert.equal(xm.unitResults[0].compat, "Invalid");
  assert.equal(xm.unitResults[0].aboCheck.status, "invalid");
  assert.ok(xmIssues.some(i => i.severity === "ERROR" && /Invalid Donor ABO\/Rh/i.test(i.message)));
});

test("wrong-antigen phenotyping control cells fail QC and block crossmatch and CRO exclusion", () => {
  const settings = sandbox.TM.Config.buildDefaultSettings();
  const lib = [
    {
      id: "s1", name: "3-5% Screen", type: "Screen", concentration: "3-5%", lotNumber: "3SR01", expDate: "2099-01-01",
      antigens: ["K", "k", "Fya", "Fyb"],
      cells: [
        { cellId: "1", rh: "R1R1", donor: "DS1", antigens: { K: "+", k: "+", Fya: "0", Fyb: "+" } },
        { cellId: "2", rh: "rr", donor: "DS2", antigens: { K: "0", k: "+", Fya: "0", Fyb: "+" } },
      ],
    },
    {
      id: "p1", name: "3-5% Panel", type: "Panel", concentration: "3-5%", lotNumber: "3PA01", expDate: "2099-01-01",
      antigens: ["K", "k", "Fya", "Fyb"],
      cells: [
        { cellId: "1", rh: "R1R1", donor: "DP1", antigens: { K: "+", k: "+", Fya: "+", Fyb: "0" } },
        { cellId: "2", rh: "rr", donor: "DP2", antigens: { K: "0", k: "+", Fya: "+", Fyb: "+" } },
        { cellId: "3", rh: "rr", donor: "DP3", antigens: { K: "0", k: "+", Fya: "0", Fyb: "+" } },
        { cellId: "4", rh: "rr", donor: "DP4", antigens: { K: "0", k: "+", Fya: "0", Fyb: "+" } },
      ],
    },
  ];
  const typing = makeEmptyAboRhTyping();
  typing.forward = { antiA: "4+", antiB: "0", antiAB: "4+" };
  typing.reverse = { a1Cells: "0", bCells: "4+" };
  typing.rh = { antiD: "4+", control: "0" };
  const cs = {
    patient: { name: "Pt", mrn: "1", dob: "", tsNumber: "1", specimenType: "adult", collectionDate: "2026-01-01", testingDate: "2026-01-01", techInitials: "TT", transfusedLast3Mo: false },
    aboRhTyping: typing,
    screenMethod: "LISS Tube", screenLotId: "s1", screenLotUserSelected: false,
    screenReactions: { "1": { "37°C": "0", AHG: "2+", CC: "" }, "2": { "37°C": "0", AHG: "0", CC: "2+" } },
    panelMethod: "LISS Tube", panelLotId: "p1", panelLotUserSelected: false,
    panelReactions: {
      "1": { "37°C": "0", AHG: "2+", CC: "" },
      "2": { "37°C": "0", AHG: "0", CC: "2+" },
      "3": { "37°C": "0", AHG: "0", CC: "2+" },
      "4": { "37°C": "0", AHG: "0", CC: "2+" },
    },
    panelAutocontrol: { "37°C": "0", AHG: "0", CC: "2+" },
    selectedCells: [],
    phenotyping: {
      K: {
        manufacturer: "Ortho", lotNumber: "AK1", method: "IS", previouslyTyped: false,
        patient: { result: "0", cc: "" },
        posCtrl: { lotNumber: "3PA01", cellId: "1", result: "3+", cc: "" },
        negCtrl: { lotNumber: "3PA01", cellId: "3", result: "0", cc: "" },
        donors: { u1: { result: "0", cc: "" } },
      },
      Fya: {
        manufacturer: "Ortho", lotNumber: "AF1", method: "IS", previouslyTyped: false,
        patient: { result: "2+", cc: "" },
        posCtrl: { lotNumber: "3PA01", cellId: "3", result: "3+", cc: "" },
        negCtrl: { lotNumber: "3PA01", cellId: "1", result: "0", cc: "" },
        donors: { u1: { result: "0", cc: "" } },
      },
    },
    phenoDismissed: [],
    donorUnits: [{ id: "u1", unitNumber: "W100", aboRh: "A Pos", reactions: { "37°C": "0", AHG: "0", CC: "2+" } }],
    crossmatch: { method: "LISS", historyOfIrregularAb: false },
    dat: makeEmptyDat(), selectedCombo: null, selectedComboIndex: 0, missingLotNotices: {},
  };
  const r = CE.runInvestigation(cs, lib, settings);
  assert.equal(r.phenoResults.Fya.qcStatus, "failed");
  assert.equal(r.phenoResults.Fya.posCtrlWrongAg, true);
  assert.equal(r.phenoResults.Fya.negCtrlWrongAg, true);
  assert.equal(r.phenoExcludedCros.includes("Fya"), false);
  assert.equal(r.crossmatchResult.unitResults[0].compat, "Invalid");
});

test("expired and wrong-concentration reagent lots block IS crossmatch and antibody exclusions", () => {
  const settings = sandbox.TM.Config.buildDefaultSettings();
  const typing = makeEmptyAboRhTyping();
  typing.forward = { antiA: "4+", antiB: "0", antiAB: "4+" };
  typing.reverse = { a1Cells: "0", bCells: "4+" };
  typing.rh = { antiD: "4+", control: "0" };

  const expScreenLib = [
    {
      id: "sExp", name: "Screen", type: "Screen", concentration: "0.8%", lotNumber: "SE1", expDate: "2020-01-01",
      antigens: ["K", "k"],
      cells: [
        { cellId: "1", rh: "R1R1", donor: "DS1", antigens: { K: "+", k: "+" } },
        { cellId: "2", rh: "rr", donor: "DS2", antigens: { K: "0", k: "+" } },
      ],
    },
  ];
  const rExpScr = CE.runInvestigation({
    patient: { name: "Pt", mrn: "1", dob: "", tsNumber: "1", specimenType: "adult", collectionDate: "2026-01-01", testingDate: "2026-01-01", techInitials: "TT", transfusedLast3Mo: false },
    aboRhTyping: typing,
    screenMethod: "GEL IAT", screenLotId: "sExp", screenLotUserSelected: false,
    screenReactions: { "1": { GEL: "0" }, "2": { GEL: "0" } },
    panelMethod: "GEL IAT", panelLotId: "", panelLotUserSelected: false, panelReactions: {}, panelAutocontrol: {},
    selectedCells: [], phenotyping: {}, phenoDismissed: [],
    donorUnits: [{ id: "u1", unitNumber: "W100", aboRh: "A Pos", reactions: { "I.S.": "0" } }],
    crossmatch: { method: "Immediate Spin (IS)", historyOfIrregularAb: false },
    dat: makeEmptyDat(), selectedCombo: null, selectedComboIndex: 0, missingLotNotices: {},
  }, expScreenLib, settings);
  assert.equal(rExpScr.screenLotValid, false);
  assert.equal(rExpScr.screenStatus, "invalid");
  assert.equal(rExpScr.crossmatchResult.isEligible, false);
  assert.equal(rExpScr.crossmatchResult.unitResults[0].compat, "Invalid");

  const exclLib = [
    {
      id: "s1", name: "Screen", type: "Screen", concentration: "0.8%", lotNumber: "S1", expDate: "2099-01-01",
      antigens: ["K", "k", "Fya", "Fyb"],
      cells: [
        { cellId: "1", rh: "R1R1", donor: "DS1", antigens: { K: "+", k: "+", Fya: "0", Fyb: "+" } },
        { cellId: "2", rh: "rr", donor: "DS2", antigens: { K: "0", k: "+", Fya: "0", Fyb: "+" } },
      ],
    },
    {
      id: "p1", name: "Panel", type: "Panel", concentration: "0.8%", lotNumber: "P1", expDate: "2099-01-01",
      antigens: ["K", "k", "Fya", "Fyb"],
      cells: [
        { cellId: "1", rh: "R1R1", donor: "DP1", antigens: { K: "+", k: "+", Fya: "+", Fyb: "0" } },
        { cellId: "2", rh: "rr", donor: "DP2", antigens: { K: "0", k: "+", Fya: "+", Fyb: "0" } },
        { cellId: "3", rh: "rr", donor: "DP3", antigens: { K: "0", k: "+", Fya: "0", Fyb: "+" } },
        { cellId: "4", rh: "rr", donor: "DP4", antigens: { K: "0", k: "+", Fya: "0", Fyb: "+" } },
      ],
    },
  ];
  const rExpSc = CE.runInvestigation({
    patient: { name: "Pt", mrn: "1", dob: "", tsNumber: "1", specimenType: "adult", collectionDate: "2026-01-01", testingDate: "2026-01-01", techInitials: "TT", transfusedLast3Mo: false },
    aboRhTyping: typing,
    screenMethod: "GEL IAT", screenLotId: "s1", screenLotUserSelected: false,
    screenReactions: { "1": { GEL: "2+" }, "2": { GEL: "0" } },
    panelMethod: "GEL IAT", panelLotId: "p1", panelLotUserSelected: false,
    panelReactions: { "1": { GEL: "2+" }, "2": { GEL: "0" }, "3": { GEL: "0" }, "4": { GEL: "0" } },
    panelAutocontrol: { GEL: "0" },
    selectedCells: [{
      id: "sc1", lotId: "sc_lot", name: "SC", method: "GEL IAT", concentration: "0.8%", lotNumber: "SC1", expDate: "2020-01-01",
      cells: [{ cellId: "1", rh: "rr", donor: "DSC1", antigens: { K: "0", k: "+", Fya: "+", Fyb: "0" }, reactions: { GEL: "0" } }],
    }],
    phenotyping: {}, phenoDismissed: [], donorUnits: [],
    crossmatch: { method: "LISS", historyOfIrregularAb: false },
    dat: makeEmptyDat(), selectedCombo: null, selectedComboIndex: 0, missingLotNotices: {},
  }, exclLib, settings);
  assert.equal(rExpSc.selectedCellResults[0].lotValid, false);
  assert.equal(rExpSc.states.Fya.excluded, false);
  assert.ok(rExpSc.remainingCros.includes("Fya"));

  const wrongPanelLib = [
    exclLib[0],
    { ...exclLib[1], id: "pBad", concentration: "3-5%" },
  ];
  const rBadPanel = CE.runInvestigation({
    patient: { name: "Pt", mrn: "1", dob: "", tsNumber: "1", specimenType: "adult", collectionDate: "2026-01-01", testingDate: "2026-01-01", techInitials: "TT", transfusedLast3Mo: false },
    aboRhTyping: typing,
    screenMethod: "GEL IAT", screenLotId: "s1", screenLotUserSelected: false,
    screenReactions: { "1": { GEL: "2+" }, "2": { GEL: "0" } },
    panelMethod: "GEL IAT", panelLotId: "pBad", panelLotUserSelected: false,
    panelReactions: { "1": { GEL: "2+" }, "2": { GEL: "0" }, "3": { GEL: "0" }, "4": { GEL: "0" } },
    panelAutocontrol: { GEL: "0" },
    selectedCells: [], phenotyping: {}, phenoDismissed: [], donorUnits: [],
    crossmatch: { method: "LISS", historyOfIrregularAb: false },
    dat: makeEmptyDat(), selectedCombo: null, selectedComboIndex: 0, missingLotNotices: {},
  }, wrongPanelLib, settings);
  assert.equal(rBadPanel.panelLotValid, false);
  assert.equal(rBadPanel.hasAnyTested, false);
  assert.equal(rBadPanel.states.Fya.excluded, false);
});

test("DAT flags Poly Neg / Diff Pos as discrepancy instead of Negative", () => {
  const dat = makeEmptyDat();
  dat.poly = { imm: "0", fiveMin: "0", cc: "2+" };
  dat.saline = { imm: "0", fiveMin: "0" };
  dat.diffPerformed = true;
  dat.igg = { imm: "2+", cc: "" };
  dat.c3 = { imm: "0", fiveMin: "0", cc: "2+" };
  const issues = [];
  const res = CE.evaluateDat({ dat }, issues);
  assert.equal(res.overallStatus, "discrepancy");
  assert.equal(res.interpretation, "Discrepancy — Poly Neg / Diff Pos");
  assert.ok(issues.some(i => i.severity === "ERROR" && /Poly Neg|negative/i.test(i.message)));
});

test("default 2 Homo marks only homozygous cells on 8PA2701 + 8PB2701 until excluded", () => {
  if (!sandbox.TM.Storage) vm.runInContext(fs.readFileSync(path.join(tmDir, "js/storage.js"), "utf8"), sandbox);
  if (!sandbox.ANTIGRAM_LIBRARY_BUNDLE) vm.runInContext(fs.readFileSync(path.join(tmDir, "antigram_library/library_bundle.js"), "utf8"), sandbox);
  const lib = sandbox.ANTIGRAM_LIBRARY_BUNDLE.files.map(f => sandbox.TM.Storage.parseImportedLotFile(f.csv, path.basename(f.path)).lot);
  const screenLot = lib.find(l => l.lotNumber === "8SR2701");
  const panelLot = lib.find(l => l.lotNumber === "8PA2701");
  const scLot = lib.find(l => l.lotNumber === "8PB2701");
  assert.ok(screenLot && panelLot && scLot);

  const typing = makeEmptyAboRhTyping();
  typing.forward = { antiA: "4+", antiB: "0", antiAB: "4+" };
  typing.reverse = { a1Cells: "0", bCells: "4+" };
  typing.rh = { antiD: "4+", control: "0" };

  const positivePanelCells = new Set(["4", "7", "8"]);
  const cs = {
    patient: { name: "Pt", mrn: "1", dob: "", tsNumber: "1", specimenType: "adult", collectionDate: "2026-01-01", testingDate: "2026-01-01", techInitials: "TT", transfusedLast3Mo: false },
    aboRhTyping: typing,
    screenMethod: "GEL IAT", screenLotId: screenLot.id, screenLotUserSelected: true,
    screenReactions: { "1": { GEL: "2+" }, "2": { GEL: "0" } },
    panelMethod: "GEL IAT", panelLotId: panelLot.id, panelLotUserSelected: true,
    panelReactions: Object.fromEntries(panelLot.cells.map(c => [c.cellId, { GEL: positivePanelCells.has(c.cellId) ? "2+" : "0" }])),
    panelAutocontrol: { GEL: "0" },
    selectedCells: [{
      id: "sc_pb", lotId: scLot.id, name: scLot.name, method: "GEL IAT", concentration: scLot.concentration, lotNumber: scLot.lotNumber, expDate: "2099-01-01",
      cells: scLot.cells.filter(c => c.cellId === "1" || c.cellId === "4").map(c => ({ ...c, reactions: { GEL: "0" } })),
    }],
    phenotyping: {}, phenoDismissed: [], donorUnits: [],
    crossmatch: { method: "LISS", historyOfIrregularAb: false },
    dat: makeEmptyDat(), selectedCombo: null, selectedComboIndex: 0, missingLotNotices: {},
  };

  const rStop = CE.runInvestigation(cs, lib, sandbox.TM.Config.buildDefaultSettings());
  for (const ag of ["E", "c", "Fya", "Fyb", "Jsb", "S", "s"]) {
    for (const c of panelLot.cells) {
      assert.notEqual(rStop.initialMarkings[c.cellId]?.[ag], "/", `${ag} cell ${c.cellId} should not keep / under 2 Homo`);
    }
    for (const c of screenLot.cells) {
      assert.notEqual(rStop.screenFollowup.markings[c.cellId]?.[ag], "/", `${ag} screen cell ${c.cellId} should not keep / under 2 Homo`);
    }
    for (const c of rStop.selectedCellResults[0].cells) {
      assert.notEqual(rStop.selectedCellResults[0].markings[c.cellId]?.[ag], "/", `${ag} SC cell ${c.cellId} should not keep / under 2 Homo`);
    }
  }
  const panelJsbMarks = panelLot.cells.map(c => rStop.initialMarkings[c.cellId]?.Jsb).filter(Boolean);
  assert.deepEqual([...panelJsbMarks], []);
  assert.equal(rStop.selectedCellResults[0].markings["1"]?.Jsb, "X");
  assert.equal(rStop.selectedCellResults[0].markings["4"]?.Jsb, "X");
  assert.equal(rStop.states.Jsb.excluded, true);
});

const makeMarkingFixtures = () => {
  const typing = makeEmptyAboRhTyping();
  typing.forward = { antiA: "4+", antiB: "0", antiAB: "4+" };
  typing.reverse = { a1Cells: "0", bCells: "4+" };
  typing.rh = { antiD: "4+", control: "0" };
  const baseCase = (panelLotId, panelReactions, selectedCells = [], screenReactions = { "1": { GEL: "2+" }, "2": { GEL: "0" } }) => ({
    patient: { name: "Pt", mrn: "1", dob: "", tsNumber: "1", specimenType: "adult", collectionDate: "2026-01-01", testingDate: "2026-01-01", techInitials: "TT", transfusedLast3Mo: false },
    aboRhTyping: typing,
    screenMethod: "GEL IAT", screenLotId: "s1", screenLotUserSelected: false, screenReactions,
    panelMethod: "GEL IAT", panelLotId, panelLotUserSelected: false, panelReactions,
    panelAutocontrol: { GEL: "0" },
    selectedCells, phenotyping: {}, phenoDismissed: [], donorUnits: [],
    crossmatch: { method: "LISS", historyOfIrregularAb: false },
    dat: makeEmptyDat(), selectedCombo: null, selectedComboIndex: 0, missingLotNotices: {},
  });
  const ags = ["K", "k", "Fya", "Fyb"];
  const s1 = {
    id: "s1", name: "Screen", type: "Screen", concentration: "0.8%", lotNumber: "S1", expDate: "2099-01-01", antigens: ags,
    cells: [
      { cellId: "1", rh: "R1R1", donor: "DS1", antigens: { K: "+", k: "+", Fya: "0", Fyb: "+" } },
      { cellId: "2", rh: "rr", donor: "DS2", antigens: { K: "0", k: "+", Fya: "+", Fyb: "+" } },
    ],
  };
  const sNoHet = { ...s1, cells: [s1.cells[0], { ...s1.cells[1], antigens: { K: "0", k: "+", Fya: "0", Fyb: "+" } }] };
  const pCross = {
    id: "p1", name: "Panel", type: "Panel", concentration: "0.8%", lotNumber: "P1", expDate: "2099-01-01", antigens: ags,
    cells: [
      { cellId: "1", rh: "R1R1", donor: "DP1", antigens: { K: "+", k: "+", Fya: "0", Fyb: "+" } },
      { cellId: "2", rh: "rr", donor: "DP2", antigens: { K: "0", k: "+", Fya: "+", Fyb: "+" } },
      { cellId: "3", rh: "rr", donor: "DP3", antigens: { K: "0", k: "+", Fya: "0", Fyb: "+" } },
    ],
  };
  const rule1H2h = { pathways: [[{ count: 1, type: "homo" }], [{ count: 2, type: "hetero" }]], lowFreq: false };
  const rule1H3h = { pathways: [[{ count: 1, type: "homo" }], [{ count: 3, type: "hetero" }]], lowFreq: false };
  return { baseCase, ags, s1, sNoHet, pCross, rule1H2h, rule1H3h };
};

test("stopMarkingWhenExcluded prunes non-contributing marks within a panel under 1H OR 2h", () => {
  const { rule1H2h } = makeMarkingFixtures();
  const oneHetOnly = CE.evaluateInitialPanelExclusions([
    { cellId: "1", rh: "rr", donor: "D1", antigens: { Fya: "+", Fyb: "+" }, reactions: { GEL: "0" } },
  ], ["Fya", "Fyb"], { globalDosageRule: rule1H2h, stopMarkingWhenExcluded: true, antigenOverrides: {} }, "P1");
  assert.equal(oneHetOnly.states.Fya.excluded, false);
  assert.equal(oneHetOnly.initialMarkings["1"].Fya, "/");

  const hetThenHomo = CE.evaluateInitialPanelExclusions([
    { cellId: "1", rh: "rr", donor: "D1", antigens: { Fya: "+", Fyb: "+" }, reactions: { GEL: "0" } },
    { cellId: "2", rh: "rr", donor: "D2", antigens: { Fya: "+", Fyb: "0" }, reactions: { GEL: "0" } },
  ], ["Fya", "Fyb"], { globalDosageRule: rule1H2h, stopMarkingWhenExcluded: true, antigenOverrides: {} }, "P1");
  assert.equal(hetThenHomo.states.Fya.excluded, true);
  assert.equal(hetThenHomo.initialMarkings["1"].Fya, undefined);
  assert.equal(hetThenHomo.initialMarkings["2"].Fya, "X");
  assert.deepEqual([...hetThenHomo.states.Fya.excludedByCells], ["2"]);

  const twoHetThenHomo = CE.evaluateInitialPanelExclusions([
    { cellId: "1", rh: "rr", donor: "D1", antigens: { Fya: "+", Fyb: "+" }, reactions: { GEL: "0" } },
    { cellId: "2", rh: "rr", donor: "D2", antigens: { Fya: "+", Fyb: "+" }, reactions: { GEL: "0" } },
    { cellId: "3", rh: "rr", donor: "D3", antigens: { Fya: "+", Fyb: "0" }, reactions: { GEL: "0" } },
  ], ["Fya", "Fyb"], { globalDosageRule: rule1H2h, stopMarkingWhenExcluded: true, antigenOverrides: {} }, "P1");
  assert.equal(twoHetThenHomo.states.Fya.excluded, true);
  assert.equal(twoHetThenHomo.initialMarkings["1"].Fya, "/");
  assert.equal(twoHetThenHomo.initialMarkings["2"].Fya, "/");
  assert.equal(twoHetThenHomo.initialMarkings["3"].Fya, undefined);
});

test("stopMarkingWhenExcluded prunes marks across Panel, Screen, and Selected Cells and matches stop=false outcomes", () => {
  const { baseCase, s1, sNoHet, pCross, rule1H2h, rule1H3h } = makeMarkingFixtures();
  const csCrossHomo = baseCase("p1", { "1": { GEL: "2+" }, "2": { GEL: "0" }, "3": { GEL: "0" } }, [{
    id: "sc1", lotId: "sc_lot", name: "SC", method: "GEL IAT", concentration: "0.8%", lotNumber: "SC1", expDate: "2099-01-01",
    cells: [{ cellId: "1", rh: "rr", donor: "DSC1", antigens: { K: "0", k: "+", Fya: "+", Fyb: "0" }, reactions: { GEL: "0" } }],
  }]);
  const rCrossHomo = CE.runInvestigation(csCrossHomo, [s1, pCross], { globalDosageRule: rule1H3h, stopMarkingWhenExcluded: true, antigenOverrides: {} });
  assert.equal(rCrossHomo.states.Fya.excluded, true);
  assert.equal(rCrossHomo.initialMarkings["2"]?.Fya, undefined);
  assert.equal(rCrossHomo.screenFollowup.markings["2"]?.Fya, undefined);
  assert.equal(rCrossHomo.screenFollowup.partialContributed.Fya, undefined);
  assert.equal(rCrossHomo.selectedCellResults[0].markings["1"]?.Fya, "X");

  const rCrossAll = CE.runInvestigation(csCrossHomo, [s1, pCross], { globalDosageRule: rule1H3h, stopMarkingWhenExcluded: false, antigenOverrides: {} });
  assert.equal(rCrossAll.initialMarkings["2"]?.Fya, "/");
  assert.equal(rCrossAll.screenFollowup.markings["2"]?.Fya, "/");
  assert.equal(rCrossAll.selectedCellResults[0].markings["1"]?.Fya, "X");
  assert.equal(rCrossAll.states.Fya.excluded, rCrossHomo.states.Fya.excluded);
  assert.deepEqual([...rCrossAll.remainingCros], [...rCrossHomo.remainingCros]);
  assert.deepEqual([...rCrossAll.lowFreq], [...rCrossHomo.lowFreq]);
  assert.deepEqual([...rCrossAll.crossmatchResult.requiredAntigens], [...rCrossHomo.crossmatchResult.requiredAntigens]);
  assert.deepEqual([...rCrossAll.states.Fya.duplicateDonorsSkipped], [...rCrossHomo.states.Fya.duplicateDonorsSkipped]);

  const csCrossHet = baseCase("p1", { "1": { GEL: "2+" }, "2": { GEL: "0" }, "3": { GEL: "0" } }, [{
    id: "sc1", lotId: "sc_lot", name: "SC", method: "GEL IAT", concentration: "0.8%", lotNumber: "SC1", expDate: "2099-01-01",
    cells: [{ cellId: "1", rh: "rr", donor: "DSC1", antigens: { K: "0", k: "+", Fya: "+", Fyb: "+" }, reactions: { GEL: "0" } }],
  }]);
  const rCrossHet = CE.runInvestigation(csCrossHet, [sNoHet, pCross], { globalDosageRule: rule1H2h, stopMarkingWhenExcluded: true, antigenOverrides: {} });
  assert.equal(rCrossHet.states.Fya.excluded, true);
  assert.equal(rCrossHet.initialMarkings["2"]?.Fya, "/");
  assert.equal(rCrossHet.selectedCellResults[0].markings["1"]?.Fya, "/");
});

test("duplicate lotNumber and cellId across Selected Cells blocks do not collide during pruning", () => {
  const { baseCase, sNoHet, pCross, rule1H3h } = makeMarkingFixtures();
  const csDupLot = baseCase("p1", { "1": { GEL: "2+" }, "2": { GEL: "0" }, "3": { GEL: "0" } }, [
    {
      id: "sc_a", lotId: "sc_lot", name: "SC A", method: "GEL IAT", concentration: "0.8%", lotNumber: "SAME", expDate: "2099-01-01",
      cells: [{ cellId: "1", rh: "rr", donor: "DSA", antigens: { K: "0", k: "+", Fya: "+", Fyb: "+" }, reactions: { GEL: "0" } }],
    },
    {
      id: "sc_b", lotId: "sc_lot", name: "SC B", method: "GEL IAT", concentration: "0.8%", lotNumber: "SAME", expDate: "2099-01-01",
      cells: [{ cellId: "1", rh: "rr", donor: "DSB", antigens: { K: "0", k: "+", Fya: "+", Fyb: "0" }, reactions: { GEL: "0" } }],
    },
  ]);
  const rDupLot = CE.runInvestigation(csDupLot, [sNoHet, pCross], { globalDosageRule: rule1H3h, stopMarkingWhenExcluded: true, antigenOverrides: {} });
  assert.equal(rDupLot.selectedCellResults[0].markings["1"]?.Fya, undefined);
  assert.equal(rDupLot.selectedCellResults[0].partialContributed.Fya, undefined);
  assert.equal(rDupLot.selectedCellResults[1].markings["1"]?.Fya, "X");
});

test("custom AND rules skip extra cells of satisfied clauses before exclusion", () => {
  const and1H1h = { pathways: [[{ count: 1, type: "homo" }, { count: 1, type: "hetero" }]], lowFreq: false };
  const rAnd1H1h = CE.evaluateInitialPanelExclusions([
    { cellId: "1", rh: "rr", donor: "D1", antigens: { Fya: "+", Fyb: "0" }, reactions: { GEL: "0" } },
    { cellId: "2", rh: "rr", donor: "D2", antigens: { Fya: "+", Fyb: "0" }, reactions: { GEL: "0" } },
  ], ["Fya", "Fyb"], { globalDosageRule: and1H1h, stopMarkingWhenExcluded: true, antigenOverrides: {} }, "P1");
  assert.equal(rAnd1H1h.states.Fya.excluded, false);
  assert.equal(rAnd1H1h.initialMarkings["1"].Fya, "X");
  assert.equal(rAnd1H1h.initialMarkings["2"].Fya, undefined);

  const and1H2A = { pathways: [[{ count: 1, type: "homo" }, { count: 2, type: "any" }]], lowFreq: false };
  const rAnd1H2A = CE.evaluateInitialPanelExclusions([
    { cellId: "1", rh: "rr", donor: "D1", antigens: { Fya: "+", Fyb: "+" }, reactions: { GEL: "0" } },
    { cellId: "2", rh: "rr", donor: "D2", antigens: { Fya: "+", Fyb: "+" }, reactions: { GEL: "0" } },
  ], ["Fya", "Fyb"], { globalDosageRule: and1H2A, stopMarkingWhenExcluded: true, antigenOverrides: {} }, "P1");
  assert.equal(rAnd1H2A.states.Fya.excluded, false);
  assert.equal(rAnd1H2A.initialMarkings["1"].Fya, "/");
  assert.equal(rAnd1H2A.initialMarkings["2"].Fya, undefined);
});

test("Patient Phenotype CRO rule-out keeps partial contributing antigram marks", () => {
  const { baseCase, ags, sNoHet } = makeMarkingFixtures();
  const pPheno = {
    id: "p1", name: "Panel", type: "Panel", concentration: "0.8%", lotNumber: "P1", expDate: "2099-01-01", antigens: ags,
    cells: [
      { cellId: "1", rh: "R1R1", donor: "DP1", antigens: { K: "+", k: "+", Fya: "+", Fyb: "0" } },
      { cellId: "2", rh: "rr", donor: "DP2", antigens: { K: "0", k: "+", Fya: "+", Fyb: "0" } },
      { cellId: "3", rh: "rr", donor: "DP3", antigens: { K: "0", k: "+", Fya: "+", Fyb: "+" } },
      { cellId: "4", rh: "rr", donor: "DP4", antigens: { K: "0", k: "+", Fya: "0", Fyb: "+" } },
    ],
  };
  const csPheno = baseCase("p1", { "1": { GEL: "2+" }, "2": { GEL: "0" }, "3": { GEL: "0" }, "4": { GEL: "0" } });
  csPheno.phenotyping = {
    Fya: {
      manufacturer: "Ortho", lotNumber: "AF1", method: "IS", previouslyTyped: false,
      patient: { result: "2+", cc: "" },
      posCtrl: { lotNumber: "P1", cellId: "1", result: "3+", cc: "" },
      negCtrl: { lotNumber: "P1", cellId: "4", result: "0", cc: "" },
      donors: {},
    },
  };
  const rPheno = CE.runInvestigation(csPheno, [sNoHet, pPheno], {
    globalDosageRule: { pathways: [[{ count: 2, type: "homo" }]], lowFreq: false },
    stopMarkingWhenExcluded: true,
    antigenOverrides: {},
  });
  assert.ok(rPheno.phenoExcludedCros.includes("Fya"));
  assert.equal(rPheno.initialMarkings["2"]?.Fya, "X");
  assert.equal(rPheno.initialMarkings["3"]?.Fya, undefined);
});
