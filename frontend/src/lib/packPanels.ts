/*  Settings pages a country pack owns (kamra/pack_panels.py, contract in
    kamra/localization/__init__.py). The server decides who sees what and
    cleans every page; these helpers only turn the page and what was typed
    into the request. No imports, so scripts/pack-panels-check.mjs can run
    it in plain Node. */

export type PanelFieldType = "text" | "number" | "check" | "select" | "date" | "password" | "textarea"
export type PanelColumnType = "text" | "number" | "check" | "select" | "date"
export type PanelLevel = "ok" | "warn" | "error"
export type PanelRow = Record<string, unknown>

export interface PanelEntry {
  id: string
  title: string
  description: string
  group: "country" | "integrations"
}

export interface PanelField {
  key: string
  label: string
  type: PanelFieldType
  /** a password is {configured: boolean}, never its value */
  value: unknown
  hint: string
  options: string[]
  required: boolean
  read_only: boolean
  unit: string
}

export interface PanelColumn {
  key: string
  label: string
  type: PanelColumnType
  options: string[]
  required: boolean
}

export interface PanelTable {
  key: string
  label: string
  hint: string
  columns: PanelColumn[]
  rows: PanelRow[]
}

export interface PanelAction {
  id: string
  label: string
  kind: "primary" | "default"
  confirm: string | null
  needs_period: boolean
}

export interface PanelResult {
  columns: PanelColumn[]
  rows: PanelRow[]
  totals: PanelRow | null
  filename: string
}

export interface Panel {
  id: string
  title: string
  description: string
  status: { level: PanelLevel; messages: string[] }
  sections: { title: string; description: string; fields: PanelField[] }[]
  tables: PanelTable[]
  actions: PanelAction[]
  result: PanelResult | null
}

export interface ActionOutcome {
  level: PanelLevel
  message: string
  panel?: Panel
  result?: PanelResult
}

/** What the user typed and has not saved yet. */
export interface PanelDraft {
  fields: Record<string, unknown>
  secrets: Record<string, string>
  tables: Record<string, PanelRow[]>
}

export const emptyDraft = (): PanelDraft => ({ fields: {}, secrets: {}, tables: {} })

export const isConfigured = (value: unknown): boolean =>
  Boolean(value && typeof value === "object" && (value as { configured?: unknown }).configured)

const allFields = (panel: Panel): PanelField[] => panel.sections.flatMap((s) => s.fields)

const same = (a: unknown, b: unknown) => String(a ?? "") === String(b ?? "")

/** A cell or field value as the server stores it: numbers as numbers (blank
 *  is null), ticks as 0/1, the rest as text. */
export function normalize(type: PanelFieldType | PanelColumnType, value: unknown): unknown {
  if (type === "number") {
    if (value === null || value === undefined || String(value).trim() === "") return null
    const n = Number(value)
    return Number.isFinite(n) ? n : String(value)
  }
  if (type === "check") return value === true || value === 1 || value === "1" ? 1 : 0
  return value === null || value === undefined ? "" : String(value)
}

function sameRows(columns: PanelColumn[], a: PanelRow[], b: PanelRow[]): boolean {
  if (a.length !== b.length) return false
  return a.every((row, i) =>
    columns.every((c) => same(normalize(c.type, row[c.key]), normalize(c.type, b[i][c.key]))),
  )
}

/** Keys of the fields and tables the draft changes, and the passwords typed. */
export function changedKeys(panel: Panel, draft: PanelDraft): string[] {
  const out: string[] = []
  for (const f of allFields(panel)) {
    if (f.read_only) continue
    if (f.type === "password") {
      if (draft.secrets[f.key]) out.push(f.key)
    } else if (f.key in draft.fields && !same(normalize(f.type, draft.fields[f.key]), normalize(f.type, f.value))) {
      out.push(f.key)
    }
  }
  for (const tab of panel.tables) {
    const rows = draft.tables[tab.key]
    if (rows && !sameRows(tab.columns, rows, tab.rows)) out.push(tab.key)
  }
  return out
}

/** The save request: only what changed. Passwords go apart, in `secret`. */
export function buildSave(panel: Panel, draft: PanelDraft) {
  const changed = new Set(changedKeys(panel, draft))
  const payload: { fields: Record<string, unknown>; tables: Record<string, PanelRow[]> } = {
    fields: {},
    tables: {},
  }
  const secret: Record<string, string> = {}
  for (const f of allFields(panel)) {
    if (!changed.has(f.key)) continue
    if (f.type === "password") secret[f.key] = draft.secrets[f.key]
    else payload.fields[f.key] = normalize(f.type, draft.fields[f.key])
  }
  for (const tab of panel.tables) {
    if (!changed.has(tab.key)) continue
    payload.tables[tab.key] = (draft.tables[tab.key] ?? []).map((row) =>
      Object.fromEntries(tab.columns.map((c) => [c.key, normalize(c.type, row[c.key])])),
    )
  }
  return { payload, secret }
}

/** Labels of required values left empty (a password counts once one is stored). */
export function missingRequired(panel: Panel, draft: PanelDraft): string[] {
  const out: string[] = []
  for (const f of allFields(panel)) {
    if (!f.required || f.read_only) continue
    if (f.type === "password") {
      if (!isConfigured(f.value) && !draft.secrets[f.key]) out.push(f.label)
      continue
    }
    const v = f.key in draft.fields ? draft.fields[f.key] : f.value
    if (String(v ?? "").trim() === "") out.push(f.label)
  }
  for (const tab of panel.tables) {
    const rows = draft.tables[tab.key] ?? tab.rows
    for (const c of tab.columns) {
      if (c.required && rows.some((r) => String(r[c.key] ?? "").trim() === "")) out.push(`${tab.label}: ${c.label}`)
    }
  }
  return out
}

export const blankRow = (columns: PanelColumn[]): PanelRow =>
  Object.fromEntries(columns.map((c) => [c.key, c.type === "check" ? 0 : ""]))

/** Header and cells of a result, its totals row last, for downloadCsv. */
export function resultTable(result: PanelResult): { header: string[]; rows: (string | number | null)[][] } {
  const cell = (v: unknown): string | number | null =>
    v === null || v === undefined ? "" : typeof v === "number" ? v : String(v)
  const rows = result.rows.map((r) => result.columns.map((c) => cell(r[c.key])))
  if (result.totals) rows.push(result.columns.map((c) => cell(result.totals?.[c.key])))
  return { header: result.columns.map((c) => c.label), rows }
}
