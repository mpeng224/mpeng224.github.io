import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const hemeDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const makeSandbox = () => {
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
  vm.runInContext(fs.readFileSync(path.join(hemeDir, "reference_library/library_bundle.js"), "utf8"), sandbox);
  vm.runInContext(fs.readFileSync(path.join(hemeDir, "js/config.js"), "utf8"), sandbox);
  vm.runInContext(fs.readFileSync(path.join(hemeDir, "js/clinical-engine.js"), "utf8"), sandbox);
  vm.runInContext(fs.readFileSync(path.join(hemeDir, "js/storage.js"), "utf8"), sandbox);
  vm.runInContext(fs.readFileSync(path.join(hemeDir, "js/store.js"), "utf8"), sandbox);
  return { Heme: sandbox.Heme, mem };
};

test("bundled reference library loads all 7 CSV tables with valid rows", () => {
  const { Heme } = makeSandbox();
  const bundled = Heme.Storage.loadBundledLibrary();
  assert.equal(bundled.tables.length, 7);
  assert.equal(bundled.errors.length, 0);
  assert.equal(bundled.version.length, 12);
});

test("CSV export and import roundtrip preserves metadata, quoted newlines, and rejects malformed rows", () => {
  const { Heme } = makeSandbox();
  const original = Heme.Storage.loadBundledLibrary().tables[0];
  const csv = Heme.Storage.exportTableToCsv(original);
  const { table, errors } = Heme.Storage.parseImportedTableCsv(csv, "roundtrip.csv");
  assert.equal(errors.length, 0);
  assert.equal(table.table, original.table);
  assert.equal(table.rows.length, original.rows.length);

  // Embedded newline inside quotes must NOT spawn a second analyte row
  const multiline = 'code,name,unit,refLow,refHigh,critLow,critHigh,deltaRule,notes\nHB,Hemoglobin,g/L,120,180,60,240,,"line1\nPLT,Fake"\n';
  const ml = Heme.Storage.parseImportedTableCsv(multiline, "ml.csv");
  assert.equal(ml.errors.length, 0);
  assert.equal(ml.table.rows.length, 1);

  // Invalid numeric string and inverted bounds rejected
  const badNums = "code,name,unit,refLow,refHigh,critLow,critHigh,deltaRule,notes\nHB,Hemoglobin,g/L,abc,100,200,50,,note\n";
  const bn = Heme.Storage.parseImportedTableCsv(badNums, "badnums.csv");
  assert.equal(bn.table, null);
  assert.ok(bn.errors.some((e) => e.includes("invalid numeric value")));
  assert.ok(bn.errors.some((e) => e.includes("cannot exceed Crit High")));

  // Duplicate code rejected
  const dup = "code,name\nHB,One\nHB,Two\n";
  assert.ok(Heme.Storage.parseImportedTableCsv(dup, "dup.csv").errors.some((e) => e.includes("duplicate analyte")));
});

test("case JSON import rejects foreign apps, parses string booleans, validates enums, and persists settings", () => {
  const { Heme } = makeSandbox();
  const { Actions, Store, Storage } = Heme;
  assert.throws(() => Actions.importCasePayload({ app: "micro-workbench", caseState: { patient: {} } }), /Unsupported workbench/);

  Actions.setPatientField("name", "Jane Doe");
  Actions.setCbcField("hb", "92");
  Actions.setPoikValue("schistocyte", "2");
  const payload = Storage.buildCaseExportPayload(Store.caseState, Store.settings);
  Object.defineProperty(payload.caseState.morphology.poikilocytes, "__proto__", { value: "evil", enumerable: true });
  payload.caseState.morphology.poikilocytes.constructor = "evil";
  payload.caseState.morphology.poikilocytes.unknown_shape = "99";
  payload.caseState.morphology.slideQuality = "melted";
  payload.caseState.morphology.wbcFlags = ["toxic_gran", "fake_flag"];
  payload.caseState.patient.populationProfile = "invalid_profile";
  payload.caseState.patient.pregnant = "false";
  payload.caseState.specimen.storageTemp = "lava";
  payload.settings.critHbLow = 75;

  Actions.clearCase();
  Actions.importCasePayload(payload);
  assert.equal(Store.caseState.patient.name, "Jane Doe");
  assert.equal(Store.caseState.patient.pregnant, false);
  assert.equal(Store.caseState.specimen.storageTemp, "RT");
  assert.equal(Store.caseState.morphology.slideQuality, "acceptable");
  assert.deepEqual([...Store.caseState.morphology.wbcFlags], ["toxic_gran"]);
  assert.equal(Store.caseState.morphology.poikilocytes.unknown_shape, undefined);
  assert.equal(Store.settings.critHbLow, 75);
  assert.equal(Storage.loadSettings().critHbLow, 75);
});

