import type {
  Branch,
  DatabaseSchema,
  Expense,
  MoneyAccount,
  Settings,
  User,
} from '../types';
import { EXPENSE_CATS } from '../data/constants';
import { r2 } from './formatters';
import { resolveBaseCurrency } from './currency';
import { serviceReceiptTotal } from './calculations';

export interface ExpenseFilterOptions {
  branchId?: string;
  allowedBranchIds?: string[] | null;
  category?: string;
  from?: string;
  to?: string;
  search?: string;
  includeUnlinkedServiceReceipts?: boolean;
}

export interface ExpenseReportEntry {
  key: string;
  id: string;
  source: 'expense' | 'service';
  no: string;
  date: string;
  branchId: string;
  branchName: string;
  category: string;
  accountId: string | null;
  accountName: string;
  amount: number;
  note: string;
  rawExpense?: Expense;
}

export interface ExpenseBranchSummary {
  branchId: string;
  branchName: string;
  entryCount: number;
  totalAmount: number;
}

export interface ExpenseCategorySummary {
  category: string;
  entryCount: number;
  totalAmount: number;
}

export interface ExpenseReportResult {
  entries: ExpenseReportEntry[];
  summary: {
    totalAmount: number;
    directExpensesTotal: number;
    serviceOpexTotal: number;
    entryCount: number;
    topCategory: string | null;
    topCategoryAmount: number;
    byBranch: ExpenseBranchSummary[];
    byCategory: ExpenseCategorySummary[];
  };
}

/**
 * Resolve configurable expense categories from global settings, falling back to EXPENSE_CATS.
 */
export function resolveExpenseCategories(
  settings?: Pick<Settings, 'expenseCategories'> | null
): string[] {
  const configured = Array.isArray(settings?.expenseCategories)
    ? settings!.expenseCategories
        .map((c) => String(c || '').trim())
        .filter((c) => c.length > 0)
    : [];
  const base = configured.length > 0 ? configured : EXPENSE_CATS;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const c of base) {
    if (!seen.has(c)) {
      seen.add(c);
      out.push(c);
    }
  }
  return out;
}

/**
 * Resolve the owning branch ID for an expense record, falling back to its account's branch or main branch.
 */
export function resolveExpenseBranchId(
  expense: Pick<Expense, 'branchId' | 'accountId'>,
  accounts: Pick<MoneyAccount, 'id' | 'branchId'>[],
  branches: Pick<Branch, 'id' | 'isMain'>[],
  fallbackBranchId = 'b1'
): string {
  const validBranchSet = new Set((branches || []).map((b) => b.id));
  const explicit = (expense.branchId || '').trim();
  if (explicit && (validBranchSet.size === 0 || validBranchSet.has(explicit))) {
    return explicit;
  }
  const acc = (accounts || []).find((a) => a.id === expense.accountId);
  if (acc?.branchId && (validBranchSet.size === 0 || validBranchSet.has(acc.branchId))) {
    return acc.branchId;
  }
  const main = (branches || []).find((b) => b.isMain) || (branches || [])[0];
  return main?.id || fallbackBranchId;
}

/**
 * Return cashbox/bank accounts an active user is allowed to pay expenses from.
 * Non-admin users are scoped to accounts in their assigned branches.
 */
export function getAccessibleExpenseAccounts(
  accounts: MoneyAccount[],
  user: User | null | undefined,
  preferredBranchId?: string,
  includeAccountId?: string
): MoneyAccount[] {
  if (!user) return [];
  const isAdmin = user.role === 'admin';
  const branchSet = new Set(user.branchIds || []);
  const filtered = (accounts || []).filter((a) => {
    if (a.type === 'cheques' && a.id !== includeAccountId) return false;
    if (isAdmin) return true;
    if (a.id === includeAccountId) return true;
    return !!a.branchId && branchSet.has(a.branchId);
  });

  if (!preferredBranchId) return filtered;

  // Sort accounts belonging to the selected branch first, then shared/HQ accounts, then others
  return filtered.slice().sort((a, b) => {
    const score = (acc: MoneyAccount) =>
      acc.branchId === preferredBranchId ? 0 : acc.branchId == null ? 1 : 2;
    return score(a) - score(b);
  });
}

/**
 * Build filtered, branch-scoped expense entries and branch/category summaries.
 */
