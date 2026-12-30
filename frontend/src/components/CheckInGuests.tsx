/*  Everyone on the booking, one card each, at the check-in ID step.

    The booking says how many adults and children are coming, so the desk
    sees that many cards: the main guest first, then one per extra guest.
    Each card takes the person's photo, a picture of their ID, and the ID
    details, typed or read by a scanner (IdScan). A child is kept by name
    and age only, unless the country's register needs their ID. */

import { useCallback, useEffect, useRef, useState } from "react"
import { Check, IdCard, Loader2, ScanLine, Trash2, UserRound } from "lucide-react"
import { call, getCurrentProperty, guestFile, occupantPicture, removeGuestFile, removeOccupantPicture } from "../lib/api"
import { useAuth } from "../lib/auth"
import { DELETE_ID } from "../lib/can"
import { serverError } from "../lib/resource"
import { useLocale, type OccupantField } from "../lib/money"
import { useT, t as translate } from "../lib/i18n"
import { cn } from "../lib/utils"
import { Button } from "./ui/button"
import CameraCapture from "./CameraCapture"
import IdScan, { type IdRead } from "./IdScan"
import PhotoButton from "./PhotoButton"
import SavedPicture from "./SavedPicture"
import ChangeGuestDialog from "./ChangeGuestDialog"
import NationalityList from "./NationalityList"
import OccupantTime from "./OccupantTime"
import { normalizeNationality } from "../lib/nationalities"

export interface GuestOccupant {
  row: string
  full_name: string
  age: number | null
  /** the age the guest gave online, for the desk to confirm */
  guest_stated_age?: number | null
  gender?: string | null
  nationality?: string | null
  id_type?: string | null
  id_number?: string | null
  has_id: boolean
  exempt: boolean
  has_photo?: boolean
  /** the pack's extra fields, by fieldname */
  extra?: Record<string, string>
  arrived_at?: string | null
  left_at?: string | null
  has_id_picture?: boolean
}

interface Draft {
  row?: string
  full_name: string
  age: string
  gender: string
  nationality: string
  id_type: string
  id_number: string
  stated: number | null
  extra: Record<string, string>
  arrived_at: string | null
  left_at: string | null
}

/** Trim, casefold, collapse repeated spaces: how two register names match. */
export function normRegisterName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLocaleLowerCase()
}

/** Occupant name: pack first+last when those fields replace full_name. */
export function occupantName(fullName: string, extra: Record<string, string>, fields: OccupantField[]): string {
  const first = fields.find((f) => f.replaces === "full_name" && f.replaces_part === "first")
  const last = fields.find((f) => f.replaces === "full_name" && f.replaces_part === "last")
  if (!first || !last) return fullName
  const composed = [extra[first.fieldname], extra[last.fieldname]].map((s) => (s ?? "").trim()).filter(Boolean).join(" ")
  return composed || fullName
}

const draft = (o?: GuestOccupant): Draft => ({
  row: o?.row,
  full_name: o?.full_name ?? "",
  age: o?.age != null ? String(o.age) : "",
  gender: o?.gender ?? "",
  nationality: o?.nationality ?? "",
  id_type: o?.id_type ?? "",
  id_number: o?.id_number ?? "",
  stated: o?.guest_stated_age ?? null,
  extra: { ...(o?.extra ?? {}) },
  arrived_at: o?.arrived_at ?? null,
  left_at: o?.left_at ?? null,
})

const inputCls =
  "w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-2 text-sm " +
  "focus:outline-2 focus:outline-offset-1 focus:outline-brand-600"

/** Completed years on `day`, same rule as kamra.localization.age_on. */
export function ageOn(birth: string, day: string): number | null {
  const b = (birth || "").slice(0, 10), d = (day || "").slice(0, 10)
  if (b.length < 10 || d.length < 10) return null
  const [by, bm, bd] = b.split("-").map(Number)
  const [dy, dm, dd] = d.split("-").map(Number)
  if (!by || !dy) return null
  return dy - by - ((dm < bm || (dm === bm && dd < bd)) ? 1 : 0)
}

