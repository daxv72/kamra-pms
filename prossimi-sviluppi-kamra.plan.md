---
name: Prossimi sviluppi Kamra
overview: >
  Verifica su disco il 9 dicembre 2026 (Europe/Rome). Il fork è già su Kamra 2.8.6:
  origin/runtime/main e origin/chore/upstream-2.8.6 hanno il codice di ed160d94d (era 86470cd56); sopra ci sono solo commit del piano.
  Aggiornato il 9 dicembre a fine giornata: compagni Alloggiati, etichette, traduzioni, prova CIE dal Mac e dal telefono Android chiusi; scanner a scatto.
  pms-italia feat/precheckin-mrz è 45605f2. Il lettore CIE non è più un diff non committato: è nel
  commit 7a0130e5a (Kamra) e nel 6968440 (pms-italia). Si riparte da quei checkout.
  Non si rifà l'update 2.8.6 e non si tocca il workspace GitButler.
todos:
  - id: partire-dai-checkout-giusti
    content: "Lavorare solo su ~/GIT/kamra-upstream-286 (branch chore/upstream-2.8.8, HEAD ultimo commit di codice ed160d94d (sopra solo commit del piano), uguale a origin/runtime/main e origin/chore/upstream-2.8.6) e su ~/GIT/pms-italia (branch feat/precheckin-mrz, HEAD 45605f2, uguale a origin). Il sito kamra.test usa questi due alberi via symlink in ~/GIT/frappe-bench/apps. Non aprire il workspace GitButler ~/GIT/kamra-pms come base di sviluppo."
    status: pending
  - id: non-rifare-286
    content: "Non rifare il passaggio 2.8.2 → 2.8.6, non ricostruire la SPA, non rigenerare i docs API, non ripetere il lease-push di runtime/main. Quei passi sono già su origin negli antenati di 210f52fc1 (86470cd56, 4 dicembre 2026)."
    status: pending
  - id: non-toccare-gitbutler-ne-upstream-pubblico
    content: "Non lanciare but pull sul checkout GitButler ~/GIT/kamra-pms (resta sullo stack 2.8.2; il pull conflictua su index.html). Non pushare il branch locale runtime/main di quel checkout: è fermo a 18ef7ac1d, mentre origin/runtime/main è 210f52fc1. Non pushare verso Kamra-PMS/kamra-pms (remote upstream con push disabilitato). Non committare ~/GIT/pms-italia/spikes/ (foto e laboratorio MRZ, untracked di proposito)."
    status: pending
  - id: compagni-anagrafica-alloggiati
    content: "FATTO (9 dic 2026). Chiave generica from_core nello spec del campo (core resta neutro); pack Italia la usa per it_cognome, it_nome, it_data_nascita. Kamra 7f398a838, pms-italia 41f495b. Dopo la scansione di un compagno, copiare nome, cognome e data di nascita già rivisti dall'ospite nei campi Alloggiati it_nome, it_cognome e it_data_nascita. Oggi applyRead in frontend/src/screens/PublicCheckin.tsx (worktree kamra-upstream-286) riempie full_name, gender, documento e i valori che il server mette in pack; i tre campi del registro non ricevono il nome e la data letti sul documento. Unico writer resta precheckin_submit. Stesso comportamento sul titolare se quei campi del registro sono vuoti dopo la revisione."
    status: completed
  - id: etichette-revisione
    content: "FATTO (9 dic 2026). Controllato: la revisione già mostrava le etichette, nessun codice da scrivere. Sulla pagina ospite controllare che la revisione mostri l'etichetta Alloggiati (ITALIA, comune con provincia, tipo documento) e non il codice nudo (es. 100000100). field_label è già in pms_italia/pack.py dal commit 6968440. Se la pagina è già a posto, chiudere il punto senza altro codice."
    status: completed
  - id: traduzioni
    content: "FATTO (9 dic 2026). Pagina ospite tradotta in de, es, fr (164 stringhe nuove, tono colloquiale), Kamra 210f52fc1. csv pms_italia già coerenti. Resta aperto il francese dell'interfaccia staff e le 303 chiavi mancanti in it.json. Ricontrollare le traduzioni che Dario ha segnato come da rivedere. Il francese dell'interfaccia staff è ancora inglese. Già tradotti i campi del registro e i cinque tipi documento in pms_italia/translations/{en,de,es,fr}.csv. Selettore ospite solo it, en, de, es, fr."
    status: completed
  - id: prova-cie-sul-sito
    content: "FATTO (9 dic 2026). Provata dal Mac con la foto della CIE, esito ok (Dario). Riprovare sul sito locale la prenotazione fittizia RES-2026-00148 (Hotel Elba Demo), link http://127.0.0.1:8000/kamra/checkin/aeb3c251f056cb40d0628c179f8be8c3. CIE italiana: prima il retro (codice fiscale Code 39 e residenza), poi il fronte (COMUNE DI). La foto non deve uscire dal telefono. Health: http://127.0.0.1:8000/kamra/health. Avvio: cd ~/GIT/frappe-bench && PATH=\"/opt/homebrew/bin:$HOME/.venvs/bench/bin:$PATH\" bench serve --port 8000 (non bench start). Non cancellare la prenotazione finché la prova non è finita. Dopo un build della SPA, ricarica forzata."
    status: completed
  - id: suite-pms-italia
    content: "FATTO (9 dic 2026). Rieseguita prima del commit sulle traduzioni: 317 ok. Eval harness 369/370 (solo channel manager, limite noto locale). Dopo le modifiche ai campi dei compagni o alle traduzioni, rieseguire la suite pms_italia sul sito kamra.test. Il 4 dicembre era 317 test ok. Il 9 dicembre i file in pms_italia/tests contano ancora 317 def test_; la suite non è stata rieseguita in questa verifica. payments resta sul branch develop (86fefa9)."
    status: completed
  - id: carte-estere-dopo
    content: "Non bloccare la CIE italiana per le carte estere. Germania, Svizzera, Austria, Francia, Paesi Bassi, Lussemburgo e Belgio hanno già la regola sul MRZ (luogo di nascita = luogo di rilascio = Stato emittente). Prova offline su MIDV-500 fatta il 9 dicembre (vedi «Prova su carte estere»): lettura 7/30, 2 letture sbagliate accettate, mitigate. Mancano FR, BE, NL, LU, CH (PRADO, licenza da verificare) e il fronte per paese."
    status: pending
  - id: upstream-solo-dopo
    content: "FATTO (9 dic 2026): fork su Kamra 2.8.8, merge 1e7352a2a su runtime/main e branch chore/upstream-2.8.8. Solo a ciclo Italia chiuso, decidere se portare il fork oltre 2.8.6. upstream main è taggato v2.8.8 (8 dicembre 2026, 09:39 Europe/Rome). upstream/develop ha il merge della PR #861 (9 dicembre 2026, 08:11 Europe/Rome) e sul file di develop __version__ è ancora 2.8.3. Non è il passo con cui si riprende. Piano di update in piano-update-kamra-2.8.8.plan.md."
    status: completed
