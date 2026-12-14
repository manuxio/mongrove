# Mongrove — Specifica di progetto

Client desktop per MongoDB, con le funzioni elencate qui.
Cross-platform (Windows, macOS, Linux) basato su Electron. Stile moderno, tema chiaro e scuro.

> Mongrove = Mongo + mangrove: un albero dalle radici intrecciate, come l'albero di connessioni, database e collection.

Le bozze grafiche dell'interfaccia sono in [`docs/mockups/`](docs/mockups/).

> Questo documento descrive l'ambito iniziale. Le funzioni aggiunte in seguito, e quelle proposte dai contributori, hanno ciascuna un file in [`features/`](features/README.md).

---

## 1. Connessioni

- Più connessioni aperte contemporaneamente.
- Tipi: **standalone/diretta** e **replica set**; anche import da URI `mongodb://` e `mongodb+srv://`.
- **Autenticazione**: username/password (SCRAM-SHA-1/256), authSource configurabile.
- **TLS**: abilitazione, file CA, certificato client + chiave (con passphrase), opzione "consenti certificati non validi" / "consenti hostname non validi".
- **SSH tunnel**: host, porta, utente, autenticazione con password o chiave privata (con passphrase).
- Gestore connessioni: crea, modifica, duplica, elimina, testa connessione, organizza in cartelle (opzionale).
- Credenziali salvate cifrate con `safeStorage` di Electron. Mai in chiaro su disco.
- Etichetta della connessione nell'albero: `Nome IP:porta [direct]` oppure `Nome [replica set: rsName]`.

## 2. Albero laterale (Open connections)

- Campo di ricerca tra le connessioni aperte (scorciatoia **Ctrl+F**).
- Pulsante **aA** per la dimensione del testo dell'albero.
- Gerarchia:
  - Connessione
    - **Server status** → tab stato del server (vedi §12)
    - **Users and roles** → tab utenti e ruoli (vedi §11)
    - Database
      - **Collections (N)** → ogni collection
        - **Indexes (N)** → elenco indici (nome, chiavi, opzioni: unique, sparse, TTL, partial)
        - **Collection history** → cronologia query della collection (vedi §7)
      - **GridFS Buckets (N)** → ogni bucket (rilevato da coppie `<bucket>.files` / `<bucket>.chunks`)
      - **System (N)** → collection `system.*`
- Nodi espandibili con indicatori **+ / −** (non frecce), sia nell'albero sia nella vista ad albero dei risultati.
- Caricamento pigro (lazy) dei nodi; aggiornamento con F5 o menu contestuale.
- Menu contestuale: apri collection, apri SmartShell qui, apri aggregation editor, export, import, aggiorna, (copia nome).
- Doppio clic su collection → apre una tab di query.

## 3. Tab

- Tab multiple di tipi diversi: query collection, SmartShell, aggregation editor, GridFS bucket.
- Chiudibili, riordinabili, menu a tendina con elenco tab a destra.
- Più tab della stessa collection consentite.
- Breadcrumb in alto: `Connessione (host:porta) › database › collection`.

## 4. Query su collection

### Toolbar
- **Run** (anche Ctrl+Enter / F5) con menu a tendina (es. "Run count").
- **Load query** / **Save query** — query salvate in libreria locale, per collection o globali.
- **Query history** — cronologia (vedi §7).
- **Set default query** — query precompilata all'apertura della collection.
- **Open query in…** → SmartShell, Aggregation editor.

### Campi
- **Query**, **Projection**, **Sort**: editor monoriga espandibile con **sintassi shell**
  (`ObjectId("…")`, `ISODate("…")`, `NumberLong(…)`, `/regex/i`, chiavi senza virgolette, ecc.).
- **Skip**, **Limit**: numerici.
- Validazione in tempo reale con messaggio d'errore chiaro.

