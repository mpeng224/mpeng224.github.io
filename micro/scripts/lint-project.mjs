import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const microDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const errors = [];

const fail = (file, msg) => {
  errors.push(`${file}: ${msg}`);
};

const REGEX_PREV_KEYWORDS = new Set([
  "return", "throw", "case", "in", "of", "typeof", "void", "delete",
  "new", "yield", "await", "else", "do",
]);

function isIdentStart(ch) { return /[A-Za-z_$]/.test(ch); }
function isIdentPart(ch) { return /[A-Za-z0-9_$]/.test(ch); }
function canStartRegex(prev) {
  if (!prev) return true;
  if (prev.type === "punct") return !["]", ")", "++", "--"].includes(prev.value);
  if (prev.type === "ident") return REGEX_PREV_KEYWORDS.has(prev.value);
  return false;
}

function tokenizeJs(src) {
  const tokens = [];
  const templateBraceDepths = [];
  let i = 0;

  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === "/" && next === "/") { while (i < src.length && src[i] !== "\n") i++; continue; }
    if (ch === "/" && next === "*") { i += 2; while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) i++; i += 2; continue; }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      let val = "";
      i++;
      while (i < src.length && src[i] !== quote) {
        if (src[i] === "\\" && i + 1 < src.length) { val += src[i + 1]; i += 2; }
        else val += src[i++];
      }
      i++;
      tokens.push({ type: "string", value: val });
      continue;
    }
    if (ch === "`") {
      i++;
      while (i < src.length) {
        if (src[i] === "\\" && i + 1 < src.length) i += 2;
        else if (src[i] === "$" && src[i + 1] === "{") { templateBraceDepths.push(1); i += 2; break; }
        else if (src[i] === "`") { i++; break; }
        else i++;
      }
      tokens.push({ type: "template", value: "`" });
      continue;
    }
    if (ch === "}" && templateBraceDepths.length > 0) {
      const top = templateBraceDepths[templateBraceDepths.length - 1] - 1;
      if (top === 0) {
        templateBraceDepths.pop();
        i++;
        while (i < src.length) {
          if (src[i] === "\\" && i + 1 < src.length) i += 2;
          else if (src[i] === "$" && src[i + 1] === "{") { templateBraceDepths.push(1); i += 2; break; }
          else if (src[i] === "`") { i++; break; }
          else i++;
        }
        tokens.push({ type: "template", value: "`" });
        continue;
      }
      templateBraceDepths[templateBraceDepths.length - 1] = top;
      tokens.push({ type: "punct", value: "}" });
      i++;
      continue;
    }
    if (ch === "{" && templateBraceDepths.length > 0) {
      templateBraceDepths[templateBraceDepths.length - 1]++;
      tokens.push({ type: "punct", value: "{" });
      i++;
      continue;
    }
    if (ch === "/" && canStartRegex(tokens[tokens.length - 1])) {
      let inClass = false;
      i++;
      while (i < src.length) {
        if (src[i] === "\\" && i + 1 < src.length) i += 2;
        else if (src[i] === "[") { inClass = true; i++; }
        else if (src[i] === "]") { inClass = false; i++; }
        else if (src[i] === "/" && !inClass) { i++; while (i < src.length && /[a-z]/i.test(src[i])) i++; break; }
        else if (src[i] === "\n") break;
        else i++;
      }
      tokens.push({ type: "regex", value: "/" });
      continue;
    }
    if (isIdentStart(ch)) {
      let end = i + 1;
      while (end < src.length && isIdentPart(src[end])) end++;
      tokens.push({ type: "ident", value: src.slice(i, end) });
      i = end;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let end = i + 1;
      while (end < src.length && /[0-9a-fA-FxXoObBn._]/.test(src[end])) end++;
      tokens.push({ type: "number", value: src.slice(i, end) });
      i = end;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === "++" || two === "--") { tokens.push({ type: "punct", value: two }); i += 2; continue; }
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
    let braceDepth = 0, parenDepth = 0, bracketDepth = 0;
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