isProject: false
---

# Prossimi sviluppi Kamra

Stato al 9 dicembre 2026, a fine giornata (Europe/Rome). Il ciclo Italia del pre-check-in da smartphone è chiuso: lettore CIE, campi Alloggiati dei compagni, etichette di revisione e pagina ospite in cinque lingue sono su origin e provati sul sito locale, anche dal telefono Android con la fotocamera. Restano solo scelte che spettano a Dario.

## Dove siamo

| Repo | Checkout | Branch | Tip su origin |
| --- | --- | --- | --- |
| Kamra (fork `daxv72/kamra-pms`) | `~/GIT/kamra-upstream-286` | `chore/upstream-2.8.8`, uguale a `runtime/main` | `5c86ed41b` (fusione di Kamra 2.8.9 e selettore del tipo documento tradotto; vedi «Aggiornamento a Kamra 2.8.9»). Sopra possono esserci commit dei piani. |
| pms-italia | `~/GIT/pms-italia` | `feat/precheckin-mrz` | `dc3cbcd` (it.csv con le diciture dei documenti) |

Il bench `~/GIT/frappe-bench` (Frappe 16.50.0, sito `kamra.test`) legge questi due alberi via symlink in `apps/`. Kamra è su 2.8.9 upstream più i commit del fork. Il worktree di Kamra è pulito; in pms-italia c'è solo `spikes/` untracked, voluto.

Commit del 9 dicembre sopra il vecchio tip `86470cd56`:

