(function (Micro) {
  "use strict";

  const { $, $$, isPlainObj, Config, Utils, Storage, Store, Actions, UI } = Micro;

  const confirmDanger = (title, msg, confirmText, onProceed, onCancel = null) =>
    UI.openConfirm(title, msg, onProceed, { confirmText, confirmClass: "btn-danger", onCancel });
  const confirmIf = (cond, title, msg, confirmText, onProceed, onCancel = null) =>
    cond ? confirmDanger(title, msg, confirmText, onProceed, onCancel) : onProceed();

  const syncDirty = () => {
    Store.settingsUi.dirty = !Storage.areSettingsEqual(Store.settings, Store.settingsUi.draft);
  };

  const bindFileReader = (el, onLoad) => el?.addEventListener("change", e => {
    const f = e.target.files[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => onLoad(String(r.result || ""), f.name);
    r.onerror = () => UI.showToast(`Failed to read file "${f.name}".`, "err");
    r.readAsText(f);
    e.target.value = "";
  });

  function importCaseJsonText(text) {
    try {
      const parsed = JSON.parse(text);
      if (!isPlainObj(parsed?.caseState) || !isPlainObj(parsed.caseState.patient)) {
        throw new Error("Invalid case JSON format.");
      }
      const run = () => {
        Actions.importCasePayload(parsed);
        if (Store.ui.activeTab === "settings") UI.switchTab("culture");
        else UI.renderAll(true);
        UI.showToast(`Imported case: ${parsed.caseState.patient.name || parsed.caseState.patient.accession || "Unnamed"}`, "ok");
      };
      confirmIf(
        Actions.hasUnsavedCaseData(),
        "Replace Current Case With Imported JSON?",
        "Importing this case JSON will replace all current patient, specimen, culture, isolate ID, AST, and MDRO data.",
        "Replace & Import",
        run,
      );
    } catch (err) {
      UI.showToast(`Case import failed: ${err.message}`, "err");
    }
  }

  function applyBind(el) {
    const spec = el.dataset.bind;
    if (!spec) return;
    const parts = spec.split(":");
    const kind = parts[0];
    const val = el.type === "checkbox" ? el.checked : el.value;

    if (kind === "pt") Actions.setPatientField(parts[1], val);
    else if (kind === "ptBool") Actions.setPatientField(parts[1], Boolean(val));
    else if (kind === "sp") Actions.setSpecimenField(parts[1], val);
    else if (kind === "spBool") Actions.setSpecimenField(parts[1], Boolean(val));
    else if (kind === "ds") Actions.setDirectSmearField(parts[1], val);
    else if (kind === "dsBool") Actions.setDirectSmearField(parts[1], Boolean(val));
    else if (kind === "plate") Actions.updatePlateField(parts[1], parts[2], val);
    else if (kind === "iso" && parts[1] === "confirmedOrganismId") {
      const iso = Actions.getActiveIsolate();
      const prevOrg = Config.ORGANISM_MAP[iso?.confirmedOrganismId];
      const nextOrg = Config.ORGANISM_MAP[val];
      const hasAst = Object.keys(iso?.ast?.results || {}).length > 0;
      if (iso && hasAst && prevOrg?.clsiTable !== nextOrg?.clsiTable) {
        confirmDanger(
          "Change Organism & Clear Incompatible AST Results?",
          "Changing confirmed organism to a different CLSI breakpoint table clears previously entered AST values so results cannot be orphaned or misbound.",
          "Change & Clear AST",
          () => {
            Actions.setIsolateField("confirmedOrganismId", val);
            UI.render({ syncActive: true });
            UI.showToast("Updated confirmed organism and cleared incompatible AST values.", "info");
          },
          () => { UI.render({ syncActive: true }); },
        );
        return;
      }
      Actions.setIsolateField(parts[1], val);
    } else if (kind === "iso") Actions.setIsolateField(parts[1], val);
    else if (kind === "isoBool") Actions.setIsolateField(parts[1], Boolean(val));
    else if (kind === "workup") Actions.setIsolateSubField("idWorkup", parts[1], val);
    else if (kind === "workupBool") Actions.setIsolateSubField("idWorkup", parts[1], Boolean(val));
    else if (kind === "spot") Actions.setIsolateSubField("spot", parts[1], val);
    else if (kind === "bench") Actions.setIsolateSubField("bench", parts[1], val);
    else if (kind === "benchBool") Actions.setIsolateSubField("bench", parts[1], Boolean(val));
    else if (kind === "ast" && parts[1] === "method") {
      const iso = Actions.getActiveIsolate();
      const prevMethod = iso?.ast?.method || "KB";
      const hasAst = Object.keys(iso?.ast?.results || {}).length > 0;
      if (iso && hasAst && (prevMethod === "KB") !== (val === "KB")) {
        confirmDanger(
          "Switch AST Method & Clear Entered Values?",
          "Switching between disk diffusion (mm) and MIC (µg/mL) changes measurement units. Clear entered AST values so zones are not reinterpreted as MICs (or MICs as zones)?",
          "Switch & Clear AST",
          () => {
            Actions.setAstField("method", val);
            UI.render({ syncActive: true });
            UI.showToast(`Switched AST method to ${Config.AST_METHODS[val]?.label || val} and cleared prior values.`, "info");
          },
          () => { UI.render({ syncActive: true }); },
        );
        return;
      }
      Actions.setAstField(parts[1], val);
    } else if (kind === "ast") Actions.setAstField(parts[1], val);
    else if (kind === "qc") Actions.setAstQcField(parts[1], val);
    else if (kind === "mdro") Actions.setMdroField(parts[1], parts[2], val);
    else if (kind === "mdroBool") Actions.setMdroField(parts[1], parts[2], Boolean(val));
    else if (kind === "set") { Store.settingsUi.draft[parts[1]] = val; syncDirty(); }
    else if (kind === "setBool") { Store.settingsUi.draft[parts[1]] = Boolean(val); syncDirty(); }
    else if (kind === "lib") Store.libraryUi[parts[1]] = val;
    UI.render();
  }

  const ACT = {
    jumpPatient: () => UI.jumpToPatientDemographics(),
    toggleStickyVal: () => UI.setStickyValidationExpanded(!Store.ui.stickyValidationOpen),
    toggleVal: () => { Store.ui.validationOpen = !Store.ui.validationOpen; UI.render(); },
    goTab: (el) => UI.switchTab(el.dataset.tab),
    importCase: () => $("fileImportCase")?.click(),
    exportJson: () => {
      Storage.exportCaseJson(Store.caseState, Store.settings);
      Store.ui.caseExported = true;
      UI.showToast("Exported microbiology case to JSON.", "ok");
    },
    exportCsv: () => {
      Storage.exportWorksheetCsv(Store.caseState, Actions.getEvaluation());
      UI.showToast("Exported microbiology AST worksheet to CSV.", "ok");
    },
    print: () => {
      Store.ui.printTimestamp = new Date().toLocaleString();
      UI.renderAll(true);
      window.print();
    },
    clearCase: () => {
      if (!Actions.hasUnsavedCaseData()) { UI.showToast("Case is already empty.", "info"); return; }
      confirmDanger("Clear Current Case?", "Clear all patient, specimen, culture, isolate ID, AST, and MDRO entries?", "Clear Case", () => {
        Actions.clearCase();
        UI.renderAll(true);
        UI.showToast("Case cleared.", "info");
      });
    },
    toggleGross: (el) => { Actions.toggleGrossFinding(el.dataset.code); UI.render(); },
    applyMediaPreset: () => {
      const count = Actions.applySiteMediaPreset();
      UI.render();
      UI.showToast(`Loaded ${count} default plate(s) for this specimen source.`, "ok");
    },
    addPlate: () => { Actions.addPlate("BAP/CO2"); UI.render(); },
    removePlate: (el) => { Actions.removePlate(el.dataset.id); UI.render(); },
    selectIsolate: (el) => { Actions.setActiveIsolate(el.dataset.id); UI.render({ syncActive: true }); },
    addIsolate: () => { const iso = Actions.addIsolate(); UI.render({ syncActive: true }); UI.showToast(`Added ${iso.label}.`, "ok"); },
    removeIsolate: () => {
      const iso = Actions.getActiveIsolate();
      if (!iso) return;
      confirmDanger("Remove Active Isolate?", `Remove ${iso.label} and all of its ID, AST, and MDRO data?`, "Remove Isolate", () => {
        Actions.removeIsolate(iso.id);
        UI.render({ syncActive: true });
        UI.showToast(`Removed ${iso.label}.`, "info");
      });
    },
    confirmOrg: (el) => {
      const iso = Actions.getActiveIsolate();
      const prevOrg = Config.ORGANISM_MAP[iso?.confirmedOrganismId];
      const nextOrg = Config.ORGANISM_MAP[el.dataset.id];
      const hasAst = Object.keys(iso?.ast?.results || {}).length > 0;
      confirmIf(
        Boolean(iso && hasAst && prevOrg?.clsiTable !== nextOrg?.clsiTable),
        "Change Organism & Clear Incompatible AST Results?",
        "Confirming an organism from a different CLSI breakpoint table clears previously entered AST values so results cannot be orphaned or misbound.",
        "Confirm & Clear AST",
        () => {
          Actions.setIsolateField("confirmedOrganismId", el.dataset.id);
          UI.render({ syncActive: true });
          UI.showToast(`Confirmed isolate as ${nextOrg?.name || el.dataset.id}.`, "ok");
        },
      );
    },
    clearAst: () => {
      confirmDanger("Clear AST Results?", "Clear all entered AST values for the active isolate?", "Clear AST", () => {
        Actions.clearAstResults();
        UI.render({ syncActive: true });
        UI.showToast("Cleared AST results.", "info");
      });
    },
    quickAst: (el) => {
      const code = Store.ui.activeAstTarget;
      const inputs = $$(".ast-table input[data-ast-code]");
      const idx = inputs.findIndex(n => n.dataset.astCode === code);
      if (!code || idx < 0) { UI.showToast("Click an AST input field first.", "info"); return; }
      Actions.setAstResult(code, el.dataset.val);
      const next = inputs[idx + 1] || inputs[idx];
      Store.ui.activeAstTarget = next ? next.dataset.astCode : code;
      UI.render({ syncActive: true });
      if (next) next.focus();
    },
    clearMdro: (el) => { Actions.clearMdroPanel(el.dataset.panel); UI.render(); UI.showToast("Cleared confirmatory panel.", "info"); },
    toggleCarba5: (el) => { Actions.toggleCarba5Band(el.dataset.band); UI.render(); },
    saveSettings: () => {
      const saved = Actions.saveSettingsDraft();
      UI.renderAll(true);
      UI.showToast(saved ? "Saved clinical reporting settings." : "Settings updated in memory (localStorage unavailable).", saved ? "ok" : "warn");
    },
    discardSettings: () => { Actions.discardSettingsDraft(); UI.render(); UI.showToast("Discarded unsaved changes.", "info"); },
    resetSettings: () => {
      Actions.resetSettingsDefaults();
      UI.render();
      UI.showToast(
        Store.settingsUi.dirty ? "Loaded CLSI default settings (click Save to persist)." : "Already at CLSI default settings.",
        "info",
      );
    },
    sortLib: (el) => {
      const k = el.dataset.key;
      if (Store.libraryUi.sort.key === k) Store.libraryUi.sort.dir = Store.libraryUi.sort.dir === "asc" ? "desc" : "asc";
      else { Store.libraryUi.sort.key = k; Store.libraryUi.sort.dir = "asc"; }
      UI.render();
    },
    toggleLibRow: (el, e) => {
      if (e.target.closest("button")) return;
      const id = el.dataset.id;
      const set = Store.libraryUi.expandedIds;
      if (set.has(id)) set.delete(id); else set.add(id);
      UI.render();
    },
    exportLibCsv: (el) => {
      const tbl = Store.library.find(t => t.id === el.dataset.id);
      if (!tbl) return;
      Utils.downloadFile(`${Utils.sanitizeFilename(tbl.table, "clsi_table")}.csv`, Storage.exportTableToCsv(tbl), "text/csv;charset=utf-8");
      UI.showToast(`Exported CLSI Table ${tbl.table}.`, "ok");
    },
    importLib: () => $("fileImportTable")?.click(),
    reloadLib: async () => {
      const res = await Storage.loadExternalLibrary();
      if (res.tables.length > 0) {
        Actions.applyExternalLibrary(res.tables, res.version, { forceReplace: true });
        UI.renderAll(true);
        UI.showToast(`Reloaded ${res.tables.length} CLSI tables from clsi_library/.`, "ok");
      } else {
        UI.showToast("No CLSI CSV tables found to reload.", "warn");
      }
    },
    clearCache: () => {
      confirmDanger(
        "Clear Browser Cache & Reload Library?",
        "This erases saved settings and breakpoint edits from localStorage and reloads all CSV tables fresh from clsi_library/.",
        "Clear Cache",
        async () => {
          Storage.clearAllStorage();
          Store.settings = Config.buildDefaultSettings();
          Store.settingsUi.draft = Utils.deepClone(Store.settings);
          Store.settingsUi.dirty = false;
          Store.library = [];
          const res = await Storage.loadExternalLibrary();
          if (res.tables.length > 0) Actions.applyExternalLibrary(res.tables, res.version, { forceReplace: true });
          UI.renderAll(true);
          UI.showToast("Cleared cache and reloaded CLSI library.", "ok");
        },
      );
    },
  };

  function bindGlobalEvents() {
    const menuBtn = $("workbenchMenuBtn");
    const drawer = $("workbenchDrawer");
    const drawerBackdrop = $("workbenchDrawerBackdrop");
    const drawerCloseBtn = $("workbenchDrawerCloseBtn");
    const isWorkbenchDrawerOpen = () => Boolean(drawer?.classList.contains("open"));
    const setWorkbenchDrawerOpen = (open, { restoreFocus = false } = {}) => {
      if (!menuBtn || !drawer || !drawerBackdrop) return;
      const next = Boolean(open);
      drawer.classList.toggle("open", next);
      drawerBackdrop.classList.toggle("open", next);
      drawer.setAttribute("aria-hidden", String(!next));
      drawerBackdrop.setAttribute("aria-hidden", String(!next));
      drawer.inert = !next;
      menuBtn.setAttribute("aria-expanded", String(next));
      document.body.classList.toggle("drawer-open", next);
      if (next) {
        drawer.getBoundingClientRect();
        drawerCloseBtn?.focus({ preventScroll: true });
      } else if (restoreFocus) menuBtn.focus({ preventScroll: true });
    };
    menuBtn?.addEventListener("click", () => setWorkbenchDrawerOpen(!isWorkbenchDrawerOpen()));
    drawerCloseBtn?.addEventListener("click", () => setWorkbenchDrawerOpen(false, { restoreFocus: true }));
    drawerBackdrop?.addEventListener("click", () => setWorkbenchDrawerOpen(false, { restoreFocus: true }));
    drawer?.addEventListener("click", (e) => {
      const currentLink = e.target.closest('a[aria-current="page"]');
      if (currentLink) {
        e.preventDefault();
        setWorkbenchDrawerOpen(false, { restoreFocus: true });
      }
    });

    document.addEventListener("click", (e) => {
      const closeBtn = e.target.closest("[data-close-modal]");
      if (closeBtn) { UI.cancelModal(closeBtn.dataset.closeModal); return; }

      const valRow = e.target.closest("[data-val-idx]");
      if (valRow) {
        const idx = Number(valRow.dataset.valIdx);
        const iss = Store.ui.renderedValidationIssues[idx];
        if (iss) UI.jumpToValidationIssue(iss);
        return;
      }

      const navBtn = e.target.closest(".nav-tab[data-tab]");
      if (navBtn) { UI.switchTab(navBtn.dataset.tab); return; }

      const actEl = e.target.closest("[data-act]");
      if (actEl && ACT[actEl.dataset.act]) {
        ACT[actEl.dataset.act](actEl, e);
      }
    });

    document.addEventListener("change", (e) => {
      const el = e.target;
      if (el.dataset?.astCode) {
        Actions.setAstResult(el.dataset.astCode, el.value);
        UI.render();
        return;
      }
      if (el.dataset?.bind) applyBind(el);
    });

    document.addEventListener("input", (e) => {
      const el = e.target;
      if (el.dataset?.astCode) {
        Actions.setAstResult(el.dataset.astCode, el.value);
        UI.render();
        return;
      }
      if (el.dataset?.bind && (el.type === "text" || el.type === "search" || el.type === "number")) {
        applyBind(el);
      }
    });

    document.addEventListener("focusin", (e) => {
      if (e.target?.dataset?.astCode) {
        Store.ui.activeAstTarget = e.target.dataset.astCode;
      }
    });

    document.addEventListener("keydown", (e) => {
      const el = e.target;
      if (e.key === "Escape") {
        if ($("confirmModal")?.classList.contains("open")) UI.cancelModal("confirmModal");
        else if (isWorkbenchDrawerOpen()) {
          e.preventDefault();
          setWorkbenchDrawerOpen(false, { restoreFocus: true });
        }
        return;
      }
      if ((e.key === "Enter" || e.key === " ") && el?.getAttribute?.("role") === "button" && (el.dataset?.act || el.dataset?.valIdx !== undefined)) {
        e.preventDefault();
        el.click();
        return;
      }
      if (el?.dataset?.astCode && ["Enter", "ArrowDown", "ArrowUp"].includes(e.key)) {
        e.preventDefault();
        const inputs = $$(".ast-table input[data-ast-code]");
        const idx = inputs.indexOf(el);
        const nextIdx = e.key === "ArrowUp" ? idx - 1 : idx + 1;
        if (inputs[nextIdx]) {
          Store.ui.activeAstTarget = inputs[nextIdx].dataset.astCode;
          inputs[nextIdx].focus();
          inputs[nextIdx].select?.();
        }
      }
    });

    $("btnConfirmProceed")?.addEventListener("click", () => {
      const fn = Store.ui.confirmCallback;
      UI.closeModal("confirmModal");
      fn?.();
    });
    $("btnConfirmCancel")?.addEventListener("click", () => {
      UI.cancelModal("confirmModal");
    });

    bindFileReader($("fileImportCase"), (text) => importCaseJsonText(text));
    bindFileReader($("fileImportTable"), (text, name) => {
      const { table, errors } = Storage.parseImportedTableCsv(text, name);
      if (errors.length > 0) { UI.showToast(errors[0], "err"); return; }
      const idx = Store.library.findIndex(t => t.table === table.table);
      if (idx >= 0) Store.library[idx] = table;
      else Store.library.push(table);
      Storage.saveLibrary(Store.library);
      Actions.invalidateCache();
      UI.renderAll(true);
      UI.showToast(`Imported CLSI Table ${table.table} (${table.rows.length} agents).`, "ok");
    });

    // Drag-and-drop JSON case import
    let dragDepth = 0;
    const overlay = $("caseDropOverlay");
    const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
    window.addEventListener("dragenter", (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth++;
      overlay?.classList.remove("hidden");
      overlay?.setAttribute("aria-hidden", "false");
    });
    window.addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
    window.addEventListener("dragleave", () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) {
        overlay?.classList.add("hidden");
        overlay?.setAttribute("aria-hidden", "true");
      }
    });
    window.addEventListener("drop", (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth = 0;
      overlay?.classList.add("hidden");
      overlay?.setAttribute("aria-hidden", "true");
      const file = e.dataTransfer?.files?.[0];
      if (!file) return;
      if (!/\.json$/i.test(file.name)) { UI.showToast("Drop a workbench .json case file.", "warn"); return; }
      const r = new FileReader();
      r.onload = () => importCaseJsonText(String(r.result || ""));
      r.readAsText(file);
    });

    window.addEventListener("scroll", () => UI.syncStickySummaryVisibility(), { passive: true });
    window.addEventListener("resize", () => { UI.measureStickyOffsets(); UI.syncStickySummaryVisibility(); }, { passive: true });
    window.addEventListener("beforeprint", () => {
      Store.ui.printTimestamp = new Date().toLocaleString();
      const el = $("printTimestamp");
      if (el) el.textContent = Store.ui.printTimestamp;
    });
    window.addEventListener("beforeunload", (e) => {
      if (Actions.hasUnsavedCaseData() && !Store.ui.caseExported) {
        e.preventDefault();
        e.returnValue = "";
      }
    });
  }

  async function initApp() {
    UI.syncAppBranding();
    bindGlobalEvents();
    if (Store.bootBundle?.tables?.length > 0 && !Store.hadSavedLibraryOnBoot) {
      Actions.applyExternalLibrary(Store.bootBundle.tables, Store.bootBundle.version, { forceReplace: true });
    }
    UI.renderAll(true);
    UI.syncHeaderHeightOffset();

    const savedVer = Storage.loadLibraryVersion();
    const res = await Storage.loadExternalLibrary({ skipIfVersionMatches: Store.hadSavedLibraryOnBoot ? savedVer : "" });
    if (!res.skipped && res.tables.length > 0) {
      Actions.applyExternalLibrary(res.tables, res.version, { forceReplace: !Store.hadSavedLibraryOnBoot });
      UI.renderAll(true);
    }
  }

  Object.assign(Micro, { initApp });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initApp);
  else initApp();
})(window.Micro = window.Micro || {});
