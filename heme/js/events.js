(function (Heme) {
  "use strict";

  const { $, $$, hasOwn, isPlainObj, Config, Utils, Storage, Store, Actions, UI } = Heme;
  let eventsBound = false;
  let libraryBusy = false;
  let librarySuperseded = false;
  const isModalOrDrawerOpen = () => Boolean($("confirmModal")?.classList.contains("open") || $("workbenchDrawer")?.classList.contains("open"));

  const confirmIf = (cond, title, msg, okText, fn, onCancel = null) => {
    if (cond) UI.openConfirm(title, msg, fn, { confirmText: okText, confirmClass: "btn-primary", onCancel });
    else fn();
  };
  const confirmDanger = (title, msg, okText, fn, onCancel = null) =>
    UI.openConfirm(title, msg, fn, { confirmText: okText, confirmClass: "btn-danger", onCancel });

  const syncDirty = () => {
    Store.settingsUi.dirty = !Storage.areSettingsEqual(Store.settings, Store.settingsUi.draft);
  };

  const bindFileReader = (inputEl, onLoad) => {
    inputEl?.addEventListener("change", (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        const r = new FileReader();
        r.onload = () => onLoad(String(r.result || ""), f.name);
        r.onerror = () => UI.showToast(`Failed to read file "${f.name}".`, "err");
        r.readAsText(f);
      } catch (err) {
        UI.showToast(`Failed to read file "${f.name}": ${err.message}`, "err");
      } finally {
        e.target.value = "";
      }
    });
  };

  function importCaseJsonText(text) {
    try {
      const parsed = JSON.parse(text);
      if (parsed?.app !== undefined && parsed.app !== null && parsed.app !== "heme-workbench") {
        throw new Error(`Unsupported workbench JSON app "${parsed.app}".`);
      }
      if (!isPlainObj(parsed?.caseState) || !isPlainObj(parsed.caseState.patient)) {
        throw new Error("Invalid case JSON format.");
      }
      const run = () => {
        try {
          const res = Actions.importCasePayload(parsed);
          if (Store.ui.activeTab === "settings") UI.switchTab("cbc");
          else UI.renderAll(true);
          if (res?.settingsSaved === false) {
            UI.showToast("Imported case; settings applied in session only (storage unavailable).", "warn");
          } else {
            UI.showToast(`Imported case: ${parsed.caseState.patient.name || parsed.caseState.patient.accession || "Unnamed"}`, "ok");
          }
        } catch (err) {
          UI.showToast(`Case import failed: ${err.message}`, "err");
        }
      };
      confirmIf(
        Actions.hasUnsavedCaseData(),
        "Replace Current Case With Imported JSON?",
        "Importing this case JSON will replace all current patient, CBC, morphology, manual count, and hemostasis data.",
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
    else if (kind === "cbc") Actions.setCbcField(parts[1], val);
    else if (kind === "cbcBool") Actions.setCbcField(parts[1], Boolean(val));
    else if (kind === "morph") Actions.setMorphField(parts[1], val);
    else if (kind === "morphBool") Actions.setMorphField(parts[1], Boolean(val));
    else if (kind === "man") Actions.setManualField(parts[1], val);
    else if (kind === "manBool") Actions.setManualField(parts[1], Boolean(val));
    else if (kind === "bfDiff") Actions.setBfDiffField(parts[1], val);
    else if (kind === "hemo") Actions.setHemostasisField(parts[1], val);
    else if (kind === "hemoBool") Actions.setHemostasisField(parts[1], Boolean(val));
    else if (kind === "set") {
      if (parts[1] === "poikGradingStandard") {
        Store.settingsUi.draft[parts[1]] = val === "icsh" ? "icsh" : "bcit";
      } else {
        const parsed = Utils.toNumOrNull(val);
        Store.settingsUi.draft[parts[1]] = parsed !== null ? parsed : val;
      }
      syncDirty();
    } else if (kind === "lib") Store.libraryUi[parts[1]] = val;
    else if (kind === "libEdit") { Actions.updateEditLibField(parts[1], val); return; }
    UI.render();
  }

  const ACT = {
    jumpPatient: () => UI.jumpToPatientDemographics(),
    toggleStickyVal: () => UI.setStickyValidationExpanded(!Store.ui.stickyValidationOpen),
    toggleVal: () => { Store.ui.validationOpen = !Store.ui.validationOpen; UI.render(); },
    importCase: () => $("fileImportCase")?.click(),
    importTable: () => $("fileImportTable")?.click(),
    exportJson: () => {
      Storage.exportCaseJson(Store.caseState, Store.settings);
      Store.ui.caseExported = true;
      UI.showToast("Exported hematology case to JSON.", "ok");
    },
    exportCsv: () => {
      Storage.exportWorksheetCsv(Store.caseState, Actions.getEvaluation());
      UI.showToast("Exported hematology worksheet to CSV.", "ok");
    },
    copySummary: async () => {
      const text = Storage.buildClinicalSummaryText(Store.caseState, Actions.getEvaluation());
      try {
        if (window.navigator?.clipboard?.writeText) {
          await window.navigator.clipboard.writeText(text);
          UI.showToast("Copied clinical summary to clipboard.", "ok");
          return;
        }
      } catch {
        // Fallback modal below when clipboard permission is unavailable
      }
      UI.openConfirm("Clinical Summary (Copy Text)", text, () => {}, { confirmText: "Close", confirmClass: "btn-primary" });
    },
    editLibRow: (el) => {
      if (Actions.startEditLibRow(el.dataset.id, el.dataset.code)) UI.render({ syncActive: true });
    },
    cancelLibRow: () => {
      Actions.cancelEditLibRow();
      UI.render({ syncActive: true });
    },
    saveLibRow: () => {
      const res = Actions.saveEditLibRow();
      if (!res.ok) { UI.showToast(res.error, "err"); return; }
      librarySuperseded = true;
      UI.renderAll(true);
      UI.showToast(
        res.savedToDisk ? `Updated ${res.table} / ${res.code}.` : `Updated ${res.table} / ${res.code} in session only (storage unavailable).`,
        res.savedToDisk ? "ok" : "warn",
      );
    },
    print: () => {
      Store.ui.printTimestamp = new Date().toLocaleString();
      UI.renderAll(true);
      window.print();
    },
    clearCase: () => {
      if (!Actions.hasUnsavedCaseData()) { UI.showToast("Case is already empty.", "info"); return; }
      confirmDanger("Clear Current Case?", "Clear all patient, specimen, CBC, morphology, manual count, and coagulation entries?", "Clear Case", () => {
        Actions.clearCase();
        UI.renderAll(true);
        UI.showToast("Case cleared.", "info");
      });
    },
    toggleDiffTally: () => {
      Store.ui.diffTallyMode = !Store.ui.diffTallyMode;
      UI.render();
    },
    incDiff: (el) => {
      const next = Actions.incrementDiffCell(el.dataset.cell);
      UI.render();
      const ev = Actions.getEvaluation().morphEval;
      if (ev.diffTotal === ev.diffTarget && next > 0) {
        UI.showToast(`Reached ${ev.diffTarget}-cell differential target.`, "ok");
      }
    },
    undoDiff: () => {
      const undone = Actions.undoLastDiffCount();
      if (!undone) { UI.showToast("Nothing to undo.", "info"); return; }
      UI.render();
    },
    clearDiff: () => {
      Actions.clearDiffCounts();
      UI.render({ syncActive: true });
      UI.showToast("Differential counts cleared.", "info");
    },
    toggleMorphFlag: (el) => {
      Actions.toggleMorphFlag(el.dataset.sec, el.dataset.code);
      UI.render();
    },
    sortLib: (el) => {
      const k = el.dataset.key;
      if (!k) return;
      if (Store.libraryUi.sort.key === k) Store.libraryUi.sort.dir = Store.libraryUi.sort.dir === "asc" ? "desc" : "asc";
      else { Store.libraryUi.sort.key = k; Store.libraryUi.sort.dir = "asc"; }
      UI.render();
    },
    toggleLibRow: (el, e) => {
      if (e.target.closest("button")) return;
      const id = el.dataset.id;
      if (!id) return;
      if (Store.libraryUi.expandedIds.has(id)) Store.libraryUi.expandedIds.delete(id);
      else Store.libraryUi.expandedIds.add(id);
      UI.render();
    },
    exportLibCsv: (el) => {
      const tbl = Store.library.find((t) => t.id === el.dataset.id);
      if (!tbl) return;
      const csv = Storage.exportTableToCsv(tbl);
      const filename = `${Utils.sanitizeFilename(tbl.table, "reference_table").toLowerCase()}.csv`;
      Storage.triggerDownload(filename, csv, "text/csv;charset=utf-8");
      UI.showToast(`Exported ${tbl.table}.csv`, "ok");
    },
    saveSettings: () => {
      const diff = Storage.describeSettingsDiff(Store.settings, Storage.normalizeSettings(Store.settingsUi.draft));
      confirmIf(
        Store.settingsUi.dirty,
        "Save Clinical Policy Changes?",
        `Apply the following policy updates?\n\n${diff}`,
        "Save Policy",
        () => {
          const ok = Actions.saveSettingsDraft();
          UI.renderAll(true);
          UI.showToast(ok ? "Saved clinical policy settings." : "Applied in session, but browser storage refused save (quota/privacy mode).", ok ? "ok" : "warn");
        },
      );
    },
    discardSettings: () => {
      Actions.discardSettingsDraft();
      UI.renderAll(true);
      UI.showToast("Discarded unsaved policy changes.", "info");
    },
    resetSettings: () => {
      Actions.resetSettingsDefaults();
      UI.render({ syncActive: true });
      UI.showToast("Loaded BCIT default policy into draft (click Save Policy to apply).", "info");
    },
    reloadLibrary: async () => {
      if (libraryBusy) return;
      libraryBusy = true;
      try {
        const res = await Storage.loadExternalLibrary();
        if (res.tables.length > 0 && res.errors.length === 0) {
          librarySuperseded = true;
          Actions.applyExternalLibrary(res.tables, res.version, { forceReplace: true });
          UI.renderAll(true);
          UI.showToast(`Reloaded ${res.tables.length} reference tables (v${res.version}).`, "ok");
        } else if (res.errors.length > 0) {
          UI.showToast(`Library reload had errors: ${res.errors[0]}`, "err");
        } else {
          UI.showToast("No reference tables found to reload.", "warn");
        }
      } catch (err) {
        UI.showToast(`Library reload failed: ${err.message}`, "err");
      } finally {
        libraryBusy = false;
      }
    },
    clearCache: () => {
      confirmDanger(
        "Clear Browser Cache & Reload Library?",
        "This removes saved settings and library modifications from localStorage, then reloads reference_library/ fresh.",
        "Clear Cache",
        async () => {
          if (libraryBusy) return;
          libraryBusy = true;
          try {
            const cleared = Storage.clearAllCache();
            Actions.resetSettings();
            Actions.cancelEditLibRow();
            const res = await Storage.loadExternalLibrary();
            if (res.tables.length > 0 && res.errors.length === 0) {
              librarySuperseded = true;
              Actions.applyExternalLibrary(res.tables, res.version, { forceReplace: true });
              UI.renderAll(true);
              UI.showToast(
                cleared ? "Cleared cache and reloaded reference library." : "Reloaded defaults in session (storage clear refused).",
                cleared ? "ok" : "warn",
              );
            } else {
              UI.renderAll(true);
              UI.showToast(res.errors[0] || "Cache cleared, but no reference tables returned.", "warn");
            }
          } catch (err) {
            UI.renderAll(true);
            UI.showToast(`Cache clear reload failed: ${err.message}`, "err");
          } finally {
            libraryBusy = false;
          }
        },
      );
    },
  };

  function bindGlobalEvents() {
    if (eventsBound) return;
    eventsBound = true;
    const menuBtn = $("workbenchMenuBtn");
    const drawer = $("workbenchDrawer");
    const drawerBackdrop = $("workbenchDrawerBackdrop");
    const drawerCloseBtn = $("workbenchDrawerCloseBtn");
    const isDrawerOpen = () => Boolean(drawer?.classList.contains("open"));
    const setDrawerOpen = (open, { restoreFocus = false } = {}) => {
      if (!menuBtn || !drawer || !drawerBackdrop) return;
      const next = Boolean(open);
      drawer.classList.toggle("open", next);
      drawerBackdrop.classList.toggle("open", next);
      drawer.setAttribute("aria-hidden", String(!next));
      drawerBackdrop.setAttribute("aria-hidden", String(!next));
      drawer.inert = !next;
      menuBtn.setAttribute("aria-expanded", String(next));
      document.body.classList.toggle("drawer-open", next);
      if (next) drawerCloseBtn?.focus({ preventScroll: true });
      else if (restoreFocus) menuBtn.focus({ preventScroll: true });
    };

    menuBtn?.addEventListener("click", () => setDrawerOpen(!isDrawerOpen()));
    drawerCloseBtn?.addEventListener("click", () => setDrawerOpen(false, { restoreFocus: true }));
    drawerBackdrop?.addEventListener("click", () => setDrawerOpen(false, { restoreFocus: true }));
    drawer?.addEventListener("click", (e) => {
      if (e.target.closest('a[aria-current="page"]')) {
        e.preventDefault();
        setDrawerOpen(false, { restoreFocus: true });
      }
    });

    document.addEventListener("click", (e) => {
      const closeBtn = e.target.closest("[data-close-modal]");
      if (closeBtn) { UI.cancelModal(closeBtn.dataset.closeModal); return; }

      const valRow = e.target.closest("[data-val-idx]");
      if (valRow) {
        const iss = Store.ui.renderedValidationIssues[Number(valRow.dataset.valIdx)];
        if (iss) UI.jumpToValidationIssue(iss);
        return;
      }

      const navBtn = e.target.closest(".nav-tab[data-tab]");
      if (navBtn) { UI.switchTab(navBtn.dataset.tab); return; }

      const actEl = e.target.closest("[data-act]");
      if (actEl && hasOwn(ACT, actEl.dataset.act)) {
        ACT[actEl.dataset.act](actEl, e);
      }
    });

    document.addEventListener("change", (e) => {
      const el = e.target;
      if (el.dataset?.diffKey) { Actions.setDiffCount(el.dataset.diffKey, el.value); UI.render(); return; }
      if (el.dataset?.poikKey) { Actions.setPoikValue(el.dataset.poikKey, el.value); UI.render(); return; }
      if (el.dataset?.bind) applyBind(el);
    });

    document.addEventListener("input", (e) => {
      const el = e.target;
      if (el.dataset?.diffKey) { Actions.setDiffCount(el.dataset.diffKey, el.value); UI.render(); return; }
      if (el.dataset?.poikKey) { Actions.setPoikValue(el.dataset.poikKey, el.value); UI.render(); return; }
      if (el.dataset?.bind && ["text", "search", "number"].includes(el.type)) {
        applyBind(el);
      }
    });

    document.addEventListener("keydown", (e) => {
      const el = e.target;
      if (e.key === "Escape") {
        if ($("confirmModal")?.classList.contains("open")) { e.preventDefault(); UI.cancelModal("confirmModal"); }
        else if (isDrawerOpen()) { e.preventDefault(); setDrawerOpen(false, { restoreFocus: true }); }
        else if (Store.ui.stickyValidationOpen) { e.preventDefault(); UI.setStickyValidationExpanded(false); }
        else if (Store.libraryUi.editingRow) { e.preventDefault(); Actions.cancelEditLibRow(); UI.render({ syncActive: true }); }
        return;
      }
      if ((e.key === "Enter" || e.key === " ") && el?.getAttribute?.("role") === "button" && (el.dataset?.act || el.dataset?.valIdx !== undefined)) {
        e.preventDefault();
        el.click();
        return;
      }
      const inField = ["INPUT", "SELECT", "TEXTAREA"].includes(el?.tagName || "") || Boolean(el?.isContentEditable);
      if (Store.ui.activeTab === "morphology" && Store.ui.diffTallyMode && !inField && !isModalOrDrawerOpen() && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && typeof e.key === "string") {
        const keyLower = e.key.toLowerCase();
        const match = Config.WBC_DIFF_CELLS.find((c) => c.hotKey === keyLower);
        if (match) {
          e.preventDefault();
          const next = Actions.incrementDiffCell(match.key);
          UI.render();
          const ev = Actions.getEvaluation().morphEval;
          if (ev.diffTotal === ev.diffTarget && next > 0) {
            UI.showToast(`Reached ${ev.diffTarget}-cell differential target.`, "ok");
          }
          return;
        }
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && (el?.classList?.contains("cbc-nav") || el?.classList?.contains("diff-nav")) && ["Enter", "ArrowDown", "ArrowUp"].includes(e.key)) {
        e.preventDefault();
        const cls = el.classList.contains("cbc-nav") ? ".cbc-nav" : ".diff-nav";
        const inputs = $$(cls);
        const idx = inputs.indexOf(el);
        const nextIdx = e.key === "ArrowUp" ? idx - 1 : idx + 1;
        if (inputs[nextIdx]) {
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
    $("btnConfirmCancel")?.addEventListener("click", () => UI.cancelModal("confirmModal"));

    bindFileReader($("fileImportCase"), (text) => importCaseJsonText(text));
    bindFileReader($("fileImportTable"), (text, name) => {
      const { table, errors } = Storage.parseImportedTableCsv(text, name);
      if (errors.length > 0) { UI.showToast(errors[0], "err"); return; }
      const idx = Store.library.findIndex((t) => t.table === table.table);
      if (idx >= 0) Store.library[idx] = table;
      else Store.library.push(table);
      librarySuperseded = true;
      Actions.cancelEditLibRow();
      const saved = Storage.saveLibrary(Store.library);
      Actions.invalidateCache();
      UI.renderAll(true);
      UI.showToast(
        saved ? `Imported reference table ${table.table} (${table.rows.length} rows).` : `Imported ${table.table} in session only (storage unavailable).`,
        saved ? "ok" : "warn",
      );
    });

    let dragDepth = 0;
    const overlay = $("caseDropOverlay");
    const hideDropOverlay = () => {
      dragDepth = 0;
      overlay?.classList.add("hidden");
      overlay?.setAttribute("aria-hidden", "true");
    };
    const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
    window.addEventListener("dragenter", (e) => {
      if (!hasFiles(e) || isModalOrDrawerOpen()) return;
      e.preventDefault();
      dragDepth++;
      overlay?.classList.remove("hidden");
      overlay?.setAttribute("aria-hidden", "false");
    });
    window.addEventListener("dragover", (e) => {
      if (!hasFiles(e) || isModalOrDrawerOpen()) return;
      e.preventDefault();
    });
    window.addEventListener("dragleave", (e) => {
      if (!hasFiles(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) hideDropOverlay();
    });
    window.addEventListener("dragend", hideDropOverlay);
    window.addEventListener("drop", (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      hideDropOverlay();
      if (isModalOrDrawerOpen()) return;
      const files = e.dataTransfer?.files || [];
      if (files.length > 1) { UI.showToast("Drop a single workbench .json case file at a time.", "warn"); return; }
      const file = files[0];
      if (!file) return;
      if (!/\.json$/i.test(file.name)) { UI.showToast("Drop a workbench .json case file.", "warn"); return; }
      const r = new FileReader();
      r.onload = () => importCaseJsonText(String(r.result || ""));
      r.onerror = () => UI.showToast(`Failed to read dropped file "${file.name}".`, "err");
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
      if ((Actions.hasUnsavedCaseData() && !Store.ui.caseExported) || Store.settingsUi.dirty || Store.libraryUi.editingRow) {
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
    const skipVer = Store.hadSavedLibraryOnBoot ? savedVer : (Store.bootBundle?.version || savedVer);
    try {
      const res = await Storage.loadExternalLibrary({ skipIfVersionMatches: skipVer });
      if (!res.skipped && !librarySuperseded && res.errors.length === 0 && res.tables.length > 0) {
        Actions.applyExternalLibrary(res.tables, res.version, { forceReplace: !Store.hadSavedLibraryOnBoot });
        UI.renderAll(true);
      }
    } catch (err) {
      console.warn("Background library load failed:", err);
    }
  }

  Object.assign(Heme, { initApp });
  const start = () => { initApp().catch((err) => console.error("App init failed:", err)); };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})(window.Heme = window.Heme || {});
