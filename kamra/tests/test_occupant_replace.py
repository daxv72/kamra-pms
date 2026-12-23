"""A pack field can replace a core guest field: the desk fills only the pack
field, and the server writes the core value from pack.core_value."""

import unittest
from unittest.mock import patch

import frappe
from frappe.custom.doctype.custom_field.custom_field import create_custom_field

from kamra import api, checkin, localization
from kamra.tests.audit_fixtures import (
	PROP_A,
	AuditTestCase,
	make_property,
	make_reservation,
	make_room,
	make_room_type,
)

DOC = "kamra_test_doc_type"
NAT = "kamra_test_citizenship"
FIRST = "kamra_test_first_name"
LAST = "kamra_test_last_name"
MAP = {"PASS": "Passport", "ID": "Passport", "HOME": "Indian", "AWAY": "French"}


def _core_value(fieldname, value):
	if fieldname in (FIRST, LAST):
		return (value or "").strip() or None
	return MAP.get(value)


WITH_REPLACE = [
	{"fieldname": DOC, "label": "Doc", "fieldtype": "Data", "required": False,
	 "holder": True, "replaces": "id_type"},
	{"fieldname": NAT, "label": "Cit", "fieldtype": "Data", "required": False,
	 "holder": True, "replaces": "nationality"},
]
WITHOUT_REPLACE = [
	{"fieldname": DOC, "label": "Doc", "fieldtype": "Data", "required": False,
	 "holder": True},
]
WITH_NAME = [
	{"fieldname": FIRST, "label": "First", "fieldtype": "Data", "required": False,
	 "holder": False, "replaces": "full_name", "replaces_part": "first"},
	{"fieldname": LAST, "label": "Last", "fieldtype": "Data", "required": False,
	 "holder": False, "replaces": "full_name", "replaces_part": "last"},
]


def _drop_fields():
	for dt in ("Stay Occupant", "Guest"):
		for field in (DOC, NAT):
			name = frappe.db.get_value("Custom Field", {"dt": dt, "fieldname": field})
			if name:
				frappe.delete_doc("Custom Field", name, force=True, ignore_permissions=True)
			if frappe.db.has_column(dt, field):
				frappe.db.sql_ddl(f"ALTER TABLE `tab{dt}` DROP COLUMN `{field}`")
	for field in (FIRST, LAST):
		name = frappe.db.get_value("Custom Field", {"dt": "Stay Occupant", "fieldname": field})
		if name:
			frappe.delete_doc("Custom Field", name, force=True, ignore_permissions=True)
		if frappe.db.has_column("Stay Occupant", field):
			frappe.db.sql_ddl(f"ALTER TABLE `tabStay Occupant` DROP COLUMN `{field}`")
	frappe.db.commit()  # nosemgrep: frappe-manual-commit -- DDL ends the transaction anyway
	frappe.clear_cache()


