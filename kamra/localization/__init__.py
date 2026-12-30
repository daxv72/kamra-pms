"""Localization seam. The core PMS never knows about GST, VAT or fiscal
printers - it asks the country pack. Packs are resolved through the
`kamra_localization` hook (ERPNext regional_overrides style), so a future
`kamra_uae` app claims its country just by declaring the hook. Countries
without a pack fall back to a plain flat-tax `generic` pack.

Interface every pack implements (see india/):
  calculate_room_tax(property, room_type_doc, nightly_rate) -> Decimal
  fnb_tax_rate(property) -> float
  tax_rate_options(property) -> list[float]
  invoice_context(prop_doc) -> dict   (labels, service code, place of supply)
  locale(prop_doc) -> dict            (currency_symbol, locale, tax_label...)

Optional, for invoice printing - a pack that doesn't implement these gets
a sensible default from the accessors at the bottom of this file, so an
existing pack keeps working untouched:
  service_code_for(prop_doc, charge_type) -> dict | None   (per-LINE SAC/HSN)
  tax_split(prop_doc, buyer_tax_id) -> list[(label, share)]
  amount_in_words(prop_doc, amount) -> str
  FISCAL_INVOICING = False   (closed bills are non-fiscal CNT- references; default True)
  tax_parts(prop_doc, rate) -> list[(label, share)]   (the split for ONE
      rate on the bill, where a country prints each tax of a rate apart)

Optional, for a stay long enough to be exempt from room tax (the US
permanent-resident rule): long_stay_exempt(property, nights) -> bool

Optional country integrations - absent means "not offered in this country",
and the accessors refuse rather than fall back to another country's:
  PAYMENT_GATEWAYS = [...]; payment_provider(gateway) -> module
  tax_return_rows(property, from_date, to_date) -> list[dict]
  verify_tax_id(property, tax_id, business_name) -> dict
  verify_guest_id(property, guest, id_type, consent) -> dict

Optional withholding taxes a company payer deducts from a bill (#521):
  WITHHOLDING_TAXES = [{"code", "label", "rates": [...]}]

Optional room levy billed by the pack (per guest, its own exemptions and caps)
instead of the property's % or fixed levy:
  room_levy_lines(reservation, night) -> list[dict] | None   (room_levy_lines below)
  bills_room_levy(property) -> bool   (room_levy_by_pack below): MUST agree with
    room_levy_lines (true when the pack bills that property's levy); while true,
    the property's own % levy features do not apply
  room_levy_estimate(property, check_in, check_out, adults, children)
    -> {night_iso: amount} | None   (room_levy_estimate below): the levy for a party
    with no booking yet (the booking engine, the desk before saving), flagged as an
    estimate on the quote; None when the pack cannot tell (the quote then has no levy)
  The booked total follows the pack's levy as the register changes
  (Reservation.sync_pack_levy). Not covered: a booking priced as a whole (auto
  price off: an OTA total, an amount typed by the desk) keeps its total; the
  folio still posts the pack's lines.

Optional official FX source. Absent means the open market feed
(kamra.ledger.market_rates):
  market_rates(home) -> (rates, as_of)
  rates: {ISO code: home-currency units per 1 foreign unit}

Optional settings pages the pack owns (a tourist tax register, the link to a
national service, a statutory report), listed in Settings for the property.
A pack without them changes nothing. The SPA reaches them only through
kamra.pack_panels, which checks the Settings permission, the property scope
and the panel's roles, passes on only what the page declares and cleans what
comes back (has_settings_panels below):
  settings_panels(property) -> [{id, title, description, group, roles?}]
    id: a slug (a-z, 0-9, -); group: "country" (default) or "integrations";
    roles: who may open it besides Hotel Admin and IT (e.g. ["Finance"])
  settings_panel(panel_id, property) -> panel
  save_settings_panel(panel_id, property, payload) -> panel
    payload: {fields: {key: value}, tables: {key: [row, ...]}}, only keys the
    page declares as editable; a password arrives only when one was typed, as
    a pack_panels.Secret (a str masked in repr). Refuse with frappe.throw
    (ValidationError): the message reaches the user as it is.
  run_settings_panel_action(panel_id, property, action, payload)
    -> {level, message, panel?, result?}; payload {period: {from, to}} (ISO
    dates, both inclusive) for an action with needs_period
A panel is:
  {title, description,
   status: {level: ok|warn|error, messages: [str]},
   sections: [{title, description, fields: [{key, label, type, value, hint,
     options, required, read_only, unit}]}],
     type: text|number|check|select|date|password|textarea. A password's
     value is never sent: the SPA gets {configured: bool}.
   tables: [{key, label, hint, columns: [{key, label, type, options,
     required}], rows: [{...}]}],
   actions: [{id, label, kind: primary|default, confirm?, needs_period?,
     log?}]   (log: write an Activity log row when it runs)
   result: {columns, rows, totals?, filename?}   (a report-like page)}
Labels and messages are shown as they come: translate them in the pack.
"""

import importlib
from datetime import date

import frappe


def pack_for(property: str | None = None):
	"""The country pack for a property. An empty or missing country uses the
	generic pack — not India — so a property that has not said where it is
	never picks up India-only terms (OCI, Aadhaar, UPI) or treats every
	nationality as foreign against India's home nationality."""
	country = None
	if property:
		country = frappe.get_cached_value("Property", property, "country")
	if not (country or "").strip():
		from kamra.localization import generic
		return generic
	return pack_for_country(country)


def pack_for_country(country: str):
	mapping = frappe.get_hooks("kamra_localization") or {}
	target = mapping.get(country)
	if target:
		path = target[-1] if isinstance(target, (list, tuple)) else target
		try:
			return importlib.import_module(path)
		except ModuleNotFoundError:
			pass  # no pack for this country: use generic
	from kamra.localization import generic
	return generic


# ── optional pack behaviour, with defaults ───────────────────────────────
#
#   services_tax_rate(property) -> float   (laundry & other guest services)
# A pack that predates these keeps working: each accessor falls back to
# something correct-but-plain, so adding a country never means editing the
# invoice printer.


def charges_no_tax(property: str | None) -> bool:
	"""The property's "No tax" switch: it charges no VAT or GST at all. An
	empty tax rate is stored as 0 and means the pack's standard rate, so 0
	alone cannot say this."""
	if not property:
		return False
	try:   # cached: room tax is resolved once per night of a quote
		return bool(frappe.get_cached_value("Property", property, "no_tax"))
	except frappe.DoesNotExistError:
		return False