test("settings normalization enforces upper bounds and Rosner ordering", () => {
  const { Heme } = makeSandbox();
  const { Storage, Config } = Heme;
  const def = Config.buildDefaultSettings();
  const norm = Storage.normalizeSettings({ critHbLow: -5, poikGradingStandard: "icsh", rosnerCorrectMax: 20, rosnerInhibitorMin: 10, pbfEstimateTolPct: 2 });
  assert.equal(norm.critHbLow, def.critHbLow);
  assert.equal(norm.poikGradingStandard, "icsh");
  assert.ok(norm.rosnerInhibitorMin >= norm.rosnerCorrectMax);
  assert.equal(norm.pbfEstimateTolPct, def.pbfEstimateTolPct);
});

test("worksheet CSV escapes commas/quotes, neutralizes formulas, and exports antiXa/adamts13", () => {
  const { Heme } = makeSandbox();
  const { Actions, Store, Storage } = Heme;
  Actions.setPatientField("name", '=CMD("evil")');
  Actions.setCbcField("hb", "136");
  Actions.setHemostasisField("antiXa", "0.55");
  Actions.setHemostasisField("adamts13", "45");
  const csv = Storage.buildWorksheetCsv(Store.caseState, Actions.getEvaluation());
  assert.ok(csv.includes(`"'=CMD(""evil"")"`));
  assert.ok(csv.includes("Anti-Xa"));
  assert.ok(csv.includes("ADAMTS-13"));
});

test("inline reference library row editor validates bounds, persists to localStorage, and alters CBC flagging", () => {
  const { Heme } = makeSandbox();
  const { Actions, Store, Storage } = Heme;
  Store.library = Storage.loadBundledLibrary().tables;
  const ac = Store.library.find((t) => t.table === "RI-CBC-AC");
  assert.ok(ac);

  Actions.setPatientField("populationProfile", "adult_combined");
  Actions.setCbcField("hb", "125");
  assert.equal(Actions.getEvaluation().cbcEval.flags.hb, "OK");

  assert.equal(Actions.startEditLibRow(ac.id, "HB"), true);
  Actions.updateEditLibField("refLow", "abc");
  assert.match(Actions.saveEditLibRow().error, /Invalid numeric value/);
  Actions.updateEditLibField("refLow", "200");
  Actions.updateEditLibField("refHigh", "150");
  assert.match(Actions.saveEditLibRow().error, /Ref Low .* cannot exceed Ref High/);
  Actions.updateEditLibField("refLow", "120");
  Actions.updateEditLibField("refHigh", "180");
  Actions.updateEditLibField("critLow", "90");
  Actions.updateEditLibField("critHigh", "50");
  assert.match(Actions.saveEditLibRow().error, /Crit Low .* cannot exceed Crit High/);

  Actions.cancelEditLibRow();
  assert.equal(Store.libraryUi.editingRow, null);
  assert.equal(ac.rows.find((r) => r.code === "HB").refLow, 120);

  assert.equal(Actions.startEditLibRow(ac.id, "HB"), true);
  Actions.updateEditLibField("refLow", "130");
  Actions.updateEditLibField("notes", "Custom lab threshold");
  const saved = Actions.saveEditLibRow();
  assert.equal(saved.ok, true);
  assert.equal(saved.savedToDisk, true);
  assert.equal(Store.libraryUi.editingRow, null);
  assert.equal(Actions.getEvaluation().cbcEval.flags.hb, "L");
  const reloaded = Storage.loadLibrary().find((t) => t.table === "RI-CBC-AC").rows.find((r) => r.code === "HB");
  assert.equal(reloaded.refLow, 130);
  assert.equal(reloaded.notes, "Custom lab threshold");

  // Reloading external library clears any open inline row edit
  Actions.startEditLibRow(ac.id, "HB");
  Actions.applyExternalLibrary(Storage.loadBundledLibrary().tables, "v2", { forceReplace: true });
  assert.equal(Store.libraryUi.editingRow, null);
});

