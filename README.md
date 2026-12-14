# MonaSupply

MonaSupply is an internal operations application for managing products, inventory, and order fulfillment. It uses a modular monolith so the Products, Inventory, and Orders domains can evolve independently while sharing one API process and SQLite database.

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

Use **Overview** for the fulfillment queue, recent activity, and stock alerts. **Products** manages the catalog, **Inventory** tracks available units and adjustments, and **Orders** handles order entry and fulfillment. A fresh database includes sample products, stock movements, and orders in every lifecycle state. Existing populated databases are left intact; use a new `DATABASE_PATH` to preview the expanded sample data without replacing your records.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the API and web development servers together |
| `npm run build` | Build shared contracts, API, and frontend |
| `npm run lint` | Lint the repository |
| `npm run typecheck` | Type-check all workspaces |
| `npm test` | Run API and frontend unit tests |
| `npm run db:init` | Apply development database migrations and seed starter records |
| `npm run db:reset` | Recreate the development database and starter records |

The API initializes its database automatically when it starts. By default, development data lives at `data/monasupply.sqlite`; set `DATABASE_PATH` to use another file. `PORT` defaults to `3001`. The web development server defaults to `5173`. Stop the development servers before running `npm run db:reset`.

Tests create an isolated in-memory SQLite database. They do not read or modify the development database.

## Architecture

- `apps/web`: React, TypeScript, and Vite frontend.
- `apps/api`: Express and TypeScript API process, SQLite initialization, and versioned schema migrations.
- `packages/contracts`: Shared TypeScript data and request contracts used across application workspaces.

Products, Inventory, and Orders are business modules under `apps/api/src/modules`. Each module has a `contract.ts` (service interface), `service.ts` (business logic), and `routes.ts` (thin HTTP layer). Modules own their tables and interact only through injected service interfaces wired in `apps/api/src/app.ts`.

### API

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/products?search=&category=&minPriceCents=&maxPriceCents=` | List and filter products |
| `GET` / `PATCH` | `/api/products/:id` | Retrieve or update a product |
| `POST` | `/api/products` | Create a product (starts with zero stock) |
| `GET` | `/api/inventory?lowStock=true` | List stock levels |
| `GET` | `/api/inventory/adjustments?productId=` | Adjustment history, newest first |
| `GET` | `/api/inventory/:productId` | Current stock for a product |
| `POST` | `/api/inventory/:productId/adjustments` | Adjust stock with `{ delta, reason }` |
| `PUT` | `/api/inventory/:productId/threshold` | Set `{ lowStockThreshold }` |
| `GET` / `POST` | `/api/orders` | List orders (`?status=`) or create one with `{ items: [{ productId, quantity }] }` |
| `GET` | `/api/orders/:id` | Retrieve an order |
| `POST` | `/api/orders/:id/confirm` \| `fulfill` \| `cancel` | Change order status |

Prices are integer cents. Orders capture product name, SKU, and unit price at creation, so later price changes do not alter historical totals. Order status moves from pending to confirmed or cancelled, and from confirmed to fulfilled or cancelled; fulfilled and cancelled are terminal. Pending orders do not reserve stock. Confirmation deducts stock and cancellation of a confirmed order restores it, each in a single transaction with the status change. Errors use the `{ error: { code, message, details? } }` shape.

## GitHub Codespaces

The checked-in `.devcontainer/devcontainer.json` selects a Node 24 development container, installs dependencies when the codespace is created, and forwards the Vite port. Run `npm run dev` in the integrated terminal to start the application.