def services_tax_rate(pack, property: str | None) -> float:
	"""The tax rate on a guest service such as laundry. A pack can say so
	(India: 18% GST on services); otherwise the pack's standard rate - the
	one its F&B rate already resolves to in every flat-VAT country."""
	if charges_no_tax(property):
		return 0.0
	fn = getattr(pack, "services_tax_rate", None)
	if fn:
		return float(fn(property))
	return fnb_tax_rate(pack, property)


def fnb_tax_rate(pack, property: str | None) -> float:
	"""The tax rate on food and drink: 0 under the property's No tax switch."""
	return 0.0 if charges_no_tax(property) else float(pack.fnb_tax_rate(property))


def store_id_number(pack, id_type: str | None, value: str | None) -> str | None:
	"""How a guest's ID number is kept. Core treats every ID as a plain card
	and keeps what was typed; a pack can hold a national ID differently
	(India: Aadhaar keeps only its last 4 digits). None means no rule."""
	fn = getattr(pack, "store_id_number", None)
	return fn(id_type, value) if fn else None


def read_id_scan(pack, text: str) -> dict | None:
	"""Guest fields from a national ID's own code (India: the Aadhaar QR).
	Core reads passport MRZ itself; None means the pack has no reader or
	the scan is not one it knows."""
	fn = getattr(pack, "read_id_scan", None)
	return fn(text) if fn else None


def mrz_to_fields(pack, parts: dict, res) -> dict:
	"""Values for the pack's guest-form fields from a document's MRZ fields
	(id_scan.parse_mrz_parts), from the optional pack.mrz_to_fields(parts, res).
	{fieldname: value}; the caller keeps only fields the page shows and values
	they accept. A pack that fails gives {}: reading a document never breaks.
	The hook gets a copy of `parts` and must map ONLY from it: `res` is for
	context (the property), never a source of stored booking or guest values."""
	fn = getattr(pack, "mrz_to_fields", None)
	if not fn:
		return {}
	shown = len(frappe.local.message_log or [])
	try:
		out = fn(dict(parts), res)
	except Exception:
		if frappe.local.message_log:
			del frappe.local.message_log[shown:]
		return {}
	return out if isinstance(out, dict) else {}


def document_text_to_fields(pack, parts: dict, cf: str, front_text: str) -> tuple:
	"""Extra guest-form fields from text the phone read beside the MRZ (a fiscal
	code, the lines on the front). Optional pack.document_text_to_fields(parts,
	cf, front_text). Same rule as mrz_to_fields: a copy of parts, no stored
	guest values, and a failing pack gives nothing. Returns (fields, warnings)."""
	fn = getattr(pack, "document_text_to_fields", None)
	if not fn:
		return {}, []
	shown = len(frappe.local.message_log or [])
	try:
		out = fn(dict(parts), cf or "", front_text or "")
	except Exception:
		if frappe.local.message_log:
			del frappe.local.message_log[shown:]
		return {}, []
	if not isinstance(out, dict):
		return {}, []
	warnings = out.pop("_warnings", None) or []
	fields = {k: v for k, v in out.items() if v and not str(k).startswith("_")}
	return fields, [w for w in warnings if isinstance(w, str)]


def residence_fields(pack, text: str) -> dict:
	"""Street and city a pack can read off a document (Italian CIE back).
	{line, city}; a pack without it, or a bad read, gives {}."""
	fn = getattr(pack, "residence_fields", None)
	if not fn or not text:
		return {}
	try:
		out = fn(text)
	except Exception:
		return {}
	if not isinstance(out, dict):
		return {}
	return {k: str(out[k]) for k in ("line", "city") if out.get(k)}


def field_labels(pack, values: dict) -> dict:
	"""Display names for pack field values the guest reviews (a code stays the
	stored value). Optional pack.field_label(fieldname, value). A failing pack
	gives {}."""
	fn = getattr(pack, "field_label", None)
	if not fn or not isinstance(values, dict):
		return {}
	out = {}
	for name, value in values.items():
		try:
			label = fn(name, value)
		except Exception:
			label = None
		if label:
			out[name] = str(label)
	return out


def has_settings_panels(pack) -> bool:
	"""Does the pack offer settings pages of its own (settings_panels and settings_panel)? The
	endpoints are in kamra.pack_panels."""
	return bool(getattr(pack, "settings_panels", None) and getattr(pack, "settings_panel", None))


def home_country_iso3(pack) -> str | None:
	"""The 3-letter code a passport MRZ uses for the pack's own country."""
	return getattr(pack, "HOME_COUNTRY_ISO3", None)


def home_nationalities(pack) -> list[str]:
	"""Every way a stored Nationality can say "local" for this pack: its adjective
	(DEFAULT_NATIONALITY), the MRZ code and any alias. Empty for a pack with no home
	nationality. The default is never written for anyone; this is only for telling
	locals from foreigners."""
	names = [getattr(pack, "DEFAULT_NATIONALITY", "") or "", home_country_iso3(pack) or "",
	         *(getattr(pack, "HOME_NATIONALITY_ALIASES", ()) or ())]
	out = []
	for n in (x.strip() for x in names):
		if n and n.casefold() not in {o.casefold() for o in out}:
			out.append(n)
	return out


def default_nationality(pack) -> str:
	return getattr(pack, "DEFAULT_NATIONALITY", "") or ""


def money_text(property: str | None, amount) -> str:
	"""An amount in the property's currency for server-written text (the
	activity log, alerts) - never a hardcoded rupee sign."""
	symbol, currency = "", ""
	try:
		if property:
			prop = frappe.get_cached_doc("Property", property)
			loc = pack_for(property).locale(prop)
			symbol, currency = loc.get("currency_symbol") or "", loc.get("currency") or ""
	except Exception:
		symbol = ""
	try:
		value = float(amount or 0)
	except (TypeError, ValueError):
		return f"{symbol}{amount}"
	number = group_digits(abs(value), currency == "INR", exact_digits(currency, value))
	return f"{'-' if value < 0 else ''}{symbol}{number}"


def exact_digits(currency: str | None, value: float) -> int:
	"""Decimals that print `value` in this currency: the currency's own, or
	two when it carries a fraction the currency doesn't show."""
	from kamra.ledger import currency_digits
	digits = currency_digits(currency) if currency else 2
	if abs(value - round(value, digits)) > 1e-9:
		digits = max(digits, 2)
	return digits


