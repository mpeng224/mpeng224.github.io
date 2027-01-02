import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const microDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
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
vm.runInContext(fs.readFileSync(path.join(microDir, "clsi_library/library_bundle.js"), "utf8"), sandbox);
vm.runInContext(fs.readFileSync(path.join(microDir, "js/config.js"), "utf8"), sandbox);
vm.runInContext(fs.readFileSync(path.join(microDir, "js/clinical-engine.js"), "utf8"), sandbox);
vm.runInContext(fs.readFileSync(path.join(microDir, "js/storage.js"), "utf8"), sandbox);

const { Config, CE, Storage, makeEmptyPatient, makeEmptySpecimen, makeEmptyIsolate } = sandbox.Micro;
const LIBRARY = Storage.loadBundledLibrary().tables;
const DEFAULTS = Config.buildDefaultSettings();

const makeCase = (overrides = {}) => {
  const iso = makeEmptyIsolate("iso_1", "Isolate 1");
  return {
    patient: { ...makeEmptyPatient(), ...overrides.patient },
    specimen: { ...makeEmptySpecimen(), ...overrides.specimen },
    culture: overrides.culture || { plates: [] },
    isolates: overrides.isolates || [iso],
    activeIsolateId: (overrides.isolates || [iso])[0].id,
  };
};

test("specimen prioritization, never-reject invasive, hard-rejects, and storage temp", () => {
  const csfUnlabeled = makeCase({ specimen: { source: "csf", unlabeled: true, storageTemp: "4C" } });
  const evCsf = CE.evaluateSpecimen(csfUnlabeled);
  assert.equal(evCsf.priority, 1);
  assert.equal(evCsf.suitability, "hold");
  assert.ok(evCsf.issues.some(i => i.message.includes("NEVER discard")));
  assert.ok(evCsf.issues.some(i => i.message.includes("NEVER be refrigerated")));

  const foley = makeCase({ specimen: { source: "urine_midstream", container: "foley_bag" } });
  assert.equal(CE.evaluateSpecimen(foley).suitability, "reject");

  const formalin = makeCase({ specimen: { source: "wound_deep", container: "formalin" } });
  assert.equal(CE.evaluateSpecimen(formalin).suitability, "reject");

  const edta = makeCase({ specimen: { source: "wound_deep", container: "edta_citrate" } });
  assert.equal(CE.evaluateSpecimen(edta).suitability, "reject");

  const delayRt = makeCase({ specimen: { source: "urine_midstream", container: "sterile_cup", storageTemp: "RT", transitHours: "4" } });
  assert.equal(CE.evaluateSpecimen(delayRt).suitability, "reject");

  const anaMucosal = makeCase({ specimen: { source: "sputum", anaerobicRequested: true } });
  assert.ok(CE.evaluateSpecimen(anaMucosal).issues.some(i => i.severity === "ERROR" && i.message.includes("Anaerobic")));

  const charcoal = makeCase({ specimen: { source: "wound_superficial", container: "amies_charcoal", directSmear: { charcoalSwabUsed: true } } });
  assert.ok(CE.evaluateSpecimen(charcoal).issues.some(i => i.message.includes("Charcoal")));
});

test("sputum Q-score rejects salivary specimens unless immunocompromised", () => {
  const poor = makeCase({
    specimen: { source: "sputum", directSmear: { pmnGrade: "rare", secGrade: "4+" } },
  });
  const evPoor = CE.evaluateSpecimen(poor);
  assert.equal(evPoor.qScore.status, "poor");
  assert.equal(evPoor.suitability, "reject");

  const ic = makeCase({
    patient: { immunocompromised: true },
    specimen: { source: "sputum", directSmear: { pmnGrade: "rare", secGrade: "4+" } },
  });
  assert.equal(CE.evaluateSpecimen(ic).qScore.status, "bypassed");
  assert.equal(CE.evaluateSpecimen(ic).suitability, "accept");
});

