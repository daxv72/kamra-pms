/*  /x/:key - a panel another app declared (kamra_ui_extensions). The page
    asks the panel's method for its content with {property} and draws it. */

import { useCallback, useEffect, useState } from "react"
import { useOutletContext, useParams } from "react-router-dom"

import type { ShellContext } from "../AppShell"
import ExtensionView from "../components/ext/ExtensionView"
import { Card, CardContent } from "../components/ui/card"
import { call, getCurrentProperty, serverError } from "../lib/api"
import { type ExtPayload, useUiExtensions } from "../lib/extensions"
import { useT } from "../lib/i18n"

export default function ExtensionPanel() {
  const { t } = useT()
  const { key } = useParams()
  const { refreshKey } = useOutletContext<ShellContext>()
  const property = getCurrentProperty()
  const exts = useUiExtensions(property)
  const ext = exts?.find((e) => e.kind === "panel" && e.key === key)
  const [payload, setPayload] = useState<ExtPayload | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    if (!ext) return
    call<ExtPayload>(ext.method, { property })
      .then((p) => {
        setPayload(p)
        setError(null)
      })
      .catch((e) => setError(serverError(e)))
  }, [ext, property])

  useEffect(load, [load, refreshKey])

  if (exts && !ext)
    return <p className="py-10 text-center text-sm text-zinc-400">{t("This page is not available.")}</p>
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{payload?.title || ext?.label || ""}</h1>
      <Card>
        <CardContent>
          {error ? (
            <p role="alert" className="text-sm text-rose-700">{error}</p>
          ) : payload ? (
            <ExtensionView payload={payload} reload={load} />
          ) : (
            <p className="py-6 text-center text-sm text-zinc-400">{t("Loading…")}</p>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
