import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const tmDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function createStorageSandbox() {
  const backing = new Map();
  const localStorage = {
    getItem: (k) => (backing.has(k) ? backing.get(k) : null),
    setItem: (k, v) => { backing.set(String(k), String(v)); },
    removeItem: (k) => { backing.delete(String(k)); },
    clear: () => { backing.clear(); },
  };
  const sandbox = {
    window: {},
    document: { getElementById: () => null, querySelectorAll: () => [] },
    localStorage,
    crypto: globalThis.crypto,
    console,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(tmDir, "js/config.js"), "utf8"), sandbox);
  vm.runInContext(fs.readFileSync(path.join(tmDir, "js/clinical-engine.js"), "utf8"), sandbox);
  vm.runInContext(fs.readFileSync(path.join(tmDir, "js/storage.js"), "utf8"), sandbox);
  return { Storage: sandbox.TM.Storage, Config: sandbox.TM.Config, localStorage };
}

test("loadLibrary filters invalid entries and persists cleaned array", () => {
  const { Storage, Config, localStorage } = createStorageSandbox();
  const validLot = {
    id: "lot_ok",
    name: "0.8% Screen - Test",
    type: "Screen",
    concentration: "0.8%",
    lotNumber: "TEST01",
    expDate: "2027-01-01",
    antigens: ["D", "K"],
    cells: [{ cellId: "1", rh: "R1R1", donor: "D1", antigens: { D: "+", K: "0" } }],
  };
  const raw = [
    validLot,
    null,
    123,
    {},
    { id: "empty", lotNumber: "EMP", cells: [] },
    { id: "strcells", lotNumber: "STR", cells: ["bad"] },
    { id: "arrcells", lotNumber: "ARR", cells: [[1, 2]] },
  ];
  localStorage.setItem(Config.STORAGE_KEYS.LIBRARY, JSON.stringify(raw));

  const loaded = Storage.loadLibrary();
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].lotNumber, "TEST01");

  const persisted = JSON.parse(localStorage.getItem(Config.STORAGE_KEYS.LIBRARY));
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].lotNumber, "TEST01");
});

test("normalizeLotRecord drops array and primitive entries inside cells", () => {
  const { Storage } = createStorageSandbox();
  const norm = Storage.normalizeLotRecord({
    name: "Mixed Cells",
    lotNumber: "MIX1",
    antigens: ["D"],
    cells: [
      null,
      "bad",
      [1, 2],
      { cellId: "1", rh: "R1R1", donor: "D1", antigens: { D: "+" } },
    ],
  });
  assert.equal(norm.cells.length, 1);
  assert.equal(norm.cells[0].cellId, "1");
});

test("parseImportedLotFile JSON rejects invalid cell shapes and filters valid ones", () => {
  const { Storage } = createStorageSandbox();

  assert.throws(() => Storage.parseImportedLotFile("[]", "bad.json"), /cells array/i);
  assert.throws(() => Storage.parseImportedLotFile("null", "bad.json"), /cells array/i);
  assert.throws(() => Storage.parseImportedLotFile(JSON.stringify({ cells: [] }), "empty.json"), /at least one valid cell/i);
  assert.throws(() => Storage.parseImportedLotFile(JSON.stringify({ cells: [null, []] }), "invalid.json"), /at least one valid cell/i);

  const okJson = JSON.stringify({
    name: "JSON Panel",
    type: "Panel",
    concentration: "0.8%",
    lotNumber: "JP01",
    cells: [
      null,
      [1, 2],
      { cellId: "1", rh: "R1R1", donor: "D1", antigens: { D: "+", K: "0" } },
    ],
  });
  const parsed = Storage.parseImportedLotFile(okJson, "jp.json");
  assert.equal(parsed.lot.cells.length, 1);
  assert.equal(parsed.lot.cells[0].cellId, "1");
  assert.deepEqual([...parsed.lot.antigens], ["D", "K"]);
  assert.equal(parsed.errors.length, 0);
});