test("culture correlation rules and urine 3+ contamination", () => {
  const c = makeCase({
    specimen: { source: "wound_deep" },
    culture: {
      plates: [
        { id: "1", media: "BAP/CO2", amount: "3+", hemolysis: "BH", macResult: "" },
        { id: "2", media: "MAC", amount: "3+", hemolysis: "", macResult: "NLF" },
        { id: "3", media: "BRU/ANO2", amount: "NG", hemolysis: "", macResult: "" },
      ],
    },
  });
  const corr = CE.evaluateCultureCorrelation(c);
  assert.ok(corr.findings.some(f => f.title.includes("NLF + BRU NG")));

  const chocOnly = makeCase({
    culture: {
      plates: [
        { id: "1", media: "BAP/CO2", amount: "NG", hemolysis: "", macResult: "" },
        { id: "2", media: "CHOC/CO2", amount: "2+", hemolysis: "", macResult: "" },
      ],
    },
  });
  assert.ok(CE.evaluateCultureCorrelation(chocOnly).findings.some(f => f.title.includes("CHOC Only")));

  const mixedUrine = makeCase({ specimen: { source: "urine_midstream", urineColonyCount: "mixed_3plus" } });
  assert.ok(CE.evaluateCultureCorrelation(mixedUrine).issues.some(i => i.message.includes("contaminated")));
});

test("isolate ID matching, smearFromMac error, purity mixed, and BSL-3 triage", () => {
  const iso = makeEmptyIsolate("iso_1", "Isolate 1");
  Object.assign(iso, { gramShape: "gpb", hemolysis: "NH", smearFromMac: true, purityPlate: "mixed" });
  iso.spot.catalase = "POS";
  iso.bench.motility = "NEG";
  iso.bench.medusaHead = true;
  const ev = CE.evaluateIsolateId(iso, makeCase());
  assert.ok(ev.issues.some(i => i.message.includes("MAC")));
  assert.ok(ev.issues.some(i => i.message.includes("MIXED")));
  assert.ok(ev.safetyAlerts.some(a => a.includes("Bacillus anthracis")));

  const ecoliIso = makeEmptyIsolate("iso_2", "Isolate 2");
  Object.assign(ecoliIso, { gramShape: "gnb", oxygen: "fac_anaerobe", macGrowth: "LF" });
  ecoliIso.spot.oxidase = "NEG";
  ecoliIso.spot.spotIndole = "POS";
  const match = CE.evaluateIsolateId(ecoliIso, makeCase());
  assert.equal(match.topMatches[0].org.id, "e_coli");
});

test("Etest half-stop rounding and exact alias preservation", () => {
  assert.equal(CE.roundEtestHalfStopUp(0.094).rounded, 0.125);
  assert.equal(CE.roundEtestHalfStopUp(0.38).rounded, 0.5);
  assert.equal(CE.roundEtestHalfStopUp(0.75).rounded, 1);
  assert.equal(CE.roundEtestHalfStopUp(1.5).rounded, 2);
  assert.equal(CE.roundEtestHalfStopUp(3).rounded, 4);
  assert.equal(CE.roundEtestHalfStopUp(6).rounded, 8);
  assert.equal(CE.roundEtestHalfStopUp(0.12).rounded, 0.12);
  assert.equal(CE.roundEtestHalfStopUp(0.06).rounded, 0.06);
  assert.equal(CE.roundEtestHalfStopUp(0.064).rounded, 0.064);
});