export function computeExpensesReport(
  db: Pick<
    DatabaseSchema,
    'expenses' | 'serviceReceipts' | 'intakes' | 'accounts' | 'branches' | 'customers' | 'settings'
  >,
  options: ExpenseFilterOptions = {}
): ExpenseReportResult {
  const branchId = options.branchId && options.branchId !== '0' ? options.branchId : '';
  const allowedSet =
    Array.isArray(options.allowedBranchIds) ? new Set(options.allowedBranchIds) : null;
  const categoryFilter = (options.category || '').trim();
  const from = options.from || '';
  const to = options.to || '';
  const q = (options.search || '').trim().toLowerCase();
  const includeService = options.includeUnlinkedServiceReceipts === true;

  const accounts = db.accounts || [];
  const branches = db.branches || [];
  const branchMap = new Map(branches.map((b) => [b.id, b.name || '—']));
  const accountMap = new Map(accounts.map((a) => [a.id, a.name || '—']));
  const customerMap = new Map((db.customers || []).map((c) => [c.id, c.name || '—']));

  const entries: ExpenseReportEntry[] = [];

  for (const exp of db.expenses || []) {
    if (from && (exp.date || '') < from) continue;
    if (to && (exp.date || '') > to) continue;

    const resolvedBranchId = resolveExpenseBranchId(exp, accounts, branches);
    if (allowedSet && !allowedSet.has(resolvedBranchId)) continue;
    if (branchId && resolvedBranchId !== branchId) continue;

    const cat = (exp.category || 'Other').trim() || 'Other';
    if (categoryFilter && cat !== categoryFilter) continue;

    const bName = branchMap.get(resolvedBranchId) || '—';
    const aName = accountMap.get(exp.accountId) || '—';
    const note = exp.note || '';

    if (
      q &&
      !`${exp.no || ''} ${cat} ${aName} ${bName} ${note}`.toLowerCase().includes(q)
    ) {
      continue;
    }

    entries.push({
      key: `exp-${exp.id}`,
      id: exp.id,
      source: 'expense',
      no: exp.no,
      date: exp.date,
      branchId: resolvedBranchId,
      branchName: bName,
      category: cat,
      accountId: exp.accountId,
      accountName: aName,
      amount: r2(+exp.amount || 0),
      note,
      rawExpense: exp,
    });
  }

  if (includeService) {
    const baseCurrency = resolveBaseCurrency(db);
    const existingIntakeIds = new Set((db.intakes || []).map((i) => i.id));
    for (const sr of db.serviceReceipts || []) {
      const hasLinked = (sr.intakeIds || []).some((iid) => existingIntakeIds.has(iid));
      if (hasLinked) continue;
      if (from && (sr.date || '') < from) continue;
      if (to && (sr.date || '') > to) continue;

      const resolvedBranchId = sr.branchId || branches[0]?.id || 'b1';
      if (allowedSet && !allowedSet.has(resolvedBranchId)) continue;
      if (branchId && resolvedBranchId !== branchId) continue;

      const cat = 'Service Bills (Unlinked)';
      if (categoryFilter && cat !== categoryFilter) continue;

      const bName = branchMap.get(resolvedBranchId) || '—';
      const provName = customerMap.get(sr.providerId) || 'Service Provider';
      const lineDesc = (sr.lines || [])
        .map((l) => l.description)
        .filter(Boolean)
        .join(', ');
      const note = [sr.note, lineDesc].filter(Boolean).join(' · ');

      if (
        q &&
        !`${sr.no || ''} ${cat} ${provName} ${bName} ${note}`.toLowerCase().includes(q)
      ) {
        continue;
      }

      entries.push({
        key: `srv-${sr.id}`,
        id: sr.id,
        source: 'service',
        no: sr.no,
        date: sr.date,
        branchId: resolvedBranchId,
        branchName: bName,
        category: cat,
        accountId: null,
        accountName: provName,
        amount: serviceReceiptTotal(sr, baseCurrency),
        note,
      });
    }
  }

  entries.sort(
    (a, b) =>
      (b.date || '').localeCompare(a.date || '') ||
      (b.no || '').localeCompare(a.no || '') ||
      a.key.localeCompare(b.key)
  );

  let directExpensesTotal = 0;
  let serviceOpexTotal = 0;
  const branchAgg = new Map<string, ExpenseBranchSummary>();
  const catAgg = new Map<string, ExpenseCategorySummary>();

  for (const e of entries) {
    if (e.source === 'expense') {
      directExpensesTotal = r2(directExpensesTotal + e.amount);
    } else {
      serviceOpexTotal = r2(serviceOpexTotal + e.amount);
    }

    const bBucket = branchAgg.get(e.branchId) || {
      branchId: e.branchId,
      branchName: e.branchName,
      entryCount: 0,
      totalAmount: 0,
    };
    bBucket.entryCount += 1;
    bBucket.totalAmount = r2(bBucket.totalAmount + e.amount);
    branchAgg.set(e.branchId, bBucket);

    const cBucket = catAgg.get(e.category) || {
      category: e.category,
      entryCount: 0,
      totalAmount: 0,
    };
    cBucket.entryCount += 1;
    cBucket.totalAmount = r2(cBucket.totalAmount + e.amount);
    catAgg.set(e.category, cBucket);
  }

  const byBranch = Array.from(branchAgg.values()).sort(
    (a, b) => b.totalAmount - a.totalAmount || a.branchName.localeCompare(b.branchName)
  );
  const byCategory = Array.from(catAgg.values()).sort(
    (a, b) => b.totalAmount - a.totalAmount || a.category.localeCompare(b.category)
  );

  return {
    entries,
    summary: {
      totalAmount: r2(directExpensesTotal + serviceOpexTotal),
      directExpensesTotal,
      serviceOpexTotal,
      entryCount: entries.length,
      topCategory: byCategory[0]?.category || null,
      topCategoryAmount: byCategory[0]?.totalAmount || 0,
      byBranch,
      byCategory,
    },
  };
}

