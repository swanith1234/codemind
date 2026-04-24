# Code-Mind — AI Code Intelligence Engine

A standalone, deterministic code intelligence engine that builds a structural understanding of any TypeScript/JavaScript codebase by parsing its AST and persisting the results to a local database.

---

## Architecture

```
code-mind/
├── src/
│   ├── index.ts                 # Orchestrator (CLI entry point)
│   ├── types/
│   │   └── index.ts             # Shared TypeScript interfaces
│   ├── scanner/
│   │   └── index.ts             # Recursive file system scanner
│   ├── parser/
│   │   └── index.ts             # ts-morph AST extractor
│   ├── db/
│   │   └── client.ts            # Singleton Prisma client
│   └── ingestion/
│       ├── fileIngestor.ts      # Upserts File records
│       └── functionIngestor.ts  # Upserts Function records
├── prisma/
│   └── schema.prisma            # Full database schema
├── package.json
└── tsconfig.json
```

## Layer Map

| Layer | Files | Purpose |
|-------|-------|---------|
| **Static Understanding** | scanner, parser | AST/Call Graphs |
| **Runtime Understanding** | (Phase 3) | Trace IDs, Logs |
| **AI Reasoning** | (Phase 4) | LLM integration |

---

## Setup

```bash
npm install
npx prisma db push        # Creates the SQLite database
npx prisma generate       # Generates the Prisma client
```

## Usage

```bash
# Ingest any local codebase
npx ts-node src/index.ts /path/to/your/project

# Or via npm script
npm run ingest -- /path/to/your/project
```

## Environment

Create a `.env` file:

```env
DATABASE_URL="file:./code-mind.db"
```

---

## Phase Roadmap

- [x] **Phase 1** — File Scanner + AST Parser (ts-morph)
- [x] **Phase 2** — Prisma Ingestion of Files & Functions
- [ ] **Phase 3** — Call Graph Edges + Import/Export Ingestion
- [ ] **Phase 4** — Runtime Log Ingestion (Trace IDs)
- [ ] **Phase 5** — LLM Reasoning Layer
