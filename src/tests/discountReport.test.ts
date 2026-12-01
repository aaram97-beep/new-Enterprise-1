import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyData } from '../data/seedData.ts';
import {
  calcLineDiscountAmount,
  calcOrderDiscountAmount,
  computeInvoiceDiscountReport,
} from '../utils/discountReport.ts';

function buildFixtureDb() {
  const db = emptyData();
  db.branches = [
    { id: 'b1', code: 'BR1', name: 'Main Branch', address: '', isMain: true },
    { id: 'b2', code: 'BR2', name: 'North Branch', address: '', isMain: false },
  ];
  db.customers = [
    {
      id: 'c1',
      name: 'Alpha Pharmacy',
      phone: '0770',
      address: '',
      openingBalance: 0,
      isProvider: false,
      accountType: 'customer',
      allowedMoneyMoves: 'both',
    },
    {
      id: 'c2',
      name: 'Beta Clinic',
      phone: '0771',
      address: '',
      openingBalance: 0,
      isProvider: false,
      accountType: 'customer',
      allowedMoneyMoves: 'both',
    },
  ];
  db.items = [
    {
      id: 'i1',
      sku: 'SKU-1',
      name: 'Amoxicillin 500mg',
      company: '',
      group: '',
      cost: 5,
      price: 10,
      reorder: 0,
      barcode: '',
      note: '',
      batch: false,
    },
    {
      id: 'i2',
      sku: 'SKU-2',
      name: 'Vitamin D3',
      company: '',
      group: '',
      cost: 10,
      price: 20,
      reorder: 0,
      barcode: '',
      note: '',
      batch: false,
    },
  ];

  // INV-1: 10% on-item on i1 (10 * 10 = 100 gross -> 10 disc -> 90 net), no discount on i2 (5 * 20 = 100), plus 10% on-invoice discount on sub (190 -> 19 disc -> 171 net)
  // INV-2: fixed $15 on-item on i2 (4 * 20 = 80 -> 15 disc -> 65 net), no on-invoice discount
  // INV-3: zero line discounts, fixed $25 on-invoice discount on sub (10 * 10 = 100 -> 25 disc -> 75 net), in branch b2
  // INV-4: completely undiscounted invoice (should never appear)
  db.invoices = [
    {
      id: 'inv-1',
      no: 'INV-BR1-1001',
      date: '2026-11-10',
      customerId: 'c1',
      branchId: 'b1',
      lines: [
        { itemId: 'i1', qty: 10, price: 10, discType: 'pct', discVal: 10 },
        { itemId: 'i2', qty: 5, price: 20, discType: 'pct', discVal: 0 },
      ],
      orderDiscType: 'pct',
      orderDiscVal: 10,
      sub: 190,
      discAmt: 19,
      tax: 0,
      total: 171,
    },
    {
      id: 'inv-2',
      no: 'INV-BR1-1002',
      date: '2026-11-15',
      customerId: 'c1',
      branchId: 'b1',
      lines: [
        { itemId: 'i2', qty: 4, price: 20, discType: 'amt', discVal: 15 },
      ],
      orderDiscType: 'amt',
      orderDiscVal: 0,
      sub: 65,
      discAmt: 0,
      tax: 0,
      total: 65,
    },
    {
      id: 'inv-3',
      no: 'INV-BR2-1003',
      date: '2026-11-20',
      customerId: 'c2',
      branchId: 'b2',
      lines: [
        { itemId: 'i1', qty: 10, price: 10, discType: 'pct', discVal: 0 },
      ],
      orderDiscType: 'amt',
      orderDiscVal: 25,
      sub: 100,
      discAmt: 25,
      tax: 0,
      total: 75,
    },
    {
      id: 'inv-4',
      no: 'INV-BR1-1004',
      date: '2026-11-25',
      customerId: 'c2',
      branchId: 'b1',
      lines: [
        { itemId: 'i1', qty: 2, price: 10, discType: 'pct', discVal: 0 },
      ],
      orderDiscType: 'pct',
      orderDiscVal: 0,
      sub: 20,
      discAmt: 0,
      tax: 0,
      total: 20,
    },
  ];
  return db;
}

test('line and order discount helpers cap fixed discounts safely at gross / subtotal', () => {
  const lineOver = calcLineDiscountAmount({
    itemId: 'i1',
    qty: 2,
    price: 10,
    discType: 'amt',
    discVal: 50,
  });
  assert.equal(lineOver.gross, 20);
  assert.equal(lineOver.discountGiven, 20);
  assert.equal(lineOver.net, 0);

  const ordOver = calcOrderDiscountAmount({
    lines: [{ itemId: 'i1', qty: 2, price: 10, discType: 'pct', discVal: 10 }],
    orderDiscType: 'amt',
    orderDiscVal: 100,
  });
  assert.equal(ordOver.sub, 18);
  assert.equal(ordOver.discountGiven, 18);
  assert.equal(ordOver.afterOrderDisc, 0);
});

