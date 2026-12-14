import { useEffect, useRef, useState } from "react";
import type { OrderStatus } from "@monasupply/contracts";
import Inventory from "./Inventory.js";
import Orders from "./Orders.js";
import Overview from "./Overview.js";
import Products from "./Products.js";
import { Icon } from "./ui.js";

const navigation = {
  overview: "Overview",
  products: "Products",
  inventory: "Inventory",
  orders: "Orders",
} as const;
type View = keyof typeof navigation;

function readRoute() {
  const [page, option = ""] = window.location.hash.slice(1).split("/");
  const view = (Object.keys(navigation) as View[]).find((key) => key === page) ?? "overview";
  return { view, option };
}

function orderStatus(value: string): OrderStatus | undefined {
  switch (value) {
    case "pending":
    case "confirmed":
    case "fulfilled":
    case "cancelled":
      return value;
  }
}

export default function App() {
  const [{ view, option }, setRoute] = useState(readRoute);
  const main = useRef<HTMLElement>(null);
  const previous = useRef(view);
  useEffect(() => {
    function handleRoute() { setRoute(readRoute()); }
    window.addEventListener("hashchange", handleRoute);
    return () => window.removeEventListener("hashchange", handleRoute);
  }, []);
  useEffect(() => {
    document.title = `${navigation[view]} | MonaSupply`;
    if (previous.current !== view) {
      main.current?.focus();
      previous.current = view;
    }
  }, [view]);

  const id = Number(option);
  return <div className="shell">
    <a className="skip-link" href="#main-content" onClick={(event) => {
      event.preventDefault();
      main.current?.focus();
    }}>Skip to content</a>
    <header className="masthead">
      <a className="brand" href="#overview" aria-label="MonaSupply overview">
        <span className="brand-mark"><Icon name="brand" size={22} /></span>
        <span>MonaSupply<small>OPERATIONS</small></span>
      </a>
      <nav aria-label="Primary">
        {(Object.keys(navigation) as View[]).map((key) => <a key={key} href={`#${key}`} aria-current={view === key ? "page" : undefined}>
          <Icon name={key} /> {navigation[key]}
        </a>)}
      </nav>
    </header>
    <div className="workspace">
      <header className="topbar"><span>Workspace</span><span className="crumb-slash" aria-hidden="true">/</span><strong>{navigation[view]}</strong></header>
      <main className="content" id="main-content" ref={main} tabIndex={-1}>
        {view === "overview" && <Overview />}
        {view === "products" && <Products />}
        {view === "inventory" && <Inventory key={option} initialFilter={option === "low" || option === "out" ? option : "all"} />}
        {view === "orders" && <Orders key={option} initialStatus={orderStatus(option)} linkedOrder={Number.isSafeInteger(id) && id > 0 ? id : undefined} />}
      </main>
    </div>
  </div>;
}
