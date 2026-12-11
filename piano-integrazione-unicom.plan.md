# Piano di sviluppo e integrazione: invio automatico ISTAT e imposta di soggiorno (Unicom / Motouristoffice / Ricestat)

Stato al 11 dicembre 2026. Piano di lavoro, non ancora iniziato: nessuna chiamata al sandbox è stata fatta e nessun codice è stato scritto.

## 1. Cosa vogliamo ottenere

Kamra deve mandare **in automatico**, per ogni struttura italiana:

1. le **schede di soggiorno per la rilevazione statistica ISTAT** (movimento turistico) al web service condiviso Unicom / Motouristoffice / Ricestat / MTO / WebCheckin / FlashID;
2. i **dati dell'imposta di soggiorno** allo stesso web service, come flusso a sé;
3. le **schedine alla Questura** (Alloggiati Web), che esistono già in `pms_italia` e restano un adempimento distinto.

I tre invii hanno scadenze, destinatari e valore legale diversi. Vanno pilotati dagli stessi eventi del soggiorno (check-in, variazione, cancellazione), ma restano **tre flussi indipendenti**, ognuno con il proprio stato, i propri tentativi e i propri errori.

> **Un nome che inganna.** Nel tracciato XML compaiono `InserimentoAlloggiati`, `Alloggiato`, `TipoAlloggiato`, ma quei dati **non vanno alla Questura**: servono alla statistica e all'imposta. Il tracciato non contiene nome, cognome né dati del documento (scelta di privacy del protocollo). Per la Questura continua a valere il lavoro già fatto in `pms_italia/alloggiati`.

**Dove siamo geograficamente.** L'Elba è in Toscana. Il protocollo nasce in Toscana (progetto UPI Toscana, Connectis); Ricestat serviva le province toscane fino a gennaio 2026 ed è stata sostituita da Motouristoffice; Unicom riceve, oltre all'ISTAT, imposta di soggiorno e offerta turistica per vari comuni. Fuori dalla Toscana l'ISTAT ufficiale passa da altre procedure e al web service arriva solo l'imposta: il disegno deve reggere anche quel caso (vedi sezione 6, flussi indipendenti).

## 2. Cosa abbiamo già

- **Registrazione fatta** su `ws.unicom.uno`: canale PMS (Source Type=4) e struttura di prova (Type=10, codice `SBX…`) con le relative password, più l'endpoint sandbox `https://ws2.unicom.uno/MTO_SchedinaRQ.php`. L'account passa a «Certificato» e poi alla produzione solo dopo la revisione di UNICOM.
- **Materiale in `~/GIT/ricestat`** (clone del repository pubblico `connectis/ricestat`): `manuale_certificazione_unicom.txt`, `documentazioneAPI-Sandbox`, `swaggerUI.txt`, `openapi.php`, `Credenziali_Sandbox_PMS`, gli esempi XML e `webci.xsd`. Lo schema del clone coincide con quello pubblicato oggi su `https://ws.unicom.uno/webci-1.0.xsd`, salvo il criterio `NonConformi`, che esiste solo in certificazione.
- **In `pms_italia`** abbiamo già: le tabelle ufficiali dei luoghi e dei documenti (`Luogo Alloggiati`, codici di nove cifre per comuni e Stati), il tipo di alloggiato 16–20 (`it_tipo_alloggiato`), luogo di nascita e cittadinanza in codice, il registro delle schedine con stato e impronta (`Schedina Alloggiati`), i lavori programmati ogni 15 minuti e la gestione delle scadenze. **I codici di comune e di Stato del protocollo sono quelli dell'Alloggiati Web**, quindi non servono tabelle nuove.

**Sicurezza dei file ricevuti.** `Credenziali_Sandbox_PMS` e `documentazioneAPI-Sandbox` contengono le password sandbox in chiaro e stanno, non tracciati, dentro un clone di un repository pubblico altrui. Non vanno mai copiati in un repo nostro né incollati nei piani o nei commit. Conviene spostarli fuori da quella cartella (o aggiungerli a `.git/info/exclude`). Sono credenziali sandbox, ma sono passate in chiaro in questa sessione di lavoro.

