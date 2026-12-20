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
    patient: { aboRh: "A Pos", transfusedLast3Mo: false },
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
