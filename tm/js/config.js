(function (TM) {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const hasOwn = Object.hasOwn;
  const isPlainObj = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
  const lowTrim = (v) => String(v ?? "").trim().toLowerCase();
  const addIssue = (issues, severity, location, message, target = null) => issues.push({ severity, location, message, ...(target ? { target } : {}) });
  const makeEmptyAboRhTyping = () => ({
    forward: { antiA: "", antiB: "", antiAB: "" },
    reverse: { a1Cells: "", bCells: "" },
    rh: { antiD: "", control: "" },
    weakD: { performed: false, antiD: "", control: "", antiDCc: "", controlCc: "" },
  });
  const makeEmptyPhenoCard = () => ({
    manufacturer: "", lotNumber: "", method: "IS", previouslyTyped: false,
    patient: { result: "", cc: "" },
    posCtrl: { lotNumber: "", cellId: "", result: "", cc: "" },
    negCtrl: { lotNumber: "", cellId: "", result: "", cc: "" },
    donors: {},
  });
  const makeEmptyDat = () => ({
    poly: { imm: "", fiveMin: "", cc: "" },
    saline: { imm: "", fiveMin: "" },
    diffPerformed: false,
    igg: { imm: "", cc: "" },
    c3: { imm: "", fiveMin: "", cc: "" },
  });

  const makeRule = (pathways, lowFreq = false) => ({
    pathways: pathways.map(pw => pw.map(cl => ({ count: cl.count, type: cl.type }))),
    lowFreq: Boolean(lowFreq),
  });
  const ruleOf = (pws, lf = false) => makeRule(pws.map(pw => pw.map(([count, type]) => ({ count, type }))), lf);

  const SCREEN_METHODS = {
    "GEL IAT": {
      phases: ["GEL"], antigramMethod: "GEL IAT", antigramHeading: "GEL",
      ref: "50 µL 0.8% screen cells • 25 µL plasma • 15-45 min @ 37°C • 10 min gel spin • Positive if true agglutination in any well",
    },
    "LISS Tube": {
      phases: ["37°C", "AHG", "CC"], antigramMethod: "LISS", antigramHeading: "LISS",
      ref: "2 drops plasma • 1 drop 3-5% screen cells • 2 drops LISS • 10-15 min @ 37°C • Record H/macro at 37°C, micro (Wk) if AHG neg, CC ≥ 2+",
    },
    "Saline (SIAT)": {
      phases: ["37°C", "AHG", "CC"], antigramMethod: "SIAT", antigramHeading: "SIAT",
      ref: "4 drops plasma • 1 drop 3-5% screen cells • No potentiator • 30-60 min @ 37°C • Record H/macro at 37°C, micro (Wk/M+) if AHG neg, CC ≥ 2+",
    },
    "PEG Tube": {
      phases: ["AHG", "CC"], antigramMethod: "PEG", antigramHeading: "PEG",
      ref: "2 drops plasma • 1 drop 3-5% screen cells • 2 drops PEG • 10-30 min @ 37°C • No 37°C spin • Micro (Wk) if AHG neg, CC ≥ 2+",
    },
  };

  const Config = {
    APP_TITLE: "Transfusion Medicine Workbench",
    APP_VERSION: "2026.0.0",
    STORAGE_KEYS: { LIBRARY: "ab_workbench_library", LIBRARY_SEEDED: "ab_workbench_library_seeded", LIBRARY_VERSION: "ab_workbench_library_version", SETTINGS: "ab_workbench_settings" },
    EXTERNAL_LIBRARY_DIR: "antigram_library",
    EXTERNAL_LIBRARY_MANIFEST: "antigram_library/manifest.json",
    LEGACY_REMOVED_LOTS: new Set([
      "8RA444", "VS706", "8SC201", "3RA444", "3SS706", "3SC201",
      ...Array.from({ length: 10 }, (_, i) => `8SL27${String(i + 1).padStart(2, "0")}`),
      ...Array.from({ length: 10 }, (_, i) => `3SL27${String(i + 1).padStart(2, "0")}`),
    ]),
    VALID_LOT_TYPES: new Set(["Panel", "Screen", "Selected Cells"]),
    VALID_CONCENTRATIONS: new Set(["0.8%", "3-5%"]),
    ALLELIC_PAIRS: { C: "c", c: "C", E: "e", e: "E", K: "k", k: "K", Kpa: "Kpb", Kpb: "Kpa", Jsa: "Jsb", Jsb: "Jsa", Fya: "Fyb", Fyb: "Fya", Jka: "Jkb", Jkb: "Jka", S: "s", s: "S", M: "N", N: "M", Lua: "Lub", Lub: "Lua" },
    RARE_DOUBLE_NULL_PAIRS: [["C", "c"], ["E", "e"], ["K", "k"], ["M", "N"], ["S", "s"], ["Jka", "Jkb"], ["Kpa", "Kpb"], ["Jsa", "Jsb"], ["Lua", "Lub"]],
    DOSAGE_DEPENDENT_ANTIGENS: new Set(["C", "E", "c", "e", "Kpb", "Jsb", "Fya", "Fyb", "Jka", "Jkb", "S", "s", "M", "N", "Lub"]),
    makeRule,
    RULE_CATEGORIES: [
      {
        id: "dosage",
        name: "Dosage-Dependent Antigens (Global Default)",
        description: "Dosage-sensitive antigens governed by the Global Dosage Exclusion Rule.",
        antigens: ["C", "E", "c", "e", "Kpb", "Jsb", "Fya", "Fyb", "Jka", "Jkb", "S", "s", "M", "N", "Lub"],
        isGlobalCategory: true,
        requiresAllele: true,
      },
      { id: "kell_major", name: "Kell Major Antigens (K, k)", description: "Default excludes with 1 homozygous OR 2 heterozygous non-reacting cells.", antigens: ["K", "k"], isGlobalCategory: false, requiresAllele: true },
      { id: "rh_d", name: "D Antigen (RhD)", description: "Default excludes with 2 non-reacting D+ cells (homozygosity via Rh-hr R/R is optional).", antigens: ["D"], isGlobalCategory: false, requiresAllele: true },
      { id: "non_dosage", name: "Non-Dosage Antigens", description: "Non-allelic antigens excluded by 1 non-reacting Ag+ cell by default.", antigens: ["f", "Xga", "Lea", "Leb", "P1"], isGlobalCategory: false, requiresAllele: false },
      { id: "low_freq", name: "Low-Frequency Antigens (■)", description: "Marked with ■ when unexcluded and omitted from the 'Still Needed' row by default.", antigens: ["Cw", "V", "Kpa", "Jsa", "Lua", "Dia", "Wra", "Cob"], isGlobalCategory: false, requiresAllele: false },
    ],
    SYSTEM_GROUPS: [
      { name: "Rh-hr", antigens: ["D", "C", "E", "c", "e", "f", "Cw", "V"] },
      { name: "KELL", antigens: ["K", "k", "Kpa", "Kpb", "Jsa", "Jsb"] },
      { name: "DUFFY", antigens: ["Fya", "Fyb"] },
      { name: "KIDD", antigens: ["Jka", "Jkb"] },
      { name: "Sex Linked", antigens: ["Xga"] },
      { name: "LEWIS", antigens: ["Lea", "Leb"] },
      { name: "MNS", antigens: ["S", "s", "M", "N"] },
      { name: "P", antigens: ["P1"] },
      { name: "LUTHERAN", antigens: ["Lua", "Lub"] },
      { name: "LOW FREQ", antigens: ["Dia", "Wra", "Cob"] },
    ],
    STANDARD_ANTIGENS: ["D", "C", "E", "c", "e", "f", "Cw", "V", "K", "k", "Kpa", "Kpb", "Jsa", "Jsb", "Fya", "Fyb", "Jka", "Jkb", "Xga", "Lea", "Leb", "S", "s", "M", "N", "P1", "Lua", "Lub"],
    ENZYME_SHADED: new Set(["Fya", "Fyb", "Xga", "S", "s", "M", "N"]),
    ANTIGEN_HTML: {
      Cw: "C<sup>w</sup>", Kpa: "Kp<sup>a</sup>", Kpb: "Kp<sup>b</sup>", Jsa: "Js<sup>a</sup>", Jsb: "Js<sup>b</sup>",
      Fya: "Fy<sup>a</sup>", Fyb: "Fy<sup>b</sup>", Jka: "Jk<sup>a</sup>", Jkb: "Jk<sup>b</sup>", Xga: "Xg<sup>a</sup>",
      Lea: "Le<sup>a</sup>", Leb: "Le<sup>b</sup>", P1: "P<sub>1</sub>", Lua: "Lu<sup>a</sup>", Lub: "Lu<sup>b</sup>",
      Dia: "Di<sup>a</sup>", Wra: "Wr<sup>a</sup>", Cob: "Co<sup>b</sup>",
    },
    SPECIMEN_TYPES: { adult: "Adult Patient", neonate: "Neonate", donor: "Donor" },
    SCREEN_METHOD_INFO: Object.fromEntries(Object.entries(SCREEN_METHODS).map(([k, { ref, antigramMethod, antigramHeading }]) => [k, { ref, antigramMethod, antigramHeading }])),
    METHOD_PHASES: Object.fromEntries(Object.entries(SCREEN_METHODS).map(([k, { phases }]) => [k, phases])),
    ABO_RH_OPTIONS: ["O Pos", "O Neg", "A Pos", "A Neg", "B Pos", "B Neg", "AB Pos", "AB Neg"],
    LONG_TERM_PHENOTYPE_ANTIGENS: ["C", "c", "E", "e", "K", "Jka", "Jkb", "Fya", "Fyb", "S", "s"],
    PHENO_METHODS: ["IS", "RT", "37°C", "IAT"],
    XM_METHODS: {
      "Immediate Spin (IS)": {
        code: "IS", type: "IS", phases: ["I.S."],
        ref: "2 drops plasma • 1 drop 3-5% donor cells • Spin 20 s • Grade macroscopically only (0, 1+, 2+, 3+, 4+, H) • Eligible ONLY if negative screen & no history of irregular antibodies",
      },
      "Saline (SIAT)": {
        code: "SIAT", type: "IAT", phases: ["37°C", "AHG", "CC"],
        ref: "4 drops plasma • 1 drop 3-5% donor cells • No potentiator • 30-60 min @ 37°C • Spin 15 s (37°C macro/H) • Wash 4× • 2 drops Anti-IgG (macro + micro if neg) • CC ≥ 2+",
      },
      "LISS": {
        code: "LISS", type: "IAT", phases: ["37°C", "AHG", "CC"],
        ref: "2 drops plasma • 1 drop 3-5% donor cells • 2 drops LISS • 10-15 min @ 37°C • Spin 15 s (37°C macro/H) • Wash 4× • 2 drops Anti-IgG (macro + micro if neg) • CC ≥ 2+",
      },
      "PEG": {
        code: "PEG", type: "IAT", phases: ["AHG", "CC"],
        ref: "2 drops plasma • 1 drop 3-5% donor cells • 2 drops PEG • 15 min @ 37°C • No 37°C spin • Wash 4× • 2 drops Anti-IgG (macro + micro if neg) • CC ≥ 2+",
      },
    },
    NON_REACTION_PHASES: new Set(["cc", "check", "check cells", "check_cells"]),
    VALID_ANTIGEN_VALUES: new Set(["+", "+s", "+w", "w", "pos", "0", "-", "neg", "/", "nt", ""]),
    NEGATIVE_REACTION_GRADES: new Set(["0", "-", "neg", "negative"]),
    NOT_TESTED_GRADES: new Set(["", "nt", "/"]),
    POSITIVE_REACTION_GRADES: new Set(["w", "wk", "wk+", "+w", "w+", "±", "+/-", "0.5", "m+", "+m", "1", "1+", "1s", "1w", "2", "2+", "2s", "2w", "3", "3+", "3s", "3w", "4", "4+", "4s", "4w", "mf", "h", "ph", "hem"]),
    VALID_CC_GRADES: new Set(["2", "2+", "2s", "3", "3+", "3s", "3w", "4", "4+", "4s", "4w"]),
    RULE_PRESETS: [
      { key: "homo_2", label: "2 Homozygous", shortLabel: "2 Homo", requiresAllele: true, makeRule: () => ruleOf([[[2, "homo"]]]) },
      { key: "homo_1", label: "1 Homozygous", shortLabel: "1 Homo", requiresAllele: true, makeRule: () => ruleOf([[[1, "homo"]]]) },
      { key: "homo_1_or_het_2", label: "1 Homo OR 2 Hetero", shortLabel: "1 Homo OR 2 Hetero", requiresAllele: true, makeRule: () => ruleOf([[[1, "homo"]], [[2, "hetero"]]]) },
      { key: "homo_1_or_het_3", label: "1 Homo OR 3 Hetero", shortLabel: "1 Homo OR 3 Hetero", requiresAllele: true, makeRule: () => ruleOf([[[1, "homo"]], [[3, "hetero"]]]) },
      { key: "any_2", label: "2 Cells (Any)", shortLabel: "2 Any", requiresAllele: false, makeRule: () => ruleOf([[[2, "any"]]]) },
      { key: "any_1", label: "1 Cell (Any)", shortLabel: "1 Any", requiresAllele: false, makeRule: () => ruleOf([[[1, "any"]]]) },
      { key: "low_freq", label: "Low-Frequency (■, 1 Cell)", shortLabel: "Low-Freq (■, 1 Any)", requiresAllele: false, makeRule: () => ruleOf([[[1, "any"]]], true) },
    ],
    buildDefaultSettings: () => ({ globalDosageRule: ruleOf([[[2, "homo"]]]), stopMarkingWhenExcluded: true, antigenOverrides: {} }),
  };
  Config.DEFAULT_ANTIGEN_RULES = {
    K: ruleOf([[[1, "homo"]], [[2, "hetero"]]]), k: ruleOf([[[1, "homo"]], [[2, "hetero"]]]), D: ruleOf([[[2, "any"]]]),
    ...Object.fromEntries(["f", "P1", "Lea", "Leb", "Xga"].map(ag => [ag, ruleOf([[[1, "any"]]])])),
    ...Object.fromEntries(["Cw", "V", "Kpa", "Jsa", "Lua", "Dia", "Wra", "Cob"].map(ag => [ag, ruleOf([[[1, "any"]]], true)])),
  };
  Config.VALID_REACTION_GRADES = new Set([...Config.NOT_TESTED_GRADES, ...Config.NEGATIVE_REACTION_GRADES, ...Config.POSITIVE_REACTION_GRADES]);

  const Utils = {
    generateId: (prefix) => `${prefix}_${crypto.randomUUID?.().slice(0, 12) ?? `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`}`,
    deepClone: (obj) => structuredClone(obj),
    isSafeId: (id) => typeof id === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(id),
    sanitizeId: (id, prefix = "id") => Utils.isSafeId(id) ? id : Utils.generateId(prefix),
    isSafeObjectKey: (key) => typeof key === "string" && key.length > 0 && key !== "__proto__" && key !== "constructor" && key !== "prototype",
    escapeHtml: (str) => String(str ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch])),
    sanitizeFilename: (str, fallback = "export") => String(str ?? "").trim().replace(/[\\/:*?"<>|\s]+/g, "_").replace(/^_+|_+$/g, "") || fallback,
    getUnitSuffix(unitNumber, count) {
      const compact = String(unitNumber ?? "").replace(/\s+/g, "");
      return !compact ? "" : compact.length <= count ? compact : compact.slice(-count);
    },
    getLocalIsoDate() {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    },
    isExpiredDate: (expDateStr) => Boolean(expDateStr) && expDateStr < Utils.getLocalIsoDate(),
    inferConcentration: (name) => /3%|3-5%|4%|5%/i.test(String(name || "")) ? "3-5%" : "0.8%",
    getRequiredConcentration: (method) => method === "GEL IAT" ? "0.8%" : "3-5%",
    getDefaultRowCount: (type, conc) => type === "Screen" ? (conc === "3-5%" ? 3 : 2) : 11,
    formatPhaseReactions(phases, reactions) {
      const list = phases || [];
      return list.map(p => { const v = String(reactions?.[p] ?? "").trim(); return v ? (list.length === 1 ? v : `${p}: ${v}`) : ""; }).filter(Boolean).join(", ");
    },
    pruneSingleRowReactions(rxns, validPhases) {
      const allowed = new Set(validPhases);
      return Object.fromEntries(Object.entries(rxns || {}).filter(([p]) => allowed.has(p)));
    },
    pruneReactionsToPhases(reactionsMap, validPhases) {
      const cleaned = {};
      Object.entries(reactionsMap || {}).forEach(([cellId, rxns]) => {
        const kept = Utils.pruneSingleRowReactions(rxns, validPhases);
        if (Object.keys(kept).length > 0) cleaned[cellId] = kept;
      });
      return cleaned;
    },
    cleanAntigenMap: (raw) => isPlainObj(raw)
      ? Object.fromEntries(Object.entries(raw).filter(([k]) => Utils.isSafeObjectKey(k)).map(([k, v]) => [k, v === null || v === undefined ? "/" : String(v)]))
      : {},
    csvEscape(v) { const s = String(v ?? ""); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; },
    parseCsvLine(line) {
      const out = [];
      let cur = "", inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (inQuotes) {
          if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
          else if (ch === '"') inQuotes = false;
          else cur += ch;
        } else if (ch === '"') inQuotes = true;
        else if (ch === ",") { out.push(cur.trim()); cur = ""; }
        else cur += ch;
      }
      out.push(cur.trim());
      return out;
    },
    setsEqual(a, b) { if (a.size !== b.size) return false; for (const item of a) if (!b.has(item)) return false; return true; },
    popcountBigInt(mask) { let n = mask, c = 0; while (n > 0n) { n &= n - 1n; c++; } return c; },
    downloadFile(filename, content, mime) {
      const url = URL.createObjectURL(new Blob([content], { type: mime }));
      const a = document.createElement("a");
      a.href = url; a.download = filename; a.click();
      URL.revokeObjectURL(url);
    },
  };
  const esc = Utils.escapeHtml;

  const SCREEN_STATUS_MAP = {
    positive: ["badge-warn", "Positive Screen — Antibody Investigation Indicated"],
    invalid: ["badge-err", "Invalid / Incomplete Screen — Repeat Required"],
    incomplete: ["badge-warn", "Incomplete Screen — Enter All Screen Cells"],
    negative: ["badge-ok", "Negative Screen — Investigation Not Indicated"],
    awaiting: ["badge-neutral", "Awaiting Screen Reactions"],
  };

  Object.assign(TM, {
    $, $$, hasOwn, isPlainObj, lowTrim, addIssue,
    makeEmptyAboRhTyping, makeEmptyPhenoCard, makeEmptyDat, makeRule, ruleOf,
    Config, Utils, esc, SCREEN_STATUS_MAP,
  });
})(window.TM = window.TM || {});