test("CLSI Table 2A-1 Enterobacterales: TZP SDD, COL I/R only, urine CFZ, cascade & selective", () => {
  const iso = makeEmptyIsolate("iso_1", "Isolate 1");
  iso.confirmedOrganismId = "e_coli";
  iso.ast.method = "BMD";
  iso.ast.results = { AMP: "4", SXT: "1", TZP: "16", FEP: "4", COL: "1", NIT: "16", CIP: "0.125" };
  const cs = makeCase({
    patient: { dob: "2018-01-01", testingDate: "2026-12-30" },
    specimen: { source: "wound_deep" },
    isolates: [iso],
  });
  const ev = CE.evaluateIsolateAst(iso, cs, LIBRARY, DEFAULTS);
  const byCode = Object.fromEntries(ev.rows.map(r => [r.row.code, r]));
  assert.equal(byCode.TZP.rawInterp, "SDD");
  assert.equal(byCode.FEP.rawInterp, "SDD");
  assert.equal(byCode.COL.rawInterp, "I");
  assert.equal(byCode.NIT.suppressed, true);
  assert.equal(byCode.CIP.suppressed, true);

  // Toggling cascade off reveals Tier 2/3 Susceptible results
  const noCascade = CE.evaluateIsolateAst(iso, cs, LIBRARY, { ...DEFAULTS, cascadeReporting: false, selectiveReporting: false });
  const cipNoC = noCascade.rows.find(r => r.row.code === "CIP");
  assert.equal(cipNoC.suppressed, false);

  // Urine caret & CFZ urine surrogate
  const urineIso = makeEmptyIsolate("iso_u", "Isolate 1");
  urineIso.confirmedOrganismId = "e_coli";
  urineIso.ast.method = "KB";
  urineIso.ast.results = { AMP: "15", CFZ: "16" };
  const urineCase = makeCase({ specimen: { source: "urine_midstream" }, isolates: [urineIso] });
  const evU = CE.evaluateIsolateAst(urineIso, urineCase, LIBRARY, DEFAULTS);
  assert.equal(evU.rows.find(r => r.row.code === "AMP").displayInterp, "I^");
  assert.equal(evU.rows.find(r => r.row.code === "CFZ").rawInterp, "S");
  const noCaret = CE.evaluateIsolateAst(urineIso, urineCase, LIBRARY, { ...DEFAULTS, showUrineCaret: false });
  assert.equal(noCaret.rows.find(r => r.row.code === "AMP").displayInterp, "I");
});

test("Haemophilus Table 1E CSF restriction and MH-F SXT error", () => {
  const iso = makeEmptyIsolate("iso_1", "Isolate 1");
  iso.confirmedOrganismId = "h_influenzae";
  iso.ast.method = "KB";
  iso.ast.media = "MH-F";
  iso.ast.results = { AMP: "24", CRO: "28", SXT: "20", MEM: "22" };
  const cs = makeCase({ specimen: { source: "csf" }, isolates: [iso] });
  const ev = CE.evaluateIsolateAst(iso, cs, LIBRARY, DEFAULTS);
  assert.ok(ev.issues.some(i => i.severity === "ERROR" && i.message.includes("MH-F")));
  assert.equal(ev.rows.find(r => r.row.code === "SXT").suppressed, true);
  assert.equal(ev.rows.find(r => r.row.code === "AMP").suppressed, false);
  // Tier 3 MEM is suppressed by cascade when AMP and CRO are S; visible when cascade is off or AMP/CRO are NS
  assert.equal(ev.rows.find(r => r.row.code === "MEM").suppressed, true);
  const evNoCascade = CE.evaluateIsolateAst(iso, cs, LIBRARY, { ...DEFAULTS, cascadeReporting: false });
  assert.equal(evNoCascade.rows.find(r => r.row.code === "MEM").suppressed, false);
  assert.equal(evNoCascade.rows.find(r => r.row.code === "SXT").suppressed, true);
});

test("MRSA mecC, BORSA, CoNS ox6 error, and D-test override", () => {
  const iso = makeEmptyIsolate("iso_1", "Isolate 1");
  iso.confirmedOrganismId = "s_aureus";
  iso.ast.method = "KB";
  iso.ast.results = { FOX: "17", ERY: "10", CLI: "24" };
  iso.mdro.mrsa = { foxMm: "17", oxMic: "1", pbp2aLatex: "NEG" };
  iso.mdro.dTest = { eryInterp: "R", cliInterp: "S", spacingMm: "20", result: "POS" };
  const ev = CE.evaluateIsolateAst(iso, makeCase({ isolates: [iso] }), LIBRARY, DEFAULTS);
  assert.ok(ev.mdro.mrsa.label.includes("mecC"));
  assert.equal(ev.rows.find(r => r.row.code === "CLI").finalInterp, "R");
  assert.equal(ev.rows.find(r => r.row.code === "FOX").suppressed, true);

  const borsa = makeEmptyIsolate("iso_b", "Isolate 1");
  borsa.confirmedOrganismId = "s_aureus";
  borsa.mdro.mrsa = { foxMm: "25", oxMic: "8", amcInterp: "S" };
  assert.ok(CE.evaluateIsolateAst(borsa, makeCase({ isolates: [borsa] }), LIBRARY, DEFAULTS).mdro.mrsa.label.includes("BORSA"));

  const cons = makeEmptyIsolate("iso_c", "Isolate 1");
  cons.confirmedOrganismId = "s_epidermidis";
  cons.mdro.mrsa = { ox6AgarScreen: "POS" };
  assert.ok(CE.evaluateIsolateAst(cons, makeCase({ isolates: [cons] }), LIBRARY, DEFAULTS).issues.some(i => i.severity === "ERROR" && i.message.includes("S. aureus ONLY")));
});

