/** Shared helpers for brand-tokenize.mjs and brand-check.mjs. */
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import ts from "typescript"

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
export const srcDir = path.join(root, "src")
export const localesDir = path.join(srcDir, "i18n/locales")
export const catalogFile = path.join(srcDir, "i18n/catalog.csv")

/** The attribution line keeps the upstream name (TRADEMARK.md); never tokenized. */
export const ATTRIBUTION = "Based on Kamra PMS"

/** Brand text: "Kamra PMS" or "Kamra" as a word. Not part of an identifier or URL:
 * kamra.api, Kamra_x, Kamra/x, X-Kamra-Event, kamra-mark. A sentence-final
 * "Kamra." is still brand text, so a dot only protects when a word follows it. */
const BRAND = /(?<![-\w@./])Kamra(?: PMS)?(?![-\w]|[._/]\w)/g
/** Not the product this site runs: the demo hotel "Grand Kamra Palace", and the
 * services and people of the Kamra company (they keep their name, whatever the
 * product is called here - a guest must know who reads their ID). */
const KEEP = /Grand Kamra Palace|Kamra (?:Connect|Verify|Cloud|Enterprise|team|support)\b|Kamra's verification partner/g

export function hasBrand(text) {
  if (text === ATTRIBUTION) return false
  return text.replace(KEEP, "").search(BRAND) !== -1
}

export function tokenize(text) {
  if (text === ATTRIBUTION) return text
  const parts = text.split(KEEP)
  const kept = text.match(KEEP) ?? []
  return parts.map((p, i) => p.replace(BRAND, "{product}") + (kept[i] ?? "")).join("")
}

export const TRANSLATORS = new Set(["t", "tn", "translate", "translateUI"])

export function walk(dir, files = []) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name)
    if (fs.statSync(p).isDirectory()) walk(p, files)
    else if (/\.tsx?$/.test(name) && !name.endsWith(".d.ts")) files.push(p)
  }
  return files
}

const isLiteral = (n) => ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)

/** String literals that are passed to a translator: t("x"), tn(n, "one", "other"). */
export function translatedLiterals(sourceFile) {
  const found = []
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && TRANSLATORS.has(node.expression.text)) {
      const args = node.expression.text === "tn" ? node.arguments.slice(1, 3) : node.arguments.slice(0, 1)
      for (const a of args) if (isLiteral(a)) found.push(a)
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return found
}

/** String literals that are property values ({ label: "..." }); data tables whose
 * text reaches t() later. Only the ones that are dictionary keys count. */
export function propertyLiterals(sourceFile) {
  const found = []
  function visit(node) {
    if (ts.isPropertyAssignment(node) && isLiteral(node.initializer)) found.push(node.initializer)
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return found
}

export function parse(file) {
  return ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
}

export function lineOf(sourceFile, node) {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart()).line + 1
}

export function readLocales() {
  const out = {}
  for (const name of fs.readdirSync(localesDir).filter((n) => n.endsWith(".json")).sort()) {
    out[name.slice(0, -5)] = JSON.parse(fs.readFileSync(path.join(localesDir, name), "utf8"))
  }
  return out
}

/** Minimal CSV reader/writer in the exact format i18n-extract.mjs writes. */
export function parseCsv(text) {
  const rows = []
  let row = [], cell = "", q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++ } else q = false
      } else cell += c
    } else if (c === '"') q = true
    else if (c === ",") { row.push(cell); cell = "" }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = "" }
    else cell += c
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  return rows
}

export function csvEscape(s) {
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
