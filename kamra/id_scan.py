"""Read what an ID scanner sends: the two or three machine-readable lines
of a passport or ID card (MRZ, ICAO 9303), or whatever the country pack
knows how to read (India: the QR on an Aadhaar card).

The scanner is a plain USB or Bluetooth reader set to keyboard mode: it
types into the focused box like a keyboard, so no driver or local service
is needed. A phone or tablet camera that can read a QR sends the same text.

Nothing is stored here. The desk sees the fields filled in, checks them
against the guest, and saves through the usual check-in calls.
"""

from __future__ import annotations

import re
from datetime import date

import frappe
from frappe import _

from kamra.authz import require_perm
from kamra.branding import product_name

_WEIGHTS = (7, 3, 1)
# a scan is a few hundred characters; an Aadhaar secure QR a few thousand
MAX_LEN = 20000


def _cd_value(ch: str) -> int:
	if ch.isdigit():
		return int(ch)
	if "A" <= ch <= "Z":
		return ord(ch) - 55
	return 0  # "<" filler


def _check_digit(field: str) -> str:
	return str(sum(_cd_value(c) * _WEIGHTS[i % 3] for i, c in enumerate(field)) % 10)


def _ok(field: str, digit: str) -> bool:
	# "<" in the check position means the field is blank (an optional number)
	return digit == _check_digit(field) or (digit == "<" and not field.strip("<"))


def _date(yymmdd: str, future: bool) -> str | None:
	if not re.fullmatch(r"\d{6}", yymmdd):
		return None
	yy, mm, dd = int(yymmdd[:2]), int(yymmdd[2:4]), int(yymmdd[4:])
	this = date.today().year % 100
	# expiry dates are this century; a birth year past this year is last century
	century = 2000 if future or yy <= this else 1900
	try:
		return date(century + yy, mm, dd).isoformat()
	except ValueError:
		return None


_SEX = {"M": "Male", "F": "Female", "X": "Other"}


def _mrz_lines(text: str) -> list[str] | None:
	lines = [re.sub(r"\s", "", ln).upper() for ln in re.split(r"[\r\n]+", text)]
	lines = [ln for ln in lines if ln]
	if len(lines) == 1:
		# some readers send the lines run together
		one = lines[0]
		for width, rows in ((44, 2), (36, 2), (30, 3)):
			if len(one) == width * rows:
				lines = [one[i * width:(i + 1) * width] for i in range(rows)]
				break
	shape = [len(ln) for ln in lines]
	if shape in ([44, 44], [36, 36], [30, 30, 30]) and all(
			re.fullmatch(r"[A-Z0-9<]+", ln) for ln in lines):
		return lines
	return None


def _long_number(number: str, check: str, optional: str) -> tuple[str, str]:
	"""A document number longer than nine characters (Belgian ID cards: twelve) puts "<" in the check
	position and carries the rest of the number plus its check digit at the start of the optional data
	(ICAO 9303). Returns the whole number and the check digit that covers it."""
	if check == "<" and number.strip("<"):
		end = optional.find("<")
		if end >= 2:
			return number + optional[:end - 1], optional[end - 1]
	return number, check


_AS_DIGIT = str.maketrans("OQDILZSGBT", "0001125687")


def _french_id(l1: str, l2: str) -> dict | None:
	"""The French national ID card before 2021: two lines of 36 that are not TD2. Line 2 starts with the
	twelve characters of the card number (their check digit follows) and has no expiry date. Every check
	digit, the composite included, must hold; None when it is not that layout."""
	if not (l1[0] == "I" and l1[2:5] == "FRA"):
		return None
	# the number and the birth date are digits only: a letter there is a camera confusion (B for 8, S for 5)
	l2 = l2[:12].translate(_AS_DIGIT) + l2[12:27] + l2[27:33].translate(_AS_DIGIT) + l2[33:]
	number, dob, comp = l2[0:12], l2[27:33], l2[35]
	if not (_ok(number, l2[12]) and _ok(dob, l2[33]) and comp == _check_digit(l1 + l2[:35])):
		return None
	clean = lambda f: " ".join(p for p in f.split("<") if p).title()  # noqa: E731
	return {
		"format": "FRENCH_NATIONAL_ID",
		"document_code": l1[0:2].replace("<", ""),
		"issuing_state": "FRA",
		"nationality": "FRA",  # the card is only issued to French citizens and the MRZ has no nationality
		"document_number": number,
		"surname": clean(l1[5:30]),
		"given_names": clean(l2[13:27]),
		"sex": l2[34] if l2[34] in _SEX else "",
		"birth_date": _date(dob, future=False),
		"expiry_date": None,
	}


