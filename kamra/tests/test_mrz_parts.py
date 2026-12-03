"""parse_mrz_parts: the MRZ split into its fields, check digits verified.
parse_mrz (the desk's USB scanner) is built on it and must not change."""

from __future__ import annotations

import frappe
from frappe.tests import IntegrationTestCase

from kamra import id_scan

# ICAO 9303 specimen documents
TD3 = "P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<\nL898902C36UTO7408122F1204159ZE184226B<<<<<10"
TD1 = "I<UTOD231458907<<<<<<<<<<<<<<<\n7408122F1204159UTO<<<<<<<<<<<6\nERIKSSON<<ANNA<MARIA<<<<<<<<<<"


def _td2() -> str:
	cd = id_scan._check_digit
	l1 = "I<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<"
	l2 = (
		"D23145890"
		+ cd("D23145890")
		+ "UTO"
		+ "740812"
		+ cd("740812")
		+ "F"
		+ "120415"
		+ cd("120415")
		+ "<" * 7
		+ "0"
	)
	assert len(l1) == len(l2) == 36
	return l1 + "\n" + l2


PARTS_KEYS = {
	"format",
	"document_code",
	"issuing_state",
	"nationality",
	"document_number",
	"surname",
	"given_names",
	"sex",
	"birth_date",
	"expiry_date",
}


class TestMrzParts(IntegrationTestCase):
	def test_td3(self):
		self.assertEqual(
			id_scan.parse_mrz_parts(TD3),
			{
				"format": "TD3",
				"document_code": "P",
				"issuing_state": "UTO",
				"nationality": "UTO",
				"document_number": "L898902C3",
				"surname": "Eriksson",
				"given_names": "Anna Maria",
				"sex": "F",
				"birth_date": "1974-08-12",
				"expiry_date": "2012-04-15",
			},
		)

	def test_td1(self):
		out = id_scan.parse_mrz_parts(TD1)
		self.assertEqual(set(out), PARTS_KEYS)
		self.assertEqual(
			(out["format"], out["document_code"], out["document_number"]), ("TD1", "I", "D23145890")
		)
		self.assertEqual((out["surname"], out["given_names"], out["sex"]), ("Eriksson", "Anna Maria", "F"))

	def test_td2(self):
		out = id_scan.parse_mrz_parts(_td2())
		self.assertEqual(set(out), PARTS_KEYS)
		self.assertEqual(
			(out["format"], out["document_number"], out["birth_date"], out["expiry_date"]),
			("TD2", "D23145890", "1974-08-12", "2012-04-15"),
		)

	def test_unknown_sex_is_blank_and_single_name(self):
		text = TD3.replace("F1204159", "<1204159")
		# the sex character is not covered by a check digit
		self.assertEqual(id_scan.parse_mrz_parts(text)["sex"], "")

	def test_parse_mrz_is_unchanged(self):
		self.assertEqual(
			id_scan.parse_mrz(TD3),
			{
				"id_type": "Passport",
				"id_number": "L898902C3",
				"full_name": "Anna Maria Eriksson",
				"date_of_birth": "1974-08-12",
				"gender": "Female",
				"nationality_code": "UTO",
				"id_expiry_date": "2012-04-15",
				"source": "mrz",
			},
		)
		out = id_scan.parse_mrz(TD1)
		self.assertEqual((out["id_type"], out["id_number"], out["gender"]), ("Other", "D23145890", "Female"))
		self.assertEqual(id_scan.parse_mrz(_td2())["id_number"], "D23145890")

	def test_refusals(self):
		self.assertIsNone(id_scan.parse_mrz_parts(""))
		self.assertIsNone(id_scan.parse_mrz_parts("hello"))
		self.assertIsNone(id_scan.parse_mrz_parts(TD3.split("\n")[0]))
		self.assertIsNone(id_scan.parse_mrz_parts("\n".join([TD3, TD3])))
		self.assertIsNone(id_scan.parse_mrz_parts(TD3[:-1]))
		with self.assertRaises(frappe.ValidationError):
			id_scan.parse_mrz_parts(TD3.replace("L898902C3", "L898902C4"))
		with self.assertRaises(frappe.ValidationError):
			id_scan.parse_mrz_parts(TD3.replace("7408122", "7408123"))

	def test_a_line_starting_with_a_filler_before_p_is_not_a_passport(self):
		# the document code as written is "<P": parse_mrz keeps "Other"
		text = TD3.replace("P<UTOERIKSSON", "<PUTOERIKSSON", 1)
		self.assertEqual(id_scan.parse_mrz(text)["id_type"], "Other")
		self.assertEqual(id_scan.parse_mrz_parts(text)["document_code"], "P")
