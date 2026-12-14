# Mongrove

Client desktop open source per MongoDB (Windows, macOS, Linux).

Il nome: Mongo + mangrove (mangrovia), un albero dalle radici intrecciate, come la vista ad albero dei dati, e verde come MongoDB.

Stato: **progettazione**: specifica, roadmap e bozze grafiche sono pronte, il codice non è ancora stato scritto.

![Query su una collection, vista ad albero](docs/mockups/01-query-tree.png)

## Cosa farà

- Connessioni dirette e replica set, con autenticazione, TLS e tunnel SSH
- Albero di connessioni, database, collection, indici e bucket GridFS
- Query con vista ad albero e a tabella, modifica dei documenti con i tipi BSON esatti
- Aggregation editor a fasi con anteprima, SmartShell basata su mongosh
- Cronologia delle query sempre a portata di mano
- Copia e incolla di documenti da qualsiasi origine
- Import/export JSON, CSV e BSON, GridFS con riproduzione audio
- Utenti e ruoli, stato del server e operazioni in corso
- Protezione degli ambienti di produzione: colore per connessione, barra di avviso, sola lettura
- Server MCP integrato per assistenti AI, con permessi per connessione e database e conferma delle scritture
- Interfaccia multilingua (inglese e italiano per iniziare)

## Bozze grafiche

| | |
|---|---|
| ![Query, vista a tabella](docs/mockups/02-query-table-light.png) | ![Aggregation editor](docs/mockups/03-aggregation.png) |
| ![SmartShell](docs/mockups/07-smartshell.png) | ![Connessione di produzione](docs/mockups/15-production-connection.png) |
| ![Stato del server](docs/mockups/06-server-status.png) | ![Utenti e ruoli](docs/mockups/05-users-roles.png) |
| ![Impostazioni MCP](docs/mockups/17-mcp-settings.png) | ![Conferma MCP](docs/mockups/18-mcp-confirm.png) |

Tutte le schermate: [docs/mockups/](docs/mockups/).

## Documenti

- [PROJECT.md](PROJECT.md): funzioni
- [ARCHITECTURE.md](ARCHITECTURE.md): stack e struttura
- [ROADMAP.md](ROADMAP.md): fasi di sviluppo
- [features/](features/README.md): una specifica per ogni funzione aggiunta
- [CONTRIBUTING.md](CONTRIBUTING.md): come contribuire
- [CLAUDE.md](CLAUDE.md): istruzioni per gli agenti AI

## Requisiti

- Node.js 20 o superiore

## Licenza

[Apache License 2.0](LICENSE)
