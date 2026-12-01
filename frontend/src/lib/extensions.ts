/*  Screens other Frappe apps add to Kamra (`kamra_ui_extensions` hook, see
    kamra/ui_extensions.py). A panel is its own page at /x/<key>, listed in
    its app's sidebar; a section is a card at the bottom of a reservation or
    a guest. Their content is JSON in a versioned contract (v1 below) that
    ExtensionView draws. The SPA decides nothing about access: it shows what
    the server returned, and every method it calls authorizes itself. */

import {
  AlertTriangle,
  BadgeCheck,
  BookOpen,
  ClipboardCheck,
  ClipboardList,
  FileText,
  Flag,
  Landmark,
  ListChecks,
  Send,
  ShieldCheck,
  Users,
} from "lucide-react"
import { useEffect, useState } from "react"

import { call } from "./api"
import type { AppDef, AppNavItem } from "./apps"

export interface UiExtension {
  key: string
  kind: "panel" | "section"
  app: string
  target?: "Reservation" | "Guest"
  label: string
  icon: string | null
  method: string
}

// ---- contract v1 -------------------------------------------------------

export type Tone = "neutral" | "info" | "ok" | "warn" | "error"
export type Kind = "text" | "badge" | "date" | "datetime" | "countdown" | "file" | "link"
export type Value =
  | string
  | number
  | null
  | { text: string; tone: Tone }
  | { url: string; label: string }
  | { to: string; label: string }

export interface ExtAction {
  label: string
  method: string
  args: Record<string, unknown>
  confirm?: string
  tone?: "primary" | "danger"
  input?: { key: string; label: string; required: boolean }
}

export type Block =
  | { type: "notice"; tone: "info" | "warn" | "error"; text: string }
  | {
      type: "fields"
      items: { label: string; value: Value; kind?: Kind }[]
      actions?: ExtAction[]
    }
  | {
      type: "table"
      id: string
      columns: { key: string; label: string; kind?: Kind }[]
      rows: ({ id: string; actions?: ExtAction[] } & Record<string, unknown>)[]
      filters?: { key: string; label: string; options: { value: string; label: string }[] }[]
      bulk?: ExtAction[]
      empty: string
    }

export interface ExtPayload {
  v: number
  title: string
  blocks: Block[]
}

/** The contract version this build draws. */
export const CONTRACT_VERSION = 1

// ---- registry ------------------------------------------------------------

/** Icons an extension may name. A fixed map, so the bundle does not pull in
 *  every lucide icon; an unknown name falls back to ClipboardCheck. */
const ICONS: Record<string, AppNavItem["icon"]> = {
  AlertTriangle,
  BadgeCheck,
  BookOpen,
  ClipboardCheck,
  ClipboardList,
  FileText,
  Flag,
  Landmark,
  ListChecks,
  Send,
  ShieldCheck,
  Users,
}

export const extIcon = (name: string | null | undefined) =>
  (name && ICONS[name]) || ClipboardCheck

const cache = new Map<string, Promise<UiExtension[]>>()

/** The extensions this user may see on this property, asked once per
 *  property. [] on any error: Kamra's own screens never wait on them. */
export function loadUiExtensions(property: string): Promise<UiExtension[]> {
  let p = cache.get(property)
  if (!p) {
    p = call<UiExtension[]>("kamra.ui_extensions.get_ui_extensions", { property })
      .then((rows) => rows ?? [])
      .catch(() => {
        cache.delete(property)
        return []
      })
    cache.set(property, p)
  }
  return p
}

// Settings → Modules switches an app on or off without a reload: what an
// extension's app allows has changed, so ask again
const MODULES_CHANGED = "kamra:modules-changed"
if (typeof window !== "undefined") window.addEventListener(MODULES_CHANGED, () => cache.clear())

/** null until the server answers. */
export function useUiExtensions(property: string | null | undefined): UiExtension[] | null {
  const [exts, setExts] = useState<UiExtension[] | null>(null)
  const [version, setVersion] = useState(0)
  useEffect(() => {
    const bump = () => setVersion((v) => v + 1)
    window.addEventListener(MODULES_CHANGED, bump)
    return () => window.removeEventListener(MODULES_CHANGED, bump)
  }, [])
  // another property's list is never shown while this one loads
  useEffect(() => setExts(null), [property])
  useEffect(() => {
    let live = true
    if (property) loadUiExtensions(property).then((rows) => live && setExts(rows))
    return () => {
      live = false
    }
  }, [property, version])
  return exts
}

/** The apps with each panel appended to its app's menu, so the sidebar,
 *  the palette and appForPath all see it like any built-in page. */
export function withExtensions(apps: AppDef[], exts: UiExtension[] | null): AppDef[] {
  const panels = (exts ?? []).filter((e) => e.kind === "panel")
  if (!panels.length) return apps
  return apps.map((app) => {
    const mine = panels.filter((e) => e.app === app.id)
    if (!mine.length) return app
    return {
      ...app,
      items: [
        ...app.items,
        ...mine.map((e) => ({ to: `/x/${e.key}`, label: e.label, icon: extIcon(e.icon) })),
      ],
    }
  })
}

/** The sections declared for one kind of record. */
export const sectionsFor = (exts: UiExtension[] | null, target: "Reservation" | "Guest") =>
  (exts ?? []).filter((e) => e.kind === "section" && e.target === target)
