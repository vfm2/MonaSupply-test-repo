import { useCallback, useRef, useState, type ReactNode } from "react";
import type { Order, OrderInput, OrderStatus, Product } from "@monasupply/contracts";
import { api, type OrderAction } from "./api.js";
import { formatCurrency, formatDate, formatOrderId } from "./format.js";
import { Dialog, FormActions, Icon, OrderBadge, orderLabels, Problem, Result, Section, SelectField, Table, useMutation, useResource } from "./ui.js";

export function OrderTable({ orders, label, empty, activity = false, open }: {
  orders: Order[]; label: string; empty: string; activity?: boolean; open?: (id: number) => void;
}) {
  return <Table label={label} columns={["Order", "Status", activity ? "Last updated" : "Created", "Total"]} empty={empty}
    rows={orders.map((order) => ({ id: order.id, cells: [
      open
        ? <button type="button" className="text-button mono" onClick={() => open(order.id)}>{formatOrderId(order.id)}</button>
        : <a className="mono" href={`#orders/${order.id}`}>{formatOrderId(order.id)}</a>,
      <OrderBadge status={order.status} />, formatDate(activity ? order.updatedAt : order.createdAt), formatCurrency(order.totalCents),
    ] }))}
  />;
}

function OrderFormFields({ products, onClose, onSaved, onBusy }: {
  products: Product[]; onClose: () => void; onSaved: (order: Order) => void; onBusy: (busy: boolean) => void;
}) {
  const { busy, error, run } = useMutation();
  const [lines, setLines] = useState([0]);
  const nextId = useRef(1);
  const names = new Map(products.map((product) => [product.id, product.name]));
  return <form onSubmit={(event) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const input: OrderInput = { items: lines.map((id) => ({
      productId: Number(fields.get(`product-${id}`)), quantity: Number(fields.get(`quantity-${id}`)),
    })) };
    onBusy(true);
    void run(() => api.createOrder(input), onSaved).finally(() => onBusy(false));
  }}>
    <p className="field-intro">Orders start as pending. Stock is deducted when an order is confirmed.</p>
    <fieldset disabled={busy}>
      <legend>Line items</legend>
      {lines.map((id, index) => <div className="line-form" key={id}>
        <SelectField label={`Product ${index + 1}`} name={`product-${id}`} defaultValue="" required>
          <option value="" disabled>Choose a product</option>
          {products.map((product) => <option key={product.id} value={product.id}>{product.name} ({product.quantity} available)</option>)}
        </SelectField>
        <label>Quantity<input aria-label={`Quantity for item ${index + 1}`} name={`quantity-${id}`} type="number" min="1" step="1" defaultValue="1" required /></label>
        <button type="button" className="icon-button" disabled={lines.length === 1} aria-label={`Remove item ${index + 1}`}
          onClick={() => setLines(lines.filter((line) => line !== id))}><Icon name="close" /></button>
      </div>)}
      <button type="button" className="add-line" onClick={() => {
        const id = nextId.current++;
        setLines([...lines, id]);
      }}><Icon name="plus" /> Add line item</button>
    </fieldset>
    {error && <Problem error={error} names={names} />}
    <FormActions busy={busy} label="Create order" onClose={onClose} />
  </form>;
}

function OrderForm({ onClose, onSaved }: { onClose: () => void; onSaved: (order: Order) => void }) {
  const [busy, setBusy] = useState(false);
  return <Dialog title="New order" wide busy={busy} onClose={onClose}>
    <Result resource={useResource(api.products)} label="products">{(products) => products.length
      ? <OrderFormFields products={products} onClose={onClose} onSaved={onSaved} onBusy={setBusy} />
      : <p>No products are available. <a href="#products">Open Products</a> to create one before placing an order.</p>
    }</Result>
  </Dialog>;
}