class TestOccupantReplace(AuditTestCase):
	properties = (PROP_A,)

	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		for dt in ("Stay Occupant", "Guest"):
			for field in (DOC, NAT):
				if frappe.db.exists("Custom Field", {"dt": dt, "fieldname": field}) \
						or frappe.db.has_column(dt, field):
					raise unittest.SkipTest(f"{dt}.{field} already exists on this site; not touching it")
		for field in (FIRST, LAST):
			if frappe.db.exists("Custom Field", {"dt": "Stay Occupant", "fieldname": field}) \
					or frappe.db.has_column("Stay Occupant", field):
				raise unittest.SkipTest(f"Stay Occupant.{field} already exists on this site; not touching it")
		cls.addClassCleanup(_drop_fields)
		for dt in ("Stay Occupant", "Guest"):
			for field, label in ((DOC, "Doc"), (NAT, "Cit")):
				create_custom_field(dt, {
					"fieldname": field, "label": label, "fieldtype": "Data",
					"insert_after": "id_type" if dt == "Stay Occupant" else "nationality",
				})
		for field, label in ((FIRST, "First"), (LAST, "Last")):
			create_custom_field("Stay Occupant", {
				"fieldname": field, "label": label, "fieldtype": "Data",
				"insert_after": "full_name",
			})
		frappe.db.commit()  # nosemgrep: frappe-manual-commit -- DDL ends the transaction anyway
		frappe.clear_cache()

	def setUp(self):
		super().setUp()
		make_property(PROP_A)
		rt = make_room_type(PROP_A, "STD", base_price=1000)
		make_room(PROP_A, rt, "101")
		self.res = make_reservation(PROP_A, rt, "2026-12-23", "2026-12-24")
		self.pack = localization.pack_for(PROP_A)

	def _patch(self, fields, core_value=_core_value):
		p1 = patch.object(self.pack, "OCCUPANT_FIELDS", fields, create=True)
		p1.start()
		self.addCleanup(p1.stop)
		if core_value:
			p2 = patch.object(self.pack, "core_value", core_value, create=True)
			p2.start()
			self.addCleanup(p2.stop)

	def test_replaces_writes_core_and_ignores_client(self):
		self._patch(WITH_REPLACE)
		rows = api.update_occupants(self.res.name, [{
			"full_name": "Mario Rossi", "id_type": "Other", "nationality": "Spanish",
			DOC: "PASS", NAT: "HOME",
		}])["rows"]
		saved = frappe.db.get_value("Stay Occupant", rows[0]["row"],
		                            ["id_type", "nationality"], as_dict=True)
		self.assertEqual(saved.id_type, "Passport")
		self.assertEqual(saved.nationality, "Indian")

	def test_without_replaces_keeps_client_core(self):
		self._patch(WITHOUT_REPLACE)
		rows = api.update_occupants(self.res.name, [{
			"full_name": "Mario Rossi", "id_type": "Passport", DOC: "PASS",
		}])["rows"]
		self.assertEqual(frappe.db.get_value("Stay Occupant", rows[0]["row"], "id_type"),
		                 "Passport")

	def test_unknown_replaces_refused(self):
		bad = [{**WITH_REPLACE[0], "replaces": "phone"}]
		self._patch(bad, core_value=None)
		with self.assertRaises(frappe.ValidationError):
			localization.occupant_fields(self.pack)

	def test_holder_save_derives_core(self):
		self._patch(WITH_REPLACE)
		checkin.save_guest_details(self.res.name, id_type="Other", nationality="Spanish",
		                           extra={DOC: "ID", NAT: "AWAY"})
		guest = frappe.db.get_value("Guest", self.res.guest,
		                            ["id_type", "nationality"], as_dict=True)
		self.assertEqual(guest.id_type, "Passport")
		self.assertEqual(guest.nationality, "French")

	def test_locale_exposes_replaced_fields(self):
		self._patch(WITH_REPLACE)
		self.assertEqual(api.property_locale(PROP_A)["replaced_fields"],
		                 {"id_type": DOC, "nationality": NAT})
		self._patch(WITHOUT_REPLACE)
		self.assertEqual(api.property_locale(PROP_A).get("replaced_fields") or {}, {})

	def test_name_parts_compose_full_name_and_ignore_client(self):
		self._patch(WITH_NAME)
		rows = api.update_occupants(self.res.name, [{
			"full_name": "Wrong Name", FIRST: "Mattia", LAST: "Vernelli",
		}])["rows"]
		self.assertEqual(
			frappe.db.get_value("Stay Occupant", rows[0]["row"], "full_name"),
			"Mattia Vernelli")

	def test_name_parts_save_without_client_full_name(self):
		self._patch(WITH_NAME)
		rows = api.update_occupants(self.res.name, [{
			FIRST: "Mattia", LAST: "Vernelli",
		}])["rows"]
		self.assertEqual(len(rows), 1)
		self.assertEqual(
			frappe.db.get_value("Stay Occupant", rows[0]["row"], "full_name"),
			"Mattia Vernelli")

	def test_without_name_replace_keeps_client_full_name(self):
		self._patch(WITHOUT_REPLACE)
		rows = api.update_occupants(self.res.name, [{
			"full_name": "Mario Rossi", FIRST: "Mattia", LAST: "Vernelli",
		}])["rows"]
		self.assertEqual(
			frappe.db.get_value("Stay Occupant", rows[0]["row"], "full_name"),
			"Mario Rossi")

	def test_full_name_replace_needs_both_parts(self):
		self._patch([{**WITH_NAME[0]}], core_value=None)
		with self.assertRaises(frappe.ValidationError):
			localization.occupant_fields(self.pack)

	def test_full_name_replace_needs_replaces_part(self):
		bad = [{k: v for k, v in f.items() if k != "replaces_part"} for f in WITH_NAME]
		self._patch(bad, core_value=None)
		with self.assertRaises(frappe.ValidationError):
			localization.occupant_fields(self.pack)

	def test_locale_exposes_full_name_replace(self):
		self._patch(WITH_NAME)
		self.assertEqual(api.property_locale(PROP_A)["replaced_fields"]["full_name"], FIRST)

	def test_existing_row_with_only_full_name_is_kept(self):
		self._patch(WITHOUT_REPLACE)
		rows = api.update_occupants(self.res.name, [{
			"full_name": "Mario Rossi",
		}])["rows"]
		row_id = rows[0]["row"]
		self._patch(WITH_NAME)
		kept = api.update_occupants(self.res.name, [{
			"row": row_id, "full_name": "Mario Rossi", FIRST: "", LAST: "",
		}])["rows"]
		self.assertEqual(len(kept), 1)
		self.assertEqual(kept[0]["row"], row_id)
		self.assertEqual(
			frappe.db.get_value("Stay Occupant", row_id, "full_name"),
			"Mario Rossi")
