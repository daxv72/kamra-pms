/*  MRZ reader (browser only). Reads ONLY the text of a document's
    machine-readable zone (ICAO 9303 TD1/TD2/TD3) from a photo or a live
    camera frame. Nothing here sends anything anywhere: the caller posts the
    lines to the server, which parses and checks them again.

    Loaded on demand (the guest taps "Read the document"): tesseract.js runs
    in a worker with the self-hosted engine and OCR-B model under
    /assets/kamra/mrz/ (see kamra/public/mrz/README.md).

    Two-pass reading, validated by ICAO check digits:
      pass 1  overlapping horizontal strips, bottom first -> lines full of "<" (the MRZ filler) and their boxes
      pass 2  re-OCR a tight band around those lines, scaled so characters are ~30-40 px high, then line by line
      repair  lost "<" runs and one confusable character, accepted only if ALL check digits + dates then validate
    No artificial sharpening; TD1/TD2/TD3 decided by line length (TD3 preferred). Names have no check digit:
    line 1 of TD2/TD3 is checked against the ICAO layout and realigned, and the name line is re-read up to three
    times (`names`: confirmed / voted / single / conflict). */

import Tesseract from "tesseract.js/dist/tesseract.esm.min.js"
import { parse } from "mrz"

/** where the worker, the engine cores and the OCR-B model are served */
export const MRZ_ASSETS = "/assets/kamra/mrz/"
export const CHARSET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<"
const KEY = /CheckDigit|birthDate|expirationDate/
const WIN = 0.24
const STEP = 0.12
const TARGET_HS = [30, 40, 22]
const MARGIN = 1.8

type Lines = string[]
type Format = 30 | 36 | 44
interface Group { n: Format; raw: Lines }
interface Score { format: string; ok: number; total: number; all: boolean; failed: string[] }
interface Tag { rot?: number; width?: number; strip?: string; mode: string; frames?: number; pad?: boolean }
interface Hit {
  lines: Lines
  sc: Score
  tag: Tag
  raw?: Lines | null
  repaired?: string
  voted?: boolean
  names?: Names
}
interface Band { top: number; bottom: number; h: number }
type Bbox = { x0: number; y0: number; x1: number; y1: number }

/** how far the name line can be trusted (it has no check digit) */
export type Names = "confirmed" | "voted" | "single" | "conflict"

export type MrzResult =
  | { status: "valid"; ms: number; format: string; lines: Lines; names: Names; repaired: string | null;
      voted: boolean; tag: Tag; sharp?: number; timedOut?: boolean }
  | { status: "partial" | "none"; ms: number; format: string | null; checks: string | null; failed: string[];
      sharp?: number; timedOut?: boolean }
  | { status: "blurry"; ms: number; sharp: number }

const lt = (s: string) => (s.match(/</g) || []).length
const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)]
export const clean = (line: string) => line.toUpperCase().replace(/«/g, "<").replace(/[^A-Z0-9<]/g, "")
const near = (s: string, n: number) => Math.abs(s.length - n) <= 4
export const fit = (s: string, n: number) => (s.length >= n ? s.slice(0, n) : s + "<".repeat(n - s.length))