test("VRE vanA/vanB/vanC and HLAR inconclusive + 48h hold", () => {
  const iso = makeEmptyIsolate("iso_1", "Isolate 1");
  iso.confirmedOrganismId = "e_faecium";
  iso.mdro.vreHlar = {
    bhi6Vanc: "POS",
    vanMic: "128",
    teicoInterp: "R",
    hlarGenMethod: "KB",
    hlarGenVal: "8",
    hlarStrMethod: "BHI",
    hlarStrVal: "NEG",
    hlarStr48hConfirmed: false,
  };
  const ev = CE.evaluateIsolateAst(iso, makeCase({ isolates: [iso] }), LIBRARY, DEFAULTS);
  assert.ok(ev.mdro.vreHlar.label.includes("vanA"));
  assert.ok(ev.issues.some(i => i.message.includes("7–9 mm")));
  assert.ok(ev.issues.some(i => i.message.includes("48 h")));

  const vanc = makeEmptyIsolate("iso_vc", "Isolate 1");
  vanc.confirmedOrganismId = "e_faecalis";
  vanc.mdro.vreHlar = { vanMic: "8", yellowPigment: "POS" };
  assert.ok(CE.evaluateIsolateAst(vanc, makeCase({ isolates: [vanc] }), LIBRARY, DEFAULTS).mdro.vreHlar.label.includes("vanC"));
});

test("PRSP CSF blocks OX1 and applies Etest rounding + 3 breakpoints", () => {
  const iso = makeEmptyIsolate("iso_1", "Isolate 1");
  iso.confirmedOrganismId = "s_pneumoniae";
  iso.mdro.prsp = { ox1DiskMm: "22", penMic: "0.38" };
  const ev = CE.evaluateIsolateAst(iso, makeCase({ specimen: { source: "csf" }, isolates: [iso] }), LIBRARY, DEFAULTS);
  assert.ok(ev.issues.some(i => i.severity === "ERROR" && i.message.includes("NEVER use 1 µg oxacillin")));
  assert.equal(ev.mdro.prsp.penSets.reported, 0.5);
  assert.equal(ev.mdro.prsp.penSets.men, "R");
  assert.equal(ev.mdro.prsp.penSets.nonMen, "S");
  assert.equal(ev.mdro.prsp.penSets.oral, "I");
});

test("ESBL MASTDISC co-producer, ESBL policy toggle, and CRO mCIM/eCIM scope", () => {
  const iso = makeEmptyIsolate("iso_1", "Isolate 1");
  iso.confirmedOrganismId = "e_coli";
  iso.ast.method = "KB";
  iso.ast.results = { CRO: "14", CAZ: "18" };
  iso.mdro.esblAmpc = { mastA: "10", mastB: "12", mastC: "11", mastD: "21" };
  const evClassic = CE.evaluateIsolateAst(iso, makeCase({ isolates: [iso] }), LIBRARY, DEFAULTS);
  assert.equal(evClassic.mdro.esblAmpc.label, "ESBL + AmpC Co-Producer");
  assert.equal(evClassic.rows.find(r => r.row.code === "CAZ").finalInterp, "R");

  const evRevised = CE.evaluateIsolateAst(iso, makeCase({ isolates: [iso] }), LIBRARY, { ...DEFAULTS, esblOverridePolicy: "revised_bp_comment" });
  assert.equal(evRevised.rows.find(r => r.row.code === "CAZ").finalInterp, "I");

  // P. aeruginosa eCIM forbidden
  const pa = makeEmptyIsolate("iso_pa", "Isolate 1");
  pa.confirmedOrganismId = "p_aeruginosa";
  pa.mdro.cro = { mcimMm: "12", ecimMm: "20" };
  assert.ok(CE.evaluateIsolateAst(pa, makeCase({ isolates: [pa] }), LIBRARY, DEFAULTS).issues.some(i => i.severity === "ERROR" && i.message.includes("Enterobacterales ONLY")));

  // Enterobacterales mCIM/eCIM MBL + CarbaNP expired
  const kp = makeEmptyIsolate("iso_kp", "Isolate 1");
  kp.confirmedOrganismId = "k_pneumoniae";
  kp.mdro.cro = { mcimMm: "11", ecimMm: "19", carbaNp: "POS", carbaNpSolnBAgeDays: "5" };
  const evKp = CE.evaluateIsolateAst(kp, makeCase({ isolates: [kp] }), LIBRARY, DEFAULTS);
  assert.ok(evKp.mdro.cro.label.includes("Class B MBL"));
  assert.ok(evKp.issues.some(i => i.severity === "ERROR" && i.message.includes("3-day")));
});

