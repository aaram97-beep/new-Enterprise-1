import test from 'node:test';
import assert from 'node:assert/strict';
import { seedData } from '../data/seedData';
import type {
  Arrival,
  Barter,
  Branch,
  CheckDoc,
  Customer,
  DatabaseSchema,
  DeletedEntityType,
  Delivery,
  Expense,
  Intake,
  Invoice,
  Item,
  MoneyAccount,
  Payment,
  ReturnInvoice,
  ReturnSlip,
  ServiceReceipt,
  User,
} from '../types';
import {
  accBalance,
  chequesBalance,
  computeBalanceSheet,
  computePnL,
  custBalance,
} from '../utils/calculations';
import {
  buildDeletedRecord,
  buildHuskPayload,
  buildInvoiceDeleteArchive,
  canRestoreHusk,
  DELETED_ENTITY_TYPES,
  isHuskRecord,
} from '../utils/deletedRecords';
import { describeCancelAction, describeDeleteImpact } from '../utils/deleteImpact';
import { canRestoreDeleted, canViewReport } from '../utils/permissions';

function cloneDb(db: DatabaseSchema): DatabaseSchema {
  return JSON.parse(JSON.stringify(db)) as DatabaseSchema;
}

function snapshotFinancials(db: DatabaseSchema) {
  const pnl = computePnL(db);
  const bs = computeBalanceSheet(db);
  const stockQty = db.stocks.reduce((a, s) => a + (+s.qty || 0), 0);
  const accMap = Object.fromEntries(db.accounts.map((a) => [a.id, accBalance(db, a)]));
  const custMap = Object.fromEntries(db.customers.map((c) => [c.id, custBalance(db, c)]));
  return {
    stockQty,
    pnlNetIncome: pnl.netIncome,
    pnlRevenue: pnl.revenue,
    pnlCogs: pnl.cogs,
    pnlExpenses: pnl.opex,
    bs,
    cheques: chequesBalance(db),
    accMap,
    custMap,
  };
}

