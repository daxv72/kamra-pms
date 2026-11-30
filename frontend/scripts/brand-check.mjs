#!/usr/bin/env node
/**
 * Fail when product-name text is hard-coded in translatable strings.
 * The product name is configurable ({product} token), so a literal passed to
 * t()/tn()/translate()/translateUI(), or a key in locales/*.json, must not say
 * "Kamra". "Based on Kamra PMS" is the attribution line and stays literal.
 * Fix with: node scripts/brand-tokenize.mjs
 */
import path from "node:path"
import fs from "node:fs"
import { root, srcDir, localesDir, hasBrand, translatedLiterals, walk, parse, lineOf } from "./brand-lib.mjs"

const problems = []
for (const file of walk(srcDir)) {
  const sf = parse(file)
  for (const lit of translatedLiterals(sf)) {
    if (hasBrand(lit.text)) problems.push(`${path.relative(root, file)}:${lineOf(sf, lit)}: ${JSON.stringify(lit.text.slice(0, 70))}`)
  }
}
for (const name of fs.readdirSync(localesDir).filter((n) => n.endsWith(".json")).sort()) {
  const text = fs.readFileSync(path.join(localesDir, name), "utf8")
  const lines = text.split("\n")
  const dict = JSON.parse(text)
  for (const key of Object.keys(dict)) {
    if (!hasBrand(key)) continue
    const at = lines.findIndex((l) => l.startsWith("  " + JSON.stringify(key)))
    problems.push(`src/i18n/locales/${name}:${at + 1}: key ${JSON.stringify(key.slice(0, 70))}`)
  }
}
if (problems.length) {
  console.error(`brand:check failed, ${problems.length} hard-coded product name(s):\n` + problems.join("\n"))
  console.error("\nUse the {product} token (run: node scripts/brand-tokenize.mjs).")
  process.exit(1)
}
console.log("brand check passed: no hard-coded product name in translatable strings")