test("Tab 3 AST safety gates: FOX R auto-MRSA, pending D-test hold, S. pneumoniae 2G, and highMdroFacility", () => {
  // 1. Staph FOX R directly on Tab 3 triggers presumptive MRSA beta-lactam overrides
  const staph = makeEmptyIsolate("iso_s", "Isolate 1");
  staph.confirmedOrganismId = "s_aureus";
  staph.ast.method = "KB";
  staph.ast.results = { FOX: "17", PEN: "30", ERY: "10", CLI: "24" };
  const evS = CE.evaluateIsolateAst(staph, makeCase({ specimen: { source: "wound_deep" }, isolates: [staph] }), LIBRARY, DEFAULTS);
  assert.ok(evS.mdro.mrsa.label.includes("Presumptive MRSA"));
  assert.equal(evS.rows.find(r => r.row.code === "PEN").finalInterp, "R");
  assert.ok(evS.icAlerts.length > 0);
  // 2. Unperformed D-test holds CLI S with warning
  assert.equal(evS.rows.find(r => r.row.code === "CLI").suppressed, true);
  assert.ok(evS.rows.find(r => r.row.code === "CLI").suppressReason.includes("D-test"));
  assert.ok(evS.issues.some(i => i.severity === "WARNING" && i.message.includes("D-test")));

  // 3. S. pneumoniae Tab 3 CSF OX1 error, PEN 0.38 -> 0.5 Meningitis R, CRO Meningitis vs Non-Meningitis
  const spCsf = makeEmptyIsolate("iso_p1", "Isolate 1");
  spCsf.confirmedOrganismId = "s_pneumoniae";
  spCsf.ast.method = "Etest";
  spCsf.ast.results = { OX1: "", PEN: "0.38", CRO: "1" };
  const evSpCsf = CE.evaluateIsolateAst(spCsf, makeCase({ specimen: { source: "csf" }, isolates: [spCsf] }), LIBRARY, DEFAULTS);
  assert.equal(evSpCsf.rows.find(r => r.row.code === "PEN").finalInterp, "R");
  assert.equal(evSpCsf.rows.find(r => r.row.code === "CRO").finalInterp, "I");

  const spNonCsf = makeEmptyIsolate("iso_p2", "Isolate 1");
  spNonCsf.confirmedOrganismId = "s_pneumoniae";
  spNonCsf.ast.method = "Etest";
  spNonCsf.ast.results = { PEN: "0.38", CRO: "1" };
  const evSpNon = CE.evaluateIsolateAst(spNonCsf, makeCase({ specimen: { source: "sputum" }, isolates: [spNonCsf] }), LIBRARY, DEFAULTS);
  assert.equal(evSpNon.rows.find(r => r.row.code === "PEN").finalInterp, "S");
  assert.ok(evSpNon.rows.find(r => r.row.code === "PEN").overrideReason.includes("Oral: I"));
  assert.equal(evSpNon.rows.find(r => r.row.code === "CRO").finalInterp, "S");

  const spBadOx = makeEmptyIsolate("iso_p3", "Isolate 1");
  spBadOx.confirmedOrganismId = "s_pneumoniae";
  spBadOx.ast.method = "KB";
  spBadOx.ast.results = { OX1: "22" };
  assert.ok(CE.evaluateIsolateAst(spBadOx, makeCase({ specimen: { source: "csf" }, isolates: [spBadOx] }), LIBRARY, DEFAULTS)
    .issues.some(i => i.severity === "ERROR" && i.message.includes("NEVER use 1 µg oxacillin")));

  // 4. highMdroFacility toggles Tier 3 MEM release when T1 is R and T2 is S (no MDRO)
  const ec = makeEmptyIsolate("iso_ec", "Isolate 1");
  ec.confirmedOrganismId = "e_coli";
  ec.ast.method = "BMD";
  ec.ast.results = { AMP: "32", CRO: "0.5", MEM: "0.25" };
  const evStd = CE.evaluateIsolateAst(ec, makeCase({ specimen: { source: "wound_deep" }, isolates: [ec] }), LIBRARY, { ...DEFAULTS, highMdroFacility: false });
  const evHigh = CE.evaluateIsolateAst(ec, makeCase({ specimen: { source: "wound_deep" }, isolates: [ec] }), LIBRARY, { ...DEFAULTS, highMdroFacility: true });
  assert.equal(evStd.rows.find(r => r.row.code === "MEM").suppressed, true);
  assert.equal(evHigh.rows.find(r => r.row.code === "MEM").suppressed, false);
});

