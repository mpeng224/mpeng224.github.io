# Reference Library (`reference_library/`)

Curated Canadian SI hematology, differential, population-specific, coagulation, and body fluid reference intervals plus manual QC limits used by the Hematology & Hemostasis Workbench.

## CSV Schema

Each file uses optional `# Key,Value` metadata lines followed by a 9-column header:

```csv
# Table,RI-CBC-AC
# Name,CBC & Differential — Adult Combined (BCIT Default)
# Category,CBC & Differential
# Population,adult_combined
# UnitSystem,Canadian SI
# Edition,BCIT MLS 2300/3300 & Rodak's 7th ed.
code,name,unit,refLow,refHigh,critLow,critHigh,deltaRule,notes
```

## Rebuilding the Offline Bundle

After adding, editing, or deleting any `.csv` file in `reference_library/`, regenerate `manifest.json` and `library_bundle.js`:

```bash
python3 reference_library/build_library_index.py
```

`scripts/lint-project.mjs` enforces SHA-256 hash parity between the CSV files, `manifest.json`, and `library_bundle.js`.
