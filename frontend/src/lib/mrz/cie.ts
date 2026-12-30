/*  Text beside the MRZ, still on the phone: the Codice Fiscale barcode on an
    Italian CIE back, and the printed lines on the front or on a passport page.
    Only that text is returned. The server checks it again. */

import Tesseract from "tesseract.js/dist/tesseract.esm.min.js"
import { MRZ_ASSETS } from "./engine"

const OMO = "LMNPQRSTUV"
const MONTH = "ABCDEHLMPRST"
const DIGIT_AT = [6, 7, 9, 10, 12, 13, 14]
const ODD: Record<string, number> = {}
;"0123456789".split("").forEach((c, i) => { ODD[c] = [1, 0, 5, 7, 9, 13, 15, 17, 19, 21][i] })
;"ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").forEach((c, i) => {
  ODD[c] = [1, 0, 5, 7, 9, 13, 15, 17, 19, 21, 2, 4, 18, 20, 11, 3, 6, 8, 12, 14, 16, 10, 22, 25, 24, 23][i]
})
const even = (c: string) => (/\d/.test(c) ? +c : c.charCodeAt(0) - 65)
const checkChar = (body: string) => String.fromCharCode(65 + [...body].reduce((s, c, i) => s + (i % 2 ? even(c) : ODD[c]), 0) % 26)
const SHAPE = new RegExp(`^[A-Z]{6}[0-9${OMO}]{2}[${MONTH}][0-9${OMO}]{2}[A-Z][0-9${OMO}]{3}[A-Z]$`)

/** 16-character fiscal code with a valid check character. The server checks the date and the place. */
export function cfValid(raw: string): boolean {
  const cf = raw.toUpperCase().replace(/[^A-Z0-9]/g, "")
  return cf.length === 16 && SHAPE.test(cf) && checkChar(cf.slice(0, 15)) === cf[15] && DIGIT_AT.every((i) => cf[i])
}

type BarcodeDetectorLike = { detect: (src: CanvasImageSource) => Promise<{ rawValue?: string }[]> }

function detector(): BarcodeDetectorLike | null {
  const Ctor = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => BarcodeDetectorLike }).BarcodeDetector
  if (!Ctor) return null
  try { return new Ctor({ formats: ["code_39"] }) } catch { return null }
}

async function fromNative(canvas: HTMLCanvasElement, det: BarcodeDetectorLike | null): Promise<string> {
  if (!det) return ""
  try {
    for (const code of await det.detect(canvas)) {
      const text = code.rawValue || ""
      if (cfValid(text)) return text.toUpperCase().replace(/[^A-Z0-9]/g, "")
    }
  } catch { /* this browser's detector refused the frame */ }
  return ""
}

function sizeOf(source: HTMLImageElement | HTMLVideoElement): [number, number] {
  return source instanceof HTMLVideoElement
    ? [source.videoWidth, source.videoHeight]
    : [source.naturalWidth, source.naturalHeight]
}

/** resized, rotated, grayscale. No contrast stretch: that one is for the MRZ glyphs. */
function grayFrame(source: HTMLImageElement | HTMLVideoElement, width: number, rot: number): HTMLCanvasElement {
  const [sw, sh] = sizeOf(source)
  const [dw, dh] = rot % 180 ? [sh, sw] : [sw, sh]
  const scale = width / Math.max(dw, 1)
  const c = document.createElement("canvas")
  c.width = Math.max(1, Math.round(width))
  c.height = Math.max(1, Math.round(dh * scale))
  const ctx = c.getContext("2d", { willReadFrequently: true })!
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = "high"
  ctx.save()
  ctx.scale(scale, scale)
  if (rot === 90) { ctx.translate(sh, 0); ctx.rotate(Math.PI / 2) }
  else if (rot === 180) { ctx.translate(sw, sh); ctx.rotate(Math.PI) }
  else if (rot === 270) { ctx.translate(0, sw); ctx.rotate(-Math.PI / 2) }
  ctx.drawImage(source, 0, 0, sw, sh)
  ctx.restore()
  const img = ctx.getImageData(0, 0, c.width, c.height)
  const d = img.data
  for (let i = 0; i < d.length; i += 4) {
    const y = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8
    d[i] = d[i + 1] = d[i + 2] = y
  }
  ctx.putImageData(img, 0, 0)
  return c
}