test('DeletedRecords: all 16 entity types restore as zero-impact husks with passwords stripped', () => {
  const baseDb = seedData();
  const admin: User = {
    id: 'u1',
    name: 'Admin',
    username: 'admin',
    pass: 'admin',
    role: 'admin',
    branchIds: ['b1'],
    active: true,
    perms: {},
  };

  // Ensure every entity type has a realistic sample doc in sampleDocs
  const sampleBranch: Branch = {
    id: 'br-extra',
    code: 'BRX',
    name: 'Extra Warehouse',
    address: '99 Test Ave',
    isMain: false,
  };
  const sampleUser: User = {
    id: 'u-del-test',
    name: 'Deleted Clerk',
    username: 'delclerk',
    pass: 'supersecret123',
    role: 'user',
    branchIds: ['b1'],
    active: true,
    perms: { sales: true },
  };
  const sampleService: ServiceReceipt = {
    id: 'srv-del-1',
    no: 'SRV-9001',
    date: '2026-01-15',
    providerId: baseDb.customers[0].id,
    branchId: baseDb.branches[0].id,
    intakeIds: [],
    allocationMethod: 'value',
    note: 'Freight test',
    total: 420,
    lines: [{ description: 'Sea Freight', amount: 420 }],
  };
  const sampleExpense: Expense = {
    id: 'exp-del-1',
    no: 'EXP-9001',
    date: '2026-01-15',
    branchId: baseDb.branches[0].id,
    category: 'Rent',
    accountId: baseDb.accounts.find((a) => a.type !== 'cheques')!.id,
    amount: 750,
    note: 'Monthly rent',
  };
  const sampleCheck: CheckDoc = {
    id: 'chk-del-1',
    no: 'CHK-9001',
    customerId: baseDb.customers[0].id,
    checkNo: '554433',
    bank: 'Trade Bank',
    amount: 900,
    status: 'received',
    receivedDate: '2026-01-10',
    dueDate: '2026-02-10',
    note: 'Test check',
    payouts: [],
  };
  const sampleBarter: Barter = {
    id: 'brt-del-1',
    no: 'BRT-9001',
    date: '2026-01-15',
    partnerId: baseDb.customers[0].id,
    branchId: baseDb.branches[0].id,
    note: 'Exchange',
    giveLines: [{ itemId: baseDb.items[0].id, qty: 2, price: 50, cost: 30 }],
    recvLines: [{ itemId: baseDb.items[1]?.id || baseDb.items[0].id, qty: 1, cost: 80 }],
    giveValue: 100,
    recvValue: 80,
    loss: 20,
  };
  const sampleCreditNote: ReturnInvoice = {
    id: 'rin-del-1',
    no: 'RIN-9001',
    date: '2026-01-15',
    customerId: baseDb.customers[0].id,
    branchId: baseDb.branches[0].id,
    returnSlipId: baseDb.returnSlips[0]?.id || 'rsl1',
    note: 'Credit test',
    lines: [{ itemId: baseDb.items[0].id, qty: 1, price: 125 }],
    total: 125,
  };
  const sampleArrival: Arrival = {
    id: 'arr-del-1',
    no: 'ARR-9001',
    date: '2026-01-15',
    intakeId: baseDb.intakes[0].id,
    branchId: baseDb.branches[0].id,
    note: 'Arrived',
    lines: [{ itemId: baseDb.items[0].id, qty: 3, cost: 20, batchNo: 'B9', expiry: '2028-01-01' }],
  };
  const sampleReturnSlip: ReturnSlip = {
    id: 'rsl-del-1',
    no: 'RSL-9001',
    date: '2026-01-15',
    customerId: baseDb.customers[0].id,
    branchId: baseDb.branches[0].id,
    note: 'Returned',
    returnInvoiceId: null,
    lines: [{ itemId: baseDb.items[0].id, qty: 2, batchNo: 'B9', expiry: '2028-01-01' }],
  };
  const sampleAccount: MoneyAccount = {
    id: 'acc-del-1',
    name: 'Petty Cash Reserve',
    type: 'cashbox',
    branchId: baseDb.branches[0].id,
    opening: 1200,
    note: 'Opening reserve',
  };
  const sampleItem: Item = {
    id: 'itm-del-1',
    sku: 'SKU-DEL-1',
    name: 'Archived Gadget',
    company: 'Acme',
    group: 'Electronics',
    cost: 40,
    price: 80,
    reorder: 5,
    barcode: '999000111',
    note: 'Old item',
    batch: true,
    trackingMode: 'global',
  };
  const sampleCustomer: Customer = {
    id: 'cus-del-1',
    name: 'Archived Client Co',
    phone: '555-9999',
    address: 'Main Rd',
    openingBalance: 600,
    isProvider: false,
    accountType: 'customer',
    allowedMoneyMoves: 'receiving',
    note: 'Legacy balance',
  };

  const docByType: Record<DeletedEntityType, Record<string, unknown>> = {
    invoice: { ...(baseDb.invoices[0] as Invoice), id: 'inv-del-1', no: 'INV-9001' },
    delivery: { ...(baseDb.deliveries[0] as Delivery), id: 'del-del-1', no: 'DEL-9001' },
    returnSlip: sampleReturnSlip as unknown as Record<string, unknown>,
    creditNote: sampleCreditNote as unknown as Record<string, unknown>,
    intake: { ...(baseDb.intakes[0] as Intake), id: 'int-del-1', no: 'INT-9001' },
    serviceReceipt: sampleService as unknown as Record<string, unknown>,
    arrival: sampleArrival as unknown as Record<string, unknown>,
    payment: { ...(baseDb.payments[0] as Payment), id: 'pay-del-1', no: 'PAY-9001' },
    check: sampleCheck as unknown as Record<string, unknown>,
    barter: sampleBarter as unknown as Record<string, unknown>,
    expense: sampleExpense as unknown as Record<string, unknown>,
    item: sampleItem as unknown as Record<string, unknown>,
    customer: sampleCustomer as unknown as Record<string, unknown>,
    account: sampleAccount as unknown as Record<string, unknown>,
    branch: sampleBranch as unknown as Record<string, unknown>,
    user: sampleUser as unknown as Record<string, unknown>,
  };

  for (const entityType of DELETED_ENTITY_TYPES) {
    const db = cloneDb(baseDb);
    if (entityType === 'user') {
      db.users.push({ ...sampleUser, active: false, deleted: true, deletedAt: Date.now() });
    }
    const before = snapshotFinancials(db);
    const archived = buildDeletedRecord(entityType, docByType[entityType], db, admin.name);

    // Ensure passwords never leak into deleted archive snapshot
    assert.equal('pass' in archived.snapshot, false);
    assert.equal('password' in archived.snapshot, false);

    const check = canRestoreHusk(archived, db, admin);
    assert.equal(check.ok, true, `Expected canRestoreHusk ok for ${entityType}: ${check.reason}`);

    const { collection, doc } = buildHuskPayload(archived, db);
    if (collection === 'users') {
      db.users = db.users.map((u) => (u.id === doc.id ? (doc as unknown as User) : u));
      assert.equal((doc as unknown as User).active, false);
      assert.equal((doc as unknown as User).deleted, false);
      assert.equal((doc as unknown as User).role, 'user');
      assert.deepEqual((doc as unknown as User).branchIds, []);
      assert.deepEqual((doc as unknown as User).perms, {});
    } else if (collection !== 'settings' && collection !== 'counters') {
      (db as unknown as Record<string, unknown[]>)[collection] = [
        ...((db as unknown as Record<string, unknown[]>)[collection] || []),
        doc,
      ];
    }

    const after = snapshotFinancials(db);
    assert.equal(after.stockQty, before.stockQty, `Stock changed on ${entityType} husk`);
    assert.equal(after.pnlNetIncome, before.pnlNetIncome, `P&L Net Income changed on ${entityType} husk`);
    assert.equal(after.pnlRevenue, before.pnlRevenue, `P&L Revenue changed on ${entityType} husk`);
    assert.equal(after.pnlCogs, before.pnlCogs, `P&L COGS changed on ${entityType} husk`);
    assert.equal(after.pnlExpenses, before.pnlExpenses, `P&L Expenses changed on ${entityType} husk`);
    assert.equal(after.bs.ar, before.bs.ar, `Balance Sheet AR changed on ${entityType} husk`);
    assert.equal(after.bs.ap, before.bs.ap, `Balance Sheet AP changed on ${entityType} husk`);
    assert.equal(after.bs.cash, before.bs.cash, `Balance Sheet cash changed on ${entityType} husk`);
    assert.equal(after.bs.cheques, before.bs.cheques, `Balance Sheet cheques changed on ${entityType} husk`);
    assert.equal(after.bs.inventory, before.bs.inventory, `Balance Sheet inventory changed on ${entityType} husk`);
    assert.equal(after.bs.equity, before.bs.equity, `Balance Sheet equity changed on ${entityType} husk`);

    for (const [aid, bal] of Object.entries(before.accMap)) {
      assert.equal(after.accMap[aid], bal, `Account ${aid} balance changed on ${entityType} husk`);
    }
    for (const [cid, bal] of Object.entries(before.custMap)) {
      assert.equal(after.custMap[cid], bal, `Customer ${cid} balance changed on ${entityType} husk`);
    }

    if (
      entityType !== 'item' &&
      entityType !== 'customer' &&
      entityType !== 'account' &&
      entityType !== 'branch' &&
      entityType !== 'user'
    ) {
      assert.equal(isHuskRecord(entityType, doc), true, `Expected isHuskRecord true for ${entityType}`);
      assert.equal(
        isHuskRecord(entityType, docByType[entityType]),
        false,
        `Expected isHuskRecord false for populated ${entityType}`
      );
    }
  }
});

