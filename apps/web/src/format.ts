export function formatCurrency(cents: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" });

export function formatDate(timestamp: string): string {
  return dateFormat.format(new Date(timestamp));
}

export function formatOrderId(id: number): string {
  return `#${String(id).padStart(4, "0")}`;
}
