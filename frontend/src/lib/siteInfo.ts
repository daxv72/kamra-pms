import { call } from "./api"
import { setProductName } from "./i18n"
import { setProductAssets } from "./product"

export type SiteInfo = {
  demo_mode: boolean
  version?: string
  app?: string
  site?: string
  channel?: string | null
  build?: string | null
  /** The hotel's or partner's own name and logo (Website / Navbar Settings). */
  brand_name?: string | null
  brand_logo?: string | null
  /** The product name this site runs under (kamra_product_name); "Kamra" by default. */
  product_name?: string
  /** Product logo URL from site config or the kamra_product hook; null = Kamra mark. */
  product_logo?: string | null
  /** Favicon / apple-touch URL; falls back to the product logo. */
  product_icon?: string | null
  frappe_version?: string
}

let cached: Promise<SiteInfo> | null = null

export function getSiteInfo(): Promise<SiteInfo> {
  if (!cached) {
    cached = call<SiteInfo>("kamra.public_api.site_info")
      .catch((): SiteInfo => ({ demo_mode: false }))
      .then((info) => {
        setProductName(info.product_name ?? "Kamra")
        setProductAssets(info.product_logo, info.product_icon)
        return info
      })
  }
  return cached
}

/** "2.6.17", "2.6.17 · nightly", "2.6.17 · nightly · 8f32098" */
export function versionLabel(info: SiteInfo | null): string | null {
  if (!info?.version) return null
  return [info.version, info.channel, info.build].filter(Boolean).join(" · ")
}
