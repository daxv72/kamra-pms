"""The product name is configurable per site (`kamra_product_name`) and
defaults to Kamra, so an unconfigured site reads exactly as before."""

import unittest
from unittest.mock import patch

import frappe

from kamra import branding, languages, public_api


class TestBranding(unittest.TestCase):
	def test_default_is_kamra(self):
		with patch.dict(frappe.conf, {"kamra_product_name": None}):
			self.assertEqual(branding.product_name(), "Kamra")

	def test_blank_falls_back_to_kamra(self):
		with patch.dict(frappe.conf, {"kamra_product_name": "   "}):
			self.assertEqual(branding.product_name(), "Kamra")

	def test_configured_name(self):
		with patch.dict(frappe.conf, {"kamra_product_name": "  Ospiro "}):
			self.assertEqual(branding.product_name(), "Ospiro")

	def test_site_info_exposes_it(self):
		with patch.dict(frappe.conf, {"kamra_product_name": "Ospiro"}):
			self.assertEqual(public_api.site_info()["product_name"], "Ospiro")

	def test_site_info_default(self):
		with patch.dict(frappe.conf, {"kamra_product_name": None}):
			self.assertEqual(public_api.site_info()["product_name"], "Kamra")

	def test_mcp_title(self):
		from kamra import mcp_http

		with patch.dict(frappe.conf, {"kamra_product_name": None}):
			self.assertEqual(mcp_http.server_title(), "Kamra PMS")
		with patch.dict(frappe.conf, {"kamra_product_name": "Ospiro"}):
			self.assertEqual(mcp_http.server_title(), "Ospiro")

	def test_spa_default_title(self):
		from kamra.www.kamra import _with_default_title

		html = "<head><title>Kamra PMS</title></head>"
		with patch.dict(frappe.conf, {"kamra_product_name": None}):
			self.assertEqual(_with_default_title(html), html)
		with patch.dict(frappe.conf, {"kamra_product_name": "Ospiro"}):
			self.assertEqual(_with_default_title(html), "<head><title>Ospiro</title></head>")

	def test_translated_string_uses_name(self):
		from kamra import languages

		with patch.dict(frappe.conf, {"kamra_product_name": "Ospiro"}):
			with self.assertRaises(frappe.ValidationError) as ctx:
				languages.assert_enabled_language("zz-nope")
			self.assertIn("Ospiro", str(ctx.exception))

	def test_existing_translation_survives_default_name(self):
		old_lang = frappe.local.lang
		try:
			frappe.local.lang = "es"
			frappe.local.lang_full_dict = None
			with patch.dict(frappe.conf, {"kamra_product_name": None}):
				with self.assertRaises(frappe.ValidationError) as ctx:
					languages.assert_enabled_language("zz-nope")
			self.assertIn("idioma de Kamra", str(ctx.exception))
		finally:
			frappe.local.lang = old_lang
			frappe.local.lang_full_dict = None
