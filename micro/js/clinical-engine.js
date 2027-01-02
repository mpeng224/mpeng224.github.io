(function (Micro) {
  "use strict";

  const { hasOwn, lowTrim, addIssue, Config } = Micro;

  const parseNum = (raw) => {
    const s = String(raw ?? "").trim();
    if (!s) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  };

  function computePatientAgeYears(dob, refDate) {
    if (!dob || !/^\d{4}-\d{2}-\d{2}$/.test(String(dob).trim())) return null;
    const refStr = refDate && /^\d{4}-\d{2}-\d{2}$/.test(String(refDate).trim())
      ? String(refDate).trim()
      : null;
    const [by, bm, bd] = String(dob).trim().split("-").map(Number);
    let ry, rm, rd;
    if (refStr) {
      [ry, rm, rd] = refStr.split("-").map(Number);
    } else {
      const now = new Date();
      ry = now.getFullYear();
      rm = now.getMonth() + 1;
      rd = now.getDate();
    }
    let age = ry - by;
    if (rm < bm || (rm === bm && rd < bd)) age--;
    return age >= 0 && age < 140 ? age : null;
  }

  function parseDiskMm(raw) {
    const s = lowTrim(raw);
    if (!s) return { empty: true, valid: true, value: null };
    if (s === "nz" || s === "no zone" || s === "0") return { empty: false, valid: true, value: 6, noZone: true };
    const cleaned = s.replace(/\s*mm$/i, "");
    const n = Number(cleaned);
    if (!Number.isFinite(n) || n < 6 || n > 60) {
      return { empty: false, valid: false, value: null, error: `Invalid zone "${raw}". Enter 6–60 mm or NZ.` };
    }
    return { empty: false, valid: true, value: n, noZone: false };
  }

  function parseMicReading(raw) {
    const s = String(raw ?? "").trim();
    if (!s) return { empty: true, valid: true, value: null, op: "", raw: "" };
    const m = s.match(/^(<=|>=|<|>|=|≤|≥)?\s*(\d+(?:\.\d+)?)(?:\s*\/\s*(\d+(?:\.\d+)?))?\s*$/);
    if (!m) {
      return { empty: false, valid: false, value: null, op: "", raw: s, error: `Invalid MIC "${s}". Enter a positive number (e.g., 0.5, <=0.25, >=16, 8/4).` };
    }
    if (m[3] !== undefined && Number(m[3]) <= 0) {
      return { empty: false, valid: false, value: null, op: "", raw: s, error: `Invalid MIC "${s}". Denominator must be greater than 0.` };
    }
    const rawOp = m[1] || "";
    const op = rawOp === "≤" ? "<=" : rawOp === "≥" ? ">=" : rawOp === "=" ? "" : rawOp;
    const val = Number(m[2]);
    if (!Number.isFinite(val) || val <= 0 || val > 4096) {
      return { empty: false, valid: false, value: null, op, raw: s, error: `MIC "${s}" is out of range (>0 to 4096).` };
    }
    return { empty: false, valid: true, value: val, op, raw: s };
  }

  function roundEtestHalfStopUp(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return { rounded: null, changed: false };
    if (hasOwn(Config.ETEST_EXACT_ALIASES, String(n))) {
      return { rounded: n, changed: false, aliasOf: Config.ETEST_EXACT_ALIASES[String(n)] };
    }
    const ladder = Config.ETEST_LADDER;
    for (let i = 0; i < ladder.length; i++) {
      if (Math.abs(n - ladder[i]) < 1e-9) return { rounded: ladder[i], changed: false };
      if (n < ladder[i]) return { rounded: ladder[i], changed: true };
    }
    return { rounded: n, changed: false };
  }

  function formatMicDisplay(op, value) {
    if (value === null || value === undefined) return "";
    return `${op || ""}${value}`;
  }

  function evaluateQScore(pmnGrade, secGrade, immunocompromised) {
    if (immunocompromised) {
      return { status: "bypassed", score: null, label: "Q-Score Bypassed (Immunocompromised)", cls: "badge-blue" };
    }
    const pmnMap = { none: 0, rare: 0, "1+": 0, "2+": 1, "3+": 2, "4+": 3 };
    const secMap = { none: 0, rare: 0, "1+": 0, "2+": -1, "3+": -2, "4+": -3 };
    if (!hasOwn(pmnMap, pmnGrade) || !hasOwn(secMap, secGrade)) {
      return { status: "pending", score: null, label: "Awaiting PMN & SEC grades", cls: "badge-neutral" };
    }
    const score = pmnMap[pmnGrade] + secMap[secGrade];
    if (score >= 1) return { status: "acceptable", score, label: `Acceptable (Q = +${score})`, cls: "badge-ok" };
    if (score === 0) return { status: "borderline", score, label: "Borderline (Q = 0) — Correlate w/ Smear", cls: "badge-warn" };
    return { status: "poor", score, label: `Poor / Salivary (Q = ${score}) — Reject & Recollect`, cls: "badge-err" };
  }

  function evaluateSpecimen(caseState) {
    const pt = caseState?.patient || {};
    const sp = caseState?.specimen || {};
    const srcKey = sp.source || "";
    const src = hasOwn(Config.SPECIMEN_SOURCES, srcKey) ? Config.SPECIMEN_SOURCES[srcKey] : null;
    const container = hasOwn(Config.CONTAINERS, sp.container) ? Config.CONTAINERS[sp.container] : Config.CONTAINERS.sterile_cup;
    const ward = hasOwn(Config.WARDS, pt.ward) ? Config.WARDS[pt.ward] : Config.WARDS.Ward;
    const issues = [];
    const comments = [];
    const hasAnyEntry = Boolean(
      srcKey || sp.anatomicSite?.trim() || sp.transitHours !== "" || sp.volumeNote?.trim()
      || sp.anaerobicRequested || sp.unlabeled || (sp.grossFindings || []).length > 0
      || sp.directSmear?.performed || sp.directSmear?.pmnGrade || sp.directSmear?.secGrade
      || sp.directSmear?.organismsSeen?.trim() || sp.urineColonyCount
      || (sp.container && sp.container !== "sterile_cup") || (sp.storageTemp && sp.storageTemp !== "RT")
    );

    if (!src) {
      return {
        hasAnyEntry,
        src: null,
        container,
        ward,
        priority: null,
        priorityLabel: "Unassigned",
        suitability: "awaiting",
        suitabilityLabel: "Select Specimen Source",
        suitabilityCls: "badge-neutral",
        qScore: null,
        comments,
        issues,
      };
    }

    let suitability = "accept";
    const transit = parseNum(sp.transitHours);
    const isPreserved = Boolean(container.preserved);
    const isHardRejectContainer = Boolean(container.hardReject);

    if (sp.unlabeled || sp.container === "unlabeled") {
      if (src.neverReject) {
        if (!sp.mislabelResolvedInPerson) {
          suitability = "hold";
          addIssue(issues, "ERROR", "Specimen", `${src.label} is critical/invasive: NEVER discard. Hold and require in-person collector identification & sign-off.`, { tab: "culture", id: "spUnlabeled" });
          comments.push("Invasive specimen received unlabeled/mislabeled — held pending in-person collector verification.");
        } else {
          suitability = "accept_comment";
          comments.push("Invasive specimen labeling corrected in person by collector; interpret with documented verification.");
        }
      } else {
        suitability = "reject";
        addIssue(issues, "ERROR", "Specimen", `Unlabeled non-invasive specimen (${src.label}): REJECT, phone ward, and request recollection.`, { tab: "culture", id: "spUnlabeled" });
      }
    }

    if (isHardRejectContainer && sp.container !== "unlabeled") {
      if (src.neverReject) {
        if (suitability !== "hold") suitability = "accept_comment";
        addIssue(issues, "WARNING", "Specimen", `${src.label} received in suboptimal container (${container.label}): NEVER reject invasive specimen. Phone clinician and append validity comment.`, { tab: "culture", id: "spContainer" });
        comments.push(`Specimen compromised (${container.label}); results may not be reliable.`);
      } else {
        suitability = "reject";
        addIssue(issues, "ERROR", "Specimen", `REJECT: ${container.reason} Phone ordering clinician before discarding.`, { tab: "culture", id: "spContainer" });
      }
    }

    if (sp.anaerobicRequested && src.anaerobicForbidden) {
      addIssue(issues, "ERROR", "Specimen", `Anaerobic culture is REJECTED for mucosal/normal-flora site (${src.label}).`, { tab: "culture", id: "spAnaerobic" });
      if (suitability === "accept") suitability = "accept_comment";
    }

    if (sp.container === "amies_charcoal" && sp.directSmear?.charcoalSwabUsed) {
      addIssue(issues, "ERROR", "Direct Smear", "Charcoal swab must NOT be used for direct Gram smear (charcoal particles obscure organisms). Use a plain swab.", { tab: "culture", id: "dsCharcoal" });
    }

    if (sp.storageTemp === "4C" && src.storageRule === "RT") {
      const msg = `${src.label} must NEVER be refrigerated (kills fragile pathogens / oxygenates anaerobes). Hold at Room Temperature.`;
      addIssue(issues, "ERROR", "Storage", msg, { tab: "culture", id: "spStorageTemp" });
      comments.push("Specimen refrigerated inappropriately; recovery of fragile/anaerobic organisms may be compromised.");
      if (suitability === "accept") suitability = "accept_comment";
    }
    if (sp.storageTemp === "4C" && sp.container === "anaerobic_vial") {
      addIssue(issues, "ERROR", "Storage", "Anaerobic transport vial must stay at Room Temperature (refrigeration increases O2 solubility).", { tab: "culture", id: "spStorageTemp" });
    }

    if (String(sp.transitHours ?? "").trim() !== "" && transit === null) {
      addIssue(issues, "ERROR", "Specimen", `Invalid transit time "${sp.transitHours}". Enter 0–168 hours.`, { tab: "culture", id: "spTransit" });
    } else if (transit !== null) {
      if (transit < 0 || transit > 168) {
        addIssue(issues, "ERROR", "Specimen", `Invalid transit time (${sp.transitHours} h). Enter 0–168 hours.`, { tab: "culture", id: "spTransit" });
      } else if (!isPreserved && sp.storageTemp === "RT" && transit > 2) {
        if (src.neverReject) {
          addIssue(issues, "WARNING", "Storage", `Unpreserved ${src.label} delayed ${transit} h at RT (>2 h limit). Accept invasive specimen with viability comment.`, { tab: "culture", id: "spTransit" });
          comments.push(`Delayed transit (${transit} h unpreserved at RT); recovery may be reduced.`);
          if (suitability === "accept") suitability = "accept_comment";
        } else {
          addIssue(issues, "ERROR", "Storage", `Unpreserved ${src.label} >2 h at RT (${transit} h): REJECT and request recollection (overgrowth/loss of viability).`, { tab: "culture", id: "spTransit" });
          suitability = "reject";
        }
      } else if (isPreserved && transit > 24) {
        addIssue(issues, "WARNING", "Storage", `Preserved specimen delayed ${transit} h (>24 h holding limit). Add validity comment.`, { tab: "culture", id: "spTransit" });
        comments.push(`Transit exceeded 24 h (${transit} h); interpret results with caution.`);
        if (suitability === "accept") suitability = "accept_comment";
      }
    }

    if (pt.postAntibiotics) {
      comments.push(src.isCns || srcKey === "blood"
        ? "Collected post-antibiotics. Accept critical specimen (1:5 broth/resin dilutes drug); recovery may be compromised."
        : "Patient received antibiotics prior to collection; culture sensitivity may be reduced.");
    }

    const gross = sp.grossFindings || [];
    if (gross.includes("sulfur_granules")) comments.push("Sulfur granules observed: add anaerobic culture for Actinomyces spp. (crush granule between 2 slides).");
    if (gross.includes("bloody_stool")) comments.push("Bloody stool: evaluate for Shiga toxin / STEC (E. coli O157:H7) and refer if Shigella/O157 negative.");
    if (gross.includes("bloody_purulent") || gross.includes("foul_gas")) {
      if (!sp.anaerobicRequested && !src.anaerobicForbidden) comments.push("Purulent/foul/gas finding suggests deep infection — consider adding anaerobic culture.");
    }

    const qScore = src.supportsQScore
      ? evaluateQScore(sp.directSmear?.pmnGrade || "", sp.directSmear?.secGrade || "", Boolean(pt.immunocompromised))
      : null;
    if (qScore?.status === "poor" && suitability === "accept") {
      suitability = "reject";
      addIssue(issues, "WARNING", "Direct Smear", `Sputum Q-score ${qScore.score} (predominant SECs): salivary contamination — reject and request repeat deep sputum.`, { tab: "culture", id: "dsSec" });
    }

    const priority = srcKey === "stool" && sp.container === "cary_blair" ? 4 : src.priority;
    const priorityLabel = srcKey === "stool" && sp.container === "cary_blair"
      ? "Level 4 — Preserved (Cary-Blair)"
      : src.priorityLabel;

    const suitMap = {
      accept: ["Acceptable", "badge-ok"],
      accept_comment: ["Accept w/ Comment", "badge-warn"],
      hold: ["Hold — Collector Sign-Off", "badge-err"],
      reject: ["Reject — Phone Ward", "badge-err"],
    };
    const [suitabilityLabel, suitabilityCls] = suitMap[suitability] || ["Pending", "badge-neutral"];

    return {
      hasAnyEntry,
      src,
      container,
      ward,
      priority,
      priorityLabel,
      suitability,
      suitabilityLabel,
      suitabilityCls,
      qScore,
      comments,
      issues,
    };
  }

  function evaluateCultureCorrelation(caseState) {
    const plates = caseState?.culture?.plates || [];
    const sp = caseState?.specimen || {};
    const src = hasOwn(Config.SPECIMEN_SOURCES, sp.source) ? Config.SPECIMEN_SOURCES[sp.source] : null;
    const findings = [];
    const issues = [];

    const hasGrowth = (p) => p.amount && p.amount !== "NG" && p.amount !== "Pending";
    const growing = plates.filter(hasGrowth);
    const byMedia = (substr) => plates.filter(p => p.media.toUpperCase().includes(substr));
    const bap = byMedia("BAP");
    const choc = byMedia("CHOC");
    const cna = byMedia("CNA");
    const mac = byMedia("MAC");
    const bru = byMedia("BRU");

    const bapGrew = bap.some(hasGrowth);
    const chocGrew = choc.some(hasGrowth);
    const cnaGrew = cna.some(hasGrowth);
    const bruGrew = bru.some(hasGrowth);
    const macLf = mac.some(p => hasGrowth(p) && p.macResult === "LF");
    const macNlf = mac.some(p => hasGrowth(p) && p.macResult === "NLF");

    if (macLf) {
      findings.push({
        tone: "info",
        title: "LF on MAC:",
        text: "Lactose fermentation is anaerobic → organism is a facultative anaerobe (expect matching morphotype on BAP, CHOC, and BRU/ANO2).",
      });
      if (bru.length > 0 && !bruGrew) {
        findings.push({
          tone: "warn",
          title: "Correlation Alert (LF vs BRU):",
          text: "LF grew on MAC but BRU/ANO2 shows no growth. Verify anaerobic jar Eh strip (methylene blue/resazurin) or morphotype matching.",
        });
      }
    }

    if (macNlf && bru.length > 0) {
      if (!bruGrew) {
        findings.push({
          tone: "info",
          title: "NLF + BRU NG:",
          text: "Consistent with an obligate-aerobic non-fermenting GNB (e.g., P. aeruginosa, Acinetobacter). Confirm with oxidase test from BAP/CHOC (never MAC).",
        });
      } else {
        findings.push({
          tone: "info",
          title: "NLF + BRU Growth:",
          text: "NLF may be a fermentative Enterobacterales (fac. anaerobe) OR mixed with an obligate-aerobic NFB. Match morphology and run oxidase off BAP.",
        });
      }
    }

    if (chocGrew && bap.length > 0 && !bapGrew) {
      findings.push({
        tone: "warn",
        title: "CHOC Only (Fastidious):",
        text: "Growth on CHOC/CO2 with NG on BAP indicates a fastidious organism (e.g., Haemophilus spp. needing X/V, N. gonorrhoeae). Cannot determine Gram reaction from CHOC alone.",
      });
    }

    if (bapGrew && choc.length > 0 && !chocGrew) {
      findings.push({
        tone: "warn",
        title: "BAP Growth / CHOC NG:",
        text: "Suspect a lipophilic organism (e.g., Corynebacterium jeikeium or C. urealyticum) — commercial CHOC lacks intact RBC membranes/lipids.",
      });
    }

    if (cnaGrew) {
      findings.push({
        tone: "ok",
        title: "Aerobic CNA Growth:",
        text: "Consistent with Gram-positive organism(s). Match colony morphology directly to BAP (do not match by semi-quantitative amount).",
      });
    }

    if (bruGrew && !bapGrew && !chocGrew && !cnaGrew && !macLf && !macNlf) {
      findings.push({
        tone: "warn",
        title: "BRU/ANO2 Only:",
        text: "Suspect moderate or obligate anaerobe (cannot determine Gram reaction from non-selective BRU alone). Set up aerotolerance: CHOC/CO2 → BRU/ANO2 → colony smear.",
      });
    }

    if (src?.isUrine && sp.urineColonyCount === "mixed_3plus") {
      findings.push({
        tone: "err",
        title: "Urine Contamination (≥3 Morphotypes):",
        text: "Midstream urine with ≥3 organisms is contaminated. Do NOT perform routine AST unless specifically indicated by clinician/urology.",
      });
      addIssue(issues, "WARNING", "Culture", "Urine shows ≥3 morphotypes (contaminated). Suppress routine AST and recommend recollection.", { tab: "culture", id: "urineColonyCount" });
    }

    return {
      totalPlates: plates.length,
      growingCount: growing.length,
      findings,
      issues,
      hasAnyEntry: growing.length > 0 || plates.some(p => p.colonyMorph?.trim() || p.notes?.trim() || p.macResult || p.hemolysis),
    };
  }

  function detectBsl3Alerts(isolate, caseState) {
    const sp = isolate?.spot || {};
    const bn = isolate?.bench || {};
    const workup = isolate?.idWorkup || {};
    const alerts = [];
    if (isolate?.gramShape === "gpb" && bn.medusaHead && isolate?.hemolysis === "NH" && bn.motility === "NEG" && sp.catalase === "POS") {
      alerts.push({
        severity: "ERROR",
        id: "idMedusaHead",
        message: "BSL-3 ALERT — Suspected Bacillus anthracis (non-hemolytic, non-motile, catalase+, Medusa-head GPB). STOP open-bench work, move plates to BSC, notify supervisor/reference lab.",
      });
    }
    if (isolate?.gramShape === "gnb" && bn.friedEgg48h && sp.oxidase === "NEG" && bn.urease === "NEG" && sp.catalase === "POS") {
      alerts.push({
        severity: "ERROR",
        id: "idFriedEgg",
        message: "BSL-3 ALERT — Suspected Yersinia pestis ('fried egg' 48 h, ox-, cat+, urea- GNB). STOP open-bench work, secure in BSC, do NOT run open MALDI/automated panel.",
      });
    }
    if (isolate?.gramShape === "gndc" && sp.oxidase === "POS" && caseState?.specimen?.source === "csf") {
      alerts.push({
        severity: "WARNING",
        id: "idGramShape",
        message: "BSL-3 CAUTION — Oxidase+ GNDC from CSF: suspect Neisseria meningitidis. Handle all subcultures and aerosol-generating work inside a BSC.",
      });
    }
    if (isolate?.gramShape === "gncb" && isolate?.macGrowth === "NG" && sp.catalase === "POS" && sp.oxidase === "POS" && bn.urease === "POS") {
      alerts.push({
        severity: "ERROR",
        id: "idGramShape",
        message: "BSL-3 ALERT — Suspected Brucella spp. (slow BAP+, MAC NG, GNCB, cat+, ox+, urea+). STOP open-bench work immediately, secure in BSC, and notify reference lab.",
      });
    }
    if (isolate?.gramShape === "gncb" && isolate?.chocOnly && sp.oxidase === "NEG" && (workup.rapidCefinase === "POS" || isolate?.mdro?.cefinase?.result === "POS")) {
      alerts.push({
        severity: "ERROR",
        id: "idChocOnly",
        message: "BSL-3 ALERT — Suspected Francisella tularensis (CHOC-only GNCB, ox-, cefinase+). STOP open-bench work immediately, secure in BSC, and notify reference lab.",
      });
    }
    return alerts;
  }

  function getIdFollowUpPlan(isolate, caseState) {
    const methodKey = hasOwn(Config.ID_METHODS, isolate?.idMethod) ? isolate.idMethod : "Manual Phenotypic";
    const methodMeta = Config.ID_METHODS[methodKey];
    const sp = isolate?.spot || {};
    const bn = isolate?.bench || {};
    const workup = isolate?.idWorkup || {};
    const org = hasOwn(Config.ORGANISM_MAP, isolate?.confirmedOrganismId)
      ? Config.ORGANISM_MAP[isolate.confirmedOrganismId]
      : null;
    const orgId = org?.id || "";
    const gram = isolate?.gramShape || "";
    const isResp = Boolean(Config.SPECIMEN_SOURCES[caseState?.specimen?.source]?.isRespiratory);
    const isStaph = org?.clsiTable === "2C" || (gram === "gpc" && sp.catalase === "POS");
    const isEntero = org?.clsiTable === "2D";
    const isSpneumo = orgId === "s_pneumoniae" || (gram === "gpc" && isolate?.hemolysis === "AH");
    const isEcoliOrShig = orgId === "e_coli" || orgId === "shigella";
    const isHaem = org?.clsiTable === "2E" || Boolean(isolate?.chocOnly) || gram === "gncb";
    const isGnbLf = gram === "gnb" && isolate?.macGrowth === "LF";
    const isGnbNlf = orgId === "p_aeruginosa" || (gram === "gnb" && isolate?.macGrowth === "NLF");
    const isAnaerobe = isolate?.oxygen === "anaerobe" || workup.manualSystem === "an_ident";
    const isBhGpc = org?.clsiTable === "2H-1" || (gram === "gpc" && isolate?.hemolysis === "BH");

    const bsl3Alerts = detectBsl3Alerts(isolate, caseState);
    const issues = [];
    const warnings = [];
    const requiredFollowUps = [];
    let visibleWorkupKeys = [];
    let visibleSpotKeys = [];
    let visibleBenchKeys = [];
    let methodBanner = { tone: "info", title: `${methodMeta.shortLabel}:`, text: methodMeta.procedureNote };

    const addReq = (id, label, satisfied, severity, reason) => {
      requiredFollowUps.push({ id, label, satisfied, severity, reason });
    };
    const pushUniqueWarn = (msg) => {
      if (!warnings.includes(msg)) warnings.push(msg);
    };

    if (bsl3Alerts.length > 0 && (methodKey === "MALDI-TOF" || methodKey === "Automated")) {
      const msg = "BSL-3 METHOD BLOCK — Do NOT run open-bench MALDI-TOF or automated panels on a suspected BSL-3 select agent. Secure in BSC and refer to reference lab.";
      pushUniqueWarn(msg);
      addIssue(issues, "ERROR", `${isolate.label} Biosafety`, msg, { tab: "identification", id: "idMethodSelect", isolateId: isolate.id });
      addReq("bsl3_block", "Stop open-bench MALDI/automated work", false, "ERROR", "Suspected BSL-3 select agent detected");
      methodBanner = { tone: "err", title: "BSL-3 Method Block:", text: msg };
    }

    if (methodKey === "Rapid Bench") {
      visibleWorkupKeys = ["m35ClassicMorph"];
      if (gram === "gnb" || isGnbNlf || orgId === "p_aeruginosa") visibleWorkupKeys.push("rapidPigment");
      if (isBhGpc || orgId === "s_pyogenes" || orgId === "s_agalactiae") visibleWorkupKeys.push("rapidStrepLatex");
      if (gram === "gpb") visibleWorkupKeys.push("rapidTumblingRT");
      if (isHaem || orgId === "m_catarrhalis") visibleWorkupKeys.push("rapidCefinase");
      if (isAnaerobe) visibleWorkupKeys.push("aerotolChocCo2", "aerotolBruAno2");

      visibleSpotKeys = ["catalase", "oxidase", "spotIndole", "butyrate", "pyr"];

      if (isStaph) visibleBenchKeys = ["tubeCoagulase", "novobiocin"];
      else if (gram === "gpc" || isEntero || isSpneumo || isBhGpc) visibleBenchKeys = ["taxoA", "taxoP", "bileSolubility", "camp", "hippurate", "nacl65", "bea"];
      else if (orgId === "e_coli" || isGnbLf) {
        visibleBenchKeys = workup.m35ClassicMorph === "no" ? ["h2s", "urease", "onpg", "ldc", "motility"] : [];
      } else if (isGnbNlf) {
        visibleBenchKeys = workup.rapidPigment && workup.rapidPigment !== "blue_green"
          ? ["growth42C", "cetrimide"]
          : ["growth42C", "cetrimide", "pda", "h2s", "urease"];
      } else if (isHaem) visibleBenchKeys = ["alaPorphyrin"];
      else if (gram === "gpb") visibleBenchKeys = ["motility", "hippurate"];
      else if (isAnaerobe) visibleBenchKeys = ["eyLecithinase", "eyLipase", "anIdentBile"];
      else visibleBenchKeys = ["tubeCoagulase", "novobiocin", "taxoA", "taxoP", "bileSolubility", "nacl65", "bea", "alaPorphyrin"];

      if (orgId === "e_coli" && workup.m35ClassicMorph !== "no") {
        addReq("m35_ecoli", "Spot Indole + Classic M35-A2 Morph", Boolean(sp.spotIndole === "POS" && workup.m35ClassicMorph === "yes"), "WARNING", "Confirm classic LF/bile ppt + spot indole+.");
      }
      if (workup.m35ClassicMorph === "no") {
        const msg = "CLSI M35-A2 criteria NOT met (non-classic morphology). Escalate to Manual Phenotypic, MALDI-TOF, or Automated ID.";
        pushUniqueWarn(msg);
        addIssue(issues, "WARNING", `${isolate.label} ID`, msg, { tab: "identification", id: "idWorkup_m35ClassicMorph", isolateId: isolate.id });
        addReq("m35_escalate", "Escalate to full ID method", false, "WARNING", "Non-classic morphology");
      }
      if (orgId === "s_aureus") {
        const msg = "Rapid/abbreviated workup is insufficient to confirm S. aureus/MRSA alone. Escalate to MALDI-TOF or full phenotypic ID (+ tube coagulase & PYR).";
        pushUniqueWarn(msg);
        addIssue(issues, "WARNING", `${isolate.label} ID`, msg, { tab: "identification", id: "idMethodSelect", isolateId: isolate.id });
        addReq("m35_sa_full", "Full ID + Tube Coagulase + PYR", Boolean(bn.tubeCoagulase === "POS" && sp.pyr === "NEG"), "WARNING", "Rule out S. pseudintermedius");
      }
      if (orgId === "p_aeruginosa" && workup.rapidPigment && workup.rapidPigment !== "blue_green") {
        const ok = bn.growth42C === "POS" && bn.cetrimide === "POS";
        addReq("m35_pa_esc", "Growth @ 42°C + Cetrimide", ok, "WARNING", "Non-blue-green pigment requires confirmation");
        if (!ok) {
          const msg = "Non-blue-green pigment does not satisfy rapid P. aeruginosa criteria — confirm Growth @ 42°C and Cetrimide.";
          pushUniqueWarn(msg);
          addIssue(issues, "WARNING", `${isolate.label} ID`, msg, { tab: "identification", id: "idWorkup_rapidPigment", isolateId: isolate.id });
        }
      }
      if (orgId === "m_catarrhalis" && caseState?.specimen?.source && !isResp) {
        const msg = "Rapid M35-A2 M. catarrhalis ID applies to respiratory isolates only — confirm non-respiratory isolates with full ID.";
        pushUniqueWarn(msg);
        addIssue(issues, "WARNING", `${isolate.label} ID`, msg, { tab: "identification", id: "idMethodSelect", isolateId: isolate.id });
        addReq("m35_mcat_resp", "Respiratory source check", false, "WARNING", "Non-respiratory isolate");
      }
      if (orgId === "s_pyogenes" && sp.pyr === "NEG" && !workup.rapidStrepLatex) {
        const msg = "Suspected S. pyogenes is PYR-negative — run Strep latex grouping (A/B/C/G).";
        pushUniqueWarn(msg);
        addIssue(issues, "WARNING", `${isolate.label} ID`, msg, { tab: "identification", id: "idWorkup_rapidStrepLatex", isolateId: isolate.id });
        addReq("m35_gas_latex", "Strep Latex A/B/C/G", false, "WARNING", "PYR negative");
      }
      if (visibleBenchKeys.length === 0 && orgId === "e_coli") {
        methodBanner = { tone: "ok", title: "CLSI M35-A2 Rapid E. coli:", text: "Classic dry LF colony with bile precipitate + Oxidase NEG + Spot Indole POS satisfies abbreviated ID without incubated tubes." };
      }
    } else if (methodKey === "MALDI-TOF") {
      visibleWorkupKeys = ["maldiPrep", "maldiScore", "maldiCultureAgeOk"];
      if (isEcoliOrShig || gram === "gnb") visibleWorkupKeys.push("maldiAcetateSerology");
      if (orgId === "h_influenzae" || isolate?.chocOnly || gram === "gncb") visibleWorkupKeys.push("rapidCefinase");

      if (workup.maldiScore === "low" || workup.maldiScore === "no_id") {
        visibleSpotKeys = ["catalase", "oxidase", "spotIndole", "butyrate", "pyr"];
        visibleBenchKeys = ["tubeCoagulase", "taxoP", "bileSolubility", "motility", "ldc", "urease", "h2s", "onpg"];
      } else if (isEcoliOrShig) {
        visibleSpotKeys = ["oxidase", "spotIndole"];
        visibleBenchKeys = ["motility", "ldc", "onpg", "h2s"];
      } else if (isSpneumo) {
        visibleSpotKeys = ["catalase", "pyr"];
        visibleBenchKeys = ["taxoP", "bileSolubility"];
      } else if (orgId === "s_aureus" || orgId === "s_lugdunensis") {
        visibleSpotKeys = ["catalase", "pyr"];
        visibleBenchKeys = ["tubeCoagulase"];
      } else if (orgId === "h_influenzae" || isolate?.chocOnly) {
        visibleSpotKeys = ["catalase", "oxidase"];
        visibleBenchKeys = ["alaPorphyrin"];
      } else if (gram === "gnb") {
        visibleSpotKeys = ["oxidase", "spotIndole"];
        visibleBenchKeys = [];
      } else if (gram === "gpc") {
        visibleSpotKeys = ["catalase", "pyr"];
        visibleBenchKeys = [];
      } else {
        visibleSpotKeys = ["catalase", "oxidase", "spotIndole"];
        visibleBenchKeys = [];
      }

      if (workup.maldiCultureAgeOk === false) {
        const msg = "MALDI-TOF colony age >72 h or selective medium degrades spectral quality — subculture to fresh non-selective BAP/CHOC.";
        pushUniqueWarn(msg);
        addIssue(issues, "WARNING", `${isolate.label} ID`, msg, { tab: "identification", id: "idWorkup_maldiCultureAgeOk", isolateId: isolate.id });
        addReq("maldi_age", "Fresh non-selective colony (<=72 h)", false, "WARNING", "Subculture required");
      } else {
        addReq("maldi_age", "Fresh non-selective colony (<=72 h)", true, "OK", "Verified");
      }

      if (workup.maldiScore === "low") {
        const msg = "MALDI-TOF score 1.70–1.99 supports GENUS-level ID only — run targeted biochemicals or formic acid extraction to speciate.";
        pushUniqueWarn(msg);
        addIssue(issues, "WARNING", `${isolate.label} ID`, msg, { tab: "identification", id: "idWorkup_maldiScore", isolateId: isolate.id });
        addReq("maldi_score", "Species score >=2.0", false, "WARNING", "Genus-level only (1.70-1.99)");
      } else if (workup.maldiScore === "no_id") {
        const msg = "MALDI-TOF score <1.70 (No Reliable ID) — repeat with formic acid/tube extraction or fall back to phenotypic workup.";
        pushUniqueWarn(msg);
        addIssue(issues, "ERROR", `${isolate.label} ID`, msg, { tab: "identification", id: "idWorkup_maldiScore", isolateId: isolate.id });
        addReq("maldi_score", "Reliable MALDI score >=1.7", false, "ERROR", "No ID (<1.70)");
      } else if (workup.maldiScore === "high") {
        addReq("maldi_score", "Species score >=2.0", true, "OK", "High confidence");
      }

      if (isEcoliOrShig) {
        const bioOk = Boolean(sp.spotIndole && bn.motility && bn.ldc && bn.h2s);
        const seroOk = workup.maldiAcetateSerology === "ecoli" || workup.maldiAcetateSerology === "shigella";
        const ok = bioOk || seroOk;
        addReq("maldi_ecoli_shig", "E. coli vs Shigella disambiguation", ok, "WARNING", "Acetate/serology or Indole+Motility+LDC+H2S");
        if (!ok) {
          const msg = "Never report E. coli vs Shigella off MALDI-TOF alone — confirm with Acetate/Serology or Spot Indole, Motility, LDC, and H2S.";
          pushUniqueWarn(msg);
          addIssue(issues, "WARNING", `${isolate.label} ID`, msg, { tab: "identification", id: "idWorkup_maldiAcetateSerology", isolateId: isolate.id });
        }
      }
      if (isSpneumo) {
        const ok = Boolean(bn.taxoP && bn.bileSolubility);
        addReq("maldi_spneumo", "Optochin (Taxo P) + Bile Solubility", ok, "WARNING", "MALDI confuses S. pneumoniae & S. mitis");
        if (!ok) {
          const msg = "Never report S. pneumoniae vs S. mitis group off MALDI-TOF alone — confirm Optochin (Taxo P) + Bile Solubility.";
          pushUniqueWarn(msg);
          addIssue(issues, "WARNING", `${isolate.label} ID`, msg, { tab: "identification", id: "idMethodSelect", isolateId: isolate.id });
        }
      }
      if (orgId === "s_aureus" || orgId === "s_lugdunensis") {
        const ok = Boolean(bn.tubeCoagulase && sp.pyr);
        addReq("maldi_staph", "Tube Coagulase + PYR", ok, "WARNING", "Confirm S. aureus/S. lugdunensis vs SIG");
        if (!ok) {
          const msg = `Confirm MALDI ${org.shortName} call with Tube Coagulase and PYR before releasing MRSA/susceptibility report.`;
          pushUniqueWarn(msg);
          addIssue(issues, "WARNING", `${isolate.label} ID`, msg, { tab: "identification", id: "idMethodSelect", isolateId: isolate.id });
        }
      }
      if (orgId === "h_influenzae") {
        const ok = Boolean(bn.alaPorphyrin);
        addReq("maldi_haem", "ALA Porphyrin (vs H. haemolyticus)", ok, "WARNING", "Verify X/V requirement");
        if (!ok) {
          const msg = "Confirm MALDI H. influenzae call with ALA Porphyrin (and Cefinase) to exclude H. haemolyticus.";
          pushUniqueWarn(msg);
          addIssue(issues, "WARNING", `${isolate.label} ID`, msg, { tab: "identification", id: "idMethodSelect", isolateId: isolate.id });
        }
      }
      if (bsl3Alerts.length === 0 && visibleBenchKeys.length === 0 && workup.maldiScore === "high") {
        methodBanner = { tone: "ok", title: "MALDI-TOF MS Ready:", text: "MALDI score ≥2.0 with compatible Gram/morphology and pure BAPpp — routine incubated biochemicals not required." };
      }
    } else if (methodKey === "Automated") {
      visibleWorkupKeys = ["autoInstrument", "autoConfidence"];
      if (isStaph || isEntero || gram === "gpc") visibleWorkupKeys.push("autoOffline24hDone");

      if (workup.autoConfidence === "low_disc" || workup.autoConfidence === "unid") {
        visibleSpotKeys = ["catalase", "oxidase", "spotIndole", "butyrate", "pyr"];
        visibleBenchKeys = ["tubeCoagulase", "taxoA", "taxoP", "bileSolubility", "nacl65", "bea", "motility", "growth42C", "cetrimide", "dnase", "h2s", "urease", "onpg", "ldc", "pda"];
      } else {
        visibleSpotKeys = ["catalase", "oxidase", "spotIndole", "pyr"];
        if (isStaph) visibleBenchKeys = ["tubeCoagulase"];
        else if (isEntero) visibleBenchKeys = ["motility"];
        else if (isSpneumo) visibleBenchKeys = ["taxoP", "bileSolubility"];
        else if (isEcoliOrShig) visibleBenchKeys = ["motility", "ldc"];
        else visibleBenchKeys = [];
      }

      const hasTieBreaker = visibleSpotKeys.some(k => Boolean(sp[k])) || visibleBenchKeys.some(k => Boolean(bn[k]));
      if (workup.autoConfidence === "low_disc") {
        addReq("auto_tie", "Supplemental bench tie-breaker", hasTieBreaker, "WARNING", "Resolve split ID");
        if (!hasTieBreaker) {
          const msg = `${workup.autoInstrument || "Automated panel"} returned Low Discrimination (Split ID) — enter supplemental bench test(s) below to resolve.`;
          pushUniqueWarn(msg);
          addIssue(issues, "WARNING", `${isolate.label} ID`, msg, { tab: "identification", id: "idWorkup_autoConfidence", isolateId: isolate.id });
        }
      } else if (workup.autoConfidence === "unid") {
        const msg = `${workup.autoInstrument || "Automated panel"} returned Unidentified — repeat purity plate and run manual biochemicals or MALDI-TOF.`;
        pushUniqueWarn(msg);
        addIssue(issues, "ERROR", `${isolate.label} ID`, msg, { tab: "identification", id: "idWorkup_autoConfidence", isolateId: isolate.id });
        addReq("auto_unid", "Resolve unidentified panel", false, "ERROR", "Manual/MALDI workup required");
      }

      if (isStaph || isEntero) {
        const ok = Boolean(workup.autoOffline24hDone);
        addReq("auto_24h", "Offline 24 h MRSA/VRE check", ok, "WARNING", "Closed cards read <=16 h");
        if (!ok) {
          const msg = `Automated panels read <=16 h and can miss slow MRSA/VRE on ${org?.shortName || "GPC"} — confirm oxacillin/cefoxitin or vancomycin offline for full 24 h.`;
          pushUniqueWarn(msg);
          addIssue(issues, "WARNING", `${isolate.label} ID`, msg, { tab: "identification", id: "idWorkup_autoOffline24hDone", isolateId: isolate.id });
        }
      }
      if (bsl3Alerts.length === 0 && visibleBenchKeys.length === 0 && workup.autoConfidence === "high") {
        methodBanner = { tone: "ok", title: `${workup.autoInstrument || "Automated"} Ready:`, text: "High-confidence automated ID with pure BAPpp/MACpp requires no extra incubated biochemical tubes." };
      }
    } else {
      visibleWorkupKeys = ["manualSystem"];
      if (workup.manualSystem === "api_20e") visibleWorkupKeys.push("apiProfileCode", "apiMineralOil");
      else if (workup.manualSystem === "api_20ne") visibleWorkupKeys.push("apiProfileCode", "api48hPrelimSent");
      if (workup.manualSystem === "an_ident" || isAnaerobe) visibleWorkupKeys.push("aerotolChocCo2", "aerotolBruAno2");

      visibleSpotKeys = ["catalase", "oxidase", "spotIndole", "butyrate", "pyr"];

      if (workup.manualSystem === "api_20e") {
        visibleBenchKeys = ["motility", "h2s", "urease", "onpg", "ldc", "pda", "dnase", "growth42C", "cetrimide"];
        addReq("api_oil", "Mineral oil overlay (ADH/LDC/ODC/H2S/URE)", Boolean(workup.apiMineralOil), "WARNING", "Required for anaerobic wells");
        if (!workup.apiMineralOil) {
          const msg = "API 20E requires mineral oil overlay on ADH, LDC, ODC, H2S, and URE wells before incubation.";
          pushUniqueWarn(msg);
          addIssue(issues, "WARNING", `${isolate.label} ID`, msg, { tab: "identification", id: "idWorkup_apiMineralOil", isolateId: isolate.id });
        }
      } else if (workup.manualSystem === "api_20ne") {
        visibleBenchKeys = ["growth42C", "cetrimide", "motility", "urease", "onpg", "dnase"];
        addReq("api_48h", "48 h @ 30°C preliminary report", Boolean(workup.api48hPrelimSent), "WARNING", "API 20NE reads at 24–48 h");
        if (!workup.api48hPrelimSent) {
          const msg = "API 20NE incubates at 30°C for up to 48 h — confirm preliminary report sent if holding past 24 h.";
          pushUniqueWarn(msg);
          addIssue(issues, "WARNING", `${isolate.label} ID`, msg, { tab: "identification", id: "idWorkup_api48hPrelimSent", isolateId: isolate.id });
        }
      } else if (workup.manualSystem === "an_ident" || isAnaerobe) {
        visibleBenchKeys = ["eyLecithinase", "eyLipase", "anIdentBile", "motility", "urease"];
      } else {
        visibleBenchKeys = [
          "tubeCoagulase", "novobiocin", "taxoA", "taxoP", "bileSolubility", "camp",
          "hippurate", "nacl65", "bea", "motility", "alaPorphyrin", "growth42C",
          "cetrimide", "dnase", "h2s", "urease", "onpg", "ldc", "pda",
        ];
      }

      if (isAnaerobe && workup.aerotolChocCo2 === "GROWTH") {
        const msg = "Aerotolerance CHOC/CO2 showed GROWTH — organism is a facultative anaerobe/aerotolerant, not an obligate anaerobe.";
        pushUniqueWarn(msg);
        addIssue(issues, "WARNING", `${isolate.label} ID`, msg, { tab: "identification", id: "idWorkup_aerotolChocCo2", isolateId: isolate.id });
        addReq("anaer_aero", "Aerotolerance confirms obligate anaerobe", false, "WARNING", "Growth on CHOC/CO2");
      }
    }

    // Surface targeted BSL-3 rule-out tests on any ID method when a biosafety flag is checked
    const needSpot = [];
    const needBench = [];
    if (bn.medusaHead) {
      needSpot.push("catalase");
      needBench.push("motility");
    }
    if (bn.friedEgg48h) {
      needSpot.push("catalase", "oxidase");
      needBench.push("urease");
    }
    if (gram === "gncb" && isolate?.macGrowth === "NG") {
      needSpot.push("catalase", "oxidase");
      needBench.push("urease");
    }
    for (const k of needSpot) {
      if (!visibleSpotKeys.includes(k)) visibleSpotKeys.push(k);
    }
    for (const k of needBench) {
      if (!visibleBenchKeys.includes(k)) visibleBenchKeys.push(k);
    }

    // Preserve any user-entered spot or bench values across method switches so data is never silently hidden
    const extraEnteredSpotKeys = [];
    for (const def of Config.SPOT_TEST_DEFS) {
      if (sp[def.key] && !visibleSpotKeys.includes(def.key)) {
        visibleSpotKeys.push(def.key);
        extraEnteredSpotKeys.push(def.key);
      }
    }
    const extraEnteredBenchKeys = [];
    for (const def of Config.BENCH_TEST_DEFS) {
      if (bn[def.key] !== "" && bn[def.key] !== false && bn[def.key] !== undefined && !visibleBenchKeys.includes(def.key)) {
        visibleBenchKeys.push(def.key);
        extraEnteredBenchKeys.push(def.key);
      }
    }

    return {
      methodKey,
      methodMeta,
      methodBanner,
      visibleWorkupKeys,
      visibleSpotKeys,
      visibleBenchKeys,
      extraEnteredSpotKeys,
      extraEnteredBenchKeys,
      requiredFollowUps,
      issues,
      warnings,
    };
  }

  function evaluateIsolateId(isolate, caseState) {
    const issues = [];
    const safetyAlerts = [];
    const warnings = [];
    const sp = isolate?.spot || {};
    const bn = isolate?.bench || {};
    const wu = isolate?.idWorkup || {};
    const hasWorkupEntry = Boolean(
      wu.m35ClassicMorph || wu.rapidPigment || wu.rapidStrepLatex || wu.rapidTumblingRT || wu.rapidCefinase
      || wu.maldiScore || wu.maldiAcetateSerology || wu.maldiCultureAgeOk === false
      || (wu.autoConfidence && wu.autoConfidence !== "high") || wu.autoOffline24hDone
      || (wu.manualSystem && wu.manualSystem !== "tubes") || wu.apiProfileCode?.trim()
      || wu.apiMineralOil || wu.api48hPrelimSent || wu.aerotolChocCo2 || wu.aerotolBruAno2
    );
    const hasAnyIdEntry = Boolean(
      isolate?.confirmedOrganismId || isolate?.gramShape || isolate?.oxygen || isolate?.hemolysis
      || isolate?.macGrowth || isolate?.chocOnly || isolate?.smearFromMac
      || isolate?.purityPlate === "mixed" || hasWorkupEntry
      || Object.values(sp).some(Boolean)
      || Object.values(bn).some(v => v !== "" && v !== false)
    );

    if (isolate?.smearFromMac) {
      addIssue(issues, "ERROR", `${isolate.label} ID`, "Colony Gram smear was made from MAC (distorts morphology / crystal violet artifact). Repeat smear from BAP or CHOC.", { tab: "identification", id: "idSmearFromMac", isolateId: isolate.id });
    }
    if (isolate?.purityPlate === "mixed") {
      addIssue(issues, "ERROR", `${isolate.label} ID`, "Purity plate is MIXED. Subculture to isolated colonies before reporting ID or AST.", { tab: "identification", id: "idPurityPlate", isolateId: isolate.id });
    }

    // BSL-3 biosafety triage (shared across ID + method gating)
    for (const alert of detectBsl3Alerts(isolate, caseState)) {
      safetyAlerts.push(alert.message);
      addIssue(issues, alert.severity, `${isolate.label} Biosafety`, alert.message, { tab: "identification", id: alert.id, isolateId: isolate.id });
    }

    // Score candidate organisms
    const candidates = Config.ORGANISMS.map(org => {
      let score = 0;
      let max = 0;
      const check = (obs, exp, weight = 1) => {
        if (obs === "" || obs === undefined || obs === null || obs === false) return;
        max += weight;
        if (obs === exp) score += weight;
        else score -= weight * 0.7;
      };
      check(isolate.gramShape, org.gramShape, 2);
      check(isolate.oxygen, org.oxygen, 1.5);
      check(isolate.hemolysis, org.hemolysis, 1);
      check(isolate.macGrowth, org.macGrowth, 1.5);
      if (isolate.chocOnly) {
        max += 2;
        score += org.chocOnly ? 2 : -1.8;
      }
      Object.entries(org.spot || {}).forEach(([k, exp]) => {
        if (sp[k]) check(sp[k], exp, 1.5);
      });
      Object.entries(org.bench || {}).forEach(([k, exp]) => {
        if (bn[k] !== "" && bn[k] !== false && bn[k] !== undefined) check(bn[k], exp, 1.5);
      });
      const pct = max > 0 ? Math.max(0, Math.min(100, Math.round((score / max) * 100))) : 0;
      return { org, score, max, pct };
    })
      .filter(c => c.max > 0 && c.score > 0)
      .sort((a, b) => (b.pct - a.pct) || (b.score - a.score))
      .slice(0, 6);

    const organism = hasOwn(Config.ORGANISM_MAP, isolate?.confirmedOrganismId)
      ? Config.ORGANISM_MAP[isolate.confirmedOrganismId]
      : null;

    const followUpPlan = getIdFollowUpPlan(isolate, caseState);
    for (const iss of followUpPlan.issues) issues.push(iss);
    for (const w of followUpPlan.warnings) {
      if (!warnings.includes(w)) warnings.push(w);
    }

    if (organism?.routineAstNotNeeded) {
      const msg = `${organism.shortName}: susceptibility is predictable — routine AST is generally not necessary unless clinically indicated (e.g., severe penicillin allergy).`;
      if (!warnings.includes(msg)) warnings.push(msg);
    }

    return {
      hasAnyIdEntry,
      organism,
      topMatches: candidates,
      followUpPlan,
      safetyAlerts,
      warnings,
      issues,
    };
  }

  function evaluateTableRow(row, method, rawVal, { speciesOverride = null, autoRoundEtestUp = true } = {}) {
    const isKb = method === "KB";
    const parsed = isKb ? parseDiskMm(rawVal) : parseMicReading(rawVal);
    if (parsed.empty) {
      return { empty: true, valid: true, rawInterp: "", numericValue: null, op: "", displayValue: "", roundedNote: "" };
    }
    if (!parsed.valid) {
      return { empty: false, valid: false, rawInterp: "INVALID", numericValue: null, op: "", displayValue: String(rawVal), error: parsed.error, roundedNote: "" };
    }

    let val = parsed.value;
    let roundedNote = "";
    if (!isKb && method === "Etest" && autoRoundEtestUp) {
      const r = roundEtestHalfStopUp(val);
      if (r.changed) {
        roundedNote = `Etest ${val} rounded UP → ${r.rounded} µg/mL`;
        val = r.rounded;
      }
    }

    const sBp = speciesOverride?.[isKb ? "kbS" : "micS"] ?? row[isKb ? "kbS" : "micS"];
    const iLo = speciesOverride?.[isKb ? "kbILow" : "micILow"] ?? row[isKb ? "kbILow" : "micILow"];
    const iHi = speciesOverride?.[isKb ? "kbIHigh" : "micIHigh"] ?? row[isKb ? "kbIHigh" : "micIHigh"];
    const rBp = speciesOverride?.[isKb ? "kbR" : "micR"] ?? row[isKb ? "kbR" : "micR"];
    const iType = speciesOverride?.[isKb ? "kbIType" : "micIType"] ?? row[isKb ? "kbIType" : "micIType"];

    const hasS = sBp !== null && sBp !== undefined && sBp !== "";
    const hasI = iLo !== null && iLo !== undefined && iLo !== "" && iHi !== null && iHi !== undefined && iHi !== "";
    const hasR = rBp !== null && rBp !== undefined && rBp !== "";

    if (!hasS && !hasI && !hasR) {
      return {
        empty: false,
        valid: false,
        rawInterp: "NO_BP",
        numericValue: val,
        op: parsed.op,
        displayValue: isKb ? `${val} mm` : formatMicDisplay(parsed.op, val),
        error: isKb
          ? `${row.agent}: disk diffusion is NOT validated by CLSI — perform MIC.`
          : `${row.agent}: no MIC breakpoint defined for this method.`,
        roundedNote,
      };
    }

    let interp = "";
    if (iType === "I_R_ONLY") {
      interp = val >= rBp ? "R" : "I";
    } else if (iType === "NS_ONLY") {
      interp = isKb ? (val >= sBp ? "S" : "NS") : (val <= sBp ? "S" : "NS");
    } else if (isKb) {
      if (hasS && val >= sBp) interp = "S";
      else if (hasR && val <= rBp) interp = "R";
      else if (hasI && val >= iLo && val <= iHi) interp = iType === "SDD" ? "SDD" : "I";
      else interp = hasI ? (iType === "SDD" ? "SDD" : "I") : (val >= (rBp + 1) ? "S" : "R");
    } else {
      if (hasS && val <= sBp) interp = "S";
      else if (hasR && val >= rBp) interp = "R";
      else if (hasI && val >= iLo && val <= iHi) interp = iType === "SDD" ? "SDD" : "I";
      else interp = hasI ? (iType === "SDD" ? "SDD" : "I") : "I";
    }

    return {
      empty: false,
      valid: true,
      rawInterp: interp,
      numericValue: val,
      op: parsed.op,
      displayValue: isKb ? `${val} mm` : formatMicDisplay(parsed.op, val),
      roundedNote,
    };
  }

  function getSpeciesOverride(org, row, isUrine) {
    if (!org) return null;
    if (org.staphRuleGroup === "cons") {
      if (row.code === "FOX") return { kbS: 25, kbILow: null, kbIHigh: null, kbR: 24, kbIType: "", micS: 4, micILow: null, micIHigh: null, micR: 8, micIType: "" };
      if (row.code === "OX") return { micS: 0.5, micILow: null, micIHigh: null, micR: 1, micIType: "" };
    }
    if (org.enteroSpeciesGroup === "faecium" && row.code === "DAP") {
      return { micS: null, micILow: 0.001, micIHigh: 4, micR: 8, micIType: "SDD" };
    }
    if (org.cfoUtiSurrogateEligible && isUrine && row.code === "CFZ") {
      return { kbS: 15, kbILow: null, kbIHigh: null, kbR: 14, kbIType: "", micS: 16, micILow: null, micIHigh: null, micR: 32, micIType: "" };
    }
    return null;
  }

  function evaluateMdroAssays(isolate, astContext, caseState, settings) {
    const m = isolate?.mdro || {};
    const org = astContext?.organism || null;
    const isCns = Boolean(caseState?.specimen?.source === "csf");
    const isSterile = Boolean(Config.SPECIMEN_SOURCES[caseState?.specimen?.source]?.sterile);
    const isEnterobacterales = org?.clsiTable === "2A-1";
    const isPseudomonas = org?.clsiTable === "2B-1";
    const isStaph = org?.clsiTable === "2C";
    const isEntero = org?.clsiTable === "2D";
    const isHaem = org?.clsiTable === "2E";
    const isSpneumo = org?.clsiTable === "2G";
    const isBhs = org?.clsiTable === "2H-1";
    const autoRound = settings?.autoRoundEtestUp !== false;

    const issues = [];
    const icAlerts = [];
    const addMdroIssue = (sev, loc, msg, target = null) =>
      addIssue(issues, sev, loc, msg, target ? { ...target, isolateId: isolate.id } : { tab: "mdro", isolateId: isolate.id });
    const comments = [];
    const overrides = {};
    const indicated = new Set();

    const rawRow = (code) => astContext?.rawByCode?.[code] || null;

    // Auto-indicate triggers from AST / ID
    if (isStaph) {
      const fox = rawRow("FOX")?.rawInterp;
      const ox = rawRow("OX")?.rawInterp;
      const pen = rawRow("PEN")?.rawInterp;
      const ery = rawRow("ERY")?.rawInterp;
      const cli = rawRow("CLI")?.rawInterp;
      if (fox === "R" || ox === "R" || ox === "I") indicated.add("mrsa");
      if ((ery === "R" || ery === "I") && cli === "S") indicated.add("dTest");
      if (pen === "S") indicated.add("cefinase");
    }
    if (isEntero) {
      const van = rawRow("VAN")?.rawInterp;
      if (van === "I" || van === "R") indicated.add("vreHlar");
      if (isSterile) { indicated.add("vreHlar"); indicated.add("cefinase"); }
    }
    if (isSpneumo) {
      indicated.add("prsp");
      if ((rawRow("ERY")?.rawInterp === "R" || rawRow("ERY")?.rawInterp === "I") && rawRow("CLI")?.rawInterp === "S") {
        indicated.add("dTest");
      }
    }
    if (isBhs) {
      if ((rawRow("ERY")?.rawInterp === "R" || rawRow("ERY")?.rawInterp === "I") && rawRow("CLI")?.rawInterp === "S") {
        indicated.add("dTest");
      }
    }
    if (isHaem) {
      indicated.add("cefinase");
    }
    if (isEnterobacterales) {
      const cro = rawRow("CRO"), ctx = rawRow("CTX"), caz = rawRow("CAZ"), atm = rawRow("ATM"), fox = rawRow("FOX");
      const ert = rawRow("ERT"), mem = rawRow("MEM"), ipm = rawRow("IPM");
      if (
        (cro && ["I", "R"].includes(cro.rawInterp))
        || (ctx && ["I", "R"].includes(ctx.rawInterp))
        || (caz && ["I", "R"].includes(caz.rawInterp))
        || (atm && ["I", "R"].includes(atm.rawInterp))
        || (fox && ["I", "R"].includes(fox.rawInterp))
      ) indicated.add("esblAmpc");
      if ([ert, mem, ipm].some(r => r && ["I", "R"].includes(r.rawInterp))) indicated.add("cro");
    }
    if (isPseudomonas) {
      if (["MEM", "IPM"].some(c => ["I", "R"].includes(rawRow(c)?.rawInterp))) indicated.add("cro");
    }

    // 1. MRSA / mecC / BORSA / CoNS
    const ms = m.mrsa || {};
    const mrsaHasEntry = Object.values(ms).some(v => String(v ?? "").trim() !== "");
    let mrsaResult = { hasEntry: mrsaHasEntry, label: "Pending", cls: "badge-neutral", details: [] };
    if (mrsaHasEntry) {
      const foxCutoff = org?.staphRuleGroup === "cons" ? 24 : 21;
      const oxSCut = org?.staphRuleGroup === "cons" ? 0.5 : 2;
      const oxRCut = org?.staphRuleGroup === "cons" ? 1 : 4;
      const foxP = parseDiskMm(ms.foxMm);
      const oxP = parseMicReading(ms.oxMic);
      if (!foxP.valid) addMdroIssue("ERROR", "MRSA Panel", foxP.error, { tab: "mdro", id: "mdroMrFoxMm" });
      if (!oxP.valid) addMdroIssue("ERROR", "MRSA Panel", oxP.error, { tab: "mdro", id: "mdroMrOxMic" });

      if (ms.ox6AgarScreen && org && org.id !== "s_aureus") {
        addMdroIssue("ERROR", "MRSA Panel", `6 µg/mL oxacillin agar screen is validated for S. aureus ONLY — do NOT use for ${org.shortName}.`, { tab: "mdro", id: "mdroMrOx6" });
      }

      const foxR = !foxP.empty && foxP.valid && foxP.value <= foxCutoff;
      const foxS = !foxP.empty && foxP.valid && foxP.value > foxCutoff;
      const oxR = !oxP.empty && oxP.valid && oxP.value >= oxRCut;
      const oxS = !oxP.empty && oxP.valid && oxP.value <= oxSCut;

      const mecAPos = ms.mecAPcr === "POS";
      const mecCPos = ms.mecCPcr === "POS";
      const pbpPos = ms.pbp2aLatex === "POS";
      const pbpNeg = ms.pbp2aLatex === "NEG";

      if (isStaph && org?.staphRuleGroup === "cons" && ms.pbp2aLatex) {
        mrsaResult.details.push("Note: PBP2a latex kit validation for CoNS varies by manufacturer — verify package insert.");
      }

      if (mecCPos || (foxR && oxS && pbpNeg && !mecAPos)) {
        mrsaResult = {
          hasEntry: true,
          label: mecCPos ? "MRSA (mecC Confirmed)" : "Suspected MRSA (mecC)",
          cls: "badge-err",
          details: ["FOX-R with OX-S and PBP2a-NEG is the classic mecC signature (missed by PBP2a latex and mecA-only PCR). Send for mecC PCR and report all beta-lactams R (exc. ceftaroline)."],
        };
        icAlerts.push(`Notify Infection Control: ${mrsaResult.label} (${org?.shortName || "Staphylococcus"}).`);
        comments.push("Methicillin/oxacillin-resistant (suspected/confirmed mecC): report all beta-lactams Resistant except ceftaroline.");
        ["OX", "PEN", "AMP", "AMC", "CFZ", "CRO", "CTX", "CAZ", "FEP", "TZP", "MEM", "IPM", "ERT"].forEach(c => { overrides[c] = { interp: "R", reason: "MRSA (mecC)" }; });
      } else if (oxR && foxS && ms.amcInterp === "S" && !mecAPos && !mecCPos && !pbpPos) {
        mrsaResult = {
          hasEntry: true,
          label: "BORSA (Borderline OX-R)",
          cls: "badge-warn",
          details: ["Low-level OX-R with FOX-S and Amox-Clav S indicates hyper-produced beta-lactamase (NOT mecA/mecC MRSA)."],
        };
        comments.push("Pattern consistent with BORSA (hyper-produced beta-lactamase); not mecA/mecC-mediated MRSA.");
      } else if (oxR && foxS && ms.amcInterp === "R" && ms.mecAPcr === "NEG" && ms.mecCPcr === "NEG") {
        mrsaResult = {
          hasEntry: true,
          label: "MODSA (Modified S. aureus)",
          cls: "badge-warn",
          details: ["Non-mec, non-hyper-beta-lactamase oxacillin resistance (e.g., altered PBP3/4 or GdpP mutation)."],
        };
      } else if (mecAPos || pbpPos || foxR || ms.ox6AgarScreen === "POS" || (oxR && !foxS)) {
        const isCons = org?.staphRuleGroup === "cons";
        mrsaResult = {
          hasEntry: true,
          label: isCons ? "MR-CoNS (Oxacillin-Resistant)" : "MRSA (mecA / PBP2a Positive)",
          cls: "badge-err",
          details: [
            isCons
              ? "Coagulase-negative Staphylococcus resistant via mecA/PBP2a. Report all beta-lactams Resistant."
              : "Report ALL beta-lactams (penicillins, cephalosporins, BL/BLIs, carbapenems) Resistant except ceftaroline.",
          ],
        };
        if (!isCons && isolate?.idMethod === "Rapid Bench") {
          addMdroIssue("WARNING", "MRSA Panel", "Full phenotypic ID or MALDI-TOF (+ tube coagulase) is required before confirming MRSA — abbreviated bench workup is insufficient.", { tab: "identification", id: "idMethodSelect" });
        }
        if (!isCons) icAlerts.push("Notify Infection Control: new MRSA isolate detected.");
        comments.push(`${isCons ? "MR-CoNS" : "MRSA"}: report all beta-lactams Resistant${isCons ? "." : " (except ceftaroline)."}`);
        ["OX", "PEN", "AMP", "AMC", "CFZ", "CRO", "CTX", "CAZ", "FEP", "TZP", "MEM", "IPM", "ERT"].forEach(c => { overrides[c] = { interp: "R", reason: isCons ? "MR-CoNS" : "MRSA (mecA)" }; });
      } else if (foxS || (oxS && ms.ox6AgarScreen !== "POS")) {
        const penRaw = rawRow("PEN")?.rawInterp;
        const wild = penRaw === "S" && m.cefinase?.result === "NEG";
        mrsaResult = {
          hasEntry: true,
          label: wild ? "Wild-Type MSSA" : "Oxacillin-Susceptible (MSSA / MS-CoNS)",
          cls: "badge-ok",
          details: [wild ? "Cefoxitin S and induced cefinase NEG." : "Cefoxitin/Oxacillin susceptible; confirm Penicillin S with induced cefinase / zone-edge test."],
        };
      }
    } else if (isStaph && (rawRow("FOX")?.rawInterp === "R" || rawRow("OX")?.rawInterp === "R")) {
      const isCons = org?.staphRuleGroup === "cons";
      mrsaResult = {
        hasEntry: true,
        label: isCons ? "Presumptive MR-CoNS (AST)" : "Presumptive MRSA (AST)",
        cls: "badge-err",
        details: [
          isCons
            ? "Cefoxitin/Oxacillin tested Resistant on AST. Confirm in MRSA panel; report all beta-lactams Resistant."
            : "Cefoxitin/Oxacillin tested Resistant on AST. Complete MRSA panel (mecA/mecC/BORSA confirmation); report all beta-lactams Resistant except ceftaroline.",
        ],
      };
      if (!isCons) icAlerts.push("Notify Infection Control: presumptive MRSA detected on AST.");
      comments.push(`${isCons ? "Presumptive MR-CoNS" : "Presumptive MRSA"}: report all beta-lactams Resistant${isCons ? "." : " (except ceftaroline)."}`);
      ["OX", "PEN", "AMP", "AMC", "CFZ", "CRO", "CTX", "CAZ", "FEP", "TZP", "MEM", "IPM", "ERT"].forEach(c => {
        overrides[c] = { interp: "R", reason: isCons ? "MR-CoNS (AST)" : "MRSA (AST)" };
      });
    }

    // 2. D-Test (iMLSB)
    const dt = m.dTest || {};
    const dtHasEntry = Object.values(dt).some(v => String(v ?? "").trim() !== "");
    let dTestResult = { hasEntry: dtHasEntry, label: "Pending", cls: "badge-neutral", details: [] };
    if (dtHasEntry) {
      const spMm = parseDiskMm(dt.spacingMm);
      if (!spMm.empty && !spMm.valid) {
        addMdroIssue("ERROR", "D-Test", spMm.error, { tab: "mdro", id: "mdroDtSpacing" });
      } else if (!spMm.empty && spMm.valid) {
        if (isStaph && (spMm.value < 15 || spMm.value > 26)) {
          addMdroIssue("WARNING", "D-Test", `Staphylococcus D-test disc spacing is ${spMm.value} mm (CLSI MHA requirement: 15–26 mm edge-to-edge).`, { tab: "mdro", id: "mdroDtSpacing" });
        }
        if ((isSpneumo || isBhs) && Math.abs(spMm.value - 12) > 1) {
          addMdroIssue("WARNING", "D-Test", `Streptococcal D-test spacing is ${spMm.value} mm (CLSI BMHA/CO2 requirement: 12 mm edge-to-edge).`, { tab: "mdro", id: "mdroDtSpacing" });
        }
      }
      if (dt.result === "POS") {
        dTestResult = {
          hasEntry: true,
          label: "D-Test POSITIVE (iMLSB — erm)",
          cls: "badge-err",
          details: ["Flattening of clindamycin zone toward erythromycin disc. Override Clindamycin to RESISTANT."],
        };
        overrides.CLI = { interp: "R", reason: "iMLSB (D-Test POS)" };
        comments.push("Inducible clindamycin resistance (D-test positive, erm-mediated): Clindamycin reported Resistant to prevent clinical failure.");
      } else if (dt.result === "NEG") {
        const mech = isStaph ? "msrA" : "mef";
        dTestResult = {
          hasEntry: true,
          label: `D-Test NEGATIVE (${mech} efflux)`,
          cls: "badge-ok",
          details: [`Round clindamycin zone; macrolide resistance via ${mech} efflux pump. Report Clindamycin as Susceptible.`],
        };
      }
    }

    // 3. VRE & HLAR
    const vh = m.vreHlar || {};
    const vhHasEntry = Boolean(
      vh.bhi6Vanc || vh.vanMic || vh.teicoInterp || vh.yellowPigment || vh.motility
      || vh.xylose2hr || vh.hlarGenVal || vh.hlarStrVal || vh.hlarStr48hConfirmed
    );
    let vreResult = { hasEntry: vhHasEntry, label: "Pending", cls: "badge-neutral", hlarSummary: "", details: [] };
    if (vhHasEntry) {
      const vanP = parseMicReading(vh.vanMic);
      if (!vanP.valid) addMdroIssue("ERROR", "VRE / HLAR", vanP.error, { tab: "mdro", id: "mdroVhVanMic" });
      if (vh.bhi6Vanc === "POS" && vanP.empty) {
        addMdroIssue("WARNING", "VRE / HLAR", "Positive BHI + 6 µg/mL vancomycin screen MUST be confirmed with a vancomycin MIC and species ID.", { tab: "mdro", id: "mdroVhVanMic" });
      }
      const isIntrinsicVanC = vh.yellowPigment === "POS"
        || (vh.motility === "POS" && vh.xylose2hr === "POS")
        || org?.enteroSpeciesGroup === "vanc";

      if (isIntrinsicVanC) {
        vreResult = {
          hasEntry: true,
          label: "Intrinsic vanC (NOT True VRE)",
          cls: "badge-warn",
          details: ["Chromosomal, non-transferable vanC (E. gallinarum / E. casseliflavus / pigment rule-out). NOT an Infection Control outbreak risk."],
        };
      } else if (!vanP.empty && vanP.valid && vanP.value >= 8 && isEntero) {
        if (vh.teicoInterp === "S") {
          vreResult = {
            hasEntry: true,
            label: "VRE — vanB Phenotype",
            cls: "badge-err",
            details: [`Vancomycin MIC ${vanP.value} µg/mL, Teicoplanin S. Transferable plasmid resistance (HIGH IC priority).`],
          };
          icAlerts.push("Notify Infection Control: VRE (vanB phenotype) — contact precautions.");
        } else {
          vreResult = {
            hasEntry: true,
            label: vh.teicoInterp === "R" ? "VRE — vanA Phenotype" : "Suspected VRE (Confirm vanA/vanB)",
            cls: "badge-err",
            details: [`Vancomycin MIC ${vanP.value} µg/mL${vh.teicoInterp === "R" ? ", Teicoplanin R" : ""}. Transferable high-level resistance (HIGH IC priority).`],
          };
          icAlerts.push(`Notify Infection Control: ${vreResult.label} — contact precautions.`);
        }
        comments.push("VRE detected: colonization is not treated; active infection options include linezolid, daptomycin (not lungs), or Synercid (E. faecium only).");
      } else if (!vanP.empty && vanP.valid && isStaph) {
        if (vanP.value >= 16) {
          vreResult = { hasEntry: true, label: "VRSA (VAN MIC ≥16 µg/mL)", cls: "badge-err", details: ["Confirm vanA plasmid transfer. Immediate Infection Control & public health notification!"] };
          icAlerts.push("URGENT — Notify Infection Control & Public Health: suspected VRSA!");
        } else if (vanP.value >= 4) {
          vreResult = { hasEntry: true, label: "VISA (VAN MIC 4–8 µg/mL)", cls: "badge-warn", details: ["Intermediate vancomycin resistance (cell wall thickening). Avoid vancomycin monotherapy."] };
        }
      } else if (!vanP.empty && vanP.valid && vanP.value <= 4 && isEntero) {
        vreResult = { hasEntry: true, label: "Vancomycin-Susceptible Enterococcus", cls: "badge-ok", details: [`VAN MIC ${vanP.value} µg/mL (≤4 S).`] };
      }

      const hlarNotes = [];
      if (vh.hlarGenVal) {
        if (vh.hlarGenMethod === "KB") {
          const gp = parseDiskMm(vh.hlarGenVal);
          if (!gp.valid) addMdroIssue("ERROR", "HLAR", gp.error, { tab: "mdro", id: "mdroVhHlarGen" });
          else if (gp.value >= 7 && gp.value <= 9) {
            hlarNotes.push("Gentamicin 120 µg KB 7–9 mm = INCONCLUSIVE (confirm w/ BHI 500 µg/mL dilution).");
            addMdroIssue("WARNING", "HLAR", "Gentamicin HLAR KB zone 7–9 mm is inconclusive — confirm with BHI 500 µg/mL dilution.", { tab: "mdro", id: "mdroVhHlarGen" });
          } else if (gp.value <= 6) {
            hlarNotes.push("Gentamicin HLAR POSITIVE (R): destroys synergy for gentamicin, tobramycin, and amikacin (NOT streptomycin).");
            comments.push("HLAR Gentamicin R: NOT synergistic with cell-wall agents for gentamicin, tobramycin, or amikacin.");
          } else hlarNotes.push("Gentamicin HLAR Negative (Synergy expected).");
        } else {
          const bhiGen = String(vh.hlarGenVal).trim().toUpperCase();
          if (bhiGen === "POS") hlarNotes.push("Gentamicin HLAR POSITIVE (BHI 500 µg/mL growth).");
          else if (bhiGen === "NEG") hlarNotes.push("Gentamicin HLAR Negative.");
          else {
            addMdroIssue("ERROR", "HLAR", `Invalid BHI Gentamicin HLAR result "${vh.hlarGenVal}" — select POS or NEG.`, { tab: "mdro", id: "mdroVhHlarGen" });
            hlarNotes.push("Gentamicin HLAR BHI result INVALID.");
          }
        }
      }
      if (vh.hlarStrVal) {
        let strNeg = false;
        if (vh.hlarStrMethod === "KB") {
          const sp2 = parseDiskMm(vh.hlarStrVal);
          if (!sp2.valid) addMdroIssue("ERROR", "HLAR", sp2.error, { tab: "mdro", id: "mdroVhHlarStr" });
          else if (sp2.value >= 7 && sp2.value <= 9) {
            hlarNotes.push("Streptomycin 300 µg KB 7–9 mm = INCONCLUSIVE (confirm w/ BHI dilution).");
            addMdroIssue("WARNING", "HLAR", "Streptomycin HLAR KB zone 7–9 mm is inconclusive — confirm with BHI dilution.", { tab: "mdro", id: "mdroVhHlarStr" });
          } else if (sp2.value <= 6) {
            hlarNotes.push("Streptomycin HLAR POSITIVE (R): abolishes streptomycin synergy only.");
          } else { hlarNotes.push("Streptomycin HLAR Negative."); }
        } else {
          const bhiStr = String(vh.hlarStrVal).trim().toUpperCase();
          if (bhiStr === "POS") hlarNotes.push("Streptomycin HLAR POSITIVE (BHI growth).");
          else if (bhiStr === "NEG") { strNeg = true; hlarNotes.push("Streptomycin HLAR Negative."); }
          else {
            addMdroIssue("ERROR", "HLAR", `Invalid BHI Streptomycin HLAR result "${vh.hlarStrVal}" — select POS or NEG.`, { tab: "mdro", id: "mdroVhHlarStr" });
            hlarNotes.push("Streptomycin HLAR BHI result INVALID.");
          }
        }
        if (strNeg && !vh.hlarStr48hConfirmed) {
          addMdroIssue("WARNING", "HLAR", "Streptomycin BHI dilution negative at 24 h MUST be re-incubated and held to 48 h before finalizing Susceptible.", { tab: "mdro", id: "mdroVhStr48" });
        }
      }
      vreResult.hlarSummary = hlarNotes.join(" ");
    }

    // 4. PRSP (S. pneumoniae 3-breakpoint engine)
    const pr = m.prsp || {};
    const prHasEntry = Object.values(pr).some(v => String(v ?? "").trim() !== "");
    const prspResult = { hasEntry: prHasEntry, label: "Pending", cls: "badge-neutral", penSets: null, cephSets: null, memSet: null, details: [] };
    if (prHasEntry) {
      const ox1 = parseDiskMm(pr.ox1DiskMm);
      if (!ox1.empty) {
        if (isCns || caseState?.specimen?.source === "blood" || isSterile) {
          addMdroIssue("ERROR", "PRSP", "NEVER use 1 µg oxacillin disc on CSF, blood, or sterile-site S. pneumoniae — go straight to MIC.", { tab: "mdro", id: "mdroPrOx1" });
        } else if (!ox1.valid) {
          addMdroIssue("ERROR", "PRSP", ox1.error, { tab: "mdro", id: "mdroPrOx1" });
        } else if (ox1.value >= 20) {
          prspResult.label = "Penicillin Susceptible (Predicted by OX1 ≥20 mm)";
          prspResult.cls = "badge-ok";
          prspResult.details.push("Report Penicillin S (MIC ≤0.06 µg/mL). NEVER report oxacillin to clinician.");
        } else {
          prspResult.label = "OX1 ≤19 mm — Penicillin MIC REQUIRED";
          prspResult.cls = "badge-warn";
          prspResult.details.push("Oxacillin ≤19 mm does NOT prove resistance. Perform direct Penicillin MIC.");
          if (!pr.penMic) addMdroIssue("WARNING", "PRSP", "Oxacillin 1 µg disc ≤19 mm requires a direct Penicillin MIC (Etest or LHB BMD).", { tab: "mdro", id: "mdroPrPenMic" });
        }
      }

      const penP = parseMicReading(pr.penMic);
      if (!penP.valid) addMdroIssue("ERROR", "PRSP", penP.error, { tab: "mdro", id: "mdroPrPenMic" });
      if (!penP.empty && penP.valid) {
        const r = autoRound ? roundEtestHalfStopUp(penP.value) : { rounded: penP.value, changed: false };
        const v = r.rounded;
        const men = v <= 0.06 ? "S" : "R";
        const nonMen = v <= 2 ? "S" : v <= 4 ? "I" : "R";
        const oral = v <= 0.06 ? "S" : v < 2 ? "I" : "R";
        prspResult.penSets = { raw: penP.value, reported: v, rounded: r.changed, men, nonMen, oral };
        if (isCns) {
          prspResult.label = `CSF Penicillin MIC = ${v} µg/mL — ${men === "S" ? "Susceptible" : "Resistant"} (Meningitis)`;
          prspResult.cls = men === "S" ? "badge-ok" : "badge-err";
          comments.push(`CSF S. pneumoniae: report Meningitis breakpoint ONLY (Penicillin MIC = ${v} µg/mL — ${men}).`);
        } else {
          prspResult.label = `Penicillin MIC ${v} µg/mL — Men: ${men} | Non-Men IV: ${nonMen} | Oral: ${oral}`;
          prspResult.cls = men === "R" ? "badge-warn" : "badge-ok";
          comments.push(`Non-CSF S. pneumoniae: report all 3 penicillin breakpoints (Men: ${men}, Non-Men IV: ${nonMen}, Oral: ${oral}) at MIC ${v} µg/mL.`);
        }
      }

      const cephSets = {};
      [["CRO", "croMic", "Ceftriaxone"], ["CTX", "ctxMic", "Cefotaxime"]].forEach(([code, key, name]) => {
        const cp = parseMicReading(pr[key]);
        if (!cp.valid) addMdroIssue("ERROR", "PRSP", cp.error, { tab: "mdro", id: key === "croMic" ? "mdroPrCroMic" : "mdroPrCtxMic" });
        if (!cp.empty && cp.valid) {
          const r = autoRound ? roundEtestHalfStopUp(cp.value) : { rounded: cp.value, changed: false };
          const v = r.rounded;
          cephSets[code] = {
            name,
            reported: v,
            rounded: r.changed,
            men: v <= 0.5 ? "S" : v <= 1 ? "I" : "R",
            nonMen: v <= 1 ? "S" : v <= 2 ? "I" : "R",
          };
        }
      });
      if (Object.keys(cephSets).length > 0) prspResult.cephSets = cephSets;

      const memP = parseMicReading(pr.memMic);
      if (!memP.valid) addMdroIssue("ERROR", "PRSP", memP.error, { tab: "mdro", id: "mdroPrMemMic" });
      if (!memP.empty && memP.valid) {
        const r = autoRound ? roundEtestHalfStopUp(memP.value) : { rounded: memP.value, changed: false };
        const v = r.rounded;
        prspResult.memSet = {
          raw: memP.value,
          reported: v,
          rounded: r.changed,
          interp: v <= 0.25 ? "S" : v <= 0.5 ? "I" : "R",
        };
      }
    }

    // 5. ESBL / AmpC + 4-Disc MASTDISC
    const ea = m.esblAmpc || {};
    const eaHasEntry = Object.values(ea).some(v => String(v ?? "").trim() !== "");
    let esblAmpcResult = { hasEntry: eaHasEntry, label: "Pending", cls: "badge-neutral", esblPos: false, ampCPos: false, details: [] };
    if (eaHasEntry) {
      let esblPos = false;
      let ampCPos = false;
      const details = [];

      const checkPairMm = (aRaw, bRaw, label) => {
        const a = parseDiskMm(aRaw), b = parseDiskMm(bRaw);
        if (!a.valid) addMdroIssue("ERROR", "ESBL", a.error, { tab: "mdro" });
        if (!b.valid) addMdroIssue("ERROR", "ESBL", b.error, { tab: "mdro" });
        if (!a.empty && a.valid && !b.empty && b.valid) {
          const diff = b.value - a.value;
          details.push(`${label}: ${b.value} − ${a.value} = ${diff >= 0 ? "+" : ""}${diff} mm`);
          if (diff >= 5) esblPos = true;
        }
      };
      checkPairMm(ea.cazMm, ea.cazCaMm, "CAZ±CA");
      checkPairMm(ea.ctxMm, ea.ctxCaMm, "CTX±CA");

      const checkPairMic = (aRaw, bRaw, label) => {
        const a = parseMicReading(aRaw), b = parseMicReading(bRaw);
        if (!a.valid) addMdroIssue("ERROR", "ESBL", a.error, { tab: "mdro" });
        if (!b.valid) addMdroIssue("ERROR", "ESBL", b.error, { tab: "mdro" });
        if (!a.empty && a.valid && !b.empty && b.valid && b.value > 0) {
          const ratio = a.value / b.value;
          details.push(`${label} MIC: ${a.value} → ${b.value} (${ratio.toFixed(1)}× drop)`);
          if (ratio >= 7.99) esblPos = true;
        }
      };
      checkPairMic(ea.cazMic, ea.cazCaMic, "CAZ±CA");
      checkPairMic(ea.ctxMic, ea.ctxCaMic, "CTX±CA");

      const mA = parseDiskMm(ea.mastA), mB = parseDiskMm(ea.mastB), mC = parseDiskMm(ea.mastC), mD = parseDiskMm(ea.mastD);
      [["MAST A", mA], ["MAST B", mB], ["MAST C", mC], ["MAST D", mD]].forEach(([lbl, p]) => {
        if (!p.empty && !p.valid) addMdroIssue("ERROR", "ESBL", `${lbl}: ${p.error}`, { tab: "mdro" });
      });
      if (!mA.empty && !mB.empty && !mC.empty && !mD.empty && mA.valid && mB.valid && mC.valid && mD.valid) {
        const A = mA.value, B = mB.value, C = mC.value, D = mD.value;
        const ba = B - A, da = D - A, ca = C - A, db = D - B, dc = D - C;
        details.push(`MASTDISC: B−A=${ba}, C−A=${ca}, D−A=${da}, D−B=${db}, D−C=${dc} mm`);
        if (dc >= 5 && ba < 4) {
          esblPos = true; ampCPos = true;
          details.push("MASTDISC Pattern: ESBL + AmpC CO-PRODUCER (AmpC masked clavulanate alone!).");
        } else if (dc >= 5 && db >= 5) {
          esblPos = true; ampCPos = true;
          details.push("MASTDISC Pattern: ESBL + AmpC CO-PRODUCER.");
        } else if (ba >= 5 && da >= 5 && ca < 4) {
          esblPos = true;
          details.push("MASTDISC Pattern: ESBL ONLY.");
        } else if (ca >= 5 && db >= 5 && dc < 4) {
          ampCPos = true;
          details.push("MASTDISC Pattern: AmpC ONLY.");
        } else if (Math.max(A, B, C, D) - Math.min(A, B, C, D) <= 2) {
          details.push("MASTDISC Pattern: Neither ESBL nor AmpC.");
        } else {
          details.push("MASTDISC Pattern: Indeterminate / correlate with molecular testing.");
        }
      }

      const ccDds = parseNum(ea.ccDdsDiffMm);
      const bor = parseNum(ea.boronicDiffMm);
      if (String(ea.ccDdsDiffMm ?? "").trim() !== "" && ccDds === null) {
        addMdroIssue("ERROR", "ESBL", `Invalid CC-DDS Δ mm "${ea.ccDdsDiffMm}". Enter a number.`, { tab: "mdro" });
      }
      if (String(ea.boronicDiffMm ?? "").trim() !== "" && bor === null) {
        addMdroIssue("ERROR", "ESBL", `Invalid Boronic Δ mm "${ea.boronicDiffMm}". Enter a number.`, { tab: "mdro" });
      }
      if (ccDds !== null) {
        details.push(`CC-DDS diff: ${ccDds} mm`);
        if (ccDds >= 4) ampCPos = true;
      }
      if (bor !== null) {
        details.push(`Boronic diff: ${bor} mm`);
        if (bor >= 5) ampCPos = true;
      }
      if (ea.trisEdta === "POS") {
        ampCPos = true;
        details.push("Tris-EDTA AmpC disc POS (EDTA permeabilizes cell wall).");
      }

      if (esblPos && ampCPos) {
        esblAmpcResult = { hasEntry: true, esblPos, ampCPos, label: "ESBL + AmpC Co-Producer", cls: "badge-err", details };
        icAlerts.push("Notify Infection Control: ESBL + AmpC co-producer detected.");
      } else if (esblPos) {
        esblAmpcResult = { hasEntry: true, esblPos, ampCPos, label: "ESBL POSITIVE (Class A / 2be)", cls: "badge-err", details };
        icAlerts.push("Notify Infection Control: new ESBL-producing Enterobacterales.");
      } else if (ampCPos) {
        const isPlasmid = ["e_coli", "k_pneumoniae", "k_oxytoca", "p_mirabilis"].includes(org?.id);
        esblAmpcResult = {
          hasEntry: true,
          esblPos,
          ampCPos,
          label: isPlasmid ? "Plasmid-Mediated AmpC POSITIVE (IC Alert)" : "AmpC POSITIVE (Class C)",
          cls: isPlasmid ? "badge-err" : "badge-warn",
          details,
        };
        if (isPlasmid) icAlerts.push(`Notify Infection Control: plasmid-mediated AmpC in ${org.shortName}.`);
      } else {
        esblAmpcResult = { hasEntry: true, esblPos: false, ampCPos: false, label: "ESBL / AmpC Negative", cls: "badge-ok", details };
      }

      if (esblPos) {
        if (settings?.esblOverridePolicy !== "revised_bp_comment") {
          ["AMP", "CFZ", "CRO", "CTX", "CAZ", "FEP", "ATM"].forEach(c => { overrides[c] = { interp: "R", reason: "ESBL Positive" }; });
          comments.push("ESBL positive: report all penicillins, cephalosporins, and aztreonam Resistant regardless of in vitro result. Consider carbapenems.");
        } else {
          comments.push("ESBL detected (revised-breakpoint reporting policy): report MICs with ESBL warning comment; verify institutional policy on cephamycins/BL-BLIs.");
        }
      }
      if (ampCPos) {
        comments.push("AmpC beta-lactamase detected: organism may develop resistance on 3rd-gen cephalosporin therapy. Carbapenems (± cefepime) generally remain stable.");
      }
    }

    // 6. CRO / Carbapenemases (mCIM, eCIM, CarbaNP, CARBA 5)
    const cr = m.cro || {};
    const crHasEntry = Boolean(
      cr.mcimMm || cr.ecimMm || cr.carbaNp || cr.carbaNpSolnBAgeDays !== ""
      || (Array.isArray(cr.carba5Bands) && cr.carba5Bands.length > 0)
    );
    const croResult = { hasEntry: crHasEntry, label: "Pending", cls: "badge-neutral", details: [] };
    if (crHasEntry) {
      const details = [];
      const mcim = parseDiskMm(cr.mcimMm);
      const ecim = parseDiskMm(cr.ecimMm);

      if (!mcim.empty) {
        if (org && !isEnterobacterales && !isPseudomonas) {
          addMdroIssue("ERROR", "CRO Panel", `mCIM is validated ONLY for Enterobacterales and P. aeruginosa (not ${org.shortName}).`, { tab: "mdro", id: "mdroCrMcim" });
        } else if (!mcim.valid) {
          addMdroIssue("ERROR", "CRO Panel", mcim.error, { tab: "mdro", id: "mdroCrMcim" });
        } else if (mcim.value <= 15) {
          croResult.label = "mCIM POSITIVE (Carbapenemase Producer / CPO)";
          croResult.cls = "badge-err";
          icAlerts.push("URGENT — Notify Infection Control: Carbapenemase-producing organism (CPO/CPE) detected!");
          if (!ecim.empty) {
            if (!isEnterobacterales) {
              addMdroIssue("ERROR", "CRO Panel", "eCIM is validated for Enterobacterales ONLY (do NOT run/interpret on P. aeruginosa).", { tab: "mdro", id: "mdroCrEcim" });
            } else if (!ecim.valid) {
              addMdroIssue("ERROR", "CRO Panel", ecim.error, { tab: "mdro", id: "mdroCrEcim" });
            } else if (ecim.valid) {
              const diff = ecim.value - mcim.value;
              if (diff >= 5) {
                croResult.label = "Class B MBL (NDM / IMP / VIM)";
                details.push(`mCIM ${mcim.value} mm (≤15 POS), eCIM ${ecim.value} mm (diff +${diff} mm ≥5): EDTA-chelated Zn²⁺ metallo-beta-lactamase!`);
                comments.push("Class B MBL detected: NOT covered by CZA, MVB, or IREL. Consult ID (aztreonam ± avibactam, cefiderocol, or last-resort therapy).");
              } else {
                croResult.label = "Class A (KPC) or Class D (OXA-48) Serine Carbapenemase";
                details.push(`mCIM ${mcim.value} mm (≤15 POS), eCIM ${ecim.value} mm (diff +${diff} mm ≤4): serine carbapenemase.`);
                comments.push("Serine carbapenemase detected: KPC covered by CZA/MVB/IREL; OXA-48 covered by CZA only.");
              }
            }
          } else {
            details.push(`mCIM ${mcim.value} mm (≤15 mm POSITIVE).${isEnterobacterales ? " Enter eCIM to distinguish MBL vs serine." : ""}`);
          }
        } else if (mcim.value <= 18) {
          croResult.label = "mCIM Indeterminate (16–18 mm)";
          croResult.cls = "badge-warn";
          details.push("Repeat mCIM or perform CarbaNP / NG-Test CARBA 5 / molecular PCR.");
          if (!ecim.empty) addMdroIssue("WARNING", "CRO Panel", "Do NOT interpret eCIM unless mCIM is POSITIVE (≤15 mm).", { tab: "mdro", id: "mdroCrEcim" });
        } else {
          croResult.label = "mCIM NEGATIVE (Consider ESBL/AmpC + Porin Loss)";
          croResult.cls = "badge-ok";
          details.push(`mCIM ${mcim.value} mm (≥19 mm): carbapenemase not detected.`);
          if (!ecim.empty) addMdroIssue("WARNING", "CRO Panel", "Do NOT interpret eCIM when mCIM is NEGATIVE (≥19 mm).", { tab: "mdro", id: "mdroCrEcim" });
        }
      } else if (!ecim.empty) {
        if (!ecim.valid) addMdroIssue("ERROR", "CRO Panel", ecim.error, { tab: "mdro", id: "mdroCrEcim" });
        addMdroIssue("ERROR", "CRO Panel", "eCIM cannot be interpreted without a POSITIVE mCIM (≤15 mm).", { tab: "mdro", id: "mdroCrEcim" });
      }

      if (cr.carbaNp) {
        const ageRaw = String(cr.carbaNpSolnBAgeDays ?? "").trim();
        const age = parseNum(cr.carbaNpSolnBAgeDays);
        if (ageRaw !== "" && (age === null || age < 0 || age > 365)) {
          addMdroIssue("ERROR", "CRO Panel", `Invalid CarbaNP Solution B age "${cr.carbaNpSolnBAgeDays}". Enter 0–365 days.`, { tab: "mdro", id: "mdroCrSolnAge" });
        } else if (age !== null && age > 3) {
          addMdroIssue("ERROR", "CRO Panel", `CarbaNP Solution B is ${age} days old (>3-day shelf life) — result INVALID, prepare fresh reagent.`, { tab: "mdro", id: "mdroCrSolnAge" });
        } else if (cr.carbaNp === "POS") {
          if (croResult.cls !== "badge-err") { croResult.label = "CarbaNP POSITIVE (CPO)"; croResult.cls = "badge-err"; }
          details.push("CarbaNP rapid color shift (red → yellow): carbapenemase POSITIVE.");
          icAlerts.push("URGENT — Notify Infection Control: CarbaNP positive CPO!");
        } else if (cr.carbaNp === "NEG") {
          details.push("CarbaNP negative.");
        }
      }

      const bands = Array.isArray(cr.carba5Bands) ? cr.carba5Bands : [];
      if (bands.length > 0) {
        const hasMbl = bands.some(b => ["NDM", "IMP", "VIM"].includes(b));
        const hasOxa = bands.includes("OXA-48");
        const hasKpc = bands.includes("KPC");
        croResult.label = `CARBA 5 Positive: ${bands.join(", ")}`;
        croResult.cls = "badge-err";
        icAlerts.push(`URGENT — Notify Infection Control: CARBA 5 detected ${bands.join(", ")}!`);
        if (hasMbl) details.push("MBL band detected: NOT covered by CZA, MVB, or IREL.");
        else if (hasOxa && !hasKpc) details.push("OXA-48: active agent is ceftazidime-avibactam (CZA); MVB/IREL inactive.");
        else if (hasKpc) details.push("KPC: covered by CZA, MVB, and IREL.");
      }

      croResult.details = details;
    }

    // 7. Direct Nitrocefin (Cefinase) & BLNAR
    const cf = m.cefinase || {};
    const cfHasEntry = Boolean(cf.result || cf.source || cf.zoneEdge);
    let cefinaseResult = { hasEntry: cfHasEntry, label: "Pending", cls: "badge-neutral", details: [] };
    if (cfHasEntry) {
      if (cf.result === "POS") {
        cefinaseResult = { hasEntry: true, label: "Cefinase POSITIVE (Beta-Lactamase)", cls: "badge-err", details: ["Direct nitrocefin chromogenic shift positive."] };
        if (isHaem || isEntero) {
          overrides.AMP = { interp: "R", reason: "Cefinase POS" };
          comments.push("Beta-lactamase positive (cefinase): report Ampicillin Resistant.");
        }
        if (isStaph) {
          overrides.PEN = { interp: "R", reason: "Cefinase POS" };
          comments.push("Beta-lactamase positive (cefinase): report Penicillin Resistant.");
        }
      } else if (cf.result === "NEG") {
        if (isHaem && rawRow("AMP")?.rawInterp === "R") {
          cefinaseResult = { hasEntry: true, label: "BLNAR Suspected (Cefinase NEG + AMP R)", cls: "badge-warn", details: ["Beta-lactamase-negative, ampicillin-resistant H. influenzae due to altered chromosomal PBP."] };
          comments.push("BLNAR suspected (cefinase negative, ampicillin resistant): altered PBP mechanism.");
        } else {
          cefinaseResult = { hasEntry: true, label: "Cefinase NEGATIVE", cls: "badge-ok", details: [isStaph ? "Confirm Penicillin S using induced zone edge ('beach' = S vs 'cliff' = R)." : "No rapid beta-lactamase detected."] };
        }
      }
      if (isStaph && cf.zoneEdge === "cliff") {
        overrides.PEN = { interp: "R", reason: "Penicillin Zone-Edge Cliff" };
        cefinaseResult = { hasEntry: true, label: "Penicillin Zone-Edge 'Cliff' = Resistant", cls: "badge-err", details: ["Sharp cliff edge indicates inducible blaZ beta-lactamase."] };
      }
    }

    return {
      indicated: [...indicated],
      mrsa: mrsaResult,
      dTest: dTestResult,
      vreHlar: vreResult,
      prsp: prspResult,
      esblAmpc: esblAmpcResult,
      cro: croResult,
      cefinase: cefinaseResult,
      overrides,
      comments,
      icAlerts,
      issues,
    };
  }

  function evaluateIsolateAst(isolate, caseState, library, settings) {
    const org = hasOwn(Config.ORGANISM_MAP, isolate?.confirmedOrganismId)
      ? Config.ORGANISM_MAP[isolate.confirmedOrganismId]
      : null;
    const sp = caseState?.specimen || {};
    const src = hasOwn(Config.SPECIMEN_SOURCES, sp.source) ? Config.SPECIMEN_SOURCES[sp.source] : null;
    const age = computePatientAgeYears(caseState?.patient?.dob, caseState?.patient?.testingDate);
    const ast = isolate?.ast || {};
    const qc = ast.qc || {};
    const method = ast.method || "KB";
    const isUrine = Boolean(src?.isUrine);
    const isCns = Boolean(src?.isCns);
    const isResp = Boolean(src?.isRespiratory);
    const isSterile = Boolean(src?.sterile);
    const isMixedUrine = isUrine && sp.urineColonyCount === "mixed_3plus";

    const table = (org?.clsiTable ? library.find(t => t.table === org.clsiTable) : null) || null;
    const issues = [];
    const mandatoryComments = [];
    const icAlerts = [];

    if (!org) {
      return {
        organism: null,
        table: null,
        qcInvalid: false,
        qcReasons: [],
        rows: [],
        rawByCode: {},
        finalReportRows: [],
        suppressedRows: [],
        mandatoryComments,
        icAlerts,
        mdro: evaluateMdroAssays(isolate, { organism: null, rawByCode: {} }, caseState, settings),
        issues,
        hasAnyEntry: Object.values(ast.results || {}).some(v => String(v ?? "").trim() !== ""),
      };
    }

    // QC & method validation gates
    const qcReasons = [];
    if (isolate.purityPlate === "mixed" || qc.purityPlate === "mixed") qcReasons.push("Mixed purity plate");
    if (method === "BMD" && qc.growthControl === "clear") qcReasons.push("Growth Control (GC) clear — organism failed to grow");
    if (method === "BMD" && qc.sterilityControl === "turbid") qcReasons.push("Sterility Control (SC) turbid — contamination");
    if (method === "BMD" && qc.skippedWells === "2+") qcReasons.push("≥2 skipped wells in broth dilution");
    const addAstIssue = (sev, loc, msg, target = null) =>
      addIssue(issues, sev, loc, msg, target ? { ...target, isolateId: isolate.id } : { tab: "ast", isolateId: isolate.id });
    if (method === "BMD" && qc.skippedWells === "1") {
      addAstIssue("WARNING", `${isolate.label} AST QC`, "1 skipped well: read conservatively above the skipped well and verify purity.", { tab: "ast", id: "astQcSkipped" });
    }
    if (qc.atccStatus === "fail_unknown") qcReasons.push("ATCC QC out of range (no obvious cause — perform 5-day consecutive QC)");
    const t29212 = parseDiskMm(qc.atcc29212SxtMm);
    if (!t29212.empty && !t29212.valid) {
      addAstIssue("ERROR", `${isolate.label} AST QC`, `E. faecalis ATCC 29212 SXT: ${t29212.error}`, { tab: "ast", id: "astQcBar" });
    } else if (!t29212.empty && t29212.valid && t29212.value <= 20) {
      qcReasons.push(`E. faecalis ATCC 29212 SXT = ${t29212.value} mm (≤20 mm — excess thymidine in MHA/BMHA lot!)`);
    }

    const qcInvalid = qcReasons.length > 0;
    qcReasons.forEach(r => { addAstIssue("ERROR", `${isolate.label} AST QC`, `INVALID AST — ${r}.`, { tab: "ast", id: "astQcBar" }); });

    if (ast.inoculum === "broth" && ["2C", "2E", "2G", "2H-1"].includes(org.clsiTable)) {
      addAstIssue("ERROR", `${isolate.label} AST`, `Broth (log-phase) inoculum is FORBIDDEN for ${org.shortName}. Use direct colony suspension (#0.5 McFarland, ≤15 min).`, { tab: "ast", id: "astInoculum" });
    }
    if (org.clsiTable === "2E" && ast.media === "MH-F" && String(ast.results?.SXT ?? "").trim() !== "") {
      addAstIssue("ERROR", `${isolate.label} AST`, "Do NOT use MH-F for Haemophilus SXT disk diffusion — use HTM only.", { tab: "ast", id: "astMedia" });
    }
    if (method === "Automated" && (org.clsiTable === "2C" || org.clsiTable === "2D")) {
      addAstIssue("WARNING", `${isolate.label} AST`, "Automated systems read ≤16 h and can miss slow mecA/MRSA and VRE. Confirm oxacillin/cefoxitin or vancomycin offline (full 24 h).", { tab: "ast", id: "astMethodSelect" });
    }

    if (org.spiceAmpC) {
      mandatoryComments.push(`${org.shortName} (SPiCE / AmpC group): may develop resistance during prolonged 3rd-generation cephalosporin therapy.`);
    }
    if (isMixedUrine) {
      mandatoryComments.push("Urine culture grew ≥3 morphotypes (contaminated). Routine AST suppressed.");
    }

    const tableRows = table?.rows || [];
    const rawByCode = {};
    const rows = tableRows.map(row => {
      const rawVal = ast.results?.[row.code] ?? "";
      const spOv = getSpeciesOverride(org, row, isUrine);
      const ev = evaluateTableRow(row, method, rawVal, {
        speciesOverride: spOv,
        autoRoundEtestUp: settings?.autoRoundEtestUp !== false,
      });
      if (!ev.valid && ev.error) {
        addAstIssue("ERROR", `${isolate.label} AST`, `${row.agent}: ${ev.error}`, { tab: "ast", scope: "ast", cellId: row.code });
      }
      if (org.clsiTable === "2H-1" && row.code === "PEN" && ev.rawInterp === "NS") {
        addAstIssue("ERROR", `${isolate.label} AST`, `Penicillin non-susceptible ${org.shortName} — STOP, verify ID, repeat AST, and refer to reference lab!`, { tab: "ast", scope: "ast", cellId: row.code });
      }
      const isIntrinsic = (org.intrinsicR || []).includes(row.code);
      if (isIntrinsic && ev.rawInterp === "S") {
        addAstIssue("ERROR", `${isolate.label} Antibiogram`, `Unusual result: ${org.shortName} tested S to ${row.agent}, which is INTRINSICALLY RESISTANT. Stop and verify ID/AST!`, { tab: "ast", scope: "ast", cellId: row.code });
      }
      const entry = { row, rawVal, ...ev, isIntrinsic, isCfoUti: Boolean(org.cfoUtiSurrogateEligible && isUrine && row.code === "CFZ") };
      rawByCode[row.code] = entry;
      return entry;
    });

    // Run MDRO panel evaluation with AST raw results
    const mdro = evaluateMdroAssays(isolate, { organism: org, rawByCode }, caseState, settings);
    issues.push(...mdro.issues);
    icAlerts.push(...mdro.icAlerts);
    mandatoryComments.push(...mdro.comments);

    // Determine if lower tier has I/R/SDD/NS for cascade reporting
    const activeTier1 = rows.filter(r => !r.empty && r.valid && String(r.row.tier) === "1");
    const tier1AllS = activeTier1.length > 0 && activeTier1.every(r => (mdro.overrides[r.row.code]?.interp || (r.isIntrinsic ? "R" : r.rawInterp)) === "S");
    const activeTier2 = rows.filter(r => !r.empty && r.valid && String(r.row.tier) === "2");
    const tier2HasNonS = activeTier2.some(r => ["I", "SDD", "R", "NS"].includes(mdro.overrides[r.row.code]?.interp || (r.isIntrinsic ? "R" : r.rawInterp)));
    const activeTier12 = rows.filter(r => !r.empty && r.valid && ["1", "2"].includes(String(r.row.tier)));
    const tier12AllS = activeTier12.length > 0 && activeTier12.every(r => (mdro.overrides[r.row.code]?.interp || (r.isIntrinsic ? "R" : r.rawInterp)) === "S");
    const hasConfirmedMdro = Boolean(
      mdro.esblAmpc.esblPos || mdro.esblAmpc.ampCPos
      || mdro.mrsa.cls === "badge-err" || mdro.vreHlar.cls === "badge-err" || mdro.cro.cls === "badge-err"
    );

    // Unperformed D-test hold gate
    const needsDTestHold = ["2C", "2G", "2H-1"].includes(org.clsiTable)
      && ["I", "R"].includes(rawByCode.ERY?.rawInterp)
      && rawByCode.CLI?.rawInterp === "S"
      && !isolate.mdro?.dTest?.result;
    if (needsDTestHold) {
      addAstIssue("WARNING", `${isolate.label} AST`, "Erythromycin I/R with Clindamycin S requires D-test before reporting Clindamycin Susceptible.", { tab: "mdro" });
    }

    // Direct Tab 3 S. pneumoniae OX1 screen safety gates
    if (org.clsiTable === "2G" && rawByCode.OX1 && !rawByCode.OX1.empty) {
      if (isCns || sp.source === "blood" || isSterile) {
        addAstIssue("ERROR", `${isolate.label} AST`, "NEVER use 1 µg oxacillin disc on CSF/sterile S. pneumoniae — perform direct MIC.", { tab: "ast", scope: "ast", cellId: "OX1" });
      } else if (rawByCode.OX1.valid && rawByCode.OX1.numericValue <= 19 && rawByCode.PEN?.empty) {
        addAstIssue("WARNING", `${isolate.label} AST`, "OX1 ≤19 mm is inconclusive — perform direct Penicillin MIC.", { tab: "ast", scope: "ast", cellId: "OX1" });
      }
    }

    const finalReportRows = [];
    const suppressedRows = [];

    const processedRows = rows.map(r => {
      const { row } = r;
      let finalInterp = r.rawInterp;
      let overrideReason = "";
      let suppressed = false;
      let suppressReason = "";

      if (r.isIntrinsic && !r.empty) {
        finalInterp = "R";
        overrideReason = "Intrinsic R";
      }
      if (mdro.overrides[row.code] && (!r.empty || ["OX", "PEN", "AMP", "CLI"].includes(row.code))) {
        finalInterp = mdro.overrides[row.code].interp;
        overrideReason = mdro.overrides[row.code].reason;
      }

      // Direct Tab 3 S. pneumoniae multi-breakpoint interpretation
      if (org.clsiTable === "2G" && !r.empty && r.valid) {
        const v = r.numericValue;
        if (row.siteRule === "spneumo_3bp") {
          const men = v <= 0.06 ? "S" : "R";
          const nonMen = v <= 2 ? "S" : v <= 4 ? "I" : "R";
          const oral = v <= 0.06 ? "S" : v < 2 ? "I" : "R";
          if (isCns) {
            finalInterp = men;
            overrideReason = "Meningitis BP only";
            mandatoryComments.push(`CSF S. pneumoniae: report Meningitis breakpoint ONLY (Penicillin MIC = ${v} µg/mL — ${men}).`);
          } else {
            finalInterp = nonMen;
            overrideReason = `Men: ${men} | Non-Men IV: ${nonMen} | Oral: ${oral}`;
            mandatoryComments.push(`Non-CSF S. pneumoniae: report all 3 penicillin breakpoints (Men: ${men}, Non-Men IV: ${nonMen}, Oral: ${oral}) at MIC ${v} µg/mL.`);
          }
        } else if (row.siteRule === "spneumo_men_nonmen") {
          if (isCns) {
            finalInterp = v <= 0.5 ? "S" : v <= 1 ? "I" : "R";
            overrideReason = "Meningitis BP";
          } else {
            finalInterp = v <= 1 ? "S" : v <= 2 ? "I" : "R";
            overrideReason = "Non-Meningitis BP";
          }
        }
      }

      if (row.code === "COL" && !r.empty && r.valid) {
        mandatoryComments.push("Colistin/Polymyxin B: NO CLSI Susceptible breakpoint exists (I ≤2 / R ≥4 µg/mL). Prefer alternative agents; ID consult recommended.");
      }

      const displayInterp = finalInterp === "I" && isUrine && row.urineCaret && settings?.showUrineCaret !== false
        ? "I^"
        : finalInterp;

      if (needsDTestHold && row.code === "CLI" && !r.empty && r.valid) {
        suppressed = true;
        suppressReason = "Held pending D-test (Erythromycin I/R, Clindamycin S)";
      }

      // Selective reporting rules
      if (!suppressed && !r.empty && r.valid && settings?.selectiveReporting !== false) {
        const sr = row.siteRule || "";
        if (sr === "surrogate_no_report") {
          suppressed = true; suppressReason = `Surrogate for ${row.surrogateOf} (do not report)`;
        } else if (sr === "surrogate_non_csf_only") {
          suppressed = true; suppressReason = "Screening surrogate for Penicillin (do not report)";
        } else if (org.clsiTable === "2E" && isCns && sr !== "csf_allowed") {
          suppressed = true; suppressReason = "CLSI Table 1E Footnote a: CSF restricted to AMP, 3rd-gen ceph, MEM";
        } else if (sr === "urine_only" && !isUrine) {
          suppressed = true; suppressReason = "Urine isolates only";
        } else if (sr === "urine_ecoli_only" && !(isUrine && org.id === "e_coli")) {
          suppressed = true; suppressReason = "Urine E. coli only";
        } else if (sr === "no_respiratory" && isResp) {
          suppressed = true; suppressReason = "Inactivated by pulmonary surfactant (no respiratory)";
        } else if (sr === "no_csf" && isCns) {
          suppressed = true; suppressReason = "Poor CSF penetration / not CSF reportable";
        } else if (sr === "no_csf_no_pediatric" && (isCns || (age !== null && age < 18))) {
          suppressed = true; suppressReason = isCns ? "Poor CSF penetration / not CSF reportable" : `Pediatric restriction (age ${age} < 18 yrs)`;
        } else if (sr === "no_pediatric" && age !== null && age < 18) {
          suppressed = true; suppressReason = `Pediatric restriction (age ${age} < 18 yrs)`;
        } else if (sr === "urine_only_no_pediatric" && (!isUrine || (age !== null && age < 18))) {
          suppressed = true; suppressReason = !isUrine ? "Urine isolates only" : `Pediatric restriction (age ${age} < 18 yrs)`;
        } else if (sr === "no_salmonella_shigella" && org.isSalmonellaShigella) {
          suppressed = true; suppressReason = "Clinically ineffective for Salmonella/Shigella";
        } else if (sr === "sterile_synergy" && !isSterile) {
          suppressed = true; suppressReason = "Synergy HLAR reported for sterile/invasive sites";
        }
      }

      // Cascade reporting (never suppress I, SDD, R, NS)
      if (!suppressed && !r.empty && r.valid && settings?.cascadeReporting !== false && finalInterp === "S") {
        if (String(row.tier) === "2" && tier1AllS) {
          suppressed = true; suppressReason = "Cascade: Tier 1 agents Susceptible";
        } else if (String(row.tier) === "3") {
          if (settings?.highMdroFacility === true) {
            if (tier12AllS) {
              suppressed = true; suppressReason = "Cascade: lower-tier agents Susceptible";
            }
          } else if (tier12AllS || (!tier2HasNonS && !hasConfirmedMdro)) {
            suppressed = true; suppressReason = "Cascade: Tier 3 held — Tier 2 susceptible / no MDRO (standard facility)";
          }
        }
      }

      if (qcInvalid || isMixedUrine) {
        if (!r.empty || overrideReason) {
          suppressed = true;
          suppressReason = qcInvalid ? "Blocked by failed AST QC" : "Blocked: contaminated urine (≥3 organisms)";
        }
      }

      const fullRow = { ...r, finalInterp, displayInterp, overrideReason, suppressed, suppressReason };
      if (!r.empty || overrideReason) {
        if (suppressed) suppressedRows.push(fullRow);
        else if (r.valid || overrideReason) finalReportRows.push(fullRow);
      }
      return fullRow;
    });

    const uniqueComments = [...new Set(mandatoryComments)];
    const uniqueIcAlerts = [...new Set(icAlerts)];
    const hasAnyEntry = processedRows.some(r => !r.empty) || mdro.indicated.length > 0 && (
      mdro.mrsa.hasEntry || mdro.dTest.hasEntry || mdro.vreHlar.hasEntry || mdro.prsp.hasEntry
      || mdro.esblAmpc.hasEntry || mdro.cro.hasEntry || mdro.cefinase.hasEntry
    );

    return {
      organism: org,
      table,
      qcInvalid,
      qcReasons,
      rows: processedRows,
      rawByCode,
      finalReportRows,
      suppressedRows,
      mandatoryComments: uniqueComments,
      icAlerts: uniqueIcAlerts,
      mdro,
      issues,
      hasAnyEntry,
    };
  }

  function runWorkbenchEvaluation(caseState, library, settings) {
    const specimenEval = evaluateSpecimen(caseState);
    const cultureEval = evaluateCultureCorrelation(caseState);
    const isolates = caseState?.isolates || [];
    const isolateEvals = isolates.map(iso => {
      const idEval = evaluateIsolateId(iso, caseState);
      const astEval = evaluateIsolateAst(iso, caseState, library, settings);
      return { id: iso.id, label: iso.label, idEval, astEval };
    });

    const labelIssues = [];
    const seenLabels = new Map();
    for (const iso of isolates) {
      const trimmed = String(iso?.label ?? "").trim();
      if (!trimmed) {
        addIssue(labelIssues, "WARNING", "Isolate Labels", "Isolate label is blank — assign a unique label.", { tab: "identification", id: "idLabel", isolateId: iso.id });
      } else {
        const key = trimmed.toLowerCase();
        if (seenLabels.has(key)) {
          addIssue(labelIssues, "ERROR", "Isolate Labels", `Duplicate isolate label "${trimmed}" — rename so every isolate has a unique label.`, { tab: "identification", id: "idLabel", isolateId: iso.id });
        } else {
          seenLabels.set(key, iso.id);
        }
      }
    }

    const issues = [
      ...specimenEval.issues,
      ...cultureEval.issues,
      ...labelIssues,
      ...isolateEvals.flatMap(e => [...e.idEval.issues, ...e.astEval.issues]),
    ];

    const pt = caseState?.patient || {};
    const docChecks = [
      ["ptName", Boolean(pt.name?.trim()), "Patient Name"],
      ["ptAccession", Boolean(pt.accession?.trim()), "Accession / Lab #"],
      ["spSource", Boolean(caseState?.specimen?.source), "Specimen Source"],
      ["ptCollDate", Boolean(pt.collectionDate), "Collection Date"],
      ["ptTestDate", Boolean(pt.testingDate), "Testing Date"],
      ["ptTech", Boolean(pt.techInitials?.trim()), "Tech Initials"],
    ];
    const missing = docChecks.filter(([, ok]) => !ok).map(([fieldId, , label]) => ({ fieldId, message: `${label} not entered.` }));
    const documentation = { total: docChecks.length, completed: docChecks.length - missing.length, missing };

    const hasAnyDemoInput = Boolean(
      pt.name?.trim() || pt.mrn?.trim() || pt.dob || pt.accession?.trim()
      || pt.collectionDate || pt.testingDate || pt.techInitials?.trim()
      || pt.immunocompromised || pt.postAntibiotics
    );
    const testedSections = [];
    if (specimenEval.hasAnyEntry) testedSections.push("Specimen");
    if (cultureEval.hasAnyEntry) testedSections.push("Culture");
    if (isolateEvals.some(e => e.idEval.hasAnyIdEntry)) testedSections.push("Isolate ID");
    if (isolateEvals.some(e => e.astEval.hasAnyEntry)) testedSections.push("AST/MDRO");
    const hasAnyTestingEntry = testedSections.length > 0;

    const errs = issues.filter(i => i.severity === "ERROR").length;
    const warns = issues.filter(i => i.severity === "WARNING").length;
    const validationState = errs > 0 ? "errors"
      : warns > 0 ? "warnings"
      : hasAnyTestingEntry ? "passed"
      : hasAnyDemoInput ? "no_tests"
      : "awaiting";

    const allIcAlerts = [...new Set(isolateEvals.flatMap(e => e.astEval.icAlerts))];
    const allSafetyAlerts = [...new Set(isolateEvals.flatMap(e => e.idEval.safetyAlerts))];

    return {
      specimenEval,
      cultureEval,
      isolateEvals,
      issues,
      documentation,
      hasAnyDemoInput,
      hasAnyTestingEntry,
      testedSections,
      validationState,
      allIcAlerts,
      allSafetyAlerts,
      patientAgeYears: computePatientAgeYears(pt.dob, pt.testingDate),
    };
  }

  const CE = {
    computePatientAgeYears,
    parseDiskMm,
    parseMicReading,
    roundEtestHalfStopUp,
    evaluateQScore,
    evaluateSpecimen,
    evaluateCultureCorrelation,
    evaluateIsolateId,
    getIdFollowUpPlan,
    evaluateTableRow,
    evaluateMdroAssays,
    evaluateIsolateAst,
    runWorkbenchEvaluation,
  };

  Object.assign(Micro, { CE });
})(window.Micro = window.Micro || {});