## 3. Il protocollo in breve

- **Un solo endpoint** `POST` con corpo XML UTF-8 conforme a `webci-1.0.xsd`; `Version="1.0"` obbligatoria. L'azione è il tag figlio di `<MTO_SchedineRQ>`.
- **Autenticazione**: blocco `<POS>` con **esattamente due** `Source`: canale PMS (Type=4) e struttura (Type=10, con il codice esercizio che deve coincidere con quello dichiarato nei blocchi). Il solo `POS` senza azione dà `501`.
- **Azioni di base** (le uniche per la certificazione): `InserimentoAlloggiati` (ospite singolo o gruppo), `Aggiornamento`, `Eliminazione`, `RequestSegments` (lettura per periodo, per Id, liste di Stati/Comuni/statistiche, regolamento dell'imposta, eventi).
- **Azioni opzionali** (solo per chi è certificato per l'imposta, L01 o L11, e solo per i comuni di cui Unicom gestisce l'imposta): `RichiestaPresenze` (arrivi, partenze, presenze e camere giorno per giorno, max 31 giorni) ed eventi mensili `InserimentoEvento` / `AggiornamentoEvento` / `EliminazioneEvento` (`MovimentoNullo`, `ChiusuraTemporanea`).
- **Id della schedina**: lo genera il gestionale, è irripetibile **per struttura** e per tutta la vita della schedina. Un inserimento con un Id già presente risponde `401s` e non sovrascrive: segnala che va usata la variazione.
- **Gruppi**: `Gruppo IdGruppo` con il primo `Ospite` capofamiglia (17) o capogruppo (18), poi 19 o 20 senza distinzione di età. Ospite singolo è 16.
- **Aggiornamento**: un solo `Ospite` con **tutti** i campi, anche quelli invariati.
- **Risposte**: `<MTO_SchedineRS>`. L'`<Error>` ha due forme (errori che interrompono la richiesta con `Type="12"` o `"13"` e il testo nell'elemento; errori accumulati con il messaggio nell'attributo `Type`). **Si distingue sempre sul `Code`, mai sul `Type`**, e per gli eventi si legge lo `Stato` di ciascuno.
- **Importi** con il **punto** decimale (`2.50`); la virgola è tollerata in produzione ma non valida lo schema.
- **Produzione**: stesso tracciato, dominio diverso, comunicato solo dopo la certificazione. Con le credenziali di canale di produzione `MTO_PmsRQ` (`https://ws.unicom.uno/MTO_PmsRQ.php`) restituisce le credenziali di tutte le strutture che ci hanno designato.

### Differenze e dubbi trovati leggendo il materiale (risolti nella fase 0, vedi sezione 12)

1. **Campi statistici: testo o codici?** Il servizio elenca le voci con identificativi numerici (`ListaStatistiche`), ma lo schema le accetta solo come **testo** e solo in 12, 8 e 6 voci. Valore numerico e tag vuoti **non validano**. Le prove di base non inviano `CampiStatistici`: si omette il blocco finché non è chiarito.
2. **Gruppi.** Lo schema vuole **almeno due** `Ospite` in un `Gruppo` (un gruppo di uno non valida), ammette un messaggio **misto** (singoli e gruppi insieme) e l'`OspiteSingolo` ammette solo il tipo 16.
3. **Forma di `OspiteSingolo`.** La documentazione lo mostra con un attributo `Id`: lo schema **non lo ammette**. Vale la forma del portale: `<OspiteSingolo><Ospite Id=…/></OspiteSingolo>`.
4. **Una sola azione per messaggio** (non si può unire inserimento ed eliminazione) e `CodiceEsercizio` obbligatorio su inserimento, aggiornamento, eliminazione e `RequestSegments`.
5. **Id delle schedine di prova.** I test valgono solo se i messaggi li manda il gestionale con i **propri** Id; gli esempi del portale riempiono l'archivio con i loro e un Id ripetuto dà `401s`.
6. **Tipi di alloggiato**: 16–20, gli stessi dell'Alloggiati Web.

## 4. Mappa dei dati: da Kamra a `<Ospite>`

| Elemento del protocollo | Da dove viene in Kamra | Stato |
| --- | --- | --- |
| `Id` | stabile e irripetibile per struttura: `<prenotazione>-<n. persona>` (titolare 0, poi le righe `Stay Occupant`) | da definire |
| `IdGruppo`, `TipoAlloggiato` 16–20 | `it_tipo_alloggiato` / `it_nucleo` già calcolati per l'Alloggiati Web | **c'è** |
| `IdCamera` | numero camera della prenotazione; cambia con il cambio camera | c'è (variazione) |
| `DataDiArrivo`, `DataDiPartenza` | date effettive del soggiorno | c'è |
| `Sesso` (1 maschio, 2 femmina) | `gender` (Male/Female; «Other» non ha codice: da decidere) | **da decidere** |
| `DataDiNascita` | `date_of_birth` | c'è |
| `Nascita` (`Italia` con comune, provincia e Stato `100000100`, oppure `Estero` con Stato) | `it_luogo_nascita` (stesso codice di nove cifre) | **c'è** |
| `Cittadinanza` | `it_cittadinanza` | **c'è** |
| `Provenienza` (residenza o provenienza: `Italia` con comune, oppure `Estero` con Stato) | **non esiste** in forma strutturata: `Guest` ha solo `address_line` e `city` in testo libero | **manca** |
| `CampiStatistici/TipoTurismo` (12 valori) | `Reservation.purpose` ha 7 valori, più grossolani | **da estendere e mappare** |
| `CampiStatistici/MezzoDiTrasporto` (8 valori) | `Reservation.arrival_mode` (Air, Road, Rail, Sea, Own vehicle) | **da estendere** (Autobus, Moto, Bicicletta…) |
| `CampiStatistici/TipoPrenotazione` (Email, Sito web privato, Portale, Telefonica/Fax, Tour Operator, Altro) | `Reservation.source` e `channel` | mappabile |
| `ImpostaDiSoggiorno` (`CodiceImpostaSoggiorno`, `ValoreImpostaUnitaria`, `NottiImponibili`) | motore dell'imposta di Kamra (per persona e notte, tetto di notti, esenzioni) | **da collegare** (sezione 8) |

Punti da notare:
- **La residenza è il vero dato nuovo.** L'Alloggiati Web non la chiede (chiede il luogo di nascita), il protocollo sì. Per un italiano è il comune (e la provincia) di residenza; per uno straniero lo **Stato di residenza**, che non coincide con la cittadinanza e non si ricava dal passaporto: va chiesto. La pagina del pre-check-in ha già indirizzo e città in testo libero e il lettore della CIE legge la residenza; serve un campo strutturato (comune o Stato) con la stessa ricerca che usiamo per il luogo di nascita.
- **Privacy**: il flusso non porta nome né documento, ma porta data di nascita, sesso, luogo di nascita, cittadinanza e residenza di persone reali. Serve l'aggiornamento dell'informativa del pre-check-in (finalità: statistica ISTAT e imposta di soggiorno) e la conservazione allineata a quella già prevista.
- **Minori**: nome ed età bastano per la reception, ma il protocollo vuole per ogni persona sesso, data e luogo di nascita, cittadinanza e residenza. Il modulo dei compagni lo chiede già per l'Alloggiati Web; la residenza si può ereditare dal titolare se coincide.

## 5. Architettura proposta

Tutto il codice italiano va in **`pms_italia`** (nuovo modulo `pms_italia/unicom/`), perché è lì che stanno i codici e il paese; il nucleo di Kamra cambia solo dove serve un punto di aggancio generico.

**Mattoni**

1. **Impostazioni**, per struttura: codice esercizio (`SBX…` oggi, il vero domani), password della struttura, ambiente (sandbox/produzione), invio automatico sì/no, comune ISTAT della struttura (serve all'imposta). Le **credenziali di canale** (Type=4) sono per tutto il sito. Password cifrate (campi password di Frappe), mai in file di configurazione versionati.
2. **Registro delle schede**, uno per persona e soggiorno (`Scheda Unicom`): Id inviato, stato (da inviare, inviata, da aggiornare, da cancellare, errore, cancellata), impronta dei dati inviati, ultima risposta (codice, testo), tentativi, date. Stessa idea di `Schedina Alloggiati`, così l'invio è idempotente: se l'impronta non cambia non si manda nulla.
3. **Costruttore dei messaggi**: da prenotazione e persone a XML, con `Version="1.0"`, date ISO, importi col punto, blocco `POS` a due `Source`. **Validazione contro `webci-1.0.xsd` prima di ogni invio** (lo schema si copia nel pacchetto con la sua origine, perché la licenza non è dichiarata: da chiedere a UNICOM; in alternativa lo si scarica all'installazione).
4. **Client HTTP**: un solo punto di uscita, con tempi massimi, ripetizione con attesa crescente per gli errori transitori (`500`, `502`, `901`) e nessuna ripetizione per quelli di configurazione (`401` credenziali, `403` struttura che non ci ha designati, `422` messaggio errato, `450` servizio cessato per quel comune).
5. **Motore di sincronizzazione**: gli eventi di Kamra (check-in, modifica di date o camera o ospite, cancellazione, annullo del check-in, check-out anticipato) segnano la scheda come «da inviare / aggiornare / cancellare»; un lavoro programmato (ogni 15 minuti, come per l'Alloggiati Web) raggruppa e spedisce. È questo l'«invio automatico che parte da solo» che dà la **prima cifra del livello**.
6. **Riconciliazione e ricostruzione**: lettura dell'archivio per periodo, confronto con il nostro registro, cancellazione delle schede non più valide e reinvio delle mancanti. È esattamente la prova finale **Q01**, ed è utile in produzione per riallinearsi dopo un guasto.
7. **Lettura della configurazione**: Stati, Comuni, tipi di turismo, mezzi, tipi di prenotazione e **regolamento dell'imposta** si leggono dal servizio e si salvano in locale (nessun codice scritto nel programma, come chiede il protocollo).
8. **Interfaccia reception**: pannello di stato per soggiorno (inviata, in coda, errore con motivo in italiano), pulsante «reinvia», elenco delle anomalie; per l'errore di configurazione si mostra un avviso alla direzione, non un guasto.

**Come si aggancia a ciò che c'è**
- Gli eventi sono gli stessi dell'Alloggiati Web: conviene un unico punto che li raccoglie e li distribuisce ai tre invii, ciascuno con la sua coda.
- Il pre-check-in del cliente deve raccogliere i dati in più (residenza strutturata, ed eventualmente tipo di turismo e mezzo) con le stesse regole di visibilità del resto.
- L'invio dell'imposta è **separato** dall'ISTAT (sezione 8), anche se i dati in buona parte coincidono.

## 6. Perché l'imposta deve essere un flusso a sé

In Toscana molti gestionali agganciano l'imposta all'invio ISTAT ufficiale e il difetto non si vede. Fuori dalla Toscana l'ISTAT passa da un'altra procedura e al web service arriva solo l'imposta: chi l'ha costruita come coda dell'ISTAT non può trasmettere nulla. Per questo ogni struttura ha due interruttori indipendenti («invia statistica», «invia imposta») e due code. Al momento della richiesta di certificazione dobbiamo dichiarare quale dei due casi è il nostro: la risposta giusta è «anche da sola».

## 7. Piano per fasi

Stime indicative in giorni di lavoro, da rivedere dopo la fase 0.

| Fase | Contenuto | Uscita | Giorni |
| --- | --- | --- | --- |
| **0. Preparazione** | Mettere in sicurezza i file con le password; leggere dal sandbox le liste (Stati, Comuni, statistiche, regolamento del comune virtuale) e verificare i dubbi del paragrafo 3; client HTTP e costruttore di messaggi con validazione; prove di autenticazione (`A01`–`A03`, `V01`) con messaggi di sola lettura. | Client e costruttore con test; dubbi 1 e 2 risolti; formati reali dei codici noti. | 2–3 |
| **1. Dati e registro** | Campo strutturato della residenza nel pre-check-in e nel desk (Italia: comune; estero: Stato); estensione di tipo di turismo e mezzo; mappa fra le scelte di Kamra e le voci del protocollo; doctype impostazioni e registro; informativa. | Pagina ospite e desk raccolgono tutto ciò che serve; il registro si popola da una prenotazione di prova. | 4–6 |
| **2. Invio dei soggiorni (livello L00)** | Inserimento di singoli e gruppi, italiani e stranieri, anche **nello stesso messaggio**, con un gruppo che occupa più camere (`G01`); variazione di date; cancellazione; lettura; **esecutore delle prove obbligatorie** che usa lo stesso percorso di invio. Dopo il superamento delle prove si richiede la revisione. | `I01`–`I04`, `G01`, `U01`, `U02`, `D01`, `D02`, `Q01` verdi nella suite del portale (10 prove di base; le 4 di autenticazione il portale le esegue da solo). | 5–7 |
| **3. Invio automatico (livello x1)** | Lavoro programmato con coda e ripetizioni; gestione di tutti gli errori per `Code`; riconciliazione notturna; pannello della reception; avvisi. | Prima cifra del livello dichiarata a 1; prova di una settimana in sandbox senza intervento. | 3–4 |
| **4. Imposta di soggiorno (livello x1 seconda cifra)** | Collegare il motore dell'imposta ai tre campi; mappa delle esenzioni di Kamra con i codici del regolamento letto dal servizio; forfait e imposta riscossa da Airbnb; **flusso separato**; test `M01`–`M09`. | Seconda cifra a 1 (L01 o L11). | 6–8 |
| **5. Produzione** | Designazione del gestionale da parte di ogni struttura nel proprio portale; scarico delle credenziali con `MTO_PmsRQ`; pilota su una struttura reale all'Elba con controllo giornaliero e confronto con `RichiestaPresenze`; poi apertura alle altre. | Prima struttura reale in invio automatico e confrontata. | 3–5 + pilota |
| **6. Opzionali** | `RichiestaPresenze` e riconciliazione mensile; eventi mensili (`MovimentoNullo`, `ChiusuraTemporanea`) con ciclo dichiara, rileggi, correggi, revoca. | Solo se servono; non cambiano il livello. | 3–4 |

L'ordine tiene conto delle dipendenze: l'imposta si certifica dopo (o insieme) e non blocca la produzione; il livello minimo (L00) si ottiene solo con le dieci prove di base della fase 2 (il manuale ne conta nove: la suite del portale aggiunge `G01`).

## 8. Imposta di soggiorno: cosa serve

I test `M01`–`M09` verificano la **conformità al regolamento del comune**, non solo l'accettazione del messaggio. Le regole da rispettare:

- **I codici non stanno nel programma**: il regolamento si legge dal servizio per comune (`ImpostaSoggiorno Comune="<codice ISTAT a nove cifre>"`) e ogni struttura mappa le proprie esenzioni di Kamra con quelle del regolamento.
- **Un'esenzione azzera l'importo, non lo riduce.** Il codice `BS` (bassa stagione) è un'esenzione come le altre, non uno sconto. Sconti e riduzioni si gestiscono sulle tariffe: chi paga metà è un pagante con un'altra tariffa.
- **Anche a zero i dati si trasmettono**: un esente si comunica con il suo codice.
- **`SP` non si invia mai** (fissa il tetto delle notti, lo applica il ricevente).
- **`ABB`** (imposta riscossa da Airbnb) solo se il comune ha la convenzione **e** Airbnb ha riscosso per quella prenotazione. **`TFG`** per i componenti il cui importo è già attribuito a un altro.
- Quando più tariffe sono valide insieme va dichiarato `ValoreImpostaUnitaria`; `NottiImponibili` serve per tetti cumulativi (mese o anno solare, secondo il comune) e per i forfait (M07 a piazzola, M08 per persona).
- Il motore di Kamra ha già: imposta per persona e per notte o per notte, tetto di notti, bambini esenti per età, esenzione dopo la prenotazione, tariffe che includono l'imposta. Da aggiungere: il **motivo dell'esenzione per persona**, mappato su un codice del regolamento, e la dichiarazione del forfait.

## 9. Esecutore delle prove di certificazione

Le prove le deve eseguire il gestionale, non il portale: un messaggio mandato con «Vedi esempio» non fa avanzare nulla. Si costruisce un comando (`bench execute pms_italia.unicom.certificazione.esegui`) che:

1. usa la struttura di prova `SBX…` (una struttura di Kamra dedicata, mai quella demo che usiamo per altro);
2. crea le prenotazioni di prova e le spedisce con **lo stesso percorso di produzione** (registro, costruttore, client);
3. segue l'ordine del manuale, perché le prove dipendono dalle precedenti;
4. scrive un resoconto con esito e risposta di ogni invio.

| Prova | Cosa fa | Funzione di Kamra |
| --- | --- | --- |
| `A01` | credenziali corrette | client + `RequestSegments` di sola lettura (902 su archivio vuoto è corretto) |
| `A02`, `A03`, `V01` | password errate, codice esercizio diverso | gestione di `401` e `403` |
| `I01`, `I02` | ospite singolo italiano, straniero | inserimento singolo |
| `I03`, `I04` | **messaggio misto**: singolo/i + famiglia italiana (17 + 4×19) e straniera (17 + 19) | inserimento di gruppo e singoli insieme |
| `G01` | gruppo di 6 persone in 3 camere, un solo `IdGruppo` | il gruppo si lega con l'`IdGruppo`, non con la camera |
| `U01`, `U02` | cambio data di arrivo (di `I02`) e di partenza (del gruppo di `I03`) | `Aggiornamento` con tutti i campi |
| `D01`, `D02` | cancellazione di `I01` e del gruppo di `I04` | `Eliminazione` |
| `Q01` | cancella tutto, rimanda singolo straniero e famiglia più singolo italiano **in un solo messaggio misto** | riconciliazione e ricostruzione |
| `M01`–`M09` | imposta (sezione 8) | flusso imposta |

La prova `Q01` richiede che il gestionale **legga l'archivio, raccolga gli Id e li cancelli in un unico messaggio** (il protocollo non ha la cancellazione per periodo) con un intervallo di date ampio.

## 10. Rischi e decisioni aperte

Domande per Dario:

1. **Quale struttura reale** sarà la prima in produzione, in quale comune dell'Elba, e che portale riceve la sua imposta (da verificare comune per comune con la lettura del regolamento)?
2. **Livello da dichiarare**: puntiamo a L11 (invio automatico più imposta) fin dall'inizio o prima L10 e poi l'imposta?
3. **Nome pubblico del gestionale** nell'elenco dei certificati: il canale è stato registrato come `kamrapms`; il nome e la ragione sociale si cambiano dopo da Anagrafica senza rifare la certificazione, ma l'identificativo del canale no (da verificare). Conviene chiarirlo prima di scegliere un nome diverso per il prodotto.
4. **Chi firma come azienda** nella registrazione (ragione sociale e partita IVA) e chi è il referente.
5. **Sesso «Altro»** e **«Preferisco non specificare»**: il protocollo ammette solo 1 e 2. Come li gestiamo (oggi l'Alloggiati Web ha lo stesso vincolo)?

Rischi tecnici:
- Documentazione ed esempi non coincidono con lo schema (paragrafo 3): si risolve provando sul sandbox, non leggendo.
- **Id irripetibili**: se una scheda cancellata libera l'Id o no non è chiaro; fino alla verifica ogni persona ha un Id nuovo per soggiorno.
- **Dati in più da raccogliere al cliente** (residenza): è l'unica modifica che il cliente vede; va provata dal telefono.
- **La residenza mancante** blocca l'invio (la `Provenienza` è obbligatoria): serve una regola chiara su cosa fare quando il cliente non la compila (la reception la completa; fino ad allora la scheda resta «in attesa di dati», non «in errore»).
- **Errori per comune** del flusso storico (`168`, `361`, `362`, `450`): si vedono solo in produzione e devono avere un messaggio comprensibile alla reception.
- **Licenza dello schema** e del materiale su GitHub non dichiarata.

## 11. Prossimi passi immediati

1. Spostare fuori dal clone i file con le password (o escluderli) e **non tracciarli mai** in un nostro repository.
2. Fase 0: con un piccolo programma di prova, mandare al sandbox `A01` (lettura di sola autenticazione) e le letture di configurazione, e salvare le risposte come esempi (senza password) per i test automatici.
3. Decidere le cinque domande del paragrafo 10.
4. Aprire in `pms_italia` il modulo `unicom/` con impostazioni, registro e costruttore dei messaggi validato.

## 12. Esiti della fase 0 (11 dicembre 2026)

Eseguita con un programma di prova **fuori dal repo** (lettura delle credenziali dal file, mai stampate; ogni richiesta validata contro `webci-1.0.xsd` prima dell'invio; **solo letture**, nessun inserimento, per non sporcare l'archivio di certificazione).

**Sandbox, risposte reali**
- Autenticazione: `A01` risponde senza errori; password del canale sbagliata dà `401 Auth canale fallita`; password della struttura sbagliata `401 Auth hotel fallita`; struttura estranea `403 Hotel non associato al canale`. **L'HTTP è sempre 200**: l'errore sta nel corpo, il client deve guardare il `Code`.
- L'archivio di prova contiene già le schede degli esempi lanciati dal portale (famiglie `I03`/`I04`, singoli `I02`/`I04_AUX`). Sono schede nostre da cancellare per Id; l'«Avvia sessione» della suite fissa il punto da cui il portale guarda.
- **Stati**: il servizio ne elenca 285 (con i codici storici, es. Jugoslavia, Zaire); **tutti i nostri Stati attivi ci sono**. **Comuni**: 7.898, **identici ai nostri 7.898 attivi**. Quindi nessuna tabella nuova e nessuna conversione dei codici (Italia `100000100`, Portoferraio `409049014`, Capoliveri `409049004`).
- Statistiche, con identificativi numerici: tipo di turismo 14 voci (schema: 12; mancano nello schema «Relax e divertimento» e «Mare»), mezzo di trasporto 9 (schema: 8; manca «Camper»), tipo di prenotazione 6 (nel servizio «Portale di prenotazi», nello schema «Portale»).
- Imposta di soggiorno: per tutti e nove i comuni dell'Elba il regolamento risponde **`133 Comune non convenzionato`** nel sandbox. Non dice nulla sulla produzione: nel sandbox esiste solo il comune virtuale di prova. Vanno verificati comune per comune dopo la certificazione, o presso UNICOM.
- Tempi: 150–180 ms a richiesta, 2,6 s la prima lettura di archivio; la lista dei comuni pesa 1,3 MB.

**Schema, prove offline** (nessun invio)
- Valide: singolo senza `Id` su `OspiteSingolo`; gruppo di due; messaggio misto singolo + gruppo; `Estero` con un Stato diverso dall'Italia; `Aggiornamento` con più `Ospite`; `Eliminazione` con `CodiceEsercizio`; imposta con il punto e `NottiImponibili`.
- Non valide: `Id` su `OspiteSingolo` (forma della documentazione); gruppo di uno; singolo con tipo 17; `CampiStatistici` numerici, vuoti o con voci che lo schema non elenca; importo con la virgola; `Estero` con l'Italia; `Eliminazione` o `RequestSegments` senza `CodiceEsercizio`; inserimento ed eliminazione nello stesso messaggio.

**Segnalazioni da fare a UNICOM**
1. «Vedi esempio» di `G01` ha risposto **HTTP 500** senza inviare nulla.
2. L'esempio di `U02` porta `I03_FAM1` da tipo 19 a **18** dentro un gruppo con capogruppo 17: incoerente (un 18 non sta con un 17).
3. L'esempio di `D02` cancella gli Id `I04_*` ma risponde «0 eliminati»; il testo dice di non toccare i singoli, la spiegazione dice di cancellare anche `I04_AUX`.
4. `I04`: il testo parla di sei singoli, l'esempio ne manda uno solo.
5. La documentazione mostra `OspiteSingolo Id=…` e `RequestSegments` senza `CodiceEsercizio`, che lo schema rifiuta; gli esempi numerici dei campi statistici non validano.
6. La risposta a un inserimento elenca i gruppi come `OspiteSingolo`, mentre la lettura li restituisce come `Gruppo`.

**Prossimo passo**: prove di scrittura sul sandbox, con Id nostri, nell'ordine della suite; prima il programma di prova, poi il modulo `pms_italia/unicom/`. Prima di scrivere nulla va «avviata una sessione» nella suite, per fissare lo stato di partenza.

## 13. Stato a fine giornata (11 dicembre 2026) e ripresa

**Fatto (in `pms-italia`, branch `feat/unicom-istat`, su GitHub)**
- `1b3c4c0`: `pms_italia/unicom/protocol.py` (messaggi validati contro lo schema, risposte lette dal `Code`, password mascherate), `client.py` (una POST, errori come dati, `Unreachable` senza password), lo schema `webci-1.0.xsd`, 28 test con le risposte reali del sandbox (codice sandbox sostituito).
- `9dd4413`: `certificazione.py`, l'esecutore delle prove di base solo per il sandbox (rifiuta ogni endpoint che non sia `ws2.unicom.uno` e ogni codice che non inizi per `SBX`; `--dry-run` valida tutto e non invia), con 12 test su un archivio finto. La suite di `pms_italia` fa 358 verdi.
- Un'altra scoperta sullo schema: `UniqueID` richiede l'attributo `tipo` (`OspiteSingolo` o `Gruppo`), che la documentazione non cita.

**Prova sul sandbox**
- `I01_INSERT_SINGOLO_IT`: inviato dall'esecutore (`KMR-I01`, tipo 16, camera 101, 14–16 dicembre), registrato e **verde sul portale**.
- Restano da inviare e verificare: `I02`, `I03`, `I04`, `G01`, `U01`, `U02`, `D01`, `D02`, `Q01`. L'archivio contiene `KMR-I01` e le schede degli esempi del portale; `Q01` le cancella tutte.

**Ripresa (lunedì)**
1. Premere «Avvia sessione» se è passato molto tempo, e mettere in attesa («Verifica») le righe ancora da fare: il portale guarda l'archivio ogni 4 secondi, quindi gli stati intermedi (`I01` che sparisce con `D01`) si vedono solo se la riga è in attesa.
2. Lanciare l'esecutore con la pausa di 12 secondi: `python -m pms_italia.unicom.certificazione --credentials <file> --only I02,I03,I04,G01,U01,U02,D01,D02,Q01 --pause 12`. Si ferma al primo passo non accettato.
3. Se `D02` resta rosso: il testo dice di non toccare i singoli, la spiegazione dice di cancellare anche un singolo di `I04`; ripetere nell'altro modo.
4. Se il portale conferma tutto, premere «Richiedi revisione» (invio automatico dichiarato solo quando il motore programmato esiste; imposta «anche da sola»).
5. Poi: collegare i movimenti di Kamra (residenza strutturata, registro per persona, motore automatico), come da sezioni 5 e 7.

**Segnalazioni ancora da fare a UNICOM** (sezione 12): esempio `G01` con HTTP 500, esempio `U02` che porta un 19 a 18 dentro un gruppo 17, `D02` con testo ed esempio discordanti, `I04` con sei singoli nel testo e uno nell'esempio, documentazione con `Id` su `OspiteSingolo` e `RequestSegments` senza `CodiceEsercizio` che lo schema rifiuta.

**Da non dimenticare:** `pms-italia` ha ancora, non tracciati, un piano e un ritocco di specifica scritti da un altro agente (`docs/superpowers/…`): non fanno parte di questo lavoro e vanno decisi a parte. I file con le password sandbox (`Credenziali_Sandbox_PMS`, `documentazioneAPI-Sandbox`) stanno non tracciati in `~/GIT/ricestat`: non vanno mai in un repository nostro.
