import type {
  Arrival,
  Barter,
  Branch,
  CheckDoc,
  Customer,
  DatabaseSchema,
  DeletedEntityType,
  DeletedRecord,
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
  deriveLegacyIsProvider,
  resolveAccountType,
  resolveAllowedMoneyMoves,
} from './accountRoles';
import {
  intakeTotal,
  invoiceTotal,
  retInvTotal,
  serviceReceiptTotal,
} from './calculations';
import { resolveBaseCurrency } from './currency';
import { fmt, r2, todayStr, uid } from './formatters';
import { sanitizeValidId } from './localCache';

export const DELETED_ENTITY_META: Record<
  DeletedEntityType,
  { label: string; collection: keyof DatabaseSchema | null }
> = {
  invoice: { label: 'Sales Invoice', collection: 'invoices' },
  delivery: { label: 'Delivery Slip', collection: 'deliveries' },
  returnSlip: { label: 'Return Slip', collection: 'returnSlips' },
  creditNote: { label: 'Credit Note', collection: 'returnInvoices' },
  intake: { label: 'Buying Receipt', collection: 'intakes' },
  serviceReceipt: { label: 'Service Receipt', collection: 'serviceReceipts' },
  arrival: { label: 'Arrival Note', collection: 'arrivals' },
  payment: { label: 'Payment', collection: 'payments' },
  check: { label: 'Check', collection: 'checks' },
  barter: { label: 'Barter Exchange', collection: 'barters' },
  expense: { label: 'Expense', collection: 'expenses' },
  item: { label: 'Inventory Item', collection: 'items' },
  customer: { label: 'Customer / Supplier', collection: 'customers' },
  account: { label: 'Bank / Cash Account', collection: 'accounts' },
  branch: { label: 'Branch / Warehouse', collection: 'branches' },
  user: { label: 'Employee User', collection: 'users' },
};

export const DELETED_ENTITY_TYPES: DeletedEntityType[] = [
  'invoice',
  'delivery',
  'returnSlip',
  'creditNote',
  'intake',
  'serviceReceipt',
  'arrival',
  'payment',
  'check',
  'barter',
  'expense',
  'item',
  'customer',
  'account',
  'branch',
  'user',
];

function sanitizeSnapshotValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return undefined;
  if (value === null) return null;
  if (value === undefined) return undefined;
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'boolean' || typeof value === 'string') {
    return typeof value === 'string' && value.length > 1000 ? value.slice(0, 1000) : value;
  }
  if (Array.isArray(value)) {
    return value
      .slice(0, 200)
      .map((entry) => sanitizeSnapshotValue(entry, depth + 1))
      .filter((v) => v !== undefined);
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === 'pass' || k === 'password' || k === 'passwordHash' || k === 'createdAt' || k === 'updatedAt') {
        continue;
      }
      const clean = sanitizeSnapshotValue(v, depth + 1);
      if (clean !== undefined) out[k] = clean;
    }
    return out;
  }
  return undefined;
}

