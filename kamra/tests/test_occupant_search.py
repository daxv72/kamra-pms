"""A pack field with a search function shows a searchable menu even when its
type is Data (a code, not a Link). A field without search is still refused."""

from unittest.mock import patch

import frappe

from kamra import api, localization
from kamra.tests.audit_fixtures import (
	PROP_A,
	AuditTestCase,
	make_property,
)

CODE = "kamra_test_code_field"
NOTE = "kamra_test_note_field"
SEEN = {}


def search_codes(txt, context, limit):
	SEEN["txt"] = txt
	SEEN["context"] = dict(context or {})
	SEEN["limit"] = limit
	rows = [
		{"value": "MN", "label": "MN - Minori"},
		{"value": "RES", "label": "RES - Residenti"},
	]
	q = (txt or "").casefold()
	return [r for r in rows if not q or q in r["value"].casefold() or q in r["label"].casefold()][:limit]


DECLARED = [
	{
		"fieldname": CODE,
		"label": "Code",
		"fieldtype": "Data",
		"required": False,
		"holder": False,
		"search": "kamra.tests.test_occupant_search.search_codes",
	},
	{"fieldname": NOTE, "label": "Note", "fieldtype": "Data", "required": False, "holder": False},
]


class TestOccupantSearch(AuditTestCase):
	properties = (PROP_A,)

	def setUp(self):
		super().setUp()
		make_property(PROP_A)
		pack = localization.pack_for(PROP_A)
		patcher = patch.object(pack, "OCCUPANT_FIELDS", DECLARED, create=True)
		patcher.start()
		self.addCleanup(patcher.stop)
		SEEN.clear()

	def test_data_field_with_search_returns_suggestions(self):
		found = api.search_occupant_field(PROP_A, CODE, "min")
		self.assertEqual(found, [{"value": "MN", "label": "MN - Minori"}])
		self.assertEqual(SEEN.get("txt"), "min")
		self.assertEqual(SEEN.get("limit"), 20)
		self.assertEqual(SEEN.get("context", {}).get("property"), PROP_A)

	def test_data_field_without_search_is_refused(self):
		with self.assertRaises(frappe.ValidationError) as err:
			api.search_occupant_field(PROP_A, NOTE, "x")
		self.assertIn("no search", str(err.exception).lower())

	def test_unknown_field_is_refused(self):
		with self.assertRaises(frappe.ValidationError):
			api.search_occupant_field(PROP_A, "nope", "x")