test('DeletedRecords: canRestoreHusk enforces double-restore, duplicate docNo, RBAC, and missing parent overrides', () => {
  const db = seedData();
  const admin: User = {
    id: 'u1',
    name: 'Admin',
    username: 'admin',
    pass: '',
    role: 'admin',
    branchIds: ['b1'],
    active: true,
    perms: {},
  };
  const staffWithRestore: User = {
    id: 'u2',
    name: 'Manager',
    username: 'manager',
    pass: '',
    role: 'user',
    branchIds: ['b1'],
    active: true,
    perms: { reports: true, report_deleted: true, restore_deleted: true },
  };
  const viewOnlyUser: User = {
    ...staffWithRestore,
    perms: { reports: true, report_deleted: true, restore_deleted: false },
  };

  assert.equal(canViewReport(viewOnlyUser, 'deleted'), true);
  assert.equal(canRestoreDeleted(viewOnlyUser), false);
  assert.equal(canRestoreDeleted(staffWithRestore), true);

  // 1. Duplicate active invoice number blocks restore
  const activeInv = db.invoices[0];
  const dupInvRec = buildDeletedRecord('invoice', activeInv, db, 'Admin');
  assert.equal(canRestoreHusk(dupInvRec, db, admin).ok, false);

  // 2. Removing active invoice allows restore, and double restore is blocked
  const dbAfterDel = cloneDb(db);
  dbAfterDel.invoices = dbAfterDel.invoices.filter((i) => i.id !== activeInv.id);
  assert.equal(canRestoreHusk(dupInvRec, dbAfterDel, staffWithRestore).ok, true);
  const alreadyRestored = { ...dupInvRec, huskRestoredAt: Date.now(), huskRestoredBy: 'Admin' };
  assert.equal(canRestoreHusk(alreadyRestored, dbAfterDel, admin).ok, false);

  // 3. Non-admin cannot restore branch or user husks even with restore_deleted
  const branchRec = buildDeletedRecord(
    'branch',
    { id: 'b-old', code: 'OLD', name: 'Old Branch', address: '', isMain: false },
    db,
    'Admin'
  );
  const staffBranchCheck = canRestoreHusk(branchRec, db, staffWithRestore);
  assert.equal(staffBranchCheck.ok, false);
  assert.equal(staffBranchCheck.requiresAdmin, true);
  assert.equal(canRestoreHusk(branchRec, db, admin).ok, true);

  const userRec = buildDeletedRecord(
    'user',
    { id: 'u99', name: 'Old Staff', username: 'oldstaff', pass: 'pw', role: 'user', branchIds: ['b1'], active: false, perms: {} },
    db,
    'Admin'
  );
  db.users.push({ id: 'u99', name: 'Old Staff', username: 'oldstaff', pass: '', role: 'user', branchIds: [], active: false, deleted: true, perms: {} });
  assert.equal(canRestoreHusk(userRec, db, staffWithRestore).requiresAdmin, true);
  assert.equal(canRestoreHusk(userRec, db, admin).ok, true);

  // 4. Missing original branch/customer/account triggers missingParents and succeeds with overrides
  const orphanExpenseRec = buildDeletedRecord(
    'expense',
    {
      id: 'exp-orph',
      no: 'EXP-777',
      date: '2026-01-20',
      branchId: 'deleted-br',
      category: 'Rent',
      accountId: 'deleted-acc',
      amount: 300,
      note: '',
    },
    db,
    'Admin'
  );
  const orphanCheck = canRestoreHusk(orphanExpenseRec, db, admin);
  assert.equal(orphanCheck.ok, false);
  assert.equal(orphanCheck.missingParents.needsBranch, true);
  assert.equal(orphanCheck.missingParents.needsAccount, true);

  const validAcc = db.accounts.find((a) => a.type !== 'cheques')!;
  const fixedCheck = canRestoreHusk(orphanExpenseRec, db, admin, {
    branchId: db.branches[0].id,
    accountId: validAcc.id,
  });
  assert.equal(fixedCheck.ok, true);
  const builtOrphanHusk = buildHuskPayload(orphanExpenseRec, db, {
    branchId: db.branches[0].id,
    accountId: validAcc.id,
  });
  assert.equal(builtOrphanHusk.doc.branchId, db.branches[0].id);
  assert.equal(builtOrphanHusk.doc.accountId, validAcc.id);
  assert.equal(builtOrphanHusk.doc.amount, 0);

  // 5. Second Cheques in Hand account cannot be restored if active one exists
  const cheqAcc = db.accounts.find((a) => a.type === 'cheques')!;
  const dupCheqRec = buildDeletedRecord('account', { ...cheqAcc, id: 'acc-cheq-2' }, db, 'Admin');
  assert.equal(canRestoreHusk(dupCheqRec, db, admin).ok, false);
});