// Line 1 of TD2/TD3 (type, issuing state, NAMES) has no check digit, so an extra character at its start (e.g. "PP<UTO…"
// for "P<UTO…") shifts the whole name line by one and `fit` would only cut the tail. If the line is too long, drop
// 1-2 characters among the first 4 and keep the variant whose issuing state (positions 3-5) matches the nationality of
// line 2 (positions 11-13; at least 2 of 3 letters, digits read as the letters they resemble) better than the raw line.
const LOOKS: Record<string, string> = { 0: "O", 1: "I", 2: "Z", 5: "S", 6: "G", 7: "T", 8: "B" }
const letters = (s: string) => s.replace(/[0-9]/g, (d) => LOOKS[d] || d)
// ICAO 9303 line 1 of TD2/TD3: [0] document type letter, [1] letter or "<", [2..4] issuing state = letters then
// optional "<" (e.g. "UTO", "D<<"), then the name field. "<UT" or a digit there means the line is shifted/garbled.
export const headerValid = (s: string) => /^[A-Z][A-Z<](?:[A-Z]{3}|[A-Z]{2}<|[A-Z]<<)/.test(s)
export function alignHeader(l1: string, l2: string, n: number): string {
  const extra = l1.length - n
  if (extra < 1 || extra > 2) return l1
  const nat = letters(l2.slice(10, 13))
  const hits = (s: string) => [0, 1, 2].filter((k) => s[2 + k] === nat[k]).length
  const variants = new Set<string>()
  const drop = (s: string, left: number, from: number) => {
    if (left === 0) return void variants.add(s)
    for (let i = from; i < 4; i++) drop(s.slice(0, i) + s.slice(i + 1), left - 1, i)
  }
  drop(l1, extra, 0)
  const all = [...variants]
  // 1) the variant whose state matches the nationality of line 2 (at least 2 of 3 letters) and beats the raw line
  const byNat = all.filter((s) => hits(s) >= 2 && hits(s) > hits(l1)).sort((a, b) => hits(b) - hits(a))[0]
  if (byNat) return byNat
  // 2) otherwise, if the raw line breaks the layout, take the only variant that respects it
  if (!headerValid(l1)) {
    const ok = all.filter(headerValid)
    if (ok.length === 1) return ok[0]
  }
  return l1
}

/** Issuing state (line 1) and nationality (line 2) are letters or "<" by ICAO 9303 and no check digit covers them:
 *  a digit there is an OCR confusion (O/0, I/1...), read as the letter it resembles. The check digits and the
 *  composite are unaffected (they skip these positions). */
export function lettersInCodes(lines: string[]): string[] {
  const fix = (l: string, a: number, b: number) => l.slice(0, a) + letters(l.slice(a, b)) + l.slice(b)
  return lines.length === 3
    ? [fix(lines[0], 2, 5), fix(lines[1], 15, 18), lines[2]]
    : [fix(lines[0], 2, 5), fix(lines[1], 10, 13)]
}

// ---------------------------------------------------------------- text -> candidate MRZ groups
export function candidateGroups(text: string): Group[] {
  const L = text.split("\n").map(clean).filter((l) => l.length >= 26)
  const out: Group[] = []
  for (let i = 0; i < L.length; i++) {
    if (i + 1 < L.length && near(L[i], 44) && near(L[i + 1], 44))
      out.push({ n: 44, raw: [alignHeader(L[i], L[i + 1], 44), L[i + 1]] })
    if (i + 1 < L.length && near(L[i], 36) && near(L[i + 1], 36))
      out.push({ n: 36, raw: [alignHeader(L[i], L[i + 1], 36), L[i + 1]] })
    if (i + 2 < L.length && near(L[i], 30) && near(L[i + 1], 30) && near(L[i + 2], 30))
      out.push({ n: 30, raw: [L[i], L[i + 1], L[i + 2]] })
  }
  return out
}

/** "<" in the document number's check position says the number runs on into the optional data (ICAO 9303: the
 *  rest of the number, then its check digit). With a number and nothing but filler there, the line is garbled
 *  (a shifted or half-read first line), and the parser would still call it valid: the server refuses it. */
export function brokenLongNumber(lines: Lines): boolean {
  const [a, b] = lines
  let number: string, check: string, optional: string
  if (lines.length === 3) [number, check, optional] = [a.slice(5, 14), a[14], a.slice(15, 30)]
  else if (lines.length === 2 && b.length === 44) [number, check, optional] = [b.slice(0, 9), b[9], b.slice(28, 42)]
  else if (lines.length === 2 && b.length === 36 && a.length === 36 && !a.startsWith("ID" + "FRA"))
    [number, check, optional] = [b.slice(0, 9), b[9], b.slice(28, 35)]
  else return false
  if (check !== "<" || !number.replace(/</g, "")) return false
  const end = optional.indexOf("<")
  return end < 2
}

