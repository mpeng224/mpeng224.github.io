# Antigram Library (`antigram_library/`)

This directory contains **60 realistic reagent red blood cell (rRBC) antigram CSV files** (10 distinct lots for each of the 6 `(Category × Concentration)` permutations), formatted identically to the CSV import/export specification of [index.html](../index.html) (`Storage.exportLotToCsv` / `Storage.parseImportedLotFile`).

## Folder Structure & Inventory

| Folder | Type (`# Type`) | Concentration (`# Concentration`) | Cells / Lot | Lots | Lot Range |
| :--- | :--- | :--- | :---: | :---: | :--- |
| `screen_0.8/` | `Screen` | `0.8%` | 2 | 10 | `8SR2701` – `8SR2710` |
| `screen_3-5/` | `Screen` | `3-5%` | 3 | 10 | `3SR2701` – `3SR2710` |
| `panel_0.8/` | `Panel` | `0.8%` | 11 | 10 | `8PA2701` – `8PA2710` |
| `panel_3-5/` | `Panel` | `3-5%` | 11 | 10 | `3PA2701` – `3PA2710` |
| `selected_cells_0.8/` | `Selected Cells` | `0.8%` | 11 | 10 | `8PB2701` – `8PB2710` |
| `selected_cells_3-5/` | `Selected Cells` | `3-5%` | 11 | 10 | `3PB2701` – `3PB2710` |

**Total:** 60 CSV files, 490 globally unique Group O donor cells.

### Startup Auto-Import Files
- `manifest.json` — Versioned index of all CSV paths used by `index.html` to `fetch()` live CSVs when served over `http://` or `https://`.
- `library_bundle.js` — Generated script bundle (`window.ANTIGRAM_LIBRARY_BUNDLE`) enabling zero-click startup loading when `index.html` is opened directly via `file://` (and offline fallback).
- `build_library_index.py` — Rebuilds both `manifest.json` and `library_bundle.js` from all `*.csv` files in this folder:
  ```bash
  python3 antigram_library/build_library_index.py
  ```

---

## Naming & Lot Number Conventions

### 1. Antigram Reagent Name (`# Name`)
Format: `<Concentration> <Category Label> - Set <NN>`

| Category (`# Type`) | Concentration | Example Reagent Names |
| :--- | :--- | :--- |
| `Screen` (2-cell Gel IAT) | `0.8%` | `0.8% Screen - Set 01` … `0.8% Screen - Set 10` |
| `Screen` (3-cell Tube) | `3-5%` | `3-5% Screen - Set 01` … `3-5% Screen - Set 10` |
| `Panel` (11-cell Gel IAT) | `0.8%` | `0.8% Panel A - Set 01` … `0.8% Panel A - Set 10` |
| `Panel` (11-cell Tube) | `3-5%` | `3-5% Panel A - Set 01` … `3-5% Panel A - Set 10` |
| `Selected Cells` (11-cell Gel IAT) | `0.8%` | `0.8% Panel B - Set 01` … `0.8% Panel B - Set 10` |
| `Selected Cells` (11-cell Tube) | `3-5%` | `3-5% Panel B - Set 01` … `3-5% Panel B - Set 10` |

### 2. Lot Number (`# Lot`)
Format: **`[C][TT][YY][NN]`** (7-character alphanumeric code, modeled on commercial blood bank lot codes)

- **`[C]` — Concentration code:**
  - `8` = `0.8%` (Gel IAT suspension)
  - `3` = `3-5%` (Tube LISS / SIAT / PEG suspension)
- **`[TT]` — Reagent Category code:**
  - `SR` = **Sc**reen
  - `PA` = **P**anel **A** (primary antibody ID panel)
  - `PB` = **P**anel **B** (paired supplemental / selected cells panel)
- **`[YY]` — Expiration Year:** `27` (2027 series; staggered month-end expiration dates `2027-03-31` through `2027-12-31`)
- **`[NN]` — Sequence Number:** `01` through `10`

### 3. File Naming & Donor IDs
- **CSV Filename:** `<LotNumber>_antigram.csv` (e.g., `8PA2701_antigram.csv`, `3PB2707_antigram.csv`), matching `index.html`'s exact `Storage.exportLotToCsv()` download filename.
- **Donor IDs:** 6-digit numeric donor identifiers partitioned by category/concentration (`510xxx`–`519xxx` for 0.8% Screens, `530xxx`–`539xxx` for 3-5% Screens, `610xxx`–`619xxx` for 0.8% Panel A, `630xxx`–`639xxx` for 3-5% Panel A, `710xxx`–`719xxx` for 0.8% Panel B, `730xxx`–`739xxx` for 3-5% Panel B) — 100% unique across all 490 cells so no cell is ever skipped by donor deduplication when combining Screen + Panel A + Panel B.

---

## CSV Format (`index.html` Import/Export Specification)

Every file is encoded as **plain UTF-8** (no BOM, `\n` line endings) with **bare antigen values** (`+`, `+s`, `+w`, `0`, `/`) for easy reading and manual editing in plain text editors, matching `Utils.csvEscape` and `Storage.exportLotToCsv` in `index.html`:

1. Metadata rows (`# Name`, `# Type`, `# Concentration`, `# Lot`, `# Exp`) — ensures one-click direct import via **Antigram Library → Import Lot (CSV / JSON)** without triggering metadata review.
2. Header row (`Cell,Rh-hr,Donor` followed by all 28 `Config.STANDARD_ANTIGENS`: `D,C,E,c,e,f,Cw,V,K,k,Kpa,Kpb,Jsa,Jsb,Fya,Fyb,Jka,Jkb,Xga,Lea,Leb,S,s,M,N,P1,Lua,Lub`).
3. One row per donor cell (`Cell` numbered `1..N`).

---

## Real-World Immunohematology Design Criteria & Panel A / Panel B Pairing

1. **FDA 21 CFR 660.33 Mandatory Antigens:** Every lot (including 2-cell screens) expresses all 18 required common antigens (`D, C, E, c, e, K, k, Fya, Fyb, Jka, Jkb, Lea, Leb, P1, M, N, S, s`).
2. **Rh-hr Genetics & Linkage:** Antigens `D, C, E, c, e, f, Cw, V` strictly follow true Fisher-Race haplotypes:
   - Compound antigen `f` (`ce`) is `+` if and only if `c` and `e` are in *cis* (`Ror`, `RoRo`, `r'r`, `r''r`, `rr`), and `0` when *trans* (`R1R2`) or absent (`R1R1`, `R1wR1`, `R2R2`, `RzR1`, `RzR2`, `r'r'`, `r''r''`).
   - `Cw+` is paired exclusively with `R1wR1`; `V+` appears only on *cis*-`ce` donors (`Ror`, `RoRo`, or African-descent `rr`).
3. **Ancestry & Haplotype Realism:**
   - `Fy(a-b-)` and `Jsa+` appear strictly on African-descent `Ror`/`RoRo` (or African-descent `rr`) profiles, often co-occurring with `Le(a-b-)` and `V+`.
   - `MNS` phenotypes derive from realistic diploid haplotype pairs (`MS`, `Ms`, `NS`, `Ns`); `Le(a+b+)` and rare double-null phenotypes are excluded; cis-repulsive Kell low-frequency variants (`K`, `Kpa`, `Jsa`) are kept mutually exclusive per cell; `P1` uses realistic `+s`, `+`, `+w`, and `0` strength notation.
4. **Category-Specific Design & Paired Panel A / Panel B Complementarity:**
   - **0.8% Screen (2 cells) & 3-5% Screen (3 cells):** Realistic `Jsa = /` (untested), Selectogen/Surgiscreen Rh skeletons (`R1R1`/`R1wR1` + `R2R2`, plus `rr` for 3-5%), and homozygous expression across core dosage antigens.
   - **Panel A (11 cells):** Commercial primary panel architecture (`R1wR1`, `R1R1`, `R2R2`, `Ror`, `r'r`, `r''r`, `rr`) with pairwise-distinct common-antigen columns, D-negative sub-panel homozygosity, a realistic mix of 2×`R2R2` (7/10 sets) and classic 4×`rr` / 1×`R2R2` layouts (3/10 sets), and **untested `Jsa` (`/`)** across routine cells (with selective `Jsa+` on African-descent `Ror` on 3/10 sets and at most one `Jsa=0` cell on 2/10 sets) — leaving `Jsb` unexcluded on Panel A alone to naturally prompt Selected Cells.
   - **Panel B (11 cells, Selected Cells) — Explicitly Paired with Panel A (`Set N ↔ Set N`):**
     - **Thoroughly tested `Jsa` (`0` on 10–11 cells, `+` on African-descent `Ror`/`RoRo` on complementary sets)** so `Jsb` (`Js(a-b+)`) is cleanly excludable under the unchanged `2 Homo` rule regardless of the patient's antibody profile.
     - **Full Rule of 3 (`≥ 3+` and `≥ 3-`)** across `Panel A + Panel B` for all 19 common clinically significant antigens (including `e`, `s`, `E`, `K`, `c`, `C`, `Lea`, `P1`, `Xga`).
     - **Zero remaining CROs** across `Panel A + Panel B` for all 15 common/moderate single antibodies (`C, E, f, K, Fya, Fyb, Jka, Jkb, S, M, N, Lea, Leb, P1, Xga`), all non-Rh CROs under `Anti-D`, and major double-antibody mixtures (`Anti-E + Anti-K`, `Anti-Fya + Anti-K`, `Anti-Jka + Anti-K`, `Anti-E + Anti-Fya`, `Anti-D + Anti-C`, `Anti-D + Anti-E`).
     - **Strategic resolving cells** on every Panel B: `r'r'` (D-negative homozygous `C+`), `r''r''` (D-negative homozygous `E+`), 2× `R2R2` + `RzR2` (4 homozygous `E` / `e-` cells per Panel B), rare `K+k-` (Cellano-negative), `Ror`/`RoRo` `Fy(a-b-)`, `R1R2` (`c+e+ f-` on even sets), `NS/NS` (`M-N+ S+s-`), and complementary low-frequency antigens (`V`, `Kpa`, `Jsa`, `Lua`) covering whatever its paired Panel A lacks.