/** box-blur unsharp. This back's Code 39 stays unread until a light sharpen at 1200 px. */
function unsharp(canvas: HTMLCanvasElement, radius = 1, amount = 1): HTMLCanvasElement {
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const w = canvas.width
  const h = canvas.height
  const src = new Uint8Array(w * h)
  const d = img.data
  for (let p = 0, i = 0; p < src.length; p++, i += 4) src[p] = d[i]
  const tmp = new Float32Array(src.length)
  const div = radius * 2 + 1
  for (let y = 0; y < h; y++) {
    let sum = 0
    for (let x = -radius; x <= radius; x++) sum += src[y * w + Math.min(w - 1, Math.max(0, x))]
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = sum / div
      sum += src[y * w + Math.min(w - 1, x + radius + 1)] - src[y * w + Math.max(0, x - radius)]
    }
  }
  const blur = new Float32Array(src.length)
  for (let x = 0; x < w; x++) {
    let sum = 0
    for (let y = -radius; y <= radius; y++) sum += tmp[Math.min(h - 1, Math.max(0, y)) * w + x]
    for (let y = 0; y < h; y++) {
      blur[y * w + x] = sum / div
      sum += tmp[Math.min(h - 1, y + radius + 1) * w + x] - tmp[Math.max(0, y - radius) * w + x]
    }
  }
  for (let p = 0, i = 0; p < src.length; p++, i += 4) {
    const v = src[p] + amount * (src[p] - blur[p])
    const y = v < 0 ? 0 : v > 255 ? 255 : v
    d[i] = d[i + 1] = d[i + 2] = y
  }
  ctx.putImageData(img, 0, 0)
  return canvas
}

async function code39(canvas: HTMLCanvasElement, det: BarcodeDetectorLike | null, readBarcodes: ((img: ImageData, opt: object) => Promise<{ text?: string }[]>) | null): Promise<string> {
  const native = await fromNative(canvas, det)
  if (native) return native
  if (!readBarcodes) return ""
  const ctx = canvas.getContext("2d", { willReadFrequently: true })
  if (!ctx) return ""
  const found = await readBarcodes(ctx.getImageData(0, 0, canvas.width, canvas.height), {
    formats: ["Code39"], tryHarder: true, maxNumberOfSymbols: 4,
  })
  return found.map((b) => (b.text || "").toUpperCase().replace(/[^A-Z0-9]/g, "")).find((t) => cfValid(t)) || ""
}

/** Code 39 on the CIE back. Empty when the barcode is missing or its check character fails. */
export async function readCodiceFiscale(source: HTMLImageElement | HTMLVideoElement): Promise<string> {
  const det = detector()
  let zxing: ((img: ImageData, opt: object) => Promise<{ text?: string }[]>) | null = null
  const load = async () => {
    if (zxing) return zxing
    const lib = await import("zxing-wasm/reader")
    // the library's default is a public CDN: a guest's phone only talks to this site
    lib.prepareZXingModule({
      overrides: {
        locateFile: (path: string, prefix: string) =>
          path.endsWith(".wasm") ? `${MRZ_ASSETS}${path}?v=${lib.ZXING_WASM_VERSION}` : prefix + path,
      },
    })
    zxing = lib.readBarcodes
    return zxing
  }
  for (const width of [1200, 1600]) {
    for (const rot of [0, 90]) {
      const frame = grayFrame(source, width, rot)
      const native = await code39(frame, det, null)
      if (native) return native
      const reader = await load()
      const plain = await code39(frame, null, reader)
      if (plain) return plain
      // this card's bars are too soft until a light sharpen
      const hit = await code39(unsharp(frame), null, reader)
      if (hit) return hit
    }
  }
  return ""
}

let ita: Tesseract.Worker | null = null

async function itaWorker(): Promise<Tesseract.Worker> {
  if (ita) return ita
  const base = MRZ_ASSETS
  const worker = await Tesseract.createWorker("ita", 1, {
    workerPath: `${base}worker.min.js`,
    corePath: `${base}core/`,
    langPath: `${base}tessdata/`,
    gzip: false,
    cacheMethod: "none",
    workerBlobURL: false,
  })
  ita = worker
  return worker
}

/** a rectangle of the photo, scaled up. Fractions are of the source width and height. */
function cropGray(source: HTMLImageElement | HTMLVideoElement,
  fx: number, fy: number, fw: number, fh: number, width: number): HTMLCanvasElement {
  const [sw, sh] = sizeOf(source)
  const sx = Math.round(sw * fx)
  const sy = Math.round(sh * fy)
  const rw = Math.max(1, Math.round(sw * fw))
  const rh = Math.max(1, Math.round(sh * fh))
  const c = document.createElement("canvas")
  c.width = width
  c.height = Math.max(1, Math.round(rh * (width / rw)))
  const ctx = c.getContext("2d", { willReadFrequently: true })!
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = "high"
  ctx.drawImage(source, sx, sy, rw, rh, 0, 0, c.width, c.height)
  const img = ctx.getImageData(0, 0, c.width, c.height)
  const d = img.data
  for (let i = 0; i < d.length; i += 4) {
    const y = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8
    d[i] = d[i + 1] = d[i + 2] = y
  }
  ctx.putImageData(img, 0, 0)
  return c
}

