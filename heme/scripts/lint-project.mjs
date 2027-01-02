import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const hemeDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const errors = [];
const fail = (file, msg) => errors.push(`${file}: ${msg}`);

function tokenizeJs(src) {
  const tokens = [];
  const tplStack = [];
  let i = 0;
  const n = src.length;

  const scanTemplateChunk = () => {
    let val = "";
    while (i < n) {
      const ch = src[i];
      if (ch === "\\") { val += ch + (src[i + 1] || ""); i += 2; continue; }
      if (ch === "`") { i++; tokens.push({ type: "string", value: val }); return; }
      if (ch === "$" && src[i + 1] === "{") {
        tokens.push({ type: "string", value: val });
        tokens.push({ type: "punct", value: "{" });
        tplStack.push(0);
        i += 2;
        return;
      }
      val += ch;
      i++;
    }
    tokens.push({ type: "string", value: val });
  };

  while (i < n) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === "/" && src[i + 1] === "/") {
      i += 2;
      while (i < n && src[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && src[i + 1] === "*") {
      i += 2;
      while (i < n && !(src[i] === "*" && src[i + 1] === "/")) i++;
      i += 2;
      continue;
    }
    if (ch === "`") { i++; scanTemplateChunk(); continue; }
    if (ch === '"' || ch === "'") {
      const q = ch;
      let val = "";
      i++;
      while (i < n && src[i] !== q) {
        if (src[i] === "\\") { val += src[i] + (src[i + 1] || ""); i += 2; continue; }
        val += src[i++];
      }
      i++;
      tokens.push({ type: "string", value: val });
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let val = ch;
      i++;
      while (i < n && /[A-Za-z0-9_$]/.test(src[i])) val += src[i++];
      tokens.push({ type: "ident", value: val });
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let val = ch;
      i++;
      while (i < n && /[0-9._eE]/.test(src[i])) val += src[i++];
      tokens.push({ type: "number", value: val });
      continue;
    }
    if (ch === "{") {
      if (tplStack.length > 0) tplStack[tplStack.length - 1]++;
      tokens.push({ type: "punct", value: ch });
      i++;
      continue;
    }
    if (ch === "}") {
      if (tplStack.length > 0) {
        if (tplStack[tplStack.length - 1] === 0) {
          tplStack.pop();
          tokens.push({ type: "punct", value: ch });
          i++;
          scanTemplateChunk();
          continue;
        }
        tplStack[tplStack.length - 1]--;
      }
      tokens.push({ type: "punct", value: ch });
      i++;
      continue;
    }
    if (ch === "/") {
      const prev = tokens[tokens.length - 1];
      const canStartRegex = !prev || (prev.type === "punct" && !/[)\]]/.test(prev.value)) || (prev.type === "ident" && ["return", "case", "throw", "in", "of", "typeof", "void", "delete"].includes(prev.value));
      if (canStartRegex) {
        let j = i + 1;
        let inClass = false;
        let valid = false;
        while (j < n && src[j] !== "\n") {
          if (src[j] === "\\") { j += 2; continue; }
          if (src[j] === "[") inClass = true;
          else if (src[j] === "]") inClass = false;
          else if (src[j] === "/" && !inClass) { valid = true; j++; break; }
          j++;
        }
        if (valid) {
          while (j < n && /[a-z]/i.test(src[j])) j++;
          tokens.push({ type: "regex", value: src.slice(i, j) });
          i = j;
          continue;
        }
      }
    }
    if ((ch === "+" && src[i + 1] === "+") || (ch === "-" && src[i + 1] === "-")) {
      tokens.push({ type: "punct", value: ch + ch });
      i += 2;
      continue;
    }
    tokens.push({ type: "punct", value: ch });
    i++;
  }
  return tokens;
}

