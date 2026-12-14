import { useEffect, useId, useRef, useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import type { InventoryLevel, OrderStatus } from "@monasupply/contracts";
import { errorDetails } from "./api.js";

const icons = {
  brand: "M3 19V5l9 7 9-7v14 M3 5l9 14 9-14",
  overview: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  products: "m12 3 9 5-9 5-9-5 9-5Z M3 8v8l9 5 9-5V8 M12 13v8",
  inventory: "M3 9h18v12H3z M2 4h20v5H2z M9 13h6",
  orders: "M6 4h9l4 4v13H5V4h1Z M14 4v5h5 M8 13h8 M8 17h8",
  clock: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z M12 6v6l4 2",
  check: "m5 12 4 4L19 6",
  alert: "M12 3 2 21h20L12 3Z M12 9v5 M12 17v.1",
  empty: "M4 5h16v14H4z M8 12h8",
  arrow: "M4 12h15m-6-6 6 6-6 6",
  plus: "M12 5v14M5 12h14",
  close: "m6 6 12 12M18 6 6 18",
} as const;

export function Icon({ name, size = 18 }: { name: keyof typeof icons; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]} /></svg>;
}

export const orderLabels: Record<OrderStatus, string> = {
  pending: "Pending", confirmed: "Confirmed", fulfilled: "Fulfilled", cancelled: "Cancelled",
};

export function OrderBadge({ status }: { status: OrderStatus }) {
  return <span className={`badge ${status}`}><span />{orderLabels[status]}</span>;
}

export function StockBadge({ level }: { level: Pick<InventoryLevel, "quantity" | "isLowStock"> }) {
  const status = level.quantity === 0 ? "out" : level.isLowStock ? "low" : "available";
  return <span className={`badge ${status}`}><span />{{ out: "Out of stock", low: "Low stock", available: "In stock" }[status]}</span>;
}

export function Problem({ error, names }: { error: Error; names?: ReadonlyMap<number, string> }) {
  const details = errorDetails(error, names);
  return <div className="notice error" role="alert">
    <strong>{error.message}</strong>
    {details.length > 0 && <ul>{details.map((detail, index) => <li key={index}>{detail}</li>)}</ul>}
  </div>;
}

type Snapshot<T> = { data: T } | { error: Error } | null;
type Resource<T> = { snapshot: Snapshot<T>; retry: () => void };

export function useResource<T>(load: (signal: AbortSignal) => Promise<T>, enabled = true): Resource<T> {
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState<{ load: typeof load; version: number; snapshot: Snapshot<T> }>();
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void load(controller.signal).then(
      (data) => { if (!controller.signal.aborted) setResult({ load, version, snapshot: { data } }); },
      (error: Error) => { if (!controller.signal.aborted) setResult({ load, version, snapshot: { error } }); },
    );
    return () => controller.abort();
  }, [load, version, enabled]);
  return {
    snapshot: enabled && result?.load === load && result.version === version ? result.snapshot : null,
    retry: () => setVersion((value) => value + 1),
  };
}

export function Result<T>({ resource, label, children }: { resource: Resource<T>; label: string; children: (data: T) => ReactNode }) {
  const { snapshot, retry } = resource;
  if (!snapshot) return <p className="placeholder" role="status">Loading {label}...</p>;
  if ("error" in snapshot) return <div className="problem-wrap"><Problem error={snapshot.error} /><button type="button" onClick={retry}>Try again</button></div>;
  return children(snapshot.data);
}

export function useMutation() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error>();
  async function run<T>(write: () => Promise<T>, onSuccess: (value: T) => void) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      onSuccess(await write());
    } catch (error) {
      setError(error instanceof Error ? error : new Error("The request failed."));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}

export function Dialog({ title, children, onClose, busy = false, wide = false }: {
  title: string; children: ReactNode; onClose: () => void; busy?: boolean; wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return <dialog ref={ref} aria-labelledby={titleId} className={wide ? "wide" : undefined}
    onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
    <header className="dialog-heading">
      <h2 id={titleId}>{title}</h2>
      <button type="button" className="icon-button" aria-label="Close dialog" disabled={busy} onClick={onClose}><Icon name="close" /></button>
    </header>
    <div className="dialog-content">{children}</div>
  </dialog>;
}

export function Section({ title, description, action, children }: { title: string; description?: string; action?: ReactNode; children: ReactNode }) {
  return <section className="panel">
    <header className="panel-heading"><div><h2>{title}</h2>{description && <p>{description}</p>}</div>{action}</header>
    {children}
  </section>;
}

export function SelectField({ label, ...props }: ComponentPropsWithoutRef<"select"> & { label: string }) {
  const id = useId();
  return <div className="select-field"><label htmlFor={id}>{label}</label><select {...props} id={id} /></div>;
}

export function Table({ label, columns, rows, empty }: {
  label: string; columns: string[]; rows: { id: number; cells: ReactNode[] }[]; empty: string;
}) {
  if (!rows.length) return <p className="placeholder">{empty}</p>;
  return <div className="table-scroll" tabIndex={0} role="region" aria-label={label}>
    <table aria-label={label}>
      <thead><tr>{columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
      <tbody>{rows.map(({ id, cells }) => <tr key={id}>{cells.map((cell, index) => <td key={index}>{cell}</td>)}</tr>)}</tbody>
    </table>
  </div>;
}

export function FormActions({ busy, label, onClose }: { busy: boolean; label: string; onClose: () => void }) {
  return <div className="form-actions">
    <button type="button" onClick={onClose} disabled={busy}>Cancel</button>
    <button type="submit" className="primary" disabled={busy}>{busy ? "Saving..." : label}</button>
  </div>;
}
