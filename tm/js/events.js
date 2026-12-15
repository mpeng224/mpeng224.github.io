(function (TM) {
  "use strict";

  const {
    $, $$, hasOwn, isPlainObj, lowTrim,
    Config, Utils, esc, CE, Storage, Store, Actions,
    clearEditorUiState, bootState, UI,
  } = TM;

  /* MODULE 7: FEATURE-SCOPED EVENT LISTENERS & DELEGATION */
  const captureFocus = (el, key = null) => ({
    ...(key ? { key } : { scope: el.dataset.scope, rowType: el.dataset.rowType, cellId: el.dataset.cellId, phase: el.dataset.phase }),
    selectionStart: el.selectionStart ?? el.value.length,
    selectionEnd: el.selectionEnd ?? el.value.length,
  });
  const bindKeyActivate = (el, fn) => el?.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fn(e); } });
  const toggleSet = (set, key) => { set.has(key) ? set.delete(key) : set.add(key); };
  const showSaveToast = (saved, okMsg, warnMsg) => UI.showToast(saved ? okMsg : warnMsg, saved ? "ok" : "warn");
  const bindFileReader = (inputEl, onLoad) => inputEl.addEventListener("change", e => {
    const file = e.target.files[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = () => onLoad(String(reader.result || ""), file.name);
    reader.readAsText(file);
    e.target.value = "";
  });

  function bindNavigationAndModalEvents() {
    $$(".nav-tab").forEach(btn => btn.addEventListener("click", () => UI.switchTab(btn.dataset.tab)));
    $("policyBadge")?.addEventListener("click", () => UI.switchTab("settings"));

    const bindValListJump = listEl => {
      if (!listEl) return;
      const activate = targetEl => {
        const item = targetEl?.closest?.("[data-val-idx]");
        if (!item) return;
        const issue = Store.ui.renderedValidationIssues?.[Number(item.dataset.valIdx)];
        if (issue) UI.jumpToValidationIssue(issue);
      };
      listEl.addEventListener("click", e => activate(e.target));
      listEl.addEventListener("keydown", e => {
        if (e.key === "Enter" || e.key === " ") {
          const item = e.target.closest?.("[data-val-idx]");
          if (item) { e.preventDefault(); activate(item); }
        }
      });
    };
    bindValListJump($("validationList"));
    bindValListJump($("stickyValidationList"));

    let stickyRaf = null;
    const scheduleStickySync = () => {
      if (stickyRaf !== null) return;
      stickyRaf = window.requestAnimationFrame(() => { stickyRaf = null; UI.syncStickySummaryVisibility(); });
    };
    window.addEventListener("scroll", scheduleStickySync, { passive: true });
    window.addEventListener("resize", scheduleStickySync, { passive: true });
    $("btnJumpToPatient")?.addEventListener("click", () => UI.jumpToPatientDemographics());

    const stickyValToggle = $("stickyValidationToggle");
    const toggleStickyVal = () => { const d = $("stickyValidationDrawer"); if (d) UI.setStickyValidationExpanded(d.classList.contains("collapsed")); };
    stickyValToggle?.addEventListener("click", toggleStickyVal);
    bindKeyActivate(stickyValToggle, toggleStickyVal);
    document.addEventListener("click", e => {
      const d = $("stickyValidationDrawer");
      if (d && !d.classList.contains("collapsed") && !e.target.closest("#stickyValidationStrip")) UI.setStickyValidationExpanded(false);
    });

    const cancelActiveConfirm = () => {
      const cb = Store.ui.confirmCancelCallback;
      Store.ui.confirmCallback = null; Store.ui.confirmCancelCallback = null;
      if (typeof cb === "function") cb();
    };
    const closeAndCancelIfConfirm = id => { UI.closeModal(id); if (id === "confirmModal") cancelActiveConfirm(); };
    $$("[data-close-modal]").forEach(btn => btn.addEventListener("click", () => closeAndCancelIfConfirm(btn.dataset.closeModal)));
    $$(".modal-backdrop").forEach(bd => bd.addEventListener("click", e => { if (e.target === bd) closeAndCancelIfConfirm(bd.id); }));

    document.addEventListener("keydown", e => {
      const openModals = $$(".modal-backdrop.open");
      if (openModals.length === 0) {
        if (e.key === "Escape") {
          const d = $("stickyValidationDrawer");
          if (d && !d.classList.contains("collapsed")) { e.preventDefault(); UI.setStickyValidationExpanded(false); }
        }
        return;
      }
      const topModal = openModals[openModals.length - 1];
      if (e.key === "Escape") { e.preventDefault(); closeAndCancelIfConfirm(topModal.id); return; }
      if (e.key === "Tab") {
        const f = UI.getFocusableModalElements(topModal);
        if (!f.length) { e.preventDefault(); return; }
        const active = document.activeElement, outside = !topModal.contains(active);
        if (e.shiftKey && (active === f[0] || outside)) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && (active === f[f.length - 1] || outside)) { e.preventDefault(); f[0].focus(); }
      }
    });

    window.addEventListener("beforeunload", e => {
      if (Actions.hasUnsavedCaseData() || (Store.libraryUi.editorDraft && Store.libraryUi.editorDirty) || Store.settingsUi.dirty) e.preventDefault();
    });
    $("btnConfirmProceed").addEventListener("click", () => {
      UI.closeModal("confirmModal");
      const cb = Store.ui.confirmCallback; Store.ui.confirmCallback = null; Store.ui.confirmCancelCallback = null;
      if (typeof cb === "function") cb();
    });
  }

  function bindCaseHeaderEvents() {
    $("btnLoadDemo").addEventListener("click", () => {
      const exec = async () => {
        const res = await Actions.loadDemoCase();
        if (!res.ok) { UI.showToast(res.message, "warn"); return; }
        if (Store.ui.activeTab === "settings") UI.switchTab("type-screen");
        UI.renderLibraryTable();
        UI.renderSettingsTab();
        UI.renderAll();
        if (!res.libSaved) UI.showToast("Loaded Demo Case, but library lot(s) could not be saved to browser storage.", "warn");
        else UI.showToast(`Loaded John Doe Demo Case (Screen ${res.screenLotNumber}, Panel ${res.panelLotNumber}, Anti-K Phenotyping & 2 LISS Crossmatch Units).`, "ok");
      };
      if (Actions.hasUnsavedCaseData()) {
        UI.openConfirm("Load Demo Case?", "You have active case data entered. Loading the John Doe Demo Case will replace all current patient details, ABO/Rh typing, Screen/Panel reactions, Selected Cells, phenotypes, crossmatch units, and DAT results. Your customized library lots will not be overwritten.", exec, { confirmText: "Replace & Load Demo", confirmClass: "btn-danger" });
      } else exec();
    });

    [["ptName", "name"], ["ptMrn", "mrn"], ["ptCollDate", "collectionDate"], ["ptTestDate", "testingDate"], ["ptTech", "techInitials"]].forEach(([id, key]) => {
      $(id).addEventListener("input", e => { Actions.setPatientField(key, e.target.value); UI.renderValidationOnly(); });
    });
    $("ptTs").addEventListener("input", e => {
      Actions.setPatientField("tsNumber", e.target.value);
      const res = UI.renderValidationOnly();
      if (!UI.patchPhenotypeCards(res, false)) UI.renderPhenotypes(res);
      if (!UI.patchCrossmatchSection(res, false)) UI.renderCrossmatchSection(res);
    });
    $("ptSpecimenType").addEventListener("change", e => { Actions.setPatientField("specimenType", e.target.value); UI.renderAll(); });
    $("ptTransfused3Mo").addEventListener("change", e => { Actions.setPatientField("transfusedLast3Mo", e.target.checked); UI.renderAll(); });

    const valToggle = $("validationToggle");
    const toggleVal = () => { const c = $("validationList").classList.toggle("collapsed"); valToggle.setAttribute("aria-expanded", String(!c)); };
    valToggle.addEventListener("click", toggleVal);
    bindKeyActivate(valToggle, toggleVal);

    const stampPrint = () => { const el = $("printTimestamp"); if (el) el.textContent = new Date().toLocaleString(); };
    window.addEventListener("beforeprint", stampPrint);
    $("btnPrint").addEventListener("click", () => { stampPrint(); window.print(); });
    $("btnExportCsv").addEventListener("click", () => {
      const ok = Storage.exportInvestigationCsv(Store.caseState, Actions.getLastInvestigationResult(), Store.settings);
      UI.showToast(ok ? "Exported Transfusion Medicine worksheet to CSV." : "Enter Type & Screen, Crossmatch, or DAT data or select a Screen/Panel lot before exporting CSV.", ok ? "ok" : "err");
    });
    $("btnExportJson").addEventListener("click", () => {
      Storage.exportInvestigationJson(Store.caseState, Actions.getLastInvestigationResult(), Store.settings);
      UI.showToast("Exported case + lot snapshots to JSON.", "ok");
    });
    $("btnImportCase").addEventListener("click", () => $("fileImportCase").click());
    bindFileReader($("fileImportCase"), text => {
      try {
        const parsed = JSON.parse(text);
        if (!isPlainObj(parsed?.caseState) || !isPlainObj(parsed.caseState.patient)) throw new Error("Invalid case JSON format.");
        const run = () => { try { Actions.importCasePayload(parsed); } catch (err) { UI.showToast(`Case import failed: ${err.message}`, "err"); } };
        if (Actions.hasUnsavedCaseData()) {
          UI.openConfirm("Replace Current Case With Imported JSON?", "You have active case data entered. Importing this case file will replace all current patient details, ABO/Rh typing, reactions, Selected Cells, phenotypes, crossmatch units, and DAT results.", run, { confirmText: "Replace & Import", confirmClass: "btn-danger" });
        } else run();
      } catch (err) { UI.showToast(`Case import failed: ${err.message}`, "err"); }
    });
    $("btnClearCase").addEventListener("click", () => {
      UI.openConfirm("Clear Current Case", "Clear all patient details, ABO/Rh & Weak D typing, Screen/Panel/AC reactions, Selected Cells, phenotypes, crossmatch units, and DAT results?", () => {
        Actions.clearCase(); UI.renderAll(); UI.showToast("Case cleared.", "ok");
      });
    });
  }

  function bindAntigramAndQuickGradeEvents() {
    [
      ["screenMethodSelect", "change", e => Actions.setScreenMethod(e.target.value)],
      ["screenLotSelect", "change", e => Actions.setScreenLot(e.target.value)],
      ["panelMethodSelect", "change", e => Actions.setPanelMethod(e.target.value)],
      ["panelLotSelect", "change", e => Actions.setPanelLot(e.target.value)],
    ].forEach(([id, ev, fn]) => $(id).addEventListener(ev, e => { fn(e); UI.renderAll(); }));
    $("btnClearAboRh").addEventListener("click", () => { Actions.clearAboRhTyping(); UI.renderAll(); UI.showToast("Cleared ABO/Rh & Weak D reactions.", "info"); });
    $("btnClearScreenRxn").addEventListener("click", () => { Actions.clearScreenReactions(); UI.renderAll(); UI.showToast("Cleared Screen reactions.", "info"); });
    $("btnClearPanelRxn").addEventListener("click", () => { Actions.clearPanelReactions(); UI.renderAll(); UI.showToast("Cleared Panel & Autocontrol reactions.", "info"); });
    $("btnEditTypeScreen")?.addEventListener("click", () => UI.switchTab("type-screen"));

    $("aboRhContainer").addEventListener("change", e => {
      if (e.target.id === "chkPerformWeakD") {
        Actions.setWeakDPerformed(e.target.checked);
        UI.renderAll();
      }
    });
    $("screenIndicationBanner").addEventListener("click", e => {
      if (e.target.closest("[data-go-investigation]")) { UI.switchTab("investigation"); return; }
      if (e.target.closest("[data-go-crossmatch]")) { UI.switchTab("crossmatch"); return; }
      if (e.target.closest("[data-toggle-ts-antigram]")) {
        Store.ui.showTsScreenAntigram = !Store.ui.showTsScreenAntigram;
        const res = Actions.getLastInvestigationResult();
        $("screenIndicationBanner").innerHTML = UI.buildScreenIndicationHtml(res);
        UI.renderTsScreenAntigramPreview(res);
      }
    });
    $("inheritedTypeScreenContainer").addEventListener("click", e => {
      if (e.target.closest("[data-toggle-inv-antigram]")) {
        Store.ui.showNegInvScreenAntigram = !Store.ui.showNegInvScreenAntigram;
        UI.renderInheritedTypeScreenSection(Actions.getLastInvestigationResult());
      }
    });

    const tsTab = $("tab-type-screen"), invTab = $("tab-investigation"), xmTab = $("tab-crossmatch"), datTab = $("tab-dat");
    const bindReactionContainer = tabEl => {
      tabEl.addEventListener("focusin", e => {
        const inp = e.target.closest(".rxn-input");
        if (inp) { Store.ui.activeFieldFocus = null; Store.ui.activeReactionTarget = captureFocus(inp); return; }
        const meta = e.target.closest("[data-focus-key]");
        if (meta) Store.ui.activeFieldFocus = captureFocus(meta, meta.dataset.focusKey);
      });
      tabEl.addEventListener("focusout", e => {
        if (Store.ui.isRenderingInvestigation || !e.target?.closest?.("[data-focus-key]")) return;
        if (!e.relatedTarget?.closest?.("[data-focus-key]")) Store.ui.activeFieldFocus = null;
      });
      tabEl.addEventListener("input", e => {
        const inp = e.target.closest(".rxn-input"); if (!inp) return;
        Store.ui.activeFieldFocus = null; Store.ui.activeReactionTarget = captureFocus(inp);
        Actions.setReactionValue(inp.dataset.scope, inp.dataset.rowType, inp.dataset.cellId, inp.dataset.phase, inp.value);
        UI.renderIncrementalUpdate(false);
      });
      tabEl.addEventListener("keydown", e => {
        const inp = e.target.closest(".rxn-input"); if (!inp) return;
        const { scope, phase, rowType, cellId } = inp.dataset;
        if (scope === "abo") {
          const row = $$('.rxn-input[data-scope="abo"]', tabEl);
          const idx = row.indexOf(inp);
          if (e.key === "Enter" || e.key === "ArrowRight") {
            const s = inp.selectionStart ?? 0, en = inp.selectionEnd ?? 0, len = inp.value.length;
            if (e.key === "Enter" || (s === 0 && en === len) || en === len) {
              const next = row[idx + 1];
              if (next) { e.preventDefault(); next.focus(); next.select(); }
            }
          } else if (e.key === "ArrowLeft") {
            const s = inp.selectionStart ?? 0, en = inp.selectionEnd ?? 0, len = inp.value.length;
            if ((s === 0 && en === len) || s === 0) {
              const prev = row[idx - 1];
              if (prev) { e.preventDefault(); prev.focus(); prev.select(); }
            }
          } else if (e.key === "ArrowDown") {
            const nextDown = tabEl.querySelector('.rxn-input[data-scope="weakd"]') || tabEl.querySelector('.rxn-input[data-scope="screen"]');
            if (nextDown) { e.preventDefault(); nextDown.focus(); nextDown.select(); }
          }
          return;
        }
        if (scope === "weakd") {
          const allWd = $$('.rxn-input[data-scope="weakd"]', tabEl);
          const idx = allWd.indexOf(inp);
          if (e.key === "Enter" || e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const colIdx = idx % 2;
            const col = allWd.filter((_, i) => i % 2 === colIdx);
            const next = col[col.indexOf(inp) + (e.key === "ArrowUp" ? -1 : 1)];
            if (next) { next.focus(); next.select(); }
          } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            const s = inp.selectionStart ?? 0, en = inp.selectionEnd ?? 0, len = inp.value.length;
            if ((s === 0 && en === len) || (e.key === "ArrowLeft" ? s === 0 : en === len)) {
              const next = allWd[idx + (e.key === "ArrowLeft" ? -1 : 1)];
              if (next) { e.preventDefault(); next.focus(); next.select(); }
            }
          }
          return;
        }
        if (e.key === "Enter" || e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          const col = $$(".rxn-input", tabEl).filter(el => el.dataset.scope === scope && el.dataset.phase === phase);
          const next = col[col.indexOf(inp) + (e.key === "ArrowUp" ? -1 : 1)];
          if (next) { next.focus(); next.select(); }
        } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          const row = $$(".rxn-input", tabEl).filter(el => el.dataset.scope === scope && el.dataset.rowType === rowType && el.dataset.cellId === cellId);
          if (row.length > 1) {
            const s = inp.selectionStart ?? 0, en = inp.selectionEnd ?? 0, len = inp.value.length;
            if ((s === 0 && en === len) || (e.key === "ArrowLeft" ? s === 0 : en === len)) {
              const next = row[row.indexOf(inp) + (e.key === "ArrowLeft" ? -1 : 1)];
              if (next) { e.preventDefault(); next.focus(); next.select(); }
            }
          }
        }
      });
    };
    bindReactionContainer(tsTab);
    bindReactionContainer(invTab);
    bindReactionContainer(xmTab);
    bindReactionContainer(datTab);

    const bindQuickGradeBar = (barId, tabEl, emptyMsg) => {
      $(barId)?.addEventListener("click", e => {
        const pill = e.target.closest(".grade-pill"); if (!pill) return;
        Store.ui.activeFieldFocus = null;
        const liveEl = UI.findLiveReactionInput(Store.ui.activeReactionTarget);
        if (!liveEl || !tabEl.contains(liveEl)) {
          UI.showToast(emptyMsg, "info");
          return;
        }
        const { scope, rowType, cellId, phase } = Store.ui.activeReactionTarget, grade = pill.dataset.grade;
        Actions.setReactionValue(scope, rowType, cellId, phase, grade);
        let next = null;
        if (scope === "abo") {
          const row = $$('.rxn-input[data-scope="abo"]', tabEl);
          next = row[row.indexOf(liveEl) + 1] || null;
        } else if (scope === "weakd") {
          const allWd = $$('.rxn-input[data-scope="weakd"]', tabEl);
          next = allWd[allWd.indexOf(liveEl) + 1] || null;
        } else {
          const col = $$(".rxn-input", tabEl).filter(el => el.dataset.scope === scope && el.dataset.phase === phase);
          next = col[col.indexOf(liveEl) + 1] || null;
        }
        Store.ui.activeReactionTarget = next ? { ...captureFocus(next), selectionStart: next.value.length, selectionEnd: next.value.length }
          : { ...Store.ui.activeReactionTarget, selectionStart: grade.length, selectionEnd: grade.length };
        UI.renderIncrementalUpdate(true);
        UI.restoreSelection(UI.findLiveReactionInput(Store.ui.activeReactionTarget), Store.ui.activeReactionTarget);
      });
    };
    bindQuickGradeBar("tsQuickGradePills", tsTab, "Click a reaction cell in ABO/Rh Typing, Weak D, or Antibody Screen first.");
    bindQuickGradeBar("quickGradePills", invTab, "Click a reaction cell in Antibody Panel, AC, Selected Cells, or Phenotyping first.");
    bindQuickGradeBar("xmQuickGradePills", xmTab, "Click a crossmatch reaction cell first.");
    bindQuickGradeBar("datQuickGradePills", datTab, "Click a Polyspecific or Differential DAT reaction cell first.");

    $("btnAddSelectedCells").addEventListener("click", () => {
      $("scMethodSelect").value = Store.caseState.panelMethod; UI.populateSelectedCellsLotDropdown(); UI.openModal("selectedCellsModal");
    });
    $("scMethodSelect").addEventListener("change", UI.populateSelectedCellsLotDropdown);
    $("scLotSelect").addEventListener("change", UI.populateSelectedCellsPicker);
    $("btnScSelectAll").addEventListener("click", () => { $$(".sc-cell-chk").forEach(c => { c.checked = true; }); UI.syncSelectedCellsPickerState(); });
    $("btnScSelectNone").addEventListener("click", () => { $$(".sc-cell-chk").forEach(c => { c.checked = false; }); UI.syncSelectedCellsPickerState(); });
    $("scCellPicker").addEventListener("change", e => { if (e.target.closest(".sc-cell-chk")) UI.syncSelectedCellsPickerState(); });
    $("scCellPicker").addEventListener("click", e => {
      if (e.target.closest("input, label")) return;
      const tr = e.target.closest("tr[data-sc-pick-row]");
      const chk = tr?.querySelector(".sc-cell-chk");
      if (chk) { chk.checked = !chk.checked; UI.syncSelectedCellsPickerState(); }
    });
    $("btnConfirmAddSelected").addEventListener("click", () => {
      const scMethod = $("scMethodSelect").value, lot = Store.library.find(l => l.id === $("scLotSelect").value);
      const chosenIds = new Set($$(".sc-cell-chk:checked").map(c => c.value));
      if (!lot || chosenIds.size === 0) { UI.showToast("Select at least one donor cell to add.", "err"); return; }
      const existingIds = UI.getExistingSelectedCellIds(lot, scMethod);
      const phases = Config.METHOD_PHASES[scMethod] || ["GEL"], selected = lot.cells.filter(c => chosenIds.has(c.cellId));
      const skipped = selected.filter(c => existingIds.has(String(c.cellId))).length;
      const chosen = selected.filter(c => !existingIds.has(String(c.cellId))).map(c => ({ ...Utils.deepClone(c), reactions: Object.fromEntries(phases.map(p => [p, ""])) }));
      if (!chosen.length) { UI.showToast(`Selected cell(s) from lot ${lot.lotNumber} (${scMethod}) are already added.`, "warn"); return; }
      Actions.addSelectedCellsBlock({ id: Utils.generateId("sc"), lotId: lot.id, name: lot.name, method: scMethod, concentration: lot.concentration, lotNumber: lot.lotNumber, expDate: lot.expDate || "", cells: chosen });
      UI.closeModal("selectedCellsModal"); UI.renderAll();
      const exp = Utils.isExpiredDate(lot.expDate);
      UI.showToast(`Added ${chosen.length} Selected Cell(s) from ${lot.lotNumber} (${scMethod})${skipped ? ` (skipped ${skipped} already-added duplicate cell(s))` : ""}${exp ? " [EXPIRED LOT]" : ""}.`, exp ? "warn" : "ok");
    });
    $("selectedCellsContainer").addEventListener("click", e => {
      const btn = e.target.closest("[data-remove-sc]");
      if (btn) { Actions.removeSelectedCellsBlock(btn.dataset.removeSc); UI.renderAll(); }
    });
    $("resultsSummaryGrid").addEventListener("click", e => {
      if (e.target.closest("[data-go-dat]")) { UI.switchTab("dat"); return; }
      const btn = e.target.closest("[data-select-combo]");
      if (!btn) return;
      Actions.selectAntibodyCombo((btn.dataset.selectCombo || "").split(",").map(s => s.trim()).filter(Boolean), Number(btn.dataset.selectComboIdx) || 0);
      UI.renderAll();
    });
  }

  function bindPhenotypingAndCrossmatchEvents() {
    const addPhenoBatch = (getList, emptyMsg, okMsgFn) => {
      const res = Actions.getLastInvestigationResult(), toAdd = getList(res).filter(ag => !res.phenoDisplayAntigens.includes(ag));
      if (!toAdd.length) { UI.showToast(emptyMsg, "info"); return; }
      toAdd.forEach(Actions.ensurePhenotypeCard); UI.renderAll(); UI.showToast(okMsgFn(toAdd), "ok");
    };
    $("btnAddPheno").addEventListener("click", () => {
      const ag = $("addPhenoSelect").value; if (!ag) return;
      addPhenoBatch(() => [ag], `Anti-${ag} phenotyping card is already displayed.`, () => `Added Anti-${ag} phenotyping card.`);
    });
    $("btnAddSuspectedPhenos").addEventListener("click", () => addPhenoBatch(r => r.suspected, "All Suspected Antibodies already have phenotyping cards.", a => `Added ${a.length} Suspected Antibody phenotyping card(s): ${a.join(", ")}.`));
    $("btnAddCroPhenos").addEventListener("click", () => addPhenoBatch(r => r.remainingCros, "All Remaining CROs already have phenotyping cards.", a => `Added ${a.length} Remaining CRO phenotyping card(s): ${a.join(", ")}.`));
    $("btnAddLongTermPhenos").addEventListener("click", () => addPhenoBatch(() => Config.LONG_TERM_PHENOTYPE_ANTIGENS, "All Long-Term Transfusion Therapy antigens are already displayed.", a => `Added ${a.length} Long-Term Transfusion Therapy phenotyping card(s).`));
    $("btnRemoveAllPhenos").addEventListener("click", () => {
      if (!Actions.getLastInvestigationResult().phenoDisplayAntigens.length) return;
      const exec = () => { Actions.removeAllPhenotypeCards(Actions.getLastInvestigationResult().suspected); UI.renderAll(); UI.showToast("Removed all Red Cell Phenotyping cards.", "info"); };
      if (Actions.hasAnyPhenotypeData()) UI.openConfirm("Remove All Phenotyping Cards?", "This will remove all Red Cell Phenotyping cards and clear their entered reagent, control, patient, and donor results.", exec, { confirmText: "Remove All", confirmClass: "btn-danger" });
      else exec();
    });

    const addDonorFromPheno = () => {
      const unit = Actions.addDonorUnit();
      UI.renderAll();
      const inp = $$("[data-pheno-donor-unit-inp]").find(el => el.dataset.phenoDonorUnitInp === unit.id);
      if (inp) inp.focus();
    };
    const removeDonorFromPheno = unitId => {
      const unit = (Store.caseState.donorUnits || []).find(u => u.id === unitId);
      if (!unit) return;
      const doRemove = () => { Actions.removeDonorUnit(unitId); UI.renderAll(); };
      if (CE.hasAnyRowEntry(unit.reactions)) {
        const label = unit.unitNumber.trim() || "this donor unit";
        UI.openConfirm("Remove Donor Unit?", `${label} has Crossmatch reactions entered on the Crossmatch tab. Removing it will delete both its Red Cell Phenotyping and Crossmatch results.`, doRemove, { confirmText: "Remove Donor", confirmClass: "btn-danger" });
      } else doRemove();
    };

    const phenoDonorBar = $("phenoDonorBar");
    phenoDonorBar?.addEventListener("click", e => {
      if (e.target.closest("[data-pheno-add-donor]")) { addDonorFromPheno(); return; }
      const remBtn = e.target.closest("[data-pheno-remove-donor]");
      if (remBtn) removeDonorFromPheno(remBtn.dataset.phenoRemoveDonor);
    });
    phenoDonorBar?.addEventListener("input", e => {
      const inp = e.target.closest("[data-pheno-donor-unit-inp]");
      if (!inp || !Actions.updateDonorUnitField(inp.dataset.phenoDonorUnitInp, "unitNumber", inp.value)) return;
      Store.ui.activeFieldFocus = captureFocus(inp, inp.dataset.focusKey);
      UI.renderIncrementalUpdate(false);
    });
    phenoDonorBar?.addEventListener("change", e => {
      const sel = e.target.closest("[data-pheno-donor-abo]");
      if (sel && Actions.updateDonorUnitField(sel.dataset.phenoDonorAbo, "aboRh", sel.value)) UI.renderAll();
    });

    const phenoC = $("phenotypeContainer");
    phenoC.addEventListener("input", e => {
      const metaEl = e.target.closest("[data-pheno-meta]");
      if (metaEl && metaEl.tagName === "INPUT") {
        Actions.updatePhenotypeMeta(metaEl.dataset.phenoAg, metaEl.dataset.phenoMeta, metaEl.value);
        Store.ui.activeFieldFocus = captureFocus(metaEl, metaEl.dataset.focusKey);
        UI.renderValidationOnly();
        return;
      }
      const ctrlEl = e.target.closest("[data-pheno-ctrl]");
      if (ctrlEl) {
        Actions.updatePhenotypeControl(ctrlEl.dataset.phenoAg, ctrlEl.dataset.phenoCtrl, ctrlEl.dataset.ctrlField, ctrlEl.value);
        Store.ui.activeFieldFocus = captureFocus(ctrlEl, ctrlEl.dataset.focusKey);
        UI.renderIncrementalUpdate(false);
      }
    });
    phenoC.addEventListener("change", e => {
      const metaSel = e.target.closest("select[data-pheno-meta]");
      if (metaSel) { Actions.updatePhenotypeMeta(metaSel.dataset.phenoAg, metaSel.dataset.phenoMeta, metaSel.value); UI.renderAll(); return; }
      const prevChk = e.target.closest("[data-pheno-prev]");
      if (prevChk) { Actions.setPhenotypePreviouslyTyped(prevChk.dataset.phenoPrev, prevChk.checked); UI.renderAll(); return; }
      const autoSel = e.target.closest("[data-pheno-autofill]");
      if (autoSel?.value) {
        const ag = autoSel.dataset.phenoAutofill, info = Actions.autofillPhenotypeControls(ag, autoSel.value);
        if (!info) return;
        const { lot, chosenPos, chosenNeg, hetPos } = info; UI.renderAll();
        const posMsg = chosenPos ? `Pos: ${lot.lotNumber}-${chosenPos.cellId}${CE.supportsHomozygosity(ag) ? (hetPos ? " (het)" : " (homo — no het in lot)") : ""}` : `No ${ag}+ cell in ${lot.lotNumber}`;
        const negMsg = chosenNeg ? `Neg: ${lot.lotNumber}-${chosenNeg.cellId}` : `No ${ag}− cell in ${lot.lotNumber}`;
        UI.showToast(`Anti-${ag} controls — ${posMsg} • ${negMsg}`, chosenPos && chosenNeg ? "ok" : "warn");
      }
    });
    phenoC.addEventListener("click", e => {
      if (e.target.closest("[data-pheno-add-donor]")) { addDonorFromPheno(); return; }
      const remDonorBtn = e.target.closest("[data-pheno-remove-donor]");
      if (remDonorBtn) { removeDonorFromPheno(remDonorBtn.dataset.phenoRemoveDonor); return; }
      const btn = e.target.closest("[data-del-pheno]");
      if (btn) { Actions.removePhenotypeCard(btn.dataset.delPheno, Actions.getLastInvestigationResult().suspected); UI.renderAll(); }
    });

    $("xmMethodSelect").addEventListener("change", e => { Actions.setCrossmatchMethod(e.target.value); UI.renderAll(); });
    $("btnAddDonorUnit").addEventListener("click", () => { Actions.addDonorUnit(); UI.renderAll(); });
    $("btnClearXmRxn")?.addEventListener("click", () => { Actions.clearCrossmatchReactions(); UI.renderAll(); UI.showToast("Cleared crossmatch reactions.", "info"); });
    $("btnXmGoTypeScreen")?.addEventListener("click", () => UI.switchTab("type-screen"));
    $("btnXmGoPheno")?.addEventListener("click", () => {
      UI.switchTab("investigation");
      window.requestAnimationFrame(() => $("phenotypeContainer")?.scrollIntoView({ behavior: "smooth", block: "center" }));
    });
    const xmTabEl = $("tab-crossmatch");
    xmTabEl?.addEventListener("change", e => {
      if (e.target.id === "chkHistoryIrregularAb") {
        Actions.setCrossmatchHistoryIrregularAb(e.target.checked);
        UI.renderAll();
      }
    });
    xmTabEl?.addEventListener("click", e => {
      const swBtn = e.target.closest("[data-set-xm-method]");
      if (swBtn) {
        const nextMethod = swBtn.dataset.setXmMethod;
        Actions.setCrossmatchMethod(nextMethod);
        UI.renderAll();
        UI.showToast(`Switched crossmatch method to ${nextMethod}.`, "info");
      }
    });
    const xmC = $("crossmatchContainer");
    xmC.addEventListener("input", e => {
      const inp = e.target.closest("[data-xm-unit]");
      if (!inp || inp.tagName !== "INPUT" || !Actions.updateDonorUnitField(inp.dataset.xmUnit, inp.dataset.xmField, inp.value)) return;
      Store.ui.activeFieldFocus = captureFocus(inp, inp.dataset.focusKey);
      UI.renderIncrementalUpdate(false);
    });
    xmC.addEventListener("change", e => {
      const sel = e.target.closest("select[data-xm-unit]");
      if (sel && Actions.updateDonorUnitField(sel.dataset.xmUnit, sel.dataset.xmField, sel.value)) UI.renderAll();
    });
    xmC.addEventListener("click", e => {
      const btn = e.target.closest("[data-remove-donor]");
      if (btn) { Actions.removeDonorUnit(btn.dataset.removeDonor); UI.renderAll(); }
    });
  }

  function bindDatEvents() {
    $("btnClearDat")?.addEventListener("click", () => {
      Actions.clearDat();
      UI.renderAll();
      UI.showToast("Cleared DAT & Differential DAT reactions.", "info");
    });
    $("chkPerformDiffDat")?.addEventListener("change", e => {
      Actions.setDatDiffPerformed(e.target.checked);
      UI.renderAll();
    });
  }

  function bindLibraryEvents() {
    $$("table.lib-table th.sortable").forEach(th => th.addEventListener("click", () => {
      const key = th.dataset.sortKey;
      Store.libraryUi.libSort = Store.libraryUi.libSort.key === key ? { key, dir: Store.libraryUi.libSort.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" };
      UI.renderLibraryTable();
    }));
    $("libSearch").addEventListener("input", UI.renderLibraryTable);
    $("libTypeFilter").addEventListener("change", UI.renderLibraryTable);
    $("libConcFilter").addEventListener("change", UI.renderLibraryTable);
    $("btnNewLot").addEventListener("click", () => UI.openNewLotEditor());
    $("btnRestoreDefaults").addEventListener("click", async () => {
      const { addedCount, totalExternal, saved } = await Actions.reloadExternalLibraryLots();
      if (totalExternal === 0) { UI.showToast("No antigram CSVs found in antigram_library/ (check manifest.json or library_bundle.js).", "warn"); return; }
      if (!addedCount) { UI.showToast(`All ${totalExternal} lot(s) from antigram_library/ are already in your library.`, "info"); return; }
      UI.renderLibraryTable(); UI.renderSettingsTab(); UI.renderAll();
      showSaveToast(saved, `Imported ${addedCount} missing lot(s) from antigram_library/.`, `Imported ${addedCount} lot(s) in memory, but browser storage save failed.`);
    });
    $("btnImportLot").addEventListener("click", () => $("fileImportLot").click());
    bindFileReader($("fileImportLot"), (text, name) => {
      try {
        const { lot, errors, needsMetadataReview } = Storage.parseImportedLotFile(text, name);
        if (errors.length > 0) {
          UI.openNewLotEditor(lot);
          const box = $("lotEditorCard").querySelector(".ed-validation-box");
          if (box) { box.classList.remove("hidden"); box.innerHTML = `<div class="validation-bar has-errors no-margin"><div class="validation-list">${errors.map(err => `<div class="val-item ERROR"><strong>${esc(err.location)}:</strong> ${esc(err.message)}</div>`).join("")}</div></div>`; }
          UI.showToast(`Import has ${errors.length} validation error(s). Review & fix in the editor before saving.`, "warn");
          return;
        }
        if (needsMetadataReview) {
          UI.openNewLotEditor(lot);
          UI.showToast("CSV imported into editor — confirm Reagent Name, Type, Concentration, Lot #, and Expiration before saving.", "info");
          return;
        }
        const saved = Actions.addLibraryLot(lot); UI.renderLibraryTable(); UI.renderSettingsTab(); UI.renderAll();
        showSaveToast(saved, `Imported ${lot.type} "${lot.name}" (${lot.cells.length} cells, ${lot.concentration}).`, `Imported ${lot.type} "${lot.name}" in memory, but browser storage save failed.`);
      } catch (err) { UI.showToast(`Import failed: ${err.message}`, "err"); }
    });

    const libTbody = $("libraryTableBody");
    const toggleRow = lotId => { if (Store.libraryUi.editingLotId !== lotId) { toggleSet(Store.libraryUi.expandedLotIds, lotId); UI.renderLibraryTable(); } };
    libTbody.addEventListener("keydown", e => {
      if (e.target.closest("button, input, select")) return;
      const tr = e.target.closest("tr.lib-lot-row");
      if (tr && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); toggleRow(tr.dataset.lotRow); }
    });
    libTbody.addEventListener("click", e => {
      const findLot = id => Store.library.find(l => l.id === id);
      const editBtn = e.target.closest("[data-lib-edit]");
      if (editBtn) {
        const lot = findLot(editBtn.dataset.libEdit); if (!lot) return;
        if (Store.libraryUi.editingLotId === lot.id) UI.guardUnsavedEditor(UI.closeEditorImmediate); else UI.openInlineLotEditor(lot);
        return;
      }
      const dupBtn = e.target.closest("[data-lib-dup]");
      if (dupBtn) {
        const r = Actions.duplicateLibraryLot(dupBtn.dataset.libDup); if (!r) return;
        UI.renderLibraryTable(); UI.renderSettingsTab(); UI.renderAll();
        showSaveToast(r.saved, `Duplicated lot as ${r.copy.lotNumber}.`, `Duplicated lot as ${r.copy.lotNumber} in memory, but browser storage save failed.`);
        return;
      }
      const jsonBtn = e.target.closest("[data-lib-json]");
      if (jsonBtn) {
        const lot = findLot(jsonBtn.dataset.libJson); if (!lot) return;
        Utils.downloadFile(`${Utils.sanitizeFilename(lot.lotNumber, "lot")}_antigram.json`, JSON.stringify(lot, null, 2), "application/json");
        UI.showToast(`Exported ${lot.lotNumber} as JSON.`, "ok"); return;
      }
      const csvBtn = e.target.closest("[data-lib-csv]");
      if (csvBtn) { const lot = findLot(csvBtn.dataset.libCsv); if (lot) { Storage.exportLotToCsv(lot); UI.showToast(`Exported ${lot.lotNumber} as CSV.`, "ok"); } return; }
      const delBtn = e.target.closest("[data-lib-del]");
      if (delBtn) {
        const lot = findLot(delBtn.dataset.libDel); if (!lot) return;
        UI.openConfirm("Delete Antigram Lot", `Delete "${lot.name}" (Lot ${lot.lotNumber}) from the library?`, () => {
          const r = Actions.deleteLibraryLot(lot.id); if (!r) return;
          UI.renderLibraryTable(); UI.renderSettingsTab(); UI.renderAll();
          showSaveToast(r.saved, `Deleted lot ${r.lot.lotNumber}.`, `Deleted lot ${r.lot.lotNumber} in memory, but browser storage save failed.`);
        });
        return;
      }
      if (!e.target.closest("button, input, select")) { const tr = e.target.closest("tr.lib-lot-row"); if (tr) toggleRow(tr.dataset.lotRow); }
    });
  }

  function bindSettingsEvents() {
    const settingsTab = $("tab-settings");
    const syncDirty = () => { Store.settingsUi.dirty = !Storage.areSettingsEqual(Store.settings, Store.settingsUi.draft); };
    const setFollowGlobal = ag => {
      const defInfo = CE.getDefaultRuleForAntigen(ag, Store.settingsUi.draft);
      if (defInfo.inheritsGlobal) delete Store.settingsUi.draft.antigenOverrides[ag];
      else Store.settingsUi.draft.antigenOverrides[ag] = { inheritGlobal: true };
    };
    const toggleAndRender = (set, key) => { toggleSet(set, key); UI.renderSettingsTab(); };

    const toggleSettingsSection = key => {
      toggleSet(Store.settingsUi.expandedSections, key);
      if (key === "library") {
        UI.syncLibrarySectionHeader();
        if (Store.settingsUi.expandedSections.has("library")) UI.renderLibraryTable();
      } else {
        UI.renderSettingsTab();
      }
    };

    settingsTab.addEventListener("keydown", e => {
      if (e.target.closest("#librarySectionBody, #lotEditorCard")) return;
      if (e.target.closest("button, input, select") || (e.key !== "Enter" && e.key !== " ")) return;
      const sec = e.target.closest("[data-settings-section]"), sys = e.target.closest("[data-sys-toggle]");
      if (sec) { e.preventDefault(); toggleSettingsSection(sec.dataset.settingsSection); }
      else if (sys) { e.preventDefault(); toggleAndRender(Store.settingsUi.expandedSystems, sys.dataset.sysToggle); }
    });

    settingsTab.addEventListener("click", e => {
      if (e.target.closest("#librarySectionBody, #lotEditorCard")) return;
      if (e.target.closest("#btnSaveSettingsTab")) {
        const saved = Actions.saveSettingsDraft(); UI.renderSettingsTab(); UI.renderAll();
        showSaveToast(saved, "Exclusion & marking settings saved and applied.", "Applied settings for this session, but browser storage save failed (quota or storage blocked)."); return;
      }
      if (e.target.closest("#btnDiscardSettings")) { Actions.discardSettingsDraft(); UI.renderSettingsTab(); UI.showToast("Discarded unsaved settings changes.", "info"); return; }
      if (e.target.closest("#btnResetAllSettings")) { Actions.resetSettingsDraftToDefaults(); UI.renderSettingsTab(); UI.showToast("Staged SOP defaults — click Save & Apply to confirm.", "info"); return; }
      if (e.target.closest("#btnClearCache")) {
        UI.openConfirm("Clear Browser Cache?", "This will erase all saved custom exclusion settings and custom/edited Antigram Library lots in this browser, reload all CSV lots from antigram_library/, and reset the current case.", () => Actions.clearAllCache(), { confirmText: "Clear Cache", confirmClass: "btn-danger" });
        return;
      }
      if (e.target.closest("#btnExpandAllSystems")) { Config.SYSTEM_GROUPS.forEach(s => Store.settingsUi.expandedSystems.add(s.name)); UI.renderSettingsTab(); return; }
      if (e.target.closest("#btnCollapseAllSystems")) { Store.settingsUi.expandedSystems.clear(); UI.renderSettingsTab(); return; }

      const catT = e.target.closest("[data-cat-toggle]"); if (catT) { toggleAndRender(Store.settingsUi.expandedCategories, catT.dataset.catToggle); return; }
      const agT = e.target.closest("[data-ag-toggle]"); if (agT) { toggleAndRender(Store.settingsUi.expandedAntigens, agT.dataset.agToggle); return; }
      const agR = e.target.closest("[data-ag-reset]"); if (agR) { delete Store.settingsUi.draft.antigenOverrides[agR.dataset.agReset]; syncDirty(); UI.renderSettingsTab(); return; }

      const rbBtn = e.target.closest("[data-rb-action]");
      if (rbBtn) {
        const { rbAction: action, rbScope: scopeType, rbKey: scopeKey } = rbBtn.dataset;
        const rule = UI.getOrMaterializeDraftRule(scopeType, scopeKey); if (!rule) return;
        const defType = (scopeType === "category" ? Boolean(Config.RULE_CATEGORIES.find(c => c.id === scopeKey)?.requiresAllele) : CE.supportsHomozygosity(scopeKey)) ? "hetero" : "any";
        const pwIdx = Number(rbBtn.dataset.pw), clIdx = Number(rbBtn.dataset.cl);
        if (action === "add-clause" && rule.pathways[pwIdx]) rule.pathways[pwIdx].push({ count: 1, type: defType });
        else if (action === "remove-clause" && rule.pathways[pwIdx]?.length > 1) rule.pathways[pwIdx].splice(clIdx, 1);
        else if (action === "add-pathway") rule.pathways.push([{ count: 1, type: defType }]);
        else if (action === "remove-pathway" && rule.pathways.length > 1) rule.pathways.splice(pwIdx, 1);
        UI.applyDraftRule(scopeType, scopeKey, rule); UI.renderSettingsTab(); return;
      }
      if (!e.target.closest("button, input, select")) {
        const sec = e.target.closest("[data-settings-section]"), sys = e.target.closest("[data-sys-toggle]");
        if (sec) toggleSettingsSection(sec.dataset.settingsSection);
        else if (sys) toggleAndRender(Store.settingsUi.expandedSystems, sys.dataset.sysToggle);
      }
    });

    settingsTab.addEventListener("input", e => {
      if (e.target.closest("#librarySectionBody, #lotEditorCard")) return;
      if (e.target.id === "settingsAgSearch") {
        Store.settingsUi.filterText = e.target.value;
        const pos = e.target.selectionStart ?? Store.settingsUi.filterText.length, q = Store.settingsUi.filterText.trim().toLowerCase();
        if (q) Config.SYSTEM_GROUPS.forEach(s => { if (s.name.toLowerCase().includes(q) || s.antigens.some(ag => ag.toLowerCase().includes(q))) Store.settingsUi.expandedSystems.add(s.name); });
        UI.renderSettingsTab();
        const searchEl = $("settingsAgSearch"); if (searchEl) { searchEl.focus(); searchEl.setSelectionRange(pos, pos); }
        return;
      }
      const cnt = e.target.closest(".rb-count");
      if (cnt) {
        const val = Math.floor(Number(cnt.value)); if (!Number.isFinite(val) || val < 1) return;
        const { rbScope: st, rbKey: sk, pw, cl } = cnt.dataset, rule = UI.getOrMaterializeDraftRule(st, sk);
        if (!rule?.pathways[Number(pw)]?.[Number(cl)]) return;
        rule.pathways[Number(pw)][Number(cl)].count = Math.min(20, val);
        UI.applyDraftRule(st, sk, rule);
        const prevEl = UI.findByDataset(settingsTab, "data-rb-preview", "rbPreview", `${st}:${sk}`);
        if (prevEl) prevEl.innerHTML = UI.buildRulePreviewHtml(rule, st === "category" ? "Applies to group:" : "");
        UI.syncSettingsDirtyBar(st, sk);
      }
    });

    settingsTab.addEventListener("change", e => {
      if (e.target.closest("#librarySectionBody, #lotEditorCard")) return;
      if (e.target.name === "setTabMarking") { Store.settingsUi.draft.stopMarkingWhenExcluded = e.target.value === "stop"; syncDirty(); UI.renderSettingsTab(); return; }
      if (e.target.id === "settingsModifiedOnlyChk") {
        Store.settingsUi.modifiedOnly = e.target.checked;
        if (Store.settingsUi.modifiedOnly) Config.SYSTEM_GROUPS.forEach(s => { if (s.antigens.some(ag => CE.getEffectiveRule(ag, Store.settingsUi.draft).isModified)) Store.settingsUi.expandedSystems.add(s.name); });
        UI.renderSettingsTab(); return;
      }
      const rbTarget = e.target.closest(".rb-count, .rb-type, .rb-lowfreq");
      if (rbTarget) {
        const { rbScope: st, rbKey: sk, pw, cl } = rbTarget.dataset, rule = UI.getOrMaterializeDraftRule(st, sk); if (!rule) return;
        if (rbTarget.classList.contains("rb-lowfreq")) rule.lowFreq = rbTarget.checked;
        else {
          const clause = rule.pathways[Number(pw)]?.[Number(cl)]; if (!clause) return;
          if (rbTarget.classList.contains("rb-count")) { const n = Math.floor(Number(rbTarget.value)); clause.count = Number.isFinite(n) ? Math.max(1, Math.min(20, n)) : 1; }
          else clause.type = rbTarget.value;
        }
        UI.applyDraftRule(st, sk, rule); UI.renderSettingsTab(); return;
      }

      const catSel = e.target.closest("[data-cat-preset]");
      if (catSel) {
        const cat = Config.RULE_CATEGORIES.find(c => c.id === catSel.dataset.catPreset), val = catSel.value; if (!cat) return;
        const existing = cat.antigens.filter(ag => hasOwn(Store.settingsUi.draft.antigenOverrides || {}, ag));
        const runOrConfirm = (cond, title, msg, confirmText, confirmClass, fn) =>
          cond ? UI.openConfirm(title, msg, fn, { confirmText, confirmClass, onCancel: () => UI.renderSettingsTab() }) : fn();

        if (val === "__reset__") {
          runOrConfirm(existing.length > 0, `Reset ${cat.name}?`, `This group has ${existing.length} per-antigen custom override(s) (${existing.join(", ")}). Resetting this group will clear those custom overrides and restore SOP defaults.`, "Reset Group & Clear Overrides", "btn-danger", () => {
            if (cat.isGlobalCategory) Store.settingsUi.draft.globalDosageRule = Config.buildDefaultSettings().globalDosageRule;
            cat.antigens.forEach(ag => { delete Store.settingsUi.draft.antigenOverrides[ag]; });
            syncDirty(); UI.renderSettingsTab();
          });
        } else if (val === "follow_global") {
          runOrConfirm(existing.length > 0, `Overwrite Per-Antigen Overrides in ${cat.name}?`, `This group has custom override(s) on ${existing.join(", ")}. Applying "Follow Global" to the group will replace them.`, "Overwrite Group Overrides", "btn-primary", () => {
            cat.antigens.forEach(ag => { if (CE.supportsHomozygosity(ag)) setFollowGlobal(ag); });
            syncDirty(); UI.renderSettingsTab();
          });
        } else {
          const preset = Config.RULE_PRESETS.find(p => p.key === val);
          if (preset) runOrConfirm(!cat.isGlobalCategory && existing.length > 0, `Overwrite Per-Antigen Overrides in ${cat.name}?`, `This group has custom override(s) on ${existing.join(", ")}. Applying "${preset.label}" to the group will replace those per-antigen overrides.`, "Overwrite Group Overrides", "btn-primary", () => {
            UI.applyDraftRule("category", cat.id, preset.makeRule()); UI.renderSettingsTab();
          });
        }
        return;
      }

      const sysSel = e.target.closest("[data-sys-quick]");
      if (sysSel?.value) {
        const sys = Config.SYSTEM_GROUPS.find(s => s.name === sysSel.dataset.sysQuick), val = sysSel.value; if (!sys) return;
        if (val === "__reset__") {
          sys.antigens.forEach(ag => { delete Store.settingsUi.draft.antigenOverrides[ag]; });
          syncDirty(); UI.renderSettingsTab(); UI.showToast(`Staged reset for ${sys.name} system.`, "info"); return;
        }
        const isGlobal = val === "follow_global", preset = isGlobal ? null : Config.RULE_PRESETS.find(p => p.key === val);
        if (!isGlobal && !preset) return;
        const applied = [], skipped = [];
        sys.antigens.forEach(ag => {
          if ((isGlobal || preset.requiresAllele) && !CE.supportsHomozygosity(ag)) { skipped.push(ag); return; }
          if (isGlobal) setFollowGlobal(ag); else UI.setDraftAntigenOverride(ag, preset.makeRule());
          applied.push(ag);
        });
        syncDirty(); UI.renderSettingsTab();
        const label = isGlobal ? "Global rule" : `"${preset.shortLabel}"`;
        UI.showToast(skipped.length ? `Applied ${label} to ${applied.join(", ")} (skipped non-allelic: ${skipped.join(", ")}).` : `Applied ${label} to ${sys.name} system.`, "info");
        return;
      }

      const agSel = e.target.closest("[data-ag-preset]");
      if (agSel) {
        const ag = agSel.dataset.agPreset, val = agSel.value;
        if (val === "follow_global") { setFollowGlobal(ag); syncDirty(); UI.renderSettingsTab(); return; }
        const preset = Config.RULE_PRESETS.find(p => p.key === val);
        if (preset) { UI.applyDraftRule("antigen", ag, preset.makeRule()); UI.renderSettingsTab(); }
      }
    });
  }

  /* MODULE 8: INITIALIZE WORKBENCH */
  async function initApp() {
    UI.syncAppBranding();
    UI.syncHeaderHeightOffset();
    if (bootState.isFileBoot && bootState.bootBundle.lots.length > 0) {
      Actions.syncExternalLibraryLots(bootState.bootBundle.lots, { respectPreviouslySeeded: true, version: bootState.bootBundle.version });
    }
    Actions.reconcileActiveLots();
    bindNavigationAndModalEvents();
    bindCaseHeaderEvents();
    bindAntigramAndQuickGradeEvents();
    bindPhenotypingAndCrossmatchEvents();
    bindDatEvents();
    bindLibraryEvents();
    bindSettingsEvents();
    UI.renderAll();
    UI.renderSettingsTab();
    UI.renderLibraryTable();
    if (!bootState.isFileBoot) {
      const bootSync = await Actions.hydrateExternalLibraryOnStartup();
      if (bootSync.addedCount > 0 || bootSync.updatedCount > 0) {
        UI.renderLibraryTable();
        UI.renderSettingsTab();
        UI.renderAll();
      }
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initApp);
  else initApp();

  Object.assign(TM, { initApp });
})(window.TM = window.TM || {});