test("dynamic ID-method follow-ups, BSL-3 method block, and data preservation", () => {
  // 1. MALDI-TOF non-blind-spot high score requires zero incubated tubes
  const kp = makeEmptyIsolate("iso_kp", "Isolate 1");
  kp.idMethod = "MALDI-TOF";
  kp.confirmedOrganismId = "k_pneumoniae";
  kp.idWorkup.maldiScore = "high";
  const kpPlan = CE.getIdFollowUpPlan(kp, makeCase({ specimen: { source: "blood" }, isolates: [kp] }));
  assert.equal(kpPlan.visibleBenchKeys.length, 0);
  assert.equal(kpPlan.issues.length, 0);

  // 2. MALDI-TOF E. coli requires disambiguation, clears when acetate/serology entered
  const ec = makeEmptyIsolate("iso_ec", "Isolate 1");
  ec.idMethod = "MALDI-TOF";
  ec.confirmedOrganismId = "e_coli";
  ec.idWorkup.maldiScore = "high";
  const ecWarn = CE.getIdFollowUpPlan(ec, makeCase({ specimen: { source: "urine_midstream" }, isolates: [ec] }));
  assert.ok(ecWarn.visibleBenchKeys.includes("motility"));
  assert.ok(ecWarn.issues.some(i => i.severity === "WARNING" && i.message.includes("Shigella")));
  ec.idWorkup.maldiAcetateSerology = "ecoli";
  const ecOk = CE.getIdFollowUpPlan(ec, makeCase({ specimen: { source: "urine_midstream" }, isolates: [ec] }));
  assert.equal(ecOk.issues.length, 0);

  // 3. MALDI-TOF S. pneumoniae requires Optochin + Bile Solubility
  const sp = makeEmptyIsolate("iso_sp", "Isolate 1");
  sp.idMethod = "MALDI-TOF";
  sp.confirmedOrganismId = "s_pneumoniae";
  sp.idWorkup.maldiScore = "high";
  const spWarn = CE.getIdFollowUpPlan(sp, makeCase({ specimen: { source: "csf" }, isolates: [sp] }));
  assert.ok(spWarn.visibleBenchKeys.includes("taxoP"));
  assert.ok(spWarn.visibleBenchKeys.includes("bileSolubility"));
  assert.ok(spWarn.issues.some(i => i.severity === "WARNING" && i.message.includes("S. mitis")));
  sp.bench.taxoP = "S";
  sp.bench.bileSolubility = "POS";
  assert.equal(CE.getIdFollowUpPlan(sp, makeCase({ specimen: { source: "csf" }, isolates: [sp] })).issues.length, 0);

  // 4. Data preservation across ID method switch (entered bench test stays visible)
  sp.idMethod = "MALDI-TOF";
  sp.confirmedOrganismId = "k_pneumoniae";
  sp.bench.dnase = "POS";
  const preserved = CE.getIdFollowUpPlan(sp, makeCase({ specimen: { source: "blood" }, isolates: [sp] }));
  assert.ok(preserved.visibleBenchKeys.includes("dnase"));
  assert.ok(preserved.extraEnteredBenchKeys.includes("dnase"));

  // 5. BSL-3 Brucella & F. tularensis trigger MALDI/Automated hard block
  const bruc = makeEmptyIsolate("iso_br", "Isolate 1");
  bruc.idMethod = "MALDI-TOF";
  bruc.gramShape = "gncb";
  bruc.macGrowth = "NG";
  bruc.spot.catalase = "POS";
  bruc.spot.oxidase = "POS";
  bruc.bench.urease = "POS";
  const brucEv = CE.evaluateIsolateId(bruc, makeCase({ specimen: { source: "blood" }, isolates: [bruc] }));
  assert.ok(brucEv.safetyAlerts.some(a => a.includes("Brucella")));
  assert.ok(brucEv.issues.some(i => i.severity === "ERROR" && i.message.includes("BSL-3 METHOD BLOCK")));

  const fran = makeEmptyIsolate("iso_ft", "Isolate 1");
  fran.idMethod = "Automated";
  fran.gramShape = "gncb";
  fran.chocOnly = true;
  fran.spot.oxidase = "NEG";
  fran.idWorkup.rapidCefinase = "POS";
  const franEv = CE.evaluateIsolateId(fran, makeCase({ specimen: { source: "wound_deep" }, isolates: [fran] }));
  assert.ok(franEv.safetyAlerts.some(a => a.includes("Francisella tularensis")));
  assert.ok(franEv.issues.some(i => i.severity === "ERROR" && i.message.includes("BSL-3 METHOD BLOCK")));

  // 6. Rapid Bench P. aeruginosa non-blue-green pigment requires 42C + cetrimide
  const pa = makeEmptyIsolate("iso_pa", "Isolate 1");
  pa.idMethod = "Rapid Bench";
  pa.confirmedOrganismId = "p_aeruginosa";
  pa.idWorkup.rapidPigment = "yellow_green";
  const paPlan = CE.getIdFollowUpPlan(pa, makeCase({ specimen: { source: "wound_deep" }, isolates: [pa] }));
  assert.ok(paPlan.issues.some(i => i.severity === "WARNING" && i.message.includes("42°C")));
  pa.bench.growth42C = "POS";
  pa.bench.cetrimide = "POS";
  assert.equal(CE.getIdFollowUpPlan(pa, makeCase({ specimen: { source: "wound_deep" }, isolates: [pa] })).issues.length, 0);

  // 7. Automated low_disc expands supplemental panel & MRSA/VRE offline 24h warning
  const auto = makeEmptyIsolate("iso_au", "Isolate 1");
  auto.idMethod = "Automated";
  auto.confirmedOrganismId = "s_aureus";
  auto.idWorkup.autoConfidence = "low_disc";
  const autoPlan = CE.getIdFollowUpPlan(auto, makeCase({ specimen: { source: "wound_deep" }, isolates: [auto] }));
  assert.ok(autoPlan.visibleBenchKeys.length >= 10);
  assert.ok(autoPlan.issues.some(i => i.message.includes("Low Discrimination")));
  assert.ok(autoPlan.issues.some(i => i.message.includes("24 h")));

  // 8. Manual Phenotypic API 20E mineral oil & API 20NE 48h prelim warnings
  const api = makeEmptyIsolate("iso_api", "Isolate 1");
  api.idMethod = "Manual Phenotypic";
  api.idWorkup.manualSystem = "api_20e";
  assert.ok(CE.getIdFollowUpPlan(api, makeCase({ isolates: [api] })).issues.some(i => i.message.includes("mineral oil")));
  api.idWorkup.apiMineralOil = true;
  assert.equal(CE.getIdFollowUpPlan(api, makeCase({ isolates: [api] })).issues.length, 0);
  api.idWorkup.manualSystem = "api_20ne";
  assert.ok(CE.getIdFollowUpPlan(api, makeCase({ isolates: [api] })).issues.some(i => i.message.includes("48 h")));
});