/**
 * Compute operating expenses grouped by category for Accounting Income Statement breakdown.
 */
export function computeOpexByCategory(
  db: Pick<
    DatabaseSchema,
    'expenses' | 'serviceReceipts' | 'intakes' | 'accounts' | 'branches' | 'customers' | 'settings'
  >,
  from?: string,
  end?: string,
  branchId?: string
): ExpenseCategorySummary[] {
  return computeExpensesReport(db, {
    from,
    to: end,
    branchId,
    includeUnlinkedServiceReceipts: true,
  }).summary.byCategory;
}

export const EXPENSE_PIE_COLORS: readonly string[] = [
  '#2563eb', // blue-600
  '#e11d48', // rose-600
  '#d97706', // amber-600
  '#059669', // emerald-600
  '#7c3aed', // violet-600
  '#0891b2', // cyan-600
  '#db2777', // pink-600
  '#65a30d', // lime-600
  '#4f46e5', // indigo-600
  '#64748b', // slate-500
];

export interface ExpensePieSlice {
  category: string;
  amount: number;
  percentage: number;
  displayPercent: string;
  color: string;
  startAngle: number;
  endAngle: number;
  pathData: string;
}

/**
 * Convert category totals into SVG pie slices and display percentages.
 */
export function computeExpensePieSlices(
  byCategory: ExpenseCategorySummary[],
  totalAmount?: number
): ExpensePieSlice[] {
  const positive = (byCategory || []).filter((c) => (+c.totalAmount || 0) > 0.0001);
  if (positive.length === 0) return [];

  const summed = positive.reduce((acc, c) => acc + (+c.totalAmount || 0), 0);
  const total = totalAmount && totalAmount > 0 ? totalAmount : summed;
  if (total <= 0) return [];

  const cx = 50;
  const cy = 50;
  const r = 46;
  let currentAngle = -90;

  return positive.map((c, idx) => {
    const amount = r2(+c.totalAmount || 0);
    const rawPct = (amount / total) * 100;
    const roundedPct = Math.round(rawPct * 10) / 10;
    const displayPercent =
      Math.abs(roundedPct - Math.round(roundedPct)) < 0.05
        ? `${Math.round(roundedPct)}%`
        : `${roundedPct.toFixed(1)}%`;

    const sweep = (amount / summed) * 360;
    const startAngle = currentAngle;
    const endAngle = currentAngle + sweep;
    currentAngle = endAngle;

    let pathData = '';
    if (positive.length > 1 && sweep < 359.999) {
      const startRad = (startAngle * Math.PI) / 180;
      const endRad = (endAngle * Math.PI) / 180;
      const x1 = +(cx + r * Math.cos(startRad)).toFixed(3);
      const y1 = +(cy + r * Math.sin(startRad)).toFixed(3);
      const x2 = +(cx + r * Math.cos(endRad)).toFixed(3);
      const y2 = +(cy + r * Math.sin(endRad)).toFixed(3);
      const largeArc = sweep > 180 ? 1 : 0;
      pathData = `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2} Z`;
    }

    return {
      category: c.category,
      amount,
      percentage: roundedPct,
      displayPercent,
      color: EXPENSE_PIE_COLORS[idx % EXPENSE_PIE_COLORS.length],
      startAngle,
      endAngle,
      pathData,
    };
  });
}

