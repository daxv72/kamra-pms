"""The self check-in link is only marked sent when a message really went out."""

from __future__ import annotations

from unittest.mock import patch

import frappe
from frappe.utils import add_days, nowdate

from kamra.api import send_precheckin_link
from kamra.prearrival import run_prearrival_outreach
from kamra.tests.audit_fixtures import (PROP_A, AuditTestCase, make_guest,
                                        make_property, make_reservation, make_room_type)


class TestPrecheckinLink(AuditTestCase):
	def setUp(self):
		super().setUp()
		make_property(PROP_A, auto_send_checkin_links=1)
		frappe.db.delete("Channel Provider Connection", {"property": PROP_A})
		# these tests assume no mail, whatever the site is configured with
		p = patch("kamra.api._outgoing_mail_ready", return_value=False)
		p.start()
		self.addCleanup(p.stop)
		rt = make_room_type(PROP_A)
		# arriving tomorrow: the daily run looks ahead from today
		tomorrow = add_days(nowdate(), 1)
		self.res = make_reservation(PROP_A, rt, tomorrow, add_days(tomorrow, 1),
		                            guest=make_guest(phone="+919800000001")).name

	def _marked(self):
		return frappe.db.get_value("Reservation", self.res, "precheckin_link_sent")

	def test_no_channel_gives_the_link_but_does_not_mark_it_sent(self):
		out = send_precheckin_link(self.res)
		self.assertFalse(out["sent"])
		self.assertIsNone(out["channel"])
		self.assertIn("/kamra/checkin/", out["link"])
		self.assertIsNone(self._marked())

	def test_a_dropped_message_is_not_marked_sent(self):
		with patch("kamra.agents_channels.send_outbound",
		           return_value={"sent": False, "reason": "provider_error"}):
			self.assertFalse(send_precheckin_link(self.res)["sent"])
		self.assertIsNone(self._marked())

	def test_a_delivered_message_is_marked_sent(self):
		with patch("kamra.agents_channels.send_outbound",
		           return_value={"sent": True, "provider": "Meta Business"}):
			out = send_precheckin_link(self.res)
		self.assertTrue(out["sent"])
		self.assertEqual(out["channel"], "WhatsApp")
		self.assertIsNotNone(self._marked())

	def test_the_daily_run_skips_a_hotel_with_no_whatsapp_line(self):
		with patch("kamra.api.send_precheckin_link") as send:
			run_prearrival_outreach(horizon_days=2)
		self.assertNotIn(self.res, [c.args[0] for c in send.call_args_list])

	def test_the_daily_run_sends_and_marks_once_a_line_is_connected(self):
		frappe.get_doc({"doctype": "Channel Provider Connection", "property": PROP_A,
		                "channel": "WhatsApp", "provider": "Custom",
		                "active": 1}).insert(ignore_permissions=True)
		with patch("kamra.agents_channels.send_outbound",
		           return_value={"sent": True, "provider": "Custom"}):
			run_prearrival_outreach(horizon_days=2)
		self.assertIsNotNone(self._marked())