function findMatchingBrace(tokens, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < tokens.length; i++) {
    if (tokens[i].type === "punct" && tokens[i].value === "{") depth++;
    else if (tokens[i].type === "punct" && tokens[i].value === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function parseTopLevelObjectKeys(tokens, openIdx, closeIdx, fileLabel, kind) {
  const keys = [];
  let i = openIdx + 1;
  while (i < closeIdx) {
    const tok = tokens[i];
    if (tok.type === "punct" && tok.value === ",") { i++; continue; }
    if (tok.type !== "ident" && tok.type !== "string") {
      fail(fileLabel, `Unexpected token "${tok.value}" in ${kind} object literal.`);
      return keys;
    }
    keys.push(tok.value);
    i++;
    let braceDepth = 0;
    let parenDepth = 0;
    let bracketDepth = 0;
    while (i < closeIdx) {
      const cur = tokens[i];
      if (cur.type === "punct") {
        if (cur.value === "{") braceDepth++;
        else if (cur.value === "}") braceDepth--;
        else if (cur.value === "(") parenDepth++;
        else if (cur.value === ")") parenDepth--;
        else if (cur.value === "[") bracketDepth++;
        else if (cur.value === "]") bracketDepth--;
        else if (cur.value === "," && braceDepth === 0 && parenDepth === 0 && bracketDepth === 0) { i++; break; }
      }
      i++;
    }
  }
  return keys;
}

function parseScriptTags(html) {
  const withoutComments = html.replace(/<!--[\s\S]*?-->/g, "");
  const scripts = [];
  const tagRe = /<script\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>/gi;
  for (const match of withoutComments.matchAll(tagRe)) {
    const src = match[1] ?? match[2];
    if (src) scripts.push(src);
  }
  return scripts;
}

const indexPath = path.join(hemeDir, "index.html");
if (!fs.existsSync(indexPath)) {
  fail("index.html", "Missing index.html.");
} else {
  const html = fs.readFileSync(indexPath, "utf8");
  const scriptSrcs = parseScriptTags(html);
  const loadedJsFiles = [];

  for (const src of scriptSrcs) {
    if (/^(?:https?:)?\/\//i.test(src)) continue;
    const resolved = path.resolve(hemeDir, src);
    const rel = path.relative(hemeDir, resolved).split(path.sep).join("/");
    if (!fs.existsSync(resolved)) { fail("index.html", `Referenced script does not exist: ${src}`); continue; }
    if (rel.startsWith("js/") && rel.endsWith(".js")) loadedJsFiles.push(rel);
  }

  const walkJs = (dir, base = dir) => {
    const out = [];
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name.startsWith(".")) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) out.push(...walkJs(full, base));
      else if (ent.isFile() && ent.name.endsWith(".js")) out.push(`js/${path.relative(base, full).split(path.sep).join("/")}`);
    }
    return out;
  };
  for (const match of html.replace(/<!--[\s\S]*?-->/g, "").matchAll(/<link\b[^>]*\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>/gi)) {
    const href = match[1] ?? match[2];
    if (!href || /^(?:https?:\/\/|\/\/|data:)/i.test(href)) continue;
    const resolved = path.resolve(hemeDir, href);
    if (!fs.existsSync(resolved)) fail("index.html", `Referenced stylesheet/asset does not exist: ${href}`);
  }
  const hasLibraryBundle = scriptSrcs.some((src) => {
    if (/^(?:https?:)?\/\//i.test(src)) return false;
    return path.relative(hemeDir, path.resolve(hemeDir, src)).split(path.sep).join("/") === "reference_library/library_bundle.js";
  });
  if (!hasLibraryBundle) {
    fail("index.html", "Missing script tag for reference_library/library_bundle.js.");
  }

  const jsDir = path.join(hemeDir, "js");
  const diskJsFiles = walkJs(jsDir).sort();
  const loadedSet = new Set(loadedJsFiles);
  for (const file of diskJsFiles) {
    if (!loadedSet.has(file)) fail(file, "File exists in js/ but is not loaded by index.html.");
  }

  const exportedBy = new Map();
  const accessedProps = [];

  for (const rel of loadedJsFiles) {
    const src = fs.readFileSync(path.join(hemeDir, rel), "utf8");
    const trimmed = src.trim();
    if (!/^\(function \(Heme\) \{\s*"use strict";/.test(trimmed)) {
      fail(rel, 'Must start with `(function (Heme) {` followed by `"use strict";`.');
    }
    if (!trimmed.endsWith("})(window.Heme = window.Heme || {});")) {
      fail(rel, "Must end with `})(window.Heme = window.Heme || {});`.");
    }

    const tokens = tokenizeJs(src);
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (t.type === "ident" && t.value === "const" && tokens[i + 1]?.type === "punct" && tokens[i + 1].value === "{") {
        const closeIdx = findMatchingBrace(tokens, i + 1);
        if (closeIdx === -1) { fail(rel, "Unclosed destructuring block."); continue; }
        if (tokens[closeIdx + 1]?.type === "punct" && tokens[closeIdx + 1].value === "=" && tokens[closeIdx + 2]?.type === "ident" && tokens[closeIdx + 2].value === "Heme") {
          const imports = parseTopLevelObjectKeys(tokens, i + 1, closeIdx, rel, "Heme import");
          for (const key of imports) {
            if (!exportedBy.has(key)) fail(rel, `Imports Heme.${key} before any earlier script exports it.`);
          }
          i = closeIdx + 2;
          continue;
        }
      }
      if (
        t.type === "ident" && t.value === "Object" &&
        tokens[i + 1]?.type === "punct" && tokens[i + 1].value === "." &&
        tokens[i + 2]?.type === "ident" && tokens[i + 2].value === "assign" &&
        tokens[i + 3]?.type === "punct" && tokens[i + 3].value === "(" &&
        tokens[i + 4]?.type === "ident" && tokens[i + 4].value === "Heme" &&
        tokens[i + 5]?.type === "punct" && tokens[i + 5].value === "," &&
        tokens[i + 6]?.type === "punct" && tokens[i + 6].value === "{"
      ) {
        const closeIdx = findMatchingBrace(tokens, i + 6);
        if (closeIdx === -1) { fail(rel, "Unclosed Object.assign(Heme, { ... }) block."); continue; }
        const exports = parseTopLevelObjectKeys(tokens, i + 6, closeIdx, rel, "Heme export");
        for (const key of exports) {
          if (exportedBy.has(key)) fail(rel, `Duplicate Heme export "${key}" (already exported by ${exportedBy.get(key)}).`);
          else exportedBy.set(key, rel);
        }
        i = closeIdx;
        continue;
      }
      if (
        t.type === "ident" && t.value === "Heme" &&
        !(tokens[i - 1]?.type === "punct" && tokens[i - 1].value === ".") &&
        tokens[i + 1]?.type === "punct" && tokens[i + 1].value === "." &&
        tokens[i + 2]?.type === "ident"
      ) {
        accessedProps.push({ file: rel, prop: tokens[i + 2].value });
      }
    }
  }

  for (const { file, prop } of accessedProps) {
    if (!exportedBy.has(prop)) fail(file, `Accesses Heme.${prop}, which is not exported by any loaded script.`);
  }

  const pyFile = "reference_library/build_library_index.py";
  const pyCheck = spawnSync(
    "python3",
    ["-B", "-c", "import ast, pathlib, sys; ast.parse(pathlib.Path(sys.argv[1]).read_text(encoding='utf-8'), filename=sys.argv[1])", pyFile],
    { cwd: hemeDir, encoding: "utf8" },
  );
  if (pyCheck.error) fail(pyFile, `Failed to run python3 AST check: ${pyCheck.error.message}`);
  else if (pyCheck.status !== 0) fail(pyFile, `Python AST check failed: ${(pyCheck.stderr || pyCheck.stdout).trim()}`);

  const walkCsv = (dir, base = dir) => {
    const out = [];
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name.startsWith(".")) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) out.push(...walkCsv(full, base));
      else if (ent.isFile() && ent.name.endsWith(".csv")) out.push(path.relative(base, full).split(path.sep).join("/"));
    }
    return out;
  };
  const parseCsvRows = (raw) => {
    const input = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    const rows = [];
    let row = [];
    let cur = "";
    let inQ = false;
    let justClosedQ = false;
    for (let i = 0; i < input.length; i++) {
      const ch = input[i];
      if (inQ) {
        if (ch === '"') {
          if (input[i + 1] === '"') { cur += '"'; i++; }
          else { inQ = false; justClosedQ = true; }
        } else cur += ch;
      } else if (ch === '"') {
        if (cur.trim() !== "") throw new SyntaxError("Unexpected quote inside unquoted CSV field.");
        cur = "";
        inQ = true;
      } else if (ch === ",") {
        row.push(cur.trim());
        cur = "";
        justClosedQ = false;
      } else if (ch === "\n") {
        row.push(cur.trim());
        if (row.some((c) => c !== "")) rows.push(row);
        row = [];
        cur = "";
        justClosedQ = false;
      } else {
        if (justClosedQ && !/\s/.test(ch)) throw new SyntaxError("Unexpected character after closing CSV quote.");
        if (!justClosedQ) cur += ch;
      }
    }
    if (inQ) throw new SyntaxError("Unclosed quoted CSV field at end of file.");
    row.push(cur.trim());
    if (row.some((c) => c !== "")) rows.push(row);
    return rows;
  };

  const libDir = path.join(hemeDir, "reference_library");
  const csvFiles = walkCsv(libDir).sort();
  const hasher = crypto.createHash("sha256");
  for (const f of csvFiles) {
    const raw = fs.readFileSync(path.join(libDir, f), "utf8").replace(/\r\n/g, "\n");
    hasher.update(f);
    hasher.update("\0");
    hasher.update(raw);
    hasher.update("\0");
    let parsedRows;
    try { parsedRows = parseCsvRows(raw); }
    catch (err) { fail(`reference_library/${f}`, err.message); continue; }
    const dataRows = parsedRows.filter((r) => !String(r[0] || "").startsWith("#"));
    if (dataRows.length < 2) {
      fail(`reference_library/${f}`, "Missing CSV header or data rows.");
    } else {
      const hdrs = dataRows[0].map((h) => h.trim().toLowerCase());
      const hdrCount = hdrs.length;
      if (!hdrs.includes("code") || !hdrs.includes("name")) {
        fail(`reference_library/${f}`, "Missing required code/name header columns.");
      }
      const codeIdx = hdrs.indexOf("code");
      const seenCodes = new Set();
      for (let li = 1; li < dataRows.length; li++) {
        const dr = dataRows[li];
        if (dr.length !== hdrCount) {
          fail(`reference_library/${f}`, `Data row ${li} has ${dr.length} columns (expected ${hdrCount}).`);
          continue;
        }
        const code = String(dr[codeIdx] || "").trim().toUpperCase();
        if (!code) fail(`reference_library/${f}`, `Data row ${li} has empty code.`);
        else if (seenCodes.has(code)) fail(`reference_library/${f}`, `Duplicate code "${code}" at data row ${li}.`);
        seenCodes.add(code);
        const lim = (k) => {
          const idx = hdrs.indexOf(k);
          if (idx === -1 || dr[idx].trim() === "") return null;
          const n = Number(dr[idx].trim());
          if (!Number.isFinite(n)) { fail(`reference_library/${f}`, `Invalid numeric ${k} "${dr[idx]}" at row ${li}.`); return null; }
          return n;
        };
        const [rl, rh, cl, ch] = ["reflow", "refhigh", "critlow", "crithigh"].map(lim);
        if (rl !== null && rh !== null && rl > rh) fail(`reference_library/${f}`, `Row ${li} (${code}): refLow > refHigh.`);
        if (cl !== null && ch !== null && cl > ch) fail(`reference_library/${f}`, `Row ${li} (${code}): critLow > critHigh.`);
        if (cl !== null && rl !== null && cl > rl) fail(`reference_library/${f}`, `Row ${li} (${code}): critLow > refLow.`);
        if (ch !== null && rh !== null && ch < rh) fail(`reference_library/${f}`, `Row ${li} (${code}): critHigh < refHigh.`);
      }
    }
  }
  const expectedVer = hasher.digest("hex").slice(0, 12);
  const manifestPath = path.join(libDir, "manifest.json");
  const bundlePath = path.join(libDir, "library_bundle.js");
  if (!fs.existsSync(manifestPath)) fail("reference_library/manifest.json", "Missing manifest.json.");
  else {
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      const mFiles = Array.isArray(manifest.files) ? [...manifest.files].sort() : [];
      if (manifest.version !== expectedVer || manifest.count !== csvFiles.length || JSON.stringify(mFiles) !== JSON.stringify(csvFiles)) {
        fail("reference_library/manifest.json", `Out of sync with CSVs (manifest=${manifest.version}, expected=${expectedVer}). Run build_library_index.py.`);
      }
    } catch (err) {
      fail("reference_library/manifest.json", `Invalid JSON: ${err.message}`);
    }
  }
  if (!fs.existsSync(bundlePath)) fail("reference_library/library_bundle.js", "Missing library_bundle.js.");
  else {
    const bundleSrc = fs.readFileSync(bundlePath, "utf8");
    const m = bundleSrc.match(/window\.HEME_LIBRARY_BUNDLE\s*=\s*(\{[\s\S]*\});?\s*$/);
    if (!m) fail("reference_library/library_bundle.js", "Missing window.HEME_LIBRARY_BUNDLE assignment.");
    else {
      try {
        const parsedBundle = JSON.parse(m[1]);
        const bFiles = Array.isArray(parsedBundle.files) ? parsedBundle.files.map((f) => f.path).sort() : [];
        if (parsedBundle.version !== expectedVer || JSON.stringify(bFiles) !== JSON.stringify(csvFiles)) {
          fail("reference_library/library_bundle.js", `Out of sync with CSVs (expected version ${expectedVer}). Run build_library_index.py.`);
        }
      } catch (err) {
        fail("reference_library/library_bundle.js", `Invalid bundle JSON: ${err.message}`);
      }
    }
  }

  const eventsSrc = fs.readFileSync(path.join(hemeDir, "js/events.js"), "utf8");
  const uiSrc = fs.readFileSync(path.join(hemeDir, "js/ui.js"), "utf8");
  const evTokens = tokenizeJs(eventsSrc);
  const actKeys = new Set();
  for (let i = 0; i < evTokens.length; i++) {
    if (evTokens[i].type === "ident" && evTokens[i].value === "ACT" && evTokens[i + 1]?.value === "=" && evTokens[i + 2]?.value === "{") {
      const closeIdx = findMatchingBrace(evTokens, i + 2);
      if (closeIdx !== -1) parseTopLevelObjectKeys(evTokens, i + 2, closeIdx, "js/events.js", "ACT").forEach((k) => { actKeys.add(k); });
    }
  }
  const combinedMarkup = `${html}\n${uiSrc}`;
  for (const match of combinedMarkup.matchAll(/data-act="([^"]+)"/g)) {
    if (!actKeys.has(match[1])) fail("data-act", `Action "${match[1]}" has no handler in js/events.js ACT.`);
  }
  const staticIds = new Set([...combinedMarkup.matchAll(/\bid="([^"$]+)"/g)].map((m) => m[1]));
  for (const match of combinedMarkup.matchAll(/data-close-modal="([^"]+)"/g)) {
    if (!staticIds.has(match[1])) fail("data-close-modal", `Modal id "${match[1]}" not found.`);
  }
  for (const match of combinedMarkup.matchAll(/data-tab="([^"]+)"/g)) {
    if (!staticIds.has(`tab-${match[1]}`)) fail("data-tab", `Tab container "tab-${match[1]}" not found.`);
  }

  if (errors.length === 0) {
    console.log(`lint-project: OK (${loadedJsFiles.length} scripts, ${exportedBy.size} Heme exports, ${accessedProps.length} Heme accesses, ${csvFiles.length} Reference CSVs v${expectedVer})`);
  }
}

if (errors.length > 0) {
  for (const err of errors) console.error(err);
  process.exit(1);
}