def _name_parts(field: str) -> tuple[str, str]:
	surname, _sep, given = field.partition("<<")
	clean = lambda s: " ".join(p for p in s.split("<") if p).title()  # noqa: E731
	return clean(surname), clean(given)


def parse_mrz_parts(text: str) -> dict | None:
	"""The fields of a passport (TD3), ID card (TD1) or TD2 document as the
	document writes them, with every check digit verified. None when the text
	is not an MRZ; throws when it is one but did not read cleanly."""
	lines = _mrz_lines(text)
	if not lines:
		return None
	if len(lines) == 3:  # TD1: number on line 1, dates on line 2, names on line 3
		fmt = "TD1"
		l1, l2, l3 = lines
		number, n_cd = _long_number(l1[5:14], l1[14], l1[15:30])
		dob, dob_cd, sex = l2[0:6], l2[6], l2[7]
		exp, exp_cd, nat = l2[8:14], l2[14], l2[15:18]
		name = l3
	else:  # TD3 passport (44) and TD2 (36) share line 2's layout
		l1, l2 = lines
		fmt = "TD3" if len(l1) == 44 else "TD2"
		name = l1[5:]
		number, n_cd = _long_number(l2[0:9], l2[9], l2[28:])
		nat = l2[10:13]
		dob, dob_cd, sex = l2[13:19], l2[19], l2[20]
		exp, exp_cd = l2[21:27], l2[27]
	if not (_ok(number, n_cd) and _ok(dob, dob_cd) and _ok(exp, exp_cd)):
		if fmt == "TD2" and (french := _french_id(l1, l2)):
			return french
		frappe.throw(_("The ID didn't read cleanly. Scan it again."))
	surname, given = _name_parts(name)
	return {
		"format": fmt,
		"document_code": l1[0:2].replace("<", ""),
		"issuing_state": l1[2:5].replace("<", ""),
		"nationality": nat.replace("<", ""),
		"document_number": number.replace("<", ""),
		"surname": surname,
		"given_names": given,
		"sex": sex if sex in _SEX else "",
		"birth_date": _date(dob, future=False),
		"expiry_date": _date(exp, future=True),
	}


def parse_mrz(text: str) -> dict | None:
	"""The fields of a passport (TD3), ID card (TD1) or TD2 document, with
	every check digit verified. None when the text is not an MRZ; throws
	when it is one but did not read cleanly."""
	parts = parse_mrz_parts(text)
	if not parts:
		return None
	raw_code = _mrz_lines(text)[0][0:2]  # as written: a "<P" start is not a passport
	return {
		"id_type": "Passport" if raw_code.startswith("P") else "Other",
		"id_number": parts["document_number"],
		"full_name": " ".join(p for p in (parts["given_names"], parts["surname"]) if p),
		"date_of_birth": parts["birth_date"],
		"gender": _SEX.get(parts["sex"]),
		"nationality_code": parts["nationality"],
		"id_expiry_date": parts["expiry_date"],
		"source": "mrz",
	}


def _age(dob: str | None) -> int | None:
	if not dob:
		return None
	from kamra.localization import age_on
	return age_on(dob, date.today())