test("QC blocks override-only rows, HLAR BHI rejects garbage, PRSP MEM, ESBL CTX MIC", () => {
  // 1. QC invalid blocks override-only MRSA PEN/OX rows even with blank AST cells
  const staph = makeEmptyIsolate("iso_q", "Isolate 1");
  staph.confirmedOrganismId = "s_aureus";
  staph.ast.qc.atccStatus = "fail_unknown";
  staph.mdro.mrsa = { foxMm: "16", pbp2aLatex: "POS" };
  const evQ = CE.evaluateIsolateAst(staph, makeCase({ specimen: { source: "wound_deep" }, isolates: [staph] }), LIBRARY, DEFAULTS);
  assert.equal(evQ.qcInvalid, true);
  assert.equal(evQ.finalReportRows.length, 0);

  // 2. HLAR BHI rejects invalid text instead of silently calling Negative
  const ent = makeEmptyIsolate("iso_h", "Isolate 1");
  ent.confirmedOrganismId = "e_faecalis";
  ent.mdro.vreHlar = { hlarGenMethod: "BHI", hlarGenVal: "maybe", hlarStrMethod: "BHI", hlarStrVal: "invalid" };
  const evH = CE.evaluateIsolateAst(ent, makeCase({ specimen: { source: "blood" }, isolates: [ent] }), LIBRARY, DEFAULTS);
  assert.equal(evH.issues.filter(i => i.severity === "ERROR" && i.message.includes("Invalid BHI")).length, 2);

  // 3. PRSP Meropenem MIC rounding & breakpoints
  const sp = makeEmptyIsolate("iso_m", "Isolate 1");
  sp.confirmedOrganismId = "s_pneumoniae";
  sp.mdro.prsp = { memMic: "0.38" };
  const evM = CE.evaluateIsolateAst(sp, makeCase({ specimen: { source: "csf" }, isolates: [sp] }), LIBRARY, DEFAULTS);
  assert.equal(evM.mdro.prsp.memSet.reported, 0.5);
  assert.equal(evM.mdro.prsp.memSet.interp, "I");

  // 4. Duplicate isolate label validation error
  const i1 = makeEmptyIsolate("iso_1", "Isolate 2");
  const i2 = makeEmptyIsolate("iso_2", "isolate 2");
  const csDup = makeCase({ isolates: [i1, i2] });
  assert.ok(CE.runWorkbenchEvaluation(csDup, LIBRARY, DEFAULTS).issues.some(i => i.severity === "ERROR" && i.message.includes("Duplicate isolate label")));
});

