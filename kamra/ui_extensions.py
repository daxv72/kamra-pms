"""Screens other Frappe apps add to the Kamra SPA.

An app declares them in its hooks.py:

    kamra_ui_extensions = [{
        "key": "my-panel",            # unique; a panel lives at /kamra/x/<key>
        "kind": "panel",              # "panel" (own screen) or "section" (card on a record)
        "app": "front-desk",          # the Kamra app/module it belongs to
        "target": "Reservation",      # sections only: "Reservation" or "Guest"
        "label": "My panel",
        "icon": "ClipboardCheck",     # lucide icon name, optional
        "method": "my_app.api.my_panel",  # whitelisted; returns contract v1
        "perm": ["Reservation", "handle_stays"],  # [doctype, ptype] the user must hold
    }]

The SPA calls `method` with {property} for a panel and {property, name} for a
section, and renders the JSON it returns (contract v1, see
frontend/src/lib/extensions.ts). The SPA decides nothing about access: it shows
what get_ui_extensions returns, and `method` (and every action it offers)
authorizes the call itself, like any other endpoint.
"""

import frappe
from frappe import _

from kamra.authz import require_perm

KINDS = ("panel", "section")
TARGETS = ("Reservation", "Guest")


def _clean(entry) -> dict | None:
	"""A well-formed declaration, normalised; None when it can't be used."""
	if not isinstance(entry, dict):
		return None
	from kamra.api import ALL_MODULES

	key, kind, app = entry.get("key"), entry.get("kind"), entry.get("app")
	label, method, perm = entry.get("label"), entry.get("method"), entry.get("perm")
	if not (isinstance(key, str) and key and isinstance(label, str) and label):
		return None
	if kind not in KINDS or app not in ALL_MODULES:
		return None
	if not (isinstance(method, str) and method):
		return None
	if not (isinstance(perm, list | tuple) and len(perm) == 2 and all(isinstance(p, str) for p in perm)):
		return None
	target = entry.get("target")
	if kind == "section" and target not in TARGETS:
		return None
	icon = entry.get("icon")
	out = {
		"key": key,
		"kind": kind,
		"app": app,
		"label": label,
		"method": method,
		"perm": list(perm),
		"icon": icon if isinstance(icon, str) and icon else None,
	}
	if kind == "section":
		out["target"] = target
	return out


def _ignored(raw) -> None:
	frappe.log_error(title="kamra_ui_extensions: entry ignored", message=frappe.as_json(raw, indent=1))


@frappe.whitelist()
@require_perm("Property", "view_locale")
def get_ui_extensions(property: str) -> list[dict]:
	"""The panels and record sections installed apps declared
	(`kamra_ui_extensions` hook) that this user may see on this property:
	their app is enabled on the property and they hold the declared
	permission. Malformed declarations are logged and left out."""
	from kamra.api import ALL_MODULES

	# read here, not through api.enabled_modules: that endpoint has its own
	# permission, which not every role allowed here holds
	raw_modules = frappe.db.get_value("Property", property, "enabled_modules") or ""
	modules = {m.strip() for m in raw_modules.split(",") if m.strip()} or set(ALL_MODULES)
	seen, out = set(), []
	for raw in frappe.get_hooks("kamra_ui_extensions") or []:
		entry = _clean(raw)
		if entry is None or entry["key"] in seen:
			_ignored(raw)
			continue
		seen.add(entry["key"])
		if entry["app"] not in modules:
			continue
		doctype, ptype = entry.pop("perm")
		try:
			allowed = frappe.has_permission(doctype, ptype, ignore_share_permissions=True)
		except Exception:
			_ignored(raw)
			continue
		if not allowed:
			continue
		entry["label"] = _(entry["label"])
		out.append(entry)
	return out