type Shot = { who: "main" } | { who: number; kind: "id" | "photo" }

export default function CheckInGuests({ reservation, guest, guestName, guestPhone, onlineCheckIn, guestHasPhoto,
  guestAge, checkInDate, adults, children, occupants, idTypes, onChanged, onPicture, onMainRead: fillMain,
  hideHolder, readOnly, showTimes }: {
  reservation: string
  guest: string | null
  guestName: string
  guestPhone?: string | null
  onlineCheckIn?: boolean
  guestHasPhoto: boolean
  /** holder age on arrival, from Guest.date_of_birth when the pack asks for a birth date */
  guestAge?: number | null
  checkInDate: string
  adults: number
  children: number
  occupants: GuestOccupant[]
  idTypes: string[]
  onChanged: () => void
  /** a picture was saved or deleted; nothing typed is lost */
  onPicture: () => Promise<void>
  /** a scan of the main guest's ID fills the details form; it saves with it */
  onMainRead?: (r: IdRead) => void
  /** registration card already shows the holder; only the other guests */
  hideHolder?: boolean
  /** Checked Out / Cancelled: the register is shown, not edited */
  readOnly?: boolean
  /** registration card: arrival and departure on each row, saved with the rest */
  showTimes?: boolean
}) {
  const { t } = useT()
  const loc = useLocale()
  const mayDeleteId = useAuth().allowed(...DELETE_ID)
  const others = Math.max(occupants.length, (adults || 1) + (children || 0) - 1)
  const [rows, setRows] = useState<Draft[]>(() =>
    Array.from({ length: others }, (_, i) => draft(occupants[i])))
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [scanning, setScanning] = useState<"main" | number | null>(null)
  const [mainRead, setMainRead] = useState<IdRead | null>(null)
  const [shot, setShot] = useState<Shot | null>(null)
  /** pictures taken on this screen, by whose they are */
  const [fresh, setFresh] = useState<Record<string, string>>({})
  const [changingGuest, setChangingGuest] = useState(false)

  /** what is saved for this guest, whatever is being typed */
  const saved = (d: Draft) => occupants.find((o) => o.row === d.row)

  const bornField = loc.birth_date_field || ""
  const nameOf = (d: Draft) => occupantName(d.full_name, d.extra, loc.occupant_fields)
  const shownAge = (d: Draft) => {
    if (!bornField) return d.age
    const n = ageOn(d.extra[bornField] ?? "", checkInDate)
    return n == null ? "" : String(n)
  }
  const minor = (d: Draft) => shownAge(d) !== "" && Number(shownAge(d)) < loc.adult_age
  const noId = (d: Draft) => minor(d) && loc.minor_ids !== "all" &&
    (!d.nationality.trim() || loc.home_nationalities.some(
      (h) => normalizeNationality(h).toLowerCase() === normalizeNationality(d.nationality).toLowerCase()))

  function set(i: number, patch: Partial<Draft>) {
    setRows((r) => r.map((d, j) => (j === i ? { ...d, ...patch } : d)))
    setDirty(true)
  }

  async function busyDo(fn: () => Promise<unknown>) {
    setBusy(true)
    setErr(null)
    try {
      await fn()
    } catch (e) {
      setErr(serverError(e))
    } finally {
      setBusy(false)
    }
  }

  /** Save the register; hands back the saved rows' ids in card order. */
  async function save(): Promise<(string | undefined)[]> {
    const named = rows.filter((d) => nameOf(d).trim())
    const out = await call<{ rows: { row: string }[] }>("kamra.api.update_occupants", {
      reservation,
      occupants: named.map((d) => ({
        row: d.row, full_name: nameOf(d).trim(),
        age: shownAge(d) === "" ? null : Number(shownAge(d)),
        gender: d.gender, nationality: normalizeNationality(d.nationality), id_type: d.id_type, id_number: d.id_number,
        ...d.extra,
        ...(showTimes ? { arrived_at: d.arrived_at, left_at: d.left_at } : {}),
      })),
    })
    let k = 0
    const ids = rows.map((d) => (nameOf(d).trim() ? out.rows[k++]?.row : undefined))
    setRows((r) => r.map((d, i) => ({ ...d, row: ids[i] ?? d.row })))
    setDirty(false)
    onChanged()
    return ids
  }

  function onMainRead(r: IdRead) {
    setScanning(null)
    setMainRead(r)
    fillMain?.(r)
  }

  function onOtherRead(i: number, r: IdRead) {
    setScanning(null)
    const extra = bornField && r.date_of_birth
      ? { ...rows[i].extra, [bornField]: r.date_of_birth }
      : rows[i].extra
    const firstF = loc.occupant_fields.find((f) => f.replaces === "full_name" && f.replaces_part === "first")
    const lastF = loc.occupant_fields.find((f) => f.replaces === "full_name" && f.replaces_part === "last")
    const given = (r.given_names || "").trim()
    const surname = (r.surname || "").trim()
    let named = extra
    if (firstF && lastF && (given || surname)) {
      named = { ...extra, [firstF.fieldname]: given || extra[firstF.fieldname] || "",
        [lastF.fieldname]: surname || extra[lastF.fieldname] || "" }
    } else if (firstF && lastF) {
      const bits = (r.full_name || "").trim().split(/\s+/).filter(Boolean)
      if (bits.length) {
        named = { ...extra, [firstF.fieldname]: bits.slice(0, -1).join(" ") || bits[0],
          [lastF.fieldname]: bits.length > 1 ? bits[bits.length - 1] : (extra[lastF.fieldname] ?? "") }
      }
    }
    set(i, {
      full_name: r.full_name || rows[i].full_name,
      age: r.age != null ? String(r.age) : rows[i].age,
      gender: r.gender ?? rows[i].gender,
      nationality: r.nationality ?? rows[i].nationality,
      id_type: r.id_type, id_number: r.id_number,
      extra: named,
    })
  }

  async function takeShot(data: string) {
    const s = shot
    setShot(null)
    if (!s) return
    await busyDo(async () => {
      if (s.who === "main") {
        if (!guest) throw new Error(t("This booking has no guest profile."))
        await call("kamra.guest_documents.save_guest_file", { guest, kind: "photo", data })
        setFresh((f) => ({ ...f, [`main:${guest}`]: data }))
        await onPicture()
        return
      }
      const i = s.who
      const row = dirty || !rows[i].row ? (await save())[i] : rows[i].row
      if (!row) throw new Error(t("Type the guest's name first."))
      await call("kamra.api.upload_occupant_id", { reservation, row, image: data, kind: s.kind })
      setFresh((f) => ({ ...f, [`${row}:${s.kind}`]: data }))
      await onPicture()
    })
  }

  const forget = (key: string) => setFresh((f) => Object.fromEntries(Object.entries(f).filter(([k]) => k !== key)))

  async function deleteMain() {
    if (!guest) return
    await removeGuestFile(guest, "photo")
    await onPicture()
    forget(`main:${guest}`)
  }

  async function deleteShot(row: string, kind: "id" | "photo") {
    await removeOccupantPicture(reservation, row, kind)
    await onPicture()
    forget(`${row}:${kind}`)
  }

  const namedRows = rows.filter((d) => nameOf(d).trim()).length
  const pax = (adults || 1) + (children || 0)
  const holderKey = normRegisterName(guestName)

  return (
    <section className="space-y-3">
      <NationalityList id="checkin-guest-nationalities" />
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="text-sm font-semibold text-zinc-800">
          {t("Other guests (besides the holder {name})", { name: guestName })}
        </h4>
        <span className="text-xs text-zinc-500">
          {t("{adults} adults, {children} children on the booking", { adults: adults || 1, children: children || 0 })}
        </span>
      </div>
      {1 + namedRows > pax && (
        <p className="text-xs font-medium text-amber-700">
          {t("More people than the booking ({n} of {pax}).", { n: 1 + namedRows, pax })}
        </p>
      )}

      {/* main guest: the details form above edits them; here the photo and scan */}
      {!hideHolder && (
      <div className="rounded-xl border border-zinc-200 bg-white p-3">
        <div className="flex flex-wrap items-center gap-2">
          <UserRound className="size-4 text-zinc-400" aria-hidden />
          <div className="flex min-w-32 flex-1 items-center gap-3">
            <span className="min-w-0 truncate text-sm font-semibold">{guestName}</span>
            {guestHasPhoto && guest && (
              <SavedPicture key={guest} label={t("Guest photo")} fresh={fresh[`main:${guest}`]} onProfile
                load={() => guestFile(guest, "photo")} onDelete={readOnly ? undefined : deleteMain} />
            )}
          </div>
          {guestAge != null && (
            <span className="text-xs text-zinc-500">{t("Age")} {guestAge}</span>
          )}
          <button type="button" className="text-xs text-brand-700 underline" disabled={busy || readOnly}
            onClick={() => setChangingGuest(true)}>{t("Not the right guest?")}</button>
          <PhotoButton has={guestHasPhoto} disabled={busy || !guest || !!readOnly} onClick={() => setShot({ who: "main" })} />
          <Button type="button" variant="outline" disabled={busy || readOnly} onClick={() => setScanning("main")}>
            <ScanLine className="size-4" />{t("Scan ID")}
          </Button>
        </div>
        {scanning === "main" && (
          <div className="mt-2"><IdScan onRead={onMainRead} onClose={() => setScanning(null)} /></div>
        )}
        {mainRead && (
          <p className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
            {t("Read from the ID: {name}{dob}. Check it is the guest at the desk.", {
              name: mainRead.full_name || mainRead.id_number,
              dob: mainRead.date_of_birth ? ` · ${mainRead.date_of_birth}` : "",
            })}
          </p>
        )}
      </div>
      )}

      {rows.map((d, i) => (
        <div key={i} className="rounded-xl border border-zinc-200 bg-white p-3">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <div className="flex flex-1 items-center gap-3">
              <span className="shrink-0 text-xs font-semibold uppercase tracking-wider text-zinc-500">
                {t("Guest {n}", { n: i + 2 })}
              </span>
              {([["photo", saved(d)?.has_photo, t("Guest photo")], ["id", saved(d)?.has_id_picture, t("Picture of the ID")]] as const)
                .map(([kind, has, label]) => has && d.row && (
                  <SavedPicture key={`${d.row}:${kind}`} label={label} fresh={fresh[`${d.row}:${kind}`]}
                    load={() => occupantPicture(reservation, d.row ?? "", kind)}
                    onDelete={readOnly || (kind === "id" && !mayDeleteId) ? undefined : () => deleteShot(d.row ?? "", kind)} />
                ))}
            </div>
            {!noId(d) && !readOnly && (
              <>
                <PhotoButton has={!!saved(d)?.has_photo} disabled={busy || !nameOf(d).trim()}
                  onClick={() => setShot({ who: i, kind: "photo" })} />
                <Button type="button" variant="outline" disabled={busy || !nameOf(d).trim()}
                  onClick={() => setShot({ who: i, kind: "id" })}
                  title={t("Take a picture of this guest's ID")}>
                  {saved(d)?.has_id_picture ? <Check className="size-4 text-emerald-600" /> : <IdCard className="size-4" />}
                  {t("ID picture")}
                </Button>
                <Button type="button" variant="outline" disabled={busy} onClick={() => setScanning(i)}>
                  <ScanLine className="size-4" />{t("Scan ID")}
                </Button>
              </>
            )}
            {!readOnly && (
              <button
                type="button"
                className="rounded p-1 text-zinc-400 hover:text-rose-500"
                aria-label={t("Remove occupant")}
                disabled={busy}
                onClick={() => {
                  setRows((r) => r.filter((_, j) => j !== i))
                  setDirty(true)
                }}
              >
                <Trash2 className="size-4" aria-hidden />
              </button>
            )}
          </div>
          {scanning === i && (
            <div className="mb-2"><IdScan onRead={(r) => onOtherRead(i, r)} onClose={() => setScanning(null)} /></div>
          )}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {!loc.replaced_fields?.full_name && (
            <input className={cn(inputCls, "col-span-2")} placeholder={t("Full name")} value={d.full_name}
              disabled={readOnly} onChange={(e) => set(i, { full_name: e.target.value })} />
            )}
            {!!loc.replaced_fields?.full_name && !!d.full_name.trim() && !nameOf({ ...d, full_name: "" }).trim() && (
            <>
            <input className={cn(inputCls, "col-span-2 bg-zinc-100! text-zinc-500")} readOnly
              placeholder={t("Full name")} value={d.full_name} aria-label={t("Full name")} />
            <p className="col-span-2 text-xs text-amber-700 sm:col-span-4">{t("Fill in first and last name")}</p>
            </>
            )}
            <input className={inputCls} placeholder={t("Age")} inputMode="numeric"
              readOnly={!!bornField} disabled={readOnly} value={shownAge(d)}
              onChange={(e) => { if (!bornField) set(i, { age: e.target.value.replace(/\D/g, "").slice(0, 3) }) }} />
            <select className={inputCls} value={d.gender} disabled={readOnly} onChange={(e) => set(i, { gender: e.target.value })}
              aria-label={t("Gender")}>
              <option value="">{t("Gender")}</option>
              {["Male", "Female", "Other"].map((g) => <option key={g} value={g}>{translate(g)}</option>)}
            </select>
            {noId(d) ? (
              <p className="col-span-2 self-center text-xs text-zinc-500 sm:col-span-4">
                {t("Child: name and age are enough, no ID needed.")}
              </p>
            ) : (
              <>
                {!loc.replaced_fields?.id_type && (
                  <select className={inputCls} value={d.id_type} disabled={readOnly} onChange={(e) => set(i, { id_type: e.target.value })}
                    aria-label={t("ID type")}>
                    <option value="">{t("ID type")}</option>
                    {idTypes.map((x) => <option key={x} value={x}>{translate(x)}</option>)}
                  </select>
                )}
                <input className={inputCls} placeholder={t("ID number")} value={d.id_number} autoComplete="off"
                  disabled={readOnly} onChange={(e) => set(i, { id_number: e.target.value })} />
                {!loc.replaced_fields?.nationality && (
                  <input className={cn(inputCls, "col-span-2")} placeholder={t("Nationality")} value={d.nationality}
                    list="checkin-guest-nationalities" autoComplete="off" disabled={readOnly}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => set(i, { nationality: e.target.value })}
                    onBlur={(e) => {
                      const tidy = normalizeNationality(e.target.value)
                      if (tidy !== e.target.value) set(i, { nationality: tidy })
                    }} />
                )}
              </>
            )}
            {loc.occupant_fields.filter((f) => f.replaces === "full_name" || !noId(d) || bornField).map((f) => (
              <OccupantFieldInput key={f.fieldname} field={f} value={d.extra[f.fieldname] ?? ""}
                disabled={readOnly}
                context={Object.fromEntries((f.context ?? []).map((k) => [k, d.extra[k] ?? ""]))}
                onChange={(v) => set(i, { extra: { ...d.extra, [f.fieldname]: v } })} />
            ))}
          </div>
          {d.age === "" && d.stated != null && (
            <p className="mt-1 text-xs text-amber-700">
              {t("guest says age {v0}, not confirmed", { v0: String(d.stated) })}
            </p>
          )}
          {holderKey && normRegisterName(nameOf(d)) === holderKey && (
            <p className="mt-1 text-xs font-medium text-amber-700">
              {t("This person is the holder: they are already on the register, remove this row.")}
            </p>
          )}
          {showTimes && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {readOnly ? (
                <span className="text-xs text-zinc-500">
                  {d.arrived_at ? `${t("Arrived")} ${d.arrived_at.slice(0, 16)}` : ""}
                  {d.left_at ? ` · ${t("Left")} ${d.left_at.slice(0, 16)}` : ""}
                </span>
              ) : (
                <>
                  <OccupantTime
                    label={t("Arrived")}
                    value={d.arrived_at}
                    nowLabel={t("Arrived now")}
                    onChange={(v) => set(i, { arrived_at: v })}
                  />
                  {(d.arrived_at || d.left_at) && (
                    <OccupantTime
                      label={t("Left")}
                      value={d.left_at}
                      nowLabel={t("Left now")}
                      onChange={(v) => set(i, { left_at: v })}
                    />
                  )}
                </>
              )}
            </div>
          )}
        </div>
      ))}

      {!readOnly && (
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" disabled={busy}
          onClick={() => { setRows((r) => [...r, draft()]); setDirty(true) }}>
          {t("Add a guest")}
        </Button>
        {(rows.length > 0 || dirty) && (
          <Button type="button" disabled={busy || !dirty} onClick={() => void busyDo(save)}>
            {busy && <Loader2 className="size-4 animate-spin" />}{t("Save guests")}
          </Button>
        )}
        {dirty && <span className="text-xs text-amber-700">{t("Not saved yet")}</span>}
      </div>
      )}
      {err && <p className="text-xs font-medium text-rose-700">{err}</p>}

      {shot && (
        <CameraCapture
          crop
          title={shot.who !== "main" && shot.kind === "id" ? translate("Picture of the ID") : translate("Guest photo")}
          facing={shot.who !== "main" && shot.kind === "id" ? "environment" : "user"}
          onUse={(data) => void takeShot(data)}
          onClose={() => setShot(null)}
        />
      )}
      {changingGuest && (
        <ChangeGuestDialog
          reservation={reservation}
          guestName={guestName}
          guestPhone={guestPhone}
          onlineCheckIn={onlineCheckIn}
          onClose={() => setChangingGuest(false)}
          onDone={() => {
            setChangingGuest(false)
            onChanged()
          }}
        />
      )}
    </section>
  )
}