export function score(lines: Lines): Score | null {
  let r
  try {
    r = parse(lines, { autocorrect: true })
  } catch {
    return null
  }
  const broken = r.format !== "FRENCH_NATIONAL_ID" && brokenLongNumber(lines)
  const key = r.details
    .filter((d) => KEY.test(d.field ?? ""))
    .map((d) => ({ field: String(d.field), valid: d.valid && !(broken && d.field === "documentNumberCheckDigit") }))
  const ok = key.filter((d) => d.valid).length
  return {
    format: r.format, ok, total: key.length, all: key.length > 0 && ok === key.length,
    failed: key.filter((d) => !d.valid).map((d) => d.field),
  }
}

// ---------------------------------------------------------------- repairs (always re-validated by all check digits)
const ALT: Record<string, string[]> = {
  O: ["0"], Q: ["0"], D: ["0"], 0: ["O", "8", "6"], I: ["1"], L: ["1"], 1: ["I", "7"], B: ["8"],
  8: ["B", "0", "3", "6"], S: ["5"], 5: ["S", "6"], Z: ["2"], 2: ["Z", "7"], G: ["6"], 6: ["G", "5", "8", "0"],
  T: ["7"], 7: ["T", "1"], 3: ["8"], 4: ["9"], 9: ["4"],
}
function repairOne(lines: Lines): { sc: Score; lines: Lines } | null {
  const nameLine = lines.length === 3 ? 2 : 0
  for (let li = 0; li < lines.length; li++) {
    if (li === nameLine) continue
    for (let i = 0; i < lines[li].length; i++) {
      for (const a of ALT[lines[li][i]] || []) {
        const t = lines.map((l, k) => (k === li ? l.slice(0, i) + a + l.slice(i + 1) : l))
        const sc = score(t)
        if (sc?.all) return { sc, lines: t }
      }
    }
  }
  return null
}
function lengthVariants(raw: string, n: number): string[] {
  const d = raw.length - n
  if (d === 0) return [raw]
  const out = new Set<string>()
  const step = (str: string, left: number) => {
    if (left === 0) return void out.add(str)
    if (d > 0) {
      for (let i = 0; i < str.length; i++) if (str[i] === "<") step(str.slice(0, i) + str.slice(i + 1), left - 1)
    } else {
      for (let i = 0; i <= str.length; i++)
        if (str[i] === "<" || str[i - 1] === "<") step(str.slice(0, i) + "<" + str.slice(i), left - 1)
    }
  }
  if (Math.abs(d) <= 4) step(raw, Math.abs(d))
  return [...out].slice(0, 400)
}
function repairAligned(c: Group): { sc: Score; lines: Lines; how: string } | null {
  const nameLine = c.raw.length === 3 ? 2 : 0
  for (let li = 0; li < c.raw.length; li++) {
    if (li === nameLine) continue
    for (const v of lengthVariants(c.raw[li], c.n)) {
      const lines = c.raw.map((l, k) => (k === li ? v : fit(l, c.n)))
      const sc = score(lines)
      if (sc?.all) return { sc, lines, how: "length" }
      const one = repairOne(lines)
      if (one) return { sc: one.sc, lines: one.lines, how: "length+char" }
    }
  }
  return null
}

// ---------------------------------------------------------------- image helpers (canvas)
const mk = (w: number, h: number) => {
  const c = document.createElement("canvas")
  c.width = Math.max(1, Math.round(w))
  c.height = Math.max(1, Math.round(h))
  return c
}
export interface Roi { x: number; y: number; w: number; h: number }
type Source = HTMLImageElement | HTMLVideoElement | HTMLCanvasElement | ImageBitmap
const dims = (s: Source): [number, number] =>
  s instanceof HTMLVideoElement ? [s.videoWidth, s.videoHeight]
    : s instanceof HTMLImageElement ? [s.naturalWidth, s.naturalHeight] : [s.width, s.height]

/** the photo centred on a grey field. The strips are 24% of the photo's height, so a card cropped to its edges
 *  (a scan, a screenshot), whose three MRZ lines take over a quarter of it, never fits one strip. */
