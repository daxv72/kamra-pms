# Copyright (c) 2026, HeyKoala and contributors
# For license information, please see license.txt

"""The /kamra page serves the SPA shell only under its router basename.

Website Settings.home_page = "kamra" also renders this page at "/", where the
React router (basename /kamra) matches nothing and the screen stays blank, so
the bare address redirects: staff to the desk, guests to sign-in or booking."""

import unittest
from types import SimpleNamespace
from unittest.mock import patch

import frappe

from kamra.www import kamra as page


def _render(path):
	context = frappe._dict()
	with (
		patch.object(frappe, "request", SimpleNamespace(path=path, query_string=b"")),
		patch.object(page, "session_csrf_token", return_value="tok"),
	):
		page.get_context(context)
	return context


class TestKamraPage(unittest.TestCase):
	def test_root_redirects_to_spa(self):
		frappe.local.flags.redirect_location = None
		with self.assertRaises(frappe.Redirect):
			_render("/")
		self.assertEqual(frappe.local.flags.redirect_location, "/kamra")

	def test_spa_routes_render_the_shell(self):
		for path in ("/kamra", "/kamra/setup"):
			context = _render(path)
			self.assertIn('window.csrf_token = "tok"', context.spa_html or "")

	def test_booking_page_never_carries_the_token(self):
		self.assertNotIn("csrf_token", _render("/kamra/book/x").spa_html or "")

	def test_a_renamed_product_titles_the_shell(self):
		with patch.object(page, "product_name", return_value="Nome Hotel"):
			self.assertIn("<title>Nome Hotel</title>", _render("/kamra").spa_html)