test('computeInvoiceDiscountReport supports all, item-only, and invoice-only scope filters', () => {
  const db = buildFixtureDb();

  // 1. All discounts
  const allRes = computeInvoiceDiscountReport(db, { scope: 'all' });
  assert.equal(allRes.entries.length, 4); // inv-1 (item + invoice), inv-2 (item), inv-3 (invoice)
  assert.equal(allRes.summary.onItemDiscount, 25); // 10 + 15
  assert.equal(allRes.summary.onInvoiceDiscount, 44); // 19 + 25
  assert.equal(allRes.summary.totalDiscount, 69);
  assert.equal(allRes.summary.discountedInvoicesCount, 3);
  assert.equal(allRes.summary.discountedCustomersCount, 2);

  // Customer summary sorted highest totalDiscount first
  assert.equal(allRes.summary.byCustomer[0].customerId, 'c1');
  assert.equal(allRes.summary.byCustomer[0].invoiceCount, 2);
  assert.equal(allRes.summary.byCustomer[0].onItemDiscount, 25);
  assert.equal(allRes.summary.byCustomer[0].onInvoiceDiscount, 19);
  assert.equal(allRes.summary.byCustomer[0].totalDiscount, 44);

  assert.equal(allRes.summary.byCustomer[1].customerId, 'c2');
  assert.equal(allRes.summary.byCustomer[1].invoiceCount, 1);
  assert.equal(allRes.summary.byCustomer[1].onItemDiscount, 0);
  assert.equal(allRes.summary.byCustomer[1].onInvoiceDiscount, 25);
  assert.equal(allRes.summary.byCustomer[1].totalDiscount, 25);

  // 2. On-item discount filter
  const itemRes = computeInvoiceDiscountReport(db, { scope: 'item' });
  assert.equal(itemRes.entries.length, 2);
  assert.ok(itemRes.entries.every((e) => e.kind === 'item'));
  assert.equal(itemRes.summary.onItemDiscount, 25);
  assert.equal(itemRes.summary.onInvoiceDiscount, 0);
  assert.equal(itemRes.summary.totalDiscount, 25);

  // 3. On-invoice discount filter
  const invRes = computeInvoiceDiscountReport(db, { scope: 'invoice' });
  assert.equal(invRes.entries.length, 2);
  assert.ok(invRes.entries.every((e) => e.kind === 'invoice'));
  assert.equal(invRes.summary.onItemDiscount, 0);
  assert.equal(invRes.summary.onInvoiceDiscount, 44);
  assert.equal(invRes.summary.totalDiscount, 44);
});

test('computeInvoiceDiscountReport enforces date range, branch, RBAC allowedBranchIds, and search filters', () => {
  const db = buildFixtureDb();

  // Date range isolating inv-2 (2026-11-15)
  const ranged = computeInvoiceDiscountReport(db, {
    scope: 'all',
    from: '2026-11-12',
    to: '2026-11-18',
  });
  assert.equal(ranged.entries.length, 1);
  assert.equal(ranged.entries[0].invoiceNo, 'INV-BR1-1002');
  assert.equal(ranged.summary.totalDiscount, 15);

  // Branch filter b2
  const branchB2 = computeInvoiceDiscountReport(db, {
    scope: 'all',
    branchId: 'b2',
  });
  assert.equal(branchB2.entries.length, 1);
  assert.equal(branchB2.entries[0].invoiceNo, 'INV-BR2-1003');
  assert.equal(branchB2.summary.totalDiscount, 25);

  // Non-admin RBAC allowedBranchIds restricts to b1 only
  const restricted = computeInvoiceDiscountReport(db, {
    scope: 'all',
    allowedBranchIds: ['b1'],
  });
  assert.equal(restricted.summary.discountedInvoicesCount, 2);
  assert.equal(restricted.summary.totalDiscount, 44);

  // Search by item name matches only that discounted item line
  const byItem = computeInvoiceDiscountReport(db, {
    scope: 'all',
    search: 'Vitamin D3',
  });
  assert.equal(byItem.entries.length, 1);
  assert.equal(byItem.entries[0].invoiceNo, 'INV-BR1-1002');
  assert.equal(byItem.entries[0].discountGiven, 15);

  // Search by customer name matches both item and order discounts for that customer
  const byCustomer = computeInvoiceDiscountReport(db, {
    scope: 'all',
    search: 'Beta',
  });
  assert.equal(byCustomer.entries.length, 1);
  assert.equal(byCustomer.entries[0].customerId, 'c2');
  assert.equal(byCustomer.summary.totalDiscount, 25);
});