/** One pack-declared field: Data is text, Date a date picker, Select a list,
 *  Link a text box that suggests values from the pack's search. A Data field
 *  that names a search is the same box: the stored value is the code. */
export function OccupantFieldInput({ field, value, onChange, labelled, context, search, inputClassName,
  invalid, disabled, known }: {
  field: OccupantField
  value: string
  onChange: (v: string) => void
  /** a visible label above the input, for forms; cards use the placeholder */
  labelled?: boolean
  /** current values of the fields a Link's search asks to see */
  context?: Record<string, string>
  /** where a Link field's suggestions come from; default: the desk's search
   *  for the current property (the guest's page searches through its link) */
  search?: FieldSearch
  /** the input's look, when the form around it is not the desk's */
  inputClassName?: string
  /** marked as needing a value (a required field left empty) */
  invalid?: boolean
  disabled?: boolean
  /** a Link value's label, already known (the guest's page gets it with the
   *  stay): shown without a search while the value is this one */
  known?: Suggestion
}) {
  const label = translate(field.label) + (field.required ? " *" : "")
  const options = Array.isArray(field.options) ? field.options : []
  const optionLabel = (o: string) => field.option_labels?.[o] ?? translate(o)
  const cls = cn(inputClassName ?? inputCls, invalid && "border-amber-500! bg-amber-50!",
    disabled && "bg-zinc-100! text-zinc-500")
  const control = field.fieldtype === "Link" || field.search ? (
    <LinkInput field={field} value={value} onChange={onChange} label={label} context={context}
      search={search ?? deskSearch} className={cls} disabled={disabled} invalid={invalid} known={known} />
  ) : field.fieldtype === "Select" ? (
    <select className={cls} value={value} aria-label={label} aria-invalid={invalid || undefined}
      disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      <option value="">{labelled ? translate("Choose…") : label}</option>
      {options.map((o) => <option key={o} value={o}>{optionLabel(o)}</option>)}
    </select>
  ) : (
    <input className={cls} type={field.fieldtype === "Date" ? "date" : "text"} aria-label={label}
      aria-invalid={invalid || undefined} disabled={disabled}
      placeholder={field.fieldtype === "Date" ? undefined : label} value={value}
      onChange={(e) => onChange(e.target.value)} />
  )
  if (!labelled && field.fieldtype !== "Date") return control
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-zinc-500">{label}</span>
      {control}
    </label>
  )
}

