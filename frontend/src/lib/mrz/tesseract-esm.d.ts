// The self-contained ES module build of tesseract.js (same API as the package's main entry):
// no CommonJS interop in the bundle, so the shared vendor chunk stays as it is.
declare module "tesseract.js/dist/tesseract.esm.min.js" {
  import Tesseract from "tesseract.js"
  export default Tesseract
}
