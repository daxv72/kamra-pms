/*  "Read the document" on the guest's pre-check-in page.

    The phone reads the machine-readable lines (MRZ) of a passport or ID card
    from the live camera or from a photo. The picture never leaves the phone:
    the only request carrying document data is ONE post of the MRZ text lines
    to kamra.public_api.precheckin_mrz_fields, which parses them again, checks
    every check digit and answers the values to prefill. The guest reviews
    and edits them here; "Use these details" hands them to the page, which
    saves nothing by itself (its own submit/draft stays the only writer).

    Loaded with React.lazy when the guest taps the button: the reader engine,
    its worker and the OCR model (/assets/kamra/mrz/) are fetched only then. */

import { useEffect, useRef, useState } from "react"
import { Camera, Loader2, Upload, X } from "lucide-react"
import { call, serverError } from "../lib/api"
import { useT } from "../lib/i18n"
import { cn } from "../lib/utils"
import { Button } from "./ui/button"
import { MrzReader, type MrzResult, type Roi } from "../lib/mrz/engine"
import type { MrzReviewed, MrzServerFields } from "../lib/mrz/types"

/** the live camera gives up after this, with advice */
const CAMERA_LIMIT_MS = 45000
/** a still photo is tried at several rotations and sizes; slow phones need longer */
const PHOTO_LIMIT_MS = 90000
/** photo attempts: 4 rotations x 3 widths (engine.readPhoto defaults) */
const PHOTO_STEPS = 12
/** guide rectangle ratios: ID card back (ID-1) and passport data page (ID-3) */
const CARD = 1.586
const PASSPORT = 1.42

type Phase = "start" | "camera" | "photo" | "sending" | "review"
type Tone = "" | "ok" | "warn" | "bad"

