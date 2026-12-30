import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react"
import PrivacyNotice, { setPrivacyTerms } from "../components/PrivacyNotice"
import { CalendarDays, Check, Clock, ScanLine } from "lucide-react"
import { useParams } from "react-router-dom"
import { call } from "../lib/api"
import { Button } from "../components/ui/button"
import { SignaturePad } from "../components/SignaturePad"
import { GuestLaundryCard } from "./laundry/GuestLaundryCard"
import { GuestSelfServiceCard } from "./GuestSelfServiceCard"
import { GuestOrderCard } from "./GuestOrderCard"
import { OccupantFieldInput, ageOn, occupantName, type FieldSearch, type Suggestion } from "../components/CheckInGuests"
import { adoptUiLocale, type OccupantField } from "../lib/money"
import { useT, t as translate, serverLang } from "../lib/i18n"
import { adoptGuestLanguage } from "../lib/dir"
import { LanguageSwitcher } from "../components/LanguageSwitcher"
import { cn } from "../lib/utils"
import { guestIdType, type MrzReviewed } from "../lib/mrz/types"

// the document reader (camera, OCR engine) loads only when the guest taps "Read the document"
const MrzScan = lazy(() => import("../components/MrzScan"))


/** Downscale a picked/captured photo so the upload stays small (max edge
 * 1600px, JPEG) - phone camera originals are 5-12 MB otherwise. */
function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onload = () => {
      const max = 1600
      const scale = Math.min(1, max / Math.max(img.width, img.height))
      const canvas = document.createElement("canvas")
      canvas.width = Math.round(img.width * scale)
      canvas.height = Math.round(img.height * scale)
      canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height)
      URL.revokeObjectURL(url)
      resolve(canvas.toDataURL("image/jpeg", 0.85))
    }
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("unreadable image")) }
    img.src = url
  })
}

function DocCapture(props: {
  title: string
  note: string
  value: string
  onChange: (v: string) => void
  onFile: (f: File) => Promise<string>
  hasExisting?: boolean
}) {
  const { title, note, value, onChange, onFile, hasExisting } = props
  const { t } = useT()
  return (
    <div className="rounded-xl border border-zinc-200 p-3">
      <span className="block text-sm font-medium text-zinc-600">{translate(title)}</span>
      <p className="mb-2 mt-0.5 text-xs text-zinc-400">{note}</p>
      {hasExisting && !value && (
        <p className="mb-2 rounded-lg bg-emerald-50 px-2.5 py-1.5 text-xs text-emerald-800">
          ✓ {t("We already have this from your last visit - we'll use it. Add a photo below only to replace it with a newer one.")}
        </p>
      )}
      {value ? (
        <div className="flex items-center gap-3">
          <img src={value} alt={translate(title)} className="h-20 rounded-lg border border-zinc-200 object-cover" />
          <button type="button" className="text-sm font-medium text-rose-600 hover:underline"
            onClick={() => onChange("")}>
            {t("Remove & retake")}
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <label className="cursor-pointer rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white">
            {t("Take photo")}
            <input type="file" accept="image/*" capture="environment" className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0]
                if (f) onChange(await onFile(f))
              }} />
          </label>
          <label className="cursor-pointer rounded-lg border border-zinc-300 px-3 py-2 text-sm font-semibold text-zinc-700">
            {t("Upload image")}
            <input type="file" accept="image/*" className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0]
                if (f) onChange(await onFile(f))
              }} />
          </label>
        </div>
      )}
    </div>
  )
}

const inputCls =
  "w-full rounded-lg border border-zinc-300 bg-white px-3.5 py-2.5 text-base " +
  "focus:outline-2 focus:outline-offset-1 focus:outline-brand-600"
/** a required detail still empty: marked, never blocking (the desk completes it) */
const missingCls = "border-amber-500! bg-amber-50!"

/** The core Guest fields a country pack may ask on this page (its
 *  GUEST_FORM_CORE), as the field inputs take them. The pack asks them because
 *  its register needs them, so each counts as required. Gender: the Guest
 *  Select's own choices. */