export function withMargin(source: Source): HTMLCanvasElement {
  const [w, h] = dims(source)
  const c = mk(w * MARGIN, h * MARGIN)
  const ctx = c.getContext("2d")!
  ctx.fillStyle = "#808080"
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.drawImage(source, (c.width - w) / 2, (c.height - h) / 2, w, h)
  return c
}

/** source -> grayscale, contrast-stretched canvas `targetW` wide; optional rotation and region of interest (source px) */
export function toGray(source: Source, targetW: number, rot = 0, roi: Roi | null = null): HTMLCanvasElement {
  const [sw, sh] = dims(source)
  const r = roi || { x: 0, y: 0, w: sw, h: sh }
  const [dw, dh] = rot % 180 ? [r.h, r.w] : [r.w, r.h]
  const scale = targetW / dw
  const c = mk(targetW, dh * scale)
  const ctx = c.getContext("2d", { willReadFrequently: true })!
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = "high"
  ctx.save()
  ctx.scale(scale, scale)
  if (rot === 90) { ctx.translate(r.h, 0); ctx.rotate(Math.PI / 2) }
  else if (rot === 180) { ctx.translate(r.w, r.h); ctx.rotate(Math.PI) }
  else if (rot === 270) { ctx.translate(0, r.w); ctx.rotate(-Math.PI / 2) }
  ctx.drawImage(source, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h)
  ctx.restore()
  const img = ctx.getImageData(0, 0, c.width, c.height)
  const d = img.data
  const hist = new Uint32Array(256)
  for (let i = 0; i < d.length; i += 4) {
    const y = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8
    d[i] = y
    hist[y]++
  }
  const total = c.width * c.height
  let acc = 0, lo = 0, hi = 255
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= total * 0.01) { lo = v; break } }
  acc = 0
  for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= total * 0.01) { hi = v; break } }
  const span = Math.max(1, hi - lo)
  for (let i = 0; i < d.length; i += 4) {
    const v = Math.max(0, Math.min(255, ((d[i] - lo) * 255) / span))
    d[i] = d[i + 1] = d[i + 2] = v
    d[i + 3] = 255
  }
  ctx.putImageData(img, 0, 0)
  return c
}
function crop(gray: HTMLCanvasElement, y: number, h: number, outW: number) {
  const c = mk(outW, (h * outW) / gray.width)
  const ctx = c.getContext("2d")!
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = "high"
  ctx.drawImage(gray, 0, y, gray.width, h, 0, 0, c.width, c.height)
  return c
}
/** variance of the Laplacian on a small copy of the lower half: low = blurred / unfocused frame */
export function sharpness(gray: HTMLCanvasElement): number {
  const w = 480
  const h = Math.round((gray.height * 0.5 * w) / gray.width)
  const c = mk(w, h)
  const ctx = c.getContext("2d", { willReadFrequently: true })!
  ctx.drawImage(gray, 0, gray.height * 0.5, gray.width, gray.height * 0.5, 0, 0, w, h)
  const d = ctx.getImageData(0, 0, w, h).data
  let sum = 0, sum2 = 0, n = 0
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4
      const l = d[i - 4] + d[i + 4] + d[i - w * 4] + d[i + w * 4] - 4 * d[i]
      sum += l; sum2 += l * l; n++
    }
  }
  const m = sum / n
  return sum2 / n - m * m
}

// ---------------------------------------------------------------- the reader
interface Cand { lines: Lines; c: Group; sc: Score; tag: Tag }
interface State {
  t0: number
  cands: Cand[]
  groups: number
  sawLong: boolean
  expired: () => boolean
  consider: (text: string, tag: Tag) => Hit | null
  repairTop: () => Hit | null
}
interface OcrLine { text: string; bbox: Bbox }
interface OcrData {
  text: string
  blocks?: { paragraphs: { lines: OcrLine[] }[] }[] | null
}

export class MrzReader {
  private worker: Tesseract.Worker | null = null
  /** best candidate lines per format, for multi-frame voting */
  private history: Record<Format, Lines[]> = { 44: [], 36: [], 30: [] }

  get ready() { return this.worker != null }