const fieldCls =
  "w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-base " +
  "focus:outline-2 focus:outline-offset-1 focus:outline-brand-600"
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export default function MrzScan({ token, idTypes, packLabels, onUse, onClose }: {
  token: string
  /** the ID types the page offers (its country pack's) */
  idTypes: string[]
  /** labels (translated) of the pack fields the page shows, by fieldname */
  packLabels?: Record<string, string>
  onUse: (values: MrzReviewed) => void
  onClose: () => void
}) {
  const { t } = useT()
  const [phase, setPhase] = useState<Phase>("start")
  const [ratio, setRatio] = useState(CARD)
  const [status, setStatusState] = useState<{ text: string; tone: Tone }>({ text: "", tone: "" })
  const [guide, setGuide] = useState<{ left: number; top: number; width: number; height: number } | null>(null)
  const [values, setValues] = useState<MrzReviewed | null>(null)
  const [namesSure, setNamesSure] = useState(false)
  const [checked, setChecked] = useState(false)

  const videoRef = useRef<HTMLVideoElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const readerRef = useRef<MrzReader | null>(null)
  // one number per camera session: stopping bumps it, so a frame still being
  // read for an older session never sends or keeps the worker busy
  const cameraRun = useRef(0)
  const alive = useRef(true)
  const ratioRef = useRef(ratio)
  ratioRef.current = ratio

  const say = (text: string, tone: Tone = "") => { if (alive.current) setStatusState({ text, tone }) }

  function stopCamera() {
    cameraRun.current++
    streamRef.current?.getTracks().forEach((tr) => tr.stop())
    streamRef.current = null
    if (videoRef.current) videoRef.current.srcObject = null
  }

  // closing the dialog stops the camera and the reader
  useEffect(() => {
    alive.current = true
    headingRef.current?.focus()
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    window.addEventListener("keydown", onKey)
    return () => {
      window.removeEventListener("keydown", onKey)
      alive.current = false
      stopCamera()
      const r = readerRef.current
      readerRef.current = null
      void r?.terminate().catch(() => {})
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- once per dialog

  async function getReader(): Promise<MrzReader | null> {
    if (readerRef.current?.ready) return readerRef.current
    say(t("Loading the document reader…"))
    const r = new MrzReader()
    try {
      await r.init()
    } catch {
      void r.terminate().catch(() => {})
      say(t("The document reader could not start on this phone. Type the details from the document."), "bad")
      return null
    }
    if (!alive.current) {
      void r.terminate().catch(() => {})
      return null
    }
    readerRef.current = r
    return r
  }

  /** the guide rectangle over the shown video (object-fit: contain), in video pixels */
  function guideRect(video: HTMLVideoElement): Roi | null {
    const vw = video.videoWidth, vh = video.videoHeight
    if (!vw || !vh) return null
    const ratio = ratioRef.current
    let w = vw * 0.88
    let h = w / ratio
    if (h > vh * 0.9) { h = vh * 0.9; w = h * ratio }
    const x = (vw - w) / 2, y = (vh - h) / 2
    const scale = Math.min(video.clientWidth / vw, video.clientHeight / vh)
    const offX = (video.clientWidth - vw * scale) / 2, offY = (video.clientHeight - vh * scale) / 2
    if (alive.current) setGuide({ left: offX + x * scale, top: offY + y * scale, width: w * scale, height: h * scale })
    return { x, y, w, h }
  }

  /** the lines read: one post of their text; the server's answer fills the review */
  async function send(res: Extract<MrzResult, { status: "valid" }>) {
    setPhase("sending")
    say(t("Checking the lines read…"))
    try {
      const f = await call<MrzServerFields>("kamra.public_api.precheckin_mrz_fields", {
        token, mrz_text: res.lines.join("\n"),
      })
      if (!alive.current) return
      // names have no check digit: prefilled only when read the same way twice
      // (or voted over several frames); otherwise the guest types them
      const sure = res.names === "confirmed" || res.names === "voted"
      setValues({
        first_name: sure ? f.core.first_name ?? "" : "",
        last_name: sure ? f.core.last_name ?? "" : "",
        date_of_birth: f.core.date_of_birth || "",
        gender: f.core.gender || "",
        nationality: f.core.nationality || "",
        id_type: idTypes.includes(f.document.id_type) ? f.document.id_type : "",
        id_number: f.document.id_number || "",
        expiry_date: f.document.expiry_date || "",
        pack: f.pack ?? {},
      })
      setNamesSure(sure)
      setChecked(false)
      setPhase("review")
      say(t("Read. Check every detail against the document before using it."), "ok")
    } catch (e) {
      if (!alive.current) return
      setPhase("start")
      say(serverError(e), "bad")
    }
  }

  async function startCamera() {
    if (!navigator.mediaDevices?.getUserMedia) {
      say(t("The camera is not available on this page. Upload a photo of the document instead."), "warn")
      return
    }
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      })
    } catch {
      say(t("The camera could not be opened (permission refused or no camera). Upload a photo of the document instead."), "warn")
      return
    }
    if (!alive.current) { stream.getTracks().forEach((tr) => tr.stop()); return }
    streamRef.current = stream
    const run = ++cameraRun.current
    const current = () => cameraRun.current === run && alive.current
    setPhase("camera")
    const video = videoRef.current!
    video.srcObject = stream
    try {
      await video.play()
      const reader = await getReader()
      if (!current()) return
      if (!reader) { stopCamera(); setPhase("start"); return }
      reader.resetVotes()
      say(t("Hold the document so its machine-readable lines (the rows with <<<) sit inside the frame, and keep it still."))
      const t0 = performance.now()
      let frames = 0
      while (current() && performance.now() - t0 < CAMERA_LIMIT_MS) {
        const roi = guideRect(video)
        if (!roi) { await sleep(120); continue }
        const res = await reader.readFrame(video, roi, {
          deadlineMs: Math.max(0, CAMERA_LIMIT_MS - (performance.now() - t0)),
          cancelled: () => !current(),
        })
        frames++
        if (!current()) return
        if (res.status === "valid") {
          stopCamera()
          await send(res)
          return
        }
        if (res.status === "blurry") say(t("The image is blurry: hold the phone still and let it focus."), "warn")
        else say(t("Looking for the machine-readable lines… (frame {n})", { n: frames }))
        await sleep(120)
      }
      if (current()) {
        stopCamera()
        setPhase("start")
        say(t("Couldn't read it. Move closer, avoid glare, or upload a photo of the document."), "bad")
      }
    } catch {
      if (!current()) return
      stopCamera()
      setPhase("start")
      say(t("Couldn't read it. Move closer, avoid glare, or upload a photo of the document."), "bad")
    }
  }

  function cancelCamera() {
    stopCamera()
    setPhase("start")
    say("")
  }

  async function readFile(file: File) {
    setPhase("photo")
    const url = URL.createObjectURL(file)
    try {
      const reader = await getReader()
      if (!reader) { setPhase("start"); return }
      const img = new Image()
      img.src = url
      await img.decode()
      let step = 0
      say(t("Reading the photo…"))
      const res = await reader.readPhoto(img, {
        deadlineMs: PHOTO_LIMIT_MS,
        onStep: () => say(t("Reading the photo… (try {n} of {total})", { n: ++step, total: PHOTO_STEPS })),
      })
      if (!alive.current) return
      if (res.status === "valid") await send(res)
      else {
        setPhase("start")
        say(t("Couldn't find readable machine-readable lines in this photo. Take it closer and flat, without glare, and try again."), "bad")
      }
    } catch {
      if (!alive.current) return
      setPhase("start")
      say(t("Couldn't read this photo. Try another one, or type the details from the document."), "bad")
    } finally {
      URL.revokeObjectURL(url)
    }
  }

  const set = (patch: Partial<MrzReviewed>) => setValues((v) => (v ? { ...v, ...patch } : v))
  const busy = phase === "camera" || phase === "photo" || phase === "sending"
  const packEntries = Object.entries(values?.pack ?? {})

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="mrz-title"
        className="max-h-[100dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-4 shadow-xl sm:rounded-2xl">
        <div className="mb-3 flex items-start gap-3">
          <h2 id="mrz-title" ref={headingRef} tabIndex={-1} className="flex-1 text-base font-semibold outline-none">
            {t("Read the document")}
          </h2>
          <button type="button" onClick={onClose} aria-label={t("Close")}
            className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100">
            <X className="size-5" aria-hidden />
          </button>
        </div>

        {phase !== "review" && (
          <>
            <p className="mb-3 text-sm text-zinc-500">
              {t("Your phone reads the machine-readable lines of your passport or ID card. The picture stays on your phone: only the text of those lines is sent to the hotel.")}
            </p>
            <label className="mb-3 block">
              <span className="mb-1 block text-sm font-medium text-zinc-600">{t("Document")}</span>
              <select className={fieldCls} value={ratio} disabled={busy && phase !== "camera"}
                onChange={(e) => setRatio(Number(e.target.value))}>
                <option value={CARD}>{t("ID card (back)")}</option>
                <option value={PASSPORT}>{t("Passport (photo page)")}</option>
              </select>
            </label>
          </>
        )}

        <div className={cn("relative mb-3 overflow-hidden rounded-xl bg-black", phase !== "camera" && "hidden")}>
          <video ref={videoRef} playsInline muted className="block max-h-[60vh] w-full object-contain" />
          {guide && (
            <div aria-hidden className="pointer-events-none absolute rounded-lg border-[3px] border-emerald-400"
              style={{ ...guide, boxShadow: "0 0 0 9999px rgba(0,0,0,.45)" }} />
          )}
        </div>

        <p role="status" aria-live="polite"
          className={cn("mb-3 min-h-[1.25rem] text-sm",
            status.tone === "ok" && "text-emerald-700", status.tone === "warn" && "text-amber-800",
            status.tone === "bad" && "text-rose-700", !status.tone && "text-zinc-600")}>
          {busy && phase !== "camera" && <Loader2 className="me-1.5 inline size-4 animate-spin" aria-hidden />}
          {status.text}
        </p>

        {(phase === "start" || phase === "photo" || phase === "sending") && (
          <div className="flex flex-wrap gap-2">
            <Button type="button" className="px-3 py-2" disabled={busy} onClick={() => void startCamera()}>
              <Camera className="size-4" aria-hidden />{t("Use the camera")}
            </Button>
            <Button type="button" variant="outline" className="px-3 py-2" disabled={busy}
              onClick={() => fileRef.current?.click()}>
              <Upload className="size-4" aria-hidden />{t("Upload a photo")}
            </Button>
            <input ref={fileRef} type="file" accept="image/*" className="hidden" aria-label={t("Upload a photo")}
              data-testid="mrz-photo"
              onChange={(e) => {
                const f = e.target.files?.[0]
                e.target.value = ""
                if (f) void readFile(f)
              }} />
          </div>
        )}
        {phase === "camera" && (
          <Button type="button" variant="outline" className="px-3 py-2" onClick={cancelCamera}>
            {t("Stop the camera")}
          </Button>
        )}

        {phase === "review" && values && (
          <form className="space-y-3" onSubmit={(e) => {
            e.preventDefault()
            if (!checked) return
            onUse(values)
            onClose()
          }}>
            <h3 className="text-sm font-medium text-zinc-700">{t("Details read: check and correct them")}</h3>
            <div className={cn("space-y-3", !namesSure && "rounded-lg border-s-4 border-amber-500 ps-3")}>
              {!namesSure && (
                <p className="text-sm text-amber-800" data-testid="mrz-names-warning">
                  {t("Name and surname could not be read reliably: type them from the document.")}
                </p>
              )}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-zinc-500">{t("Last name")}</span>
                  <input className={fieldCls} name="last_name" autoComplete="off" value={values.last_name}
                    onChange={(e) => set({ last_name: e.target.value })} />
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-zinc-500">{t("First name")}</span>
                  <input className={fieldCls} name="first_name" autoComplete="off" value={values.first_name}
                    onChange={(e) => set({ first_name: e.target.value })} />
                </label>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-zinc-500">{t("Date of birth")}</span>
                <input className={fieldCls} type="date" name="date_of_birth" value={values.date_of_birth}
                  onChange={(e) => set({ date_of_birth: e.target.value })} />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-zinc-500">{t("Gender")}</span>
                <select className={fieldCls} name="gender" value={values.gender}
                  onChange={(e) => set({ gender: e.target.value })}>
                  <option value="">{t("Choose…")}</option>
                  {["Male", "Female", "Other"].map((g) => <option key={g} value={g}>{t(g)}</option>)}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-zinc-500">{t("Nationality")}</span>
                <input className={fieldCls} name="nationality" autoComplete="off" value={values.nationality}
                  onChange={(e) => set({ nationality: e.target.value })} />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-zinc-500">{t("ID type")}</span>
                <select className={fieldCls} name="id_type" value={values.id_type}
                  onChange={(e) => set({ id_type: e.target.value })}>
                  <option value="">{t("Choose…")}</option>
                  {idTypes.map((x) => <option key={x} value={x}>{t(x)}</option>)}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-zinc-500">{t("ID number")}</span>
                <input className={fieldCls} name="id_number" autoComplete="off" value={values.id_number}
                  onChange={(e) => set({ id_number: e.target.value })} />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-zinc-500">{t("Expiry date")}</span>
                <input className={fieldCls} type="date" name="expiry_date" value={values.expiry_date}
                  onChange={(e) => set({ expiry_date: e.target.value })} />
              </label>
            </div>
            {packEntries.length > 0 && (
              <div className="rounded-lg bg-zinc-50 p-3 text-sm">
                <p className="mb-1 text-xs font-medium text-zinc-500">{t("Also filled in from the document")}</p>
                <dl className="space-y-0.5">
                  {packEntries.map(([k, v]) => (
                    <div key={k} className="flex gap-2">
                      <dt className="text-zinc-500">{packLabels?.[k] ?? k}:</dt>
                      <dd className="font-medium text-zinc-800">{v}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}
            <label className="flex items-start gap-2 text-sm text-zinc-700">
              <input type="checkbox" className="mt-1" name="names_checked" checked={checked}
                onChange={(e) => setChecked(e.target.checked)} />
              {t("I checked name and surname on the document")}
            </label>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" className="px-3 py-2" disabled={!checked}>{t("Use these details")}</Button>
              <Button type="button" variant="outline" className="px-3 py-2"
                onClick={() => { setValues(null); setPhase("start"); say("") }}>
                {t("Read again")}
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