def amount_digits(property: str, amount) -> int:
	"""exact_digits for an amount in the property's currency."""
	from kamra.ledger import home_currency
	return exact_digits(home_currency(property), float(amount or 0))


def amount_text(property: str | None, amount) -> str:
	"""An amount for server-written text, in the property's own digits and
	without a symbol: 20,000 for UGX, 20.50 for USD, 12.345 for KWD."""
	value = float(amount or 0)
	digits = amount_digits(property, value) if property else 2
	return f"{value:,.{digits}f}"


def group_digits(value: float, lakh: bool = False, digits: int = 2) -> str:
	"""11025 -> 11,025 and 28360.4 -> 28,360.40; with lakh, 120000 -> 1,20,000
	as the desk shows rupees."""
	text = f"{value:,.{digits}f}"
	if digits:
		text = text.removesuffix("." + "0" * digits)
	if not lakh:
		return text
	whole, _, frac = text.replace(",", "").partition(".")
	head, tail = whole[:-3], whole[-3:]
	groups = [head[max(i - 2, 0):i] for i in range(len(head), 0, -2)][::-1]
	return ",".join([*groups, tail]) + (f".{frac}" if frac else "")


def service_code_for(pack, prop_doc, charge_type: str | None = None):
	"""The tax service code for ONE line. A bill that mixes a room night,
	a restaurant cover and a laundry bag carries three different codes -
	printing the accommodation code against all of them is wrong."""
	fn = getattr(pack, "service_code_for", None)
	if fn:
		return fn(prop_doc, charge_type)
	return pack.invoice_context(prop_doc).get("service_code")


def tax_split(pack, prop_doc, buyer_tax_id: str | None = None):
	"""How the tax on this bill is named and divided - [(label, share)].
	Passed the buyer's tax id because in some countries who they are (and
	where) changes the answer."""
	fn = getattr(pack, "tax_split", None)
	if fn:
		return fn(prop_doc, buyer_tax_id)
	return pack.invoice_context(prop_doc)["split"]


def tax_parts(pack, prop_doc, buyer_tax_id, rate):
	"""How the tax at one rate on this bill is named and divided. A pack
	whose rates are sums of several taxes (US: state, county and city
	lodging tax on a room) names each; otherwise the bill's tax_split."""
	fn = getattr(pack, "tax_parts", None)
	if fn:
		return fn(prop_doc, rate)
	return tax_split(pack, prop_doc, buyer_tax_id)


def long_stay_exempt(pack, property: str | None, nights) -> bool:
	"""Is a stay of this many nights exempt from room tax? No pack says so
	unless it implements long_stay_exempt."""
	fn = getattr(pack, "long_stay_exempt", None)
	return bool(fn and nights and fn(property, int(nights)))


def invoice_tax_note(pack) -> str:
	"""A line under the invoice on how tax is shown (India: GST inclusive),
	or "" where the pack has none."""
	return getattr(pack, "INVOICE_TAX_NOTE", None) or ""


def amount_in_words(pack, prop_doc, amount) -> str:
	fn = getattr(pack, "amount_in_words", None)
	if fn:
		return fn(prop_doc, amount)
	from kamra.localization.words import amount_in_words as spell

	loc = pack.locale(prop_doc)
	return spell(amount, loc.get("currency") or "", indian=False)


# ── front-desk vocabulary: IDs and ways to pay ───────────────────────────
# A pack declares ID_TYPES / PAYMENT_MODES / DEFAULT_* as module constants.
# The desk offers Cash, Card and Bank Transfer everywhere. A pack may add
# its own instant / wallet modes (INSTANT_PAYMENT_MODES, e.g. India's UPI,
# Indonesia's QRIS, China's Alipay and WeChat Pay): each must also be an
# option on Folio Payment, Cashier Transaction, Banquet Receipt and POS Order, and the till keeps them in
# their own bucket (Cashier Session.system_upi).

GENERIC_ID_TYPES = ["Passport", "National ID", "Driving License", "Other"]
# country-neutral visa kinds for a foreign guest; India adds OCI Card
GENERIC_VISA_TYPES = ["Visa", "e-Visa"]
GENERIC_PAYMENT_MODES = ["Cash", "Card", "Bank Transfer"]
# modes that are not a country's: any property may record them
CORE_PAYMENT_MODES = ("Cash", "Foreign Cash", "Card", "Bank Transfer", "OTA Prepaid",
                      "Company Credit", "Payment Link", "Cheque", "Other")


# Tax a company payer withholds from a bill and certifies later (#521):
# WITHHOLDING_TAXES = [{"code", "label", "rates": [percent, ...]}]. A pack
# without one still lets Finance record a plain withholding.
GENERIC_WITHHOLDING_TAXES = [{"code": "WHT", "label": "Tax withheld", "rates": []}]


def withholding_taxes(pack) -> list[dict]:
	return [dict(t) for t in getattr(pack, "WITHHOLDING_TAXES", None)
	        or GENERIC_WITHHOLDING_TAXES]


def id_types(pack) -> list[str]:
	return list(getattr(pack, "ID_TYPES", None) or GENERIC_ID_TYPES)


def visa_types(pack) -> list[str]:
	"""Visa / entry-document kinds a foreign guest may present here.
	India lists OCI Card; every other pack stays on Visa / e-Visa."""
	return list(getattr(pack, "VISA_TYPES", None) or GENERIC_VISA_TYPES)


def visa_labels(pack) -> dict:
	"""Section copy for the foreign-guest visa fields. A pack may name its
	own (India: Visa / OCI); otherwise the wording stays country-neutral."""
	types = visa_types(pack)
	return {
		"types": types,
		"section": getattr(pack, "VISA_SECTION", None) or "Visa",
		"hint": getattr(pack, "VISA_HINT", None)
		        or "A foreign guest: record the visa they entered on.",
		"number": getattr(pack, "VISA_NUMBER_LABEL", None) or "Visa number",
		"photo": getattr(pack, "VISA_PHOTO_LABEL", None) or "Photograph the visa",
	}


def age_on(birth, day) -> int:
	"""Completed years of age on `day`, from a birth date."""
	from frappe.utils import getdate
	born, on = getdate(birth), getdate(day)
	return on.year - born.year - ((on.month, on.day) < (born.month, born.day))


