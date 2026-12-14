# Roadmap

Ogni fase si chiude con un'app avviabile e provata su un MongoDB reale.

## Fase 0 — Setup
- [ ] Scaffold electron-vite + React + TypeScript + Tailwind
- [ ] Lint (ESLint + Prettier), Vitest, struttura cartelle come in ARCHITECTURE.md
- [ ] Contratto IPC tipizzato e serializzazione EJSON
- [ ] Tema chiaro/scuro, layout base (sidebar + area tab)
- [ ] i18n: i18next nel renderer e nel main, file en + it, selettore lingua, controllo chiavi mancanti in CI
- [ ] electron-builder configurato (Windows come primo target)

## Fase 1 — Esplorazione e query
- [ ] Gestore connessioni (diretta, replica set, URI, auth)
- [ ] TLS (CA, certificato client, opzioni invalid)
- [ ] SSH tunnel (password e chiave privata)
- [ ] Salvataggio connessioni con credenziali cifrate
- [ ] Gestione connessioni (elenco, gruppi, duplica, elimina)
- [ ] Ambiente e colore per connessione, tinta dello spazio di lavoro, barra di avviso
- [ ] Apertura in sola lettura e sblocco per tab
- [ ] Read preference e timeout delle query, pulsante Stop
- [ ] Albero: database, Collections (N), GridFS Buckets (N), System (N), Indexes (N)
- [ ] Ricerca nell'albero (Ctrl+F) e pulsante aA
- [ ] Tab multiple + breadcrumb
- [ ] Istanza singola, più finestre, tab trascinabili tra finestre
- [ ] Ripristino della sessione
- [ ] Campi Query / Projection / Sort / Skip / Limit con sintassi shell
- [ ] Risultati: vista albero e vista tabella, paginazione, contatore
- [ ] Tab Query Code (shell) con Copy code
- [ ] Tab Explain

## Fase 2 — Modifica e produttività
- [ ] Modalità sola lettura / modifica (lucchetto)
- [ ] Aggiungi, modifica (JSON), modifica inline con tipo BSON, elimina documenti
- [ ] Conferma / annulla modifiche in sospeso
- [ ] Copia documenti (testo + copia interna con tipi BSON esatti)
- [ ] Parser di incolla tollerante (array, documenti separati da spazi/virgole, shell, EJSON) con test
- [ ] Anteprima di incolla con gestione _id e inserimento a blocchi
- [ ] Incolla tramite trascinamento di file .json/.txt
- [ ] Load / Save query, Set default query
- [ ] Registro cronologia (query, pipeline, shell, errori) condiviso tra finestre
- [ ] Cronologia: pannello laterale fisso (Ctrl+H), pulsanti nelle toolbar, nodo Collection history
- [ ] Cronologia nel campo Query (menu ultime query, Alt+↑/↓) e in SmartShell (↑/↓, Ctrl+R)
- [ ] Cronologia: ambiti collection/database/connessione/tutto, filtri, riapri su altra connessione, note, export
- [ ] Indici: elenco con utilizzo, crea, elimina, nascondi
- [ ] Crea / rinomina / elimina database e collection, viste, validazione
- [ ] Modifiche in blocco con anteprima e conferma digitata
- [ ] Autocompletamento dei nomi dei campi

## Fase 3 — Aggregation editor
- [ ] Lista fasi con checkbox, add/rename/delete/riordina
- [ ] Editor per fase con modelli per operatore
- [ ] Anteprima input/output per fase
- [ ] Load/Save pipeline, Copy/Paste, history
- [ ] Query Code ed Explain della pipeline
- [ ] "Open query in… → Aggregation editor" dalla tab query

## Fase 4 — SmartShell
- [ ] Integrazione runtime mongosh per tab
- [ ] Autocompletamento in Monaco
- [ ] Esecuzione tutto / selezione / riga, output testuale + viste albero/tabella
- [ ] "Open query in… → SmartShell"

## Fase 5 — Import/Export e GridFS
- [ ] Export JSON / NDJSON / CSV / BSON (collection, più collection, database)
- [ ] Import JSON / NDJSON / CSV / BSON con modalità insert/upsert/drop
- [ ] Job con progresso e annullamento
- [ ] Tab GridFS: elenco, ricerca, download, anteprima e riproduzione audio

## Fase 5b — Utenti e stato del server
- [ ] Tab Users and roles: elenco, filtro, dettaglio utente
- [ ] Crea / modifica / elimina utente, concedi e revoca ruoli
- [ ] Custom roles
- [ ] Tab Server status: intestazione, indicatori, aggiornamento automatico
- [ ] Grafico operazioni/s, membri del replica set
- [ ] Operazioni in corso con filtro e Kill
- [ ] Profiler e vista delle query lente
- [ ] Import connessioni da Studio 3T
- [ ] Import/export connessioni (elenco di URI, file JSON senza segreti)

## Fase 5c — Server MCP
- [ ] Server MCP nel main (Streamable HTTP su 127.0.0.1 con token) e launcher stdio
- [ ] Pagina impostazioni MCP: attivazione, configurazioni pronte per i client, limiti
- [ ] Accesso per connessione (nascosta / lettura / lettura e scrittura) con regole per la produzione
- [ ] Database esposti per connessione: tutti / selezione (admin, local, config esclusi di default)
- [ ] Tool di lettura, tool di scrittura con conferma, risorsa schema
- [ ] Approvazione dei nuovi client, pausa, attività nella cronologia
- [ ] Test: matrice permessi, limiti, nessun segreto nei risultati

## Fase 6 — Rifinitura e distribuzione
- [ ] Impostazioni (dimensione pagina predefinita, limite history, tema, font)
- [ ] Installer Windows, macOS, Linux
- [ ] Icona (una mangrovia stilizzata, senza usare la foglia di MongoDB per evitare problemi di marchio)
