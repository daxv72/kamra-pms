import { useCallback, useSyncExternalStore } from "react"
import { LANGS, getLang, offeredLangs, type LangDef } from "./dir"
import { dictionaryFor } from "./locales"

export type Vars = Record<string, string | number>

const DEFAULT_PRODUCT = "Kamra"
let product = DEFAULT_PRODUCT

/** The product name this site shows (server config `kamra_product_name`). */
export function setProductName(name: string): void {
  const next = name.trim() || DEFAULT_PRODUCT
  if (next === product) return
  product = next
  // components that already rendered {product} text pick up the real name
  if (typeof window !== "undefined") window.dispatchEvent(new Event("kamra:product"))
}

export function productName(): string {
  return product
}

/** Replace `{name}` placeholders in a template. Arabic (and others) can
 * reorder words by placing the same placeholders differently. `{product}` is
 * always available, so a translated string can name the product. */
function interpolate(template: string, vars?: Vars): string {
  if (!template.includes("{")) return template
  const all: Vars = { product, ...vars }
  return template.replace(/\{(\w+)\}/g, (_, k: string) =>
    all[k] !== undefined && all[k] !== null ? String(all[k]) : `{${k}}`,
  )
}

/** Exact dictionary lookup only; never infer a translation from runtime text.
 * A key may name its sense, "Open" vs "Open" (the button), when one
 * English word needs two translations; without a translation the sense
 * prefix is dropped. */
function translated(source: string, language: string): string {
  const dictionary = dictionaryFor(language)
  return Object.hasOwn(dictionary, source) ? dictionary[source] : source.replace(/^[a-z]+\|/, "")
}

/** Translate UI text; non-string React content and missing labels pass through. */
export function t(s: string, vars?: Vars): string
export function t<T>(s: T): T
export function t(s: unknown, vars?: Vars): unknown {
  if (typeof s !== "string") return s
  return interpolate(translated(s, getLang()), vars)
}

/** English plural form for a count: "one" or "other". Arabic and other
 * languages translate each English form; the count goes in as {n}. */
function pluralForm(n: number, one: string, other: string): string {
  return new Intl.PluralRules("en").select(n) === "one" ? one : other
}

/** Translate a counted phrase: the English singular form for 1, the
 * plural otherwise ("1 child", "2 children"); {n} is the count. */
export function tn(n: number, one: string, other: string, vars?: Vars): string {
  return t(pluralForm(n, one, other), { n, ...vars })
}

const subscribe = (onChange: () => void) => {
  window.addEventListener("kamra:lang", onChange)
  return () => window.removeEventListener("kamra:lang", onChange)
}

const subscribeProduct = (onChange: () => void) => {
  window.addEventListener("kamra:product", onChange)
  return () => window.removeEventListener("kamra:product", onChange)
}

/** Subscribe presentation components to the same language as t()/tn(). Also
 * re-renders when the product name arrives, for screens that call the
 * module-level t() on strings with {product}. */
export function useUILanguage() {
  useSyncExternalStore(subscribeProduct, productName, () => DEFAULT_PRODUCT)
  return useSyncExternalStore(subscribe, getLang, () => "en")
}

/** Languages Settings has switched on. Re-renders when an admin changes them. */
export function useOfferedLanguages(): LangDef[] {
  return useSyncExternalStore(subscribe, offeredLangs, () => LANGS)
}

/** Translate month/weekday names while retaining the existing EN/AR date formats. */
export function uiDateLocale(locales?: string | string[]) {
  const language = getLang()
  if (language !== "en" && language !== "ar") return language
  // a country pack's number locale (th-TH) would print Thai month names and
  // the Buddhist year on an English screen
  if (language === "en" && typeof locales === "string" && !locales.startsWith("en")) return "en-GB"
  return locales
}

/** Subscribe to the language and return its translators. */
export function useT() {
  const lang = useUILanguage()
  // the translators change identity when the product name arrives
  const name = useSyncExternalStore(subscribeProduct, productName, () => DEFAULT_PRODUCT)
  const t = useCallback(
    (s: string, vars?: Vars) => {
      return interpolate(translated(s, lang), vars)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lang, name],
  )
  const tnBound = useCallback(
    (n: number, one: string, other: string, vars?: Vars) =>
      t(pluralForm(n, one, other), { n, ...vars }),
    [t],
  )
  return { lang, t, tn: tnBound }
}

/** The language code the server knows. Frappe ships Simplified Chinese as
 * "zh" (its translation catalogue is `kamra/translations/zh.csv`), while the
 * UI and Intl use "zh-CN". Report, statement, WhatsApp and printed pages pass
 * this through `_(text, lang=...)`, so send the server's code or the lookup
 * misses and the page comes back in English. */
export function serverLang(code: string = getLang()): string {
  return code === "zh-CN" ? "zh" : code
}