def birth_date_field(pack) -> str | None:
	"""Occupant fieldname of the pack's birth date, when that column is
	installed on Stay Occupant. The field is Date with from_core date_of_birth."""
	for f in installed_occupant_fields(pack, "Stay Occupant"):
		if f.get("fieldtype") == "Date" and f.get("from_core") == "date_of_birth":
			return f["fieldname"]
	return None


def age_from_birth(birth, arrival) -> int:
	"""Age on the stay's arrival day. Refuses a future birth date or one
	more than 120 years before arrival."""
	from frappe import _
	from frappe.utils import getdate, nowdate
	born = getdate(birth)
	if born > getdate(nowdate()):
		frappe.throw(_("Date of birth cannot be in the future."))
	years = age_on(born, arrival)
	if years > 120:
		frappe.throw(_("Date of birth is more than 120 years ago."))
	return years


def occupant_fields(pack) -> list[dict]:
	"""Extra per-occupant fields the pack's register asks for, as
	{fieldname, label, fieldtype (Data/Date/Select/Link), options, required,
	holder, search, context}. holder: True also asks the primary guest (stored
	on Guest); "stay" asks once per stay (stored on Reservation); False keeps
	it on the occupant row only. A Link field's options is the target doctype
	and search a dotted path to fn(txt, context, limit) -> [{value, label}].
	A Data field may also name a search: the screen then shows the same
	menu, and the stored value stays the code. context lists the fieldnames
	whose current values the screen sends along; the desk search also
	receives the property.
	"from_core": "first_name" marks a register field that repeats a core Guest
	field: when the guest reads a document on the pre-check-in page, the reviewed
	value is copied into it too (first_name, last_name, date_of_birth).
	"document": True marks a holder field that describes the ID document (its
	place of issue): it is not carried over to another document. A field that
	replaces id_type is one already.
	"replaces": "id_type", "nationality" or "full_name" hides that core field:
	the desk fills only the pack field, and pack.core_value writes the core
	value. full_name needs two fields, replaces_part "first" and "last"."""
	from frappe import _
	out = []
	parts = {"first": [], "last": []}
	for f in getattr(pack, "OCCUPANT_FIELDS", None) or []:
		f = dict(f)
		rep = f.get("replaces")
		part = f.get("replaces_part")
		if rep and rep not in ("id_type", "nationality", "full_name"):
			frappe.throw(_("A pack field can only replace ID type, nationality or full name."))
		if rep == "full_name":
			if part not in ("first", "last"):
				frappe.throw(_("A pack field that replaces the full name must say first or last."))
			parts[part].append(f["fieldname"])
		elif part:
			frappe.throw(_("replaces_part is only for a field that replaces the full name."))
		out.append(f)
	if (parts["first"] or parts["last"]) and (len(parts["first"]) != 1 or len(parts["last"]) != 1):
		frappe.throw(_("The full name is replaced only when the pack declares both a first name and a last name."))
	return out


def replaced_fields(pack) -> dict:
	"""{core field: pack fieldname} for fields that replace a core guest field.
	full_name maps to the first-name pack field; the last name is the pair."""
	out = {}
	for f in occupant_fields(pack):
		rep = f.get("replaces")
		if not rep:
			continue
		if rep == "full_name":
			if f.get("replaces_part") == "first":
				out["full_name"] = f["fieldname"]
			continue
		out[rep] = f["fieldname"]
	return out


def apply_replaced_core(pack, row: dict) -> dict:
	"""When a pack field that replaces a core field is filled, write the core
	value from pack.core_value and ignore whatever the client sent."""
	fn = getattr(pack, "core_value", None)
	fields = occupant_fields(pack)
	if fn:
		for f in fields:
			rep = f.get("replaces")
			if not rep or rep == "full_name":
				continue
			value = row.get(f["fieldname"])
			if value:
				derived = fn(f["fieldname"], value)
				if derived:
					row[rep] = derived
	first = next((f for f in fields if f.get("replaces") == "full_name"
	              and f.get("replaces_part") == "first"), None)
	last = next((f for f in fields if f.get("replaces") == "full_name"
	             and f.get("replaces_part") == "last"), None)
	if first and last:
		fv = str(row.get(first["fieldname"]) or "").strip()
		lv = str(row.get(last["fieldname"]) or "").strip()
		if fv and lv:
			if fn:
				fv = fn(first["fieldname"], fv) or fv
				lv = fn(last["fieldname"], lv) or lv
			row["full_name"] = f"{fv} {lv}".strip()
	return row


def checkin_hard_steps(pack) -> tuple[str, ...]:
	"""Check-in steps that refuse check_in: the room always, plus any the
	pack names in CHECKIN_HARD_STEPS (e.g. a register it must file)."""
	from kamra.sop import CHECKIN_ALWAYS_REQUIRED
	extra = getattr(pack, "CHECKIN_HARD_STEPS", None) or ()
	return tuple(dict.fromkeys((*CHECKIN_ALWAYS_REQUIRED, *extra)))


def register_missing(pack, res) -> list[str]:
	"""What the pack's register still lacks for this stay, as translated
	messages, from the pack's optional register_missing(res) hook."""
	fn = getattr(pack, "register_missing", None)
	return list(fn(res) or []) if fn else []


def occupant_needs_id(pack, res, row) -> bool | None:
	"""Whether this occupant row must show an ID document, from the pack's
	optional occupant_needs_id(res, row) hook: True always (no minor
	exemption), False never, None (or no hook) leaves the core rule."""
	fn = getattr(pack, "occupant_needs_id", None)
	return fn(res, row) if fn else None


def on_register_change(pack, reservation: str) -> None:
	"""Tell the pack a stay's register data (guest details, stay holder
	fields, occupants) was saved, from its optional on_register_change(name)
	hook. Those writes fire no document events, so this is the only signal.
	A pack that bills the room levy per guest may bill another levy now: the
	booked total follows it (Reservation.refresh_pack_levy, which never
	raises). Nothing more for a pack or property that does not."""
	fn = getattr(pack, "on_register_change", None)
	try:
		if fn:
			fn(reservation)
	finally:
		_refresh_pack_levy(pack, reservation)


def _refresh_pack_levy(pack, reservation: str) -> None:
	if not getattr(pack, "room_levy_lines", None):
		return  # no levy billed by the pack: no read, no write
	try:
		billed = room_levy_by_pack(pack, frappe.db.get_value("Reservation", reservation, "property"))
	except Exception:
		from kamra.privacy import log_error_scrubbed
		log_error_scrubbed(title="Room levy: booked total not refreshed", message=reservation,
		                   reference_doctype="Reservation", reference_name=reservation)
		return
	if billed:
		from kamra.kamra.doctype.reservation.reservation import Reservation
		Reservation.refresh_pack_levy(reservation)


