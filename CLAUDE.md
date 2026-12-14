# CLAUDE.md

Istruzioni per gli agenti che lavorano su questo repository.

## Cos'è
Client desktop MongoDB in Electron, con le funzioni descritte in `PROJECT.md` e in `features/`.
Prima di iniziare un lavoro leggi:
- `PROJECT.md` — cosa deve fare l'app (fonte di verità sulle funzioni)
- `ARCHITECTURE.md` — stack, processi, struttura cartelle, decisioni
- `ROADMAP.md` — fasi e stato; spunta le voci completate
- `docs/mockups/` — bozze grafiche dell'interfaccia (immagini PNG)
- `docs/reference/` (se presente) — materiale privato di riferimento, **solo in locale ed escluso da git**: non copiarne nomi, IP, dati o riferimenti a prodotti di terzi in codice, test, documentazione o mockup.
- `features/` — una specifica per ogni funzione aggiunta dopo PROJECT.md (vedi `features/README.md`)
- `CONTRIBUTING.md` — regole per le pull request (progetto open source)

## Comandi
```bash
npm install
npm run dev          # avvio in sviluppo
npm run typecheck
npm run lint
npm test             # Vitest (usa mongodb-memory-server)
npm run build        # build di produzione
npm run dist:win     # installer Windows (anche dist:mac, dist:linux)
```
(Da aggiornare se cambiano gli script in `package.json`.)

## Regole
- **TypeScript strict**, niente `any` se non motivato con un commento.
- **Nessun accesso a Node o al database dal renderer.** Tutto passa dal preload (`window.api`)
  e da handler IPC nel main, definiti in `src/shared/ipc-contract.ts`.
- **Tipi BSON**: attraverso l'IPC sempre EJSON canonical. Mai convertire ObjectId, Long,
  Decimal128, Date, Binary in stringhe o numeri JS "per comodità".
- **Input di query** interpretato con `ejson-shell-parser`; mai `eval` o `new Function`
  su input dell'utente (l'esecuzione di codice è solo nella SmartShell, via runtime mongosh).
- **Operazioni distruttive** (delete, drop, import con drop, `$out`/`$merge`) solo dopo conferma esplicita nell'interfaccia.
- **Segreti** (password, passphrase, chiavi) solo tramite `safeStorage`; mai nei log, mai in chiaro su disco.
- Operazioni lunghe: streaming, progresso, annullabili. L'interfaccia non deve mai bloccarsi.
- Sicurezza Electron: `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, CSP.
- **i18n**: nessun testo visibile all'utente scritto nel codice (componenti, menu, dialoghi, `aria-label`, errori di Mongrove). Ogni testo è una chiave in `src/shared/locales/en/*.json` con la traduzione in `it/`; plurali e variabili con il formato ICU; date e numeri con `Intl`. Aggiungendo una chiave aggiungi sempre anche la traduzione italiana.
- Commenti nel codice in inglese; la documentazione di progetto può essere in italiano.
- Componenti React piccoli, organizzati per funzione in `src/renderer/src/features/`.
- Ogni servizio del main ha test unitari su `mongodb-memory-server`.

## Come lavorare
0. **Ogni funzione nuova o modificata ha il suo file in `features/`**, creato da `features/_TEMPLATE.md` e aggiornato nella stessa modifica del codice (sezione Changelog). Aggiungi le funzioni nuove all'indice di `features/README.md`. Se il file della funzione esiste già, l'implementazione deve rispettarlo.
1. Prendi la prossima voce non spuntata in `ROADMAP.md` (o quella richiesta).
2. Implementa, aggiungi test, esegui `typecheck`, `lint`, `test`. Titoli di commit e PR in formato Conventional Commits (`feat(area): …`, `fix(area): …`).
3. Spunta la voce in `ROADMAP.md`. Se cambi una decisione architetturale, aggiorna `ARCHITECTURE.md`.
4. Se una funzione non è chiara, segui `PROJECT.md`, `features/` e le bozze grafiche; se manca, chiedi invece di inventare.
