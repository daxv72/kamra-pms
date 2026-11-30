"""The product's display name.

Internal identifiers (the `kamra` app, doctypes, routes, endpoints) never
change; only text a person reads does. A site renames the product with
`bench --site <site> set-config kamra_product_name "<Name>"`; unset or blank
it stays "Kamra", so nothing changes for a site that does not opt in.
"""

import frappe

DEFAULT_PRODUCT_NAME = "Kamra"


def product_name() -> str:
	return (frappe.conf.get("kamra_product_name") or "").strip() or DEFAULT_PRODUCT_NAME