### Tab dei risultati
- **Result**
  - Viste: **Albero** (Key / Value / Type) e **Tabella** (colonne = campi di primo livello, sottodocumenti espandibili).
  - Paginazione: dimensione pagina (10/20/50/100/200/500/1000), prima/precedente/successiva/ultima, ricarica.
  - Contatore "Documents X to Y" (conteggio totale calcolato su richiesta o in background).
  - Toolbar documenti (rif. `08-toolbar-documenti.png`):
    - lucchetto modalità sola lettura / modifica
    - aggiungi documento
    - modifica documento (editor JSON shell)
    - modifica valore inline nell'albero/tabella (con scelta del tipo BSON)
    - visualizza documento (JSON in sola lettura)
    - conferma modifiche / annulla modifiche
    - elimina documento/i (con conferma)
  - Copia valore / copia documento / copia chiave.
- **Query Code** (rif. `07-query-code.png`): codice equivalente in **sintassi MongoDB Shell**
  (`db.getSiblingDB(...)`, `.find(...)`, `.projection(...)`, `.sort(...)`, `.skip(...)`, `.limit(...)`), pulsante **Copy code**.
- **Explain**: output di `explain("executionStats")` mostrato in albero/JSON, con riepilogo
  (indice usato, documenti esaminati, documenti restituiti, tempo).

## 5. Aggregation editor

- Selettori in alto: connessione › database › collection.
- Toolbar: Run, Load/Save pipeline, Query history, Copy / Paste pipeline (formato shell/JSON).
- Pannello **Pipeline** a sinistra:
  - elenco fasi "Stage N: $operatore" con **checkbox** per attivare/disattivare la fase;
  - **Add stage** (menu degli operatori), elimina, sposta su/giù (drag & drop).
- Pannello fase a destra:
  - menu **Operator** ($match, $project, $group, $sort, $limit, $skip, $unwind, $lookup, $addFields/$set, $unset, $count, $facet, $bucket, $sortByCount, $replaceRoot, $sample, $out, $merge, …);
  - **Rename stage**;
  - editor Monaco con modello precompilato per l'operatore.
- **Anteprima per fase**: input e output della fase selezionata (primi N documenti, configurabile).
- Risultato complessivo con le stesse viste di §4 (albero, tabella).
- Tab **Query Code** (pipeline in sintassi shell) ed **Explain**.
- `$out` / `$merge` eseguiti solo con conferma esplicita.

## 6. SmartShell

- Shell MongoDB basata sul runtime ufficiale **mongosh** (`@mongosh/browser-runtime-electron`).
- Editor Monaco con autocompletamento (comandi shell, nomi database/collection, campi), cronologia comandi.
- Esecuzione dell'intero script, della selezione o della riga corrente.
- Output: testo + risultati navigabili con le viste albero/tabella.
- Titolo tab: `SmartShell: <connessione>`.

## 7. Query history

La cronologia è una funzione centrale: deve essere sempre a portata di mano, da più punti.

### Cosa viene registrato
- Ogni query (find, count), pipeline di aggregazione, comando SmartShell, modifica in blocco ed export eseguito, **anche quelli finiti in errore**.
- Per ogni voce: data/ora, connessione (con ambiente), database, collection, tipo, testo completo (query, projection, sort, skip, limit / pipeline / script), durata, numero di risultati, esito o messaggio d'errore.
- Condivisa tra tutte le finestre e conservata tra una sessione e l'altra; limite configurabile.

### Da dove si apre
- **Pulsante Query history** nelle toolbar della tab query, dell'aggregation editor e della SmartShell: si apre già filtrata sul contesto della tab.
- **Campo Query**: icona orologio / freccia che apre un menu con le ultime query di quella collection; **Alt+↑ / Alt+↓** scorrono la cronologia direttamente nei campi.
- **SmartShell**: ↑ / ↓ per richiamare i comandi, **Ctrl+R** per cercare nella cronologia.
- **Albero**: nodo **Collection history** per ogni collection; voce di menu contestuale "Show history" anche su database e connessione.
- **Pannello laterale fisso** (icona nella barra laterale, scorciatoia **Ctrl+H**): resta aperto accanto al lavoro e segue la tab attiva.
- **Palette dei comandi** (Ctrl+K): ricerca nella cronologia insieme a comandi e collection.
- **Pagina iniziale** di una connessione appena aperta: ultime query eseguite su quella connessione.