def installed_occupant_fields(pack, doctype: str) -> list[dict]:
	"""The declared occupant fields whose column exists on `doctype`: a pack
	may declare more than the site has installed, and those are ignored."""
	meta = frappe.get_meta(doctype)
	return [f for f in occupant_fields(pack) if meta.has_field(f["fieldname"])]


def holder_fields(pack) -> list[dict]:
	"""The fields asked once for the booking holder: holder True ones stored on
	Guest, holder "stay" ones on Reservation. Each carries its "store"."""
	out = []
	for f in installed_occupant_fields(pack, "Guest"):
		if f.get("holder") is True:
			out.append({**f, "store": "Guest"})
	for f in installed_occupant_fields(pack, "Reservation"):
		if f.get("holder") == "stay":
			out.append({**f, "store": "Reservation"})
	return out


def guest_form_fields(pack, doctype: str) -> list[dict]:
	"""The installed occupant fields the guest's own pre-check-in page may
	ask: a field declared with "guest_form": False stays desk-only.
	`"guest_form": "with_companions"` stays in the list; the page shows it
	only when the party has companions."""
	return [f for f in installed_occupant_fields(pack, doctype) if f.get("guest_form", True) is not False]


def guest_form_holder_fields(pack) -> list[dict]:
	"""holder_fields the guest's pre-check-in page may ask (not guest_form False).
	`"guest_form": "with_companions"` is kept for the page to hide alone."""
	return [f for f in holder_fields(pack) if f.get("guest_form", True) is not False]


GUEST_FORM_CORE_FIELDS = ("first_name", "last_name", "date_of_birth", "gender")


def guest_form_core(pack) -> tuple[str, ...]:
	"""Core Guest fields the pack wants on the pre-check-in page, from its
	optional GUEST_FORM_CORE. Only plain personal details qualify: never an
	ID number or a document, which the page handles on its own."""
	asked = getattr(pack, "GUEST_FORM_CORE", None) or ()
	return tuple(f for f in dict.fromkeys(asked) if f in GUEST_FORM_CORE_FIELDS)


def has_guest_form(pack) -> bool:
	"""Whether the pack asks its own fields on the pre-check-in page. That page
	and its save then follow the pack, and the property's "full details" switch
	(precheckin_full_details) does not apply."""
	return bool(guest_form_core(pack) or guest_form_holder_fields(pack)
	            or guest_form_fields(pack, "Stay Occupant"))


def guest_form_notice(pack) -> str | None:
	"""A line the pack shows on the pre-check-in page (e.g. why the register
	asks these details), from its optional GUEST_FORM_NOTICE, translated."""
	from frappe import _
	text = getattr(pack, "GUEST_FORM_NOTICE", None)
	return _(text) if text else None


def occupant_id_needed(pack, res, row) -> bool:
	"""Whether the guest's pre-check-in page asks this occupant for an ID,
	and so whether its save keeps one (kamra.public_api uses this for both,
	so the page never asks for an ID the save would drop).

	The pack's occupant_needs_id hook decides when it answers. Otherwise the
	core rule: a minor is exempt unless the register keeps a minor's ID of
	the row's nationality. The age is the best the page has - the desk's
	confirmed `age`, else the `guest_stated_age` the guest typed - so a
	stated child is not asked online. The desk still decides at check-in on
	the confirmed age only (kamra.checkin._ids, which keeps its own copy of
	this rule: change the two together) and may then ask for the ID there."""
	hook = occupant_needs_id(pack, res, row)
	if hook is not None:
		return bool(hook)
	age = row.age or row.get("guest_stated_age") or None
	return not (is_minor(pack, age) and not minor_id_kept(pack, row.nationality))


def validate_occupant_value(field: dict, value) -> str | None:
	"""A pack occupant field's value, checked against its type and normalised
	to what is stored; empty is None. Throws when it is not acceptable."""
	from frappe import _
	from frappe.utils import getdate
	text = "" if value is None else str(value).strip()
	if not text:
		return None
	label = _(field.get("label") or field["fieldname"])
	kind = field.get("fieldtype")
	if kind == "Date":
		try:
			return str(getdate(text))
		except Exception:
			frappe.throw(_("{0}: not a valid date.").format(label))
	if kind == "Select":
		if text not in (field.get("options") or []):
			frappe.throw(_("{0}: pick one of the listed options.").format(label))
		return text
	if kind == "Link":
		if not field.get("options"):
			frappe.throw(_("{0}: this field has no list to pick from.").format(label))
		if not frappe.db.exists(field.get("options"), text):
			frappe.throw(_("{0}: pick a value from the list.").format(label))
		return text
	# set_value skips validation: keep within the column
	return text[:140]


def instant_payment_modes(pack) -> list[str]:
	return list(getattr(pack, "INSTANT_PAYMENT_MODES", None) or [])


def payment_modes(pack) -> list[str]:
	modes = getattr(pack, "PAYMENT_MODES", None) or GENERIC_PAYMENT_MODES
	allowed = (*GENERIC_PAYMENT_MODES, *instant_payment_modes(pack))
	return [m for m in modes if m in allowed]


def cash_denominations(pack) -> list[float]:
	"""The notes and coins a till counts at close (CASH_DENOMINATIONS),
	largest first. Empty where the pack names none: any value is counted."""
	return [float(v) for v in getattr(pack, "CASH_DENOMINATIONS", None) or ()]


def outlet_payment_modes(pack) -> list[str]:
	"""What a bill is settled with at an outlet (POS): cash, card, bank
	transfer and the pack's instant modes. A restaurant takes a transfer as
	the front desk does. Whatever a pack adds here must also be an option on
	POS Order's Payment Mode."""
	instant = instant_payment_modes(pack)
	return [m for m in payment_modes(pack)
	        if m in ("Cash", "Card", "Bank Transfer") or m in instant]


