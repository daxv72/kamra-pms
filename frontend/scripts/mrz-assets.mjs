#!/usr/bin/env node
/**
 * Self-hosted assets of the guest page's document reader (components/MrzScan.tsx),
 * served by Frappe at /assets/kamra/mrz/ and fetched only when the guest taps
 * "Read the document":
 *   worker.min.js                     tesseract.js worker (same npm version as the bundled library)
 *   core/tesseract-core-*-lstm.wasm.js  the three LSTM-only engine builds the worker picks from by feature
 *                                       detection (relaxed SIMD, SIMD, plain); each embeds its wasm
 *   zxing_reader.wasm                 barcode engine for the tax code on an ID card (zxing-wasm)
 *   tessdata/ocrb_int.traineddata     OCR-B model, pinned by SHA-256 (not on npm)
 *
 * Usage: node scripts/mrz-assets.mjs           copy from node_modules (download the model if missing)
 *        node scripts/mrz-assets.mjs --check   fail if the committed files differ from node_modules / the pin
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "../kamra/public/mrz");
const nm = path.join(root, "node_modules");
const MODEL_URL =
  "https://raw.githubusercontent.com/Shreeshrii/tessdata_ocrb/master/ocrb_int.traineddata";
const MODEL_SHA256 =
  "814f0d862538249d4122db8d41807b08fd7c31181455df7f596a2ed5ce4434ee";
const FILES = [
  ["tesseract.js/dist/worker.min.js", "worker.min.js"],
  ["zxing-wasm/dist/reader/zxing_reader.wasm", "zxing_reader.wasm"],
  ...["relaxedsimd-lstm", "simd-lstm", "lstm"].map((v) => [
    `tesseract.js-core/tesseract-core-${v}.wasm.js`,
    `core/tesseract-core-${v}.wasm.js`,
  ]),
];
const check = process.argv.includes("--check");
const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

let bad = 0;
for (const [from, to] of FILES) {
  const src = fs.readFileSync(path.join(nm, from));
  const dest = path.join(out, to);
  if (check) {
    if (!fs.existsSync(dest) || sha(fs.readFileSync(dest)) !== sha(src)) {
      console.error(`differs from node_modules: kamra/public/mrz/${to}`);
      bad++;
    }
    continue;
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, src);
}

const model = path.join(out, "tessdata/ocrb_int.traineddata");
if (!fs.existsSync(model) && !check) {
  const res = await fetch(MODEL_URL);
  if (!res.ok) throw new Error(`model download failed: ${res.status}`);
  fs.mkdirSync(path.dirname(model), { recursive: true });
  fs.writeFileSync(model, Buffer.from(await res.arrayBuffer()));
}
if (!fs.existsSync(model) || sha(fs.readFileSync(model)) !== MODEL_SHA256) {
  console.error(
    "kamra/public/mrz/tessdata/ocrb_int.traineddata is missing or does not match its SHA-256 pin"
  );
  if (!check) fs.rmSync(model, { force: true });
  bad++;
}
const ITA_SHA256 = "36ec897f5f1f489b257801881286167a79b99a16040c6fbc7e3e30f03821b10b";
const ita = path.join(out, "tessdata/ita.traineddata");
if (!fs.existsSync(ita) || sha(fs.readFileSync(ita)) !== ITA_SHA256) {
  console.error("kamra/public/mrz/tessdata/ita.traineddata is missing or does not match its SHA-256 pin");
  bad++;
}
if (bad) process.exit(1);
console.log(
  check ? "mrz assets match" : "mrz assets written to kamra/public/mrz"
);
