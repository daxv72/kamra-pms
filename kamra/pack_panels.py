"""Settings pages a country pack owns, shown in Settings next to Kamra's own.

A pack can offer pages of its own (a tourist tax register, the connection to a national service, a
statutory report) without the core knowing the country: it implements the optional hooks documented in
kamra/localization/__init__.py (settings_panels, settings_panel, save_settings_panel,
run_settings_panel_action). These endpoints are the only way the SPA reaches them. They check the
Settings permission, the property's scope and the roles the panel names, pass on only what the page
declares, clean what the pack returns, and turn an unexpected failure into a plain message.

Passwords: a password field goes out as {"configured": bool}, never its value. A new password comes in
apart from the payload, in the `secret` argument (Frappe masks a request argument and a variable of that
name in its logs), and reaches the pack as a `Secret`: a str whose repr is masked, so a traceback with
variables never shows it. An empty one is dropped, so saving leaves the stored password as it was.
Not covered: Frappe's Recorder (System Console > Recorder), while it runs, stores every request's
form_dict as sent, `secret` included, in the cache. Keep the Recorder off in production.
"""

import json
import re
import traceback

import frappe
from frappe import _
from frappe.utils import getdate

from kamra import localization
from kamra.authz import ADMIN, assert_property_access, require_perm

GROUPS = ("country", "integrations")
FIELD_TYPES = ("text", "number", "check", "select", "date", "password", "textarea")
COLUMN_TYPES = ("text", "number", "check", "select", "date")
LEVELS = ("ok", "warn", "error")
KINDS = ("primary", "default")
_ID = re.compile(r"^[a-z0-9][a-z0-9-]{0,62}$")
_KEY = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,62}$")
MASK = "********"


class Secret(str):
	"""A password on its way to the pack: a plain str to use, masked when printed by repr."""

	__slots__ = ()

	def __repr__(self):
		return f"'{MASK}'"


# --- what the pack declares ---------------------------------------------------


def _text(v) -> str:
	return "" if v is None else str(v)


def declared(property: str) -> list[dict]:
	"""The panels the property's pack offers, well formed, with the roles that may open each (always
	the admins). [] for a pack without the hook, and nothing is read for it."""
	pack = localization.pack_for(property)
	if not localization.has_settings_panels(pack):
		return []
	raw = _pack_call(None, pack.settings_panels, property)
	out, seen = [], set()
	for p in raw if isinstance(raw, list | tuple) else []:
		if not isinstance(p, dict):
			continue
		pid, title = p.get("id"), p.get("title")
		if not (isinstance(pid, str) and _ID.match(pid) and title) or pid in seen:
			continue
		seen.add(pid)
		roles = p.get("roles")
		roles = [r for r in roles if isinstance(r, str)] if isinstance(roles, list | tuple) else []
		out.append(
			{
				"id": pid,
				"title": _text(title),
				"description": _text(p.get("description")),
				"group": p.get("group") if p.get("group") in GROUPS else "country",
				"roles": sorted(set(ADMIN) | set(roles)),
			}
		)
	return out


def _find(property: str, panel_id: str) -> dict:
	for p in declared(property):
		if p["id"] == panel_id:
			if not set(frappe.get_roles()) & set(p["roles"]):
				frappe.throw(_("Your role can't open {0}.").format(p["title"]), frappe.PermissionError)
			return p
	frappe.throw(_("Unknown settings page: {0}").format(panel_id), frappe.DoesNotExistError)


def _hook(name: str, property: str, meta: dict):
	fn = getattr(localization.pack_for(property), name, None)
	if not fn:
		frappe.throw(_("{0} can't do that here.").format(meta["title"]))
	return fn


# --- cleaning what goes out ---------------------------------------------------


def _options(raw) -> list[str]:
	return [_text(o) for o in raw] if isinstance(raw, list | tuple) else []


