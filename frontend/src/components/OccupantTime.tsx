import { useT } from "../lib/i18n"

const editInputCls =
  "rounded-lg border border-zinc-300 bg-white px-2 py-1 text-sm " +
  "focus:outline-2 focus:outline-offset-1 focus:outline-brand-600"

/** Frappe "YYYY-MM-DD HH:MM:SS" → datetime-local "YYYY-MM-DDTHH:MM". */
export function toDatetimeLocalValue(raw?: string | null): string {
  if (raw) {
    const s = String(raw).trim().replace(" ", "T")
    const m = s.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/)
    if (m) return `${m[1]}T${m[2]}`
  }
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, "0")
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}`
  )
}

/** One occupant's arrival or departure: a time the desk can correct, or
 *  stamp with the current time. Empty is sent as null (clears it). */
export default function OccupantTime(props: {
  label: string
  value?: string | null
  nowLabel: string
  onChange: (v: string | null) => void
}) {
  useT()
  const toServer = (v: string) => (v ? `${v.replace("T", " ")}:00` : null)
  return (
    <span className="flex items-center gap-1 text-xs text-zinc-500">
      {props.label}
      <input
        type="datetime-local"
        className={`${editInputCls} w-44`}
        aria-label={props.label}
        value={props.value ? toDatetimeLocalValue(props.value) : ""}
        onChange={(e) => props.onChange(toServer(e.target.value))}
      />
      {!props.value && (
        <button
          type="button"
          className="rounded-lg border border-zinc-200 px-2 py-1 font-medium text-zinc-600 hover:border-brand-400 hover:text-brand-700"
          onClick={() => props.onChange(toServer(toDatetimeLocalValue(null)))}
        >
          {props.nowLabel}
        </button>
      )}
    </span>
  )
}