def other_payment_methods(property: str) -> list[str]:
	"""The property's own ways to pay (#814), one per line in Finance settings,
	e.g. "Alipay via Lakala". They post as Other, non-cash in the till, with
	the name kept on the payment. A name that is already a mode is dropped."""
	from kamra.settings import get_setting
	taken = {*CORE_PAYMENT_MODES, *payment_modes(pack_for(property)), "UPI",
	         "QRIS", "Alipay", "WeChat Pay"}
	out: list[str] = []
	for line in str(get_setting(property, "other_payment_methods") or "").splitlines():
		name = " ".join(line.split())[:40]
		if name and name not in taken and name not in out:
			out.append(name)
	return out[:20]


def resolve_payment_mode(property: str, mode: str | None,
                         note: str | None = None) -> tuple[str | None, str | None]:
	"""A property's own method becomes (Other, "<method> · <note>"); any other
	mode comes back as given."""
	if mode and mode not in CORE_PAYMENT_MODES and mode in other_payment_methods(property):
		note = (note or "").strip()
		return "Other", (f"{mode} · {note}" if note else mode)[:140]
	return mode, note


def assert_payment_mode(property: str, mode: str | None) -> None:
	"""Refuse a country's own mode (UPI and alike) where the property's
	pack does not offer it. The shared money writers call this."""
	if not mode or mode in CORE_PAYMENT_MODES:
		return
	modes = payment_modes(pack_for(property))
	if mode not in modes:
		frappe.throw(frappe._("{0} is not a payment mode here. Pick one of: {1}.")
		             .format(mode, ", ".join(modes)))


def default_currency(pack) -> str:
	"""The pack's home currency, for a property that has none set."""
	return getattr(pack, "DEFAULT_CURRENCY", None) or "USD"


def front_desk_vocabulary(pack) -> dict:
	visa = visa_labels(pack)
	return {
		"id_types": id_types(pack),
		# a help line per ID type, e.g. which copy of a national ID is fine
		"id_type_hints": dict(getattr(pack, "ID_TYPE_HINTS", None) or {}),
		"visa_types": visa["types"],
		"visa_section": visa["section"],
		"visa_hint": visa["hint"],
		"visa_number_label": visa["number"],
		"visa_photo_label": visa["photo"],
		"payment_modes": payment_modes(pack),
		"instant_payment_modes": instant_payment_modes(pack),
		"outlet_payment_modes": outlet_payment_modes(pack),
		"default_nationality": getattr(pack, "DEFAULT_NATIONALITY", "") or "",
		"home_nationalities": home_nationalities(pack),
		"adult_age": adult_age(pack),
		"minor_ids": minor_ids(pack),
	}


def financial_year_start(pack, d) -> date:
	"""The first day of the financial year d falls in, from the pack's
	FINANCIAL_YEAR_START (month, day): 1 April 2026 for 10 Feb 2027 where
	the year runs from 1 April (India); 1 January where it has none."""
	from frappe.utils import getdate
	month, day = getattr(pack, "FINANCIAL_YEAR_START", (1, 1))
	d = getdate(d)
	start = date(d.year, month, day)
	return start if start <= d else date(d.year - 1, month, day)


def financial_year(pack, d) -> int:
	"""The year a date's financial year started in: 2026 for 10 Feb 2027
	where the year runs from 1 April (India), 2027 where it is the
	calendar year. Numbering that resets each year uses it."""
	return financial_year_start(pack, d).year


# ── children on the stay register (India DPDP s.9 and alike) ─────────────
# A minor is recorded with name and age only. ID details are kept only where
# registration law asks for them: by default for foreign nationals (Form C,
# TM30 and the like); a pack whose register covers every guest sets
# MINOR_IDS = "all".

def adult_age(pack) -> int:
	return int(getattr(pack, "ADULT_AGE", 18))


def minor_ids(pack) -> str:
	return getattr(pack, "MINOR_IDS", "foreign")


def is_minor(pack, age) -> bool:
	try:
		return age not in (None, "") and int(age) < adult_age(pack)
	except (TypeError, ValueError):
		return False


def is_foreign_national(pack, nationality: str | None) -> bool:
	"""A guest whose stated nationality is not the property country's own
	("Indian" or a passport's "IND" in India). Blank is not foreign: the
	desk has not said. A pack with no home nationality (the generic pack,
	or a property whose country is empty) cannot tell locals from
	foreigners, so nobody is treated as foreign. A pack may list other
	spellings of its own nationality in HOME_NATIONALITY_ALIASES (the
	country's name where the guest page shows it instead of the adjective)."""
	nat = (nationality or "").strip().casefold()
	if not nat:
		return False
	home = {n.casefold() for n in home_nationalities(pack)}
	if not home:
		return False
	return nat not in home


def minor_id_kept(pack, nationality: str | None) -> bool:
	"""May ID details be recorded for a minor of this nationality?"""
	if minor_ids(pack) == "all":
		return True
	home = {n.casefold() for n in home_nationalities(pack)}
	nat = (nationality or "").strip().casefold()
	return bool(nat) and nat not in home


def registration_card_required(pack) -> bool:
	"""Does registration law here expect a signed registration card (GRC)
	for every stay? The default for the guided check-in's GRC step."""
	return bool(getattr(pack, "REGISTRATION_CARD_REQUIRED", False))


def privacy_terms(pack) -> dict:
	"""Who a guest complains to, and the statutory guest report (if any)
	the hotel files - for the privacy notice where data is collected."""
	return {
		"privacy_authority": getattr(pack, "PRIVACY_AUTHORITY", None)
		                     or "your local data protection authority",
		"guest_report": getattr(pack, "GUEST_REPORT", None),
		"adult_age": adult_age(pack),
		# languages a guest may read the notice in besides the page's own
		"notice_languages": list(getattr(pack, "NOTICE_LANGUAGES", None) or []),
	}


def validate_id_type(property: str | None, id_type: str | None):
	"""An ID type must be one this property's country recognises. Values
	already on file are never re-checked - only new writes."""
	if not id_type:
		return
	allowed = id_types(pack_for(property))
	if id_type not in allowed:
		frappe.throw(
			frappe._("Unknown ID type {0}. Use one of: {1}.").format(
				id_type, ", ".join(allowed)))


def validate_visa_type(property: str | None, visa_type: str | None):
	"""A visa / entry-document type must be one this property's country
	pack lists. Empty clears the field; India alone accepts OCI Card."""
	if not visa_type:
		return
	allowed = visa_types(pack_for(property))
	if visa_type not in allowed:
		frappe.throw(
			frappe._("Pick a visa type: {0}.").format(
				", ".join(frappe._(v) for v in allowed)))


