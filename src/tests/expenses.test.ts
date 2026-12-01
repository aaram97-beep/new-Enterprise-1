import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveExpenseCategories,
  resolveExpenseBranchId,
  getAccessibleExpenseAccounts,
  computeExpensesReport,
  computeOpexByCategory,
  computeExpensePieSlices,
} from '../utils/expenses';
import { EXPENSE_CATS } from '../data/constants';
import { computePnL } from '../utils/calculations';
import { emptyData } from '../data/seedData';
import type { DatabaseSchema, User } from '../types';

function makeDb(): DatabaseSchema {
  const base = emptyData();
  base.branches = [
    { id: 'b1', code: 'MAIN', name: 'Main Branch', address: 'HQ', isMain: true },
    { id: 'b2', code: 'ERB', name: 'Erbil Branch', address: 'Erbil', isMain: false },
  ];
  base.accounts = [
    { id: 'a1', name: 'Main Cashbox', type: 'cashbox', branchId: 'b1', opening: 5000 },
    { id: 'a2', name: 'Erbil Cashbox', type: 'cashbox', branchId: 'b2', opening: 3000 },
    { id: 'a3', name: 'Central Bank', type: 'bank', branchId: null, opening: 10000 },
    { id: 'a4', name: 'Cheques in Hand', type: 'cheques', branchId: null, opening: 0 },
  ];
  base.customers = [
    { id: 'c_srv', name: 'City Power Co', phone: '', address: '', openingBalance: 0, isProvider: true, accountType: 'service', allowedMoneyMoves: 'making' },
  ];
  base.expenses = [
    {
      id: 'e1',
      no: 'EXP-MAIN-0001',
      date: '2026-03-01',
      branchId: 'b1',
      category: 'Rent',
      accountId: 'a1',
      amount: 1200,
      note: 'March showroom rent',
    },
    {
      id: 'e2',
      no: 'EXP-ERB-0001',
      date: '2026-03-05',
      branchId: 'b2',
      category: 'Employees Salaries',
      accountId: 'a2',
      amount: 850,
      note: 'Branch payroll',
    },
    {
      id: 'e3',
      no: 'EXP-ERB-0002',
      date: '2026-03-10',
      // Legacy expense without explicit branchId -> should infer from accountId a2 (b2)
      category: 'Electricity & Utilities',
      accountId: 'a2',
      amount: 150,
      note: 'Electric bill',
    },
  ];
  base.serviceReceipts = [
    {
      id: 'srv1',
      no: 'SRV-MAIN-0001',
      date: '2026-03-12',
      providerId: 'c_srv',
      branchId: 'b1',
      note: 'Courier & logistics',
      currency: 'IQD',
      exchangeRate: 1,
      foreignTotal: 200,
      total: 200,
      allocationMethod: 'value',
      intakeIds: [],
      lines: [{ description: 'Express courier', amount: 200 }],
    },
  ];
  return base;
}

test('resolveExpenseCategories falls back to EXPENSE_CATS and deduplicates custom lists', () => {
  assert.deepEqual(resolveExpenseCategories(null), EXPENSE_CATS);
  assert.deepEqual(resolveExpenseCategories({ expenseCategories: [] }), EXPENSE_CATS);

  const custom = resolveExpenseCategories({
    expenseCategories: [' Rent ', 'Fuel', 'Rent', '  ', 'Office Expenses'],
  });
  assert.deepEqual(custom, ['Rent', 'Fuel', 'Office Expenses']);
});

test('resolveExpenseBranchId prioritizes explicit branchId, then account branchId, then main branch', () => {
  const db = makeDb();
  assert.equal(resolveExpenseBranchId(db.expenses[0], db.accounts, db.branches), 'b1');
  assert.equal(resolveExpenseBranchId(db.expenses[2], db.accounts, db.branches), 'b2');
  assert.equal(
    resolveExpenseBranchId({ accountId: 'a3' }, db.accounts, db.branches),
    'b1'
  );
});

