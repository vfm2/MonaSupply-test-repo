import { useEffect, useState } from "react";

type ApiHealth = { status: "ok" | "unavailable" };

export default function App() {
  const [apiStatus, setApiStatus] = useState<"checking" | ApiHealth["status"]>("checking");

  useEffect(() => {
    fetch("/api/health")
      .then(async (response) => {
        if (!response.ok) throw new Error("API unavailable");
        return response.json() as Promise<ApiHealth>;
      })
      .then((health) => setApiStatus(health.status))
      .catch(() => setApiStatus("unavailable"));
  }, []);

  return (
    <main className="shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="MonaSupply home">
          <span className="brand-mark">M</span>
          <span>MonaSupply</span>
        </a>
        <span className="workspace">WORKSPACE <span>/</span> FOUNDATION</span>
      </header>
      <section className="welcome">
        <span className="eyebrow">MONA SUPPLY CO.</span>
        <h1>A clearer view of your supply.</h1>
        <p>The MonaSupply application foundation is ready. Product, inventory, and order workflows will be built on these modules next.</p>
        <div className={`connection ${apiStatus === "ok" ? "connected" : ""}`}>
          <span className="connection-dot" />
          <span>{apiStatus === "checking" ? "Checking API connection" : apiStatus === "ok" ? "API connected" : "API connection unavailable"}</span>
        </div>
      </section>
      <section className="modules" aria-label="Application modules">
        <article><span className="module-index">01</span><h2>Products</h2><p>Catalog data and shared contracts.</p><span className="module-state">FOUNDATION READY</span></article>
        <article><span className="module-index">02</span><h2>Inventory</h2><p>Stock records and database schema.</p><span className="module-state">FOUNDATION READY</span></article>
        <article><span className="module-index">03</span><h2>Orders</h2><p>Order data model and relationships.</p><span className="module-state">FOUNDATION READY</span></article>
      </section>
      <footer><span>MonaSupply · Operations</span><span>Development foundation</span></footer>
    </main>
  );
}