test("parseImportedLotFile CSV handles trailing blank columns and flags true mismatches", () => {
  const { Storage } = createStorageSandbox();
  const meta = [
    "# Name,CSV Test Lot",
    "# Type,Panel",
    "# Concentration,0.8%",
    "# Lot,CT01",
    "# Exp,2027-06-30",
  ].join("\n");

  const bothTrailingBlank = `${meta}\nCell,Rh-hr,Donor,D,K,\n1,R1R1,D1,+,0,\n2,rr,D2,0,+,\n`;
  const r1 = Storage.parseImportedLotFile(bothTrailingBlank, "both.csv");
  assert.equal(r1.errors.length, 0);
  assert.equal(r1.lot.cells.length, 2);

  const headerTrailingOnly = `${meta}\nCell,Rh-hr,Donor,D,K,\n1,R1R1,D1,+,0\n`;
  const r2 = Storage.parseImportedLotFile(headerTrailingOnly, "hdr.csv");
  assert.equal(r2.errors.length, 0);
  assert.equal(r2.lot.cells[0].antigens.K, "0");

  const missingFinalAntigenVal = `${meta}\nCell,Rh-hr,Donor,D,K\n1,R1R1,D1,+,\n`;
  const r3 = Storage.parseImportedLotFile(missingFinalAntigenVal, "missing_val.csv");
  assert.equal(r3.errors.length, 0);
  assert.equal(r3.lot.cells[0].antigens.K, "/");

  const extraNonEmptyCol = `${meta}\nCell,Rh-hr,Donor,D,K\n1,R1R1,D1,+,0,EXTRA\n`;
  const r4 = Storage.parseImportedLotFile(extraNonEmptyCol, "extra.csv");
  assert.ok(r4.errors.length > 0);
  assert.match(r4.errors[0].message, /6 column\(s\), expected 5/);

  const missingCol = `${meta}\nCell,Rh-hr,Donor,D,K\n1,R1R1,D1,+\n`;
  const r5 = Storage.parseImportedLotFile(missingCol, "short.csv");
  assert.ok(r5.errors.length > 0);
  assert.match(r5.errors[0].message, /4 column\(s\), expected 5/);
});

test("importCasePayload normalizes missing/invalid fields and remaps unsafe donor IDs", () => {
  const backing = new Map();
  const sandbox = {
    window: {},
    document: { getElementById: () => null, querySelectorAll: () => [] },
    localStorage: {
      getItem: (k) => (backing.has(k) ? backing.get(k) : null),
      setItem: (k, v) => { backing.set(String(k), String(v)); },
      removeItem: (k) => { backing.delete(String(k)); },
      clear: () => { backing.clear(); },
    },
    structuredClone: globalThis.structuredClone,
    crypto: globalThis.crypto,
    console,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(tmDir, "js/config.js"), "utf8"), sandbox);
  vm.runInContext(fs.readFileSync(path.join(tmDir, "js/clinical-engine.js"), "utf8"), sandbox);
  vm.runInContext(fs.readFileSync(path.join(tmDir, "js/storage.js"), "utf8"), sandbox);
  vm.runInContext(fs.readFileSync(path.join(tmDir, "js/store.js"), "utf8"), sandbox);
  const toasts = [];
  sandbox.TM.UI = {
    renderAll: () => {},
    showToast: (msg, type) => toasts.push({ msg, type }),
    openConfirm: () => {},
  };

  sandbox.TM.Actions.importCasePayload({
    caseState: {
      patient: { name: "Test Pt", specimenType: "invalid_type", aboRh: "Z Pos" },
      aboRhTyping: { forward: "corrupted" },
      screenMethod: "BOGUS",
      panelMethod: "BOGUS",
      crossmatch: { method: "BOGUS" },
      dat: null,
      donorUnits: [{ id: "bad donor/id!", unitNumber: "W1234", aboRh: "A Pos", reactions: { AHG: "0" } }],
      phenotyping: {
        K: {
          method: "BOGUS",
          donors: { "bad donor/id!": { result: "0", cc: "2+" } },
        },
      },
    },
  });

  const cs = sandbox.TM.Store.caseState;
  assert.equal(cs.patient.specimenType, "adult");
  assert.equal("aboRh" in cs.patient, false);
  assert.equal(cs.screenMethod, "GEL IAT");
  assert.equal(cs.panelMethod, "GEL IAT");
  assert.equal(cs.crossmatch.method, "LISS");
  assert.equal(cs.aboRhTyping.forward.antiA, "");
  assert.equal(cs.dat.poly.imm, "");
  assert.equal(cs.donorUnits.length, 1);
  const safeDonorId = cs.donorUnits[0].id;
  assert.notEqual(safeDonorId, "bad donor/id!");
  assert.equal(cs.phenotyping.K.method, "IS");
  assert.deepEqual({ ...cs.phenotyping.K.donors[safeDonorId] }, { result: "0", cc: "2+" });
  assert.equal(toasts.length, 1);
});

