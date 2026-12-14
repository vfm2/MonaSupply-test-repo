import type { OrderStatus, ProductInput } from "@monasupply/contracts";
import { createServices } from "./app.js";
import type { AppDatabase } from "./db.js";

const catalog: Array<ProductInput & { quantity: number; threshold: number }> = [
  { name: "Cedar Desk Organizer", sku: "DESK-001", category: "Office", priceCents: 2499, description: "Solid cedar organizer with compartments for desk supplies.", quantity: 18, threshold: 5 },
  { name: "Recycled Notebook Set", sku: "PAPR-014", category: "Stationery", priceCents: 1299, description: "Three ruled notebooks made with recycled paper.", quantity: 36, threshold: 8 },
  { name: "Arc LED Task Lamp", sku: "LITE-022", category: "Electronics", priceCents: 6890, description: "Adjustable warm LED desk lamp.", quantity: 8, threshold: 4 },
  { name: "USB-C Docking Hub", sku: "TECH-038", category: "Electronics", priceCents: 7450, description: "Seven-port USB-C hub with HDMI and Ethernet.", quantity: 6, threshold: 5 },
  { name: "Thermal Shipping Labels", sku: "SHIP-104", category: "Shipping", priceCents: 1890, description: "Roll of 500 direct thermal 4 × 6 inch labels.", quantity: 44, threshold: 10 },
  { name: "Kraft Mailer Box", sku: "SHIP-108", category: "Shipping", priceCents: 235, description: "Self-locking corrugated mailer for small parcels.", quantity: 64, threshold: 15 },
  { name: "Felt Desk Mat", sku: "DESK-019", category: "Office", priceCents: 3250, description: "Charcoal felt desk mat with a nonslip backing.", quantity: 4, threshold: 6 },
  { name: "Fine Point Pen Set", sku: "PAPR-032", category: "Stationery", priceCents: 960, description: "Six black fine-point pens with refillable barrels.", quantity: 26, threshold: 6 },
  { name: "Braided USB-C Cable", sku: "TECH-042", category: "Electronics", priceCents: 1795, description: "Braided two-meter USB-C charging cable.", quantity: 2, threshold: 5 },
  { name: "Compact Label Printer", sku: "SHIP-125", category: "Shipping", priceCents: 11900, description: "Desktop direct thermal printer for parcel labels.", quantity: 0, threshold: 3 },
  { name: "Mesh Document Tray", sku: "DESK-024", category: "Office", priceCents: 1590, description: "Stackable steel mesh tray for letter-size documents.", quantity: 3, threshold: 5 },
  { name: "Index Divider Pack", sku: "PAPR-051", category: "Stationery", priceCents: 680, description: "Twelve tabbed dividers for three-ring binders.", quantity: 31, threshold: 7 },
];

const orders: Array<{ status: OrderStatus; hoursAgo: number; items: [sku: string, quantity: number][] }> = [
  { status: "fulfilled", hoursAgo: 48, items: [["TECH-042", 2], ["DESK-001", 2]] },
  { status: "cancelled", hoursAgo: 30, items: [["DESK-019", 2]] },
  { status: "confirmed", hoursAgo: 24, items: [["TECH-038", 2], ["LITE-022", 4]] },
  { status: "fulfilled", hoursAgo: 18, items: [["SHIP-104", 3], ["SHIP-108", 12]] },
  { status: "pending", hoursAgo: 12, items: [["PAPR-032", 6], ["PAPR-014", 4]] },
  { status: "confirmed", hoursAgo: 8, items: [["SHIP-108", 20]] },
  { status: "pending", hoursAgo: 4, items: [["DESK-001", 3], ["DESK-024", 1]] },
  { status: "pending", hoursAgo: 2, items: [["SHIP-104", 4], ["SHIP-108", 10]] },
];

export function seedDatabase(db: AppDatabase): void {
  const { count } = db.prepare("SELECT COUNT(*) AS count FROM products").get() as { count: number };
  if (count > 0) return;

  const now = Date.now();
  const hour = 3_600_000;
  let time = now - 72 * hour;
  const { products, inventory, orders: orderService } = createServices(db, () => new Date(time).toISOString());

  db.transaction(() => {
    const ids = new Map<string, number>();
    for (const { quantity, threshold, ...input } of catalog) {
      const { id } = products.create(input);
      ids.set(input.sku, id);
      inventory.setLowStockThreshold(id, { lowStockThreshold: threshold });
      if (quantity > 0) inventory.adjust(id, { delta: quantity, reason: "Opening stock received" });
    }

    for (const { status, hoursAgo, items } of orders) {
      time = now - hoursAgo * hour;
      const order = orderService.create({ items: items.map(([sku, quantity]) => {
        const productId = ids.get(sku);
        if (productId === undefined) throw new Error(`Unknown seed SKU: ${sku}`);
        return { productId, quantity };
      }) });
      if (status !== "pending") {
        time += hour / 2;
        orderService.confirm(order.id);
        time += hour / 2;
        if (status === "fulfilled") orderService.fulfill(order.id);
        if (status === "cancelled") orderService.cancel(order.id);
      }
    }
  })();
}
