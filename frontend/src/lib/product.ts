import { asset } from "./asset"

const DEFAULT_LOGO = "kamra-mark.svg"
let logo: string | null = null
let icon: string | null = null

/** Logo and icon URLs from site_info. Blank keeps the built-in Kamra mark. */
export function setProductAssets(nextLogo?: string | null, nextIcon?: string | null): void {
  const l = (nextLogo || "").trim() || null
  const i = (nextIcon || "").trim() || null
  if (l === logo && i === icon) return
  logo = l
  icon = i
  if (typeof window !== "undefined") window.dispatchEvent(new Event("kamra:product"))
}

/** Product logo URL, or the built-in Kamra mark. */
export function productLogo(): string {
  return logo || asset(DEFAULT_LOGO)
}

/** Favicon URL when the site or an installed app set one; otherwise null. */
export function productIcon(): string | null {
  return icon
}
