import test from 'node:test';
import assert from 'node:assert/strict';
import { seedData } from '../data/seedData';
import type { DatabaseSchema } from '../types';
import { buildOperationalResetDb } from '../utils/resetData';
import {
  computeFirestoreDiffOps,
  createEmptyKnownDocIds,
  ARRAY_COLLECTIONS,
  type KnownDocIdsMap,
} from '../utils/firestoreSync';

function buildKnownIdsForDb(db: DatabaseSchema): KnownDocIdsMap {
  const known = createEmptyKnownDocIds();
  known.settings.add('main');
  for (const bid of Object.keys(db.counters || {})) {
    known.counters.add(bid);
  }
  for (const col of ARRAY_COLLECTIONS) {
    const arr = (db as unknown as Record<string, Array<{ id: string }>>)[col] || [];
    for (const doc of arr) {
      known[col].add(doc.id);
    }
  }
  return known;
}

test('buildOperationalResetDb clears stocks and transactions while preserving items, users, branches, customers, accounts, and settings', () => {
  const prev = seedData();

  // Add rich custom settings and a service + bank account to ensure everything stays intact
  prev.settings = {
    ...prev.settings,
    companyName: 'Custom Trading LLC',
    currency: 'IQD',
    taxRate: 7.5,
    lang: 'ar',
    directSaleMode: true,
    isBranchCompany: true,
    lotExpiryMode: 'expiry',
    moneyDecimals: 3,
    showInOtherBranchStatus: false,
    showCustomerListDropdowns: false,
    expenseCategories: ['Rent', 'Fuel', 'Customs'],
    features: { ...prev.settings.features, barter: false },
    workspaceInitialized: true,
  };

  prev.customers.push({
    id: 'cust-svc-1',
    name: 'Fast Freight Forwarding',
    phone: '0770 999 8888',
    address: 'Port Road',
    openingBalance: 450,
    isProvider: true,
    accountType: 'service',
    allowedMoneyMoves: 'making',
    note: 'Customs broker',
  });

  prev.accounts.push({
    id: 'acc-bank-1',
    name: 'Trade Bank Iraq',
    type: 'bank',
    branchId: null,
    opening: 12500,
    note: 'Main corporate bank',
  });

  const prevAuditLen = prev.audit.length;
  const next = buildOperationalResetDb(prev, { actorName: 'Chief Admin' });

  // 1. Cleared transactional & stock batch arrays
  assert.deepEqual(next.stocks, []);
  assert.deepEqual(next.invoices, []);
  assert.deepEqual(next.deliveries, []);
  assert.deepEqual(next.returnSlips, []);
  assert.deepEqual(next.returnInvoices, []);
  assert.deepEqual(next.intakes, []);
  assert.deepEqual(next.serviceReceipts, []);
  assert.deepEqual(next.arrivals, []);
  assert.deepEqual(next.payments, []);
  assert.deepEqual(next.checks, []);
  assert.deepEqual(next.transfers, []);
  assert.deepEqual(next.disposals, []);
  assert.deepEqual(next.barters, []);
  assert.deepEqual(next.adjusts, []);
  assert.deepEqual(next.moneyMoves, []);
  assert.deepEqual(next.expenses, []);
  assert.deepEqual(next.deletedRecords, []);

  // 2. Preserved item catalog intact (only stocks cleared)
  assert.deepEqual(next.items, prev.items);

  // 3. Preserved users (all admins and staff intact)
  assert.deepEqual(next.users, prev.users);

  // 4. Preserved branches intact
  assert.deepEqual(next.branches, prev.branches);

  // 5. Preserved customers/providers/service accounts and money accounts intact
  assert.deepEqual(next.customers, prev.customers);
  assert.deepEqual(next.accounts, prev.accounts);

  // 6. Preserved all settings intact
  assert.deepEqual(next.settings, prev.settings);

  // 7. Fresh counters reset to 1000 per preserved branch
  assert.deepEqual(Object.keys(next.counters), prev.branches.map((b) => b.id));
  for (const b of prev.branches) {
    assert.equal(next.counters[b.id].INV, 1000);
    assert.equal(next.counters[b.id].DEL, 1000);
    assert.equal(next.counters[b.id].PAY, 1000);
    assert.equal(next.counters[b.id].SRV, 1000);
  }

  // 8. Audit appended
  assert.equal(next.audit.length, Math.min(prevAuditLen, 799) + 1);
  assert.equal(next.audit[next.audit.length - 1].action, 'Operational data reset');
  assert.equal(next.audit[next.audit.length - 1].user, 'Chief Admin');
});

test('computeFirestoreDiffOps after operational reset emits zero deletes/updates for preserved collections (including items) and deletes stocks/transactions', () => {
  const prev = seedData();
  prev.settings.workspaceInitialized = true;
  const knownDocIds = buildKnownIdsForDb(prev);

  const next = buildOperationalResetDb(prev, { actorName: 'Admin' });
  const ops = computeFirestoreDiffOps({
    prevDb: prev,
    nextDb: next,
    knownDocIds,
  });

  // Never touches items, users, branches, customers, accounts, or settings
  const preservedCols = new Set(['items', 'users', 'branches', 'customers', 'accounts', 'settings']);
  const touchedPreserved = ops.filter((op) => preservedCols.has(op.collection));
  assert.deepEqual(touchedPreserved, []);

  // Deletes every stock batch, invoice, payment, etc. that existed previously
  const deletedCols = new Set(ops.filter((op) => op.action === 'delete').map((op) => op.collection));
  assert.equal(deletedCols.has('items'), false);
  assert.ok(deletedCols.has('stocks'));
  assert.ok(deletedCols.has('invoices'));
  assert.ok(deletedCols.has('payments'));

  // Never attempts to delete deletedRecords (forbidden by Firestore rules)
  assert.equal(deletedCols.has('deletedRecords'), false);
});
