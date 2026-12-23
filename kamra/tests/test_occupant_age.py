"""When the country pack asks occupants for a birth date, age is computed
from that date on the stay's arrival day. The desk no longer types it."""

import unittest
from unittest.mock import patch

import frappe
from frappe.custom.doctype.custom_field.custom_field import create_custom_field
from frappe.utils import add_days, add_years, nowdate

from kamra import api, localization
from kamra.public_api import _merge_precheckin_occupants, occupant_locked
from kamra.tests.audit_fixtures import (
	PROP_A,
	AuditTestCase,
	make_property,
	make_reservation,
	make_room,
	make_room_type,
)

BIRTH = "kamra_test_birth_date"
ARRIVAL = "2026-12-23"
LEAVE = "2026-12-24"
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
WITHOUT_BIRTH = [
	{
		"fieldname": "kamra_test_note",
		"label": "Note",
		"fieldtype": "Data",
		"options": None,
		"required": False,
		"holder": False,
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


class TestAgeOn(unittest.TestCase):
	def test_birthday_the_day_before_arrival(self):
		self.assertEqual(localization.age_on("2008-12-22", ARRIVAL), 18)

	def test_birthday_on_arrival_day(self):
		self.assertEqual(localization.age_on("2008-12-23", ARRIVAL), 18)

	def test_birthday_the_day_after_arrival(self):
		self.assertEqual(localization.age_on("2008-12-24", ARRIVAL), 17)


class TestOccupantAge(AuditTestCase):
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
		make_property(PROP_A)
		rt = make_room_type(PROP_A, "STD", base_price=1000)
		make_room(PROP_A, rt, "101")
		self.res = make_reservation(PROP_A, rt, ARRIVAL, LEAVE)
		self.pack = localization.pack_for(PROP_A)

	def _patch(self, fields):
		patcher = patch.object(self.pack, "OCCUPANT_FIELDS", fields, create=True)
		patcher.start()
		self.addCleanup(patcher.stop)

	def _save(self, rows):
		return api.update_occupants(self.res.name, rows)["rows"]

	def _age(self, row):
		return frappe.db.get_value("Stay Occupant", row, "age")

	def test_birth_date_field_only_when_installed(self):
		self._patch(WITH_BIRTH)
		self.assertEqual(localization.birth_date_field(self.pack), BIRTH)
		self._patch(WITHOUT_BIRTH)
		self.assertIsNone(localization.birth_date_field(self.pack))
		missing = [{**WITH_BIRTH[0], "fieldname": "not_installed_birth"}]
		self._patch(missing)
		self.assertIsNone(localization.birth_date_field(self.pack))

	def test_client_age_ignored_when_birth_date_given(self):
		self._patch(WITH_BIRTH)
		rows = self._save(
			[
				{
					"full_name": "Mario Rossi",
					"age": 11,
					BIRTH: "2008-06-16",
				}
			]
		)
		self.assertEqual(self._age(rows[0]["row"]), 18)

	def test_future_birth_refused(self):
		self._patch(WITH_BIRTH)
		with self.assertRaises(frappe.ValidationError):
			self._save([{"full_name": "Mario Rossi", BIRTH: add_days(nowdate(), 1)}])

	def test_birth_over_120_years_refused(self):
		self._patch(WITH_BIRTH)
		too_old = str(add_years(ARRIVAL, -121))
		with self.assertRaises(frappe.ValidationError):
			self._save([{"full_name": "Mario Rossi", BIRTH: too_old}])

	def test_pack_without_birth_field_keeps_client_age(self):
		self._patch(WITHOUT_BIRTH)
		rows = self._save([{"full_name": "Mario Rossi", "age": 11}])
		self.assertEqual(self._age(rows[0]["row"]), 11)

	def test_row_without_birth_date_keeps_client_age(self):
		self._patch(WITH_BIRTH)
		rows = self._save([{"full_name": "Mario Rossi", "age": 11}])
		self.assertEqual(self._age(rows[0]["row"]), 11)

	def test_precheckin_sets_stated_age_not_confirmed_age(self):
		self._patch(WITH_BIRTH)
		_merge_precheckin_occupants(
			self.res,
			[
				{
					"full_name": "Luca Bianchi",
					"age": 11,
					BIRTH: "2008-06-16",
				}
			],
		)
		row = frappe.get_doc("Reservation", self.res.name).occupants[0]
		self.assertEqual(row.guest_stated_age, 18)
		self.assertFalse(row.age)
		self.assertFalse(occupant_locked(row))

	def test_locale_exposes_birth_date_field(self):
		self._patch(WITH_BIRTH)
		self.assertEqual(api.property_locale(PROP_A)["birth_date_field"], BIRTH)
		self._patch(WITHOUT_BIRTH)
		self.assertIsNone(api.property_locale(PROP_A).get("birth_date_field"))