| Commit | Cosa |
| --- | --- |
| `3bfb81247` | il controllo `guest form MRZ` dell'eval harness segue la risposta nuova (`pack_labels`, `address`, `warnings`) |
| `7f398a838` | chiave generica `from_core` nel campo del registro: il core copia nome, cognome e data di nascita rivisti, senza conoscere l'Italia |
| `210f52fc1` | pagina ospite in tedesco, spagnolo e francese (164 stringhe nuove, tono colloquiale) e SPA ricompilata |
| `b4ef32bcf` | riga sul retro «si legge da solo» (poi sostituita da `5f6908a56`) |
| `5f6908a56` | scanner a scatto: fronte, retro e passaporto congelano il fotogramma al tasto «Take the photo», spengono la camera e leggono lo scatto come una foto caricata; frasi «tutto il documento nel riquadro verde» in it, de, es, fr; SPA ricompilata |
| `ed160d94d` | `is_foreign_national` considera `HOME_NATIONALITY_ALIASES` del pack; eval check `t_home_nationality_aliases` |
| `41f495b` (pms-italia) | `it_cognome`, `it_nome`, `it_data_nascita` dichiarano `from_core` |
| `1db0794` (pms-italia) | `HOME_NATIONALITY_ALIASES = ("Italia",)` e test: ITALIA non è straniera |
| `cc14945` (pms-italia) | manuale Alloggiati Web con le pagine delle tabelle ruotate |
| `45605f2` (pms-italia) | README: sezione «Imposta di soggiorno» (Settings > Finance > Fees & levies; spegnere «Tax applies to the levy» se fuori campo IVA) |

Prima di questi, già su origin: il merge 2.8.6 e il lettore CIE (`7a0130e5a` in Kamra, `6968440` in pms-italia).

## Cosa fa oggi il pre-check-in

- Sul telefono, per una CIE italiana, due foto in ordine. Il retro legge il codice fiscale (Code 39, carattere di controllo, omocodia) e la residenza. Il fronte legge «COMUNE DI». Un passaporto è una sola foto della pagina dati.
- Ogni foto si fa allo stesso modo: anteprima con riquadro verde, tasto «Take the photo», fotogramma congelato, camera spenta, lettura OCR dello scatto con spinner e avanzamento (fino a 90 secondi). Prima il retro si leggeva a fotogrammi continui e costringeva a stare fermi; il lettore continuo (`readFrame`) è rimasto nel motore ma la pagina non lo usa più.
- La foto non esce dal telefono: al server arriva solo il testo, e il server lo ricontrolla (`cie_text.py`, Belfiore → luogo).
- `applyRead` copia i valori rivisti nel form. Per i campi del registro usa `from_core`: sul compagno si compilano da soli `it_nome`, `it_cognome` e `it_data_nascita`. `precheckin_submit` resta l'unico writer.
- La revisione mostra le etichette Alloggiati (ITALIA, comune con provincia, tipo documento), non i codici.
- Lingue della pagina ospite: it, en, de, es, fr.

## Verifiche fatte

- Suite `pms_italia`: 317 test ok (prima del commit sulle traduzioni, che cambia solo testi e SPA).
- Eval harness: 369/370. Fallisce solo `channel manager`: valuta di sistema EUR contro un webhook in INR, limite del test locale. In CI è verde.
- `npm run i18n:check` passa dal 9 dicembre (`71e71d82e`): prima falliva su 31 voci con il segnaposto `{product}`.
- `npm run build` ok dopo le traduzioni e dopo lo scanner a scatto. Suite ed eval non rieseguite dopo i commit solo-frontend del pomeriggio.
- Prova a mano il 9 dicembre sulla prenotazione fittizia `RES-2026-00148`, dal Mac, con la foto della CIE caricata da file: esito ok (Dario). Poi prova dal telefono Android (OnePlus CPH2415) via cavo: `adb reverse tcp:8000 tcp:8000` e `http://localhost:8000/kamra/checkin/<token>` in Chrome (localhost è un contesto sicuro, niente certificato). La fotocamera ha funzionato; la lettura è risultata lenta e senza segno di attività, da cui lo scanner a scatto. L'ultima versione a scatto (retro e fronte uguali) è stata pubblicata senza una conferma esplicita della prova completa: in una prima prova l'invio finale non era stato fatto. Poi rifatto: vedi sotto.

## Prova completa dal telefono (9 dicembre 2026, 15:33)

Lettura a scatto (retro, fronte), revisione, consenso, firma e invio dal telefono Android sulla `RES-2026-00148`. Dario ha controllato i dati scritti: corretti.

- Prenotazione: `precheckin_status` `Submitted`, consenso 1, firma salvata (10.554 caratteri), `precheckin_verified_by` vuoto. Nessun occupante.
- Ospite `G-00213`: nome, cognome, data e sesso dal documento, nazionalità ITALIA, tipo documento «Carta d'identità» e numero, indirizzo e città dalla residenza (CAPOLIVERI (LI)), e i codici Alloggiati `it_tipo_documento` IDENT, `it_cittadinanza` 100000100, `it_luogo_nascita` 418079160 (Lamezia Terme, dal codice fiscale), `it_luogo_rilascio` 409049004 (Capoliveri, dal fronte).
- Nessun `Guest ID Document` e nessuna foto salvata, come da decisione.
- La prenotazione resta `Submitted`: per rifare la prova va riportata a `Not Started`.

