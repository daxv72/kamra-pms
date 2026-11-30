"""A country pack can declare extra occupant fields. They are stored only when
the site has installed them, and a client that does not know them (old SPA,
MCP agent) never wipes what is already stored."""

import unittest
from unittest.mock import patch

import frappe
from frappe.custom.doctype.custom_field.custom_field import create_custom_field

from kamra import api, checkin, localization
from kamra.tests.audit_fixtures import (
	PROP_A,
	TODAY,
	AuditTestCase,
	d,
	make_property,
	make_reservation,
	make_room,
	make_room_type,
)

FIELD = "kamra_test_extra_field"
DECLARED = [
	{"fieldname": FIELD, "label": "Kamra test extra", "fieldtype": "Data",
	 "options": None, "required": True, "holder": True},
	{"fieldname": "not_installed", "label": "X", "fieldtype": "Data",
	 "options": None, "required": True, "holder": False},
]


def _drop_fields():
	for dt in ("Stay Occupant", "Guest"):
		name = frappe.db.get_value("Custom Field", {"dt": dt, "fieldname": FIELD})
		if name:
			frappe.delete_doc("Custom Field", name, force=True, ignore_permissions=True)
		# deleting the Custom Field leaves its column behind
		if frappe.db.has_column(dt, FIELD):
			frappe.db.sql_ddl(f"ALTER TABLE `tab{dt}` DROP COLUMN `{FIELD}`")
	frappe.db.commit()  # nosemgrep: frappe-manual-commit -- DDL ends the transaction anyway
	frappe.clear_cache()


class TestOccupantFields(AuditTestCase):
	properties = (PROP_A,)

	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		# never adopt (or later drop) a field the site already has
		for dt in ("Stay Occupant", "Guest"):
			if frappe.db.exists("Custom Field", {"dt": dt, "fieldname": FIELD}) \
					or frappe.db.has_column(dt, FIELD):
				raise unittest.SkipTest(f"{dt}.{FIELD} already exists on this site; not touching it")
		# registered first so the fields go even if the setup below fails
		cls.addClassCleanup(_drop_fields)
		for dt in ("Stay Occupant", "Guest"):
			create_custom_field(dt, {"fieldname": FIELD, "label": "Kamra test extra",
			                         "fieldtype": "Data", "insert_after": "full_name"
			                         if dt == "Stay Occupant" else "last_name"})
		frappe.db.commit()  # nosemgrep: frappe-manual-commit -- DDL ends the transaction anyway
		frappe.clear_cache()

	def setUp(self):
		super().setUp()
		self.at(TODAY, "kamra.folio", "kamra.business_date", "kamra.ledger")
		make_property(PROP_A, business_date=TODAY)
		rt = make_room_type(PROP_A, "STD", base_price=1000)
		make_room(PROP_A, rt, "101")
		self.res = make_reservation(PROP_A, rt, TODAY, d(1))
		pack = localization.pack_for(PROP_A)
		patcher = patch.object(pack, "OCCUPANT_FIELDS", DECLARED, create=True)
		patcher.start()
		self.addCleanup(patcher.stop)
		self.pack = pack

	def _save(self, rows):
		return api.update_occupants(self.res.name, rows)["rows"]

	def test_extra_field_saved(self):
		rows = self._save([{"full_name": "Mario Rossi", FIELD: "Portoferraio"}])
		self.assertEqual(frappe.db.get_value("Stay Occupant", rows[0]["row"], FIELD),
		                 "Portoferraio")

	def test_kept_when_client_omits_it(self):
		rows = self._save([{"full_name": "Mario Rossi", FIELD: "Portoferraio"}])
		# an old client sends the row back without the extra key
		rows = self._save([{"row": rows[0]["row"], "full_name": "Mario Rossi", "age": 40}])
		self.assertEqual(frappe.db.get_value("Stay Occupant", rows[0]["row"], FIELD),
		                 "Portoferraio")

	def test_kept_when_rows_have_no_ids(self):
		self._save([{"full_name": "Mario Rossi", FIELD: "Portoferraio"}])
		rows = self._save([{"full_name": "Mario Rossi"}])
		self.assertEqual(frappe.db.get_value("Stay Occupant", rows[0]["row"], FIELD),
		                 "Portoferraio")

	def test_holder_extra_validation(self):
		long = "x" * 300
		checkin.save_guest_details(self.res.name, extra={FIELD: long})
		self.assertEqual(len(frappe.db.get_value("Guest", self.res.guest, FIELD)), 140)
		checkin.save_guest_details(self.res.name, extra={FIELD: ""})
		self.assertFalse(frappe.db.get_value("Guest", self.res.guest, FIELD))
		sel = [{**DECLARED[0], "fieldtype": "Select", "options": ["A", "B"]}]
		with patch.object(self.pack, "OCCUPANT_FIELDS", sel, create=True):
			checkin.save_guest_details(self.res.name, extra={FIELD: "A"})
			with self.assertRaises(frappe.ValidationError):
				checkin.save_guest_details(self.res.name, extra={FIELD: "C"})
		date = [{**DECLARED[0], "fieldtype": "Date"}]
		with patch.object(self.pack, "OCCUPANT_FIELDS", date, create=True), \
				self.assertRaises(Exception):
			checkin.save_guest_details(self.res.name, extra={FIELD: "not a date"})

	def test_uninstalled_field_ignored(self):
		names = [f["fieldname"] for f in
		         localization.installed_occupant_fields(self.pack, "Stay Occupant")]
		self.assertNotIn("not_installed", names)
		rows = self._save([{"full_name": "Mario Rossi", "not_installed": "x"}])
		self.assertEqual(len(rows), 1)

	def test_holder_extra_on_guest(self):
		checkin.save_guest_details(self.res.name,
		                           extra={FIELD: "Livorno", "not_installed": "x", "bogus": "y"})
		self.assertEqual(frappe.db.get_value("Guest", self.res.guest, FIELD), "Livorno")
		# HTTP clients send JSON strings
		checkin.save_guest_details(self.res.name, extra='{"kamra_test_extra_field": "Pisa"}')
		self.assertEqual(frappe.db.get_value("Guest", self.res.guest, FIELD), "Pisa")

	def test_locale_lists_installed_only(self):
		loc = api.property_locale(PROP_A)
		self.assertEqual([f["fieldname"] for f in loc["occupant_fields"]], [FIELD])
