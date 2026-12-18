/*  A settings page a country pack owns (kamra/pack_panels.py). It draws the
    page the server sends: fields, editable tables, actions and a result
    table. It holds no rules: the server checks roles, validates and saves.
    Labels and messages come translated from the pack. */

import { useCallback, useEffect, useMemo, useState } from "react"
import { AlertTriangle, CheckCircle2, Download, Lock, Plus, Trash2, XCircle } from "lucide-react"

import { Badge } from "../../components/ui/badge"
import { Button } from "../../components/ui/button"
import { Card } from "../../components/ui/card"
import { Switch } from "../../components/ui/switch"
import { call } from "../../lib/api"
import { downloadCsv } from "../../lib/csv"
import { useT, t as translate } from "../../lib/i18n"
import {
  blankRow,
  buildSave,
  changedKeys,
  emptyDraft,
  isConfigured,
  missingRequired,
  resultTable,
  type ActionOutcome,
  type Panel,
  type PanelAction,
  type PanelColumn,
  type PanelDraft,
  type PanelField,
  type PanelLevel,
  type PanelResult,
  type PanelRow,
} from "../../lib/packPanels"
import { serverError } from "../../lib/resource"
import { cn } from "../../lib/utils"
import { inputCls } from "./ModulePage"

const LEVEL: Record<PanelLevel, { box: string; icon: typeof CheckCircle2 }> = {
  ok: { box: "border-emerald-200 bg-emerald-50 text-emerald-800", icon: CheckCircle2 },
  warn: { box: "border-amber-200 bg-amber-50 text-amber-800", icon: AlertTriangle },
  error: { box: "border-rose-200 bg-rose-50 text-rose-800", icon: XCircle },
}