La scadenza del documento (`id_expiry_date`) non viene salvata e va bene così: il tracciato record Alloggiati non la prevede (verificato da Dario sulla documentazione). `precheckin_submit` non ha il parametro e non serve aggiungerlo.

### Prova con il compagno (9 dicembre 2026, 15:58)

Prenotazione di prova `RES-2026-00149` (Hotel Elba Demo, DBL 101, 10-12 dicembre, 2 adulti, titolare `G-00219`), creata con `kamra.api.create_booking`. Titolare e compagno compilati dal telefono con la CIE, poi firma e invio. Esito: `Submitted`, consenso 1, un occupante.

- La copia `from_core` funziona dal vivo: nell'occupante `it_cognome`, `it_nome` e `it_data_nascita` sono arrivati dal documento letto (non solo dai test).
- Occupante: documento IDENT, `it_cittadinanza` 100000100, `it_luogo_nascita` dal codice fiscale, `it_luogo_rilascio` dal fronte, `from_precheckin` 1.
- Il profilo del titolare è stato riscritto con i dati della CIE (previsto: i dati del titolare vengono dal documento).
- Nazionalità: l'occupante è `Italian` (predefinito del pack), il titolare `ITALIA` (etichetta Alloggiati). Il titolare risultava «straniero» (`is_foreign_national` non conosceva `ITALIA`, quindi il desk mostrava i campi visto). Sistemato: `HOME_NATIONALITY_ALIASES` nel pack Italia (pms-italia `1db0794`) e nel core (Kamra `ed160d94d`), con test ed eval check. Il compagno non ha il problema.
- Le prove dal vivo lasciano righe `Schedina Alloggiati` nel DB di sviluppo e fanno fallire 4 test di `pms_italia` (`test_ui`, `test_jobs`) che assumono la tabella vuota. Cancellate il 9 dicembre; dopo altre prove dal vivo, cancellarle prima di lanciare la suite. Suite 318 ok, eval 370/371.
- Anche `RES-2026-00149` resta `Submitted`: per rifare la prova va riportata a `Not Started`.

## Prova su carte estere (MIDV-500, 9 dicembre 2026)

Senza carte estere in mano, prova offline con il dataset MIDV-500 (CC BY-SA 2.5): 3 documenti tedeschi (`15_deu_id_old`, `16_deu_passport_new`, `17_deu_passport_old`) × 10 condizioni, un fotogramma per video, passati dalla vera pagina ospite (Brave senza finestra). Harness e dati restano fuori dal repo (scratchpad della sessione).

