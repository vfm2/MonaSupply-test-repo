export type { Product, ProductInput, ProductQuery, ProductUpdateInput } from "@monasupply/contracts";
export type { ProductSnapshot, ProductsService } from "./contract.js";
export { createProductsService, type ProductsServiceDeps } from "./service.js";
export { createProductsRouter } from "./routes.js";
export { productsSchema } from "./migrations.js";
