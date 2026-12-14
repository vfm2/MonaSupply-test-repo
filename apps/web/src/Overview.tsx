import { api } from "./api.js";
import { OrderTable } from "./Orders.js";
import { Icon, Result, Section, StockBadge, useResource } from "./ui.js";

async function loadOverview(signal: AbortSignal) {
  const [stock, orders] = await Promise.all([api.inventory(signal), api.orders(signal)]);
  return { stock, orders };
}

export default function Overview() {
  const overview = useResource(loadOverview);
  return <>
    <div className="page-heading">
      <div><p className="eyebrow">OPERATIONS DASHBOARD</p><h1>Overview</h1><p>Monitor stock exceptions and keep orders moving.</p></div>
      <a className="button" href="#orders">View orders <Icon name="arrow" size={16} /></a>
    </div>
    <Result resource={overview} label="operations overview">{({ stock, orders }) => {
      const pending = orders.filter((order) => order.status === "pending");
      const confirmed = orders.filter((order) => order.status === "confirmed");
      const low = stock.filter((level) => level.quantity > 0 && level.isLowStock);
      const out = stock.filter((level) => level.quantity === 0);
      const attention = [...out, ...low.sort((a, b) => a.quantity - b.quantity)];
      const recent = [...orders].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id - a.id).slice(0, 5);
      const metrics = [
        { title: "Pending orders", count: pending.length, hint: "Awaiting confirmation", href: "#orders/pending", icon: "clock", tone: "pending" },
        { title: "Confirmed orders", count: confirmed.length, hint: "Ready for fulfillment", href: "#orders/confirmed", icon: "check", tone: "confirmed" },
        { title: "Low-stock products", count: low.length, hint: "At or below threshold", href: "#inventory/low", icon: "alert", tone: "low" },
        { title: "Out-of-stock products", count: out.length, hint: "No available units", href: "#inventory/out", icon: "empty", tone: "out" },
      ] as const;
      return <>
        <section className="metrics" aria-label="Operational summary">
          {metrics.map((metric) => <a className="metric" key={metric.title} href={metric.href}>
            <span className={`metric-icon ${metric.tone}`}><Icon name={metric.icon} size={19} /></span>
            <span className="metric-label">{metric.title}</span>
            <strong>{metric.count}</strong>
            <span className="muted">{metric.hint}</span>
            <span className="metric-arrow"><Icon name="arrow" size={16} /></span>
          </a>)}
        </section>
        <div className="overview-grid">
          <Section title="Recent order activity" description="Latest updates across the order lifecycle">
            <OrderTable orders={recent} label="Recent order activity" activity empty="No order activity yet." />
          </Section>
          <Section title="Stock watch" description={`${stock.length} tracked products · ${stock.length - attention.length} above threshold`}
            action={<a className="panel-link" href="#inventory">Inventory <Icon name="arrow" size={14} /></a>}>
            {attention.length ? <ul className="stock-watch">{attention.slice(0, 5).map((level) => <li key={level.productId}>
              <div><strong>{level.productName}</strong><span className="subtext mono">{level.sku}</span></div>
              <div><StockBadge level={level} /><span className="subtext">{level.quantity} available</span></div>
            </li>)}</ul> : <p className="placeholder">{stock.length ? "No products need attention." : "No stock records yet."}</p>}
            {attention.length > 5 && <p className="panel-note">{attention.length - 5} more in Inventory</p>}
          </Section>
        </div>
        <Section title="Fulfillment queue" description="Pending and confirmed orders that still need action">
          <OrderTable orders={orders.filter((order) => order.status === "pending" || order.status === "confirmed")}
            label="Fulfillment queue" empty="No orders are awaiting confirmation or fulfillment." />
        </Section>
      </>;
    }}</Result>
  </>;
}
