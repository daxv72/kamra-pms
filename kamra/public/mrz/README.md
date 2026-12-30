# Document reader assets (guest pre-check-in page)

Served by Frappe at `/assets/kamra/mrz/` and fetched by the guest's browser only after the guest taps
"Read the document" on the pre-check-in page (`frontend/src/components/MrzScan.tsx`). The phone reads the
machine-readable lines (MRZ) of a passport or ID card locally; the picture is never uploaded, only the text
of those lines is sent to `kamra.public_api.precheckin_mrz_fields`.

Rebuild or verify with `cd frontend && npm run mrz:assets` / `npm run mrz:check`.

| File | What | Source | Licence |
| --- | --- | --- | --- |
| `worker.min.js` | tesseract.js 7.0.0 web worker | npm `tesseract.js` (`dist/worker.min.js`) | Apache-2.0 |
| `core/tesseract-core-relaxedsimd-lstm.wasm.js`, `core/tesseract-core-simd-lstm.wasm.js`, `core/tesseract-core-lstm.wasm.js` | Tesseract OCR engine compiled to WebAssembly (LSTM only; the worker picks one by browser feature detection) | npm `tesseract.js-core` 7.0.0 | Apache-2.0 |
| `zxing_reader.wasm` | ZXing-C++ barcode reader compiled to WebAssembly, for the tax code barcode on an ID card back. Used where the browser has no barcode reader of its own, or it finds nothing. Runs in the page, so the check-in page's CSP allows `'wasm-unsafe-eval'` | npm `zxing-wasm` 3.1.8 (`dist/reader/zxing_reader.wasm`) | MIT, ZXing-C++ Apache-2.0 |
| `tessdata/ocrb_int.traineddata` | OCR-B model for MRZ text (SHA-256 `814f0d862538249d4122db8d41807b08fd7c31181455df7f596a2ed5ce4434ee`) | https://github.com/Shreeshrii/tessdata_ocrb | Apache-2.0 |

The bundled SPA chunk also contains the `tesseract.js` client library (Apache-2.0) and the `mrz` parser
(npm `mrz` 5.0.2, MIT, Copyright (c) 2016 cheminfo).

## Notices

- tesseract.js: Copyright (c) the tesseract.js authors (https://github.com/naptha/tesseract.js). Licensed
  under the Apache License, Version 2.0.
- tesseract.js-core: Copyright (c) the tesseract.js-core authors (https://github.com/naptha/tesseract.js-core),
  Apache License 2.0. It is built from Tesseract OCR (https://github.com/tesseract-ocr/tesseract, Apache
  License 2.0) and Leptonica (http://www.leptonica.org, BSD 2-clause style licence), with their image
  libraries (zlib, libpng, libjpeg, libtiff, libwebp, giflib) under their own permissive licences.
  `worker.min.js` also includes buffer and regenerator-runtime (MIT), ieee754 (BSD-3-Clause) and zlib.js (MIT).
- zxing-wasm: Copyright (c) the zxing-wasm authors (https://github.com/Sec-ant/zxing-wasm), MIT. It is built
  from ZXing-C++ (https://github.com/zxing-cpp/zxing-cpp), Apache License 2.0.
- ocrb_int.traineddata: Copyright (c) Shree Devi Kumar (Shreeshrii), Apache License 2.0.

You may obtain a copy of the Apache License, Version 2.0, at http://www.apache.org/licenses/LICENSE-2.0.
Unless required by applicable law or agreed to in writing, software distributed under the License is
distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