test("parseImportedLotFile rejects duplicate antigen headers case-sensitively and preserves first column", () => {
  const { Storage } = createStorageSandbox();
  const csvDup = [
    "# Name,Dup Test",
    "# Type,Panel",
    "# Concentration,0.8%",
    "# Lot,DT01",
    "# Exp,2099-01-01",
    "Cell,Rh-hr,Donor,K,k,K",
    "1,R1R1,D1,+,+,0",
  ].join("\n");
  const parsedDup = Storage.parseImportedLotFile(csvDup, "dup.csv");
  assert.ok(parsedDup.errors.some(e => /Duplicate antigen column "K"/i.test(e.message)));
  assert.deepEqual([...parsedDup.lot.antigens], ["K", "k"]);
  assert.equal(parsedDup.lot.cells[0].antigens.K, "+");
  assert.equal(parsedDup.lot.cells[0].antigens.k, "+");

  const jsonDup = JSON.stringify({
    name: "Dup JSON",
    type: "Panel",
    concentration: "0.8%",
    lotNumber: "DJ01",
    antigens: ["K", "k", "K"],
    cells: [{ cellId: "1", rh: "R1R1", donor: "D1", antigens: { K: "+", k: "+" } }],
  });
  const parsedJson = Storage.parseImportedLotFile(jsonDup, "dup.json");
  assert.ok(parsedJson.errors.some(e => /Duplicate antigen column "K"/i.test(e.message)));
});

test("Store guards lot-reaction binding integrity and normalizes donor aboRh on import", () => {
  const backing = new Map();
  const sandbox = {
    window: {},
    document: { getElementById: () => null, querySelectorAll: () => [] },
    localStorage: {
      getItem: (k) => (backing.has(k) ? backing.get(k) : null),
      setItem: (k, v) => { backing.set(String(k), String(v)); },
      removeItem: (k) => { backing.delete(String(k)); },
      clear: () => { backing.clear(); },
    },
    structuredClone: globalThis.structuredClone,
    crypto: globalThis.crypto,
    console,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(tmDir, "js/config.js"), "utf8"), sandbox);
  vm.runInContext(fs.readFileSync(path.join(tmDir, "js/clinical-engine.js"), "utf8"), sandbox);
  vm.runInContext(fs.readFileSync(path.join(tmDir, "js/storage.js"), "utf8"), sandbox);
  vm.runInContext(fs.readFileSync(path.join(tmDir, "js/store.js"), "utf8"), sandbox);
  sandbox.TM.UI = { renderAll: () => {}, showToast: () => {}, openConfirm: () => {} };
  const { Store, Actions } = sandbox.TM;

  Store.library = [
    { id: "p08_a", name: "P08 A", type: "Panel", concentration: "0.8%", lotNumber: "8PA1", expDate: "2099-01-01", antigens: ["K"], cells: [{ cellId: "1", rh: "R1R1", donor: "D1", antigens: { K: "+" } }] },
    { id: "p08_b", name: "P08 B", type: "Panel", concentration: "0.8%", lotNumber: "8PA2", expDate: "2099-01-01", antigens: ["K"], cells: [{ cellId: "1", rh: "rr", donor: "D2", antigens: { K: "0" } }] },
    { id: "p35", name: "P35", type: "Panel", concentration: "3-5%", lotNumber: "3PA1", expDate: "2099-01-01", antigens: ["K"], cells: [{ cellId: "1", rh: "rr", donor: "D3", antigens: { K: "0" } }] },
  ];
  Actions.clearCase();
  assert.equal(Actions.setPanelLot("p08_a"), true);
  assert.equal(Actions.setPanelLot("p35"), false);
  assert.equal(Store.caseState.panelLotId, "p08_a");

  Actions.setReactionValue("panel", "cell", "1", "GEL", "2+");
  Store.libraryUi.editingLotId = "p08_a";
  Actions.saveEditedLot({ ...structuredClone(Store.library[0]), concentration: "3-5%" });
  assert.equal(Store.caseState.panelLotId, "");
  assert.ok(Store.caseState.missingLotNotices.panel);
  assert.equal(Store.caseState.panelReactions["1"].GEL, "2+");

  Actions.importCasePayload({
    caseState: {
      patient: { name: "Imp" },
      panelMethod: "UNKNOWN",
      panelLotId: "p35",
      panelReactions: { "1": { GEL: "2+" } },
      donorUnits: [{ id: "u1", unitNumber: "W1", aboRh: "O", reactions: { AHG: "0" } }],
    },
  });
  assert.equal(Store.caseState.panelLotId, "");
  assert.ok(Store.caseState.missingLotNotices.panel);
  assert.equal(Store.caseState.donorUnits[0].aboRh, "");
});