test('getAccessibleExpenseAccounts scopes non-admins to branch accounts and excludes cheques', () => {
  const db = makeDb();
  const admin: User = {
    id: 'u1',
    name: 'Admin',
    username: 'admin',
    pass: 'admin123',
    role: 'admin',
    branchIds: ['b1'],
    active: true,
    perms: {},
  };
  const erbilStaff: User = {
    id: 'u2',
    name: 'Erbil Staff',
    username: 'erbil',
    pass: 'pass123',
    role: 'user',
    branchIds: ['b2'],
    active: true,
    perms: { expenses: true },
  };

  const adminAccs = getAccessibleExpenseAccounts(db.accounts, admin, 'b2');
  assert.equal(adminAccs.some((a) => a.type === 'cheques'), false);
  assert.equal(adminAccs[0].id, 'a2'); // preferredBranchId sorted first

  const staffAccs = getAccessibleExpenseAccounts(db.accounts, erbilStaff, 'b2');
  assert.deepEqual(
    staffAccs.map((a) => a.id),
    ['a2']
  );
});

test('computeExpensesReport filters by branch, category, allowed branches, search, and reconciles with Income Statement', () => {
  const db = makeDb();

  // Direct expenses only
  const direct = computeExpensesReport(db, {
    from: '2026-03-01',
    to: '2026-03-31',
    includeUnlinkedServiceReceipts: false,
  });
  assert.equal(direct.summary.directExpensesTotal, 2200);
  assert.equal(direct.summary.totalAmount, 2200);
  assert.equal(direct.summary.topCategory, 'Rent');
  assert.equal(direct.summary.byBranch.length, 2);

  // Scoped to Erbil branch (includes e2 + legacy e3 via account a2)
  const erbilOnly = computeExpensesReport(db, {
    allowedBranchIds: ['b2'],
    from: '2026-03-01',
    to: '2026-03-31',
  });
  assert.equal(erbilOnly.entries.length, 2);
  assert.equal(erbilOnly.summary.totalAmount, 1000);

  // Filter by category + search
  const electricOnly = computeExpensesReport(db, {
    category: 'Electricity & Utilities',
    search: 'electric',
  });
  assert.equal(electricOnly.entries.length, 1);
  assert.equal(electricOnly.entries[0].no, 'EXP-ERB-0002');

  // Including unlinked service receipts reconciles exactly with computePnL opex
  const withService = computeExpensesReport(db, {
    from: '2026-03-01',
    to: '2026-03-31',
    includeUnlinkedServiceReceipts: true,
  });
  const pnl = computePnL(db, '2026-03-01', '2026-03-31');
  assert.equal(withService.summary.totalAmount, pnl.opex);
  assert.equal(withService.summary.serviceOpexTotal, 200);

  const opexCats = computeOpexByCategory(db, '2026-03-01', '2026-03-31');
  assert.equal(
    opexCats.reduce((sum, c) => sum + c.totalAmount, 0),
    pnl.opex
  );
  assert.equal(opexCats.some((c) => c.category === 'Service Bills (Unlinked)' && c.totalAmount === 200), true);
});

test('computeExpensePieSlices handles empty, single 100%, and multi-category distributions', () => {
  assert.deepEqual(computeExpensePieSlices([], 0), []);

  const single = computeExpensePieSlices(
    [{ category: 'Rent', entryCount: 1, totalAmount: 500 }],
    500
  );
  assert.equal(single.length, 1);
  assert.equal(single[0].displayPercent, '100%');
  assert.equal(single[0].pathData, '');

  const multi = computeExpensePieSlices(
    [
      { category: 'Rent', entryCount: 2, totalAmount: 600 },
      { category: 'Electricity & Utilities', entryCount: 1, totalAmount: 250 },
      { category: 'Food & Hospitality', entryCount: 1, totalAmount: 150 },
    ],
    1000
  );
  assert.equal(multi.length, 3);
  assert.equal(multi[0].displayPercent, '60%');
  assert.equal(multi[1].displayPercent, '25%');
  assert.equal(multi[2].displayPercent, '15%');
  assert.ok(multi.every((s) => s.pathData.startsWith('M 50 50 L ') && s.color.startsWith('#')));
  assert.equal(new Set(multi.map((s) => s.color)).size, 3);
});
