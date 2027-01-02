import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const microDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const storeMem = new Map();
const sandbox = {
  window: {},
  document: { getElementById: () => null, querySelectorAll: () => [] },
  localStorage: {
    getItem: (k) => (storeMem.has(k) ? storeMem.get(k) : null),
    setItem: (k, v) => { storeMem.set(k, String(v)); },
    removeItem: (k) => { storeMem.delete(k); },
  },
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
vm.runInContext(fs.readFileSync(path.join(microDir, "js/store.js"), "utf8"), sandbox);

const { Config, Storage, Store, Actions } = sandbox.Micro;

test("bundled CLSI library loads all 7 tables cleanly", () => {
  const res = Storage.loadBundledLibrary();
  assert.equal(res.failedCount, 0);
  assert.equal(res.tables.length, 7);
  const codes = [...res.tables.map(t => t.table)].sort();
  assert.deepEqual(codes, ["2A-1", "2B-1", "2C", "2D", "2E", "2G", "2H-1"]);
});

test("CLSI CSV export and re-import round-trip preserves breakpoints", () => {
  const tbl = Storage.loadBundledLibrary().tables.find(t => t.table === "2A-1");
  const csv = Storage.exportTableToCsv(tbl);
  const { table, errors } = Storage.parseImportedTableCsv(csv, "2A-1.csv");
  assert.equal(errors.length, 0);
  assert.equal(table.rows.length, tbl.rows.length);
  assert.equal(table.rows.find(r => r.code === "TZP").micIType, "SDD");
  assert.equal(table.rows.find(r => r.code === "COL").micIType, "I_R_ONLY");
});

test("settings normalize, diff, and persist in localStorage", () => {
  const def = Config.buildDefaultSettings();
  const custom = Storage.normalizeSettings({ cascadeReporting: false, esblOverridePolicy: "revised_bp_comment" });
  assert.equal(Storage.areSettingsEqual(def, custom), false);
  const diff = Storage.describeSettingsDiff(def, custom);
  assert.ok(diff.includes("Cascade Reporting"));
  assert.ok(diff.includes("ESBL Override Policy"));
  Storage.saveSettings(custom);
  assert.deepEqual(Storage.loadSettings(), custom);
});

test("case JSON export and import round-trip preserves isolates, AST, and MDRO", () => {
  Actions.clearCase();
  Actions.setPatientField("name", "Patel, Arjun");
  Actions.setPatientField("accession", "M27-001");
  Actions.setSpecimenField("source", "urine_midstream");
  Actions.setIsolateField("confirmedOrganismId", "e_coli");
  Actions.setAstResult("CRO", "14");
  Actions.setMdroField("esblAmpc", "mastD", "21");
  const payload = Storage.buildCaseExportPayload(Store.caseState, Store.settings);

  Actions.clearCase();
  assert.equal(Store.caseState.patient.name, "");
  Actions.importCasePayload(payload);
  assert.equal(Store.caseState.patient.name, "Patel, Arjun");
  assert.equal(Store.caseState.specimen.source, "urine_midstream");
  assert.equal(Actions.getActiveIsolate().ast.results.CRO, "14");
  assert.equal(Actions.getActiveIsolate().mdro.esblAmpc.mastD, "21");
});

test("isolate numbering is monotonic and never duplicates after removing Isolate 1", () => {
  Actions.clearCase();
  assert.equal(Store.caseState.isolates[0].label, "Isolate 1");
  const iso1Id = Store.caseState.isolates[0].id;
  const iso2 = Actions.addIsolate();
  assert.equal(iso2.label, "Isolate 2");
  assert.equal(Actions.removeIsolate(iso1Id), true);
  assert.deepEqual([...Store.caseState.isolates.map(i => i.label)], ["Isolate 2"]);
  const iso3 = Actions.addIsolate();
  assert.equal(iso3.label, "Isolate 3");
  assert.deepEqual([...Store.caseState.isolates.map(i => i.label)], ["Isolate 2", "Isolate 3"]);

  // Manual rename jumps next number past highest numeric label
  Actions.setIsolateField("label", "Isolate 6");
  const iso7 = Actions.addIsolate();
  assert.equal(iso7.label, "Isolate 7");
});

test("Etest defaults to agar media and HLAR method switch clears stale value", () => {
  Actions.clearCase();
  Actions.setIsolateField("confirmedOrganismId", "e_coli");
  Actions.setAstField("method", "Etest");
  assert.equal(Actions.getActiveIsolate().ast.media, "MHA");
  Actions.setIsolateField("confirmedOrganismId", "s_pneumoniae");
  assert.equal(Actions.getActiveIsolate().ast.media, "BMHA");
  Actions.setAstField("method", "BMD");
  assert.equal(Actions.getActiveIsolate().ast.media, "LHB");

  Actions.setMdroField("vreHlar", "hlarGenVal", "14");
  Actions.setMdroField("vreHlar", "hlarGenMethod", "BHI");
  assert.equal(Actions.getActiveIsolate().mdro.vreHlar.hlarGenVal, "");
});

test("importCasePayload deduplicates isolate IDs and restores monotonic nextIsolateNumber", () => {
  Actions.clearCase();
  Actions.importCasePayload({
    caseState: {
      patient: { name: "Test" },
      specimen: {},
      isolates: [
        { id: "dup_id", label: "Isolate 2", idMethod: "Legacy Bogus" },
        { id: "dup_id", label: "Isolate 4", idMethod: "MALDI-TOF" },
      ],
      activeIsolateId: "missing",
    },
  });
  const ids = Store.caseState.isolates.map(i => i.id);
  assert.equal(new Set(ids).size, 2);
  assert.equal(Store.caseState.isolates[0].idMethod, "Manual Phenotypic");
  assert.equal(Store.caseState.isolates[1].idMethod, "MALDI-TOF");
  assert.equal(Store.caseState.activeIsolateId, ids[0]);
  const added = Actions.addIsolate();
  assert.equal(added.label, "Isolate 5");
});
