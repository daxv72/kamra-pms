"""The product's display name, logo and icon.

Internal identifiers (the `kamra` app, doctypes, routes, endpoints) never
change; only text and images a person sees do.

A site overrides with `kamra_product_name` / `kamra_product_logo` /
`kamra_product_icon` in site config. Otherwise an installed app may declare
the `kamra_product` hook (`{"name", "logo", "icon"}`); the last installed
app wins. With neither, the name stays "Kamra" and the logo stays the
built-in mark.
"""

import frappe

DEFAULT_PRODUCT_NAME = "Kamra"


def _clean(value) -> str:
	if value is None:
		return ""
	return str(value).strip()


def _hook_value(key: str) -> str:
	"""Last non-blank value for `key` from the `kamra_product` hook.

	Frappe merges a dict hook into `{key: [v1, v2, ...]}`. Tests may also
	patch a list of dicts, as `get_hooks` does for list hooks.
	"""
	hooked = frappe.get_hooks("kamra_product") or []
	if isinstance(hooked, dict):
		raw = hooked.get(key)
		if isinstance(raw, list | tuple):
			for value in reversed(raw):
				cleaned = _clean(value)
				if cleaned:
					return cleaned
			return ""
		return _clean(raw)
	last = ""
	for item in hooked:
		candidates = item if isinstance(item, list | tuple) else (item,)
		for sub in candidates:
			if isinstance(sub, dict):
				cleaned = _clean(sub.get(key))
				if cleaned:
					last = cleaned
	return last


def _conf(key: str) -> str:
	return _clean(frappe.conf.get(key))


def product_name() -> str:
	return _conf("kamra_product_name") or _hook_value("name") or DEFAULT_PRODUCT_NAME


def product_logo() -> str | None:
	return _conf("kamra_product_logo") or _hook_value("logo") or None


def product_icon() -> str | None:
	return _conf("kamra_product_icon") or _hook_value("icon") or _hook_value("logo") or None