test("buildClinicalSummaryText covers core tabs, criticals, and respects coag QC hold", () => {
  const { Heme } = makeSandbox();
  const { Actions, Store, Storage } = Heme;
  Actions.setPatientField("name", "Smith, Alex");
  Actions.setPatientField("mrn", "123456");
  Actions.setPatientField("accession", "HM27-0100");
  Actions.setCbcField("hb", "55");
  Actions.setCbcField("plt", "40");
  Actions.setCbcField("wbc", "12");
  Actions.setDiffCount("segs", "80");
  Actions.setDiffCount("lymphs", "20");
  Actions.setHemostasisField("pt", "21.0");
  Actions.setHemostasisField("fibrinogen", "0.8");
  Actions.setHemostasisField("dDimer", "5.0");
  Actions.setHemostasisField("antiXa", "0.6");
  Actions.setHemostasisField("adamts13", "45");
  Actions.setHemostasisField("dicUnderlyingDisorder", true);
  Actions.setHemostasisField("hitThrombocytopenia", "2");
  Actions.setHemostasisField("hitTiming", "2");
  Actions.setHemostasisField("hitThrombosis", "1");
  Actions.setHemostasisField("hitOtherCauses", "1");

  const text = Storage.buildClinicalSummaryText(Store.caseState, Actions.getEvaluation());
  assert.match(text, /Smith, Alex \(MRN: 123456\) \| ACC: HM27-0100/);
  assert.match(text, /Hb 55 g\/L/);
  assert.match(text, /Diff \(100\/100\):.*ANC/);
  assert.match(text, /PT 21 s/);
  assert.match(text, /Anti-Xa 0\.6 IU\/mL/);
  assert.match(text, /ADAMTS-13 45%/);
  assert.match(text, /ISTH DIC: 8\/8 \(Overt DIC\)/);
  assert.match(text, /4Ts HIT: 6\/8 \(High Probability/);
  assert.match(text, /CRITICALS/);

  Actions.setHemostasisField("qcStatus", "fail");
  const held = Storage.buildClinicalSummaryText(Store.caseState, Actions.getEvaluation());
  assert.match(held, /RESULTS HELD — 2-level q8h QC FAILED/);
  assert.doesNotMatch(held, /PT 21 s/);
  assert.doesNotMatch(held, /ISTH DIC:/);

  // collectionDate, techInitials, and body fluid appearance appear in summary; invalid bfAppearance resets to clear
  Actions.setPatientField("collectionDate", "2027-01-02");
  Actions.setPatientField("techInitials", "MP");
  Actions.setManualField("hemoFluidType", "csf");
  Actions.setManualField("bfAppearance", "cloudy");
  Actions.setManualField("hemoSide1", "20");
  Actions.setManualField("hemoSide2", "20");
  const metaText = Storage.buildClinicalSummaryText(Store.caseState, Actions.getEvaluation());
  assert.match(metaText, /2027-01-02/);
  assert.match(metaText, /MP/);
  assert.match(metaText, /cloudy/i);

  const badBf = Storage.buildCaseExportPayload(Store.caseState, Store.settings);
  badBf.caseState.manual.bfAppearance = "neon_green";
  Actions.importCasePayload(badBf);
  assert.equal(Store.caseState.manual.bfAppearance, "clear");
});

test("normalizeSettings rejects null/empty/boolean coercion and csvSafeCell neutralizes minus-leading formulas", () => {
  const { Heme } = makeSandbox();
  const { Config, Storage, Utils } = Heme;
  const defaults = Config.buildDefaultSettings();
  const norm = Storage.normalizeSettings({ ruleOfThreeTol: null, nrbcCorrectionThreshold: "", critHbLow: false });
  assert.equal(norm.ruleOfThreeTol, defaults.ruleOfThreeTol);
  assert.equal(norm.nrbcCorrectionThreshold, defaults.nrbcCorrectionThreshold);
  assert.equal(norm.critHbLow, defaults.critHbLow);

  assert.equal(Utils.csvSafeCell("-2+3"), "'-2+3");
  assert.equal(Utils.csvSafeCell("-1+1"), "'-1+1");
  assert.equal(Utils.csvSafeCell("-20"), "-20");
  assert.equal(Utils.csvSafeCell("-0.5"), "-0.5");
});

test("Round 4 regressions: CSV formula safety, strict parsing, ID collisions, Store guards, and storage failures", () => {
  const { Heme, mem } = makeSandbox();
  const { Actions, Store, Storage, Utils } = Heme;

  for (const dangerous of [" =1+1", "  +1+1", " -1+1", " @SUM(1,1)", "\n=1+1", "\v=1+1", "\f=1+1", "\u00a0=1+1"]) {
    assert.ok(Utils.csvSafeCell(dangerous).replace(/^"/, "").startsWith("'"), `Unneutralized: ${JSON.stringify(dangerous)}`);
  }

  const orig = Storage.loadBundledLibrary().tables.find((t) => t.table === "RI-CBC-AC");
  const exported = Storage.exportTableToCsv(orig);
  assert.ok(exported.includes("'-20 g/L/24h"));
  const rt = Storage.parseImportedTableCsv(exported, "rt.csv");
  assert.equal(rt.errors.length, 0);
  assert.equal(rt.table.rows.find((r) => r.code === "HB").deltaRule, "-20 g/L/24h");

  assert.throws(() => Utils.parseCsvRows('code,name\nHB,"unclosed\nPLT,Platelet'), /Unclosed/);
  assert.ok(Storage.parseImportedTableCsv('code,name\nHB,"unclosed\n', "u.csv").errors.length > 0);
  assert.ok(Storage.parseImportedTableCsv("code,name,refLow,refLow\nHB,Hb,120,180\n", "d.csv").errors.some((e) => e.includes("duplicate column")));
  assert.ok(Storage.parseImportedTableCsv("code,name,bogus\nHB,Hb,1\n", "b.csv").errors.some((e) => e.includes("unknown column")));
  assert.ok(Storage.parseImportedTableCsv("code,name\nHB,\n", "bk.csv").errors.length > 0);
  assert.ok(Storage.parseImportedTableCsv("# Table,A\n# Table,B\ncode,name\nHB,Hb\n", "dm.csv").errors.some((e) => e.includes("duplicate metadata")));

  assert.equal(Utils.toNumOrNull("0x78"), null);
  assert.equal(Utils.toNumOrNull("0b101"), null);
  assert.equal(Utils.toNumOrNull("0o17"), null);
  assert.equal(Utils.toNumOrNull([120]), null);
  assert.equal(Object.is(Utils.toNumOrNull("-0"), 0), true);
  assert.equal(Utils.roundTo(35.855, 2), 35.86);
  assert.equal(Object.is(Utils.roundTo(-0.04, 1), 0), true);

  assert.notEqual(Utils.sanitizeId("RI A"), Utils.sanitizeId("RI_A"));
  assert.notEqual(Utils.sanitizeId(`${"A".repeat(45)}1`), Utils.sanitizeId(`${"A".repeat(45)}2`));
  assert.equal(Utils.sanitizeFilename("CON"), "_CON");

  Actions.setMorphField("diffCounts", null);
  assert.equal(typeof Store.caseState.morphology.diffCounts, "object");
  Actions.setManualField("bfDiff", null);
  assert.equal(typeof Store.caseState.manual.bfDiff, "object");
  Actions.setPatientField("populationProfile", "pregnancy_3rd");
  Actions.setPatientField("populationProfile", "invalid_profile");
  assert.equal(Store.caseState.patient.populationProfile, "pregnancy_3rd");
  Actions.setSpecimenField("unlabeled", "false");
  assert.equal(Store.caseState.specimen.unlabeled, false);

  Actions.clearDiffCounts();
  Actions.incrementDiffCell("segs");
  Actions.setDiffCount("segs", "50");
  assert.equal(Actions.undoLastDiffCount(), null);
  assert.equal(Store.caseState.morphology.diffCounts.segs, "50");

  assert.throws(() => Actions.importCasePayload({ app: "", caseState: {} }), /Unsupported workbench/);
  assert.throws(() => Actions.importCasePayload({ app: false, caseState: {} }), /Unsupported workbench/);

  const noLsSandbox = { window: {}, document: { getElementById: () => null, querySelectorAll: () => [] }, structuredClone, console: { warn: () => {} } };
  noLsSandbox.window = noLsSandbox;
  vm.createContext(noLsSandbox);
  vm.runInContext(fs.readFileSync(path.join(hemeDir, "reference_library/library_bundle.js"), "utf8"), noLsSandbox);
  vm.runInContext(fs.readFileSync(path.join(hemeDir, "js/config.js"), "utf8"), noLsSandbox);
  vm.runInContext(fs.readFileSync(path.join(hemeDir, "js/clinical-engine.js"), "utf8"), noLsSandbox);
  vm.runInContext(fs.readFileSync(path.join(hemeDir, "js/storage.js"), "utf8"), noLsSandbox);
  assert.equal(noLsSandbox.Heme.Storage.saveSettings({ critHbLow: 70 }), false);
  assert.equal(noLsSandbox.Heme.Storage.clearAllCache(), false);

  const savedVerBefore = mem.get("heme_library_version_v1") || "";
  const origSaveLib = Storage.saveLibrary;
  Storage.saveLibrary = () => false;
  try {
    assert.equal(Actions.applyExternalLibrary([], "v_quota_fail", { forceReplace: false }), false);
  } finally {
    Storage.saveLibrary = origSaveLib;
  }
  assert.equal(mem.get("heme_library_version_v1") || "", savedVerBefore);
  assert.doesNotThrow(() => Storage.buildWorksheetCsv(Store.caseState, {}));
  assert.doesNotThrow(() => Storage.buildClinicalSummaryText(Store.caseState, {}));
});