# ── country integrations: payment gateways, tax returns, verification ────
# The core keeps the entry points (create a link, settle it, export a
# return, check an ID); the pack decides whether the country has the
# integration at all and which provider runs it.


def _not_offered(what: str):
	frappe.throw(frappe._("{0} is not available for this property's country.")
	             .format(what))


def payment_gateways(pack) -> list[str]:
	"""Online gateways the desk may configure in this country."""
	if not getattr(pack, "payment_provider", None):
		return []
	return list(getattr(pack, "PAYMENT_GATEWAYS", None) or [])


def _provider(pack, gateway: str | None):
	if not gateway or gateway not in payment_gateways(pack):
		_not_offered(frappe._("The {0} payment gateway").format(gateway or "online"))
	return pack.payment_provider(gateway)


def create_gateway_link(pack, settings, **link) -> tuple[str, str]:
	"""A live payment link on the property's own gateway account.
	Returns (link id, url)."""
	return _provider(pack, settings.gateway).create_link(settings, **link)


def test_gateway_link(pack, gateway: str | None, link_id: str) -> str:
	"""Where a test-mode link points - nothing is charged."""
	return _provider(pack, gateway).test_link(link_id)


def gateway_info(pack, gateway: str | None) -> dict:
	"""What Settings shows beside the keys: webhook URL, signup link."""
	return _provider(pack, gateway).info()


def _gateway_provider_any(gateway: str):
	"""The provider for a gateway name, from whichever pack offers it. A
	webhook names its gateway before it names a property."""
	mapping = frappe.get_hooks("kamra_localization") or {}
	for target in mapping.values():
		path = target[-1] if isinstance(target, (list, tuple)) else target
		try:
			pack = importlib.import_module(path)
		except ModuleNotFoundError:
			continue
		if gateway in payment_gateways(pack):
			return pack.payment_provider(gateway)
	return None


def _payment_property(folio: str | None) -> str | None:
	"""The property a payment reference belongs to. A banquet milestone link
	carries "VB:<function>:<term>" (kamra.banquet_ops)."""
	if (folio or "").startswith("VB:"):
		return frappe.db.get_value("Venue Booking", folio[3:].partition(":")[0], "property")
	return frappe.db.get_value("Folio", folio, "property") if folio else None


def parse_payment_webhook(gateway: str, payload: bytes, headers: dict,
                          settings_for, query: dict | None = None) -> dict | None:
	"""A gateway's "paid" callback, verified against the property's own
	keys. Returns {folio, property, link_id, amount}, or None when the
	event is not a payment we act on. A bad signature raises."""
	provider = _gateway_provider_any(gateway)
	if not provider:
		return None
	# a gateway whose callback does not name the folio: it verifies the call
	# and finds the folio itself (Mercado Pago). The folio must belong to a
	# hotel whose secret signed the call; any other is ignored, not refused,
	# because the gateway would send a refused call again for days
	if hasattr(provider, "read_webhook"):
		paid = provider.read_webhook(payload, headers, query or {})
		if not paid:
			return None
		signed_for = paid.pop("signed_for")
		property = _payment_property(paid["folio"])
		currency, part_refunded = paid.pop("currency", None), paid.pop("part_refunded", False)
		foreign = bool(currency and property and currency != (
			frappe.db.get_value("Property", property, "currency") or currency))
		if foreign or property not in signed_for or gateway not in payment_gateways(pack_for(property)):
			if property:
				# the guest has paid and the gateway will not say so again:
				# leave it where the hotel looks
				from kamra.savings import log_action
				log_action("payment_link_not_posted", None, None, property,
				           rationale=f"{gateway} reports {paid['link_id']} paid for {paid['folio']}, "
				                     f"but it was not posted: the notice does not match this "
				                     f"hotel's payment gateway settings. Check Settings, "
				                     f"Payments and post it by hand",
				           agent_name="Payments", channel="API")
			return None
		if part_refunded:
			# normally the paid notice came first and this one posts nothing new;
			# if it did not, the full amount posts and the refund is still to enter
			from kamra.savings import log_action
			log_action("payment_link_refunded", "Folio", paid["folio"], property,
			           rationale=f"{gateway} reports {paid['link_id']} partly refunded. "
			                     f"Record the refund on the bill if it is not there yet",
			           agent_name="Payments", channel="API")
		return {**paid, "property": property}
	folio = provider.webhook_folio(payload)
	property = _payment_property(folio)
	if not property:
		return None
	if gateway not in payment_gateways(pack_for(property)):
		return None
	settings = settings_for(property)
	if settings.gateway != gateway:
		frappe.throw(frappe._("This property does not take payments through {0}.")
		             .format(gateway), frappe.PermissionError)
	paid = provider.verify_webhook(settings, payload, headers)
	if not paid:
		return None
	return {"folio": folio, "property": property, **paid}


def tax_return_rows(pack, property: str | None, from_date: str, to_date: str):
	fn = getattr(pack, "tax_return_rows", None)
	if not fn:
		_not_offered(frappe._("The tax return export"))
	return fn(property, from_date, to_date)


def verify_tax_id(pack, property: str, tax_id: str, business_name: str = ""):
	if not verify_released():
		frappe.throw(frappe._("Kamra Verify isn't available yet."))
	fn = getattr(pack, "verify_tax_id", None)
	if not fn:
		_not_offered(frappe._("Tax ID verification"))
	return fn(property, tax_id, business_name)


def verify_guest_id(pack, property: str, guest: str, id_type: str,
                    consent: int = 0):
	if not verify_released():
		frappe.throw(frappe._("Kamra Verify isn't available yet."))
	fn = getattr(pack, "verify_guest_id", None)
	if not fn:
		_not_offered(frappe._("Guest ID verification"))
	return fn(property, guest, id_type, consent)


def verify_released() -> bool:
	"""Kamra Verify isn't released yet: its hub service isn't live. Until it
	is, every Verify button, the Settings page and the endpoints stay off
	unless a site opts in with `kamra_verify_enabled: 1` in site config."""
	return bool(frappe.conf.get("kamra_verify_enabled"))


def integrations(pack) -> dict:
	"""Which country integrations this property has - so the desk shows a
	Verify button or a gateway picker only where they exist."""
	verify = verify_released()
	return {
		"payment_gateways": payment_gateways(pack),
		"tax_return": bool(getattr(pack, "tax_return_rows", None)),
		"verify_tax_id": verify and bool(getattr(pack, "verify_tax_id", None)),
		"verify_guest_id": verify and bool(getattr(pack, "verify_guest_id", None)),
	}


