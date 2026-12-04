/** What kamra.public_api.precheckin_mrz_fields answers for the MRZ text the
 *  phone read: the server parses it again and checks every check digit. A date
 *  the document does not give is "". */
export interface MrzServerFields {
  /** nationality: the pack's own for the home country, otherwise the document's 3-letter code */
  core: { first_name: string; last_name: string; date_of_birth: string; gender: string; nationality: string }
  document: {
    id_type: string
    id_number: string
    expiry_date: string
    issuing_state: string
    nationality: string
  }
  /** the country pack's guest-form fields, by fieldname. Link values are codes. */
  pack: Record<string, string>
  /** the name to show for a pack code (Italia, not 100000100). The code stays in pack. */
  pack_labels?: Record<string, string>
  /** street and city read on the back of an Italian CIE. Not stored as a document image. */
  address?: { line?: string; city?: string }
  /** why a place was refused, e.g. birth_mismatch */
  warnings?: string[]
}

/** Kamra's guest id_type for an Alloggiati document code. Empty when the code is empty. */
export function guestIdType(code: string): string {
  if (!code) return ""
  if (code.startsWith("PAS")) return "Passport"
  if (code === "PATEN" || code === "PATNA") return "Driving License"
  if (code === "IDELE" || code === "IDENT" || code === "CIDIP" || code === "CERID") return "Carta d'identità"
  return "Other"
}

/** The values the guest reviewed and accepted ("" = nothing to copy). */
export interface MrzReviewed {
  first_name: string
  last_name: string
  date_of_birth: string
  gender: string
  nationality: string
  id_type: string
  id_number: string
  expiry_date: string
  pack: Record<string, string>
  pack_labels?: Record<string, string>
  address_line?: string
  city?: string
}
