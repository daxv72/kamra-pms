"""Hide the country packs' register fields already stored in the change
history. Safe to run again: a redacted value is left alone."""

from kamra.version_privacy import scrub_all_versions


def execute():
	scrub_all_versions()