function Banner({ level, messages }: { level: PanelLevel; messages: string[] }) {
  if (!messages.length) return null
  const { box, icon: Icon } = LEVEL[level]
  return (
    <div role={level === "ok" ? "status" : "alert"} className={cn("flex gap-2 rounded-lg border px-3 py-2 text-sm", box)}>
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      {messages.length === 1 ? (
        <p>{messages[0]}</p>
      ) : (
        <ul className="list-disc space-y-0.5 ps-4">
          {messages.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

function FieldControl({
  field, id, value, secret, disabled, onChange, onSecret,
}: {
  field: PanelField
  id: string
  value: unknown
  secret: string
  disabled: boolean
  onChange: (v: unknown) => void
  onSecret: (v: string) => void
}) {
  const { t } = useT()
  const off = disabled || field.read_only
  if (field.type === "password") {
    const set = isConfigured(field.value)
    return (
      <div className="space-y-1">
        <input
          id={id}
          type="password"
          autoComplete="new-password"
          className={inputCls}
          value={secret}
          disabled={off}
          placeholder={set ? t("Saved - type to replace") : t("Not set")}
          onChange={(e) => onSecret(e.target.value)}
        />
        <Badge tone={set ? "green" : "zinc"}>{set ? t("Password set") : t("Not set")}</Badge>
      </div>
    )
  }
  if (field.type === "check")
    return (
      <Switch id={id} label={field.label} on={Boolean(Number(value ?? 0))} disabled={off}
        onToggle={() => onChange(Number(value ?? 0) ? 0 : 1)} />
    )
  if (field.type === "select") {
    const v = String(value ?? "")
    const options = v && !field.options.includes(v) ? [v, ...field.options] : field.options
    return (
      <select id={id} className={inputCls} value={v} disabled={off} onChange={(e) => onChange(e.target.value)}>
        {!field.options.includes("") && <option value="">-</option>}
        {options.map((o) => (
          <option key={o} value={o}>{o || "-"}</option>
        ))}
      </select>
    )
  }
  if (field.type === "textarea")
    return (
      <textarea id={id} className={`${inputCls} min-h-24`} value={String(value ?? "")} disabled={off}
        onChange={(e) => onChange(e.target.value)} />
    )
  return (
    <div className="flex items-center gap-2">
      <input
        id={id}
        type={field.type === "number" ? "number" : field.type === "date" ? "date" : "text"}
        inputMode={field.type === "number" ? "decimal" : undefined}
        step={field.type === "number" ? "any" : undefined}
        className={cn(inputCls, (field.type === "number" || field.type === "date") && "max-w-44 tabular-nums")}
        value={value === null || value === undefined ? "" : String(value)}
        disabled={off}
        required={field.required}
        onChange={(e) => onChange(e.target.value)}
      />
      {field.unit && <span className="text-sm text-zinc-500">{field.unit}</span>}
    </div>
  )
}

function CellControl({
  column, value, label, disabled, onChange,
}: {
  column: PanelColumn
  value: unknown
  label: string
  disabled: boolean
  onChange: (v: unknown) => void
}) {
  const cls = cn(inputCls, "min-w-24")
  if (column.type === "check")
    return <input type="checkbox" aria-label={label} checked={Boolean(Number(value ?? 0))} disabled={disabled}
      onChange={(e) => onChange(e.target.checked ? 1 : 0)} className="size-4" />
  if (column.type === "select")
    return (
      <select aria-label={label} className={cls} value={String(value ?? "")} disabled={disabled}
        onChange={(e) => onChange(e.target.value)}>
        <option value="">-</option>
        {column.options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    )
  return (
    <input
      aria-label={label}
      type={column.type === "number" ? "number" : column.type === "date" ? "date" : "text"}
      step={column.type === "number" ? "any" : undefined}
      inputMode={column.type === "number" ? "decimal" : undefined}
      className={cn(cls, column.type === "number" && "tabular-nums")}
      value={value === null || value === undefined ? "" : String(value)}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
    />
  )
}

function ResultView({ result, fallbackName }: { result: PanelResult; fallbackName: string }) {
  const { t } = useT()
  const cells = (row: PanelRow) => result.columns.map((c) => String(row[c.key] ?? ""))
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 px-5 py-3">
        <h3 className="text-sm font-semibold text-zinc-900">{t("Result")}</h3>
        <Button
          variant="outline"
          disabled={!result.rows.length}
          onClick={() => {
            const { header, rows } = resultTable(result)
            downloadCsv(result.filename || fallbackName, header, rows)
          }}
        >
          <Download className="size-4" aria-hidden />
          {t("Download CSV")}
        </Button>
      </div>
      {result.rows.length === 0 ? (
        <p className="px-5 py-6 text-center text-sm text-zinc-500">{t("Nothing in this period.")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-zinc-50 text-start text-xs uppercase tracking-wide text-zinc-500">
              <tr>{result.columns.map((c) => <th key={c.key} scope="col" className="px-4 py-2 text-start">{c.label}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {result.rows.map((r, i) => (
                <tr key={i}>{cells(r).map((v, j) => <td key={j} className="px-4 py-2 tabular-nums">{v}</td>)}</tr>
              ))}
            </tbody>
            {result.totals && (
              <tfoot className="border-t border-zinc-200 font-semibold">
                <tr>{cells(result.totals).map((v, j) => <td key={j} className="px-4 py-2 tabular-nums">{v}</td>)}</tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
    </Card>
  )
}

export function PackPanelPage({
  property, panelId, onDirtyChange,
}: {
  property: string
  panelId: string
  onDirtyChange: (dirty: boolean) => void
}) {
  const { t } = useT()
  const [panel, setPanel] = useState<Panel | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState<PanelDraft>(emptyDraft)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ level: PanelLevel; text: string } | null>(null)
  const [period, setPeriod] = useState({ from: "", to: "" })
  const [result, setResult] = useState<PanelResult | null>(null)

  const load = useCallback(() => {
    setError(null)
    call<Panel>("kamra.pack_panels.pack_panel", { property, panel_id: panelId })
      .then((p) => {
        setPanel(p)
        setResult(p.result)
      })
      .catch((e) => setError(serverError(e)))
  }, [property, panelId])
  useEffect(() => {
    setPanel(null)
    setDraft(emptyDraft())
    setMsg(null)
    load()
  }, [load])

  const changed = useMemo(() => (panel ? changedKeys(panel, draft) : []), [panel, draft])
  useEffect(() => onDirtyChange(changed.length > 0), [changed.length, onDirtyChange])

  if (error) return <p className="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-600">{translate(error)}</p>
  if (!panel) return <p className="py-10 text-center text-sm text-zinc-400">{t("Loading…")}</p>

  const editable = panel.sections.some((s) => s.fields.some((f) => !f.read_only)) || panel.tables.length > 0
  const rowsOf = (key: string, saved: PanelRow[]) => draft.tables[key] ?? saved
  const setRows = (key: string, rows: PanelRow[]) => {
    setMsg(null)
    setDraft((d) => ({ ...d, tables: { ...d.tables, [key]: rows } }))
  }

  async function save() {
    if (!panel) return
    const missing = missingRequired(panel, draft)
    if (missing.length) {
      setMsg({ level: "error", text: t("Fill in: {fields}", { fields: missing.join(", ") }) })
      return
    }
    setBusy(true)
    setMsg(null)
    try {
      const { payload, secret } = buildSave(panel, draft)
      const next = await call<Panel>("kamra.pack_panels.save_pack_panel", {
        property, panel_id: panel.id, payload, secret,
      })
      setPanel(next)
      setDraft(emptyDraft())
      setMsg({ level: "ok", text: t("Saved") })
    } catch (e) {
      setMsg({ level: "error", text: serverError(e) })
    } finally {
      setBusy(false)
    }
  }

  async function run(action: PanelAction) {
    if (!panel) return
    if (action.needs_period && (!period.from || !period.to)) {
      setMsg({ level: "error", text: t("Choose the first and the last day.") })
      return
    }
    if (action.confirm && !confirm(action.confirm)) return
    setBusy(true)
    setMsg(null)
    try {
      const out = await call<ActionOutcome>("kamra.pack_panels.run_pack_panel_action", {
        property, panel_id: panel.id, action: action.id,
        payload: action.needs_period ? { period } : {},
      })
      if (out.panel) setPanel(out.panel)
      if (out.result) setResult(out.result)
      if (out.message) setMsg({ level: out.level, text: out.message })
    } catch (e) {
      setMsg({ level: "error", text: serverError(e) })
    } finally {
      setBusy(false)
    }
  }

  const needsPeriod = panel.actions.some((a) => a.needs_period)

  return (
    <div className="space-y-6 pb-24">
      <Banner level={panel.status.level} messages={panel.status.messages} />

      {panel.sections.map((sec, si) => (
        <section key={si} aria-labelledby={`pp-${panel.id}-s${si}`}>
          {(sec.title || sec.description) && (
            <div className="mb-2 px-1">
              <h3 id={`pp-${panel.id}-s${si}`} className="text-sm font-semibold text-zinc-900">{sec.title}</h3>
              {sec.description && <p className="text-xs text-zinc-500">{sec.description}</p>}
            </div>
          )}
          <Card className="divide-y divide-zinc-100 overflow-hidden">
            {sec.fields.map((f) => {
              const id = `pp-${panel.id}-${f.key}`
              const value = f.key in draft.fields ? draft.fields[f.key] : f.value
              return (
                <div key={f.key} className="grid gap-x-8 gap-y-2 px-5 py-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
                  <div className="min-w-0">
                    <label htmlFor={id} className="flex items-center gap-2 text-sm font-medium text-zinc-800">
                      {f.label}
                      {f.required && !f.read_only && <span className="text-rose-500" aria-hidden>*</span>}
                      {f.read_only && <Lock className="size-3.5 text-zinc-400" aria-label={t("Read only")} />}
                      {changed.includes(f.key) && <span className="size-1.5 rounded-full bg-amber-500" title={t("Unsaved")} />}
                    </label>
                    {f.hint && <p className="mt-0.5 text-xs leading-relaxed text-zinc-500">{f.hint}</p>}
                  </div>
                  <div className="min-w-0">
                    <FieldControl
                      field={f}
                      id={id}
                      value={value}
                      secret={draft.secrets[f.key] ?? ""}
                      disabled={busy}
                      onChange={(v) => {
                        setMsg(null)
                        setDraft((d) => ({ ...d, fields: { ...d.fields, [f.key]: v } }))
                      }}
                      onSecret={(v) => {
                        setMsg(null)
                        setDraft((d) => ({ ...d, secrets: { ...d.secrets, [f.key]: v } }))
                      }}
                    />
                  </div>
                </div>
              )
            })}
          </Card>
        </section>
      ))}

      {panel.tables.map((tab) => {
        const rows = rowsOf(tab.key, tab.rows)
        return (
          <section key={tab.key} aria-labelledby={`pp-${panel.id}-t-${tab.key}`}>
            <div className="mb-2 flex flex-wrap items-end justify-between gap-2 px-1">
              <div>
                <h3 id={`pp-${panel.id}-t-${tab.key}`} className="text-sm font-semibold text-zinc-900">{tab.label}</h3>
                {tab.hint && <p className="text-xs text-zinc-500">{tab.hint}</p>}
              </div>
              <Button variant="outline" disabled={busy} onClick={() => setRows(tab.key, [...rows, blankRow(tab.columns)])}>
                <Plus className="size-4" aria-hidden />
                {t("Add row")}
              </Button>
            </div>
            <Card className="overflow-x-auto">
              {rows.length === 0 ? (
                <p className="px-5 py-6 text-center text-sm text-zinc-500">{t("No rows yet.")}</p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="bg-zinc-50 text-xs uppercase tracking-wide text-zinc-500">
                    <tr>
                      {tab.columns.map((c) => (
                        <th key={c.key} scope="col" className="px-3 py-2 text-start">
                          {c.label}{c.required && <span className="text-rose-500" aria-hidden> *</span>}
                        </th>
                      ))}
                      <th scope="col" className="w-10 px-3 py-2"><span className="sr-only">{t("Remove")}</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {rows.map((row, i) => (
                      <tr key={i}>
                        {tab.columns.map((c) => (
                          <td key={c.key} className="px-3 py-2 align-top">
                            <CellControl
                              column={c}
                              value={row[c.key]}
                              label={`${c.label} ${i + 1}`}
                              disabled={busy}
                              onChange={(v) => setRows(tab.key, rows.map((r, j) => (j === i ? { ...r, [c.key]: v } : r)))}
                            />
                          </td>
                        ))}
                        <td className="px-3 py-2 align-top">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setRows(tab.key, rows.filter((_, j) => j !== i))}
                            aria-label={t("Remove row {n}", { n: i + 1 })}
                            className="rounded-lg p-1.5 text-zinc-400 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 className="size-4" aria-hidden />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          </section>
        )
      })}

      {panel.actions.length > 0 && (
        <Card className="space-y-3 px-5 py-4">
          {needsPeriod && (
            <div className="flex flex-wrap items-end gap-3">
              <label className="text-sm text-zinc-700">
                <span className="mb-1 block font-medium">{t("From")}</span>
                <input type="date" className={cn(inputCls, "max-w-44")} value={period.from}
                  onChange={(e) => setPeriod((p) => ({ ...p, from: e.target.value }))} />
              </label>
              <label className="text-sm text-zinc-700">
                <span className="mb-1 block font-medium">{t("To")}</span>
                <input type="date" className={cn(inputCls, "max-w-44")} value={period.to}
                  onChange={(e) => setPeriod((p) => ({ ...p, to: e.target.value }))} />
              </label>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {panel.actions.map((a) => (
              <Button key={a.id} variant={a.kind === "primary" ? "primary" : "outline"}
                disabled={busy || changed.length > 0} onClick={() => run(a)}>
                {a.label}
              </Button>
            ))}
            {changed.length > 0 && <span className="text-xs text-zinc-500">{t("Save your changes first.")}</span>}
          </div>
        </Card>
      )}

      {result && <ResultView result={result} fallbackName={panel.id} />}

      {(changed.length > 0 || msg) && (
        <div className="sticky bottom-4 z-30">
          <div role="status" className="flex flex-wrap items-center gap-3 rounded-xl border border-zinc-200 bg-white/95 py-3 ps-4 pe-16 shadow-lg backdrop-blur">
            {changed.length > 0 && (
              <span className="text-sm text-zinc-700">
                {changed.length === 1 ? t("1 unsaved change") : t("{n} unsaved changes", { n: changed.length })}
              </span>
            )}
            {msg && (
              <span className={cn("text-sm", msg.level === "ok" ? "text-emerald-700" : msg.level === "warn" ? "text-amber-700" : "text-rose-600")}>
                {msg.text}
              </span>
            )}
            <div className="ms-auto flex gap-2">
              {changed.length > 0 && editable ? (
                <>
                  <Button variant="ghost" disabled={busy} onClick={() => { setDraft(emptyDraft()); setMsg(null) }}>
                    {t("Discard")}
                  </Button>
                  <Button disabled={busy} onClick={save}>{busy ? t("Saving…") : t("Save changes")}</Button>
                </>
              ) : (
                <Button variant="ghost" onClick={() => setMsg(null)}>{t("Dismiss")}</Button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
