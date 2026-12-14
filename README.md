# MonaSupply

MonaSupply is an internal operations application for managing a product catalog, tracking stock, and fulfilling orders. The **Overview** shows pending and confirmed orders, recent activity, and low-stock and out-of-stock products. The **Products**, **Inventory**, and **Orders** views provide the tools to act on that information.

## Architecture

MonaSupply is a modular monolith: one Express API process and one embedded SQLite database. The React frontend sends JSON requests to `/api`; in development, Vite proxies them to Express. The API wires the business modules together through injected service interfaces. Shared TypeScript contracts define request and response shapes, but the API owns validation and business decisions.

```mermaid
flowchart LR
    Web["React UI (Vite)"] -->|"/api JSON"| API["Express routes"]
    Contracts["Shared TypeScript contracts"] -.-> Web
    Contracts -.-> API
    API --> Products["Products service"]
    API --> Inventory["Inventory service"]
    API --> Orders["Orders service"]
    Orders -->|"Read product snapshots"| Products
    Orders -->|"Check and adjust stock"| Inventory
    Products -->|"Initialize and read stock"| Inventory
    Products --> DB[("SQLite")]
    Inventory --> DB
    Orders --> DB
```

| Path | Responsibility |
| --- | --- |
| `apps/web/src/` | Views, forms, and API client for the operations UI |
| `apps/api/src/app.ts` | Express setup and service wiring |
| `apps/api/src/modules/products/` | Catalog validation, search and filters, SKU uniqueness, and product snapshots |
| `apps/api/src/modules/inventory/` | Available quantities, low-stock thresholds, and adjustment history |
| `apps/api/src/modules/orders/` | Order creation, totals, and status transitions |
| `apps/api/src/db.ts`, `apps/api/src/seed.ts` | SQLite schema migrations and sample data |
| `packages/contracts/` | Types shared by the API and frontend |
| `apps/api/test/`, `apps/web/src/*.test.ts` | API service, HTTP, cross-module, and frontend tests |
| `.github/workflows/ci.yml`, `.devcontainer/` | GitHub Actions checks and Codespaces setup |

## Business rules

- **Product and SKU:** A product is a catalog entry with a unique stock-keeping unit. SKUs are trimmed and stored uppercase; uniqueness is case-insensitive. Prices are stored as non-negative integer cents.
- **Available stock:** Products start at zero units with a default low-stock threshold of five. A quantity at or below its threshold is low stock; the UI distinguishes zero units as out of stock. Manual adjustments require a nonzero integer delta and a reason. Stock cannot go negative. Successful adjustments record the delta, reason, and order ID when applicable.
- **Order and line item:** A line item records one product, a positive quantity, and the product's name, SKU, and unit price at order creation. Each product can appear only once per order. The total is the sum of quantity times captured unit price for each item. Later catalog edits do not change those snapshots or totals.

```mermaid
stateDiagram-v2
    [*] --> Pending
    Pending --> Confirmed: Confirm and deduct stock
    Pending --> Cancelled: Cancel without changing stock
    Confirmed --> Fulfilled: Fulfill without changing stock
    Confirmed --> Cancelled: Cancel and restore stock
    Fulfilled --> [*]
    Cancelled --> [*]
```

Creating an order checks current availability but does not reserve stock. Confirmation checks stock again and deducts all line items in the same transaction as the status change. If any item is short, the order stays pending and no quantities or adjustment records change. Cancelling a confirmed order restores its stock in the same transaction as cancellation. Fulfilled and cancelled orders are terminal; repeated or invalid actions return a conflict rather than applying another adjustment.

## API overview

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Check API and database readiness |
| `GET` | `/api/products` | List products; filter by `search`, `category`, `minPriceCents`, or `maxPriceCents` |
| `POST` | `/api/products` | Create a product with `name`, `sku`, `category`, `priceCents`, and optional `description` |
| `GET` / `PATCH` | `/api/products/:id` | Retrieve or partially update a product |
| `GET` | `/api/inventory` | List stock levels; use `?lowStock=true` for low stock only |
| `GET` | `/api/inventory/adjustments` | List adjustment history, newest first; optionally filter by `productId` |
| `GET` | `/api/inventory/:productId` | Read current stock for a product |
| `POST` | `/api/inventory/:productId/adjustments` | Adjust stock with `{ delta, reason }` |
| `PUT` | `/api/inventory/:productId/threshold` | Set `{ lowStockThreshold }` |
| `GET` / `POST` | `/api/orders` | List orders (optional `status` filter) or create one with `{ items: [{ productId, quantity }] }` |
| `GET` | `/api/orders/:id` | Retrieve an order with line items and total |
| `POST` | `/api/orders/:id/confirm`, `/api/orders/:id/fulfill`, `/api/orders/:id/cancel` | Apply an order status transition |

API errors use `{ error: { code, message, details? } }`. Validation errors return `400`; missing records return `404`; duplicate SKUs, insufficient stock, and invalid transitions return `409`. Stock shortage details identify the product and its requested and available quantities.

## Local setup

Use Node.js 24 LTS (see `.nvmrc`) and npm 10 or later. No separate database server is needed.

```sh
npm ci
npm run dev
```

Open the Vite URL printed in the terminal, normally `http://localhost:5173`. The development command also starts the API on port `3001`. If your environment uses GitHub Central Feed Services, install from the repository root with `gh cfs -- npm ci` instead.

## GitHub Codespaces

Create a codespace for this repository. The dev container configures Node.js 24, runs `npm ci` on creation, and forwards port `5173`. Run `npm run dev` in the integrated terminal and open **MonaSupply** from the **Ports** tab. Vite proxies requests to the API inside the codespace, so port `3001` does not need to be forwarded.

## Commands

Run these commands from the repository root:

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the API and frontend development servers |
| `npm run lint` | Lint the repository |
| `npm run typecheck` | Type-check the workspaces, including API test code |
| `npm test` | Run all API and frontend tests |
| `npm run build` | Build shared contracts, API, and frontend |
| `npm start` | Start the compiled API after building; does not serve the frontend |
| `npm run db:init` | Apply development database migrations and seed an empty catalog |
| `npm run db:reset` | Delete and recreate the selected development database with sample data |

## Testing and CI

Run the same checks as CI:

```sh
npm run lint && npm run typecheck && npm test && npm run build
```

For just the real-service cross-module and HTTP workflows, first build the shared contracts with `npm run build --workspace @monasupply/contracts`, then run `npm test --workspace @monasupply/api -- integration.test.ts`. The module suites cover validation and business rules as well as router behavior. The full-app integration tests exercise the production route wiring, stock transactions, and competing requests through one running API instance.

API tests use fresh in-memory SQLite databases and fixed fixtures. HTTP tests start their own server on an ephemeral loopback port. No running dev server, seed file, external service, or production data is required. GitHub Actions runs on pushes and pull requests with read-only repository access. Installation, lint, type-checking, tests, and build have separate named steps so failures can be located in the job log.

## Database initialization and reset

The API automatically migrates and seeds a fresh database at startup. The workspace commands use `apps/api/data/monasupply.sqlite` by default. Override it with `DATABASE_PATH`; use an absolute path to avoid ambiguity. `npm run db:init` applies any pending migrations and adds sample products, stock movements, and orders in all four statuses if the product catalog is empty. It does not reseed an existing populated catalog.

**Reset deletes data.** Stop the development servers and back up any data you need before running `npm run db:reset`. The command deletes the selected SQLite file and its sidecar files before recreating and seeding the database. To preview fresh data without touching your current database, point `DATABASE_PATH` at a new file.
