# Hematology & Hemostasis Workbench (`heme`)

A self-contained, local-first static web app for pre-analytical specimen checks, automated CBC and red cell indices, peripheral blood film (PBF) morphology and WBC differentials, manual hemocytometry, body fluids, reticulocyte counts, and coagulation and hemostasis interpretation.

All patient case data stays in memory during the session unless you export it as JSON. Reference intervals and clinical policy settings persist in browser `localStorage`.

## Quick start

1. **Direct (`file://`, zero setup):** Double-click `index.html`. Startup loads the 7 Canadian SI reference interval CSV tables from `reference_library/library_bundle.js`.
2. **Local HTTP server (live CSV reads):**
   ```bash
   python3 -m http.server 8000
   ```
   Open `http://localhost:8000`. Over HTTP, `index.html` fetches `reference_library/manifest.json` and each CSV file in `reference_library/`.

## Workspace layout

| Path | Purpose |
| --- | --- |
| `index.html` | Semantic HTML shell loading `reference_library/library_bundle.js` and `js/*.js`. |
| `styles.css` | Design tokens, responsive container tables, and landscape print worksheet. |
| `js/config.js` | Population profiles, tube and specimen registries, differential cells, poikilocytes, defaults, and helpers. |
| `js/clinical-engine.js` | Pure `Heme.CE` rules engine for pre-analytics, CBC indices, Rule of Three, nRBC correction, PBF, manual counts, body fluids, mixing studies, ISTH DIC, and 4Ts HIT. |
| `js/storage.js` | `localStorage` persistence, CSV parser and exporter, case JSON export, worksheet CSV export, and plain-text clinical summary builder. |
| `js/store.js` | Session state (`Heme.Store`), safe imports, inline reference library editor state, and state transitions (`Heme.Actions`). |
| `js/ui.js` | Auto-escaping `html` template, keyed DOM morpher, SVG histogram preview, and all 5 tab renderers. |
| `js/events.js` | Event delegation, keyboard navigation, bench differential key tally, drag-and-drop JSON import, and startup loader. |
| `reference_library/` | 7 Canadian SI reference interval CSV tables plus `build_library_index.py`, `manifest.json`, and `library_bundle.js`. |
| `scripts/lint-project.mjs` | Contract linter checking `window.Heme` load order, Python AST syntax, and CSV bundle hash parity. |
| `tests/` | Zero-dependency `node:test` unit and cross-tab scenario suites running against `js/` via `node:vm`. |

## Tabs and clinical scope

1. **Specimen & CBC:** Demographics (with collection date, tech initials, and adult-male/pregnancy mismatch guard), population-specific Canadian SI reference intervals (Adult Combined, Adult Male, Adult Female, Newborn, Pediatric, Pregnancy 3rd Trimester, Elderly), tube, integrity, and stability checks, irreplaceable body fluid hold rule, in-person mislabel resolution, EDTA citrate x1.1 platelet recollection with smear-check toggle, automated CBC and indices, Rule of Three, nRBC WBC correction, 24 h delta checks, critical alerts, profile-aware RBC histogram ticks, and action bar (`Import JSON`, `Export JSON`, `Export Worksheet CSV`, `Copy Summary`, `Print / PDF`).
2. **PBF & Differential:** Wedge smear and Wright-Giemsa troubleshooting, WBC and platelet monolayer estimate QC, 100/200-cell differential with live CSV reference intervals, absolute-count flags using corrected WBC when triggered, bench key tally, BCIT two-tier and ICSH 2015 poikilocyte auto-grading, schistocyte, blast, Auer rod, hairy cell, parasitemia, and platelet-clump alerts, iron, B12, folate, hemolysis, and TMA markers, and synthesis incorporating manual reticulocyte counts when Tab 1 is blank.
3. **Manual & Body Fluids:** Neubauer hemocytometer side-to-side QC (at most 10%), live `RI-BF-MAN` limits, fluid appearance notes, CSF traumatic tap WBC correction (with optional peripheral blood override and RBC QC-fail warning), 5-part and 2-part cytospin differential validation, synovial crystal notes, manual reticulocyte duplicate QC (at most 25%), CRC and RPI, microhematocrit QC, Westergren ESR stability, and CLSI H21 high-Hct (>0.55) citrate adjustment calculator.
4. **Hemostasis & Coag:** 2-level q8h QC fail hold blocking UI, summary bar, exports, and mixing studies, PT, auto-INR, aPTT, TT, Reptilase, Fibrinogen, D-dimer, Anti-Xa, and ADAMTS-13 with pathway localization and clinical bleeding and thrombosis history toggles, 1:1 mixing study (Rosner ICA, Chang percent correction, and 2 h incubated time-dependent FVIII inhibitor), ISTH Overt DIC gated on underlying disorder, 4Ts HIT score, and TMA/MAHA cross-synthesis with Tab 2.
5. **Settings:** Configurable clinical thresholds with dirty-state banner and diff confirmation modal, searchable, sortable, and expandable reference interval library with inline row editing (`Edit`, `Save`, and `Cancel` with numeric and bound validation), CSV import, export, and reload, and Clear Cache reset.

## Rebuilding the reference library bundle

After adding, editing, or deleting any `.csv` file in `reference_library/`, run:

```bash
python3 reference_library/build_library_index.py
```

## Checks

```bash
npm install
npm run check
```

`npm run check` runs `biome lint .`, `node scripts/lint-project.mjs`, and `node --test tests/*.test.mjs`.
