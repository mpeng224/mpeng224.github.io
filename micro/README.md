# Microbiology Workbench (`micro`)

A self-contained, local-first static web app for pre-analytical specimen triage, culture correlation, bench isolate identification, CLSI M100-Ed36 antimicrobial susceptibility testing (AST), cascade and selective reporting, and MDRO confirmatory assays.

All patient data stays in memory during the session unless exported as JSON. The breakpoint library and reporting policy persist in browser `localStorage`.

## Quick start

1. **Direct (`file://`, zero setup):** Double-click `index.html`. Startup loads the 7 CLSI M100-Ed36 CSV tables from `clsi_library/library_bundle.js`.
2. **Local HTTP server (live CSV reads):**
   ```bash
   python3 -m http.server 8000
   ```
   Open `http://localhost:8000`. Over HTTP, `index.html` fetches `clsi_library/manifest.json` and every CSV file in `clsi_library/`.

## Workspace layout

| Path | Purpose |
| --- | --- |
| `index.html` | Semantic HTML shell loading `clsi_library/library_bundle.js` and `js/*.js`. |
| `styles.css` | Shared `tm` design tokens, responsive container tables, and landscape print worksheet. |
| `js/config.js` | Specimen sources, containers, 24 BCIT organisms, Etest ladder, settings defaults, and helpers. |
| `js/clinical-engine.js` | Pure `Micro.CE` rules engine for pre-analytics, Q-score, correlation, ID matching, AST, and MDRO assays. |
| `js/storage.js` | `localStorage` persistence, CLSI CSV parser/exporter, case JSON export, and AST worksheet CSV export. |
| `js/store.js` | Session state (`Micro.Store`) and state transitions (`Micro.Actions`). |
| `js/ui.js` | Auto-escaping `html` template, keyed DOM morpher, and all 5 tab renderers. |
| `js/events.js` | Event delegation, quick-entry pills, keyboard navigation, drag-and-drop import, and startup loader. |
| `clsi_library/` | 7 CLSI M100-Ed36 CSV breakpoint tables plus `build_library_index.py`, `manifest.json`, and `library_bundle.js`. |
| `scripts/lint-project.mjs` | Contract linter checking `window.Micro` load order, Python AST, and CSV bundle hash parity. |
| `tests/` | Zero-dependency `node:test` unit test suites running against `js/` via `node:vm`. |

## Rebuilding the CLSI library bundle

After adding, editing, or deleting any CSV file in `clsi_library/`, run:

```bash
python3 clsi_library/build_library_index.py
```

## Checks

```bash
npm install
npm run check
```

`npm run check` runs `biome lint .`, `node scripts/lint-project.mjs`, and `node --test tests/*.test.mjs`.
