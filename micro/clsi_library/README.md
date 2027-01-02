# CLSI M100-Ed36 Breakpoint Library

This folder holds the external CSV breakpoint tables loaded automatically by `micro/index.html` on startup.

## Files

- `2A_enterobacterales.csv` — CLSI Table 2A-1 (Enterobacterales excluding *Salmonella*/*Shigella* exceptions)
- `2B1_pseudomonas_aeruginosa.csv` — CLSI Table 2B-1 (*Pseudomonas aeruginosa*)
- `2C_staphylococcus.csv` — CLSI Table 2C (*Staphylococcus* spp.; species overrides for CoNS FOX/OX applied in `js/clinical-engine.js`)
- `2D_enterococcus.csv` — CLSI Table 2D (*Enterococcus* spp.; includes high-level aminoglycoside synergy agents)
- `2E_haemophilus.csv` — CLSI Table 2E / Table 1E (*Haemophilus influenzae* and *H. parainfluenzae*)
- `2G_streptococcus_pneumoniae.csv` — CLSI Table 2G (*Streptococcus pneumoniae*; 3-breakpoint penicillin engine applied in `js/clinical-engine.js`)
- `2H1_beta_hemolytic_strep.csv` — CLSI Table 2H-1 (beta-hemolytic *Streptococcus* spp., large-colony pyogenic)

## Rebuilding the index and offline bundle

After adding, editing, or deleting any CSV file in this folder, run:

```bash
python3 clsi_library/build_library_index.py
```

This regenerates `manifest.json` (used over HTTP/HTTPS) and `library_bundle.js` (used over `file://` and offline fallback). The contract linter (`scripts/lint-project.mjs`) fails if either generated artifact is out of sync with the on-disk CSV files.

## Format

Metadata comment lines precede the header row:
`# Table`, `# Name`, `# Group`, `# MediaKB`, `# MediaMIC`, `# Atmosphere`, `# TempC`, `# HoursKB`, `# HoursMIC`, `# Edition`.

Required CSV columns:
`code,agent,drugClass,tier,diskContent,kbS,kbILow,kbIHigh,kbR,kbIType,micS,micILow,micIHigh,micR,micIType,urineCaret,siteRule,surrogateOf,notes`