def _field(f) -> dict | None:
	if not isinstance(f, dict) or not (isinstance(f.get("key"), str) and _KEY.match(f["key"])):
		return None
	kind = f.get("type") if f.get("type") in FIELD_TYPES else "text"
	value = f.get("value")
	if kind == "password":
		configured = value.get("configured") if isinstance(value, dict) else value
		value = {"configured": bool(configured)}
	elif isinstance(value, dict | list | tuple):
		value = None
	return {
		"key": f["key"],
		"label": _text(f.get("label") or f["key"]),
		"type": kind,
		"value": value,
		"hint": _text(f.get("hint")),
		"options": _options(f.get("options")),
		"required": bool(f.get("required")),
		"read_only": bool(f.get("read_only")),
		"unit": _text(f.get("unit")),
	}


def _columns(raw) -> list[dict]:
	out = []
	for c in raw if isinstance(raw, list | tuple) else []:
		if not isinstance(c, dict) or not (isinstance(c.get("key"), str) and _KEY.match(c["key"])):
			continue
		if c.get("type") not in (None, *COLUMN_TYPES):
			continue  # a password column never leaves the server
		out.append(
			{
				"key": c["key"],
				"label": _text(c.get("label") or c["key"]),
				"type": c.get("type") or "text",
				"options": _options(c.get("options")),
				"required": bool(c.get("required")),
			}
		)
	return out


def _rows(raw, columns: list[dict]) -> list[dict]:
	keys = [c["key"] for c in columns]
	return [
		{k: (None if isinstance(r.get(k), dict | list | tuple) else r.get(k)) for k in keys}
		for r in (raw if isinstance(raw, list | tuple) else [])
		if isinstance(r, dict)
	]


def _result(raw) -> dict | None:
	if not isinstance(raw, dict):
		return None
	columns = _columns(raw.get("columns"))
	totals = raw.get("totals")
	return {
		"columns": columns,
		"rows": _rows(raw.get("rows"), columns),
		"totals": _rows([totals], columns)[0] if isinstance(totals, dict) else None,
		"filename": _text(raw.get("filename")),
	}


def clean_panel(raw, meta: dict) -> dict:
	"""The panel as the SPA may see it: only the contract's keys, passwords as {configured}."""
	raw = raw if isinstance(raw, dict) else {}
	status = raw.get("status") if isinstance(raw.get("status"), dict) else {}
	messages = status.get("messages")
	sections = []
	for sec in raw.get("sections") or []:
		if isinstance(sec, dict):
			fields = [f for f in map(_field, sec.get("fields") or []) if f]
			sections.append(
				{
					"title": _text(sec.get("title")),
					"description": _text(sec.get("description")),
					"fields": fields,
				}
			)
	tables = []
	for tab in raw.get("tables") or []:
		if isinstance(tab, dict) and isinstance(tab.get("key"), str) and _KEY.match(tab["key"]):
			columns = _columns(tab.get("columns"))
			tables.append(
				{
					"key": tab["key"],
					"label": _text(tab.get("label") or tab["key"]),
					"hint": _text(tab.get("hint")),
					"columns": columns,
					"rows": _rows(tab.get("rows"), columns),
				}
			)
	actions = []
	for a in raw.get("actions") or []:
		if isinstance(a, dict) and isinstance(a.get("id"), str) and _ID.match(a["id"]):
			actions.append(
				{
					"id": a["id"],
					"label": _text(a.get("label") or a["id"]),
					"kind": a.get("kind") if a.get("kind") in KINDS else "default",
					"confirm": _text(a.get("confirm")) or None,
					"needs_period": bool(a.get("needs_period")),
				}
			)
	return {
		"id": meta["id"],
		"title": _text(raw.get("title") or meta["title"]),
		"description": _text(raw.get("description") or meta["description"]),
		"status": {
			"level": status.get("level") if status.get("level") in LEVELS else "ok",
			"messages": [_text(m) for m in messages if m] if isinstance(messages, list | tuple) else [],
		},
		"sections": sections,
		"tables": tables,
		"actions": actions,
		"result": _result(raw.get("result")),
	}


# --- calling the pack -----------------------------------------------------------