const ISSUING_LABEL = /COMUNE\s*DI|MUNICIPALITY|AUTORIT/i
/** passport data page: "Luogo di nascita / Place of birth", often read as one glued word */
const BIRTH_LABEL = /LUOGO.{0,16}NASCITA|PLACE.{0,20}BIRTH|LIEU.{0,20}NAISSANCE/i
/** middle of the open passport page, full width: the value sits to the right of the label */
const BIRTH_BANDS: [number, number, number, number][] = [
  [0.34, 0.56, 0.12, 0.98],
  [0.42, 0.64, 0.12, 0.98],
  [0.28, 0.50, 0.15, 0.98],
]
/** left side of the card, where the Italian CIE prints COMUNE DI and the name under it.
 *  The phone photos are mostly wall: the whole frame never shows that line. */
const ISSUING_BANDS: [number, number, number, number][] = [
  // card low in the frame, wall above (the phone photos)
  [0.50, 0.68, 0, 0.55],
  [0.42, 0.64, 0, 0.58],
  // card filling the photo: the issuing line sits higher
  [0.35, 0.55, 0, 0.55],
  [0.22, 0.44, 0, 0.55],
]

/** Lines printed on the front, or on a passport page. birth: also look for the place of birth.
 *  When the fiscal code already gave it, only the issuing place is worth the rotation. Capped. */
export async function readFrontText(source: HTMLImageElement | HTMLVideoElement, birth = true): Promise<string> {
  const worker = await itaWorker()
  const label = birth
    ? /LUOGO|COMUNE\s*DI|PLACE\s+OF\s+BIRTH|PLACE\s+AND\s+DATE/gi
    : ISSUING_LABEL
  const chunks: string[] = []
  let best = ""
  let bestScore = -1
  for (const rot of [0, 180, 90, 270]) {
    const { data } = await worker.recognize(grayFrame(source, 1800, rot))
    const text = data.text || ""
    const hits = text.match(label)?.length ?? 0
    const score = hits * 100 + (data.confidence || 0)
    if (score > bestScore) { bestScore = score; best = text }
    if (hits > 0) break
  }
  // birth windows go first: the 2000-char cap must not drop the comune under the label
  let sawBirth = false
  if (birth) {
    for (const [y0, y1, x0, x1] of BIRTH_BANDS) {
      const frame = unsharp(cropGray(source, x0, y0, x1 - x0, y1 - y0, 1600), 1, 1)
      const { data } = await worker.recognize(frame)
      const text = data.text || ""
      if (BIRTH_LABEL.test(text)) {
        sawBirth = true
        chunks.push(windowAroundLabel(text, BIRTH_LABEL))
      }
    }
    if (BIRTH_LABEL.test(best)) chunks.push(windowAroundLabel(best, BIRTH_LABEL))
  }
  // a passport has no COMUNE DI. Skip the CIE issuing bands once the birth line is in hand.
  if (!sawBirth || ISSUING_LABEL.test(best)) {
    for (const [y0, y1, x0, x1] of ISSUING_BANDS) {
      const frame = unsharp(cropGray(source, x0, y0, x1 - x0, y1 - y0, 1600), 2, 1)
      const { data } = await worker.recognize(frame)
      const text = data.text || ""
      if (ISSUING_LABEL.test(text)) chunks.push(windowAround(text))
    }
    if (ISSUING_LABEL.test(best)) chunks.push(windowAround(best))
  }
  if (chunks.length) return chunks.join("\n").slice(0, 2000)
  return best.slice(0, 2000)
}

/** The CIE back's residence line. Empty when that block is not in the photo.
 *  The label is often read as "DIRESIDENZA", so a road plus a civic number is enough. */
export async function readResidence(source: HTMLImageElement | HTMLVideoElement): Promise<string> {
  const worker = await itaWorker()
  const bands: [number, number][] = [[0.40, 0.70], [0.32, 0.62], [0.22, 0.52]]
  const road = /\b(VIA|VIALE|PIAZZA|CORSO|LARGO|VICOLO|STRADA)\b/i
  const civic = /\bN\.?\s*\d+/i
  for (const [y0, y1] of bands) {
    const frame = unsharp(cropGray(source, 0.04, y0, 0.92, y1 - y0, 1800), 1, 1)
    const { data } = await worker.recognize(frame)
    const text = data.text || ""
    if (road.test(text) && civic.test(text)) return text.slice(0, 800)
  }
  return ""
}

/** the label and the few lines under it, not the rest of the page */
function windowAroundLabel(text: string, label: RegExp): string {
  const lines = text.split("\n")
  const keep: string[] = []
  lines.forEach((line, i) => {
    if (label.test(line)) keep.push(...lines.slice(i, i + 4))
  })
  return keep.join("\n")
}

function windowAround(text: string): string {
  return windowAroundLabel(text, ISSUING_LABEL)
}