const indexPath = path.join(microDir, "index.html");
if (!fs.existsSync(indexPath)) {
  fail("index.html", "Missing index.html.");
} else {
  const html = fs.readFileSync(indexPath, "utf8");
  const scriptSrcs = parseScriptTags(html);
  const loadedJsFiles = [];

  for (const src of scriptSrcs) {
    if (/^(?:https?:)?\/\//i.test(src)) continue;
    const resolved = path.resolve(microDir, src);
    const rel = path.relative(microDir, resolved).split(path.sep).join("/");
    if (!fs.existsSync(resolved)) { fail("index.html", `Referenced script does not exist: ${src}`); continue; }
    if (rel.startsWith("js/") && rel.endsWith(".js")) loadedJsFiles.push(rel);
  }

  const jsDir = path.join(microDir, "js");
  const diskJsFiles = fs.readdirSync(jsDir).filter(name => name.endsWith(".js")).sort().map(name => `js/${name}`);
  const loadedSet = new Set(loadedJsFiles);
  for (const file of diskJsFiles) {
    if (!loadedSet.has(file)) fail(file, "File exists in js/ but is not loaded by index.html.");
  }

  const exportedBy = new Map();
  const accessedProps = [];

  for (const rel of loadedJsFiles) {
    const src = fs.readFileSync(path.join(microDir, rel), "utf8");
    const trimmed = src.trim();
    if (!/^\(function \(Micro\) \{\s*"use strict";/.test(trimmed)) {
      fail(rel, 'Must start with `(function (Micro) {` followed by `"use strict";`.');
    }
    if (!trimmed.endsWith("})(window.Micro = window.Micro || {});")) {
      fail(rel, "Must end with `})(window.Micro = window.Micro || {});`.");
    }

    const tokens = tokenizeJs(src);
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (t.type === "ident" && t.value === "const" && tokens[i + 1]?.type === "punct" && tokens[i + 1].value === "{") {
        const closeIdx = findMatchingBrace(tokens, i + 1);
        if (closeIdx === -1) { fail(rel, "Unclosed destructuring block."); continue; }
        if (tokens[closeIdx + 1]?.type === "punct" && tokens[closeIdx + 1].value === "=" && tokens[closeIdx + 2]?.type === "ident" && tokens[closeIdx + 2].value === "Micro") {
          const imports = parseTopLevelObjectKeys(tokens, i + 1, closeIdx, rel, "Micro import");
          for (const key of imports) {
            if (!exportedBy.has(key)) fail(rel, `Imports Micro.${key} before any earlier script exports it.`);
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
        tokens[i + 4]?.type === "ident" && tokens[i + 4].value === "Micro" &&
        tokens[i + 5]?.type === "punct" && tokens[i + 5].value === "," &&
        tokens[i + 6]?.type === "punct" && tokens[i + 6].value === "{"
      ) {
        const closeIdx = findMatchingBrace(tokens, i + 6);
        if (closeIdx === -1) { fail(rel, "Unclosed Object.assign(Micro, { ... }) block."); continue; }
        const exports = parseTopLevelObjectKeys(tokens, i + 6, closeIdx, rel, "Micro export");
        for (const key of exports) {
          if (exportedBy.has(key)) fail(rel, `Duplicate Micro export "${key}" (already exported by ${exportedBy.get(key)}).`);
          else exportedBy.set(key, rel);
        }
        i = closeIdx;
        continue;
      }
      if (
        t.type === "ident" && t.value === "Micro" &&
        !(tokens[i - 1]?.type === "punct" && tokens[i - 1].value === ".") &&
        tokens[i + 1]?.type === "punct" && tokens[i + 1].value === "." &&
        tokens[i + 2]?.type === "ident"
      ) {
        accessedProps.push({ file: rel, prop: tokens[i + 2].value });
      }
    }
  }

  for (const { file, prop } of accessedProps) {
    if (!exportedBy.has(prop)) fail(file, `Accesses Micro.${prop}, which is not exported by any loaded script.`);
  }

  const pyFile = "clsi_library/build_library_index.py";
  const pyCheck = spawnSync(
    "python3",
    ["-B", "-c", "import ast, pathlib, sys; ast.parse(pathlib.Path(sys.argv[1]).read_text(encoding='utf-8'), filename=sys.argv[1])", pyFile],
    { cwd: microDir, encoding: "utf8" },
  );
  if (pyCheck.error) fail(pyFile, `Failed to run python3 AST check: ${pyCheck.error.message}`);
  else if (pyCheck.status !== 0) fail(pyFile, `Python AST check failed: ${(pyCheck.stderr || pyCheck.stdout).trim()}`);

  // Check CLSI manifest.json & library_bundle.js hash parity against CSVs
  const libDir = path.join(microDir, "clsi_library");
  const csvFiles = fs.readdirSync(libDir).filter(f => f.endsWith(".csv") && !f.startsWith(".")).sort();
  const hasher = crypto.createHash("sha256");
  for (const f of csvFiles) {
    const raw = fs.readFileSync(path.join(libDir, f), "utf8");
    hasher.update(f);
    hasher.update("\0");
    hasher.update(raw);
    hasher.update("\0");
    const dataLines = raw.replace(/\r\n/g, "\n").split("\n").map(l => l.trim()).filter(l => l && !l.startsWith("#"));
    if (dataLines.length < 2) {
      fail(`clsi_library/${f}`, "Missing CSV header or data rows.");
    } else {
      const hdrCount = dataLines[0].split(",").length;
      for (let li = 1; li < dataLines.length; li++) {
        const colCount = dataLines[li].split(",").length;
        if (colCount !== hdrCount) {
          fail(`clsi_library/${f}`, `Data row ${li} has ${colCount} columns (expected ${hdrCount}).`);
        }
      }
    }
  }
  const expectedVer = hasher.digest("hex").slice(0, 12);
  const manifestPath = path.join(libDir, "manifest.json");
  const bundlePath = path.join(libDir, "library_bundle.js");
  if (!fs.existsSync(manifestPath)) fail("clsi_library/manifest.json", "Missing manifest.json.");
  else {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    if (manifest.version !== expectedVer || manifest.count !== csvFiles.length) {
      fail("clsi_library/manifest.json", `Out of sync with CSVs (manifest=${manifest.version}, expected=${expectedVer}). Run build_library_index.py.`);
    }
  }
  if (!fs.existsSync(bundlePath)) fail("clsi_library/library_bundle.js", "Missing library_bundle.js.");
  else {
    const bundleSrc = fs.readFileSync(bundlePath, "utf8");
    if (!bundleSrc.includes(`"version":"${expectedVer}"`)) {
      fail("clsi_library/library_bundle.js", `Out of sync with CSVs (expected version ${expectedVer}). Run build_library_index.py.`);
    }
  }

  if (errors.length === 0) {
    console.log(`lint-project: OK (${loadedJsFiles.length} scripts, ${exportedBy.size} Micro exports, ${accessedProps.length} Micro accesses, ${csvFiles.length} CLSI CSVs v${expectedVer})`);
  }
}

if (errors.length > 0) {
  for (const err of errors) console.error(err);
  process.exit(1);
}