### Cosa si può fare
- Ambito: **collection · database · connessione · tutto**.
- Ricerca nel testo; filtri per tipo, esito (riuscite / errori), durata (es. più lente di 1 s), data, ambiente.
- Riapri nella tab corrente o in una nuova tab (anche su un'altra connessione, ad esempio rieseguire su test una query vista in produzione).
- Copia, salva tra le query salvate (stella), aggiungi una nota, elimina la voce, svuota (con conferma).
- Export / import della cronologia in JSON.

## 8. Import / Export

Ambito: singola collection, più collection, intero database.

| Formato | Export | Import | Note |
|---|---|---|---|
| JSON array | ✔ | ✔ | Extended JSON (relaxed o canonical) |
| JSON Lines / NDJSON | ✔ | ✔ | un documento per riga |
| CSV | ✔ | ✔ | scelta campi, separatore, intestazione, appiattimento sottodocumenti |
| BSON (compatibile mongodump) | ✔ | ✔ | `.bson` + `.metadata.json` (indici), opzionale gzip |

- Export: query/projection opzionali, selezione campi, anteprima.
- Import: modalità insert / upsert / drop-and-insert, gestione errori (continua o interrompi), mapping tipi per CSV.
- Barra di avanzamento e annullamento per operazioni lunghe (stream, nessun caricamento completo in memoria).

## 9. GridFS

- Tab bucket: elenco file con nome, dimensione, data upload, contentType, metadati; ricerca e paginazione.
- **Download** di uno o più file.
- Anteprima: immagini, testo, **riproduzione audio** (es. registrazioni wav/mp3) quando il formato è supportato da Chromium.
- (Successivamente, se servirà) upload ed eliminazione file.

## 10. Requisiti generali

- Interfaccia moderna, tema chiaro/scuro, scorciatoie da tastiera.
- Nessuna operazione distruttiva senza conferma.
- Operazioni lunghe annullabili; l'interfaccia non si blocca mai.
- Gestione dei tipi BSON senza perdita di informazioni (ObjectId, Date, Long, Decimal128, Binary, UUID, Timestamp, MinKey/MaxKey, Regex).
- **Multilingua (i18n) fin dall'inizio**:
  - lingue iniziali: **inglese** (lingua di base, usata come riserva per le traduzioni mancanti) e **italiano**;
  - lingua scelta nelle impostazioni, con "Lingua di sistema" come predefinita; il cambio vale subito, senza riavvio;
  - **nessun testo dell'interfaccia scritto direttamente nel codice**: menu, finestre di dialogo, messaggi d'errore di Mongrove, tooltip, etichette accessibili (`aria-label`), notifiche e testi del processo main (menu dell'app, dialoghi di sistema) passano tutti dal sistema di traduzione;
  - plurali e variabili gestiti dal formato dei messaggi (es. "1 documento" / "5 documenti");
  - date, ore, numeri e dimensioni formattati secondo la lingua scelta (`Intl`); i valori dei documenti nella vista dati restano nel loro formato esatto (ISO 8601, numeri senza separatori), per non alterare i dati;
  - restano non tradotti: nomi di operatori e comandi MongoDB (`$match`, `find`), nomi di tipi BSON, messaggi d'errore restituiti dal server;
  - layout che regge testi più lunghi dell'inglese (tedesco, italiano) senza tagliarli;
  - aggiungere una lingua = aggiungere un file di traduzione (vedi `CONTRIBUTING.md`).

## 11. Utenti e ruoli

- Nodo **Users and roles** sotto ogni connessione; si apre in una tab dedicata.
- Elenco utenti di tutti i database (o filtrato per database): utente, database di autenticazione, ruoli (`ruolo @ db`), meccanismi SCRAM.
- Ricerca per nome utente o ruolo.
- Dettaglio utente: cambio password, meccanismi (SCRAM-SHA-256 / SHA-1), ruoli concessi con revoca, concessione di nuovi ruoli (ruolo + database), custom data in sintassi shell.
- Creazione utente ed eliminazione utente (con conferma esplicita).
- Tab **Custom roles**: elenco, creazione e modifica di ruoli personalizzati (privilegi su risorse e azioni, ruoli ereditati).
- Comandi usati: `usersInfo`, `rolesInfo`, `createUser`, `updateUser`, `dropUser`, `grantRolesToUser`, `revokeRolesFromUser`, `createRole`, `updateRole`, `dropRole`.
- Se l'utente connesso non ha i privilegi necessari, la sezione lo spiega invece di mostrare un errore grezzo.

## 12. Stato del server

- Nodo **Server status** sotto ogni connessione; si apre in una tab dedicata.
- Intestazione: versione MongoDB, tipo di deployment (standalone / replica set), storage engine, uptime, stato generale.
- Aggiornamento automatico configurabile (5 s, 15 s, 30 s, in pausa) e aggiornamento manuale.
- Indicatori: connessioni (correnti, disponibili, attive), operazioni al secondo, memoria residente e cache WiredTiger, traffico di rete in/out.
- Grafico delle operazioni al secondo per tipo (query, insert, update, delete, getmore, command) negli ultimi 15 minuti (calcolato dalle differenze di `opcounters`).
- **Membri del replica set**: host, stato (PRIMARY, SECONDARY, ARBITER, …), ritardo di replica, ping, salute (`replSetGetStatus`).
- **Operazioni in corso** (`currentOp`): op ID, tipo, namespace, durata, piano (COLLSCAN/IXSCAN), client e utente; filtro "solo più lente di N secondi"; **Kill** con conferma (`killOp`).
- Pulsante **Raw serverStatus** per vedere l'output completo nella vista ad albero.
- Dimensioni dei database e delle collection (`dbStats`, `collStats`) — in un secondo momento.

## 13. Protezione degli ambienti e aspetto per connessione

- Ogni connessione ha un **ambiente** (Production, Test, Development, nessuno) e un **colore** scelto da una tavolozza.
- **Tinta dello spazio di lavoro**: se attiva, quando la tab attiva appartiene a quella connessione gli sfondi dell'intera app (barra superiore, albero, pannelli) assumono una tinta decisa del colore scelto, in modo da riconoscere l'ambiente a colpo d'occhio. Il contrasto dei testi deve restare almeno 4.5:1.
- **Barra di avviso**: attivabile per singola connessione; è una barra piena del colore della connessione sopra l'area principale, con un pulsante per sbloccare la modifica nella tab.
  - Testo **completamente personalizzabile** per connessione: un **titolo** (es. "PRODUCTION") e un **messaggio** libero.
  - Variabili sostituite al momento: `{connection}`, `{host}`, `{database}`, `{user}`, `{mode}` (sola lettura / modifica sbloccata). Una variabile sconosciuta resta scritta così com'è.
  - Anteprima in tempo reale nella finestra della connessione.
  - Il colore del testo (bianco o nero) viene scelto automaticamente per garantire il contrasto con il colore della connessione.
- Etichetta dell'ambiente (es. PROD) su tab, percorso e albero; bordo superiore della tab nel colore della connessione.
- **Apertura in sola lettura** come impostazione predefinita per connessione; sblocco per singola tab.
- **Conferma digitata** (scrivere il nome della collection o del database) per delete, drop, import con drop e modifiche in blocco sulle connessioni protette.
- Bozze: [`15-production-connection.png`](docs/mockups/15-production-connection.png), [`12-connection-manager.png`](docs/mockups/12-connection-manager.png).

## 14. Indici

- Elenco con chiavi, opzioni (unique, sparse, TTL, partial, hidden), dimensione e **utilizzo** (`$indexStats`).
- Creazione (con anteprima del comando), eliminazione con conferma, nascondi / mostra indice.
- Dallo stato del server e dall'Explain: suggerimento di creare l'indice quando una query fa COLLSCAN.

## 15. Database e collection

- Crea, rinomina, elimina database e collection (con conferma digitata sulle connessioni protette).
- Collection capped, viste (`create` con `viewOn` e pipeline), regole di validazione (`collMod`).

## 16. Lettura dal replica set e controllo delle query

- **Read preference** per connessione e sovrascrivibile per tab (primary, primaryPreferred, secondary, secondaryPreferred, nearest).
- **Timeout** delle query (`maxTimeMS`), predefinito nelle impostazioni e modificabile per tab.
- Pulsante **Stop** per interrompere la query in corso nella tab (chiusura del cursore / `killOp`).

## 17. Modifiche in blocco

- Update e delete per query (`updateMany` / `deleteMany`) dalla tab della collection.
- Prima di confermare: conteggio dei documenti coinvolti e anteprima di alcuni documenti prima/dopo.

## 18. Autocompletamento dei campi

- Nei campi Query, Projection, Sort e nell'aggregation editor: suggerimento dei nomi dei campi (anche annidati) e del loro tipo, ricavati da un campione di documenti (`$sample`), memorizzato per collection.
- Avviso quando un campo usato nella query non compare nel campione (es. `customerID` vs `customerId`).

## 19. Profiler e query lente

- Attiva / disattiva il profiler per database (livello e soglia in ms).
- Vista di `system.profile`: query lente con durata, piano, documenti esaminati, apertura nella tab della collection.

## 20. Import ed export delle connessioni

- **Import da Studio 3T**: lettura della configurazione di Studio 3T (cartella `.3T` dell'utente) per importare nome, host, replica set, autenticazione, TLS e SSH. Le password potrebbero non essere recuperabili: in quel caso vengono chieste al primo collegamento.
- Import da un elenco di connection string (`mongodb://`, `mongodb+srv://`), una per riga.
- Export e import di un file di connessioni di Mongrove (JSON) per spostarle su un altro computer o condividerle con il team: nome, host, replica set, ambiente, colore, TLS e SSH.
- Le password e le passphrase **non** vengono esportate: vengono chieste al primo collegamento.

## 21. Schermate aggiuntive (bozze presenti)

Editor di documento con scelta del tipo BSON per campo, pannello cronologia query, gestione connessioni, impostazioni, stati di errore e di attesa (connessione persa, permessi insufficienti, query in corso, nessun risultato con suggerimento sul nome del campo).

## 22. Finestre e istanza

- **Istanza singola**: avviare Mongrove una seconda volta apre una nuova finestra dell'istanza già in esecuzione (`app.requestSingleInstanceLock`), non un secondo processo.
- **Più finestre**, ognuna con le sue tab; connessioni, tunnel SSH, cronologia, query salvate e impostazioni sono condivisi tra le finestre.
- **Tab trascinabili** tra finestre; trascinare una tab fuori dalla finestra ne crea una nuova.
- Tinta e barra di avviso (§13) si applicano per finestra, in base alla tab attiva.
- **Ripristino della sessione**: finestre, tab, query, pipeline e script aperti vengono salvati di continuo e ripristinati alla riapertura (anche dopo una chiusura imprevista).
- (Futuro, opzionale) avvio con una cartella dati separata da riga di comando per avere un'istanza indipendente.

## 23. Copia e incolla di documenti

### Copia
- Copia di uno o più documenti selezionati (Ctrl+C) dalla vista albero, tabella, JSON, dall'editor di documento e dai risultati di SmartShell e aggregation.
- Sugli appunti di sistema finisce testo leggibile da qualsiasi programma; più documenti vengono separati da una riga vuota.
- Formato del testo scelto nelle impostazioni (predefinito: sintassi shell): sintassi shell (`ObjectId("…")`, `ISODate("…")`, `NumberLong(…)`, `NumberDecimal("…")`), Extended JSON relaxed, Extended JSON canonical.
- Contemporaneamente Mongrove conserva una copia interna con i **tipi BSON esatti**: incollando dentro Mongrove non si perde nulla (Int32 vs Int64 vs Double, Decimal128, Binary, UUID…), anche tra connessioni diverse (es. da produzione a test).
- Menu contestuale: copia documento, copia documenti come array JSON, copia valore, copia chiave, copia percorso del campo (`caller.number`), copia `_id`, copia come riga CSV.

### Incolla
- Ctrl+V (o menu contestuale) sulla tab di una collection, sui suoi risultati o sul nodo della collection nell'albero inserisce i documenti in quella collection.
- Accetta testo da **qualsiasi origine** (Mongrove, mongosh, altri client MongoDB, un editor di testo, un file .txt):
  - un singolo documento;
  - un **array JSON** di documenti;
  - **più documenti separati da spazi, a capo e/o virgole** (anche mescolati);
  - un documento per riga (JSON Lines / output di mongoexport);
  - sintassi shell (`ObjectId()`, `ISODate()`, `new Date()`, `NumberLong()`, `NumberInt()`, `NumberDecimal()`, `UUID()`, `BinData()`, `Timestamp()`, `/regex/flags`), chiavi senza virgolette, stringhe con apici singoli, virgole finali, commenti `//`;
  - Extended JSON relaxed e canonical (`{"$oid": …}`, `{"$date": …}`, `{"$numberLong": …}`…).
- Il parsing non esegue mai codice (nessun `eval`).
- Prima di inserire si apre l'**anteprima di incolla**:
  - collection di destinazione (con etichetta dell'ambiente) e numero di documenti riconosciuti;
  - elenco dei documenti riconosciuti, apribili;
  - errori con riga e colonna nel testo originale; si può correggere il testo nell'anteprima o incollare solo i documenti validi;
  - gestione degli `_id`: mantieni (errore sui duplicati), **genera nuovi `_id`**, sostituisci i documenti esistenti, salta quelli già presenti;
  - tipi numerici: mantieni come nel testo / converti gli interi in Int32 o Int64.
- Rispetta sola lettura e conferma digitata delle connessioni protette (§13).
- Incolla grandi quantità a blocchi (`insertMany` / `bulkWrite` con `ordered: false`), con avanzamento, annullamento e riepilogo finale (inseriti, saltati, errori).
- Nell'editor di documento: incollare un oggetto JSON aggiunge/sostituisce i campi corrispondenti (con evidenza delle modifiche).
- Trascinare un file `.json` / `.txt` sulla collection equivale a incollarne il contenuto (stessa anteprima).

## 24. Server MCP

Mongrove espone un server **MCP (Model Context Protocol)** che permette ad assistenti AI e ad altri client MCP di esplorare e interrogare MongoDB attraverso le connessioni salvate, con le stesse protezioni dell'app: connessioni nascoste per default e abilitate una per una (lettura o lettura e scrittura), con la scelta dei database esposti per ciascuna (tutti o una selezione), conferma dell'utente per ogni scrittura, limiti sui risultati, nessuna credenziale esposta, ogni chiamata registrata nella cronologia.

Specifica completa: [`features/mcp-server.md`](features/mcp-server.md).

## Fuori ambito (per ora)

Query builder visuale, query SQL, generazione codice per linguaggi diversi dalla shell,
confronto/sincronizzazione di collection, schema explorer, task pianificati.
