import type { DatabaseSchema, Invoice, InvoiceLine } from '../types';
import { r2 } from './formatters';
import { lineNet } from './calculations';

export type DiscountScopeFilter = 'all' | 'item' | 'invoice';

export interface InvoiceDiscountFilterOptions {
  scope?: DiscountScopeFilter;
  from?: string;
  to?: string;
  branchId?: string;
  allowedBranchIds?: string[] | null;
  search?: string;
}

export interface InvoiceDiscountEntry {
  key: string;
  invoiceId: string;
  invoiceNo: string;
  date: string;
  customerId: string;
  customerName: string;
  branchId: string;
  branchName: string;
  kind: 'item' | 'invoice';
  itemId: string | null;
  itemName: string;
  qty: number | null;
  unitPrice: number | null;
  baseAmount: number;
  discType: 'pct' | 'amt';
  discVal: number;
  discountGiven: number;
  netAmount: number;
}

export interface CustomerDiscountSummary {
  customerId: string;
  customerName: string;
  invoiceCount: number;
  entryCount: number;
  onItemDiscount: number;
  onInvoiceDiscount: number;
  totalDiscount: number;
}

export interface InvoiceDiscountSummary {
  totalDiscount: number;
  onItemDiscount: number;
  onInvoiceDiscount: number;
  discountedInvoicesCount: number;
  discountedCustomersCount: number;
  entryCount: number;
  byCustomer: CustomerDiscountSummary[];
}

export interface InvoiceDiscountReportResult {
  entries: InvoiceDiscountEntry[];
  summary: InvoiceDiscountSummary;
}

export function calcLineDiscountAmount(line: InvoiceLine): {
  gross: number;
  discountGiven: number;
  net: number;
} {
  const gross = r2((+line.qty || 0) * (+line.price || 0));
  const net = lineNet(line);
  const discountGiven = r2(Math.max(0, gross - net));
  return { gross, discountGiven, net };
}

export function calcOrderDiscountAmount(inv: Partial<Invoice>): {
  sub: number;
  discountGiven: number;
  afterOrderDisc: number;
} {
  const sub = r2((inv.lines || []).reduce((a, l) => a + lineNet(l), 0));
  const ordVal = Number(inv.orderDiscVal ?? 0);
  let discountGiven =
    inv.orderDiscType === 'pct' ? r2((sub * ordVal) / 100) : r2(ordVal);
  discountGiven = r2(Math.max(0, Math.min(discountGiven, sub)));
  return {
    sub,
    discountGiven,
    afterOrderDisc: r2(sub - discountGiven),
  };
}