export function buildDeletedRecord(
  entityType: DeletedEntityType,
  doc: unknown,
  db: DatabaseSchema,
  deletedBy: string,
  extraSummary = ''
): DeletedRecord {
  const raw = (doc && typeof doc === 'object' ? doc : {}) as Record<string, unknown>;
  const baseCurrency = resolveBaseCurrency(db);
  const custName = (id: unknown) =>
    db.customers.find((c) => c.id === id)?.name || '';
  const branchName = (id: unknown) =>
    db.branches.find((b) => b.id === id)?.name || '';

  const originalId = String(raw.id || '');
  let docNo = String(raw.no || raw.code || raw.sku || raw.username || '').trim();
  let label = '';
  let branchId: string | null = typeof raw.branchId === 'string' && raw.branchId ? raw.branchId : null;
  let amount = 0;
  let summary = extraSummary;

  switch (entityType) {
    case 'invoice': {
      const inv = raw as unknown as Invoice;
      label = custName(inv.customerId) || 'Customer';
      amount = invoiceTotal(inv, db.settings?.taxRate || 0);
      if (!summary) summary = `${(inv.lines || []).length} line(s) • Total ${fmt(amount)} ${baseCurrency}`;
      break;
    }
    case 'delivery': {
      const del = raw as unknown as Delivery;
      label = custName(del.customerId) || 'Customer';
      const units = r2((del.lines || []).reduce((a, l) => a + (+l.qty || 0), 0));
      if (!summary) summary = `${units} unit(s) delivered (${branchName(del.branchId) || del.branchId})`;
      break;
    }
    case 'returnSlip': {
      const slip = raw as unknown as ReturnSlip;
      label = custName(slip.customerId) || 'Customer';
      const units = r2((slip.lines || []).reduce((a, l) => a + (+l.qty || 0), 0));
      if (!summary) summary = `${units} unit(s) returned (${branchName(slip.branchId) || slip.branchId})`;
      break;
    }
    case 'creditNote': {
      const cn = raw as unknown as ReturnInvoice;
      label = custName(cn.customerId) || 'Customer';
      amount = retInvTotal(cn);
      if (!summary) summary = `Credit ${fmt(amount)} ${baseCurrency} • ${(cn.lines || []).length} line(s)`;
      break;
    }
    case 'intake': {
      const intake = raw as unknown as Intake;
      label = custName(intake.providerId) || 'Supplier';
      amount = intakeTotal(intake, baseCurrency);
      if (!summary) summary = `${(intake.lines || []).length} line(s) • Total ${fmt(amount)} ${baseCurrency}`;
      break;
    }
    case 'serviceReceipt': {
      const srv = raw as unknown as ServiceReceipt;
      label = custName(srv.providerId) || 'Service Provider';
      amount = serviceReceiptTotal(srv, baseCurrency);
      if (!summary) summary = `${(srv.lines || []).length} service line(s) • Total ${fmt(amount)} ${baseCurrency}`;
      break;
    }
    case 'arrival': {
      const arr = raw as unknown as Arrival;
      const parentIntake = db.intakes.find((i) => i.id === arr.intakeId);
      label = parentIntake ? `${parentIntake.no} (${custName(parentIntake.providerId) || 'Supplier'})` : 'Direct Arrival';
      const units = r2((arr.lines || []).reduce((a, l) => a + (+l.qty || 0), 0));
      if (!summary) summary = `${units} unit(s) arrived at ${branchName(arr.branchId) || arr.branchId}`;
      break;
    }
    case 'payment': {
      const pay = raw as unknown as Payment;
      label = custName(pay.customerId) || 'Account';
      amount = r2((+pay.amount || 0) + (+pay.disc || 0));
      if (!summary) {
        summary = `${pay.dir === 'out' ? 'Payment out' : 'Payment in'} • ${fmt(pay.amount)} ${baseCurrency}${pay.disc ? ` (disc ${fmt(pay.disc)})` : ''}`;
      }
      break;
    }
    case 'check': {
      const chk = raw as unknown as CheckDoc;
      label = `${custName(chk.customerId) || 'Customer'}${chk.checkNo ? ` (#${chk.checkNo})` : ''}`;
      amount = r2(+chk.amount || 0);
      if (!summary) summary = `${chk.bank || 'Check'} • Status: ${chk.status} • Due ${chk.dueDate || '—'}`;
      break;
    }
    case 'barter': {
      const brt = raw as unknown as Barter;
      label = custName(brt.partnerId) || 'Partner';
      amount = r2(+brt.giveValue || 0);
      if (!summary) summary = `Gave ${fmt(brt.giveValue)} • Received ${fmt(brt.recvValue)} (Loss ${fmt(brt.loss)})`;
      break;
    }
    case 'expense': {
      const exp = raw as unknown as Expense;
      const acct = db.accounts.find((a) => a.id === exp.accountId);
      if (!branchId && acct?.branchId) branchId = acct.branchId;
      label = `${exp.category || 'Expense'}${acct ? ` • ${acct.name}` : ''}`;
      amount = r2(+exp.amount || 0);
      if (!summary) summary = `${exp.category} • ${fmt(amount)} ${baseCurrency}${exp.note ? ` — ${exp.note}` : ''}`;
      break;
    }
    case 'item': {
      const it = raw as unknown as Item;
      docNo = it.sku || it.barcode || '—';
      label = it.name || 'Item';
      amount = r2(+it.price || 0);
      branchId = null;
      if (!summary) summary = `${it.company ? `${it.company} • ` : ''}${it.group || 'Catalog item'}`;
      break;
    }
    case 'customer': {
      const cust = raw as unknown as Customer;
      docNo = cust.phone || '—';
      label = cust.name || 'Customer / Supplier';
      amount = r2(+cust.openingBalance || 0);
      branchId = null;
      if (!summary) summary = `Opening balance ${fmt(amount)} ${baseCurrency}${cust.address ? ` • ${cust.address}` : ''}`;
      break;
    }
    case 'account': {
      const acc = raw as unknown as MoneyAccount;
      docNo = acc.type.toUpperCase();
      label = acc.name || 'Account';
      amount = r2(+acc.opening || 0);
      if (!summary) summary = `${acc.type} account • Opening ${fmt(amount)} ${baseCurrency}`;
      break;
    }
    case 'branch': {
      const br = raw as unknown as Branch;
      docNo = br.code || 'BR';
      label = br.name || 'Branch';
      branchId = br.id;
      if (!summary) summary = br.address ? `Address: ${br.address}` : 'Warehouse branch';
      break;
    }
    case 'user': {
      const usr = raw as unknown as User;
      docNo = usr.username || 'user';
      label = usr.name || usr.username || 'Employee';
      branchId = null;
      if (!summary) summary = `Role: ${usr.role} • Branches: ${(usr.branchIds || []).length}`;
      break;
    }
  }

  return {
    id: sanitizeValidId(uid(), 'del'),
    entityType,
    originalId,
    docNo: (docNo || '—').slice(0, 64),
    label: (label || 'Record').slice(0, 200),
    branchId: branchId ? sanitizeValidId(branchId, 'b1') : null,
    deletedAt: Date.now(),
    deletedBy: (deletedBy || 'system').slice(0, 160),
    amount: Number.isFinite(amount) ? r2(amount) : 0,
    summary: (summary || '').slice(0, 500),
    snapshot: (sanitizeSnapshotValue(raw) as Record<string, unknown>) || {},
    huskRestoredAt: null,
    huskRestoredBy: null,
  };
}

export interface HuskRestoreOverrides {
  branchId?: string;
  customerId?: string;
  accountId?: string;
}

export interface HuskRestoreCheck {
  ok: boolean;
  reason?: string;
  requiresAdmin?: boolean;
  missingParents: {
    needsBranch: boolean;
    needsCustomer: boolean;
    needsAccount: boolean;
  };
}

const BRANCH_SCOPED_TYPES: Set<DeletedEntityType> = new Set([
  'invoice',
  'delivery',
  'returnSlip',
  'creditNote',
  'intake',
  'serviceReceipt',
  'arrival',
  'payment',
  'barter',
  'expense',
]);

const CUSTOMER_LINKED_TYPES: Set<DeletedEntityType> = new Set([
  'invoice',
  'delivery',
  'returnSlip',
  'creditNote',
  'intake',
  'serviceReceipt',
  'payment',
  'check',
  'barter',
]);

export function canRestoreHusk(
  record: DeletedRecord,
  db: DatabaseSchema,
  sessionUser: User | null | undefined,
  overrides?: HuskRestoreOverrides
): HuskRestoreCheck {
  const emptyParents = { needsBranch: false, needsCustomer: false, needsAccount: false };

  if (record.huskRestoredAt) {
    return {
      ok: false,
      reason: 'This deleted record has already been restored as a husk.',
      missingParents: emptyParents,
    };
  }

  if (
    (record.entityType === 'branch' || record.entityType === 'user') &&
    sessionUser?.role !== 'admin'
  ) {
    return {
      ok: false,
      requiresAdmin: true,
      reason: 'Only administrators can restore branch or employee user husks.',
      missingParents: emptyParents,
    };
  }

  const snap = (record.snapshot || {}) as Record<string, unknown>;
  const origId = record.originalId;
  const normDocNo = (record.docNo || '').trim().toLowerCase();

  // Check duplicate ID or active docNo / code / username
  switch (record.entityType) {
    case 'invoice':
      if (db.invoices.some((x) => x.id === origId || (normDocNo && normDocNo !== '—' && x.no.trim().toLowerCase() === normDocNo))) {
        return { ok: false, reason: `An active invoice with number ${record.docNo} already exists.`, missingParents: emptyParents };
      }
      break;
    case 'delivery':
      if (db.deliveries.some((x) => x.id === origId || (normDocNo && normDocNo !== '—' && x.no.trim().toLowerCase() === normDocNo))) {
        return { ok: false, reason: `An active delivery slip with number ${record.docNo} already exists.`, missingParents: emptyParents };
      }
      break;
    case 'returnSlip':
      if (db.returnSlips.some((x) => x.id === origId || (normDocNo && normDocNo !== '—' && x.no.trim().toLowerCase() === normDocNo))) {
        return { ok: false, reason: `An active return slip with number ${record.docNo} already exists.`, missingParents: emptyParents };
      }
      break;
    case 'creditNote':
      if (db.returnInvoices.some((x) => x.id === origId || (normDocNo && normDocNo !== '—' && x.no.trim().toLowerCase() === normDocNo))) {
        return { ok: false, reason: `An active credit note with number ${record.docNo} already exists.`, missingParents: emptyParents };
      }
      break;
    case 'intake':
      if (db.intakes.some((x) => x.id === origId || (normDocNo && normDocNo !== '—' && x.no.trim().toLowerCase() === normDocNo))) {
        return { ok: false, reason: `An active buying receipt with number ${record.docNo} already exists.`, missingParents: emptyParents };
      }
      break;
    case 'serviceReceipt':
      if ((db.serviceReceipts || []).some((x) => x.id === origId || (normDocNo && normDocNo !== '—' && x.no.trim().toLowerCase() === normDocNo))) {
        return { ok: false, reason: `An active service receipt with number ${record.docNo} already exists.`, missingParents: emptyParents };
      }
      break;
    case 'arrival':
      if (db.arrivals.some((x) => x.id === origId || (normDocNo && normDocNo !== '—' && x.no.trim().toLowerCase() === normDocNo))) {
        return { ok: false, reason: `An active arrival note with number ${record.docNo} already exists.`, missingParents: emptyParents };
      }
      break;
    case 'payment':
      if (db.payments.some((x) => x.id === origId || (normDocNo && normDocNo !== '—' && x.no.trim().toLowerCase() === normDocNo))) {
        return { ok: false, reason: `An active payment with number ${record.docNo} already exists.`, missingParents: emptyParents };
      }
      break;
    case 'check':
      if (db.checks.some((x) => x.id === origId || (normDocNo && normDocNo !== '—' && x.no.trim().toLowerCase() === normDocNo))) {
        return { ok: false, reason: `An active check with number ${record.docNo} already exists.`, missingParents: emptyParents };
      }
      break;
    case 'barter':
      if (db.barters.some((x) => x.id === origId || (normDocNo && normDocNo !== '—' && x.no.trim().toLowerCase() === normDocNo))) {
        return { ok: false, reason: `An active barter exchange with number ${record.docNo} already exists.`, missingParents: emptyParents };
      }
      break;
    case 'expense':
      if (db.expenses.some((x) => x.id === origId || (normDocNo && normDocNo !== '—' && x.no.trim().toLowerCase() === normDocNo))) {
        return { ok: false, reason: `An active expense with number ${record.docNo} already exists.`, missingParents: emptyParents };
      }
      break;
    case 'item':
      if (db.items.some((x) => x.id === origId)) {
        return { ok: false, reason: `Item "${record.label}" already exists in the catalog.`, missingParents: emptyParents };
      }
      break;
    case 'customer':
      if (db.customers.some((x) => x.id === origId)) {
        return { ok: false, reason: `Account "${record.label}" already exists.`, missingParents: emptyParents };
      }
      break;
    case 'account':
      if (db.accounts.some((x) => x.id === origId)) {
        return { ok: false, reason: `Money account "${record.label}" already exists.`, missingParents: emptyParents };
      }
      if (snap.type === 'cheques' && db.accounts.some((a) => a.type === 'cheques')) {
        return { ok: false, reason: 'Only one Cheques in Hand account is allowed.', missingParents: emptyParents };
      }
      break;
    case 'branch':
      if (db.branches.some((x) => x.id === origId || (normDocNo && x.code.trim().toLowerCase() === normDocNo))) {
        return { ok: false, reason: `Branch code ${record.docNo} is already active.`, missingParents: emptyParents };
      }
      break;
    case 'user': {
      const existingUser = db.users.find((x) => x.id === origId);
      if (existingUser && existingUser.deleted !== true) {
        return { ok: false, reason: `Employee "@${record.docNo}" is already active.`, missingParents: emptyParents };
      }
      if (!existingUser) {
        return {
          ok: false,
          reason: 'Employee user record no longer exists in the user directory.',
          missingParents: emptyParents,
        };
      }
      break;
    }
  }

  // Check parent availability (and allow overrides from the Restore confirmation dialog)
  const snapBranchId = String(overrides?.branchId || snap.branchId || record.branchId || '');
  const hasValidBranch =
    !BRANCH_SCOPED_TYPES.has(record.entityType) ||
    Boolean(snapBranchId && db.branches.some((b) => b.id === snapBranchId));

  const rawCustomerId = String(
    overrides?.customerId || snap.customerId || snap.providerId || snap.partnerId || ''
  );
  const hasValidCustomer =
    !CUSTOMER_LINKED_TYPES.has(record.entityType) ||
    Boolean(rawCustomerId && db.customers.some((c) => c.id === rawCustomerId));

  const rawAccountId = String(overrides?.accountId || snap.accountId || '');
  const needsAccountCheck = record.entityType === 'expense';
  const hasValidAccount =
    !needsAccountCheck ||
    Boolean(rawAccountId && db.accounts.some((a) => a.id === rawAccountId));

  const missingParents = {
    needsBranch: !hasValidBranch,
    needsCustomer: !hasValidCustomer,
    needsAccount: !hasValidAccount,
  };

  if (missingParents.needsBranch && db.branches.length === 0) {
    return { ok: false, reason: 'Create at least one branch before restoring this husk.', missingParents };
  }
  if (missingParents.needsCustomer && db.customers.length === 0) {
    return {
      ok: false,
      reason: 'Create or restore a customer/supplier account before restoring this husk.',
      missingParents,
    };
  }
  if (missingParents.needsAccount && db.accounts.length === 0) {
    return {
      ok: false,
      reason: 'Create or restore a cash/bank account before restoring this expense husk.',
      missingParents,
    };
  }

  if (missingParents.needsBranch || missingParents.needsCustomer || missingParents.needsAccount) {
    return {
      ok: false,
      reason: 'Original branch, customer/supplier, or money account was deleted. Select a replacement before restoring the husk.',
      missingParents,
    };
  }

  return { ok: true, missingParents };
}

export function buildHuskPayload(
  record: DeletedRecord,
  db: DatabaseSchema,
  overrides?: HuskRestoreOverrides
): { collection: keyof DatabaseSchema; doc: Record<string, unknown> } {
  const snap = (record.snapshot || {}) as Record<string, unknown>;
  const safeOriginalId = sanitizeValidId(record.originalId || uid(), 'hsk');

  const resolvedBranchId = (() => {
    const cand = overrides?.branchId || (typeof snap.branchId === 'string' ? snap.branchId : '') || record.branchId || '';
    if (cand && db.branches.some((b) => b.id === cand)) return cand;
    return db.branches[0]?.id || 'b1';
  })();

  const resolvedCustomerId = (() => {
    const rawCust =
      overrides?.customerId ||
      (typeof snap.customerId === 'string' ? snap.customerId : '') ||
      (typeof snap.providerId === 'string' ? snap.providerId : '') ||
      (typeof snap.partnerId === 'string' ? snap.partnerId : '');
    if (rawCust && db.customers.some((c) => c.id === rawCust)) return rawCust;
    return db.customers[0]?.id || '';
  })();

  const resolvedAccountId = (() => {
    const rawAcc = overrides?.accountId || (typeof snap.accountId === 'string' ? snap.accountId : '');
    if (rawAcc && db.accounts.some((a) => a.id === rawAcc)) return rawAcc;
    const branchCash = db.accounts.find((a) => a.type === 'cashbox' && a.branchId === resolvedBranchId);
    const anyNonCheq = db.accounts.find((a) => a.type !== 'cheques');
    return branchCash?.id || anyNonCheq?.id || db.accounts[0]?.id || '';
  })();

  const date = String(snap.date || todayStr());
  const no = String(snap.no || record.docNo || '').trim();

  switch (record.entityType) {
    case 'invoice':
      return {
        collection: 'invoices',
        doc: {
          id: safeOriginalId,
          no,
          date,
          customerId: resolvedCustomerId,
          branchId: resolvedBranchId,
          note: '',
          lines: [],
          orderDiscType: 'pct',
          orderDiscVal: 0,
          sub: 0,
          discAmt: 0,
          tax: 0,
          total: 0,
        },
      };
    case 'delivery':
      return {
        collection: 'deliveries',
        doc: {
          id: safeOriginalId,
          no,
          date,
          invoiceId: '',
          returnSlipId: '',
          customerId: resolvedCustomerId,
          branchId: resolvedBranchId,
          note: '',
          lines: [],
        },
      };
    case 'returnSlip':
      return {
        collection: 'returnSlips',
        doc: {
          id: safeOriginalId,
          no,
          date,
          customerId: resolvedCustomerId,
          branchId: resolvedBranchId,
          note: '',
          returnInvoiceId: null,
          lines: [],
        },
      };
    case 'creditNote':
      return {
        collection: 'returnInvoices',
        doc: {
          id: safeOriginalId,
          no,
          date,
          customerId: resolvedCustomerId,
          branchId: resolvedBranchId,
          returnSlipId: '',
          note: '',
          lines: [],
          total: 0,
        },
      };
    case 'intake':
      return {
        collection: 'intakes',
        doc: {
          id: safeOriginalId,
          no,
          date,
          providerId: resolvedCustomerId,
          branchId: resolvedBranchId,
          note: '',
          total: 0,
          lines: [],
        },
      };
    case 'serviceReceipt':
      return {
        collection: 'serviceReceipts',
        doc: {
          id: safeOriginalId,
          no,
          date,
          providerId: resolvedCustomerId,
          branchId: resolvedBranchId,
          intakeIds: [],
          allocationMethod: snap.allocationMethod === 'qty' ? 'qty' : 'value',
          note: '',
          total: 0,
          lines: [],
        },
      };
    case 'arrival':
      return {
        collection: 'arrivals',
        doc: {
          id: safeOriginalId,
          no,
          date,
          intakeId: '',
          branchId: resolvedBranchId,
          note: '',
          lines: [],
        },
      };
    case 'payment':
      return {
        collection: 'payments',
        doc: {
          id: safeOriginalId,
          no,
          date,
          customerId: resolvedCustomerId,
          branchId: resolvedBranchId,
          accountId: null,
          amount: 0,
          disc: 0,
          method: String(snap.method || 'cash'),
          note: '',
          dir: snap.dir === 'out' ? 'out' : 'in',
          allocs: [],
        },
      };
    case 'check':
      return {
        collection: 'checks',
        doc: {
          id: safeOriginalId,
          no,
          customerId: resolvedCustomerId,
          checkNo: String(snap.checkNo || record.docNo || ''),
          bank: String(snap.bank || ''),
          amount: 0,
          status: 'received',
          receivedDate: String(snap.receivedDate || todayStr()),
          dueDate: String(snap.dueDate || todayStr()),
          note: '',
          payouts: [],
        },
      };
    case 'barter':
      return {
        collection: 'barters',
        doc: {
          id: safeOriginalId,
          no,
          date,
          partnerId: resolvedCustomerId,
          branchId: resolvedBranchId,
          note: '',
          giveLines: [],
          recvLines: [],
          giveValue: 0,
          recvValue: 0,
          loss: 0,
        },
      };
    case 'expense':
      return {
        collection: 'expenses',
        doc: {
          id: safeOriginalId,
          no,
          date,
          branchId: resolvedBranchId,
          category: String(snap.category || 'Other'),
          accountId: resolvedAccountId,
          amount: 0,
          note: '',
        },
      };
    case 'item':
      return {
        collection: 'items',
        doc: {
          id: safeOriginalId,
          sku: String(snap.sku || ''),
          name: String(snap.name || record.label || 'Item'),
          company: '',
          group: '',
          cost: 0,
          price: 0,
          reorder: 0,
          barcode: String(snap.barcode || ''),
          note: '',
          batch: Boolean(snap.batch ?? true),
          trackingMode:
            snap.trackingMode === 'both' ||
            snap.trackingMode === 'lot' ||
            snap.trackingMode === 'expiry' ||
            snap.trackingMode === 'none'
              ? snap.trackingMode
              : 'global',
        },
      };
    case 'customer': {
      const accountType = resolveAccountType(snap);
      const allowedMoneyMoves = resolveAllowedMoneyMoves(snap);
      return {
        collection: 'customers',
        doc: {
          id: safeOriginalId,
          name: String(snap.name || record.label || 'Account'),
          phone: String(snap.phone || ''),
          address: String(snap.address || ''),
          openingBalance: 0,
          isProvider: deriveLegacyIsProvider(accountType),
          accountType,
          allowedMoneyMoves,
          note: '',
        },
      };
    }
    case 'account':
      return {
        collection: 'accounts',
        doc: {
          id: safeOriginalId,
          name: String(snap.name || record.label || 'Account'),
          type: snap.type === 'bank' ? 'bank' : snap.type === 'cheques' ? 'cheques' : 'cashbox',
          branchId:
            snap.branchId && db.branches.some((b) => b.id === snap.branchId)
              ? String(snap.branchId)
              : null,
          opening: 0,
          note: '',
        },
      };
    case 'branch':
      return {
        collection: 'branches',
        doc: {
          id: safeOriginalId,
          code: String(snap.code || record.docNo || 'BR'),
          name: String(snap.name || record.label || 'Branch'),
          address: String(snap.address || ''),
          isMain: false,
        },
      };
    case 'user':
      return {
        collection: 'users',
        doc: {
          id: safeOriginalId,
          name: String(snap.name || record.label || 'Employee'),
          username: String(snap.username || record.docNo || 'user'),
          pass: '',
          role: 'user',
          branchIds: [],
          active: false,
          deleted: false,
          perms: {},
        },
      };
  }
}

export function isHuskRecord(entityType: DeletedEntityType, doc: unknown): boolean {
  if (!doc || typeof doc !== 'object') return false;
  const raw = doc as Record<string, unknown>;
  switch (entityType) {
    case 'invoice':
      return (Array.isArray(raw.lines) ? raw.lines.length : 0) === 0 && r2(Number(raw.total) || 0) === 0;
    case 'delivery':
      return (Array.isArray(raw.lines) ? raw.lines.length : 0) === 0;
    case 'returnSlip':
      return (Array.isArray(raw.lines) ? raw.lines.length : 0) === 0;
    case 'creditNote':
      return (Array.isArray(raw.lines) ? raw.lines.length : 0) === 0 && r2(Number(raw.total) || 0) === 0;
    case 'intake':
      return (Array.isArray(raw.lines) ? raw.lines.length : 0) === 0 && r2(Number(raw.total) || 0) === 0;
    case 'serviceReceipt':
      return (Array.isArray(raw.lines) ? raw.lines.length : 0) === 0 && r2(Number(raw.total) || 0) === 0;
    case 'arrival':
      return (Array.isArray(raw.lines) ? raw.lines.length : 0) === 0;
    case 'payment':
      return (
        r2(Number(raw.amount) || 0) === 0 &&
        r2(Number(raw.disc) || 0) === 0 &&
        (Array.isArray(raw.allocs) ? raw.allocs.length : 0) === 0
      );
    case 'check':
      return (
        r2(Number(raw.amount) || 0) === 0 &&
        (Array.isArray(raw.payouts) ? raw.payouts.length : 0) === 0
      );
    case 'barter':
      return (
        (Array.isArray(raw.giveLines) ? raw.giveLines.length : 0) === 0 &&
        (Array.isArray(raw.recvLines) ? raw.recvLines.length : 0) === 0 &&
        r2(Number(raw.loss) || 0) === 0
      );
    case 'expense':
      return r2(Number(raw.amount) || 0) === 0;
    default:
      return false;
  }
}

export function buildInvoiceDeleteArchive(
  inv: Invoice,
  invDels: Delivery[],
  db: DatabaseSchema,
  deletedBy: string
): DeletedRecord[] {
  if (db.settings?.directSaleMode === true) {
    return [buildDeletedRecord('invoice', inv, db, deletedBy)];
  }
  return [
    buildDeletedRecord('invoice', inv, db, deletedBy),
    ...invDels.map((d) =>
      buildDeletedRecord('delivery', d, db, deletedBy, `Cascade-removed with deleted invoice ${inv.no}`)
    ),
  ];
}

