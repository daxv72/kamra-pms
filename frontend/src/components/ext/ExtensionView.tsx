/*  Draws an extension's JSON (contract v1, lib/extensions.ts) with Kamra's
    own primitives. It holds no business rules: every action calls the
    method the payload names, and the server decides whether it may. */

import { useEffect, useMemo, useState } from "react"
import { Link } from "react-router-dom"

import { Badge } from "../ui/badge"
import { Button } from "../ui/button"
import { call, serverError } from "../../lib/api"
import {
  CONTRACT_VERSION,
  type Block,
  type ExtAction,
  type ExtPayload,
  type Kind,
  type Tone,
  type Value,
} from "../../lib/extensions"
import { uiDateLocale, useT } from "../../lib/i18n"
import { moneyLocale } from "../../lib/money"
import { cn } from "../../lib/utils"

const BADGE_TONE: Record<Tone, "zinc" | "sky" | "green" | "amber" | "rose"> = {
  neutral: "zinc",
  info: "sky",
  ok: "green",
  warn: "amber",
  error: "rose",
}

const NOTICE_TONE: Record<"info" | "warn" | "error", string> = {
  info: "border-sky-200 bg-sky-50 text-sky-800",
  warn: "border-amber-200 bg-amber-50 text-amber-800",
  error: "border-rose-200 bg-rose-50 text-rose-800",
}

/** A file opens from this site or over http(s); a link stays inside the SPA
 *  ("/x", never "//host" or "/\host", which browsers read as another site).
 *  A control character anywhere refuses the value: browsers strip tab and
 *  newlines from URLs, so "/\t/evil" would open "//evil".
 *  Anything else is drawn as plain text. */
const SAFE_FILE_URL = /^(\/(?![/\\])|https?:\/\/)/i
const SAFE_LINK_TO = /^\/(?![/\\])/
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/
const safeUrl = (re: RegExp, value: unknown) => {
  const v = String(value ?? "")
  return !CONTROL_CHARS.test(v) && re.test(v)
}

/** The text a cell shows, for filtering: badge text, link/file label. */
function cellText(value: unknown): string {
  if (value && typeof value === "object") {
    const o = value as { text?: unknown; label?: unknown }
    return String(o.text ?? o.label ?? "")
  }
  return String(value ?? "")
}

const TH = "py-2 pr-4"
const TD = "py-2.5 pr-4"

/** Re-renders every minute, for countdowns. */
function useMinute(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(id)
  }, [])
  return now
}

function Countdown({ iso, now }: { iso: string; now: number }) {
  const { t } = useT()
  const due = new Date(iso).getTime()
  if (Number.isNaN(due)) return <>{iso}</>
  const diff = due - now
  const mins = Math.floor(Math.abs(diff) / 60_000)
  const span =
    mins >= 60 * 24
      ? t("{d}d {h}h", { d: Math.floor(mins / 1440), h: Math.floor((mins % 1440) / 60) })
      : mins >= 60
        ? t("{h}h {m}m", { h: Math.floor(mins / 60), m: mins % 60 })
        : t("{m}m", { m: mins })
  const tone = diff < 0 ? "rose" : diff < 4 * 3600_000 ? "amber" : "zinc"
  return (
    <Badge tone={tone}>
      {diff < 0 ? t("overdue {span}", { span }) : t("in {span}", { span })}
    </Badge>
  )
}

