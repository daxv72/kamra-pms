"""The booking holder is already the first person on the register.
An occupant row that is clearly the same person (same name and same ID,
or same name and same birth date) is refused. Same name alone is allowed:
families share names."""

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
	make_guest,
	make_property,
	make_reservation,
	make_room,
	make_room_type,
)

BIRTH = "kamra_test_birth_date"
WITH_BIRTH = [
	{
		"fieldname": BIRTH,
		"label": "Born",
		"fieldtype": "Date",
		"options": None,
		"required": False,
		"holder": False,
		"from_core": "date_of_birth",
	},
]


def _drop_birth_field():
	name = frappe.db.get_value("Custom Field", {"dt": "Stay Occupant", "fieldname": BIRTH})
	if name:
		frappe.delete_doc("Custom Field", name, force=True, ignore_permissions=True)
	if frappe.db.has_column("Stay Occupant", BIRTH):
		frappe.db.sql_ddl(f"ALTER TABLE `tabStay Occupant` DROP COLUMN `{BIRTH}`")
	frappe.db.commit()  # nosemgrep: frappe-manual-commit -- DDL ends the transaction anyway
	frappe.clear_cache()


class TestOccupantHolderDuplicate(AuditTestCase):
	properties = (PROP_A,)

	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		if frappe.db.exists(
			"Custom Field", {"dt": "Stay Occupant", "fieldname": BIRTH}
		) or frappe.db.has_column("Stay Occupant", BIRTH):
			raise unittest.SkipTest(f"Stay Occupant.{BIRTH} already exists on this site; not touching it")
		cls.addClassCleanup(_drop_birth_field)
		create_custom_field(
			"Stay Occupant",
			{
				"fieldname": BIRTH,
				"label": "Born",
				"fieldtype": "Date",
				"insert_after": "age",
			},
		)
		frappe.db.commit()  # nosemgrep: frappe-manual-commit -- DDL ends the transaction anyway
		frappe.clear_cache()

	def setUp(self):
		super().setUp()
		self.at(TODAY, "kamra.folio", "kamra.business_date", "kamra.ledger")
		make_property(PROP_A, business_date=TODAY)
		rt = make_room_type(PROP_A, "STD", base_price=1000)
		make_room(PROP_A, rt, "101")
		guest = make_guest("Mario", last_name="Rossi", id_number="CA1234567",
		                   date_of_birth="1980-05-01")
		self.res = make_reservation(PROP_A, rt, TODAY, d(1), guest=guest)
		self.holder = frappe.db.get_value("Guest", guest, "full_name")
		self.pack = localization.pack_for(PROP_A)

	def test_same_name_and_document_refused(self):
		with self.assertRaises(frappe.ValidationError):
			api.update_occupants(self.res.name, [{
				"full_name": self.holder, "id_number": "CA1234567"}])

	def test_same_name_only_allowed(self):
		rows = api.update_occupants(self.res.name, [{
			"full_name": self.holder, "id_number": "ZZ999"}])["rows"]
		self.assertEqual(len(rows), 1)
		self.assertEqual(rows[0]["full_name"], self.holder)

	def test_different_occupant_allowed(self):
		rows = api.update_occupants(self.res.name, [{
			"full_name": "Lucia Bianchi", "id_number": "CA1234567"}])["rows"]
		self.assertEqual(rows[0]["full_name"], "Lucia Bianchi")

	def _with_birth_field(self):
		patcher = patch.object(self.pack, "OCCUPANT_FIELDS", WITH_BIRTH, create=True)
		patcher.start()
		self.addCleanup(patcher.stop)

	def test_same_name_and_birth_date_refused(self):
		self._with_birth_field()
		with self.assertRaises(frappe.ValidationError):
			api.update_occupants(self.res.name, [{
				"full_name": self.holder, BIRTH: "1980-05-01"}])

	def test_same_name_and_different_birth_date_allowed(self):
		self._with_birth_field()
		rows = api.update_occupants(self.res.name, [{
			"full_name": self.holder, BIRTH: "1981-06-02"}])["rows"]
		self.assertEqual(len(rows), 1)
		self.assertEqual(rows[0]["full_name"], self.holder)
		self.assertEqual(
			str(frappe.db.get_value("Stay Occupant", rows[0]["row"], BIRTH)),
			"1981-06-02")