class TestPrecheckinLinkByEmail(AuditTestCase):
	def setUp(self):
		super().setUp()
		make_property(PROP_A, auto_send_checkin_links=1, email="desk@hotel.test")
		frappe.db.delete("Channel Provider Connection", {"property": PROP_A})
		self.rt = make_room_type(PROP_A)
		self.tomorrow = add_days(nowdate(), 1)
		self.res = self._reservation(email="guest@example.com", phone="+919800000002")

	def _reservation(self, **guest_fields):
		return make_reservation(PROP_A, self.rt, self.tomorrow, add_days(self.tomorrow, 1),
		                        guest=make_guest(**guest_fields)).name

	def _row(self):
		return frappe.db.get_value("Reservation", self.res,
		                           ["precheckin_link_sent", "precheckin_link_channel"],
		                           as_dict=True)

	def test_email_first_when_guest_has_email_and_mail_is_configured(self):
		with patch("kamra.api._outgoing_mail_ready", return_value=True), \
		     patch("frappe.sendmail") as mail, \
		     patch("kamra.agents_channels.send_outbound") as wa:
			out = send_precheckin_link(self.res)
		self.assertEqual(out["channel"], "Email")
		self.assertTrue(out["sent"])
		mail.assert_called_once()
		kw = mail.call_args.kwargs
		self.assertEqual(kw["recipients"], ["guest@example.com"])
		self.assertEqual(kw["template"], "precheckin_link")
		self.assertEqual(kw["reply_to"], "desk@hotel.test")
		self.assertEqual(kw["args"]["link"], out["link"])
		self.assertEqual(set(kw["args"]),
		                 {"property_name", "guest_name", "check_in", "check_out", "link"})
		wa.assert_not_called()
		row = self._row()
		self.assertIsNotNone(row.precheckin_link_sent)
		self.assertEqual(row.precheckin_link_channel, "Email")

	def test_email_is_rendered_in_the_property_language(self):
		seen = {}

		def fake(**kw):
			seen["lang"] = frappe.local.lang

		frappe.db.set_value("Property", PROP_A, "booking_language", "it")
		with patch("kamra.api._outgoing_mail_ready", return_value=True), \
		     patch("kamra.languages.public_booking_language", return_value="it"), \
		     patch("frappe.sendmail", side_effect=fake):
			before = frappe.local.lang
			send_precheckin_link(self.res)
		self.assertEqual(seen["lang"], "it")
		self.assertEqual(frappe.local.lang, before)

	def test_template_renders_with_the_link(self):
		html = frappe.render_template(
			"templates/emails/precheckin_link.html",
			{"guest_name": "Ana", "property_name": "Hotel X", "check_in": "2026-12-03",
			 "check_out": "2026-12-04", "link": "https://x.test/kamra/checkin/abc"})
		self.assertIn("https://x.test/kamra/checkin/abc", html)
		self.assertIn("Hotel X", html)

	def test_guest_and_property_names_are_escaped(self):
		html = frappe.render_template(
			"templates/emails/precheckin_link.html",
			{"guest_name": "<b>x</b>", "property_name": "<i>y</i>", "check_in": "2026-12-03",
			 "check_out": "2026-12-04", "link": "https://x.test/kamra/checkin/abc"})
		self.assertIn("&lt;b&gt;x&lt;/b&gt;", html)
		self.assertNotIn("<b>x</b>", html)
		self.assertIn("&lt;i&gt;y&lt;/i&gt;", html)

	def test_no_outgoing_mail_falls_back_to_whatsapp(self):
		with patch("kamra.api._outgoing_mail_ready", return_value=False), \
		     patch("frappe.sendmail") as mail, \
		     patch("kamra.agents_channels.send_outbound",
		           return_value={"sent": True, "provider": "Custom"}):
			out = send_precheckin_link(self.res)
		mail.assert_not_called()
		self.assertEqual(out["channel"], "WhatsApp")
		self.assertEqual(self._row().precheckin_link_channel, "WhatsApp")

	def test_a_failing_email_falls_back_to_whatsapp(self):
		with patch("kamra.api._outgoing_mail_ready", return_value=True), \
		     patch("frappe.sendmail", side_effect=Exception("smtp down")), \
		     patch("kamra.agents_channels.send_outbound", return_value={"sent": True}):
			out = send_precheckin_link(self.res)
		self.assertEqual(out["channel"], "WhatsApp")

	def test_explicit_whatsapp_skips_email(self):
		with patch("kamra.api._outgoing_mail_ready", return_value=True), \
		     patch("frappe.sendmail") as mail, \
		     patch("kamra.agents_channels.send_outbound", return_value={"sent": True}):
			out = send_precheckin_link(self.res, "WhatsApp")
		mail.assert_not_called()
		self.assertEqual(out["channel"], "WhatsApp")

	def test_no_channel_at_all_returns_link_unmarked(self):
		with patch("kamra.api._outgoing_mail_ready", return_value=False):
			out = send_precheckin_link(self.res)
		self.assertFalse(out["sent"])
		self.assertIsNone(out["channel"])
		self.assertIn("/kamra/checkin/", out["link"])
		self.assertIsNone(self._row().precheckin_link_sent)

	def test_outreach_runs_for_properties_without_whatsapp(self):
		with patch("kamra.api._outgoing_mail_ready", return_value=True), \
		     patch("frappe.sendmail"):
			out = run_prearrival_outreach(horizon_days=2)
		self.assertEqual(out["processed"], 1)
		self.assertEqual(self._row().precheckin_link_channel, "Email")

	def test_a_muted_site_is_not_mail_ready_and_falls_through(self):
		from kamra.api import _outgoing_mail_ready
		with patch.dict(frappe.conf, {"mail_server": "smtp.test", "mute_emails": 1}):
			self.assertFalse(_outgoing_mail_ready())
			with patch("frappe.sendmail") as mail, \
			     patch("kamra.agents_channels.send_outbound", return_value={"sent": True}):
				out = send_precheckin_link(self.res)
		mail.assert_not_called()
		self.assertEqual(out["channel"], "WhatsApp")
		with patch.dict(frappe.conf, {"mail_server": "smtp.test", "mute_emails": 0}):
			self.assertTrue(_outgoing_mail_ready())