export interface Suggestion { value: string; label: string }

/** A Link field's suggestions: the typed text, with the context values the
 *  field asks for. Pass a stable function (useCallback): a new one searches again. */
export type FieldSearch = (fieldname: string, txt: string, context: Record<string, string>) => Promise<Suggestion[]>

/** The desk's search, for the property the desk is working on. */
const deskSearch: FieldSearch = (fieldname, txt, context) =>
  call<Suggestion[]>("kamra.api.search_occupant_field", {
    property: getCurrentProperty(), fieldname, txt, context,
  })

/** A Link field: type to search (debounced), pick a suggestion; the stored
 *  value is the suggestion's value, shown by its label. */
function LinkInput({ field, value, onChange, label, context, search: find, className, disabled, invalid,
  known }: {
  field: OccupantField
  value: string
  onChange: (v: string) => void
  label: string
  context?: Record<string, string>
  search: FieldSearch
  className: string
  disabled?: boolean
  invalid?: boolean
  known?: Suggestion
}) {
  const [text, setText] = useState(value)
  // the label of the picked value: what the box shows while the pick stands
  const [picked, setPicked] = useState(value)
  const [open, setOpen] = useState(false)
  const [found, setFound] = useState<Suggestion[]>([])
  const ctx = JSON.stringify(context ?? {})

  const search = useCallback(async (txt: string) => {
    try {
      return await find(field.fieldname, txt, JSON.parse(ctx))
    } catch {
      return []
    }
  }, [field.fieldname, ctx, find])

  // the suggestion last picked here: its label is known, no search needed
  const pick = useRef<Suggestion | null>(null)
  const knownValue = known?.value
  const knownLabel = known?.label

  // the box follows the value: empty shows nothing (a value cleared from
  // outside must not leave an old label behind), a known label shows as is,
  // any other stored value is looked up once
  useEffect(() => {
    if (!value) {
      setText("")
      setPicked("")
      return
    }
    const own = pick.current?.value === value ? pick.current.label
      : knownValue === value ? knownLabel ?? value : null
    if (own != null) {
      setText(own)
      setPicked(own)
      return
    }
    let live = true
    void search(value).then((r) => {
      const hit = r.find((s) => s.value === value)
      if (live && hit) { setText(hit.label); setPicked(hit.label) }
    })
    return () => { live = false }
  }, [value, search, knownValue, knownLabel])

  useEffect(() => {
    if (!open) return
    let live = true
    const id = window.setTimeout(() => {
      void search(text).then((r) => { if (live) setFound(r) })
    }, 250)
    return () => { live = false; window.clearTimeout(id) }
  }, [text, open, search])

  return (
    <div className="relative">
      <input className={className} type="text" aria-label={label} placeholder={label} value={text}
        autoComplete="off" disabled={disabled} aria-invalid={invalid || undefined}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          window.setTimeout(() => setOpen(false), 150)
          // left with text that was never picked from the list: nothing is chosen
          if (value && text !== picked) onChange("")
        }}
        onChange={(e) => {
          setText(e.target.value)
          setOpen(true)
        }} />
      {open && found.length > 0 && (
        <ul role="listbox"
          className="absolute z-10 mt-1 max-h-48 w-full overflow-auto rounded-lg border border-zinc-200 bg-white text-sm shadow-lg">
          {found.map((s) => (
            <li key={s.value} role="option" aria-selected={s.value === value}
              className="cursor-pointer px-2.5 py-1.5 hover:bg-zinc-100"
              onMouseDown={(e) => {
                e.preventDefault()
                pick.current = s
                setText(s.label)
                setPicked(s.label)
                onChange(s.value)
                setOpen(false)
              }}>
              {s.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
