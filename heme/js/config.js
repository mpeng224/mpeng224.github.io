(function (Heme) {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const hasOwn = Object.hasOwn;
  const isPlainObj = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
  const lowTrim = (v) => String(v ?? "").trim().toLowerCase();
  const addIssue = (issues, severity, location, message, target = null) =>
    issues.push({ severity, location, message, ...(target ? { target } : {}) });

  const ESC_MAP = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);

  const makeEmptyPatient = () => ({
    name: "",
    mrn: "",
    ageYears: "",
    accession: "",
    ward: "Inpatient",
    populationProfile: "adult_combined",
    collectionDate: "",
    techInitials: "",
    pregnant: false,
    firstTimeLowPlt: false,
    historyBleeding: false,
    historyThrombosis: false,
  });

  const makeEmptySpecimen = () => ({
    tubeType: "edta",
    specimenContext: "peripheral_blood",
    storageTemp: "RT",
    transitHours: "",
    fillRatioOk: true,
    unlabeled: false,
    mislabelResolvedInPerson: false,
    clotted: false,
    hemolyzed: false,
    lipemic: false,
    icteric: false,
    edtaClumpsSeen: false,
    citrateRecollectPlt: "",
    citrateSmearChecked: false,
    highHctAdjusted: false,
  });

  const makeEmptyCbc = () => ({
    wbc: "",
    rbc: "",
    hb: "",
    hct: "",
    mcv: "",
    mch: "",
    mchc: "",
    rdw: "",
    plt: "",
    mpv: "",
    reticPct: "",
    reticAbs: "",
    nrbcPer100: "",
    nrbcAbs: "",
    priorHb24h: "",
    priorPlt24h: "",
    dimorphicFlag: false,
    serumIron: "",
    tibc: "",
    ferritin: "",
    b12: "",
    folate: "",
    ldh: "",
    haptoglobin: "",
    indirectBili: "",
    creatinine: "",
    ast: "",
  });

  const makeEmptyDiffCounts = () => ({
    segs: "",
    bands: "",
    lymphs: "",
    reactiveLymphs: "",
    monos: "",
    eos: "",
    basos: "",
    metas: "",
    myelos: "",
    promyelos: "",
    blasts: "",
    plasma: "",
    other: "",
  });

  const makeEmptyMorphology = () => ({
    slideQuality: "acceptable",
    stainQuality: "acceptable",
    wbcEstTotal: "",
    wbcEstFields: "10",
    pltEstTotal: "",
    pltEstFields: "10",
    diffTarget: "100",
    diffCounts: makeEmptyDiffCounts(),
    nrbcDiffCount: "",
    smudgeCells: "",
    wbcFlags: [],
    rouleaux: false,
    agglutination: false,
    prewarmResolved: false,
    poikilocytes: {},
    inclusions: [],
    parasitesSeen: false,
    parasiteSpecies: "",
    parasiteInfectedRbcs: "",
    parasiteTotalRbcs: "1000",
  });

  const makeEmptyBodyFluidDiff = () => ({
    pmn: "",
    lymph: "",
    mono: "",
    eos: "",
    baso: "",
    macrophageOther: "",
    abnormal: "",
  });

  const makeEmptyManual = () => ({
    hemoFluidType: "peripheral_blood",
    hemoDilution: "20",
    hemoSquares: "9",
    hemoDepth: "0.1",
    hemoSide1: "",
    hemoSide2: "",
    hemoRbcSide1: "",
    hemoRbcSide2: "",
    hemoRbcDilution: "200",
    hemoRbcSquares: "5",
    hemoRbcSquareType: "small",
    bfAppearance: "clear",
    bfTubeClearing: "",
    bfXanthochromia: false,
    bfBloodWbc: "",
    bfBloodRbc: "",
    bfCrystals: "none",
    bfDiff: makeEmptyBodyFluidDiff(),
    reticSlide1: "",
    reticSlide2: "",
    reticRbcsPerSlide: "500",
    pcvTube1: "",
    pcvTube2: "",
    pcvPlasmaAppearance: "straw",
    esrMmHr: "",
    esrAgeYears: "",
    esrSex: "unspecified",
    esrHoursSinceDraw: "",
    citrateHct: "",
    citrateBloodVolMl: "2.7",
    citrateStandardRatio: "9",
  });

  const makeEmptyHemostasis = () => ({
    qcStatus: "pass",
    anticoagContext: "none",
    pt: "",
    inr: "",
    aptt: "",
    tt: "",
    reptilase: "",
    fibrinogen: "",
    dDimer: "",
    antiXa: "",
    mixTarget: "aptt",
    mixNpp: "",
    mixPatient: "",
    mixImmediate: "",
    mixControl2h: "",
    mixIncubated2h: "",
    dicUnderlyingDisorder: false,
    hitThrombocytopenia: "",
    hitTiming: "",
    hitThrombosis: "",
    hitOtherCauses: "",
    adamts13: "",
  });

  const POPULATION_PROFILES = {
    adult_combined: { label: "Adult Combined (BCIT Default)", table: "RI-CBC-AC", sex: "unspecified" },
    adult_male: { label: "Adult Male (18–65 y)", table: "RI-CBC-M", sex: "male" },
    adult_female: { label: "Adult Female (18–65 y)", table: "RI-CBC-F", sex: "female" },
    newborn: { label: "Newborn (0–30 d)", table: "RI-CBC-NP", sex: "unspecified", keyPrefix: "" },
    pediatric: { label: "Pediatric (1 mo–18 y)", table: "RI-CBC-NP", sex: "unspecified", keyPrefix: "PED_" },
    pregnancy_3rd: { label: "Pregnancy (3rd Trimester)", table: "RI-CBC-PE", sex: "female", keyPrefix: "" },
    elderly: { label: "Elderly (>65 y)", table: "RI-CBC-PE", sex: "unspecified", keyPrefix: "ELD_" },
  };

  const TUBE_TYPES = {
    edta: { label: "Lavender Top (K₂/K₃ EDTA)", desc: "CBC, PBF, Retic, ESR" },
    citrate: { label: "Light Blue Top (3.2% Na Citrate, 9:1)", desc: "Coagulation / Citrate PLT Recollect" },
    heparin: { label: "Green Top (Lithium/Sodium Heparin)", desc: "Chemistry / Special Assays (NOT CBC/aPTT)" },
    serum: { label: "Gold / Red Top (SST / Plain Serum)", desc: "Serum Chemistry / Iron / B₁₂ (NOT CBC/Coag)" },
    body_fluid: { label: "Sterile Body Fluid Tube", desc: "CSF / Serous / Synovial" },
  };

  const SPECIMEN_CONTEXTS = {
    peripheral_blood: { label: "Peripheral Blood (Routine)", irreplaceable: false, validTubes: ["edta", "citrate", "heparin", "serum"] },
    csf: { label: "CSF (Irreplaceable)", irreplaceable: true, validTubes: ["body_fluid"] },
    serous: { label: "Serous Fluid — Pleural / Peritoneal / Pericardial", irreplaceable: true, validTubes: ["body_fluid", "edta", "heparin"] },
    synovial: { label: "Synovial Fluid (Joint Aspirate)", irreplaceable: true, validTubes: ["body_fluid", "edta", "heparin"] },
  };

  const STORAGE_TEMPS = {
    RT: "Room Temp (18–25 °C)",
    "4C": "Refrigerated (4–8 °C)",
    frozen: "Frozen (≤-20 °C)",
  };

  const WARDS = ["Inpatient", "Emergency (ED)", "ICU", "Outpatient", "Obstetrics / L&D", "NICU / Pediatrics", "Oncology"];

  const SLIDE_QUALITIES = {
    acceptable: { label: "Acceptable Wedge Smear", causes: "", fix: "" },
    too_short: {
      label: "Too Short / Thick",
      causes: "Pusher speed too fast, angle >45°, or drop too small.",
      fix: "Lower spreader angle to 30–45°, push smoothly, or use a slightly larger 2–3 mm drop.",
    },
    too_long: {
      label: "Too Long / Pushed Off End",
      causes: "Drop too large or spreader angle <30°.",
      fix: "Use a smaller blood drop and raise spreader angle to 30–45°.",
    },
    narrow: {
      label: "Long & Narrow",
      causes: "Blood drop not allowed to spread across the width before pushing.",
      fix: "Pull back to contact the drop and pause until blood spans the slide width.",
    },
    streaks_chatters: {
      label: "Streaks / Chatters / Ridges",
      causes: "Pusher speed too slow, uneven/excessive pressure, or dirty/chipped spreader slide.",
      fix: "Use a fresh, clean spreader slide with light, smooth, continuous forward motion.",
    },
    holes: {
      label: "Holes / Gaps",
      causes: "Dirty/greasy slide (fingerprints), hemolysis, or hyperlipidemia.",
      fix: "Use clean dust-free slides, handle edges only, and inspect plasma for lipemia/hemolysis.",
    },
    bullet: {
      label: "Bullet-Shaped / Edge Bias",
      causes: "Angle too shallow, push too slow, or uneven pressure forcing large WBCs to edges.",
      fix: "Maintain even pressure and 30–45° angle to produce a gently rounded feathered edge.",
    },
  };

  const STAIN_QUALITIES = {
    acceptable: { label: "Well-Stained (Pink–Lavender)", causes: "", fix: "" },
    too_dark_blue: {
      label: "Too Dark / Blue / Purple",
      causes: "Buffer pH >6.8 (too basic), stain/buffer too long, inadequate rinse, thick film, or paraproteinemia.",
      fix: "Check buffer pH (6.4–6.8), shorten staining/buffering, rinse thoroughly, and screen for rouleaux/high protein.",
    },
    too_pale_pink: {
      label: "Too Pale / Pink",
      causes: "Buffer pH <6.4 (too acidic), stain time too short, over-rinsing, expired stain, or thin film.",
      fix: "Verify buffer pH (6.4–6.8), extend stain time, reduce rinse, or replace expired stain.",
    },
    precipitate: {
      label: "Stain Precipitate / Debris",
      causes: "Unfiltered stain, aged/expired stain, or low bottle volume concentrating sediment.",
      fix: "Filter stain before use, switch to fresh lot, and rinse thoroughly post-buffer.",
    },
    water_drying: {
      label: "Water / Drying Artefact",
      causes: "High humidity, blowing on wet slide, moisture-contaminated methanol/stain, or heat drying.",
      fix: "Air-dry 10–15 min in low humidity; keep methanol tightly capped; never blow or heat slides.",
    },
  };

  const WBC_DIFF_CELLS = [
    { key: "segs", label: "Segmented Neutrophils", short: "Segs", abbrev: "S", hotKey: "1", group: "mature", riPct: [50, 70], riAbs: [1.8, 7.4], riPctCode: "SEGS_PCT", riAbsCode: "SEGS_ABS" },
    { key: "bands", label: "Band Neutrophils", short: "Bands", abbrev: "B", hotKey: "2", group: "mature", riPct: [0, 5], riAbs: null, riPctCode: "BANDS_PCT", riAbsCode: null },
    { key: "lymphs", label: "Lymphocytes (Mature)", short: "Lymphs", abbrev: "L", hotKey: "3", group: "mature", riPct: [18, 42], riAbs: [0.6, 4.4], riPctCode: "LYMPHS_PCT", riAbsCode: "LYMPHS_ABS" },
    { key: "reactiveLymphs", label: "Reactive Lymphocytes", short: "React. Ly", abbrev: "RL", hotKey: "4", group: "reactive", riPct: [0, 5], riAbs: null, riPctCode: null, riAbsCode: null },
    { key: "monos", label: "Monocytes", short: "Monos", abbrev: "M", hotKey: "5", group: "mature", riPct: [2, 11], riAbs: [0.1, 1.2], riPctCode: "MONOS_PCT", riAbsCode: "MONOS_ABS" },
    { key: "eos", label: "Eosinophils", short: "Eos", abbrev: "E", hotKey: "6", group: "mature", riPct: [1, 3], riAbs: [0, 0.3], riPctCode: "EOS_PCT", riAbsCode: "EOS_ABS" },
    { key: "basos", label: "Basophils", short: "Basos", abbrev: "Ba", hotKey: "7", group: "mature", riPct: [0, 2], riAbs: [0, 0.2], riPctCode: "BASOS_PCT", riAbsCode: "BASOS_ABS" },
    { key: "metas", label: "Metamyelocytes", short: "Metas", abbrev: "Me", hotKey: "8", group: "immature", riPct: [0, 0], riAbs: null, riPctCode: null, riAbsCode: null },
    { key: "myelos", label: "Myelocytes", short: "Myelos", abbrev: "My", hotKey: "9", group: "immature", riPct: [0, 0], riAbs: null, riPctCode: null, riAbsCode: null },
    { key: "promyelos", label: "Promyelocytes", short: "Promyelo", abbrev: "Pr", hotKey: "0", group: "immature", riPct: [0, 0], riAbs: null, riPctCode: null, riAbsCode: null },
    { key: "blasts", label: "Blasts", short: "Blasts", abbrev: "Bl", hotKey: "q", group: "blast", riPct: [0, 0], riAbs: null, riPctCode: null, riAbsCode: null },
    { key: "plasma", label: "Plasma Cells", short: "Plasma", abbrev: "Pl", hotKey: "w", group: "abnormal", riPct: [0, 0], riAbs: null, riPctCode: null, riAbsCode: null },
    { key: "other", label: "Other / Abnormal Cells", short: "Other", abbrev: "Ot", hotKey: "e", group: "abnormal", riPct: [0, 0], riAbs: null, riPctCode: null, riAbsCode: null },
  ];

  const WBC_MORPH_FLAGS = [
    { key: "hyperseg_neut", label: "Hypersegmented Neutrophils (≥5×5-lobed or ≥1×6-lobed)" },
    { key: "toxic_gran", label: "Toxic Granulation / Döhle Bodies / Vacuoles" },
    { key: "auer_rods", label: "Auer Rods (Myeloid Lineage / Check APL)" },
    { key: "pelger_huet", label: "Pseudo-Pelger-Huët Anomaly (Dysplasia)" },
    { key: "smudge_many", label: "Prominent Smudge Cells (Gumprecht Shadows)" },
    { key: "hairy_cells", label: "Hairy / Villous Lymphocytes" },
    { key: "platelet_clumps", label: "Platelet Clumps / Satellitism" },
    { key: "giant_plts", label: "Giant / Large Platelets" },
  ];

  const POIKILOCYTES = [
    { key: "schistocyte", label: "Schistocyte / Helmet Cell", tier: "low", critical: true, assoc: "MAHA (DIC, TTP, HUS, HELLP), prosthetic valve, burns" },
    { key: "spherocyte", label: "Spherocyte", tier: "low", critical: false, assoc: "HS, AIHA/IHA, burns (↑ MCHC)" },
    { key: "sickle", label: "Sickle Cell (Drepanocyte)", tier: "low", critical: false, assoc: "Hb SS, Hb S-β-thalassemia" },
    { key: "bite_blister", label: "Bite / Blister Cell (Keratocyte)", tier: "low", critical: false, assoc: "G6PD deficiency, oxidative injury" },
    { key: "dacryocyte", label: "Teardrop Cell (Dacryocyte)", tier: "low", critical: false, assoc: "Primary myelofibrosis, thalassemia, marrow infiltration" },
    { key: "icc", label: "Irregularly Contracted Cell (ICC)", tier: "low", critical: false, assoc: "Oxidative hemolysis, Hb C/unstable Hb" },
    { key: "target", label: "Target Cell (Codocyte)", tier: "large", critical: false, assoc: "Liver disease, thalassemia, Hb C/S/E, splenectomy" },
    { key: "macro_ovalocyte", label: "Macro-ovalocyte (Oval-macrocyte)", tier: "large", critical: false, assoc: "Megaloblastic anemia, MDS, liver disease" },
    { key: "elliptocyte", label: "Elliptocyte / Ovalocyte", tier: "large", critical: false, assoc: "HE/SAO, IDA, thalassemia" },
    { key: "acanthocyte", label: "Acanthocyte (Spur Cell)", tier: "large", critical: false, assoc: "Severe liver disease, neuroacanthocytosis" },
    { key: "echinocyte", label: "Burr Cell (Echinocyte)", tier: "large", critical: false, assoc: "Drying artefact (common), uremia, PK deficiency" },
    { key: "stomatocyte", label: "Stomatocyte", tier: "large", critical: false, assoc: "Drying artefact (common), liver disease, HSt" },
  ];

  const RBC_INCLUSIONS = [
    { key: "polychromasia", label: "Polychromasia (Shift Cells)" },
    { key: "basophilic_stippling", label: "Basophilic Stippling (RNA / Lead)" },
    { key: "howell_jolly", label: "Howell-Jolly Bodies (DNA / Hyposplenism)" },
    { key: "pappenheimer", label: "Pappenheimer Bodies (Siderotic Iron)" },
    { key: "heinz", label: "Heinz Bodies (Supravital — Denatured Hb)" },
    { key: "hbh", label: "Hb H Bodies (Supravital — Golf Ball)" },
    { key: "hbc_crystals", label: "Hb C / SC Hexagonal Crystals" },
    { key: "cabot_rings", label: "Cabot Rings" },
  ];

  const BODY_FLUID_TYPES = {
    peripheral_blood: { label: "Peripheral Blood (Manual Backup)", unit: "×10⁹/L", diffMode: "none", defaultDil: "20", defaultSq: "9", defaultRbcDil: "200", defaultRbcSq: "5", defaultRbcSqType: "small" },
    csf: { label: "CSF (Cerebrospinal Fluid)", unit: "×10⁶/L", diffMode: "5part", defaultDil: "1", defaultSq: "9", defaultRbcDil: "1", defaultRbcSq: "9", defaultRbcSqType: "large" },
    serous: { label: "Serous (Pleural / Peritoneal / Pericardial)", unit: "×10⁶/L", diffMode: "2part", defaultDil: "10", defaultSq: "9", defaultRbcDil: "1", defaultRbcSq: "9", defaultRbcSqType: "large" },
    synovial: { label: "Synovial (Joint Fluid)", unit: "×10⁶/L", diffMode: "2part", defaultDil: "10", defaultSq: "9", defaultRbcDil: "1", defaultRbcSq: "9", defaultRbcSqType: "large" },
  };

  const BF_APPEARANCES = {
    clear: "Clear & Colorless",
    cloudy: "Cloudy / Turbid",
    bloody: "Bloody / Hemorrhagic",
    xanthochromic: "Xanthochromic",
    milky: "Milky / Chylous",
  };

  const CRYSTAL_TYPES = {
    none: "None Seen / N/A",
    msu: "Monosodium Urate (MSU) — Needle, Neg. Birefringent (Gout)",
    cppd: "Calcium Pyrophosphate (CPPD) — Rhomboid, Pos. Birefringent (Pseudogout)",
    cholesterol: "Cholesterol — Notched Rectangular Plates",
  };

  const ANTICOAGULANT_CONTEXTS = {
    none: "None / Unknown",
    warfarin: "Warfarin (VKA — ↑ PT/INR > aPTT)",
    ufh: "Unfractionated Heparin (UFH — ↑ aPTT, ↑ TT, N Reptilase)",
    lmwh: "LMWH (Enoxaparin/Dalteparin — monitor Anti-Xa)",
    doac_xa: "Direct Xa Inhibitor (Apixaban/Rivaroxaban)",
    doac_dti: "Direct Thrombin Inhibitor (Dabigatran — ↑↑ TT, N Reptilase)",
  };

  const COAG_QC_STATUSES = {
    pass: "Pass (2 levels N/H q8h within ±2 SD)",
    warn: "Warning (1₂s — Review L-J Chart)",
    fail: "Fail (Rejection Rule — STOP Patient Reporting)",
  };

  const REQUIRED_CSV_COLS = ["code", "name", "unit", "refLow", "refHigh", "critLow", "critHigh", "deltaRule", "notes"];

  const STORAGE_KEYS = {
    SETTINGS: "heme_settings_v1",
    LIBRARY: "heme_library_v1",
    LIBRARY_VERSION: "heme_library_version_v1",
  };

  const buildDefaultSettings = () => ({
    ruleOfThreeTol: 0.03,
    nrbcCorrectionThreshold: 5,
    critHbLow: 60,
    critPltLow: 30,
    critInrHigh: 5.0,
    pbfEstimateTolPct: 25,
    wbcFieldFactor: 0.9,
    pltFieldFactor: 15,
    hemoQcPct: 10,
    rosnerCorrectMax: 12,
    rosnerInhibitorMin: 15,
    ptMnpt: 12.0,
    ptIsi: 1.05,
    ptUln: 13.5,
    apttUln: 35.0,
    poikGradingStandard: "bcit",
  });

  const Utils = {
    deepClone(obj) {
      if (typeof structuredClone === "function") return structuredClone(obj);
      return JSON.parse(JSON.stringify(obj));
    },
    isSafeObjectKey(key) {
      const k = String(key ?? "");
      return Boolean(k) && k !== "__proto__" && k !== "constructor" && k !== "prototype";
    },
    sanitizeId(raw, fallback = "id") {
      const str = String(raw ?? "");
      const stripped = str.replace(/[^a-zA-Z0-9_-]/g, "_").replace(/^_+|_+$/g, "");
      if (!stripped || !Utils.isSafeObjectKey(stripped)) return fallback;
      const lossy = str.length > 48 || stripped !== str;
      if (!lossy) return stripped;
      let h = 2166136261;
      for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      const suffix = (h >>> 0).toString(16).padStart(8, "0");
      return `${stripped.slice(0, 39)}_${suffix}`;
    },
    sanitizeFilename(raw, fallback = "heme_export") {
      let cleaned = String(raw ?? "").trim().replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "");
      if (!cleaned) return fallback;
      if (/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(cleaned)) cleaned = `_${cleaned}`;
      return cleaned.slice(0, 100);
    },
    toNumOrNull(val) {
      if (typeof val !== "number" && typeof val !== "string") return null;
      if (typeof val === "number") return Number.isFinite(val) ? (val === 0 ? 0 : val) : null;
      const s = val.trim();
      if (s === "" || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(s)) return null;
      const n = Number(s);
      return Number.isFinite(n) ? (n === 0 ? 0 : n) : null;
    },
    roundTo(num, decimals = 1) {
      if (!Number.isFinite(num)) return num;
      const d = Number.isFinite(decimals) ? Math.max(0, Math.min(12, Math.trunc(decimals))) : 0;
      const shifted = Number(`${num}e${d}`);
      if (Number.isFinite(shifted)) {
        const sign = shifted < 0 ? -1 : 1;
        const r = Number(`${sign * Math.floor(Math.abs(shifted) + 0.5 + 1e-12)}e-${d}`);
        if (Number.isFinite(r)) return r === 0 ? 0 : r;
      }
      const f = 10 ** d;
      const r = Math.round((num + Number.EPSILON) * f) / f;
      return r === 0 ? 0 : r;
    },
    csvEscape(val) {
      const s = String(val ?? "");
      if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
      return s;
    },
    isFormulaCell(s) {
      const isPlainNegNum = /^\s*-(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(s);
      return /^[\t\r\n]/.test(s) || /^\s*[=+@]/.test(s) || (/^\s*-/.test(s) && !isPlainNegNum);
    },
    csvSafeCell(val) {
      const s = String(val ?? "");
      return Utils.csvEscape(Utils.isFormulaCell(s) ? `'${s}` : s);
    },
    validateRefBounds(rl, rh, cl, ch) {
      for (const [label, v] of [["Ref Low", rl], ["Ref High", rh], ["Crit Low", cl], ["Crit High", ch]]) {
        if (v !== null && (typeof v !== "number" || !Number.isFinite(v))) return `Invalid numeric value for ${label}.`;
      }
      if (rl !== null && rh !== null && rl > rh) return `Ref Low (${rl}) cannot exceed Ref High (${rh}).`;
      if (cl !== null && ch !== null && cl > ch) return `Crit Low (${cl}) cannot exceed Crit High (${ch}).`;
      if (cl !== null && rl !== null && cl > rl) return `Crit Low (${cl}) cannot exceed Ref Low (${rl}).`;
      if (ch !== null && rh !== null && ch < rh) return `Crit High (${ch}) cannot be below Ref High (${rh}).`;
      if (cl !== null && rl === null && rh !== null && cl > rh) return `Crit Low (${cl}) cannot exceed Ref High (${rh}).`;
      if (ch !== null && rh === null && rl !== null && ch < rl) return `Crit High (${ch}) cannot be below Ref Low (${rl}).`;
      return null;
    },
    parseCsvRows(text) {
      const input = String(text ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
      const rows = [];
      let row = [];
      let cur = "";
      let inQuotes = false;
      let justClosedQuote = false;
      for (let i = 0; i < input.length; i++) {
        const ch = input[i];
        if (inQuotes) {
          if (ch === '"') {
            if (input[i + 1] === '"') { cur += '"'; i++; }
            else { inQuotes = false; justClosedQuote = true; }
          } else cur += ch;
        } else if (ch === '"') {
          if (cur.trim() !== "") throw new SyntaxError("Unexpected quote inside unquoted CSV field.");
          cur = "";
          inQuotes = true;
        } else if (ch === ",") {
          row.push(cur.trim());
          cur = "";
          justClosedQuote = false;
        } else if (ch === "\n") {
          row.push(cur.trim());
          if (row.some((c) => c !== "")) rows.push(row);
          row = [];
          cur = "";
          justClosedQuote = false;
        } else {
          if (justClosedQuote && !/\s/.test(ch)) throw new SyntaxError("Unexpected character after closing CSV quote.");
          if (!justClosedQuote) cur += ch;
        }
      }
      if (inQuotes) throw new SyntaxError("Unclosed quoted CSV field at end of file.");
      row.push(cur.trim());
      if (row.some((c) => c !== "")) rows.push(row);
      return rows;
    },
  };

  const Config = {
    APP_TITLE: "Hematology & Hemostasis Workbench",
    APP_VERSION: "0.1.0",
    STORAGE_KEYS,
    REQUIRED_CSV_COLS,
    POPULATION_PROFILES,
    TUBE_TYPES,
    SPECIMEN_CONTEXTS,
    STORAGE_TEMPS,
    WARDS,
    SLIDE_QUALITIES,
    STAIN_QUALITIES,
    WBC_DIFF_CELLS,
    WBC_MORPH_FLAGS,
    POIKILOCYTES,
    RBC_INCLUSIONS,
    BODY_FLUID_TYPES,
    BF_APPEARANCES,
    CRYSTAL_TYPES,
    ANTICOAGULANT_CONTEXTS,
    COAG_QC_STATUSES,
    buildDefaultSettings,
  };

  Object.assign(Heme, {
    $,
    $$,
    hasOwn,
    isPlainObj,
    lowTrim,
    esc,
    addIssue,
    Config,
    Utils,
    makeEmptyPatient,
    makeEmptySpecimen,
    makeEmptyCbc,
    makeEmptyMorphology,
    makeEmptyManual,
    makeEmptyHemostasis,
  });
})(window.Heme = window.Heme || {});