test('DeleteImpact: previews describe stock/balance consequences, archive notice, and blocked guards', () => {
  const db = seedData();

  // Direct sale vs standard mode invoice delete preview
  const inv = db.invoices[0];
  const stdPreview = describeDeleteImpact('invoice', inv, { ...db, settings: { ...db.settings, directSaleMode: false } });
  assert.equal(stdPreview.variant, 'danger');
  assert.equal(stdPreview.blockedReason, undefined);
  assert.equal(stdPreview.archiveNote, 'This can be restored in Reports-Delete Records');
  assert.ok(stdPreview.impacts.length > 0);

  const dsPreview = describeDeleteImpact('invoice', inv, { ...db, settings: { ...db.settings, directSaleMode: true } });
  assert.ok(dsPreview.impacts.some((line) => line.includes('stock') || line.includes('receivable')));

  // Intake with linked arrival note is blocked
  const intakeWithArrival = db.intakes.find((i) => db.arrivals.some((a) => a.intakeId === i.id));
  if (intakeWithArrival) {
    const blockedIntake = describeDeleteImpact('intake', intakeWithArrival, db);
    assert.ok(blockedIntake.blockedReason);
  }

  // Used money account is blocked
  const usedAcc = db.accounts.find((a) => db.payments.some((p) => p.accountId === a.id));
  if (usedAcc) {
    const blockedAcc = describeDeleteImpact('account', usedAcc, db);
    assert.ok(blockedAcc.blockedReason);
  }

  // Last remaining branch is blocked
  const singleBranchDb: DatabaseSchema = { ...db, branches: [db.branches[0]] };
  const blockedBranch = describeDeleteImpact('branch', singleBranchDb.branches[0], singleBranchDb);
  assert.ok(blockedBranch.blockedReason);

  // Deleting own current admin user is blocked
  const selfAdmin = db.users[0];
  const blockedSelf = describeDeleteImpact('user', selfAdmin, db, (k) => k, selfAdmin.id);
  assert.ok(blockedSelf.blockedReason);

  // Cancel actions preview warning state
  if (db.transfers.length > 0) {
    const trCancel = describeCancelAction('transfer', db.transfers[0], db);
    assert.equal(trCancel.variant, 'warning');
    assert.ok(trCancel.impacts.some((l) => l.includes('Cancelled')));
  }
  const mmCancel = describeCancelAction(
    'moneyMove',
    {
      id: 'mm1',
      no: 'MTR-1001',
      date: '2026-01-10',
      fromAccountId: db.accounts[0].id,
      toAccountId: db.accounts[1]?.id || db.accounts[0].id,
      amount: 500,
      status: 'transit',
    },
    db
  );
  assert.equal(mmCancel.variant, 'warning');
  assert.ok(mmCancel.impacts.some((l) => l.includes('Cancelled')));
});

