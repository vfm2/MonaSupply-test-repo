import { useCallback, useState } from "react";
import type { InventoryAdjustmentInput, InventoryLevel } from "@monasupply/contracts";
import { api } from "./api.js";
import { formatDate, formatOrderId } from "./format.js";
import { Dialog, FormActions, Problem, Result, Section, SelectField, StockBadge, Table, useMutation, useResource } from "./ui.js";

function AdjustmentForm({ level, onClose, onSaved }: { level: InventoryLevel; onClose: () => void; onSaved: () => void }) {
  const { busy, error, run } = useMutation();
  return <Dialog title="Adjust stock" busy={busy} onClose={onClose}>
    <p className="context"><strong>{level.productName}</strong> <span className="muted">· {level.quantity} units available</span></p>
    <form onSubmit={(event) => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      const input: InventoryAdjustmentInput = { delta: Number(fields.get("delta")), reason: String(fields.get("reason")) };
      void run(() => api.adjustStock(level.productId, input), onSaved);
    }}>
      <fieldset disabled={busy}>
        <label>Quantity change<input name="delta" type="number" step="1" required aria-describedby="delta-hint" /></label>
        <p id="delta-hint" className="field-hint">Use a positive number to add stock or a negative number to remove it.</p>
        <label>Reason<textarea name="reason" rows={3} placeholder="e.g. Received a supplier shipment" required /></label>
      </fieldset>
      {error && <Problem error={error} names={new Map([[level.productId, level.productName]])} />}
      <FormActions busy={busy} label="Save adjustment" onClose={onClose} />
    </form>
  </Dialog>;
}

export default function Inventory({ initialFilter }: { initialFilter: "all" | "low" | "out" }) {
  const levels = useResource(api.inventory);
  const [filter, setFilter] = useState(initialFilter);
  const [productId, setProductId] = useState<number>();
  const [adjusting, setAdjusting] = useState<InventoryLevel>();
  const [notice, setNotice] = useState("");
  const load = useCallback((signal: AbortSignal) => api.adjustments(signal, productId), [productId]);
  const history = useResource(load);

  return <>
    <div className="page-heading"><div><p className="eyebrow">WAREHOUSE</p><h1>Inventory</h1><p>Monitor stock availability and trace stock changes.</p></div></div>
    <div role="status">{notice && <p className="notice success">{notice}</p>}</div>
    <Section title="Stock levels" description="Available units and reorder thresholds">
      <div className="toolbar"><SelectField label="Availability" value={filter} onChange={(event) => {
        const value = event.currentTarget.value;
        if (value === "all" || value === "low" || value === "out") setFilter(value);
      }}>
        <option value="all">All stock levels</option><option value="low">Low stock</option><option value="out">Out of stock</option>
      </SelectField></div>
      <Result resource={levels} label="stock levels">{(items) => <Table
        label="Stock levels" columns={["Product", "SKU", "Available", "Threshold", "Status", "Actions"]}
        empty={filter === "all" ? "No inventory records yet." : "No products match this availability filter."}
        rows={items.filter((level) => filter === "all" || (filter === "out" ? level.quantity === 0 : level.quantity > 0 && level.isLowStock))
          .map((level) => ({ id: level.productId, cells: [
            <strong>{level.productName}</strong>, <span className="mono">{level.sku}</span>, level.quantity,
            level.lowStockThreshold, <StockBadge level={level} />,
            <button type="button" className="small" aria-label={`Adjust stock for ${level.productName}`} onClick={() => setAdjusting(level)}>Adjust stock</button>,
          ] }))}
      />}</Result>
    </Section>
    <Section title="Adjustment history" description="Manual changes and order-related stock movements">
      <div className="toolbar"><SelectField label="Filter by product" value={productId ?? ""} onChange={(event) => setProductId(Number(event.currentTarget.value) || undefined)}>
        <option value="">All products</option>
        {levels.snapshot && "data" in levels.snapshot
          ? levels.snapshot.data.map((level) => <option value={level.productId} key={level.productId}>{level.productName}</option>)
          : productId !== undefined && <option value={productId}>Product #{productId}</option>}
      </SelectField></div>
      <Result resource={history} label="adjustment history">{(items) => <Table
        label="Adjustment history" columns={["Date", "Product", "Change", "Reason", "Order"]}
        empty="No stock adjustments to show."
        rows={items.map((item) => ({ id: item.id, cells: [
          formatDate(item.createdAt), item.productName, <strong className={item.delta > 0 ? "positive" : ""}>{item.delta > 0 ? "+" : ""}{item.delta}</strong>,
          item.reason, item.orderId !== null ? <a href={`#orders/${item.orderId}`}>{formatOrderId(item.orderId)}</a> : "Not linked",
        ] }))}
      />}</Result>
    </Section>
    {adjusting && <AdjustmentForm level={adjusting} onClose={() => setAdjusting(undefined)} onSaved={() => {
      setNotice(`Stock updated for ${adjusting.productName}.`);
      setAdjusting(undefined);
      levels.retry();
      history.retry();
    }} />}
  </>;
}
