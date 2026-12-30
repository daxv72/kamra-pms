#!/usr/bin/env node
/**
 * Replace the hard-coded product name with the {product} token in translatable
 * text: t()/tn()/translate()/translateUI() literals, data-table strings that are
 * dictionary keys, catalog.csv (key + every language column) and locales/*.json
 * (keys + values). "Kamra PMS" -> {product}, then "Kamra" -> {product}.
 *
 * Left alone: the attribution "Based on Kamra PMS", URLs, endpoints, routes,
 * headers (X-Kamra-...), package names and e-mail domains (see brand-lib.mjs).
 *
 * Idempotent; re-run after merging upstream, then `npm run brand:check`.
 * Usage: node scripts/brand-tokenize.mjs
 */
import fs from "node:fs"
import path from "node:path"
import {
  root, srcDir, localesDir, catalogFile, ATTRIBUTION, hasBrand, tokenize, translatedLiterals, propertyLiterals,
  walk, parse, readLocales, parseCsv, csvEscape,
} from "./brand-lib.mjs"

/** Arabic copies the name phonetically ("كامرا"); it becomes the token too. */
const TRANSLITERATIONS = { ar: ["كامرا", "كمرة"] }
const tokenizeValue = (lang, v) => {
  let out = tokenize(v)
  for (const word of TRANSLITERATIONS[lang] ?? []) out = out.split(word).join("{product}")
  return out
}

const warnings = []
const dicts = readLocales()
const brandKeys = new Set()
for (const dict of Object.values(dicts)) for (const k of Object.keys(dict)) if (hasBrand(k)) brandKeys.add(k)

// 1. Source literals
let sourceEdits = 0
const tokenizedSourceKeys = new Set()
for (const file of walk(srcDir)) {
  const sf = parse(file)
  const nodes = [
    ...translatedLiterals(sf).filter((n) => hasBrand(n.text)),
    ...propertyLiterals(sf).filter((n) => brandKeys.has(n.text)),
  ]
  if (!nodes.length) continue
  const original = fs.readFileSync(file, "utf8")
  let text = original
  // back to front so earlier offsets stay valid
  for (const n of [...new Set(nodes)].sort((a, b) => b.getStart() - a.getStart())) {
    const raw = text.slice(n.getStart(), n.getEnd())
    text = text.slice(0, n.getStart()) + tokenize(raw) + text.slice(n.getEnd())
    tokenizedSourceKeys.add(tokenize(n.text))
    sourceEdits++
  }
  if (text !== original) fs.writeFileSync(file, text)
}

// 2. Locale dictionaries (keys and values), preserving key order
let localeEdits = 0
for (const [lang, dict] of Object.entries(dicts)) {
  const out = {}
  let changed = false
  for (const [k, v] of Object.entries(dict)) {
    const nk = tokenize(k)
    // the attribution line keeps the upstream name in every language
    // values follow their key: an untouched key (attribution, demo hotel) keeps its text
    const nv = nk !== k ? tokenizeValue(lang, v) : v
    if (nk !== k || nv !== v) { changed = true; localeEdits++ }
    if (nk in out) { warnings.push(`${lang}: "${nk}" collides after tokenizing; kept the first`); continue }
    out[nk] = nv
    if (nk.includes("{product}") && !nv.includes("{product}")) warnings.push(`${lang}: translation of "${nk.slice(0, 60)}" has no {product}; add it by hand`)
  }
  if (changed) fs.writeFileSync(path.join(localesDir, `${lang}.json`), JSON.stringify(out, null, 2) + "\n")
}

// 3. Catalog rows: key, english and every language column
const raw = fs.readFileSync(catalogFile, "utf8")
const rows = parseCsv(raw.replace(/^﻿/, ""))
const header = rows[0]
const idx = (name) => header.indexOf(name)
const langCols = { arabic: "ar", spanish: "es", portuguese: "pt", chinese: "zh-CN", italian: "it" }
let catalogEdits = 0
const params = (s) => [...new Set([...s.matchAll(/\{(\w+)\}/g)].map((x) => x[1]))].join(" ")
const body = rows.slice(1).filter((r) => r.length > 1).map((r) => {
  if (r[0] === ATTRIBUTION || (r[0].includes("Kamra") && !hasBrand(r[0]))) return r // values follow their key
  if (!hasBrand(r[0]) && !hasBrand(r[idx("english")]) && !Object.keys(langCols).some((c) => hasBrand(r[idx(c)]) || (r[idx(c)] ?? "").includes("كامرا"))) return r
  const next = r.slice()
  next[0] = tokenize(r[0])
  next[idx("english")] = tokenize(r[idx("english")])
  for (const [col, lang] of Object.entries(langCols)) if (idx(col) >= 0) next[idx(col)] = tokenizeValue(lang, r[idx(col)])
  next[idx("placeholders")] = params(next[0])
  catalogEdits++
  return next
})
body.sort((a, b) => a[0].localeCompare(b[0]))
const seen = new Set()
const unique = body.filter((r) => (seen.has(r[0]) ? (warnings.push(`catalog: duplicate "${r[0].slice(0, 60)}" dropped`), false) : (seen.add(r[0]), true)))
fs.writeFileSync(catalogFile, "﻿" + [header, ...unique].map((r) => r.map(csvEscape).join(",")).join("\n") + "\n")

// 4. Every tokenized dictionary key should be a literal in the source, or it never matches at runtime
const allSource = walk(srcDir).map((f) => fs.readFileSync(f, "utf8")).join("\n")
for (const k of new Set(Object.values(dicts).flatMap((d) => Object.keys(d).map(tokenize)))) {
  if (!k.includes("{product}")) continue
  const needle = k.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")
  if (!allSource.includes(k) && !allSource.includes(needle) && !allSource.includes(k.replace(/'/g, "\\'")))
    warnings.push(`no source literal for "${k.slice(0, 70)}" (data string built another way? tokenize it by hand)`)
}

console.log(`brand-tokenize: ${sourceEdits} source literal(s), ${localeEdits} locale entr(ies), ${catalogEdits} catalog row(s)`)
if (warnings.length) console.warn("warnings:\n  " + [...new Set(warnings)].join("\n  "))