  async init(base = MRZ_ASSETS): Promise<void> {
    if (this.worker) return
    this.worker = await Tesseract.createWorker("ocrb_int", 1, {
      workerPath: `${base}worker.min.js`,
      corePath: `${base}core/`,
      langPath: `${base}tessdata/`,
      gzip: false,
      cacheMethod: "none",
      workerBlobURL: false,
    })
    await this.worker.setParameters({
      tessedit_char_whitelist: CHARSET,
      tessedit_pageseg_mode: "6" as Tesseract.PSM,
      preserve_interword_spaces: "0",
    })
  }
  async terminate() {
    const w = this.worker
    this.worker = null
    await w?.terminate()
  }
  resetVotes() {
    this.history = { 44: [], 36: [], 30: [] }
  }

  // state for one reading attempt
  private _state(deadlineMs: number, cancelled: () => boolean = () => false): State {
    const t0 = performance.now()
    const st: State = {
      t0, cands: [], groups: 0, sawLong: false,
      expired: () => cancelled() || performance.now() - t0 > deadlineMs,
      consider: () => null,
      repairTop: () => null,
    }
    st.consider = (text, tag) => {
      if (text.split("\n").some((l) => clean(l).length >= 42)) st.sawLong = true
      for (const c of candidateGroups(text)) {
        const g = c.raw.map((l) => fit(l, c.n))
        st.groups++
        const sc = score(g)
        if (!sc) continue
        st.cands.push({ lines: g, c, sc, tag })
        if (sc.ok >= 2) {
          const h = this.history[c.n]
          h.push(g)
          if (h.length > 8) h.shift()
        }
        if (sc.all && !(st.sawLong && c.n === 36)) return { lines: g, sc, tag, raw: c.raw }
      }
      return null
    }
    st.repairTop = () => {
      st.cands.sort((a, b) => b.sc.ok - a.sc.ok || b.c.n - a.c.n)
      for (const c of st.cands.slice(0, 6)) {
        if (c.sc.ok < Math.max(2, c.sc.total - 3)) continue
        const f1 = repairOne(c.lines)
        if (f1) return { lines: f1.lines, sc: f1.sc, tag: c.tag, repaired: "char", raw: c.c.raw }
        const f2 = repairAligned(c.c)
        if (f2) return { lines: f2.lines, sc: f2.sc, tag: c.tag, repaired: f2.how, raw: c.c.raw }
      }
      return null
    }
    return st
  }

  // multi-frame voting: per position majority of the recent best candidates of the same format
  private _vote(): Hit | null {
    for (const n of [44, 30, 36] as Format[]) {
      const h = this.history[n]
      if (h.length < 3) continue
      const rows = h[0].length
      const voted: Lines = []
      for (let r = 0; r < rows; r++) {
        let line = ""
        for (let i = 0; i < n; i++) {
          const cnt: Record<string, number> = {}
          for (const g of h) if (g.length === rows) cnt[g[r][i]] = (cnt[g[r][i]] || 0) + 1
          line += Object.entries(cnt).sort((a, b) => b[1] - a[1])[0][0]
        }
        voted.push(line)
      }
      const sc = score(voted)
      if (sc?.all) return { lines: voted, sc, tag: { mode: "vote", frames: h.length }, voted: true, names: "voted" }
      const rep = repairOne(voted)
      if (rep)
        return { lines: rep.lines, sc: rep.sc, tag: { mode: "vote+char", frames: h.length }, voted: true,
          repaired: "char", names: "voted" }
    }
    return null
  }

  private async _rec(canvas: HTMLCanvasElement, blocks = false): Promise<OcrData> {
    if (!this.worker) throw new Error("reader closed")
    const { data } = await this.worker.recognize(canvas, {}, blocks ? { blocks: true, text: true } : { text: true })
    return data as unknown as OcrData
  }

