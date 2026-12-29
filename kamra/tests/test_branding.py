"""The product name is configurable per site (`kamra_product_name`) and
defaults to Kamra, so an unconfigured site reads exactly as before.
An installed app may also declare the `kamra_product` hook."""

import unittest
from unittest.mock import patch

import frappe

from kamra import branding, languages, public_api

_NO_HOOK = []
_SITE_BRAND = {
	"kamra_product_name": None,
	"kamra_product_logo": None,
	"kamra_product_icon": None,
}


def _patch_hooks(value):
	real = frappe.get_hooks

	def fake(hook=None, *args, **kwargs):
		if hook == "kamra_product":
			return value
		return real(hook, *args, **kwargs)

	return patch.object(frappe, "get_hooks", side_effect=fake)


class TestBranding(unittest.TestCase):
	def test_default_is_kamra(self):
		with _patch_hooks(_NO_HOOK), patch.dict(frappe.conf, _SITE_BRAND):
			self.assertEqual(branding.product_name(), "Kamra")
			self.assertIsNone(branding.product_logo())
			self.assertIsNone(branding.product_icon())

	def test_blank_falls_back_to_kamra(self):
		with _patch_hooks(_NO_HOOK), patch.dict(frappe.conf, {"kamra_product_name": "   "}):
			self.assertEqual(branding.product_name(), "Kamra")

	def test_configured_name(self):
		with _patch_hooks(_NO_HOOK), patch.dict(frappe.conf, {"kamra_product_name": "  Ospiro "}):
			self.assertEqual(branding.product_name(), "Ospiro")

	def test_hook_name_and_logo(self):
		hook = [{"name": "AethaliaPMS", "logo": "/assets/app/mark.svg", "icon": "/assets/app/icon.svg"}]
		with _patch_hooks(hook), patch.dict(frappe.conf, _SITE_BRAND):
			self.assertEqual(branding.product_name(), "AethaliaPMS")
			self.assertEqual(branding.product_logo(), "/assets/app/mark.svg")
			self.assertEqual(branding.product_icon(), "/assets/app/icon.svg")

	def test_last_hook_wins(self):
		hook = [
			{"name": "First", "logo": "/first.svg"},
			{"name": "Last", "logo": "/last.svg"},
		]
		with _patch_hooks(hook), patch.dict(frappe.conf, _SITE_BRAND):
			self.assertEqual(branding.product_name(), "Last")
			self.assertEqual(branding.product_logo(), "/last.svg")
			self.assertEqual(branding.product_icon(), "/last.svg")

	def test_frappe_dict_hook(self):
		hook = {"name": ["AethaliaPMS"], "logo": ["/assets/app/mark.svg"]}
		with _patch_hooks(hook), patch.dict(frappe.conf, _SITE_BRAND):
			self.assertEqual(branding.product_name(), "AethaliaPMS")
			self.assertEqual(branding.product_logo(), "/assets/app/mark.svg")
			self.assertEqual(branding.product_icon(), "/assets/app/mark.svg")

	def test_config_wins_over_hook(self):
		hook = [{"name": "AethaliaPMS", "logo": "/hook.svg", "icon": "/hook-icon.svg"}]
		conf = {
			"kamra_product_name": "Ospiro",
			"kamra_product_logo": "/site.svg",
			"kamra_product_icon": "/site-icon.svg",
		}
		with _patch_hooks(hook), patch.dict(frappe.conf, conf):
			self.assertEqual(branding.product_name(), "Ospiro")
			self.assertEqual(branding.product_logo(), "/site.svg")
			self.assertEqual(branding.product_icon(), "/site-icon.svg")

	def test_site_info_exposes_it(self):
		with _patch_hooks(_NO_HOOK), patch.dict(frappe.conf, {"kamra_product_name": "Ospiro"}):
			info = public_api.site_info()
			self.assertEqual(info["product_name"], "Ospiro")
			self.assertIsNone(info["product_logo"])
			self.assertIsNone(info["product_icon"])

	def test_site_info_from_hook(self):
		hook = [{"name": "AethaliaPMS", "logo": "/assets/app/mark.svg"}]
		with _patch_hooks(hook), patch.dict(frappe.conf, _SITE_BRAND):
			info = public_api.site_info()
			self.assertEqual(info["product_name"], "AethaliaPMS")
			self.assertEqual(info["product_logo"], "/assets/app/mark.svg")
			self.assertEqual(info["product_icon"], "/assets/app/mark.svg")

	def test_site_info_default(self):
		with _patch_hooks(_NO_HOOK), patch.dict(frappe.conf, _SITE_BRAND):
			info = public_api.site_info()
			self.assertEqual(info["product_name"], "Kamra")
			self.assertIsNone(info["product_logo"])
			self.assertIsNone(info["product_icon"])

	def test_mcp_title(self):
		from kamra import mcp_http

		with _patch_hooks(_NO_HOOK), patch.dict(frappe.conf, {"kamra_product_name": None}):
			self.assertEqual(mcp_http.server_title(), "Kamra PMS")
		with _patch_hooks(_NO_HOOK), patch.dict(frappe.conf, {"kamra_product_name": "Ospiro"}):
			self.assertEqual(mcp_http.server_title(), "Ospiro")

	def test_spa_default_title(self):
		from kamra.www.kamra import _with_default_title

		html = "<head><title>Kamra PMS</title></head>"
		with _patch_hooks(_NO_HOOK), patch.dict(frappe.conf, {"kamra_product_name": None}):
			self.assertEqual(_with_default_title(html), html)
		with _patch_hooks(_NO_HOOK), patch.dict(frappe.conf, {"kamra_product_name": "Ospiro"}):
			self.assertEqual(_with_default_title(html), "<head><title>Ospiro</title></head>")
		meta = (
			'<head><meta name="description" content="Kamra - open-source" /><title>Kamra PMS</title></head>'
		)
		with _patch_hooks(_NO_HOOK), patch.dict(frappe.conf, {"kamra_product_name": "Ospiro"}):
			out = _with_default_title(meta)
			self.assertIn('content="Ospiro - hotel PMS based on Kamra PMS"', out)

	def test_translated_string_uses_name(self):
		from kamra import languages

		with _patch_hooks(_NO_HOOK), patch.dict(frappe.conf, {"kamra_product_name": "Ospiro"}):
			with self.assertRaises(frappe.ValidationError) as ctx:
				languages.assert_enabled_language("zz-nope")
			self.assertIn("Ospiro", str(ctx.exception))

	def test_existing_translation_survives_default_name(self):
		old_lang = frappe.local.lang
		try:
			frappe.local.lang = "es"
			frappe.local.lang_full_dict = None
			with _patch_hooks(_NO_HOOK), patch.dict(frappe.conf, {"kamra_product_name": None}):
				with self.assertRaises(frappe.ValidationError) as ctx:
					languages.assert_enabled_language("zz-nope")
			self.assertIn("idioma de Kamra", str(ctx.exception))
		finally:
			frappe.local.lang = old_lang
			frappe.local.lang_full_dict = None
