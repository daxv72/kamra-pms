# Glossario italiano — Kamra PMS

Product: hotel property management system (PMS) for Italian hotels. Audience: reception staff, managers, housekeeping, guests (booking engine).

## Fixed renderings (always use these)

| English | Italiano |
|---|---|
| Folio | Conto |
| Front desk | Reception |
| Night audit | Chiusura notturna |
| Room levy / City tax / Tourist tax | Imposta di soggiorno |
| Guest register | Registro ospiti |
| Rate plan | Piano tariffario |
| Booking engine | Motore di prenotazione |
| Check-in / Check-out / Walk-in | Check-in / Check-out / Walk-in (unchanged) |
| Reservation / Booking | Prenotazione |
| Guest | Ospite |
| Room type | Tipologia camera |
| Housekeeping | Housekeeping (module) / Pulizie (task) |
| Property | Struttura |
| Invoice | Fattura |
| Bill | Conto |
| Deposit | Acconto |
| Payment | Pagamento |
| Refund | Rimborso |
| Charge (noun) | Addebito |
| Settle | Saldare |
| Cashier / Shift | Cassa / Turno |
| City ledger | City ledger (unchanged) |
| Availability | Disponibilità |
| Rate | Tariffa |
| Occupancy | Occupazione |
| ADR / RevPAR / OTA | unchanged |
| Channel manager | Channel manager (unchanged) |
| Dashboard | Dashboard |
| Settings | Impostazioni |
| Report | Report |
| Banquet / Event | Banchetto / Evento |
| F&B / Outlet | F&B / Punto vendita |
| Tax / VAT / GST | Imposta / IVA / GST (keep GST as-is) |
| No-show | No-show |
| Upgrade | Upgrade |
| Hold | Opzione (booking hold) |
| Audit log | Registro attività |
| Owner | Proprietario |
| Staff | Personale |

## Style rules

- Placeholders `{0}`, `{1}`, `{n}`, `{name}`, `{product}` etc. and HTML tags (`<b>`, `<br>`, `<a ...>`) copied **verbatim**, never translated; keep every placeholder exactly as many times as in the source.
- No informal "tu" addressing the user directly in UI prose; use imperative/impersonal forms common in Italian SaaS UIs ("Inserisci il nome", "Salva", "Nessun risultato"). Buttons: short imperative forms ("Salva", "Annulla", "Elimina", "Aggiungi").
- Keep leading/trailing spaces and punctuation (" - ", ": ", "…") of the source. English Title Case labels → Italian sentence case ("Room Type" → "Tipologia camera").
- Brand names, codes, acronyms (Kamra, MCP, API, PIN, QR, OTA, GST, CSV, PDF, Stripe, Razorpay…) unchanged.
- Pure codes/identifiers/URLs/format tokens (e.g. "YYYY-MM-DD", "{0}", "₹") stay unchanged.
- Never replace ₹ / $ in the source with €.