  // one grayscale canvas: strips -> pass 1 -> pass 2 (band, then line by line)
  private async _scanGray(gray: HTMLCanvasElement, tagBase: Partial<Tag>, st: State, from = 0): Promise<Hit | null> {
    const W = gray.width
    const H = gray.height
    const winH = Math.round(H * WIN)
    const starts: number[] = []
    for (let y = Math.round(H * from); y + winH < H; y += Math.round(H * STEP)) starts.push(y)
    starts.push(H - winH)
    starts.reverse() // the MRZ is at the bottom of the document: look there first
    for (let s = 0; s < starts.length; s++) {
      if (st.expired()) return null
      const tag = { ...tagBase, strip: `${s + 1}/${starts.length}` }
      const data = await this._rec(crop(gray, starts[s], winH, W), true)
      const L = (data.blocks || []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines))
        .map((l) => ({ text: clean(l.text), bbox: l.bbox }))
      const filler = L.filter((l) => l.text.length >= 15 && lt(l.text) >= 3)
      const seed = filler.length ? filler : L.filter((l) => l.text.length >= 56)
      let band: Band | null = null
      let h = 0
      if (seed.length) {
        const y0 = Math.min(...seed.map((l) => l.bbox.y0))
        const y1 = Math.max(...seed.map((l) => l.bbox.y1))
        h = Math.max(12, median(seed.map((l) => l.bbox.y1 - l.bbox.y0)))
        band = { top: Math.max(0, Math.round(y0 - 2.6 * h)), bottom: Math.min(winH, Math.round(y1 + 2.6 * h)), h }
      }
      let hit = st.consider(data.text, { ...tag, mode: "pass1" })
      if (hit) return this._confirm(hit, gray, starts[s], band, st)
      if (!band) continue
      const { top, bottom } = band
      for (const th of TARGET_HS) {
        const scale = Math.min(2.5, Math.max(0.2, th / h))
        const bd = await this._rec(crop(gray, starts[s] + top, bottom - top, Math.round(W * scale)))
        hit = st.consider(bd.text, { ...tag, mode: `pass2-band-h${th}` })
        if (hit) return this._confirm(hit, gray, starts[s], band, st)
      }
      const inBand = L.filter((l) => l.bbox.y0 >= top - h && l.bbox.y1 <= bottom + h && l.text.length >= 12)
      if (inBand.length >= 2) {
        await this.worker!.setParameters({ tessedit_pageseg_mode: "7" as Tesseract.PSM })
        const readLines = async (lineScale: number) => {
          const texts: string[] = []
          for (const l of inBand) {
            const pad = Math.round(0.45 * h)
            const lt0 = Math.max(0, l.bbox.y0 - pad)
            const lh = Math.min(winH - lt0, l.bbox.y1 - l.bbox.y0 + 2 * pad)
            const r3 = await this._rec(crop(gray, starts[s] + lt0, lh, Math.round(W * lineScale)))
            texts.push(r3.text.replace(/\n/g, ""))
          }
          return texts.join("\n")
        }
        try {
          // ~30px finds a card MRZ. A passport page in a tall photo needs ~64px or the
          // filler run is clipped and the check digits fail.
          const scale30 = Math.min(2.5, Math.max(0.2, TARGET_HS[0] / h))
          hit = st.consider(await readLines(scale30), { ...tag, mode: "pass2-lines" })
          if (!hit) {
            const scale64 = Math.min(2.5, Math.max(0.2, 64 / h))
            if (scale64 > scale30 + 0.2)
              hit = st.consider(await readLines(scale64), { ...tag, mode: "pass2-lines-h64" })
          }
        } finally {
          await this.worker?.setParameters({ tessedit_pageseg_mode: "6" as Tesseract.PSM })
        }
        if (hit) return this._confirm(hit, gray, starts[s], band, st)
      }
      const fixed = st.repairTop()
      if (fixed) return fixed
    }
    return null
  }

  // Names have no check digit. A second read that repeats the name (trailing "<" ignored) confirms it.
  // A second read with a different name is a conflict. No second name leaves "single": the parsed name is still shown.
  private async _confirm(hit: Hit, gray: HTMLCanvasElement, startY: number, band: Band | null, st: State) {
    hit.names = "single"
    if (!band || st.expired()) return hit
    const used = +(hit.tag.mode.match(/h(\d+)/)?.[1] || 0)
    const nl = hit.lines.length === 3 ? 2 : 0
    const nameKey = (s: string) => s.replace(/<+$/, "")
    const want = nameKey(hit.lines[nl])
    if (want.length < 4) return hit
    let agreed = false
    let disagreed = false
    for (const th of [64, 40, 30].filter((t) => t !== used).slice(0, 2)) {
      const scale = Math.min(2.5, Math.max(0.2, th / band.h))
      const bd = await this._rec(crop(gray, startY + band.top, band.bottom - band.top, Math.round(gray.width * scale)))
      for (const c of candidateGroups(bd.text)) {
        const g = c.raw.map((l) => fit(l, c.n))
        if (g.length !== hit.lines.length) continue
        if (hit.lines.length !== 3 && !headerValid(g[nl])) continue
        const nk = nameKey(g[nl])
        if (nk === want) { agreed = true; break }
        // a second valid MRZ with a different name is a real disagreement; a blurry re-read is not
        if (Math.abs(nk.length - want.length) <= 2 && score(g)?.all) { disagreed = true; break }
      }
      if (agreed) break
    }
    if (agreed) hit.names = "confirmed"
    else if (disagreed) hit.names = "conflict"
    return hit
  }

  private _result(hit: Hit | null, st: State, extra: { sharp?: number; timedOut?: boolean } = {}): MrzResult {
    const ms = Math.round(performance.now() - st.t0)
    if (hit)
      return {
        status: "valid", ms, format: hit.sc.format, lines: lettersInCodes(hit.lines), tag: hit.tag,
        repaired: hit.repaired || null,
        voted: !!hit.voted,
        names: hit.lines.length === 2 && !headerValid(hit.lines[0]) ? "conflict" : hit.names || "single",
        ...extra,
      }
    st.cands.sort((a, b) => b.sc.ok - a.sc.ok || b.c.n - a.c.n)
    const b = st.cands[0]
    return {
      status: b ? "partial" : "none", ms, format: b?.sc.format || null, checks: b ? `${b.sc.ok}/${b.sc.total}` : null,
      failed: b?.sc.failed || [], ...extra,
    }
  }

  /** a still photo (any size, any placement): rotations x widths, whole image */
  async readPhoto(source: Source, { widths = [1536, 1000, 2200], rots = [0, 180, 90, 270], deadlineMs = 90000,
    onStep = (_rot: number, _width: number) => {} } = {}): Promise<MrzResult> {
    const st = this._state(deadlineMs)
    for (const rot of rots) {
      for (const width of widths) {
        if (st.expired() || !this.worker) return this._result(null, st, { timedOut: true })
        onStep(rot, width)
        const gray = toGray(source, width, rot)
        const hit = await this._scanGray(gray, { rot, width }, st)
        if (hit) return this._result(hit, st)
        const fixed = st.repairTop()
        if (fixed) return this._result(fixed, st)
        // a first look failed on an upright photo: it may be a card cropped to its edges
        if (rot === 0 && width === widths[0] && !st.expired()) {
          const tight = await this._scanGray(toGray(withMargin(source), width), { rot, width, pad: true }, st)
          if (tight) return this._result(tight, st)
          const fixedTight = st.repairTop()
          if (fixedTight) return this._result(fixedTight, st)
        }
      }
    }
    return this._result(st.repairTop(), st)
  }

  /** one live camera frame, cropped to the guide rectangle (roi in source px); votes across frames */
  async readFrame(video: HTMLVideoElement, roi: Roi,
    { width = 1280, minSharp = 40, deadlineMs = 12000, cancelled = () => false }:
      { width?: number; minSharp?: number; deadlineMs?: number; cancelled?: () => boolean } = {}): Promise<MrzResult> {
    const st = this._state(Math.min(12000, deadlineMs), cancelled)
    const gray = toGray(video, width, 0, roi)
    const sharp = sharpness(gray)
    if (sharp < minSharp) return { status: "blurry", sharp: Math.round(sharp), ms: Math.round(performance.now() - st.t0) }
    let hit = await this._scanGray(gray, { rot: 0, width }, st, 0.35)
    if (!hit) hit = st.repairTop() || this._vote()
    return this._result(hit, st, { sharp: Math.round(sharp) })
  }
}
