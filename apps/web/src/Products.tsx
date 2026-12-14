import { useCallback, useState } from "react";
import type { Product, ProductInput, ProductQuery } from "@monasupply/contracts";
import { api } from "./api.js";
import { formatCurrency } from "./format.js";
import { Dialog, FormActions, Icon, Problem, Result, Section, SelectField, Table, useMutation, useResource } from "./ui.js";

type Panel = { mode: "create" } | { mode: "details"; id: number } | { mode: "edit"; product: Product };

function ProductForm({ product, onClose, onSaved }: { product?: Product; onClose: () => void; onSaved: (product: Product) => void }) {
  const { busy, error, run } = useMutation();
  return <Dialog title={product ? "Edit product" : "New product"} busy={busy} onClose={onClose}>
    <form onSubmit={(event) => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      const input: ProductInput = {
        name: String(fields.get("name")),
        sku: String(fields.get("sku")),
        category: String(fields.get("category")),
        priceCents: Math.round(Number(fields.get("price")) * 100),
        description: String(fields.get("description")),
      };
      void run(() => product ? api.updateProduct(product.id, input) : api.createProduct(input), onSaved);
    }}>
      <fieldset disabled={busy}>
        <label>Product name<input name="name" defaultValue={product?.name} required /></label>
        <div className="form-grid">
          <label>SKU<input name="sku" defaultValue={product?.sku} required /></label>
          <label>Category<input name="category" defaultValue={product?.category} required /></label>
        </div>
        <label>Unit price (USD)<input name="price" type="number" step="0.01" min="0" defaultValue={product ? (product.priceCents / 100).toFixed(2) : undefined} required /></label>
        <label>Description<textarea name="description" rows={3} defaultValue={product?.description} /></label>
      </fieldset>
      {error && <Problem error={error} />}
      <FormActions busy={busy} label={product ? "Save changes" : "Create product"} onClose={onClose} />
    </form>
  </Dialog>;
}

function ProductDetails({ id, onClose, onEdit }: { id: number; onClose: () => void; onEdit: (product: Product) => void }) {
  const load = useCallback((signal: AbortSignal) => api.product(signal, id), [id]);
  return <Dialog title="Product details" onClose={onClose}>
    <Result resource={useResource(load)} label="product details">{(product) => <>
      <h3>{product.name}</h3>
      <p className="muted description">{product.description || "No description provided."}</p>
      <dl className="details">
        <div><dt>SKU</dt><dd className="mono">{product.sku}</dd></div>
        <div><dt>Category</dt><dd>{product.category}</dd></div>
        <div><dt>Unit price</dt><dd>{formatCurrency(product.priceCents)}</dd></div>
        <div><dt>Available stock</dt><dd>{product.quantity} units</dd></div>
      </dl>
      <div className="form-actions"><button type="button" className="primary" onClick={() => onEdit(product)}>Edit product</button></div>
    </>}</Result>
  </Dialog>;
}

export default function Products() {
  const [filters, setFilters] = useState<ProductQuery>({});
  const [search, setSearch] = useState("");
  const [panel, setPanel] = useState<Panel>();
  const [notice, setNotice] = useState("");
  const catalog = useResource(api.products);
  const load = useCallback((signal: AbortSignal) => api.products(signal, filters), [filters]);
  const active = Boolean(filters.search || filters.category);
  const filtered = useResource(load, active);
  const close = () => setPanel(undefined);
  return <>
    <div className="page-heading">
      <div><p className="eyebrow">CATALOG</p><h1>Products</h1><p>Browse and manage the products in your catalog.</p></div>
      <button type="button" className="primary" onClick={() => setPanel({ mode: "create" })}><Icon name="plus" /> New product</button>
    </div>
    <div role="status">{notice && <p className="notice success">{notice}</p>}</div>
    <Section title="Product catalog" description="Product details, pricing, and available stock">
      <form className="toolbar" role="search" aria-label="Product catalog" onSubmit={(event) => {
        event.preventDefault();
        setFilters({ ...filters, search: search.trim() });
      }}>
        <label>Search products<input type="search" value={search} onChange={(event) => setSearch(event.currentTarget.value)} placeholder="Search by name or SKU" /></label>
        <button type="submit">Search</button>
        <SelectField label="Category" value={filters.category ?? ""} onChange={(event) => setFilters({ ...filters, category: event.currentTarget.value })}>
          <option value="">All categories</option>
          {catalog.snapshot && "data" in catalog.snapshot && [...new Set(catalog.snapshot.data.map((product) => product.category))].sort().map((category) => <option key={category}>{category}</option>)}
          {(!catalog.snapshot || "error" in catalog.snapshot) && filters.category && <option>{filters.category}</option>}
        </SelectField>
        {(active || search) && <button type="button" onClick={() => { setFilters({}); setSearch(""); }}>Clear filters</button>}
      </form>
      <Result resource={active ? filtered : catalog} label="products">{(products) => <Table
        label="Products" columns={["Product", "SKU", "Category", "Unit price", "Available"]}
        empty={active ? "No products match these filters." : "No products yet. Create a product to get started."}
        rows={products.map((product) => ({ id: product.id, cells: [
          <button type="button" className="text-button" onClick={() => setPanel({ mode: "details", id: product.id })}>{product.name}</button>,
          <span className="mono">{product.sku}</span>, product.category, formatCurrency(product.priceCents), product.quantity,
        ] }))}
      />}</Result>
    </Section>
    {panel?.mode === "details" && <ProductDetails id={panel.id} onClose={close} onEdit={(product) => setPanel({ mode: "edit", product })} />}
    {(panel?.mode === "create" || panel?.mode === "edit") && <ProductForm
      {...(panel.mode === "edit" ? { product: panel.product } : {})} onClose={close}
      onSaved={(product) => {
        setNotice(`${product.name} ${panel.mode === "create" ? "created" : "updated"}.`);
        catalog.retry();
        filtered.retry();
        close();
      }}
    />}
  </>;
}
