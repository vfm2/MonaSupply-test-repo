# MonaSupply

MonaSupply is a lightweight order and inventory management application foundation. It uses a modular monolith so the Products, Inventory, and Orders domains can evolve independently while sharing one API process and SQLite database.

## Requirements

- Node.js 24 LTS
- npm 10 or later (included with Node.js 24)

No database server, Docker, credentials, or external services are required. SQLite is embedded in the API process.

## Get started

```sh
npm ci
npm run dev
```

Open the Vite URL printed in the terminal (normally `http://localhost:5173`). The root development command starts the API on port 3001 and the web app on port 5173. Vite proxies `/api` requests to the local API.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the API and web development servers together |
| `npm run build` | Build shared contracts, API, and frontend |
| `npm run lint` | Lint the repository |
| `npm run typecheck` | Type-check all workspaces |
| `npm test` | Run API database and frontend unit tests |
| `npm run db:init` | Apply development database migrations and seed starter records |
| `npm run db:reset` | Recreate the development database and starter records |

The API initializes its database automatically when it starts. By default, development data lives at `data/monasupply.sqlite`; set `DATABASE_PATH` to use another file. `PORT` defaults to `3001`. The web development server defaults to `5173`. Stop the development servers before running `npm run db:reset`.

Tests create an isolated in-memory SQLite database. They do not read or modify the development database.

## Architecture

- `apps/web`: React, TypeScript, and Vite frontend.
- `apps/api`: Express and TypeScript API process, SQLite initialization, and versioned schema migrations.
- `packages/contracts`: Shared TypeScript data and request contracts used across application workspaces.

Products, Inventory, and Orders are the intended business-module boundaries. Database tables and shared contracts establish their initial data relationships; business routes and workflows are intentionally not implemented in this foundation.

## GitHub Codespaces

The checked-in `.devcontainer/devcontainer.json` selects a Node 24 development container, installs dependencies when the codespace is created, and forwards the Vite port. Run `npm run dev` in the integrated terminal to start the application.