function OrderDetails({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: () => void }) {
  const load = useCallback((signal: AbortSignal) => api.order(signal, id), [id]);
  const resource = useResource(load);
  const [updated, setUpdated] = useState<Order>();
  const [notice, setNotice] = useState("");
  const [confirmCancel, setConfirmCancel] = useState(false);
  const { busy, error, run } = useMutation();

  function change(action: OrderAction) {
    void run(() => api.changeOrder(id, action), (order) => {
      setUpdated(order);
      setConfirmCancel(false);
      setNotice(`Order ${orderLabels[order.status].toLowerCase()}.`);
      onChanged();
    });
  }

  return <Dialog title={`Order ${formatOrderId(id)}`} wide busy={busy} onClose={onClose}>
    <Result resource={resource} label="order details">{(initial) => {
      const order = updated ?? initial;
      const names = new Map(order.items.map((item) => [item.productId, item.productName]));
      let action: ReactNode;
      if (order.status === "pending") action = <button type="button" className="primary" disabled={busy} onClick={() => change("confirm")}>Confirm order</button>;
      if (order.status === "confirmed") action = <button type="button" className="primary" disabled={busy} onClick={() => change("fulfill")}>Mark fulfilled</button>;
      return <>
        <div className="order-meta"><OrderBadge status={order.status} /><span className="muted">Created {formatDate(order.createdAt)}</span></div>
        <div className="order-items">
          <Table label="Order line items" columns={["Product", "Quantity", "Unit price", "Subtotal"]} empty="No line items."
            rows={order.items.map((item) => ({ id: item.id, cells: [
              <><strong>{item.productName}</strong><span className="subtext mono">{item.sku}</span></>,
              item.quantity, formatCurrency(item.unitPriceCents), formatCurrency(item.lineTotalCents),
            ] }))}
          />
          <div className="order-total"><span>Order total</span><strong>{formatCurrency(order.totalCents)}</strong></div>
        </div>
        <div role="status">{notice && <p className="notice success">{notice}</p>}{busy && <p className="muted">Updating order...</p>}</div>
        {error && <Problem error={error} names={names} />}
        {action && (confirmCancel
          ? <div className="cancel-box">
            <p>{order.status === "confirmed" ? "Cancelling this order will return its items to available stock." : "This pending order will be cancelled."}</p>
            <div className="form-actions"><button type="button" disabled={busy} onClick={() => setConfirmCancel(false)}>Keep order</button>
              <button type="button" className="danger" disabled={busy} onClick={() => change("cancel")}>Confirm cancellation</button></div>
          </div>
          : <div className="form-actions"><button type="button" className="danger" disabled={busy} onClick={() => setConfirmCancel(true)}>Cancel order</button>{action}</div>)}
      </>;
    }}</Result>
  </Dialog>;
}

export default function Orders({ initialStatus, linkedOrder }: { initialStatus?: OrderStatus | undefined; linkedOrder?: number | undefined }) {
  const [filter, setFilter] = useState(initialStatus);
  const [selected, setSelected] = useState<number>();
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState("");
  const load = useCallback((signal: AbortSignal) => api.orders(signal, filter), [filter]);
  const orders = useResource(load);
  const orderId = selected ?? linkedOrder;
  return <>
    <div className="page-heading">
      <div><p className="eyebrow">FULFILLMENT</p><h1>Orders</h1><p>Create orders and manage them through fulfillment.</p></div>
      <button type="button" className="primary" onClick={() => setCreating(true)}><Icon name="plus" /> New order</button>
    </div>
    <div role="status">{notice && <p className="notice success">{notice}</p>}</div>
    <Section title="Order list" description="Track pending, confirmed, fulfilled, and cancelled orders">
      <div className="toolbar"><SelectField label="Order status" value={filter ?? ""} onChange={(event) => {
        const value = event.currentTarget.value;
        const status = (Object.keys(orderLabels) as OrderStatus[]).find((status) => status === value);
        setFilter(status);
      }}>
        <option value="">All statuses</option>
        {Object.entries(orderLabels).map(([status, label]) => <option key={status} value={status}>{label}</option>)}
      </SelectField></div>
      <Result resource={orders} label="orders">{(items) => <OrderTable orders={items} label="Orders" open={setSelected}
        empty={filter ? "No orders match this status." : "No orders yet. Create an order to get started."} />}</Result>
    </Section>
    {creating && <OrderForm onClose={() => setCreating(false)} onSaved={(order) => {
      setNotice(`Order ${formatOrderId(order.id)} created.`);
      setCreating(false);
      setFilter(undefined);
      orders.retry();
    }} />}
    {orderId !== undefined && <OrderDetails key={orderId} id={orderId} onChanged={orders.retry} onClose={() => {
      setSelected(undefined);
      if (linkedOrder !== undefined) window.location.hash = "orders";
    }} />}
  </>;
}