test("regression: non-numeric transitHours, zero MIC denominator, and BSL-3 rule-out keys on MALDI", () => {
  const badTransit = makeCase({ specimen: { source: "urine_midstream", transitHours: "abc" } });
  assert.ok(CE.evaluateSpecimen(badTransit).issues.some(i => i.severity === "ERROR" && i.message.includes("Invalid transit time")));

  const zeroDenom = CE.parseMicReading("16/0");
  assert.equal(zeroDenom.valid, false);
  assert.ok(zeroDenom.error.includes("Denominator"));

  const medusa = makeEmptyIsolate("iso_m", "Isolate 1");
  medusa.idMethod = "MALDI-TOF";
  medusa.bench.medusaHead = true;
  const medPlan = CE.getIdFollowUpPlan(medusa, makeCase({ specimen: { source: "blood" }, isolates: [medusa] }));
  assert.ok(medPlan.visibleSpotKeys.includes("catalase"));
  assert.ok(medPlan.visibleBenchKeys.includes("motility"));

  const fried = makeEmptyIsolate("iso_f", "Isolate 1");
  fried.idMethod = "MALDI-TOF";
  fried.bench.friedEgg48h = true;
  const frPlan = CE.getIdFollowUpPlan(fried, makeCase({ specimen: { source: "blood" }, isolates: [fried] }));
  assert.ok(frPlan.visibleSpotKeys.includes("oxidase"));
  assert.ok(frPlan.visibleBenchKeys.includes("urease"));

  const bruc = makeEmptyIsolate("iso_b", "Isolate 1");
  bruc.idMethod = "MALDI-TOF";
  bruc.gramShape = "gncb";
  bruc.macGrowth = "NG";
  const brPlan = CE.getIdFollowUpPlan(bruc, makeCase({ specimen: { source: "blood" }, isolates: [bruc] }));
  assert.ok(brPlan.visibleSpotKeys.includes("catalase"));
  assert.ok(brPlan.visibleSpotKeys.includes("oxidase"));
  assert.ok(brPlan.visibleBenchKeys.includes("urease"));
});