test('DeletedRecords: directSaleMode archives only the invoice without splitting into a separate delivery slip', () => {
  const baseDb = seedData();
  const invWithDel = baseDb.invoices.find((inv) => baseDb.deliveries.some((d) => d.invoiceId === inv.id))!;
  const invDels = baseDb.deliveries.filter((d) => d.invoiceId === invWithDel.id);
  assert.ok(invDels.length > 0);

  // Direct Sales mode: only 1 invoice record archived, zero delivery records
  const dsDb: DatabaseSchema = { ...baseDb, settings: { ...baseDb.settings, directSaleMode: true } };
  const dsArchive = buildInvoiceDeleteArchive(invWithDel, invDels, dsDb, 'Admin');
  assert.equal(dsArchive.length, 1);
  assert.equal(dsArchive[0].entityType, 'invoice');
  assert.equal(dsArchive[0].docNo, invWithDel.no);

  // Standard mode: archives the invoice plus each cascade-removed delivery slip
  const stdDb: DatabaseSchema = { ...baseDb, settings: { ...baseDb.settings, directSaleMode: false } };
  const stdArchive = buildInvoiceDeleteArchive(invWithDel, invDels, stdDb, 'Admin');
  assert.equal(stdArchive.length, 1 + invDels.length);
  assert.equal(stdArchive[0].entityType, 'invoice');
  assert.ok(stdArchive.slice(1).every((r) => r.entityType === 'delivery'));

  // Zero-qty internal delivery in Direct Sales mode does not mention delivery slip in impact preview
  const zeroDelDb: DatabaseSchema = {
    ...dsDb,
    deliveries: invDels.map((d) => ({ ...d, lines: [] })),
  };
  const zeroPreview = describeDeleteImpact('invoice', invWithDel, zeroDelDb);
  assert.ok(zeroPreview.impacts.every((line) => !line.toLowerCase().includes('delivery slip')));
});

