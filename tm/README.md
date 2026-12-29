# Transfusion Medicine Workbench (`index.html`)

A self-contained, local-first clinical immunohematology workstation for **Type & Screen**, **Antibody Identification**, **Red Cell Phenotyping**, **Crossmatch (Immediate Spin & Tube IAT)**, **Direct Antiglobulin Test (DAT & Differential DAT)**, and **Settings & Antigram Library Management** — organized as plain HTML/CSS/JS (`index.html`, `styles.css`, and `js/`) with zero build tools required and automatic startup loading from [`antigram_library/`](antigram_library/README.md).

All patient data, reactions, custom exclusion rules, and library edits stay strictly in your browser (`localStorage`); no backend server or external network requests are required.

---

## Quick Start

You can open `index.html` either directly from disk or over a local web server:

1. **Direct (`file://`, zero setup):** Double-click `index.html` to open it in any modern browser. On startup, `index.html` loads all CSV antigrams from `antigram_library/library_bundle.js` and parses them through the same CSV importer used for manual uploads.
2. **Local HTTP server (`http://` / `https://`, live CSV reads):**
   ```bash
   python3 -m http.server 8000
   ```
   Then open `http://localhost:8000`. Over HTTP/HTTPS, `index.html` fetches `antigram_library/manifest.json` and reads every `.csv` file live from `antigram_library/` (falling back to `library_bundle.js` if offline).

---

## Workspace Structure

```text
.
├── index.html                         # Semantic HTML layout (loads styles.css & js/*.js)
├── styles.css                         # Application & print stylesheet
├── js/                                # Modular application scripts (shared window.TM namespace, file://-safe)
│   ├── config.js                      # Shared helpers, SOP constants, Config & Utils
│   ├── clinical-engine.js             # Pure ClinicalEngine (ABO/Rh, exclusions, Rule of 3, pheno, XM)
│   ├── storage.js                     # Browser storage, bare-CSV/JSON import & export, external library loader
│   ├── store.js                       # Application state (Store) & state transitions (Actions)
│   ├── ui.js                          # DOM renderers, Ortho-style antigram grid, modals & live patchers
│   └── events.js                      # Event delegation, keyboard bench navigation & initApp()
├── README.md                          # This guide
└── antigram_library/                  # External reagent RBC antigram CSV library (60 lots)
    ├── README.md                      # Naming/lot conventions & immunohematology criteria
    ├── manifest.json                  # File index for HTTP/HTTPS live CSV startup loading
    ├── library_bundle.js              # Bundled CSV payload for file:// & offline startup loading
    ├── build_library_index.py         # Rebuilds manifest.json & library_bundle.js from *.csv
    ├── screen_0.8/                    # 10 × 0.8% 2-cell Screens (8SR2701-8SR2710)
    ├── screen_3-5/                    # 10 × 3-5% 3-cell Screens (3SR2701-3SR2710)
    ├── panel_0.8/                     # 10 × 0.8% 11-cell Panel A (8PA2701-8PA2710)
    ├── panel_3-5/                     # 10 × 3-5% 11-cell Panel A (3PA2701-3PA2710)
    ├── selected_cells_0.8/            # 10 × 0.8% 11-cell Panel B (8PB2701-8PB2710, paired with Panel A)
    └── selected_cells_3-5/            # 10 × 3-5% 11-cell Panel B (3PB2701-3PB2710, paired with Panel A)
```

---

## Core Features & Workflow

