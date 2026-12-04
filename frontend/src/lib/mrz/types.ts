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
  /** the country pack's guest-form fields, by fieldname */
  pack: Record<string, string>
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
}