def _fail(meta: dict | None, e: Exception):
	"""Log an unexpected failure in a pack without its message, its variables or the request (they can
	hold a password), and refuse with a plain message."""
	where = meta["id"] if meta else "settings_panels"
	frames = "".join(traceback.format_tb(e.__traceback__))
	form = getattr(frappe.local, "form_dict", None)
	try:
		frappe.local.form_dict = frappe._dict({"cmd": form.get("cmd")} if form else {})
		frappe.log_error(
			title=f"Settings panel {where} failed", message=f"{type(e).__name__} (message withheld)\n{frames}"
		)
	finally:
		frappe.local.form_dict = form
	title = meta["title"] if meta else _("Settings")
	msg = _("{0} couldn't finish. The error was logged for your administrator.").format(title)
	frappe.msgprint(msg, title=_("Error"), indicator="red")
	raise frappe.ValidationError(msg) from None


def _pack_call(meta: dict | None, fn, *args):
	"""Run a pack hook in a savepoint: its own refusals (ValidationError, PermissionError) come back
	as they are, anything else is rolled back, logged and refused plainly."""
	sp = f"pack_panel_{frappe.generate_hash(length=8)}"
	frappe.db.savepoint(sp)
	try:
		return fn(*args)
	except (frappe.ValidationError, frappe.PermissionError):
		frappe.db.rollback(save_point=sp)
		raise
	except Exception as e:
		frappe.db.rollback(save_point=sp)
		if meta is None:
			# the list of panels: a broken pack shows none rather than breaking Settings
			try:
				_fail(None, e)
			except frappe.ValidationError:
				frappe.clear_last_message()
			return []
		_fail(meta, e)


def _load(property: str, meta: dict) -> dict:
	raw = _pack_call(meta, _hook("settings_panel", property, meta), meta["id"], property)
	return clean_panel(raw, meta)


def _json(value, what: str) -> dict:
	if value in (None, ""):
		return {}
	if isinstance(value, str):
		try:
			value = json.loads(value)
		except ValueError:
			frappe.throw(_("{0} is not valid.").format(what))
	if not isinstance(value, dict):
		frappe.throw(_("{0} is not valid.").format(what))
	return value


# --- endpoints -----------------------------------------------------------------


@frappe.whitelist()
@require_perm("Property", "view_settings")
def pack_panels(property: str) -> list[dict]:
	"""The country pack's settings pages this user may open for the property: [{id, title,
	description, group}]. [] when the pack has none."""
	assert_property_access(property)
	roles = set(frappe.get_roles())
	return [
		{k: p[k] for k in ("id", "title", "description", "group")}
		for p in declared(property)
		if roles & set(p["roles"])
	]


@frappe.whitelist()
@require_perm("Property", "view_settings")
def pack_panel(property: str, panel_id: str) -> dict:
	"""One page with its current values (see the panel contract in kamra/localization)."""
	assert_property_access(property)
	return _load(property, _find(property, panel_id))


def _editable(panel: dict) -> tuple[dict, dict]:
	fields = {f["key"]: f for sec in panel["sections"] for f in sec["fields"]}
	return fields, {t["key"]: t for t in panel["tables"]}


def _clean_payload(panel: dict, payload: dict, secret: dict) -> tuple[dict, dict]:
	"""{fields, tables} holding only what the page lets this user change, and the labels changed."""
	fields, tables = _editable(panel)
	out = {"fields": {}, "tables": {}}
	for key, value in (payload.get("fields") or {}).items():
		spec = fields.get(key)
		if not spec or spec["read_only"] or spec["type"] == "password":
			frappe.throw(_("{0} isn't a setting on this page.").format(key))
		out["fields"][key] = value
	for key, value in secret.items():
		spec = fields.get(key)
		if not spec or spec["type"] != "password" or spec["read_only"]:
			frappe.throw(_("{0} isn't a setting on this page.").format(key))
		if value not in (None, ""):
			out["fields"][key] = Secret(value)
	for key, rows in (payload.get("tables") or {}).items():
		spec = tables.get(key)
		if not spec or not isinstance(rows, list):
			frappe.throw(_("{0} isn't a setting on this page.").format(key))
		out["tables"][key] = _rows(rows, spec["columns"])
	return out