export function computeInvoiceDiscountReport(
  db: Pick<DatabaseSchema, 'invoices' | 'customers' | 'items' | 'branches'>,
  options: InvoiceDiscountFilterOptions = {}
): InvoiceDiscountReportResult {
  const scope: DiscountScopeFilter = options.scope || 'all';
  const from = options.from || '';
  const to = options.to || '';
  const branchId = options.branchId && options.branchId !== '0' ? options.branchId : '';
  const allowedSet =
    Array.isArray(options.allowedBranchIds) ? new Set(options.allowedBranchIds) : null;
  const q = (options.search || '').trim().toLowerCase();

  const custMap = new Map((db.customers || []).map((c) => [c.id, c.name || '—']));
  const itemMap = new Map((db.items || []).map((i) => [i.id, i.name || '—']));
  const branchMap = new Map((db.branches || []).map((b) => [b.id, b.name || '—']));

  const entries: InvoiceDiscountEntry[] = [];

  for (const inv of db.invoices || []) {
    if (from && (inv.date || '') < from) continue;
    if (to && (inv.date || '') > to) continue;
    if (allowedSet && !allowedSet.has(inv.branchId)) continue;
    if (branchId && inv.branchId !== branchId) continue;

    const customerName = custMap.get(inv.customerId) || '—';
    const branchName = branchMap.get(inv.branchId) || '—';
    const invoiceMatchesSearch =
      !q ||
      `${inv.no || ''} ${customerName} ${inv.note || ''}`.toLowerCase().includes(q);

    if (scope === 'all' || scope === 'item') {
      (inv.lines || []).forEach((line, idx) => {
        const { gross, discountGiven, net } = calcLineDiscountAmount(line);
        if (discountGiven <= 0.005) return;
        const resolvedItemName = line.itemId ? itemMap.get(line.itemId) || '—' : '—';
        if (!invoiceMatchesSearch && !resolvedItemName.toLowerCase().includes(q)) {
          return;
        }
        entries.push({
          key: `${inv.id}-item-${idx}`,
          invoiceId: inv.id,
          invoiceNo: inv.no,
          date: inv.date,
          customerId: inv.customerId,
          customerName,
          branchId: inv.branchId,
          branchName,
          kind: 'item',
          itemId: line.itemId,
          itemName: resolvedItemName,
          qty: r2(+line.qty || 0),
          unitPrice: r2(+line.price || 0),
          baseAmount: gross,
          discType: line.discType || 'pct',
          discVal: r2(+line.discVal || 0),
          discountGiven,
          netAmount: net,
        });
      });
    }

    if (scope === 'all' || scope === 'invoice') {
      const { sub, discountGiven, afterOrderDisc } = calcOrderDiscountAmount(inv);
      if (discountGiven > 0.005 && invoiceMatchesSearch) {
        entries.push({
          key: `${inv.id}-invoice`,
          invoiceId: inv.id,
          invoiceNo: inv.no,
          date: inv.date,
          customerId: inv.customerId,
          customerName,
          branchId: inv.branchId,
          branchName,
          kind: 'invoice',
          itemId: null,
          itemName: 'Order / Invoice Discount',
          qty: null,
          unitPrice: null,
          baseAmount: sub,
          discType: inv.orderDiscType || 'pct',
          discVal: r2(+(inv.orderDiscVal ?? 0) || 0),
          discountGiven,
          netAmount: afterOrderDisc,
        });
      }
    }
  }

  entries.sort(
    (a, b) =>
      (b.date || '').localeCompare(a.date || '') ||
      (b.invoiceNo || '').localeCompare(a.invoiceNo || '') ||
      a.key.localeCompare(b.key)
  );

  let onItemDiscount = 0;
  let onInvoiceDiscount = 0;
  const invoiceIds = new Set<string>();
  const customerAgg = new Map<
    string,
    {
      customerId: string;
      customerName: string;
      invoiceIds: Set<string>;
      entryCount: number;
      onItemDiscount: number;
      onInvoiceDiscount: number;
      totalDiscount: number;
    }
  >();

  for (const e of entries) {
    invoiceIds.add(e.invoiceId);
    if (e.kind === 'item') onItemDiscount = r2(onItemDiscount + e.discountGiven);
    else onInvoiceDiscount = r2(onInvoiceDiscount + e.discountGiven);

    let bucket = customerAgg.get(e.customerId);
    if (!bucket) {
      bucket = {
        customerId: e.customerId,
        customerName: e.customerName,
        invoiceIds: new Set<string>(),
        entryCount: 0,
        onItemDiscount: 0,
        onInvoiceDiscount: 0,
        totalDiscount: 0,
      };
      customerAgg.set(e.customerId, bucket);
    }
    bucket.invoiceIds.add(e.invoiceId);
    bucket.entryCount += 1;
    if (e.kind === 'item') {
      bucket.onItemDiscount = r2(bucket.onItemDiscount + e.discountGiven);
    } else {
      bucket.onInvoiceDiscount = r2(bucket.onInvoiceDiscount + e.discountGiven);
    }
    bucket.totalDiscount = r2(bucket.totalDiscount + e.discountGiven);
  }

  const byCustomer: CustomerDiscountSummary[] = Array.from(customerAgg.values())
    .map((b) => ({
      customerId: b.customerId,
      customerName: b.customerName,
      invoiceCount: b.invoiceIds.size,
      entryCount: b.entryCount,
      onItemDiscount: b.onItemDiscount,
      onInvoiceDiscount: b.onInvoiceDiscount,
      totalDiscount: b.totalDiscount,
    }))
    .sort(
      (a, b) =>
        b.totalDiscount - a.totalDiscount ||
        a.customerName.localeCompare(b.customerName)
    );

  return {
    entries,
    summary: {
      totalDiscount: r2(onItemDiscount + onInvoiceDiscount),
      onItemDiscount,
      onInvoiceDiscount,
      discountedInvoicesCount: invoiceIds.size,
      discountedCustomersCount: byCustomer.length,
      entryCount: entries.length,
      byCustomer,
    },
  };
}
