# Piano: portare il fork da Kamra 2.8.6 a 2.8.8

Scritto il 9 dicembre 2026 (Europe/Rome). Nessuna modifica fatta: è un piano. Base letta: `chore/upstream-2.8.6` = `runtime/main` (`71ebece8f`, codice fermo a `ed160d94d`) e il tag upstream `v2.8.8`.

## Cosa c'è in 2.8.7 e 2.8.8 (27 commit, `v2.8.6..v2.8.8`)

**2.8.7 (5 dicembre)**
- Fatturazione: i conti sommano un importo che qualcuno può pagare (#805, passo 1 di #753).
- Nuova opzione «la tassa di soggiorno vale solo per la camera», così può coprire anche gli extra (#761).
- Prenotazione multi-camera nativa con assegnazione dinamica degli ospiti e titoli sulle carte degli occupanti (#720).
- POS: prezzi di menu che includono tassa e imposta di soggiorno (#762); gli ordini pagati restano sullo schermo cucina (#767).
- SEO: GA4 e Meta Pixel sulle pagine di prenotazione, solo dopo il consenso (#737). Kannada (kn) per staff e ospiti (#808).
- Documentazione: `AGENTS.md`, badge YouTube, selettore versioni.

**2.8.8 (8 dicembre)**
- Front desk: Oggi e Prenotazioni su tutte le strutture, con filtro per proprietario (#824). Alipay e WeChat Pay per la Cina (#823).
- Correzioni: chi paga la camera paga anche la sua imposta di soggiorno (#837); prezzo del day-use nel preventivo (#848); `cancel_reservation` libera un hold non pagato (#834); contatori ospiti e notti più larghi in Nuova prenotazione (#832); Channex scarica, salva e conferma le prenotazioni in arrivo (#825); «adulti» e «bambini» per esteso (#822).

Non ci sono voci in `patches.txt`, ma 11 JSON di doctype cambiano (tra cui `reservation`, `property`, `pos_order`, `pos_outlet`, `folio_payment`, `stay_addon`): serve `bench migrate`.

## Rischi per quello che abbiamo costruito

| Area | Rischio | Come lo controlliamo |
| --- | --- | --- |
| Pre-check-in e compagni | `PublicCheckin.tsx`, `MrzScan.tsx` e gli occupanti in `public_api.py`/`checkin.py` non hanno cambiamenti upstream sugli occupanti, ma la prenotazione multi-camera tocca occupanti e `reservation.json` | rifare la prova a due ospiti (`RES-2026-00149` tipo) dopo il merge |
| Imposta di soggiorno | #761, #837, #762 cambiano la logica dell'imposta (`pricing.py`, `folio.py`); il pack Italia la usa | eval nuovi `t_company_room_levy` e `t_multi_room_booking`, suite `pms_italia`, controllo a mano di una prenotazione con imposta |
| Interfaccia del pack | `localization/__init__.py` cambia di 4 righe; il pack Italia dipende da `from_core`, `HOME_NATIONALITY_ALIASES`, `document_text_to_fields` | suite `pms_italia` (318 test) |
| Traduzioni | upstream ha toccato de/es e aggiunto kn | conflitto atteso, vedi sotto |
| SPA e service worker | gli asset hashati cambiano sempre; `kamra/www/kamra-sw.min.js` è toccato da entrambi | ricompilare, controllare che la correzione del service worker del fork (cache delle risposte 404) sia ancora presente |

## Conflitti previsti (prova a secco con `git merge-tree`, nessun file toccato)

Sei file in conflitto, tutti di unione semplice:
1. `kamra/api.py`: import da `localization`. Tenere entrambi: `holder_fields`, `installed_occupant_fields` (nostri) e `levy_for_screen` (upstream).
2. `kamra/scripts/eval_harness.py`: la tupla in `execute()`. Tenere i nostri controlli e aggiungere `t_multi_room_booking`, `t_company_room_levy`. Modificare a mano, non passare da ruff-format.
3. `frontend/src/i18n/languages.json`: unire la lista (upstream aggiunge `kn`).
4. `frontend/src/i18n/catalog.csv`: tre blocchi.
5. `frontend/src/i18n/locales/de.json`
6. `frontend/src/i18n/locales/es.json`: i nostri testi della pagina ospite si sommano a quelli upstream. Controllare che le chiavi tengano i segnaposto `{n}` e rilanciare i controlli i18n (`npm run i18n:check`).

Il resto si fonde da solo (es. `App.tsx`, `money.ts`, `localization/__init__.py`, `public_api.py`, `folio.py`).

## Passi, in ordine

0. **Sicurezza**
   - Branch di backup sul fork: `backup/runtime-main-2.8.6` sul tip `71ebece8f`.
   - Backup del DB: `bench --site kamra.test backup --with-files`.
   - Cancellare le righe `Schedina Alloggiati` lasciate dalle prove dal vivo, altrimenti 4 test falliscono.
1. **Branch di lavoro** dal worktree `~/GIT/kamra-upstream-286`: `git switch -c chore/upstream-2.8.8`. Il symlink del bench resta lo stesso; per tornare indietro basta `git switch chore/upstream-2.8.6`.
2. **Merge** del tag `v2.8.8` come merge commit (non rebase), risolvendo i 6 conflitti sopra.
3. **Frontend**: `npm ci` se il lockfile è cambiato, poi `npm run build`, e committare `kamra/public/frontend`. Verificare `index.html` (`/assets/kamra/frontend/assets/`) e il service worker.
4. **Docs**: rigenerare i riferimenti con `python3 gen_api.py` e `python3 gen_mcp_tools.py` in `docs-site/`, come nel passo 2.8.6.
5. **Migrazione**: Redis a mano (11000 e 13000, niente `bench start`), poi `bench --site kamra.test migrate`.
6. **Verifiche**
   - Eval harness: oggi 371 controlli con solo `channel manager` rosso; dopo il merge se ne attendono 373, con la stessa sola eccezione.
   - Suite `pms_italia`: 318 ok.
   - Test unitari di Kamra come in CI: `test_banquet`, `test_night_audit`, `test_ledger_audit`, `test_folio_leaks`, `test_bill_settlement`, `test_health`, `test_scheduled_jobs`, poi `frontdesk_eval` (13/13).
   - `python kamra/scripts/marketplace_install_check.py`.
7. **Prova a mano** con telefono, cavo e tunnel `adb`, riportando `RES-2026-00148` e `RES-2026-00149` a `Not Started`: pre-check-in con titolare e compagno, firma e invio; poi controllo dei dati scritti. Controllare anche a mano l'imposta di soggiorno su una prenotazione.
8. **Push**: `git push origin HEAD:chore/upstream-2.8.8 HEAD:runtime/main` dal worktree, senza force (sarà un fast-forward del tip attuale). Mai verso `Kamra-PMS/kamra-pms`.
9. **Chiusura**: aggiornare `prossimi-sviluppi-kamra.plan.md` (il punto «upstream» diventa fatto) e la memoria del progetto.

## Rollback

- Prima del push: `git switch chore/upstream-2.8.6` e `bench restore` del backup del passo 0.
- Dopo il push: `runtime/main` si riporta a `71ebece8f` con un push con lease, solo su tua richiesta esplicita; branch di backup già pronto.

## Cosa NON fare

- Non allinearsi a `upstream/develop` (oggi `9c7875e55`, oltre il tag): si porta solo il tag `v2.8.8`.
- Non lanciare `but pull` e non toccare il checkout GitButler `~/GIT/kamra-pms`.
- Non passare `eval_harness.py` da ruff-format.
- Non committare `pms-italia/spikes/`.
- Non fondere né ribasare `payments`: resta sul branch `develop`.

## Stima

Sessione unica di 1-2 ore: merge e risoluzione circa 20 minuti, build e docs circa 10, migrazione e verifiche automatiche circa 20, prova a mano dal telefono circa 30.

## Esito (9 dicembre 2026)

Eseguito il 9 dicembre. Merge `1e7352a2a` su `runtime/main` e sul nuovo branch `chore/upstream-2.8.8`; backup di `runtime/main` precedente in `backup/runtime-main-2.8.6` (`07c652816`) e DB salvato in `sites/kamra.test/private/backups` (20261209_161628).

- Conflitti: 6, risolti per unione. `languages.json` resta quello del fork con le 5 lingue della pagina ospite (il kannada non è offerto); `catalog.csv` rigenerato con `i18n:extract`; de/es uniti chiave per chiave (le chiavi che il fork aveva tolto restano tolte).
- `bench migrate` ok. Eval 375/376 (solo `channel manager`), `pms_italia` 318 ok, `frontdesk_eval` 13/13, `marketplace_install_check` ok, test unitari ok salvo `test_banquet` (1 fallimento: si aspetta «Rupees», il sito locale è in EUR; test e codice non cambiati da upstream, non confermato sul codice vecchio).
- Prova dal telefono con titolare e compagno su `RES-2026-00149`: dati scritti identici a prima del merge. Imposta di soggiorno: preventivo con 3 euro a persona a notte e 2 notti dà 12 euro, con 5 per cento della camera dà 12 euro; il preventivo senza imposta resta 264 euro. Prova fatta in una transazione annullata.
- `npm run i18n:check` falliva già prima del merge sul nostro codice: gli errori veri erano 31 (de 10, ta 18, pt 3), non 40 (il primo conteggio contava anche i segnaposto ripetuti, che il controllo ignora). Sistemato il 9 dicembre in `71e71d82e`: de e ta usano `{product}` al posto di «Kamra» scritto a mano, le 3 voci pt sono riscritte con `{product}` (la riscrittura più lunga, quella del conto economico, va riletta da un madrelingua). Ora il controllo passa. La CI non lo esegue.
- Nota: sulla struttura di prova `Hotel Elba Demo` `room_levy_taxable` è 1 (l'imposta entra nella base dell'IVA). Per l'imposta di soggiorno italiana è da verificare con chi tiene la contabilità.
- Le prove dal vivo lasciano righe `Schedina Alloggiati` nel DB: cancellarle prima di lanciare la suite `pms_italia`.
- Dopo l'update (9 dicembre): il commit `c4aa5b826` aggiunge la conferma del numero documento e il controllo della nazionalità ICAO (prova MIDV-500, vedi `prossimi-sviluppi-kamra.plan.md`). Eval 375/376 con la nuova verifica inclusa.
- 10 dicembre: revisione degli endpoint pubblici e dei permessi (`5cfaedc91`, `e98a4f724`); dettagli in `prossimi-sviluppi-kamra.plan.md`. Eval 378/379, sempre solo `channel manager`.
- 11 dicembre: nessuna nazionalità predefinita e codice MRZ grezzo (`5005577ee`, `dd5168df7`), rate limit sulle letture ospite, tipo documento MRZ non fidato se diverso da `P` (`b0e8a486e`), seconda prova MIDV-500 con i campi del pack; dettagli in `prossimi-sviluppi-kamra.plan.md`. Eval 380/381, sempre solo `channel manager`.
- 11 dicembre: prova sui fac-simile PRADO (AT, BE, CH, DE, FR, LU, NL) e commit `9236aa231` (numeri lunghi, vecchia carta francese, `PP`/`PM`, carte ritagliate); dettagli in `prossimi-sviluppi-kamra.plan.md`. Eval 381/382, sempre solo `channel manager`.
- 11 dicembre: italiano completo (staff `2aa903cf5`, server `774e9bca6`), francese del pre-check-in (`b482b690b`) e lingua passata alla lettura del documento; dettagli in `prossimi-sviluppi-kamra.plan.md`. Eval 382/383, sempre solo `channel manager`.
- 11 dicembre: il lettore rifiuta un numero di documento lungo senza seguito (`e623d973b`, carta olandese `378598`); dettagli in `prossimi-sviluppi-kamra.plan.md`.
- 11 dicembre: aggiornamento a Kamra 2.8.9 (fusione `da60908fd`, pubblicata con `5c86ed41b`); backup in `backup/runtime-main-2.8.8`; dettagli, conflitti e prove in `prossimi-sviluppi-kamra.plan.md`, sezione «Aggiornamento a Kamra 2.8.9». Eval 394/395, sempre solo `channel manager`.