def supported_countries() -> list[dict]:
	"""Countries with a dedicated pack, and what picking one sets up - the
	setup wizard and Settings offer these. Anything else runs on the
	generic pack with the currency the operator chooses."""
	mapping = frappe.get_hooks("kamra_localization") or {}
	out = []
	for country, target in mapping.items():
		path = target[-1] if isinstance(target, (list, tuple)) else target
		try:
			pack = importlib.import_module(path)
		except ModuleNotFoundError:
			continue
		ctx = pack.invoice_context(frappe._dict(name=None))
		out.append({
			"country": country,
			"currency": getattr(pack, "DEFAULT_CURRENCY", None),
			"timezone": getattr(pack, "DEFAULT_TIMEZONE", None),
			"tax_label": ctx.get("tax_label"),
			"tax_id_label": ctx.get("tax_id_label"),
		})
	return sorted(out, key=lambda c: c["country"])


# ── statutory e-invoicing hooks ──────────────────────────────────────────
# A pack that must report invoices to its tax authority (Saudi ZATCA, and
# tomorrow others) implements on_invoice_issued / on_invoice_cancelled /
# on_pos_bill_paid. The core calls these after the bill is final; a
# failure is logged loudly but never stops the desk closing a bill - the
# record can be regenerated, a guest kept waiting at checkout cannot.


def _hook(pack, name, *args):
	fn = getattr(pack, name, None)
	if not fn:
		return None
	# all-or-nothing: a half-written record would fork the invoice chain
	sp = f"einv_{name}"
	frappe.db.savepoint(sp)
	try:
		return fn(*args)
	except Exception:
		frappe.db.rollback(save_point=sp)
		frappe.log_error(title=f"e-invoicing: {name} failed")
		return None


def room_levy_lines(pack, reservation, night) -> list[dict] | None:
	"""The room levy a pack bills itself for one night of a stay (a tourist
	tax per guest, with its own exemptions and caps), as folio lines
	[{description, qty, rate, amount, occupant}]: amounts before tax and never
	taxed. None (a pack without `room_levy_lines(reservation, night)`, or one
	that leaves this stay alone) keeps the property's own levy, a % or a fixed
	amount. An empty list: nothing is due that night, and nothing else is
	charged in its place."""
	from frappe.utils import getdate

	fn = getattr(pack, "room_levy_lines", None)
	if not fn:
		return None
	lines = fn(reservation, getdate(night))
	if lines is None:
		return None
	return [{"description": str(x.get("description") or ""),
	         "qty": x.get("qty") or 1,
	         "rate": round(float(x.get("rate") or 0), 2),
	         "amount": round(float(x.get("amount") or 0), 2),
	         "occupant": str(x.get("occupant") or "")} for x in lines]


def room_levy_by_pack(pack, property) -> bool:
	"""True when the pack bills this property's room levy through
	room_levy_lines (optional pack hook `bills_room_levy(property)`): the
	property's own % settings - rates that include the levy, extras that
	carry it, a voucher's share of it - then do not apply. A pack without
	the hook leaves the levy to the property."""
	fn = getattr(pack, "bills_room_levy", None)
	return bool(fn and fn(property))


def room_levy_estimate(pack, property, check_in, check_out, adults, children) -> dict | None:
	"""{night: amount} of the levy the pack expects from a party of `adults`
	and `children` (billable) over [check_in, check_out), for a quote with no
	booking behind it (optional pack hook `room_levy_estimate`). None when the
	pack has no hook or cannot estimate this stay. A booking never uses it: its
	quote takes the pack's real lines (room_levy_nights)."""
	from decimal import ROUND_HALF_UP, Decimal

	fn = getattr(pack, "room_levy_estimate", None)
	if not fn:
		return None
	out = fn(property, str(check_in), str(check_out), int(adults or 0), int(children or 0))
	if out is None:
		return None
	cent = Decimal("0.01")
	return {str(night): float(Decimal(str(amount or 0)).quantize(cent, rounding=ROUND_HALF_UP))
	        for night, amount in out.items()}


def room_levy_nights(pack, reservation) -> dict | None:
	"""{night: amount} of the pack's levy over every night of the stay as it
	stands (room_levy_lines summed): what the quote charges and the folio will
	post. None when the pack leaves the levy to the property."""
	from decimal import Decimal

	from frappe.utils import add_days, getdate

	if not getattr(pack, "room_levy_lines", None) or not reservation.get("check_in_date") \
			or not reservation.get("check_out_date"):
		return None
	night, end = getdate(reservation.check_in_date), getdate(reservation.check_out_date)
	end = max(end, getdate(add_days(night, 1)))  # day use bills its one date
	out = {}
	while night < end:
		lines = room_levy_lines(pack, reservation, night)
		if lines is None:
			return None
		out[str(night)] = float(sum((Decimal(str(x["amount"])) for x in lines), Decimal(0)))
		night = getdate(add_days(night, 1))
	return out


def fiscal_invoicing(pack) -> bool:
	"""False when the pack's closed bill is not a fiscal invoice (the number
	is a plain reference and on_invoice_issued is not called)."""
	return bool(getattr(pack, "FISCAL_INVOICING", True))


def on_invoice_issued(pack, folio_name: str):
	return _hook(pack, "on_invoice_issued", folio_name)


def on_invoice_cancelled(pack, folio_name: str, invoice_number: str,
                         reason: str):
	return _hook(pack, "on_invoice_cancelled", folio_name, invoice_number,
	             reason)


def on_pos_bill_paid(pack, order_name: str, tax_rate: float):
	return _hook(pack, "on_pos_bill_paid", order_name, tax_rate)


def on_pos_refund(pack, refund_name: str):
	"""Money went back on a paid outlet bill (kamra.pos_refunds)."""
	return _hook(pack, "on_pos_refund", refund_name)


def invoice_title(pack) -> str:
	"""What a settled bill is called. "Tax Invoice" only where the law asks
	for those words (a pack sets INVOICE_TITLE); everywhere else "Invoice"."""
	return getattr(pack, "INVOICE_TITLE", "Invoice")


def invoice_print_block(pack, source_doctype: str, source_name: str,
                        number: str | None = None):
	"""Whatever the authority requires ON the printed bill (ZATCA's QR and
	bilingual title) - None where nothing is required."""
	return _hook(pack, "invoice_print_block", source_doctype, source_name,
	             number)