const CORE_FIELDS: Record<string, OccupantField> = {
  first_name: { fieldname: "first_name", label: "First name", fieldtype: "Data", options: null,
    required: true, holder: true },
  last_name: { fieldname: "last_name", label: "Last name", fieldtype: "Data", options: null,
    required: true, holder: true },
  date_of_birth: { fieldname: "date_of_birth", label: "Date of birth", fieldtype: "Date", options: null,
    required: true, holder: true },
  gender: { fieldname: "gender", label: "Gender", fieldtype: "Select",
    options: ["Male", "Female", "Other", "Prefer not to say"], required: true, holder: true },
}

/** a stored value as the inputs hold it: text, "" for nothing */
const asText = (v: unknown) => (v == null ? "" : String(v))
const textValues = (vs?: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(vs ?? {}).map(([k, v]) => [k, asText(v)]))
/** each stored value with what it reads as (the server's label for a Link
 *  value, else the value itself): a Link field shows it without searching */
const knownValues = (vs?: Record<string, unknown>, labels?: Record<string, string>) =>
  Object.fromEntries(Object.entries(textValues(vs)).filter(([, v]) => v)
    .map(([k, v]) => [k, { value: v, label: labels?.[k] || v }])) as Record<string, Suggestion>
/** a stable key for a companion card added on this page (no row yet) */
let nextCard = 0
const newCardKey = () => `new-${++nextCard}`

interface Info {
  /** ID documents the property's country accepts (its localization pack). */
  id_types: string[]
  /** a help line per ID type from the pack (which copy is fine) */
  id_type_hints?: Record<string, string>
  default_nationality?: string
  property: {
    property_name: string
    logo_url: string | null
    city: string
    checkin_time: string
    phone: string | null
    house_rules: string | null
    pets_policy: string | null
    children_policy: string | null
    extra_bed_policy: string | null
    id_retention: string
    privacy_contact?: string | null
    guest_retention_months?: number | null
  }
  stay: {
    reservation: string
    room_type: string
    check_in_date: string
    check_out_date: string
    nights: number
    adults: number
    children: number
    /** pre-check-in card: Not Started / Submitted / Verified */
    status: string
    /** reservation status; Checked In freezes the form */
    booking_status?: string
  }
  guest: {
    full_name: string
    phone: string | null
    email: string | null
    id_type: string | null
    has_id_file?: boolean
    has_address_file?: boolean
    nationality: string | null
    has_id_document: boolean
    id_document_on: string
    /** the core and holder register fields already on file */
    values?: Record<string, unknown>
    /** what a stored Link value reads as, by fieldname */
    labels?: Record<string, string>
  }
  /** the others staying, as named at booking (name and age only). A locked
   *  row was confirmed by the desk and cannot be changed here. */
  occupants?: {
    row: string; full_name: string; age: number | null; gender?: string | null
    nationality?: string | null
    has_id: boolean; locked: boolean
    /** the pack's register fields already given */
    values?: Record<string, unknown>
    labels?: Record<string, string>
    /** whether this page asks this person for an ID */
    needs_id?: boolean
  }[]
  /** what the country's register asks on this page, beyond the ID. Link
   *  fields' `search` is only a flag here: the search runs behind the link. */
  form?: {
    core: string[]
    holder_fields: OccupantField[]
    occupant_fields: OccupantField[]
    notice: string | null
  }
}

interface Companion {
  /** the card's identity: its row, or one made here for a person added on the page */
  key: string
  row?: string
  locked: boolean
  full_name: string
  age: string
  /** core Stay Occupant Select — registers (Alloggiati) need it */
  gender: string
  /** from the person's own document (or typed); never assumed from the country */
  nationality: string
  id_type: string
  id_number: string
  has_id: boolean
  /** asked for an ID here; a person added on this page is, until the desk says */
  needs_id: boolean
  /** the pack's register fields, by fieldname */
  values: Record<string, string>
  /** the stored values as loaded, with their labels */
  known: Record<string, Suggestion>
}

/** The pre-check-in page of a country pack with its own form; PublicCheckin
 *  opens it, and shows its own form for every other property. */
