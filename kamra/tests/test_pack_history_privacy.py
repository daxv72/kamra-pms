# Copyright (c) 2026, HeyKoala and contributors
# For license information, please see license.txt

"""The register fields a country pack adds (birth date and place, document,
exemption codes) stay out of the change history, like the core ones."""

from __future__ import annotations

import json
from types import SimpleNamespace
from unittest.mock import patch

import frappe

from kamra import localization, version_privacy
from kamra.tests.audit_fixtures import AuditTestCase

PACK = SimpleNamespace(OCCUPANT_FIELDS=[
	{"fieldname": "xx_birth_date", "fieldtype": "Date"},
	{"fieldname": "xx_exemption", "fieldtype": "Data", "holder": "stay"},
])


class PackHistoryPrivacyTestCase(AuditTestCase):
	properties = ()

	def setUp(self):
		super().setUp()
		real = localization.pack_for_country
		for p in (
			patch.object(frappe, "get_hooks", side_effect=self._hooks(frappe.get_hooks)),
			patch.object(localization, "pack_for_country",
			             side_effect=lambda c: PACK if c == "Xland" else real(c)),
		):
			p.start()
			self.addCleanup(p.stop)

	@staticmethod
	def _hooks(real):
		def hooks(hook=None, *args, **kwargs):
			out = real(hook, *args, **kwargs)
			return {**out, "Xland": ["xland.pack"]} if hook == "kamra_localization" else out
		return hooks

	def _scrub(self, data):
		return json.loads(version_privacy.scrub_version_data(json.dumps(data)))

	def test_a_changed_companion_row_hides_the_pack_values(self):
		out = self._scrub({"row_changed": [["occupants", 0, "row1", [
			["xx_birth_date", None, "1990-05-04"], ["full_name", "A", "B"]]]]})
		self.assertEqual(out["row_changed"][0][3],
		                 [["xx_birth_date", None, "[redacted]"], ["full_name", "A", "B"]])

	def test_added_rows_and_plain_changes_hide_them_too(self):
		out = self._scrub({
			"added": [["occupants", {"full_name": "A", "xx_birth_date": "1990-05-04", "xx_exemption": ""}]],
			"changed": [["xx_exemption", "", "DIS"], ["adults", 1, 2]],
		})
		self.assertEqual(out["added"][0][1],
		                 {"full_name": "A", "xx_birth_date": "[redacted]", "xx_exemption": ""})
		self.assertEqual(out["changed"], [["xx_exemption", "", "[redacted]"], ["adults", 1, 2]])

	def test_a_new_version_row_is_cleaned_before_it_is_stored(self):
		doc = SimpleNamespace(ref_doctype="Guest", data=json.dumps(
			{"changed": [["xx_birth_date", "1990-05-04", "1990-05-05"]]}))
		version_privacy.scrub_new_version(doc)
		self.assertEqual(json.loads(doc.data)["changed"], [["xx_birth_date", "[redacted]", "[redacted]"]])
