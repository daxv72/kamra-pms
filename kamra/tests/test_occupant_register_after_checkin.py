"""After check-in the desk can still correct a pack field on an occupant.
The row keeps its name, so the country pack's records stay attached."""

import unittest
from unittest.mock import patch

import frappe
from frappe.custom.doctype.custom_field.custom_field import create_custom_field

from kamra import api, localization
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

FIELD = "kamra_test_register_extra"
DECLARED = [
	{"fieldname": FIELD, "label": "Kamra test extra", "fieldtype": "Data",
	 "options": None, "required": False, "holder": False},
]


def _drop_fields():
	name = frappe.db.get_value("Custom Field", {"dt": "Stay Occupant", "fieldname": FIELD})
	if name:
		frappe.delete_doc("Custom Field", name, force=True, ignore_permissions=True)
	if frappe.db.has_column("Stay Occupant", FIELD):
		frappe.db.sql_ddl(f"ALTER TABLE `tabStay Occupant` DROP COLUMN `{FIELD}`")
	frappe.db.commit()  # nosemgrep: frappe-manual-commit -- DDL ends the transaction anyway
	frappe.clear_cache()


class TestOccupantRegisterAfterCheckin(AuditTestCase):
	properties = (PROP_A,)

	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		if frappe.db.exists("Custom Field", {"dt": "Stay Occupant", "fieldname": FIELD}) \
				or frappe.db.has_column("Stay Occupant", FIELD):
			raise unittest.SkipTest(f"Stay Occupant.{FIELD} already exists on this site; not touching it")
		cls.addClassCleanup(_drop_fields)
		create_custom_field("Stay Occupant", {
			"fieldname": FIELD, "label": "Kamra test extra",
			"fieldtype": "Data", "insert_after": "full_name"})
		frappe.db.commit()  # nosemgrep: frappe-manual-commit -- DDL ends the transaction anyway
		frappe.clear_cache()

	def setUp(self):
		super().setUp()
		self.at(TODAY, "kamra.folio", "kamra.business_date", "kamra.ledger")
		make_property(PROP_A, business_date=TODAY)
		rt = make_room_type(PROP_A, "STD", base_price=1000)
		room = make_room(PROP_A, rt, "101")
		self.res = make_reservation(PROP_A, rt, TODAY, d(1), room=room)
		pack = localization.pack_for(PROP_A)
		patcher = patch.object(pack, "OCCUPANT_FIELDS", DECLARED, create=True)
		patcher.start()
		self.addCleanup(patcher.stop)

	def test_extra_edit_after_checkin_keeps_the_row(self):
		saved = api.update_occupants(self.res.name, [
			{"full_name": "Mario Rossi", FIELD: "Portoferraio"}])["rows"][0]
		row = saved["row"]
		api.check_in(self.res.name, room=self.res.room)
		self.assertEqual(frappe.db.get_value("Reservation", self.res.name, "status"),
		                 "Checked In")

		out = api.update_occupants(self.res.name, [
			{"row": row, "full_name": "Mario Rossi", FIELD: "Livorno"}])["rows"][0]
		self.assertEqual(out["row"], row)
		self.assertEqual(frappe.db.get_value("Stay Occupant", row, FIELD), "Livorno")
		self.assertEqual(
			frappe.db.get_value("Stay Occupant", {"parent": self.res.name,
			                                      "full_name": "Mario Rossi"}, "name"),
			row)

		card = api.registration_card(self.res.name)
		shown = next(o for o in card["occupants"] if o["row"] == row)
		self.assertEqual(shown.get("extra", {}).get(FIELD), "Livorno")

	def test_drop_one_row_after_checkin_keeps_the_other_id(self):
		saved = api.update_occupants(self.res.name, [
			{"full_name": "Mario Rossi", FIELD: "Portoferraio"},
			{"full_name": "Lucia Bianchi", FIELD: "Livorno"}])["rows"]
		keep, drop = saved[0]["row"], saved[1]["row"]
		api.check_in(self.res.name, room=self.res.room)

		out = api.update_occupants(self.res.name, [
			{"row": keep, "full_name": "Mario Rossi", FIELD: "Portoferraio"}])["rows"]
		self.assertEqual([r["row"] for r in out], [keep])
		self.assertFalse(frappe.db.exists("Stay Occupant", drop))
		self.assertEqual(
			frappe.db.get_value("Stay Occupant", keep, "full_name"), "Mario Rossi")

	def test_omitted_times_kept_new_arrived_at_saved(self):
		saved = api.update_occupants(self.res.name, [
			{"full_name": "Mario Rossi", FIELD: "Portoferraio"}])["rows"][0]
		row = saved["row"]
		api.check_in(self.res.name, room=self.res.room)
		had_in = str(frappe.db.get_value("Stay Occupant", row, "arrived_at"))[:19]
		had_out = frappe.db.get_value("Stay Occupant", row, "left_at")
		self.assertTrue(had_in)

		api.update_occupants(self.res.name, [
			{"row": row, "full_name": "Mario Rossi", FIELD: "Portoferraio"}])
		self.assertEqual(
			str(frappe.db.get_value("Stay Occupant", row, "arrived_at"))[:19], had_in)
		self.assertEqual(frappe.db.get_value("Stay Occupant", row, "left_at"), had_out)

		fresh = f"{TODAY} 16:30:00"
		api.update_occupants(self.res.name, [
			{"row": row, "full_name": "Mario Rossi", FIELD: "Portoferraio",
			 "arrived_at": fresh}])
		self.assertEqual(
			str(frappe.db.get_value("Stay Occupant", row, "arrived_at"))[:19], fresh)