export default function PackCheckin() {
  const { token } = useParams()
  const { t, tn, lang } = useT()
  // a guest's phone speaks their language: follow it until they choose
  useEffect(() => adoptGuestLanguage(), [])
  const [info, setInfo] = useState<Info | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [form, setForm] = useState({
    id_type: "", id_number: "", email: "", nationality: "",
    address_line: "", city: "", eta: "", special_requests: "",
  })
  const [signature, setSignature] = useState("")
  const [addrImage, setAddrImage] = useState("") // data-URL of the address proof
  const [consent, setConsent] = useState(false)
  // everyone else staying in the room: named at booking, or added here
  const [others, setOthers] = useState<Companion[]>([])
  const setOther = (i: number, patch: Partial<Companion>) =>
    setOthers((os) => os.map((o, j) => (j === i ? { ...o, ...patch } : o)))
  // the main guest's core and holder register fields (the pack's form)
  const [holder, setHolder] = useState<Record<string, string>>({})
  // whose document is being read: "holder" or a companion card's key
  const [scanFor, setScanFor] = useState<string | null>(null)
  // a draft saved: the guest may close the page and come back to the link
  const [savedDraft, setSavedDraft] = useState(false)
  // hydrate values only on the first answer for this token; a language switch
  // refetches labels without wiping what the guest has typed
  const hydratedToken = useRef<string | null>(null)
  // the "saved" note speaks of the page as sent: an edit after it hides it
  useEffect(() => setSavedDraft(false), [form, holder, others, signature, addrImage])
  // Link fields search behind this stay's link, never the desk's endpoint
  const searchField = useCallback<FieldSearch>((fieldname, txt, context) =>
    call<Suggestion[]>("kamra.public_api.precheckin_search_field", {
      token, fieldname, txt, context: JSON.stringify(context), lang: serverLang(lang),
    }), [token, lang])

  useEffect(() => {
    if (!token) return
    if (hydratedToken.current !== token) hydratedToken.current = null
    call<Info>("kamra.public_api.precheckin_info", { token, lang: serverLang(lang) })
      .then((i) => {
        adoptUiLocale((i as unknown as { ui_locale?: { currency_symbol?: string; locale?: string } }).ui_locale)
        setPrivacyTerms((i as unknown as { ui_locale?: { privacy_authority?: string } }).ui_locale)
        setInfo(i)
        // a language switch: the people already listed keep what was typed, but their stored
        // values' names (a document type, a place) follow the language
        if (hydratedToken.current === token) {
          setOthers((os) => os.map((o) => {
            const fresh = (i.occupants ?? []).find((x) => x.row === o.row)
            return o.row && fresh ? { ...o, known: knownValues(fresh.values, fresh.labels) } : o
          }))
          return
        }
        hydratedToken.current = token
        setForm((f) => ({
          ...f,
          email: i.guest.email ?? "",
          id_type: i.guest.id_type || i.id_types[0] || "",
          nationality: i.guest.nationality ?? "",
        }))
        setHolder(textValues(i.guest.values))
        setOthers((i.occupants ?? []).map((o) => ({
          key: o.row, row: o.row, locked: o.locked,
          full_name: o.full_name, age: o.age != null ? String(o.age) : "",
          gender: o.gender ?? "", nationality: o.nationality ?? "",
          id_type: i.id_types[0] ?? "", id_number: "", has_id: o.has_id,
          needs_id: o.needs_id ?? true, values: textValues(o.values), known: knownValues(o.values, o.labels),
        })))
        if (i.stay.status === "Submitted") setDone(true)
      })
      .catch(() => setError(t("This check-in link isn't valid. Please contact the hotel.")))
  }, [token, lang])

  // the pack's form: the core Guest fields it asks, then its holder fields
  // (a holder field wins over a core one of the same name, as on the server).
  // "with_companions" stay/holder fields only when the party has companions.
  const hasCompanions = others.length > 0
  const packHolder = (info?.form?.holder_fields ?? []).filter(
    (f) => f.guest_form !== "with_companions" || hasCompanions)
  const holderFields: OccupantField[] = [
    ...(info?.form?.core ?? []).filter((n) => !packHolder.some((f) => f.fieldname === n))
      .map((n) => CORE_FIELDS[n]).filter(Boolean),
    ...packHolder,
  ]
  const occupantFields = (info?.form?.occupant_fields ?? []).filter(
    (f) => f.guest_form !== "with_companions" || hasCompanions)
  const nameReplaced = occupantFields.some((f) => f.replaces === "full_name")
  const nameOf = (o: Companion) => occupantName(o.full_name, o.values, occupantFields)
  const bornField = occupantFields.find(
    (f) => f.fieldtype === "Date" && f.from_core === "date_of_birth")?.fieldname || ""
  const arrival = info?.stay.check_in_date || ""
  const shownAge = (o: Companion) => {
    if (!bornField) return o.age
    const n = ageOn(o.values[bornField] ?? "", arrival)
    return n == null ? "" : String(n)
  }
  const holderKnown = knownValues(info?.guest.values, info?.guest.labels)
  const empty = (v: string | undefined) => !(v ?? "").trim()
  const holderMissing = (f: OccupantField) => f.required && empty(holder[f.fieldname])
  const otherMissing = (o: Companion, f: OccupantField) => !o.locked && f.required && empty(o.values[f.fieldname])
  const otherIdMissing = (o: Companion) => !o.locked && o.needs_id && !o.has_id && empty(o.id_number)
  // what the register still lacks: told before signing, never a blocker
  const missing =
    holderFields.filter(holderMissing).length +
    (empty(form.id_number) ? 1 : 0) +
    others.filter((o) => nameOf(o).trim()).reduce((n, o) =>
      n + occupantFields.filter((f) => otherMissing(o, f)).length
        + (!o.locked && empty(o.gender) ? 1 : 0)
        + (otherIdMissing(o) ? 1 : 0), 0)

  /** The details the guest reviewed after reading a document: copied into that
   *  person's fields on this page, only those the page shows. Nothing is saved
   *  here: the page's own submit/draft stays the only writer. Core and document
   *  values go only into plain fields (a Link takes only the pack's mapped
   *  value, which the server already checked); an empty value copies nothing. */
  function applyRead(who: string, v: MrzReviewed) {
    const plain: Record<string, string> = {
      first_name: v.first_name, last_name: v.last_name, date_of_birth: v.date_of_birth,
      gender: v.gender, nationality: v.nationality, id_expiry_date: v.expiry_date,
    }
    const valueFor = (f: OccupantField) => {
      if (v.pack[f.fieldname]) return v.pack[f.fieldname]
      if (f.fieldtype === "Link" || f.search) return ""
      const x = (plain[f.from_core ?? f.fieldname] ?? "").trim()
      if (x && f.fieldtype === "Select" && Array.isArray(f.options) && !f.options.includes(x)) return ""
      return x
    }
    const fill = (fields: OccupantField[], current: Record<string, string>) => {
      const out = { ...current }
      for (const f of fields) {
        const x = valueFor(f)
        if (x) out[f.fieldname] = x
      }
      return out
    }
    const doc = {
      ...(v.id_type ? { id_type: v.id_type } : {}),
      ...(v.id_number.trim() ? { id_number: v.id_number.trim() } : {}),
    }
    if (who === "holder") {
      setHolder((h) => fill(holderFields, h))
      const citizenship = v.pack_labels?.it_cittadinanza?.trim()
      setForm((f) => ({
        ...f, ...doc,
        nationality: citizenship || f.nationality,
        ...(v.address_line ? { address_line: v.address_line } : {}),
        ...(v.city ? { city: v.city } : {}),
      }))
      return
    }
    const name = [v.first_name, v.last_name].map((x) => x.trim()).filter(Boolean).join(" ")
    const nationality = v.pack_labels?.it_cittadinanza?.trim() || v.nationality.trim()
    setOthers((os) => os.map((o) => (o.key !== who || o.locked ? o : {
      ...o, ...doc,
      full_name: name || o.full_name,
      nationality: nationality || o.nationality,
      gender: ["Male", "Female", "Other"].includes(v.gender) ? v.gender : o.gender,
      values: fill(occupantFields, o.values),
    })))
  }

  /** Send the page. draft: save what is there without signing, to finish later. */
  async function submit(draft = false) {
    if (info?.stay.booking_status === "Checked In") return
    setBusy(true)
    setError(null)
    setSavedDraft(false)
    try {
      await call("kamra.public_api.precheckin_submit", {
        token, ...form, id_type: guestIdType(holder.it_tipo_documento) || form.id_type,
        address_image: addrImage || "",
        ...(draft ? { draft: 1 } : { signature, consent: consent ? 1 : 0 }),
        // only the fields this page asks, as they stand (prefilled from file)
        holder_extra: JSON.stringify(Object.fromEntries(
          holderFields.map((f) => [f.fieldname, holder[f.fieldname] ?? ""]))),
        occupants: JSON.stringify(
          others.filter((o) => nameOf(o).trim()).map((o) => ({
            row: o.row, full_name: nameOf(o).trim(), age: shownAge(o),
            ...(o.locked ? {} : {
              gender: o.gender, nationality: o.nationality,
              ...Object.fromEntries(
                occupantFields.map((f) => [f.fieldname, o.values[f.fieldname] ?? ""])),
            }),
            ...(o.needs_id && o.id_number.trim()
              ? { id_type: guestIdType(o.values.it_tipo_documento) || o.id_type, id_number: o.id_number.trim() } : {}),
          })),
        ),
      })
      if (draft) setSavedDraft(true)
      else setDone(true)
    } catch {
      setError(t("Couldn't save - please check the details and try again."))
    } finally {
      setBusy(false)
    }
  }

  if (error && !info)
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-50 px-4">
        <p className="text-zinc-500">{translate(error)}</p>
      </div>
    )
  if (!info)
    return <p className="py-20 text-center text-zinc-400">{t("Loading…")}</p>

  const { property: p, stay, guest } = info
  const arrived = stay.booking_status === "Checked In"

  return (
    <div className="min-h-screen bg-zinc-50 px-4 py-8">
      <div className="mx-auto max-w-lg">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex size-12 items-center justify-center overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-sm">
            {p.logo_url ? (
              <img src={p.logo_url} alt="" className="size-full object-contain p-1" />
            ) : (
              <span className="text-lg font-bold text-brand-700">
                {p.property_name.split(" ").map((w) => w[0]).slice(0, 2).join("")}
              </span>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-lg font-semibold">{p.property_name}</h1>
            <p className="text-sm text-zinc-500">{t("Online check-in")} · {p.city}</p>
          </div>
          <LanguageSwitcher />
        </div>

        <div className="mb-5 rounded-xl border border-zinc-200 bg-white p-4 text-sm shadow-sm">
          <p className="font-medium">
            {guest.full_name} · {t("{type} room", { type: stay.room_type })}
          </p>
          <p className="mt-1 flex items-center gap-2 text-zinc-500">
            <CalendarDays className="size-4" aria-hidden />
            <span dir="ltr">{stay.check_in_date} → {stay.check_out_date}</span> ·{" "}
            {tn(stay.nights, "{n} night", "{n} nights")} ·{" "}
            {tn(stay.adults, "{n} adult", "{n} adults")}
            {stay.children ? ` + ${t("{n} child", { n: stay.children })}` : ""}
          </p>
          <p className="mt-1 flex items-center gap-2 text-zinc-500">
            <Clock className="size-4" aria-hidden />
            {t("Rooms ready from {time}", { time: p.checkin_time.slice(0, 5) })}
          </p>
        </div>

        {/* self-hides unless the reservation is actually Checked In - 
            stay.status here is the pre-check-in status, not the stay status */}
        {token && <GuestSelfServiceCard token={token} />}
        {token && <GuestLaundryCard token={token} />}
        {token && <GuestOrderCard token={token} />}

        {arrived && (
          <div role="status" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
            {t("Check-in already done; changes at the desk.")}
          </div>
        )}

        {done && !arrived ? (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-5 text-emerald-800">
            <p className="flex items-center gap-2 text-lg font-semibold">
              <Check className="size-5" aria-hidden />
              {t("You're checked in online")}
            </p>
            <p className="mt-1 text-sm">
              {t("Skip the paperwork at the desk - just show your ID on arrival and pick up the key. See you soon!")}
            </p>
          </div>
        ) : (
          <fieldset
            disabled={arrived}
            className={cn(
              "min-w-0 space-y-4 rounded-xl border border-zinc-200 bg-white p-5 shadow-sm",
              arrived && "opacity-80",
            )}
          >
            <div className="rounded-lg border border-brand-200 bg-brand-50/60 p-3 text-sm text-zinc-700">
              <p className="font-medium">
                {t("Choose the document type, then follow the instructions for the photos.")}
              </p>
              <p className="mt-1 text-xs text-zinc-600">
                {t("The phone extracts only the details the register needs. The picture stays on the phone: it is not saved and it is not sent anywhere.")}
              </p>
            </div>
            {holderFields.filter((f) => f.fieldname === "it_tipo_documento").map((f) => (
              <OccupantFieldInput key={f.fieldname} field={f} labelled
                value={holder[f.fieldname] ?? ""}
                onChange={(v) => setHolder((h) => ({ ...h, [f.fieldname]: v }))}
                context={Object.fromEntries((f.context ?? []).map((k) =>
                  [k, holder[k] || (form as Record<string, string>)[k] || ""]))}
                known={holderKnown[f.fieldname]}
                search={searchField} inputClassName={inputCls} invalid={holderMissing(f)} />
            ))}
            <Button type="button" variant="outline" className="w-full justify-center py-2"
              onClick={() => setScanFor("holder")}>
              <ScanLine className="size-4" aria-hidden />{t("Read the document")}
            </Button>
            {holderFields.some((f) => f.fieldname !== "it_tipo_documento") && (
              <div className="space-y-3">
                <h2 className="text-sm font-medium text-zinc-600">{t("Your details")}</h2>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {holderFields.filter((f) => f.fieldname !== "it_tipo_documento").map((f) => (
                    <OccupantFieldInput key={f.fieldname} field={f} labelled
                      value={holder[f.fieldname] ?? ""}
                      onChange={(v) => setHolder((h) => ({ ...h, [f.fieldname]: v }))}
                      context={Object.fromEntries((f.context ?? []).map((k) =>
                        [k, holder[k] || (form as Record<string, string>)[k] || ""]))}
                      known={holderKnown[f.fieldname]}
                      search={searchField} inputClassName={inputCls} invalid={holderMissing(f)} />
                  ))}
                </div>
              </div>
            )}
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-zinc-600">{t("ID number")}</span>
              <input className={cn(inputCls, empty(form.id_number) && missingCls)}
                value={form.id_number} aria-invalid={empty(form.id_number) || undefined}
                onChange={(e) => setForm({ ...form, id_number: e.target.value })} />
            </label>

            <DocCapture
              title={t("Address proof (optional)")}
              note={t("Only if your address proof is a different document from your ID.")}
              value={addrImage}
              onChange={setAddrImage}
              onFile={fileToDataUrl}
              hasExisting={info?.guest?.has_address_file}
            />

            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1.5 block text-sm font-medium text-zinc-600">{t("Email")}</span>
                <input className={inputCls} type="email" value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </label>
              {!holderFields.some((f) => f.replaces === "nationality") && (
              <label className="block">
                <span className="mb-1.5 block text-sm font-medium text-zinc-600">{t("Nationality")}</span>
                <input className={inputCls} value={form.nationality}
                  onChange={(e) => setForm({ ...form, nationality: e.target.value })} />
              </label>
              )}
            </div>
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-zinc-600">{t("Address")}</span>
              <input className={inputCls} value={form.address_line}
                placeholder={t("Street, area")}
                onChange={(e) => setForm({ ...form, address_line: e.target.value })} />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1.5 block text-sm font-medium text-zinc-600">{t("City")}</span>
                <input className={inputCls} value={form.city}
                  onChange={(e) => setForm({ ...form, city: e.target.value })} />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-sm font-medium text-zinc-600">{t("Arriving around")}</span>
                <input className={inputCls} value={form.eta} placeholder={t("e.g. 14:30")}
                  onChange={(e) => setForm({ ...form, eta: e.target.value })} />
              </label>
            </div>
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-zinc-600">{t("Anything we should know?")}</span>
              <textarea className={inputCls} rows={2} value={form.special_requests}
                onChange={(e) => setForm({ ...form, special_requests: e.target.value })} />
            </label>
            {(p.house_rules || p.pets_policy || p.children_policy || p.extra_bed_policy) && (
              <details className="group rounded-lg border border-zinc-200 bg-zinc-50/50 p-3 text-xs">
                <summary className="flex items-center justify-between font-medium text-zinc-700 cursor-pointer select-none [&::-webkit-details-marker]:hidden">
                  <span>{t("View Hotel House Rules & Policies")}</span>
                  <span className="transition group-open:rotate-180">
                    <svg fill="none" height="16" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24" width="16" className="size-3.5 text-zinc-500"><polyline points="6 9 12 15 18 9"></polyline></svg>
                  </span>
                </summary>
                <div className="mt-2 space-y-2 border-t border-zinc-200/60 pt-2 text-zinc-600 leading-relaxed whitespace-pre-line">
                  {p.house_rules && (
                    <div>
                      <span className="font-semibold text-zinc-700">{t("House Rules:")} </span>
                      {p.house_rules}
                    </div>
                  )}
                  {p.pets_policy && (
                    <div>
                      <span className="font-semibold text-zinc-700">{t("Pets Policy:")} </span>
                      {p.pets_policy}
                    </div>
                  )}
                  {p.children_policy && (
                    <div>
                      <span className="font-semibold text-zinc-700">{t("Children Policy:")} </span>
                      {p.children_policy}
                    </div>
                  )}
                  {p.extra_bed_policy && (
                    <div>
                      <span className="font-semibold text-zinc-700">{t("Extra Bed Policy:")} </span>
                      {p.extra_bed_policy}
                    </div>
                  )}
                </div>
              </details>
            )}

            <div className="space-y-2 rounded-lg border border-zinc-200 p-3">
              <span className="block text-sm font-medium text-zinc-600">{t("People staying with you")}</span>
              <p className="text-xs text-zinc-500">
                {t("Add everyone else in your room. Adults need an ID number; for children, name and age are enough.")}
              </p>
              {others.map((o, i) => (
                <div key={o.key} className="grid grid-cols-2 gap-2 rounded-lg bg-zinc-50 p-2">
                  {!nameReplaced && (
                  <input className={cn(inputCls, o.locked && "bg-zinc-100! text-zinc-500")} placeholder={t("Full name")}
                    aria-label={t("Full name")} readOnly={o.locked}
                    aria-describedby={o.locked ? `locked-${o.key}` : undefined}
                    value={o.full_name} onChange={(e) => setOther(i, { full_name: e.target.value })} />
                  )}
                  <input className={cn(inputCls, (o.locked || bornField) && "bg-zinc-100! text-zinc-500")} placeholder={t("Age")}
                    aria-label={t("Age")} inputMode="numeric" readOnly={o.locked || !!bornField}
                    value={shownAge(o)} onChange={(e) => { if (!bornField) setOther(i, { age: e.target.value.replace(/\D/g, "").slice(0, 3) }) }} />
                  <select className={cn(inputCls, "col-span-2", o.locked && "bg-zinc-100! text-zinc-500")}
                    aria-label={t("Gender")} disabled={o.locked} value={o.gender}
                    onChange={(e) => setOther(i, { gender: e.target.value })}>
                    <option value="">{t("Gender")}</option>
                    {["Male", "Female", "Other"].map((g) => (
                      <option key={g} value={g}>{t(g)}</option>
                    ))}
                  </select>
                  {occupantFields.map((f) => (
                    <div key={f.fieldname} className="col-span-2">
                      <OccupantFieldInput field={f} labelled disabled={o.locked}
                        value={o.values[f.fieldname] ?? ""}
                        onChange={(v) => setOther(i, { values: { ...o.values, [f.fieldname]: v } })}
                        context={Object.fromEntries((f.context ?? []).map((k) => [k, o.values[k] ?? ""]))}
                        known={o.known[f.fieldname]}
                        search={searchField} inputClassName={inputCls}
                        invalid={!!nameOf(o).trim() && otherMissing(o, f)} />
                    </div>
                  ))}
                  {o.needs_id && !o.locked && (
                    <>
                      <input className={cn(inputCls, "col-span-2", !!nameOf(o).trim() && otherIdMissing(o) && missingCls)}
                        aria-label={t("ID number")} autoComplete="off"
                        placeholder={o.has_id ? t("ID already given") : t("ID number")}
                        value={o.id_number} onChange={(e) => setOther(i, { id_number: e.target.value })} />
                      <Button type="button" variant="outline" className="col-span-2 justify-center py-2"
                        onClick={() => setScanFor(o.key)}>
                        <ScanLine className="size-4" aria-hidden />{t("Read the document")}
                      </Button>
                    </>
                  )}
                  {o.locked ? (
                    <p id={`locked-${o.key}`} className="col-span-2 text-xs text-zinc-500">
                      {t("Confirmed by the hotel - ask at the desk to change it.")}
                    </p>
                  ) : (
                    <button type="button" className="col-span-2 text-right text-sm text-zinc-400 hover:text-rose-600"
                      onClick={() => setOthers((os) => os.filter((_, j) => j !== i))}>{t("Remove")}</button>
                  )}
                </div>
              ))}
              <button type="button" className="text-sm font-medium text-brand-700 hover:underline"
                onClick={() => setOthers((os) => [...os, {
                  locked: false, full_name: "", age: "", gender: "", nationality: "",
                  id_type: info?.id_types[0] ?? "", id_number: "", has_id: false,
                  needs_id: true, values: {}, known: {}, key: newCardKey(),
                }])}>
                + {t("Add a person")}
              </button>
            </div>

            {info.form?.notice && (
              <p className="whitespace-pre-line rounded-lg border border-zinc-200 bg-zinc-50/50 p-3 text-xs leading-relaxed text-zinc-600">
                {info.form.notice}
              </p>
            )}
            {missing > 0 && (
              <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                {tn(missing, "{n} detail missing - you can complete it at the desk.",
                  "{n} details missing - you can complete them at the desk.")}
              </p>
            )}

            <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-3">
              <span className="mb-1.5 block text-sm font-medium text-zinc-600">
                {t("Registration card - your signature")}
              </span>
              {/* One instrument, widened - not a second checkbox. The notice
                  has to cover the ID photo before it's collected, but adding
                  another gate to the form whose completion rate is the whole
                  point would cost more than it protects. */}
              <p className="mb-2 text-xs text-zinc-500">
                {t("I confirm the details above are correct, agree to the hotel's registration terms and house rules, and consent to the hotel holding a copy of my ID for this stay.")}
              </p>
              <SignaturePad onChange={setSignature} />
              <label className="mt-2 flex items-start gap-2 text-xs text-zinc-600">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                />
                {t("I accept the registration declaration.")}
              </label>
              <div className="mt-2">
                <PrivacyNotice propertyName={p.property_name} contact={p.privacy_contact}
                  retentionMonths={p.guest_retention_months} idRetention={p.id_retention}
                  collectsId keepsIdCopy={false} />
              </div>
            </div>
            {error && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
                {translate(error)}
              </div>
            )}
            {savedDraft && (
              <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
                {t("Saved. Open this link again to finish and sign.")}
              </p>
            )}
            {!arrived && (
              <>
                <Button
                  className="w-full justify-center py-2.5 text-base"
                  disabled={busy || !signature || !consent}
                  onClick={() => void submit()}
                >
                  {busy ? t("Saving…") : t("Sign & complete check-in")}
                </Button>
                {/* a signed card is not saved over as a draft (the server refuses it) */}
                {stay.status !== "Submitted" && (
                  <Button variant="outline" className="w-full justify-center py-2.5 text-base"
                    disabled={busy} onClick={() => void submit(true)}>
                    {t("Save and finish later")}
                  </Button>
                )}
              </>
            )}
            <p className="text-center text-xs text-zinc-400">
              {t("Your details and signature form the guest register required by law.")}
            </p>
          </fieldset>
        )}
      </div>
      {scanFor && token && (
        <Suspense fallback={null}>
          <MrzScan token={token} idTypes={info.id_types}
            documentCode={scanFor === "holder" ? (holder.it_tipo_documento ?? "")
              : (others.find((o) => o.key === scanFor)?.values.it_tipo_documento ?? "")}
            packLabels={Object.fromEntries((scanFor === "holder" ? holderFields : occupantFields)
              .map((f) => [f.fieldname, translate(f.label)]))}
            onUse={(v) => applyRead(scanFor, v)} onClose={() => setScanFor(null)} />
        </Suspense>
      )}
    </div>
  )
}