function Cell({ value, kind, now }: { value: unknown; kind?: Kind; now: number }) {
  if (value === null || value === undefined || value === "") return <span className="text-zinc-400">-</span>
  const v = value as Value
  switch (kind) {
    case "badge": {
      const b = v as { text: string; tone: Tone }
      return <Badge tone={BADGE_TONE[b.tone] ?? "zinc"}>{b.text}</Badge>
    }
    case "date":
    case "datetime": {
      const d = new Date(String(v))
      if (Number.isNaN(d.getTime())) return <>{String(v)}</>
      const loc = uiDateLocale(moneyLocale())
      return (
        <>
          {kind === "date"
            ? d.toLocaleDateString(loc, { day: "numeric", month: "short", year: "numeric" })
            : d.toLocaleString(loc, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
        </>
      )
    }
    case "countdown":
      return <Countdown iso={String(v)} now={now} />
    case "file": {
      const f = v as { url: string; label: string }
      if (!safeUrl(SAFE_FILE_URL, f.url)) return <>{f.label}</>
      return (
        <a href={f.url} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
          {f.label}
        </a>
      )
    }
    case "link": {
      const l = v as { to: string; label: string }
      if (!safeUrl(SAFE_LINK_TO, l.to)) return <>{l.label}</>
      return (
        <Link to={l.to} className="text-brand-700 hover:underline">
          {l.label}
        </Link>
      )
    }
    default:
      return <>{typeof v === "object" ? JSON.stringify(v) : String(v)}</>
  }
}

/** One action: optional confirm, optional free-text input, then the call. */
function ActionButton({
  action,
  extra,
  disabled,
  run,
}: {
  action: ExtAction
  extra?: Record<string, unknown>
  disabled?: boolean
  run: (method: string, args: Record<string, unknown>) => Promise<void>
}) {
  const { t } = useT()
  const [asking, setAsking] = useState(false)
  const [text, setText] = useState("")
  const variant = action.tone === "primary" ? "primary" : "outline"
  const danger = action.tone === "danger" ? "text-rose-700 border-rose-300 hover:bg-rose-50" : ""

  async function go(input?: string) {
    if (action.confirm && !window.confirm(action.confirm)) return
    const args = { ...action.args, ...extra }
    if (action.input) args[action.input.key] = input ?? ""
    await run(action.method, args)
    setAsking(false)
    setText("")
  }

  if (action.input && asking)
    return (
      <span className="inline-flex flex-wrap items-center gap-1.5">
        <input
          autoFocus
          aria-label={action.input.label}
          placeholder={action.input.label}
          className="rounded-lg border border-zinc-300 px-2.5 py-1 text-sm focus:outline-2 focus:outline-brand-600"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <Button
          variant={variant}
          className={danger}
          disabled={disabled || (action.input.required && !text.trim())}
          onClick={() => go(text.trim())}
        >
          {action.label}
        </Button>
        <Button variant="ghost" onClick={() => setAsking(false)}>
          {t("Cancel")}
        </Button>
      </span>
    )
  return (
    <Button
      variant={variant}
      className={danger}
      disabled={disabled}
      onClick={() => (action.input ? setAsking(true) : go())}
    >
      {action.label}
    </Button>
  )
}

function Actions(props: {
  actions?: ExtAction[]
  extra?: Record<string, unknown>
  disabled?: boolean
  run: (method: string, args: Record<string, unknown>) => Promise<void>
}) {
  if (!props.actions?.length) return null
  return (
    <div className="flex flex-wrap items-center gap-2">
      {props.actions.map((a, i) => (
        <ActionButton key={`${a.method}-${i}`} action={a} extra={props.extra} disabled={props.disabled} run={props.run} />
      ))}
    </div>
  )
}

type TableBlock = Extract<Block, { type: "table" }>

function TableView({
  block,
  now,
  busy,
  run,
}: {
  block: TableBlock
  now: number
  busy: boolean
  run: (method: string, args: Record<string, unknown>) => Promise<void>
}) {
  const { t } = useT()
  const [filter, setFilter] = useState<Record<string, string>>({})
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const bulk = !!block.bulk?.length
  const rows = useMemo(
    () =>
      block.rows.filter((r) =>
        Object.entries(filter).every(([k, v]) => !v || cellText(r[k]) === v),
      ),
    [block.rows, filter],
  )
  // a reload can drop rows: forget picks that are gone
  const live = new Set(rows.map((r) => r.id))
  const selected = [...picked].filter((id) => live.has(id))
  const hasRowActions = rows.some((r) => r.actions?.length)

  const runAndClear = async (method: string, args: Record<string, unknown>) => {
    await run(method, args)
    setPicked(new Set())
  }

  return (
    <div className="space-y-3">
      {(block.filters?.length || bulk) && (
        <div className="flex flex-wrap items-center gap-2">
          {block.filters?.map((f) => (
            <select
              key={f.key}
              aria-label={f.label}
              className="rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-sm"
              value={filter[f.key] ?? ""}
              onChange={(e) => setFilter((s) => ({ ...s, [f.key]: e.target.value }))}
            >
              <option value="">{f.label}</option>
              {f.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          ))}
          {bulk && (
            <div className="ms-auto flex items-center gap-2">
              <span className="text-xs text-zinc-500">{t("{n} selected", { n: selected.length })}</span>
              <Actions
                actions={block.bulk}
                extra={{ names: selected }}
                disabled={busy || !selected.length}
                run={runAndClear}
              />
            </div>
          )}
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-zinc-200 text-left text-xs font-medium uppercase tracking-wider text-zinc-500">
              {bulk && (
                <th className={cn(TH, "w-8")}>
                  <input
                    type="checkbox"
                    aria-label={t("Select all")}
                    checked={rows.length > 0 && selected.length === rows.length}
                    onChange={(e) => setPicked(new Set(e.target.checked ? rows.map((r) => r.id) : []))}
                  />
                </th>
              )}
              {block.columns.map((c) => (
                <th key={c.key} className={TH}>
                  {c.label}
                </th>
              ))}
              {hasRowActions && <th className={TH} />}
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {rows.map((r) => (
              <tr key={r.id} className="hover:bg-zinc-50">
                {bulk && (
                  <td className={TD}>
                    <input
                      type="checkbox"
                      aria-label={t("Select")}
                      checked={picked.has(r.id)}
                      onChange={(e) =>
                        setPicked((s) => {
                          const n = new Set(s)
                          if (e.target.checked) n.add(r.id)
                          else n.delete(r.id)
                          return n
                        })
                      }
                    />
                  </td>
                )}
                {block.columns.map((c) => (
                  <td key={c.key} className={TD}>
                    <Cell value={r[c.key]} kind={c.kind} now={now} />
                  </td>
                ))}
                {hasRowActions && (
                  <td className={TD}>
                    <Actions actions={r.actions} disabled={busy} run={run} />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p className="py-6 text-center text-sm text-zinc-400">{block.empty}</p>}
      </div>
    </div>
  )
}

/** The blocks of one payload. `reload` asks the extension again after an
 *  action; a refused action's message shows above the blocks. */
export default function ExtensionView({
  payload,
  reload,
}: {
  payload: ExtPayload
  reload: () => void
}) {
  const { t } = useT()
  const now = useMinute()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (payload?.v !== CONTRACT_VERSION || !Array.isArray(payload.blocks))
    return (
      <div className={cn("rounded-lg border px-3 py-2 text-sm", NOTICE_TONE.warn)}>
        {t("This panel needs a newer version")}
      </div>
    )

  const run = async (method: string, args: Record<string, unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await call(method, args)
    } catch (e) {
      setError(serverError(e))
    } finally {
      setBusy(false)
      // also after a refusal: part of the action may have gone through (a bulk send)
      reload()
    }
  }

  return (
    <div className="space-y-4">
      {error && (
        <div role="alert" className={cn("rounded-lg border px-3 py-2 text-sm", NOTICE_TONE.error)}>
          {error}
        </div>
      )}
      {payload.blocks.map((b, i) => {
        if (b.type === "notice")
          return (
            <div key={i} className={cn("rounded-lg border px-3 py-2 text-sm", NOTICE_TONE[b.tone] ?? NOTICE_TONE.info)}>
              {b.text}
            </div>
          )
        if (b.type === "fields")
          return (
            <div key={i} className="space-y-3">
              <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
                {b.items.map((f, j) => (
                  <div key={j} className="min-w-0">
                    <dt className="text-xs font-medium uppercase tracking-wider text-zinc-500">{f.label}</dt>
                    <dd className="text-sm text-zinc-800">
                      <Cell value={f.value} kind={f.kind} now={now} />
                    </dd>
                  </div>
                ))}
              </dl>
              <Actions actions={b.actions} disabled={busy} run={run} />
            </div>
          )
        if (b.type === "table") return <TableView key={b.id} block={b} now={now} busy={busy} run={run} />
        return null
      })}
    </div>
  )
}