def _changes(before: dict, after: dict, sent: dict) -> tuple[list[str], dict, dict]:
	"""Labels of what changed, and the before/after values of the fields that are not passwords."""
	fields_b, tables_b = _editable(before)
	fields_a, tables_a = _editable(after)
	labels, old, new = [], {}, {}
	for key, spec in fields_b.items():
		if spec["type"] == "password":
			if key in sent["fields"]:
				labels.append(spec["label"])
			continue
		now = fields_a.get(key, {}).get("value")
		if spec["value"] != now:
			labels.append(spec["label"])
			old[key], new[key] = spec["value"], now
	for key, spec in tables_b.items():
		now = tables_a.get(key, {}).get("rows")
		if spec["rows"] != now:
			labels.append(spec["label"])
			old[key], new[key] = spec["rows"], now
	return labels, old, new


@frappe.whitelist(methods=["POST"])
@require_perm("Property", "edit_settings")
def save_pack_panel(property: str, panel_id: str, payload=None, secret=None) -> dict:
	"""Save a page: `payload` {fields: {key: value}, tables: {key: [rows]}}, `secret` {key: password}
	for its password fields (empty keeps the stored one). The pack validates and stores; one Activity
	log row names what changed. Returns the page as it now is."""
	assert_property_access(property)
	meta = _find(property, panel_id)
	save = _hook("save_settings_panel", property, meta)
	before = _load(property, meta)
	clean = _clean_payload(before, _json(payload, _("The page")), _json(secret, _("The password")))
	after = clean_panel(_pack_call(meta, save, panel_id, property, clean), meta)
	labels, old, new = _changes(before, after, clean)
	if labels:
		from kamra.savings import log_action

		log_action(
			"settings_changed",
			"Property",
			property,
			property=property,
			rationale=f"{meta['title']} settings: {', '.join(labels)}",
			before_snapshot=old,
			after_snapshot=new,
		)
	return after


@frappe.whitelist(methods=["POST"])
@require_perm("Property", "edit_settings")
def run_pack_panel_action(property: str, panel_id: str, action: str, payload=None) -> dict:
	"""Run one of the page's actions (a check, a refresh, a report). `payload` carries {period: {from,
	to}} (both inclusive) when the action asks for one. Returns {level, message, panel?, result?}."""
	assert_property_access(property)
	meta = _find(property, panel_id)
	run = _hook("run_settings_panel_action", property, meta)
	raw_panel = _pack_call(meta, _hook("settings_panel", property, meta), panel_id, property)
	declared_actions = {a.get("id"): a for a in (raw_panel or {}).get("actions") or [] if isinstance(a, dict)}
	spec = next((a for a in clean_panel(raw_panel, meta)["actions"] if a["id"] == action), None)
	if not spec:
		frappe.throw(_("{0} has no action {1}.").format(meta["title"], action))
	body = _json(payload, _("The request"))
	clean: dict = {}
	if spec["needs_period"]:
		period = body.get("period") if isinstance(body.get("period"), dict) else {}
		try:
			start, end = getdate(period.get("from")), getdate(period.get("to"))
		except Exception:
			start = end = None
		if not (period.get("from") and period.get("to") and start and end):
			frappe.throw(_("Choose the first and the last day."))
		if end < start:
			frappe.throw(_("The last day is before the first."))
		clean["period"] = {"from": str(start), "to": str(end)}
	raw = _pack_call(meta, run, panel_id, property, action, clean)
	raw = raw if isinstance(raw, dict) else {}
	out = {
		"level": raw.get("level") if raw.get("level") in LEVELS else "ok",
		"message": _text(raw.get("message")),
	}
	if raw.get("panel") is not None:
		out["panel"] = clean_panel(raw["panel"], meta)
	result = _result(raw.get("result"))
	if result is not None:
		out["result"] = result
	if declared_actions.get(action, {}).get("log"):
		from kamra.savings import log_action

		log_action(
			"settings_action",
			"Property",
			property,
			property=property,
			rationale=f"{meta['title']}: {spec['label']} ({out['level']})",
		)
	return out