- Lettura: **7 su 30** (tavolo 4/6, sfondo disordinato 2/6, tastiera 1/6, mano 0/6, parziale 0/6, quest'ultimo atteso). Letture riuscite in circa 18-20 s; 1 timeout (112 s).
- Sono video di telefoni vecchi con documenti plastificati lucidi, in condizioni scelte apposta ostili: non misura l'uso reale. Solo documenti tedeschi.
- **2 letture sbagliate accettate su 7.** `17 KA`: numero `C81X0006N` invece di `C01X0006H` (due errori che si compensano nelle cifre di controllo: «cifre valide» non vuol dire «lettura sicura»). `15 CS`: nazionalità `O` invece di `D` (nessuna cifra di controllo la copre).
- Mitigazioni fatte (`c4aa5b826`): la casella di conferma copre ora nome, cognome **e numero del documento**; un codice nazionalità che non è un codice ICAO (`id_scan.ICAO_NATIONALITIES`) viene lasciato vuoto con l'avviso `nationality_unknown`. Eval 375/376, i18n:check e build ok.
- **Seconda prova, con i campi del pack (11 dicembre 2026).** Stessi 30 fotogrammi, stessa lettura (7/30). Su 4 letture complete i campi del pack sono giusti: cittadinanza, luogo di nascita e luogo di rilascio = GERMANIA (regola DE/AT confermata), tipo documento giusto, nazionalità `D`. `15 CS`: nazionalità ora vuota (controllo ICAO), nessuna cittadinanza, la pagina la chiede. `17 CS`: nomi vuoti, pack incompleto. `17 KA`: numero ancora sbagliato (resta alla conferma) e **tipo documento «Diplomatic passport»**: `P<` letto `PD` sulla riga 1, che non ha cifra di controllo.
- Mitigazione (`b0e8a486e`): un codice passaporto diverso da `P` semplice non arriva al pack, il tipo resta da scegliere all'ospite e la risposta porta `document_type_uncertain`. Un passaporto diplomatico vero sceglie il tipo a mano. Check eval aggiunto al test dell'MRZ.
- Non coperto: una nazionalità sbagliata ma valida (es. `DEU` letto `DEN`); un numero sbagliato resta affidato alla conferma dell'ospite. Non verificata la mappatura Alloggiati (luogo di nascita/rilascio, cittadinanza) su carte estere né la regola dei paesi DE e AT con campi del pack.

## Prova sui fac-simile PRADO (11 dicembre 2026)

PRADO blocca i client automatici (controllo anti-bot del Consiglio UE): le immagini le ha scaricate Dario a mano, in `scratchpad/prado/<paese>/{id-card,passport}/` (52 file da 600 px: AT, BE, CH, DE, FR, LU, NL; licenza non verificata, restano fuori dal repo). Passate dalla vera pagina ospite; nessuna verità di riferimento, risultati letti a mano.

- **Passaporti: 20 su 20 letti**, cittadinanza e luoghi giusti ovunque. Il tipo documento mancava su 6: `PP` (AT, LU, NL) e `PM` (CH) sono passaporti ordinari che la regola di `b0e8a486e` scartava; il sesto (DE `341755`) era un vero errore (`P<` letto `PC`) e resta all'ospite.
- **Carte: 1 su 32**, ma metà delle immagini sono fronti senza MRZ. Sui 16 retri due cause: (1) il lettore usa finestre alte il 24% della foto, e con la carta ritagliata ai bordi le tre righe ne occupano oltre il 27%; con un margine si leggevano tutti e 16. (2) Il server rifiutava due formati che il telefono leggeva: numero di documento oltre nove caratteri (carta belga, 12 cifre: la parte restante e la cifra di controllo stanno nel campo facoltativo) e la vecchia carta francese a 2×36 (non è TD2).
- **Fatto (`9236aa231`):** `_long_number` e `_french_id` in `id_scan.py` (tutte le cifre di controllo, composita compresa; nel numero francese le lettere scambiate con cifre, `BS`→`85`); `PP`/`PM` letti come passaporto ordinario (`ORDINARY_PASSPORT_CODES`); nel lettore (`engine.ts`) un secondo tentativo con margine grigio (`withMargin`) solo dopo il primo fallito. Eval: `t_mrz_long_number_and_french_id`, controllo `PP`/`PM`; 381/382, `pms_italia` 318 ok.
- **Esito sulle immagini originali, senza margine:** lette giuste fino ai campi del pack le carte di AT, CH, DE, FR (nuova e vecchia), LU, NL e le due belghe (12 cifre; `UTO` non è uno Stato, quindi nessuna cittadinanza). La vecchia carta francese non ha scadenza nell'MRZ: il campo resta da compilare.
- **Carta olandese `378598` (`e623d973b`):** il telefono accettava una prima riga storpiata (`I<<NLDSPEC1ZU…`) perché per il parser un «<» al posto della cifra di controllo del numero vale «numero lungo». Con solo riempimento nel campo facoltativo la riga è incoerente e il server la rifiutava, lasciando l'ospite bloccato. Nuova `brokenLongNumber` in `engine.ts`: in quel caso la cifra di controllo conta come non valida e il lettore continua con le altre finestre e rotazioni (esclusa la vecchia carta francese). Provata sulla pagina vera: `378598` ora si legge giusta (`SPECI2024`, scadenza 2034-07-17); carte belghe a 12 cifre, le altre 11 carte, le due francesi e un passaporto invariati.
- **Non risolto:** CH `362383` letta `S1AU0AU00` invece di `S1A00A00` (cifra di controllo valida per caso: resta alla conferma del numero).
- **Limiti:** immagini nitide e già pulite, misurano la correttezza dei campi e non la lettura con un telefono vero. Il limite di 30 letture/ora per link (`precheckin_mrz_fields`) scatta presto nelle prove: azzerare le chiavi `rl:kamra.public_api.precheckin_mrz_fields:*` nel Redis di cache (13000) prima di rilanciare.

## Lingue: italiano completo, francese del pre-check-in (11 dicembre 2026)

- **Italiano staff** (`2aa903cf5`): `it.json` a 7469/7469; le 388 chiavi mancanti (magazzino cucina, scelte dei piatti, pacchetti festivi, camere multiple, rimborsi POS, visti e OCI) tradotte col glossario e coerenti con le voci già presenti; «Levy» = «Imposta di soggiorno». Aggiunte in fondo al file (l'ordine esistente non è né alfabetico né quello del catalogo, riordinarlo avrebbe toccato oltre 1.900 righe). `catalog.csv` non toccato.
- **Italiano server** (`774e9bca6`): `kamra/translations/it.csv` +332 voci; ogni messaggio traducibile del Python e dei modelli HTML è coperto (prima 816 su 1.320). Estrazione con l'albero sintattico di Python, perché il codice spezza le stringhe su più righe e una ricerca per testo le troncava. Controllo automatico di segnaposto e tag HTML contro la fonte. Nelle e-mail ai clienti il «Lei», altrove il «tu». Non coperte: etichette dei doctype del Desk (admin) e messaggi costruiti senza `_()`.
- **Francese del pre-check-in** (`b482b690b`): `fr.json` da 94 a 191 chiavi; informativa privacy, fotocamera, firma, lavanderia, errori visibili all'ospite, opzioni del genere, «2 nuits · 2 adultes». Verificato sulla pagina vera in francese (modulo, informativa, schermata di verifica). Il resto dell'interfaccia staff resta in inglese per decisione di Dario e il selettore staff non offre il francese. **Non riletto da un madrelingua** (tono «vous»): servono soprattutto l'informativa privacy e «Fiche d'arrivée».
- **Difetto trovato e chiuso (tutte le lingue):** `precheckin_mrz_fields` non riceveva la lingua dell'ospite, quindi il tipo documento nel riquadro «Anche compilato dal documento» usciva nella lingua del sito. Ora riceve `lang` (`_labels_in`, solo codici Language installati, lingua della richiesta ripristinata). Check eval `t_mrz_labels_follow_guest_language`; eval 382/383, `pms_italia` 318 ok.
- I nomi degli Stati dell'Alloggiati (es. «GERMANIA») restano in italiano in ogni lingua: sono le descrizioni della tabella ufficiale.

## Aggiornamento a Kamra 2.8.9 (11 dicembre 2026)

Uscita il 9 dicembre (38 commit su 2.8.8, 129 file di codice). Fatto con le stesse regole della 2.8.8: backup, fusione in un branch di prova, prove, solo dopo l'ok la pubblicazione.

- **Contenuto:** prezzi dei banchetti con imposte incluse e viste «Tutte le strutture»; dotazioni delle camere (conteggio, articoli mancanti, import Excel, addebito a fine soggiorno); limite orario sulle prenotazioni saltabile per i partner con chiave API; strumenti MCP per le tariffe (`set_room_rate` con upsert, `list/save/delete` delle tariffe hurdle); correzioni di conti e imposte (sconto del voucher dopo un nuovo prezzo, conto personale intestato all'ospite, imposte divise o annullate su una notte ricalcolata, account azienda OTA al check-in, carta intestata in stampa); sicurezza (`#859` ambito e modifiche dirette ai record di denaro, collegamento MCP legato alla struttura, controllo contro l'accesso alla rete interna per l'indirizzo dell'assistente AI, pulizia dei testi nelle e-mail dei contatti); indonesiano quasi completo.
- **Backup:** `backup/runtime-main-2.8.8` su GitHub (`a4f626965`) e database in `sites/kamra.test/private/backups` (prefisso `20261211_155531`, precedente alla migrazione).
- **Fusione** (`da60908fd`, branch di prova `chore/upstream-2.8.9`): conflitti veri solo in `folio.py` (tenuti entrambi i blocchi: `invoice_company` di upstream e `fiscal_invoicing` del pack), `eval_harness.py` (controlli di entrambe le parti, nessun doppione), `de/es/id.json` (unione chiave per chiave contro la base 2.8.8), `catalog.csv` (rigenerato con `i18n:extract`, ora 7601 chiavi), documentazione (rigenerata: 597 endpoint, 181 strumenti MCP) e build compilata (rigenerata). Nessuna nuova patch, nessun cambio di dipendenze o di versione di Frappe; `bench migrate` per i doctype `Room Asset Item` e `Room Asset Room`, un campo su `Venue`, un'impostazione e un lavoro notturno alle 3:20 (`rates.expire_past_night_prices`).
- **Verifiche:** eval 394/395 (solo `channel manager`), `pms_italia` 318 ok, 20 moduli di test provati verdi salvo i due casi sotto, `build` e `i18n:check` ok.
- **Italiano delle chiavi nuove** (`51fb7a657`): 130 chiavi di interfaccia («Room Assets» = «Dotazioni camera») e 78 messaggi del server; `it.json` 7601/7601.
- **Prove a mano (11 dicembre):** preventivo con imposta di soggiorno su `Hotel Elba Demo` identico alla 2.8.8 (264 euro senza imposta; 12 euro con 3 euro a persona a notte e con il 5% della camera, totale 277,20), in transazione annullata. Pre-check-in completo in italiano con passaporto tedesco: lettura, revisione, «Usa questi dati», firma e invio; prenotazione «Inviata», 2 schede Alloggiati (titolare e compagno). I dati di prova sono stati ripristinati: l'ospite `G-00219` dal backup riga per riga, `RES-2026-00149` riportata a «Non iniziata», le 2 schede cancellate. Il titolare riceve la nazionalità come etichetta Alloggiati («GERMANIA»), come già faceva per Dario («ITALIA»); il codice grezzo resta nella lettura del server.
- **Selettore del tipo documento** (`5c86ed41b`, `dc3cbcd` in pms-italia): il menu della pagina ospite usciva sempre in inglese e il compagno confermato mostrava l'etichetta della prima richiesta. `precheckin_search_field` ora riceve `lang` (`_in_guest_lang`, condiviso con la lettura del documento), la pagina lo passa e al cambio lingua aggiorna le etichette dei già elencati; `pms_italia/translations/it.csv` dà le diciture leggibili («Passaporto ordinario» e le altre quattro). Provato in italiano e in francese sulla pagina vera.
- **Non verificato:** il tracciato inviato alla Questura (le 2 schede sono state cancellate prima di leggerle; li coprono i 318 test di `pms_italia`), la camera del telefono, il check-out di un gruppo con conto aperto.
- **`test_group_checkout_bill`:** fallito una volta su quattro con il bench acceso accanto (test di concorrenza); da ricontrollare a bench spento. Quando fallisce non pulisce i suoi dati: ha lasciato 570 righe di una struttura «UT Race…» in `Kamra Notification`, `Sellable Unit`, `Folio Ledger Entry` e `Property Setting`, che facevano fallire il controllo `ledger backfill` dell'eval; cancellate dal sito locale. Se capita di nuovo: `frappe.db.delete(<tabella>, {"property": ["like", "UT Race%"]})` per quelle quattro tabelle.
- **Pubblicazione:** `chore/upstream-2.8.8` e `runtime/main` portati a `5c86ed41b` (avanzamento senza riscrittura); `pms-italia` `feat/precheckin-mrz` a `dc3cbcd`. Il branch `chore/upstream-2.8.9` resta solo in locale.

## Revisione degli endpoint pubblici e dei permessi (10 dicembre 2026)

Scansione AST dei 686 endpoint `@frappe.whitelist()` di `kamra/` (esclusi tests, scripts, patches): 658 per utenti loggati, 28 con `allow_guest`. Dei loggati, 549 usano `require_perm`, 87 `require_roles`, 14 `require_it_admin`; 9 non hanno nessun `require_*`, e 8 di questi sono comunque protetti nel corpo (`frappe.only_for` su `setup_property`, `import_bookings`, `setup_complete`, `initialize_system_settings_and_user`, `send_payment_request`) o servono solo dati propri o pubblici (`my_properties`, `my_apps`, `localization_countries`). Fatto con un parser, non eseguendo il codice: un controllo dentro una funzione di appoggio non si vede.

- **`assistant_status`** (`5cfaedc91`): ora `require_perm("Copilot Conversation", "ask_help")` (lo usano il pannello Help e il Copilot); gli ultimi 4 caratteri della chiave API escono solo con `configure`. Prima li leggeva ogni utente con accesso alla struttura, anche il Housekeeping.
- **`check_voucher`** (`e98a4f724`): un solo messaggio per ogni codice non utilizzabile (`VOUCHER_NOT_VALID`), niente più date né motivi, `message_log` svuotato (`frappe.throw` accoda la ragione nella risposta), `except` ristretto, 60/h per IP. Il messaggio non è tradotto.
- **`precheckin_info`** (`e98a4f724`): stessi limiti degli altri `precheckin_*`, 1200/h per IP e 120/h per link. Il token (24 caratteri esadecimali alla creazione, 32 dopo un cambio ospite) non è indovinabile.
- **Letture ospite** (`5005577ee`): `catalog_index`, `resolve_slug`, `showcase` 1200/h per IP; `laundry_info` e `access_info` 1200/h per IP e 120/h per link. Il confronto del segreto nei webhook è già a tempo costante.
- Eval harness: `t_assistant_status_perm`, `t_check_voucher_one_answer`, `t_precheckin_info_rate_limits`, `t_guest_read_rate_limits`; 380/381 (solo `channel manager`).

Non fatto: i controlli `only_for` nel corpo sono fuori dal modello dichiarato in `CLAUDE.md` (`@require_roles` sotto `@frappe.whitelist()`), non sono falle.

## Nazionalità: nessun predefinito (11 dicembre 2026)

- Tolto «Italian» (e ogni predefinito del pack) da titolare, compagni, scheda di registrazione e preventivo: `Stay Occupant.nationality` non ha più `default` (`bench migrate` fatto), `update_occupants`, `_find_or_create_guest`, `_guest_for_row`, `BookingDialog` non scrivono nulla. Il compagno porta la **propria** nazionalità dalla pagina ospite (`_merge_precheckin_occupants`).
- Da una lettura MRZ si salva sempre il **codice grezzo** (`ITA`, `D`, `DEU`), non il nome del pack (`dd5168df7`). Le denominazioni del pack servono solo al banco per riconoscere un locale: `home_nationalities(pack)` = predefinito, ISO3 del paese, alias (`Italian`, `ITA`, `Italia`); lo usano `is_foreign_national`, `minor_id_kept`, il flusso di check-in e il frontend (`loc.home_nationalities`).
- Eval: `t_no_default_nationality`, `t_home_nationality_aliases` esteso; `test_id_scan_group_checkin` aggiornato.

## Aperto, solo se Dario lo chiede

1. **Nazionalità.** Fatto l'11 dicembre (sopra). Resta da provare dal telefono il compagno con documento straniero, flusso completo.
2. **Carte estere.** DE, CH, AT, FR, NL, LU, BE hanno già la regola sul MRZ. Fatta la prova di lettura su MIDV-500 (sopra). Rieseguita con i campi del pack e provata su PRADO per AT, BE, CH, DE, FR, LU, NL (sopra). Da fare: il fronte per paese. La carta olandese è sistemata (sopra). Eventuale controllo con due letture concordi sulla riga 2.
3. **Interfaccia staff.** Italiano completo lato staff e lato server (sopra). Il francese dello staff resta inglese (circa 7.300 chiavi) e il selettore staff non lo offre: da fare solo se serve, con rilettura di un madrelingua. Il francese del pre-check-in è fatto, da far rileggere.
4. **Rifinitura.** Passare `pack_labels` come `known` in `applyRead` (solo estetica).
5. **Parole da confermare.** fr «Fiche d'arrivée», es «móvil» e «lugar de expedición», de «Ausstellungsort»; forma di cortesia (de «Sie», es «tú», fr «vous»). Le correzioni arrivano per numero di voce da `review-traduzioni.md`.
6. **Velocità della lettura.** Lo scatto del retro passa per più rotazioni e dimensioni (fino a 12 tentativi). Prima di toccare il motore, misurare dove trova l'MRZ e quanti secondi impiega: serve una riga di diagnostica sul telefono. Possibile miglioramento: «Upload a photo» visibile anche con la camera accesa.
7. **Upstream.** Fatto l'11 dicembre 2026: il fork è su Kamra 2.8.9 (fusione `da60908fd`; prima 2.8.8 con merge `1e7352a2a` il 9 dicembre). Resta da fare solo se serve un allineamento successivo; `upstream/develop` è oltre il tag e non si porta. Dettagli e esito in `piano-update-kamra-2.8.8.plan.md`.

## Regole per riprendere

- Lavorare solo su `kamra-upstream-286` e `pms-italia`. Non usare il workspace GitButler `~/GIT/kamra-pms` come base di sviluppo.
- Nel checkout GitButler non lanciare `but pull` (conflitto su `index.html`) e non pushare il suo `runtime/main` locale: è fermo a `18ef7ac1d`, mentre origin è `5f6908a56`. Non pushare verso `Kamra-PMS/kamra-pms` (push disabilitato).
- Non committare `pms-italia/spikes/`.
- Per spingere Kamra: `git push origin HEAD:chore/upstream-2.8.8 HEAD:runtime/main` dal worktree, senza force.
- `eval_harness.py`: non passarlo da ruff-format (riscrive tutto il file); modificarlo a mano.
- Dopo ogni modifica al frontend, `npm run build` e commit della SPA in `kamra/public/frontend`.
- Per provare in locale: MariaDB (3307) e nginx sono di FlyEnv. `kamra-start` avvia il bench; a fine prova fermare web, socketio e i due Redis (11000, 13000).
- Prova dal telefono Android: `adb` è installato (Homebrew). Cavo, Debug USB attivo, bench avviato, poi `adb reverse tcp:8000 tcp:8000`. A fine prova `adb reverse --remove-all` e `adb kill-server`.
- Per rifare la prova sulla `RES-2026-00148` dopo un invio: riportare `precheckin_status` a `Not Started` e azzerare `precheckin_on`, `precheckin_signature`, `precheckin_consent` (non cancellare la prenotazione).

Decisioni prese, da non riaprire: imposta di soggiorno di Kamra 2.8.6; cittadinanza da Alloggiati (`it_cittadinanza`), in pagina l'etichetta (ITALIA); `auto_check_in` e `auto_check_out` spenti; visto/OCI solo reception e fuori da Alloggiati; `permit_id` vuoto; tipi documento in menu solo `IDELE`, `IDENT`, `PASOR`, `PASDI`, `PATEN`; niente archivio della foto del documento.