### 1. Type and Screen Tab
- **Case & Specimen Documentation:** Patient/donor demographics (Name, MRN, TS#, Specimen Type: `Adult Patient` / `Neonate` / `Donor`, Collection & Testing Dates, Tech Initials, and recent-transfusion phenotyping eligibility flag). A sticky summary bar stays docked as you scroll.
- **ABO & Rh (D) Typing:** Tube forward (`Anti-A`, `Anti-B`, `Anti-A,B`), reverse (`A1`, `B` cells), `Anti-D` + Rh control, automatic ABO/Rh discrepancy detection, and Weak D (`IAT` + Check Cells) workflow when indicated.
- **Antibody Screen:** Supports **GEL IAT** (`0.8%` cells: `[GEL]`), **LISS Tube** (`3-5%`: `[37°C, AHG, CC]`), **Saline (SIAT)** (`3-5%`: `[37°C, AHG, CC]`), and **PEG Tube** (`3-5%`: `[AHG, CC]`). Validates concentration match, lot expiration, phase completeness, and Check Cell grades (`≥ 2+` on negative AHG).
- **Quick Bench Entry:** Keyboard navigation (`Enter`, arrow keys) plus one-click reaction grade pills (`0`, `Wk`, `M+`, `1+`, `2+`, `3+`, `4+`, `mf`, `H`, `/`).

### 2. Antibody Investigation Tab
- **Type & Screen Summary:** Inherits ABO/Rh and screen reactions; automatically uses non-reacting screen cells for follow-up antibody exclusions and Rule of 3 counting (with donor-ID deduplication).
- **Antibody Panel & Autocontrol:** Interactive Ortho-style antigram grid with enzyme-sensitive column shading (`Fya`, `Fyb`, `Xga`, `S`, `s`, `M`, `N`), positive row highlighting, automatic zygosity overlays (`/` heterozygous/non-allelic, `X` homozygous), and top-row exclusion symbols (`X` excluded, `O` remaining, `■` low-frequency).
- **Selected Cells Modal:** Pick individual donor cells from saved `Selected Cells` lots matching your testing method (`0.8%` vs `3-5%`), with visual hints showing which remaining CROs each donor cell can exclude homozygously.
- **Clinical Interpretation & Rule of 3 Engine:** Computes exact matching single- and multi-antibody combinations (with combo selector when multiple explanations fit), tracks Remaining CROs (Cannot Rule Outs), flags clinical discrepancies, and tracks **Rule of 3** (`≥ 3` antigen-positive reacting cells and `≥ 3` antigen-negative non-reacting cells, deduplicated by Donor ID).
- **Red Cell Phenotyping:** Per-antigen antisera worksheets (`IS`, `RT`, `37°C`, `IAT`) with patient, positive/negative control QC validation, built-in donor unit management (add, edit Unit # / ABO/Rh, and remove candidate donor segments right in Phenotyping — two-way synced with the Crossmatch tab), and one-click presets (`+ Add Suspected Antibodies`, `+ Add Remaining CROs`, `+ Long-Term Panel`). Valid patient `Ag+` phenotypes automatically exclude the corresponding CRO.

### 3. Crossmatch Tab
- **Eligibility & Clinical Context:** Inherits Patient ABO/Rh, Antibody Screen status, and required antigen-negative phenotypes from Type & Screen and Antibody Investigation, with a documented history-of-irregular-antibodies flag to enforce Immediate Spin (IS) vs. IAT Crossmatch eligibility per SOP.
- **Immediate Spin Crossmatch (IS XM):** Macroscopic room-temperature spin (`[I.S.]`), permitted only when the Antibody Screen is Negative and there is no history of irregular antibodies.
- **IAT Crossmatch (Tube Method):** Supports `Saline (SIAT)` (`[37°C, AHG, CC]`), `LISS` (`[37°C, AHG, CC]`), and `PEG` (`[AHG, CC]`); displays SOP suspension/crossmatch tube labels and verifies that each donor unit is serologically non-reactive (with valid Check Cells `≥ 2+`) and phenotypically negative for all identified antibodies and remaining CROs.

### 4. DAT Tab
- **Polyspecific DAT & Saline Control:** Records Immediate and 5-minute room-temperature incubation readings in parallel for Polyspecific AHG (`poly`) and Saline Control (`sal`), validates IgG-coated Check Cells (`≥ 2+`) on negative Poly tubes, and reports **Negative** or **Unable to report** (when Saline Control is positive) per SOP.
- **Differential DAT (Monospecific Anti-IgG & Anti-C3):** Automatically opens when Polyspecific AHG is positive with a negative Saline Control; enforces Check Cells (`≥ 2+`) on negative Anti-IgG, 5-minute RT enhancement and Check Cells (`≥ 2+`) on negative Anti-C3, and generates the final DAT Interpretation (**Positive due to IgG**, **Positive due to C3**, or **Positive due to IgG and C3**).

### 5. Settings Tab
- **Clinical Policy (Exclusion & Marking):** Configure the **Global Dosage Exclusion Rule** (default: `2 Homo`), category rules (`Kell Major`, `RhD`, `Non-Dosage`, `Low-Frequency`), or per-antigen overrides with AND/OR pathways (e.g., `1 Homo OR 2 Hetero`), plus zygosity marking behavior (stop marking when excluded vs. mark all negative cells).
- **Reagent Library (Antigram Library):** Collapsible section for managing saved Panels, Screens, and Selected Cells lots — startup auto-import from `antigram_library/`, search/filter/sort, expandable antigram previews, inline/new lot matrix editor, CSV/JSON import & export, and **Reload Library Folder**. Changes to the library save immediately.
- **System & Storage (Browser Storage & Cache):** **Clear Cache** erases saved browser settings and library modifications, then reloads all CSV lots fresh from `antigram_library/`.

### Case Export, Import & Print
- **Print / Save PDF:** Dedicated print layout for clinical documentation.
- **Export CSV:** Downloads a plain-text CSV worksheet summarizing patient demographics, ABO/Rh, screen, panel, selected cells, interpretation, phenotyping, crossmatch, and DAT results.
- **Export / Import Case JSON:** Saves and restores full case state (including lot snapshots and custom exclusion settings). You can also drag and drop a `.json` case file anywhere onto the workbench window to import it.

---

## Managing `antigram_library/` CSVs

Whenever you **add, edit, or delete** `.csv` files inside `antigram_library/`:

1. Regenerate `manifest.json` and `library_bundle.js`:
   ```bash
   python3 antigram_library/build_library_index.py
   ```
2. Reload `index.html`:
   - **Updated or newly added CSVs** (detected via the `version` hash in `manifest.json` / `library_bundle.js`) automatically sync into your browser on startup without overwriting unrelated custom lots you created manually.
   - **Intentionally deleted lots** stay deleted across refreshes (for the same library version) until you click **Reload Library Folder** (in the Antigram Library tab) or **Clear Cache** (in Settings).

See [`antigram_library/README.md`](antigram_library/README.md) for the exact CSV schema, naming/lot conventions, and biological design criteria.

---

## Development & Static Analysis

Running the workbench in a browser still requires zero build tools. For development, install the pinned devDependency (`@biomejs/biome`) once, which also configures `.githooks/pre-commit`:

```bash
npm install      # installs @biomejs/biome and sets core.hooksPath=.githooks
npm run lint     # runs Biome lint + scripts/lint-project.mjs (TM contract & Python AST check)
npm test         # runs node --test tests/*.test.mjs
npm run check    # runs npm run lint && npm test
```
