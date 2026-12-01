/*  The slot at the bottom of a reservation or a guest: one card per section
    another app declared for that record (kamra_ui_extensions). A card asks
    its method for content with {property, name} once it scrolls into view. */

import { useCallback, useEffect, useRef, useState } from "react"

import ExtensionView from "./ExtensionView"
import { Card, CardContent, CardHeader, CardTitle } from "../ui/card"
import { call, getCurrentProperty, serverError } from "../../lib/api"
import {
  type ExtPayload,
  type UiExtension,
  extIcon,
  sectionsFor,
  useUiExtensions,
} from "../../lib/extensions"
import { useT } from "../../lib/i18n"

function SectionCard({ ext, property, name }: { ext: UiExtension; property: string; name: string }) {
  const { t } = useT()
  const ref = useRef<HTMLDivElement>(null)
  const [seen, setSeen] = useState(false)
  const [payload, setPayload] = useState<ExtPayload | null>(null)
  const [error, setError] = useState<string | null>(null)
  const Icon = extIcon(ext.icon)

  useEffect(() => {
    const el = ref.current
    if (!el || seen) return
    if (typeof IntersectionObserver === "undefined") {
      setSeen(true)
      return
    }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) setSeen(true)
    })
    io.observe(el)
    return () => io.disconnect()
  }, [seen])

  // only the latest request may land: an older answer never overwrites a newer one
  const seq = useRef(0)
  const load = useCallback(() => {
    const mine = ++seq.current
    call<ExtPayload>(ext.method, { property, name })
      .then((p) => {
        if (mine !== seq.current) return
        setPayload(p)
        setError(null)
      })
      .catch((e) => {
        if (mine === seq.current) setError(serverError(e))
      })
  }, [ext.method, property, name])

  useEffect(() => {
    if (seen) load()
    return () => {
      seq.current++
    }
  }, [seen, load])

  return (
    <div ref={ref}>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Icon className="size-4" aria-hidden />
            {payload?.title || ext.label}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {error ? (
            <p role="alert" className="text-sm text-rose-700">{error}</p>
          ) : payload ? (
            <ExtensionView payload={payload} reload={load} />
          ) : (
            <p className="text-sm text-zinc-400">{t("Loading…")}</p>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

export default function ExtensionSections({
  target,
  name,
}: {
  target: "Reservation" | "Guest"
  name: string
}) {
  const property = getCurrentProperty()
  const sections = sectionsFor(useUiExtensions(property), target)
  if (!sections.length) return null
  return (
    <div className="space-y-4">
      {sections.map((s) => (
        <SectionCard key={`${property}:${s.key}:${name}`} ext={s} property={property} name={name} />
      ))}
    </div>
  )
}
