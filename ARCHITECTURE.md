# Architettura

## Stack

| Area | Scelta |
|---|---|
| Shell applicativa | Electron (ultima stabile) |
| Build / dev | electron-vite (Vite per main, preload, renderer) |
| Linguaggio | TypeScript strict ovunque |
| UI | React + Tailwind CSS + componenti Radix UI / shadcn |
| Stato UI | Zustand |
| Editor | Monaco Editor (`@monaco-editor/react`) |
| Tabelle / alberi | TanStack Table + TanStack Virtual |
| Database | driver ufficiale `mongodb` (Node) |
| Parsing sintassi shell | `ejson-shell-parser` (mongodb-js) |
| BSON / EJSON | `bson` |
| SSH tunnel | `ssh2` |
| Shell | `@mongosh/browser-runtime-electron`, `@mongosh/autocomplete` |
| CSV | `csv-parse` / `csv-stringify` (streaming) |
| i18n | i18next + react-i18next (renderer) e i18next nel main; messaggi in formato ICU (`i18next-icu`) per plurali e variabili; `Intl` per date e numeri |
| Persistenza locale | file JSON in `app.getPath('userData')`; segreti via `safeStorage` |
| MCP | `@modelcontextprotocol/sdk` (TypeScript) nel processo main: Streamable HTTP su 127.0.0.1 + launcher stdio |
| Packaging | electron-builder (NSIS per Windows, dmg per macOS, AppImage/deb per Linux) |
| Test | Vitest (unit), Playwright for Electron (e2e), `mongodb-memory-server` |

## Processi

```
┌──────────────────────────── Renderer (React) ────────────────────────────┐
│ UI, tab, editor, viste dei risultati. NESSUN accesso a Node né al DB.    │
└───────────────▲──────────────────────────────────────────────────────────┘
                │ window.api.*  (contextBridge, tipizzato)
┌───────────────┴──────────── Preload ─────────────────────────────────────┐
│ Espone un'API minima e tipizzata. contextIsolation: true, sandbox: true. │
└───────────────▲──────────────────────────────────────────────────────────┘
                │ ipcRenderer.invoke / eventi
┌───────────────┴──────────── Main (Node) ─────────────────────────────────┐
│ ConnectionManager  → MongoClient + tunnel SSH per connessione            │
│ QueryService       → find, count, explain, CRUD documenti                │
│ AggregationService → aggregate, anteprima per fase                       │
│ ShellService       → runtime mongosh per tab SmartShell                │
│ ImportExportService→ job in streaming con progresso e annullamento       │
│ GridFSService      → elenco, download, stream audio                      │
│ McpService         → server MCP: tool, permessi, limiti, audit           │
│ Storage            → connessioni, query salvate, cronologia, impostazioni│
└──────────────────────────────────────────────────────────────────────────┘
```

## Struttura cartelle (prevista)

```
src/
  main/
    index.ts                 # bootstrap finestra, sicurezza
    ipc/                     # un file per dominio, registra gli handler
    services/
      connections/           # ConnectionManager, ssh tunnel, tls
      query/                 # find, explain, CRUD
      aggregation/
      shell/
      import-export/         # json, ndjson, csv, bson
      gridfs/
      history/
      mcp/                   # server MCP (vedi features/mcp-server.md)
    storage/                 # persistenza JSON + safeStorage
  preload/
    index.ts                 # contextBridge
  shared/
    types/                   # tipi condivisi main/renderer (DTO, IPC contract)
    ipc-contract.ts          # nomi canali + firme
    bson-serialize.ts        # serializzazione BSON ↔ EJSON per l'IPC
  locales/
    en/*.json                # testi in inglese (lingua di base), un file per area
    it/*.json                # traduzioni italiane
  renderer/
    src/
      app/                   # layout, tema, scorciatoie
      features/
        connections/
        explorer/            # albero laterale
        tabs/
        query/
        results/             # vista albero, tabella, editor documento
        aggregation/
        shell/
        import-export/
        gridfs/
        history/
      components/ui/         # componenti di base (shadcn)
      lib/
docs/reference/              # materiale privato di riferimento (solo locale, escluso da git)
```

## Decisioni chiave

1. **Tutto l'accesso al DB nel main process.** Il renderer chiede, il main esegue. Più sicuro e
   permette di riusare tunnel e pool di connessioni tra le tab.
2. **BSON attraverso l'IPC come EJSON canonical.** Il structured clone di Electron perde i tipi
   BSON: si serializza sempre in EJSON canonical (`bson` → `EJSON.serialize`) e si ricostruisce dall'altro lato.
   I tipi non vanno mai persi (Long, Decimal128, Date, Binary/UUID…).
3. **Sintassi shell nei campi di query.** L'input dell'utente viene interpretato con
   `ejson-shell-parser` in modalità sicura (niente esecuzione di codice arbitrario). Il codice
   generato nel tab "Query Code" usa lo stesso formattatore.
4. **Paginazione con skip/limit** sulla query dell'utente; conteggio totale con `countDocuments`
   lanciato separatamente e annullabile (su collection grandi può essere lento).
5. **Operazioni lunghe come job**: ID job, eventi di progresso via IPC, annullamento con
   `AbortSignal` / chiusura cursori.
6. **SSH**: `ssh2` apre un server locale su porta effimera (127.0.0.1) che inoltra al target;
   il MongoClient si collega a quella porta. Per i replica set via SSH si usa
   `directConnection` sul membro scelto oppure un tunnel per membro.
7. **Sicurezza Electron**: `contextIsolation`, `sandbox`, `nodeIntegration: false`, CSP restrittiva,
   nessun `remote`, validazione degli argomenti IPC nel main.
8. **i18n**: le chiavi sono per area (`query.run`, `paste.idHandling.skip`); i file `src/shared/locales/<lingua>/<area>.json` sono usati sia dal main sia dal renderer. Un test confronta ogni lingua con l'inglese e segnala chiavi mancanti o in più; un controllo di lint vieta testi letterali nei componenti JSX.
9. **MCP nel processo main**: i tool MCP chiamano gli stessi servizi usati dall'interfaccia (nessun secondo accesso al database), passano dagli stessi controlli di permesso e finiscono nella stessa cronologia. Le richieste di conferma arrivano all'utente via IPC nella finestra attiva.