def read(property: str, text: str) -> dict:
	text = (text or "").strip()
	if not text:
		frappe.throw(_("Nothing was scanned."))
	if len(text) > MAX_LEN:
		frappe.throw(_("That scan is too long to be an ID."))
	from kamra import localization as loc
	pack = loc.pack_for(property)
	out = parse_mrz(text)
	parts = parse_mrz_parts(text) if out else None
	if out is None:
		out = loc.read_id_scan(pack, text)
	if out is None:
		frappe.throw(_("{product} can't read this ID's code. Type the details in, "
		               "and take a picture of the ID.").format(product=product_name()))
	code = out.pop("nationality_code", None)
	if code and not out.get("nationality"):
		out["nationality"] = nationality_for(pack, code)
	out["age"] = _age(out.get("date_of_birth"))
	if parts:
		out["surname"] = parts["surname"]
		out["given_names"] = parts["given_names"]
	return out


# ICAO 9303 nationality codes: ISO 3166 alpha-3, Germany's "D", the travel-document
# specials and the spec's test country. No check digit covers the nationality, so a
# misread letter (D read as O) can only be caught by looking it up here.
ICAO_NATIONALITIES = frozenset("""
	ABW AFG AGO AIA ALA ALB AND ARE ARG ARM ASM ATA ATF ATG
	AUS AUT AZE BDI BEL BEN BES BFA BGD BGR BHR BHS BIH BLM
	BLR BLZ BMU BOL BRA BRB BRN BTN BVT BWA CAF CAN CCK CHE
	CHL CHN CIV CMR COD COG COK COL COM CPV CRI CUB CUW CXR
	CYM CYP CZE DEU DJI DMA DNK DOM DZA ECU EGY ERI ESH ESP
	EST ETH FIN FJI FLK FRA FRO FSM GAB GBR GEO GGY GHA GIB
	GIN GLP GMB GNB GNQ GRC GRD GRL GTM GUF GUM GUY HKG HMD
	HND HRV HTI HUN IDN IMN IND IOT IRL IRN IRQ ISL ISR ITA
	JAM JEY JOR JPN KAZ KEN KGZ KHM KIR KNA KOR KWT LAO LBN
	LBR LBY LCA LIE LKA LSO LTU LUX LVA MAC MAF MAR MCO MDA
	MDG MDV MEX MHL MKD MLI MLT MMR MNE MNG MNP MOZ MRT MSR
	MTQ MUS MWI MYS MYT NAM NCL NER NFK NGA NIC NIU NLD NOR
	NPL NRU NZL OMN PAK PAN PCN PER PHL PLW PNG POL PRI PRK
	PRT PRY PSE PYF QAT REU ROU RUS RWA SAU SDN SEN SGP SGS
	SHN SJM SLB SLE SLV SMR SOM SPM SRB SSD STP SUR SVK SVN
	SWE SWZ SXM SYC SYR TCA TCD TGO THA TJK TKL TKM TLS TON
	TTO TUN TUR TUV TWN TZA UGA UKR UMI URY USA UZB VAT VCT
	VEN VGB VIR VNM VUT WLF WSM YEM ZAF ZMB ZWE D GBD GBN
	GBO GBP GBS RKS UNA UNK UNO XBA XCC XIM XOM XPO XXA XXB
	XXC XXX EUE UTO
""".split())


def known_nationality(code: str) -> bool:
	return (code or "").strip().upper() in ICAO_NATIONALITIES


def nationality_for(pack, code: str) -> str:
	"""The Nationality value for a document's 3-letter nationality code: the code
	itself, for every country alike. The pack's home names (DEFAULT_NATIONALITY,
	HOME_NATIONALITY_ALIASES) are only how the desk recognises a local."""
	return (code or "").strip().upper()


@frappe.whitelist(methods=["POST"])
@require_perm("Guest", "handle_guests")
def read_id_scan(property: str, text: str) -> dict:
	"""Turn what an ID scanner (or a camera reading a QR) sent into guest
	fields: name, ID type and number, date of birth, age, gender,
	nationality, expiry, and an address where the ID carries one. Read
	only: nothing is saved until the desk saves the guest."""
	return read(property, text)
