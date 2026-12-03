import React, { useState } from 'react';
import { useIMS } from '../../context/IMSContext';
import { AutoCompleteBox } from '../common/AutoCompleteBox';
import { fmt, fmtDate, fmtDateTime, r2, diffDays, addDays, todayStr } from '../../utils/formatters';
import { custBalance, lineNet } from '../../utils/calculations';
import { exportCSV } from '../../utils/exportImport';
import { getGlobalTrackFlags } from '../../utils/tracking';
import { computeItemCostProfitRows } from '../../utils/landedCost';
import {
  computeInvoiceDiscountReport,
  type DiscountScopeFilter,
} from '../../utils/discountReport';
import {
  computeExpensesReport,
  resolveExpenseCategories,
} from '../../utils/expenses';
import { ExpenseCategoryPieCard } from '../common/ExpenseCategoryPieCard';
import { Modal } from '../common/Modal';
import {
  DELETED_ENTITY_META,
  DELETED_ENTITY_TYPES,
  canRestoreHusk,
  type HuskRestoreOverrides,
} from '../../utils/deletedRecords';
import type { DeletedEntityType, DeletedRecord } from '../../types';
import { Archive, AlertTriangle, CheckCircle2, Download, RotateCcw } from 'lucide-react';

export const ReportsView: React.FC = () => {
  const {
    db,
    sessionUser,
    stockOf,
    t,
    canAccess,
    canViewReport,
    canRestoreDeleted,
    restoreDeletedHusk,
    canViewCost,
    canViewCompanyWorth,
    maskCost,
  } = useIMS();
  const canSales = canAccess('sales');
  const canPur = canAccess('purchasing');
  const canInv = canAccess('inventory');
  const canDisposals = canAccess('disposals');
  const canBarter = canAccess('barter');
  const canExpenses = canAccess('expenses') || canAccess('money') || canAccess('reports');
  const isDirectSale = db.settings.directSaleMode === true;
  const { trackLot, trackExpiry } = getGlobalTrackFlags(db.settings);
  const today = todayStr();
  const [reportKind, setReportKind] = useState<
    | 'aging'
    | 'discounts'
    | 'expenses'
    | 'valuation'
    | 'cost_profit'
    | 'itemcard'
    | 'movement'
    | 'loss'
    | 'audit'
    | 'deleted'
  >('aging');

  // Deleted Records state
  const [delSearch, setDelSearch] = useState('');
  const [delType, setDelType] = useState<'all' | DeletedEntityType>('all');
  const [delBranch, setDelBranch] = useState<string>('0');
  const [delStatus, setDelStatus] = useState<'all' | 'pending' | 'restored'>('all');
  const [delRange, setDelRange] = useState({ from: '', to: '' });
  const [restoreTarget, setRestoreTarget] = useState<DeletedRecord | null>(null);
  const [restoreOverrides, setRestoreOverrides] = useState<HuskRestoreOverrides>({});

  // A/R Aging state
  const [agingSearch, setAgingSearch] = useState('');
  const [agingSortAsc, setAgingSortAsc] = useState(false);
  const agingBucketKeys = ['0-30', '31-60', '61-90', '90+'];

  // Discounts Report state
  const [discScope, setDiscScope] = useState<DiscountScopeFilter>('all');
  const [discSearch, setDiscSearch] = useState('');
  const [discRange, setDiscRange] = useState({ from: addDays(today, -365), to: today });
  const [discBranch, setDiscBranch] = useState<string>('0');
  const [discViewMode, setDiscViewMode] = useState<'entries' | 'customers'>('entries');

  // Expenses Report state
  const [expSearch, setExpSearch] = useState('');
  const [expBranch, setExpBranch] = useState<string>('0');
  const [expCategory, setExpCategory] = useState<string>('');
  const [expRange, setExpRange] = useState({ from: addDays(today, -365), to: today });
  const [expIncludeService, setExpIncludeService] = useState<boolean>(false);
  const [expViewMode, setExpViewMode] = useState<'entries' | 'category' | 'branch'>('entries');

  // Valuation state
  const [valBranch, setValBranch] = useState<string>('0');

  // Item Cost & Profit state
  const [cpBranch, setCpBranch] = useState<string>('0');
  const [cpSearch, setCpSearch] = useState<string>('');

  // Item Card state
  const [cardItemId, setCardItemId] = useState<string>('');
  const [cardRange, setCardRange] = useState({ from: addDays(today, -90), until: today });
  const [cardBranch, setCardBranch] = useState<string>('0');

  // Movement velocity state
  const [range, setRange] = useState({ from: addDays(today, -30), end: today });

  const itemName = (id: string) => (db.items.find((i) => i.id === id) || {}).name || '—';
  const branchName = (id: string) => (db.branches.find((b) => b.id === id) || {}).name || '—';
  const customerName = (id: string) => (db.customers.find((c) => c.id === id) || {}).name || '—';

  // 1. Aging calculations
  const agingRows = db.customers
    .map((c) => {
      const balance = custBalance(db, c);
      const open = db.invoices.filter((s) => s.customerId === c.id);
      if (balance <= 0.005 || !open.length) return null;
      const pays = db.payments.filter((p) => p.customerId === c.id && p.dir !== 'out');
      const lastPay = pays.length ? pays.map((p) => p.date).sort().pop() : null;
      const days = lastPay ? diffDays(today, lastPay) : null;
      const docAge = Math.max(...open.map((s) => diffDays(today, s.date || today)));
      const label = docAge <= 30 ? '0-30' : docAge <= 60 ? '31-60' : docAge <= 90 ? '61-90' : '90+';
      return { id: c.id, name: c.name, balance: r2(balance), count: open.length, lastPay, days, docAge, label };
    })
    .filter(Boolean) as any[];

  const filteredAging = agingRows
    .filter((r) => !agingSearch || r.name.toLowerCase().includes(agingSearch.trim().toLowerCase()))
    .sort((a, b) => (agingSortAsc ? a.docAge - b.docAge : b.docAge - a.docAge));

  const agingSum = (bk: string) =>
    r2(filteredAging.filter((r) => r.label === bk).reduce((a, r) => a + r.balance, 0));

  const agingRowClass = (label: string) =>
    ({
      '0-30': 'bg-emerald-100 text-emerald-700',
      '31-60': 'bg-amber-100 text-amber-700',
      '61-90': 'bg-orange-100 text-orange-700',
      '90+': 'bg-rose-100 text-rose-700',
    }[label] || 'bg-slate-100 text-slate-600');

  // 2. Valuation rows
  const valuationRows = db.stocks.filter(
    (s) => s.qty > 0.005 && (valBranch === '0' || s.branchId === valBranch)
  );

  const expiryChip = (expiry?: string) => {
    if (!expiry) return 'bg-slate-100 text-slate-600';
    const dd = diffDays(expiry, today);
    if (dd < 0) return 'bg-rose-100 text-rose-700';
    if (dd <= (+db.settings.expiryWarnDays || 30)) return 'bg-amber-100 text-amber-700';
    return 'bg-emerald-100 text-emerald-700';
  };

  const expiryLabel = (expiry?: string) => {
    if (!expiry) return 'no expiry';
    const dd = diffDays(expiry, today);
    if (dd < 0) return 'expired';
    if (dd <= (+db.settings.expiryWarnDays || 30)) return `${dd}d left`;
    return 'fresh';
  };

  // 3. Item card movement audit trail
  const allItemMoves = (itemId: string, bId: string) => {
    const mv: any[] = [];
    const bFilter = bId !== '0';

    if (canPur) {
      db.arrivals.forEach((a) => {
        const rc = db.intakes.find((x) => x.id === a.intakeId) || { providerId: '', no: '' };
        if (bFilter && a.branchId !== bId) return;
        a.lines.forEach((l) => {
          if (l.itemId !== itemId) return;
          mv.push({
            date: a.date,
            type: 'arrival',
            cls: 'bg-emerald-100 text-emerald-700',
            no: a.no,
            party: customerName(rc.providerId),
            note: `for ${rc.no || '—'}`,
            qty: r2(l.qty),
            delta: r2(l.qty),
          });
        });
      });
    }

    if (canSales) {
      db.deliveries.forEach((x) => {
        if (bFilter && x.branchId !== bId) return;
        const inv = x.invoiceId ? db.invoices.find((i) => i.id === x.invoiceId) : null;
        x.lines.forEach((l) => {
          if (l.itemId !== itemId) return;
          mv.push({
            date: x.date,
            type: isDirectSale && inv ? 'sale' : 'delivery',
            cls: 'bg-blue-100 text-blue-700',
            no: isDirectSale && inv ? inv.no : x.no,
            party: customerName(x.customerId),
            note: isDirectSale && inv ? inv.note || 'direct sale' : `invoice ${inv?.no || '—'}`,
            qty: r2(l.qty),
            delta: -r2(l.qty),
          });
        });
      });

      db.returnSlips.forEach((x) => {
        if (bFilter && x.branchId !== bId) return;
        x.lines.forEach((l) => {
          if (l.itemId !== itemId) return;
          mv.push({
            date: x.date,
            type: 'return',
            cls: 'bg-indigo-100 text-indigo-700',
            no: x.no,
            party: customerName(x.customerId),
            note: x.note || 'items returned',
            qty: r2(l.qty),
            delta: r2(l.qty),
          });
        });
      });
    }

    db.adjusts.forEach((a) => {
      if (a.itemId !== itemId) return;
      if (bFilter && a.branchId !== bId) return;
      mv.push({
        date: a.date,
        type: 'adjust',
        cls: 'bg-slate-200 text-slate-700',
        no: '—',
        party: a.user || '',
        note: a.reason || '',
        qty: r2(a.qty),
        delta: r2(a.qty),
      });
    });

    mv.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    return mv;
  };

  const cardOpening = (() => {
    if (!cardItemId || !cardRange.from) return 0;
    let mv = allItemMoves(cardItemId, cardBranch);
    if (cardRange.from) mv = mv.filter((m) => (m.date || '') < cardRange.from);
    return r2(mv.reduce((a, m) => a + m.delta, 0));
  })();

  const itemCardRows = (() => {
    if (!cardItemId) return [];
    let mv = allItemMoves(cardItemId, cardBranch);
    if (cardRange.from) mv = mv.filter((m) => (m.date || '') >= cardRange.from);
    if (cardRange.until) mv = mv.filter((m) => (m.date || '') <= cardRange.until);
    let run = cardOpening;
    return mv.map((m, i) => {
      run = r2(run + m.delta);
      return { key: `${m.type}-${i}`, ...m, run };
    });
  })();

  // 4. Movement Velocity
  const fromDate = range.from || '0000-01-01';
  const toDate = range.end || '9999-12-31';
  const daysDiff = Math.max(1, (fromDate <= toDate ? diffDays(toDate, fromDate) : 0) + 1);
  const inRange = (d: string) => d && d >= fromDate && d <= toDate;

  const movementRows = db.items
    .map((it) => {
      const sold = r2(
        db.invoices
          .filter((s) => inRange(s.date))
          .reduce(
            (a, s) =>
              a + s.lines.filter((l) => l.itemId === it.id).reduce((x, l) => x + (+l.qty || 0), 0),
            0
          )
      );
      const delivered = r2(
        db.deliveries
          .filter((x) => inRange(x.date))
          .reduce(
            (a, x) =>
              a + x.lines.filter((l) => l.itemId === it.id).reduce((y, l) => y + (+l.qty || 0), 0),
            0
          )
      );
      const revenue = r2(
        db.invoices
          .filter((s) => inRange(s.date))
          .reduce(
            (a, s) =>
              a +
              s.lines
                .filter((l) => l.itemId === it.id)
                .reduce((x, l) => x + lineNet(l), 0),
            0
          )
      );
      const purchased = r2(
        db.intakes
          .filter((p) => inRange(p.date))
          .reduce(
            (a, p) =>
              a + p.lines.filter((l) => l.itemId === it.id).reduce((x, l) => x + (+l.qty || 0), 0),
            0
          )
      );
      const endStock = stockOf(it.id, null);
      const outQty = isDirectSale ? sold : delivered;
      const velocity = r2(outQty / daysDiff);
      const cls = outQty <= 0.005 ? 'dead' : velocity >= 1 ? 'fast' : 'slow';
      return { id: it.id, name: it.name, sku: it.sku, sold, delivered, outQty, revenue, purchased, endStock, velocity, cls };
    })
    .sort((a, b) => b.outQty - a.outQty);

  // 5. Loss Report
  const lossRows: any[] = [];
  if (canDisposals) {
    db.disposals
      .filter((d) => d.status === 'approved')
      .forEach((d) => {
        lossRows.push({
          key: `d-${d.id}`,
          date: d.date,
          source: 'Disposal',
          no: d.no,
          branchId: d.branchId,
          reason: d.lines.map((l) => l.reason).join(', '),
          loss: r2(d.lines.reduce((a, l) => a + r2((+l.qty || 0) * (+l.cost || 0)), 0)),
        });
      });
  }

  if (canBarter) {
    db.barters.forEach((b) => {
      if ((b.loss || 0) > 0.005) {
        lossRows.push({
          key: `b-${b.id}`,
          date: b.date,
          source: 'Barter',
          no: b.no,
          branchId: b.branchId,
          reason: `Exchange loss   gave ${fmt(b.giveValue)}, received ${fmt(b.recvValue)}`,
          loss: r2(b.loss),
        });
      }
    });
  }
  lossRows.sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  const itemAcRows = db.items.map((i) => ({
    id: i.id,
    label: i.name,
    sub: i.sku || '',
    code: i.barcode || i.sku || '',
  }));

  // 2b. Item Cost & Profit rows
  const costProfitRows = computeItemCostProfitRows(db, cpBranch).filter((r) => {
    const q = cpSearch.trim().toLowerCase();
    if (!q) return true;
    return `${r.name} ${r.sku} ${r.company} ${r.group}`.toLowerCase().includes(q);
  });
  const cpTotals = {
    stockValue: r2(costProfitRows.reduce((s, r) => s + r.stockCostValue, 0)),
    potentialRevenue: r2(costProfitRows.reduce((s, r) => s + r.potentialRevenue, 0)),
    potentialProfit: r2(costProfitRows.reduce((s, r) => s + r.potentialProfit, 0)),
  };

  const allowedBranchIds =
    sessionUser && sessionUser.role !== 'admin' ? sessionUser.branchIds || [] : null;
  const accessibleBranches = allowedBranchIds
    ? db.branches.filter((b) => allowedBranchIds.includes(b.id))
    : db.branches;

  const discountReport = computeInvoiceDiscountReport(db, {
    scope: discScope,
    from: discRange.from,
    to: discRange.to,
    branchId: discBranch,
    allowedBranchIds,
    search: discSearch,
  });

  const expenseReport = computeExpensesReport(db, {
    branchId: expBranch,
    allowedBranchIds,
    category: expCategory,
    from: expRange.from,
    to: expRange.to,
    search: expSearch,
    includeUnlinkedServiceReceipts: expIncludeService,
  });

  const expenseCategoriesList = (() => {
    const base = resolveExpenseCategories(db.settings);
    const set = new Set(base);
    (db.expenses || []).forEach((e) => {
      const c = (e.category || '').trim();
      if (c) set.add(c);
    });
    if (expIncludeService) set.add('Service Bills (Unlinked)');
    return Array.from(set);
  })();

  const toLocalYmd = (ts: number) => {
    const d = new Date(ts);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const scopedDeletedRecords = (db.deletedRecords || [])
    .slice()
    .sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0))
    .filter((r) => {
      if (!sessionUser) return false;
      if (sessionUser.role === 'admin') return true;
      if (r.entityType === 'branch' || r.entityType === 'user') return false;
      if (r.branchId === null) return true;
      return (sessionUser.branchIds || []).includes(r.branchId);
    });

  const filteredDeletedRecords = scopedDeletedRecords.filter((r) => {
    if (delType !== 'all' && r.entityType !== delType) return false;
    if (delBranch === '__global__' && r.branchId !== null) return false;
    if (delBranch !== '0' && delBranch !== '__global__' && r.branchId !== delBranch) return false;
    if (delStatus === 'pending' && r.huskRestoredAt) return false;
    if (delStatus === 'restored' && !r.huskRestoredAt) return false;
    if (delRange.from || delRange.to) {
      const ymd = toLocalYmd(r.deletedAt || 0);
      if (delRange.from && ymd < delRange.from) return false;
      if (delRange.to && ymd > delRange.to) return false;
    }
    const q = delSearch.trim().toLowerCase();
    if (q) {
      const typeLabel = t(DELETED_ENTITY_META[r.entityType]?.label || r.entityType).toLowerCase();
      const bLabel = r.branchId ? branchName(r.branchId).toLowerCase() : t('Company-wide').toLowerCase();
      const hay = `${r.docNo} ${r.label} ${r.summary} ${r.deletedBy} ${typeLabel} ${bLabel}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const deletedPendingCount = filteredDeletedRecords.filter((r) => !r.huskRestoredAt).length;
  const deletedRestoredCount = filteredDeletedRecords.filter((r) => Boolean(r.huskRestoredAt)).length;

  const renderDeletedAmount = (r: DeletedRecord) => {
    if (
      r.entityType === 'delivery' ||
      r.entityType === 'returnSlip' ||
      r.entityType === 'arrival' ||
      r.entityType === 'branch' ||
      r.entityType === 'user'
    ) {
      return '—';
    }
    if (
      r.entityType === 'intake' ||
      r.entityType === 'serviceReceipt' ||
      r.entityType === 'item' ||
      r.entityType === 'barter'
    ) {
      return maskCost(r.amount);
    }
    if (r.entityType === 'account') {
      return canViewCompanyWorth() ? fmt(r.amount) : '***';
    }
    return fmt(r.amount);
  };

  const openRestoreModal = (r: DeletedRecord) => {
    const baseCheck = canRestoreHusk(r, db, sessionUser, {});
    const initialOverrides: HuskRestoreOverrides = {};
    if (baseCheck.missingParents.needsBranch) {
      initialOverrides.branchId = accessibleBranches[0]?.id || db.branches[0]?.id || '';
    }
    if (baseCheck.missingParents.needsCustomer) {
      initialOverrides.customerId = db.customers[0]?.id || '';
    }
    if (baseCheck.missingParents.needsAccount) {
      const cashAcct = db.accounts.find((a) => a.type !== 'cheques');
      initialOverrides.accountId = cashAcct?.id || '';
    }
    setRestoreOverrides(initialOverrides);
    setRestoreTarget(r);
  };

  const restoreBaseCheck = restoreTarget ? canRestoreHusk(restoreTarget, db, sessionUser, {}) : null;
  const restoreLiveCheck = restoreTarget
    ? canRestoreHusk(restoreTarget, db, sessionUser, restoreOverrides)
    : null;

  const allReportTabs = [
    { id: 'aging', label: 'A/R Aging' },
    { id: 'discounts', label: 'Discounts Report' },
    { id: 'expenses', label: 'Expenses Report' },
    { id: 'valuation', label: 'Stock Valuation' },
    { id: 'cost_profit', label: 'Item Cost & Profit' },
    { id: 'itemcard', label: 'Item Card' },
    { id: 'movement', label: 'Item Velocity' },
    { id: 'loss', label: 'Loss Report' },
    { id: 'audit', label: 'Audit Log' },
    { id: 'deleted', label: 'Delete Records' },
  ];

  const reportTabs = allReportTabs.filter((tItem) => {
    if ((tItem.id === 'aging' || tItem.id === 'discounts') && !canSales) return false;
    if (tItem.id === 'expenses' && !canExpenses) return false;
    if (
      (tItem.id === 'valuation' ||
        tItem.id === 'cost_profit' ||
        tItem.id === 'itemcard' ||
        tItem.id === 'movement') &&
      !canInv
    ) {
      return false;
    }
    if (tItem.id === 'loss' && !canDisposals && !canBarter) return false;
    return canViewReport(tItem.id);
  });
  const activeReport = reportTabs.some((tItem) => tItem.id === reportKind)
    ? reportKind
    : (reportTabs[0]?.id as any) || '';

  return (
    <div className="space-y-4">
      {/* Sub Tabs */}
      <div className="flex flex-wrap gap-2">
        {reportTabs.map((tItem) => (
          <button
            key={tItem.id}
            type="button"
            onClick={() => setReportKind(tItem.id as any)}
            className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all cursor-pointer ${
              activeReport === tItem.id
                ? 'bg-blue-600 text-white shadow-md shadow-blue-600/20'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {t(tItem.label)}
          </button>
        ))}
        {reportTabs.length === 0 && (
          <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl text-amber-800 text-xs font-semibold">
            {t('You do not have permission to view any reports. Please contact an administrator.')}
          </div>
        )}
      </div>

      {/* Tab: A/R Aging */}
      {activeReport === 'aging' && (
        <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-4 md:p-6 space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-bold text-base md:text-lg text-slate-900 flex-1">{t('A/R Aging')}</h2>
            <input
              type="text"
              value={agingSearch}
              onChange={(e) => setAgingSearch(e.target.value)}
              placeholder={t('Live search')}
              className="border border-slate-300 rounded-xl px-3 py-1.5 text-xs sm:text-sm w-44 bg-white"
            />
            <button
              type="button"
              onClick={() => setAgingSortAsc(!agingSortAsc)}
              className="text-xs text-slate-600 font-medium hover:text-slate-900 cursor-pointer"
            >
              Sort by days {agingSortAsc ? '↑' : '↓'}
            </button>
            <button
              type="button"
              onClick={() =>
                exportCSV(
                  'ar-aging',
                  filteredAging.map((r) => ({
                    customer: r.name,
                    balanceDue: r.balance,
                    openDocs: r.count,
                    lastPayment: r.lastPay || 'never',
                    daysSinceLastPayment: r.days == null ? '' : r.days,
                    bucket: r.label,
                    oldestDocDays: r.docAge,
                  }))
                )
              }
              className="bg-emerald-600 hover:bg-emerald-700 text-white p-2 rounded-xl text-xs flex items-center justify-center cursor-pointer shadow-md shadow-emerald-500/20"
            >
              <Download className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
            {agingBucketKeys.map((bk) => (
              <div key={bk} className="min-w-0 rounded-xl border border-slate-200 p-3 bg-slate-50/50">
                <div className="text-[11px] uppercase tracking-wider font-semibold text-slate-500 mb-0.5">
                  {bk} days
                </div>
                <div className="text-base sm:text-lg font-bold text-slate-900 tabular-nums break-words">
                  {fmt(agingSum(bk))}
                </div>
              </div>
            ))}
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-sm">
              <thead className="text-[11px] text-slate-500 uppercase bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="text-left px-3 py-2.5">{t('Customer')}</th>
                  <th className="text-center px-3 py-2.5">{t('Total Due')}</th>
                  <th className="text-center px-3 py-2.5">{t('Docs')}</th>
                  <th className="text-left px-3 py-2.5">{t('Last Payment')}</th>
                  <th className="text-center px-3 py-2.5">{t('Days Since')}</th>
                  <th className="text-center px-3 py-2.5">{t('Bucket')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredAging.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2.5 font-medium text-slate-900">{r.name}</td>
                    <td className="text-center py-2.5 font-bold text-rose-600">{fmt(r.balance)}</td>
                    <td className="text-center py-2.5 text-xs text-slate-500">{r.count}</td>
                    <td className="px-3 py-2.5 text-xs text-slate-500">
                      {r.lastPay ? fmtDate(r.lastPay) : 'never'}
                    </td>
                    <td className="text-center py-2.5 text-xs font-semibold">
                      {r.days === null ? '—' : `${r.days}d`}
                    </td>
                    <td className="text-center py-2.5">
                      <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${agingRowClass(r.label)}`}>
                        {r.label}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab: Discounts Report */}
      {activeReport === 'discounts' && (
        <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-4 md:p-6 space-y-4">
          <div className="flex flex-wrap items-center gap-2 md:gap-3">
            <h2 className="font-bold text-base md:text-lg text-slate-900 flex-1 min-w-[160px]">
              {t('Discounts Report')}
            </h2>
            <input
              type="text"
              value={discSearch}
              onChange={(e) => setDiscSearch(e.target.value)}
              placeholder={t('Search invoice / customer / item')}
              className="border border-slate-300 rounded-xl px-3 py-1.5 text-xs sm:text-sm w-full sm:w-48 bg-white"
            />
            <select
              aria-label={t('Discount type filter')}
              value={discScope}
              onChange={(e) => setDiscScope(e.target.value as DiscountScopeFilter)}
              className="border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs sm:text-sm bg-white cursor-pointer"
            >
              <option value="all">{t('All discounts')}</option>
              <option value="item">{t('On-item discount')}</option>
              <option value="invoice">{t('On-invoice discount')}</option>
            </select>
            <select
              aria-label={t('Branch')}
              value={discBranch}
              onChange={(e) => setDiscBranch(e.target.value)}
              className="border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs sm:text-sm bg-white cursor-pointer"
            >
              <option value="0">{t('All branches')}</option>
              {accessibleBranches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <label className="text-xs text-slate-500 flex items-center gap-1">
              {t('From')}{' '}
              <input
                type="date"
                value={discRange.from}
                onChange={(e) => setDiscRange((p) => ({ ...p, from: e.target.value }))}
                className="border border-slate-300 rounded-lg px-2 py-1 text-xs"
              />
            </label>
            <label className="text-xs text-slate-500 flex items-center gap-1">
              {t('To')}{' '}
              <input
                type="date"
                value={discRange.to}
                onChange={(e) => setDiscRange((p) => ({ ...p, to: e.target.value }))}
                className="border border-slate-300 rounded-lg px-2 py-1 text-xs"
              />
            </label>
            <div className="inline-flex rounded-xl border border-slate-200 overflow-hidden bg-slate-50 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setDiscViewMode('entries')}
                className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer ${
                  discViewMode === 'entries'
                    ? 'bg-blue-600 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t('Detailed Entries')}
              </button>
              <button
                type="button"
                onClick={() => setDiscViewMode('customers')}
                className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer ${
                  discViewMode === 'customers'
                    ? 'bg-blue-600 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t('By Customer')}
              </button>
            </div>
            <button
              type="button"
              onClick={() =>
                discViewMode === 'customers'
                  ? exportCSV(
                      'invoice-discounts-by-customer',
                      discountReport.summary.byCustomer.map((c) => ({
                        customer: c.customerName,
                        invoicesCount: c.invoiceCount,
                        onItemDiscount: c.onItemDiscount,
                        onInvoiceDiscount: c.onInvoiceDiscount,
                        totalDiscount: c.totalDiscount,
                      }))
                    )
                  : exportCSV(
                      'invoice-discounts',
                      discountReport.entries.map((r) => ({
                        date: r.date,
                        invoiceNo: r.invoiceNo,
                        customer: r.customerName,
                        branch: r.branchName,
                        discountType: r.kind === 'item' ? 'On-item discount' : 'On-invoice discount',
                        item: r.itemName,
                        qty: r.qty ?? '',
                        baseAmount: r.baseAmount,
                        discountEntered: r.discType === 'pct' ? `${r.discVal}%` : r.discVal,
                        discountGiven: r.discountGiven,
                        netAmount: r.netAmount,
                      }))
                    )
              }
              title="Export CSV"
              className="bg-emerald-600 hover:bg-emerald-700 text-white p-2 rounded-xl text-xs flex items-center justify-center cursor-pointer shadow-md shadow-emerald-500/20"
            >
              <Download className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="min-w-0 rounded-xl border border-slate-200 p-3 bg-rose-50/50">
              <div className="text-[11px] uppercase tracking-wider font-semibold text-rose-700">
                {t('Total Discounts Given')}
              </div>
              <div className="text-base sm:text-lg font-bold text-rose-700 tabular-nums break-words mt-0.5">
                {fmt(discountReport.summary.totalDiscount)}
              </div>
            </div>
            <div className="min-w-0 rounded-xl border border-slate-200 p-3 bg-amber-50/50">
              <div className="text-[11px] uppercase tracking-wider font-semibold text-amber-700">
                {t('On-Item Discounts')}
              </div>
              <div className="text-base sm:text-lg font-bold text-amber-800 tabular-nums break-words mt-0.5">
                {fmt(discountReport.summary.onItemDiscount)}
              </div>
            </div>
            <div className="min-w-0 rounded-xl border border-slate-200 p-3 bg-indigo-50/50">
              <div className="text-[11px] uppercase tracking-wider font-semibold text-indigo-700">
                {t('On-Invoice Discounts')}
              </div>
              <div className="text-base sm:text-lg font-bold text-indigo-800 tabular-nums break-words mt-0.5">
                {fmt(discountReport.summary.onInvoiceDiscount)}
              </div>
            </div>
            <div className="min-w-0 rounded-xl border border-slate-200 p-3 bg-slate-50/70">
              <div className="text-[11px] uppercase tracking-wider font-semibold text-slate-500">
                {t('Discounted Invoices')}
              </div>
              <div className="text-base sm:text-lg font-bold text-slate-900 tabular-nums break-words mt-0.5">
                {discountReport.summary.discountedInvoicesCount}{' '}
                <span className="text-xs font-medium text-slate-500">
                  ({discountReport.summary.discountedCustomersCount} {t('customers')})
                </span>
              </div>
            </div>
          </div>

          {discViewMode === 'entries' ? (
            <>
              {/* Mobile Discount Entries */}
              <div className="md:hidden border border-slate-200 rounded-xl divide-y divide-slate-200 overflow-hidden bg-white">
                {discountReport.entries.map((r) => (
                  <div key={r.key} className="p-3.5 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-xs font-bold text-slate-900">{r.invoiceNo}</span>
                          <span className="text-xs text-slate-500">{fmtDate(r.date)}</span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                              r.kind === 'item'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-indigo-100 text-indigo-800'
                            }`}
                          >
                            {t(r.kind === 'item' ? 'On-Item' : 'On-Invoice')}
                          </span>
                        </div>
                        <div className="font-semibold text-sm text-slate-900 mt-0.5 break-words">
                          {r.customerName}
                        </div>
                        <div className="text-xs text-slate-600 break-words">
                          {r.kind === 'item'
                            ? `${r.itemName}${r.qty !== null ? ` × ${r.qty}` : ''}`
                            : t('Order / Invoice Discount')}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-[10px] uppercase text-slate-400">{t('Discount')}</div>
                        <div className="font-bold text-sm text-rose-600 tabular-nums">
                          {fmt(r.discountGiven)}
                        </div>
                        <div className="text-[10px] text-slate-500 tabular-nums">
                          {r.discType === 'pct' ? `${r.discVal}%` : fmt(r.discVal)}
                        </div>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2 bg-slate-50 rounded-lg px-2.5 py-2 text-xs tabular-nums">
                      <div className="min-w-0">
                        <div className="text-[10px] uppercase text-slate-400">{t('Original Amount')}</div>
                        <div className="font-medium text-slate-700 break-words">{fmt(r.baseAmount)}</div>
                      </div>
                      <div className="min-w-0">
                        <div className="text-[10px] uppercase text-slate-400">{t('Net Amount')}</div>
                        <div className="font-semibold text-slate-900 break-words">{fmt(r.netAmount)}</div>
                      </div>
                    </div>
                  </div>
                ))}
                {discountReport.entries.length === 0 && (
                  <div className="p-8 text-center text-slate-400 text-sm">
                    {t('No discounted invoices found for the selected filters.')}
                  </div>
                )}
              </div>

              {/* Desktop Discount Entries Table */}
              <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-sm">
                  <thead className="text-[11px] text-slate-500 uppercase bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="text-left px-3 py-2.5">{t('Date')}</th>
                      <th className="text-left px-3 py-2.5">{t('Invoice')}</th>
                      <th className="text-left px-3 py-2.5">{t('Customer')}</th>
                      <th className="text-left px-3 py-2.5">{t('Branch')}</th>
                      <th className="text-center px-3 py-2.5">{t('Type')}</th>
                      <th className="text-left px-3 py-2.5">{t('Item')}</th>
                      <th className="text-right px-3 py-2.5">{t('Original Amount')}</th>
                      <th className="text-center px-3 py-2.5">{t('Discount Entered')}</th>
                      <th className="text-right px-3 py-2.5">{t('Discount Given')}</th>
                      <th className="text-right px-3 py-2.5">{t('Net Amount')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {discountReport.entries.map((r) => (
                      <tr key={r.key} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5 text-xs text-slate-500 whitespace-nowrap">
                          {fmtDate(r.date)}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                          {r.invoiceNo}
                        </td>
                        <td className="px-3 py-2.5 font-medium text-slate-900">{r.customerName}</td>
                        <td className="px-3 py-2.5 text-xs text-slate-600">{r.branchName}</td>
                        <td className="px-3 py-2.5 text-center">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap ${
                              r.kind === 'item'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-indigo-100 text-indigo-800'
                            }`}
                          >
                            {t(r.kind === 'item' ? 'On-Item' : 'On-Invoice')}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-xs text-slate-700">
                          {r.kind === 'item' ? (
                            <span>
                              {r.itemName}
                              {r.qty !== null && (
                                <span className="text-slate-400 ml-1">× {r.qty}</span>
                              )}
                            </span>
                          ) : (
                            <span className="italic text-slate-500">{t('Order / Invoice Discount')}</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right text-xs text-slate-600 tabular-nums">
                          {fmt(r.baseAmount)}
                        </td>
                        <td className="px-3 py-2.5 text-center text-xs font-mono text-slate-600 tabular-nums">
                          {r.discType === 'pct' ? `${r.discVal}%` : fmt(r.discVal)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-bold text-rose-600 tabular-nums">
                          {fmt(r.discountGiven)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-semibold text-slate-900 tabular-nums">
                          {fmt(r.netAmount)}
                        </td>
                      </tr>
                    ))}
                    {discountReport.entries.length === 0 && (
                      <tr>
                        <td colSpan={10} className="p-8 text-center text-slate-400 text-sm">
                          {t('No discounted invoices found for the selected filters.')}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <>
              {/* Mobile By-Customer Discount Summary */}
              <div className="md:hidden border border-slate-200 rounded-xl divide-y divide-slate-200 overflow-hidden bg-white">
                {discountReport.summary.byCustomer.map((c) => (
                  <div key={c.customerId} className="p-3.5 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-sm text-slate-900 break-words">
                          {c.customerName}
                        </div>
                        <div className="text-xs text-slate-500">
                          {c.invoiceCount} {t('invoices')}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-[10px] uppercase text-slate-400">
                          {t('Total Discounts Given')}
                        </div>
                        <div className="font-bold text-sm text-rose-600 tabular-nums">
                          {fmt(c.totalDiscount)}
                        </div>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2 bg-slate-50 rounded-lg px-2.5 py-2 text-xs tabular-nums">
                      <div className="min-w-0">
                        <div className="text-[10px] uppercase text-slate-400">
                          {t('On-Item Discounts')}
                        </div>
                        <div className="font-semibold text-amber-800 break-words">
                          {fmt(c.onItemDiscount)}
                        </div>
                      </div>
                      <div className="min-w-0">
                        <div className="text-[10px] uppercase text-slate-400">
                          {t('On-Invoice Discounts')}
                        </div>
                        <div className="font-semibold text-indigo-800 break-words">
                          {fmt(c.onInvoiceDiscount)}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
                {discountReport.summary.byCustomer.length === 0 && (
                  <div className="p-8 text-center text-slate-400 text-sm">
                    {t('No discounted invoices found for the selected filters.')}
                  </div>
                )}
              </div>

              {/* Desktop By-Customer Discount Summary Table */}
              <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-sm">
                  <thead className="text-[11px] text-slate-500 uppercase bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="text-left px-3 py-2.5">{t('Customer')}</th>
                      <th className="text-center px-3 py-2.5">{t('Invoices Count')}</th>
                      <th className="text-right px-3 py-2.5">{t('On-Item Discounts')}</th>
                      <th className="text-right px-3 py-2.5">{t('On-Invoice Discounts')}</th>
                      <th className="text-right px-3 py-2.5">{t('Total Discounts Given')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {discountReport.summary.byCustomer.map((c) => (
                      <tr key={c.customerId} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5 font-medium text-slate-900">{c.customerName}</td>
                        <td className="px-3 py-2.5 text-center text-xs text-slate-600 tabular-nums">
                          {c.invoiceCount}
                        </td>
                        <td className="px-3 py-2.5 text-right font-medium text-amber-800 tabular-nums">
                          {fmt(c.onItemDiscount)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-medium text-indigo-800 tabular-nums">
                          {fmt(c.onInvoiceDiscount)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-bold text-rose-600 tabular-nums">
                          {fmt(c.totalDiscount)}
                        </td>
                      </tr>
                    ))}
                    {discountReport.summary.byCustomer.length === 0 && (
                      <tr>
                        <td colSpan={5} className="p-8 text-center text-slate-400 text-sm">
                          {t('No discounted invoices found for the selected filters.')}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* Tab: Stock Valuation */}
      {activeReport === 'valuation' && (
        <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-4 md:p-6 space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-bold text-base md:text-lg text-slate-900 flex-1">
              {t(
                trackLot && trackExpiry
                  ? 'Batch & Expiry Stock Valuation'
                  : trackLot
                  ? 'Batch Stock Valuation'
                  : trackExpiry
                  ? 'Expiry Stock Valuation'
                  : 'Stock Valuation'
              )}
            </h2>
            <select
              value={valBranch}
              onChange={(e) => setValBranch(e.target.value)}
              className="border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs sm:text-sm bg-white cursor-pointer"
            >
              <option value="0">{t('All branches')}</option>
              {db.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() =>
                exportCSV(
                  'stock-valuation',
                  valuationRows.map((s) => {
                    const row: Record<string, any> = {
                      item: itemName(s.itemId),
                      branch: branchName(s.branchId),
                    };
                    if (trackLot) row.batch = s.batchNo;
                    if (trackExpiry) {
                      row.expiry = s.expiry ? fmtDate(s.expiry) : '';
                      row.status = expiryLabel(s.expiry);
                    }
                    row.qty = s.qty;
                    row.unitCost = canViewCost() ? s.cost : '***';
                    row.value = canViewCost() ? r2(s.qty * s.cost) : '***';
                    return row;
                  })
                )
              }
              className="bg-emerald-600 hover:bg-emerald-700 text-white p-2 rounded-xl text-xs flex items-center justify-center cursor-pointer shadow-md shadow-emerald-500/20"
            >
              <Download className="w-4 h-4" />
            </button>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-sm">
              <thead className="text-[11px] text-slate-500 uppercase bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="text-left px-3 py-2.5">{t('Item')}</th>
                  <th className="text-left px-3 py-2.5">{t('Branch')}</th>
                  {trackLot && <th className="text-left px-3 py-2.5">{t('Batch')}</th>}
                  {trackExpiry && <th className="text-left px-3 py-2.5">{t('Expiry')}</th>}
                  {trackExpiry && <th className="text-center px-3 py-2.5">{t('Status')}</th>}
                  <th className="text-center px-3 py-2.5">{t('Qty')}</th>
                  <th className="text-right px-3 py-2.5">{t('Unit Cost')}</th>
                  <th className="text-right px-3 py-2.5">{t('Value')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {valuationRows.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2 font-medium text-slate-800">{itemName(s.itemId)}</td>
                    <td className="px-3 py-2 text-xs text-slate-600">{branchName(s.branchId)}</td>
                    {trackLot && <td className="px-3 py-2 font-mono text-xs">{s.batchNo || '—'}</td>}
                    {trackExpiry && (
                      <td className="px-3 py-2 text-xs text-slate-600 whitespace-nowrap">
                        {s.expiry ? fmtDate(s.expiry) : '—'}
                      </td>
                    )}
                    {trackExpiry && (
                      <td className="px-3 text-center py-2">
                        <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${expiryChip(s.expiry)}`}>
                          {expiryLabel(s.expiry)}
                        </span>
                      </td>
                    )}
                    <td className="px-3 text-center py-2 font-bold text-slate-900 tabular-nums">{s.qty}</td>
                    <td className="px-3 text-right py-2 text-xs text-slate-600 font-mono tabular-nums">
                      {maskCost(s.cost)}
                    </td>
                    <td className="px-3 text-right py-2 font-semibold text-slate-900 font-mono tabular-nums">
                      {canViewCost() ? fmt(r2(s.qty * s.cost)) : '***'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="text-right font-bold text-slate-900">
            {t('Total inventory value')}:{' '}
            {canViewCompanyWorth()
              ? fmt(valuationRows.reduce((a, s) => a + r2(s.qty * s.cost), 0))
              : db.settings.isBranchCompany
              ? t('*** (Managed by Main Branch)')
              : t('*** (Restricted)')}
          </div>
        </div>
      )}

      {/* Tab: Item Cost & Profit */}
      {activeReport === 'cost_profit' && (
        <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-4 md:p-6 space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-bold text-base md:text-lg text-slate-900 flex-1">
              {t('Item Cost & Profit')}
            </h2>
            <input
              type="text"
              value={cpSearch}
              onChange={(e) => setCpSearch(e.target.value)}
              placeholder={t('Search item / SKU')}
              className="border border-slate-300 rounded-xl px-3 py-1.5 text-xs sm:text-sm w-44 bg-white"
            />
            <select
              value={cpBranch}
              onChange={(e) => setCpBranch(e.target.value)}
              className="border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs sm:text-sm bg-white cursor-pointer"
            >
              <option value="0">{t('All branches')}</option>
              {db.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() =>
                exportCSV(
                  'item-cost-profit',
                  costProfitRows.map((r) => ({
                    sku: r.sku,
                    item: r.name,
                    onHandQty: r.onHandQty,
                    layers: r.layerCount,
                    avgLandedCost: canViewCost() ? r.weightedUnitCost : '***',
                    sellPrice: r.sellingPrice,
                    unitProfit: canViewCost() ? r.unitProfit : '***',
                    marginPct: canViewCost() ? `${r.marginPct}%` : '***',
                    stockCostValue: canViewCost() ? r.stockCostValue : '***',
                    potentialProfit: canViewCost() ? r.potentialProfit : '***',
                  }))
                )
              }
              className="bg-emerald-600 hover:bg-emerald-700 text-white p-2 rounded-xl text-xs flex items-center justify-center cursor-pointer shadow-md shadow-emerald-500/20"
            >
              <Download className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="min-w-0 rounded-xl border border-slate-200 p-3 bg-slate-50/70">
              <div className="text-[11px] uppercase tracking-wider font-semibold text-slate-500">
                {t('Inventory Cost Value')}
              </div>
              <div className="text-lg font-bold text-slate-900 tabular-nums break-words mt-0.5">
                {canViewCost() && canViewCompanyWorth() ? fmt(cpTotals.stockValue) : '***'}
              </div>
            </div>
            <div className="min-w-0 rounded-xl border border-slate-200 p-3 bg-blue-50/50">
              <div className="text-[11px] uppercase tracking-wider font-semibold text-blue-700">
                {t('Potential Sales Value')}
              </div>
              <div className="text-lg font-bold text-blue-900 tabular-nums break-words mt-0.5">
                {canViewCompanyWorth() ? fmt(cpTotals.potentialRevenue) : '***'}
              </div>
            </div>
            <div className="min-w-0 rounded-xl border border-slate-200 p-3 bg-emerald-50/50">
              <div className="text-[11px] uppercase tracking-wider font-semibold text-emerald-700">
                {t('Potential Profit')}
              </div>
              <div className="text-lg font-bold text-emerald-700 tabular-nums break-words mt-0.5">
                {canViewCost() && canViewCompanyWorth() ? fmt(cpTotals.potentialProfit) : '***'}
              </div>
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-sm">
              <thead className="text-[11px] text-slate-500 uppercase bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="text-left px-3 py-2.5">{t('Item')}</th>
                  <th className="text-center px-3 py-2.5">{t('On Hand')}</th>
                  <th className="text-right px-3 py-2.5">{t('Avg Landed Cost')}</th>
                  <th className="text-right px-3 py-2.5">{t('Sell Price')}</th>
                  <th className="text-right px-3 py-2.5">{t('Unit Profit')}</th>
                  <th className="text-center px-3 py-2.5">{t('Margin')}</th>
                  <th className="text-right px-3 py-2.5">{t('Cost Value')}</th>
                  <th className="text-right px-3 py-2.5">{t('Potential Profit')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {costProfitRows.map((r) => (
                  <tr key={r.itemId} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2 font-medium text-slate-900">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span>{r.name}</span>
                        {r.sku && (
                          <span className="text-[11px] font-mono text-slate-400">{r.sku}</span>
                        )}
                        {r.layerCount > 1 && (
                          <span className="px-1.5 py-0.5 rounded bg-teal-50 text-teal-700 text-[10px] font-semibold">
                            {r.layerCount} {t('layers')}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2 text-center font-semibold text-slate-900 tabular-nums">
                      {r.onHandQty}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-xs text-slate-700 tabular-nums">
                      {maskCost(r.weightedUnitCost)}
                    </td>
                    <td className="px-3 py-2 text-right font-semibold text-slate-900 tabular-nums">
                      {fmt(r.sellingPrice)}
                    </td>
                    <td
                      className={`px-3 py-2 text-right font-semibold tabular-nums ${
                        canViewCost()
                          ? r.unitProfit >= 0
                            ? 'text-emerald-700'
                            : 'text-rose-600'
                          : 'text-slate-400'
                      }`}
                    >
                      {maskCost(r.unitProfit)}
                    </td>
                    <td className="px-3 py-2 text-center text-xs tabular-nums">
                      {canViewCost() ? (
                        <span
                          className={`px-2 py-0.5 rounded-full font-semibold ${
                            r.marginPct >= 0
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-rose-50 text-rose-700'
                          }`}
                        >
                          {r.marginPct}%
                        </span>
                      ) : (
                        '***'
                      )}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-xs text-slate-800 tabular-nums">
                      {maskCost(r.stockCostValue)}
                    </td>
                    <td
                      className={`px-3 py-2 text-right font-semibold tabular-nums ${
                        canViewCost()
                          ? r.potentialProfit >= 0
                            ? 'text-emerald-700'
                            : 'text-rose-600'
                          : 'text-slate-400'
                      }`}
                    >
                      {maskCost(r.potentialProfit)}
                    </td>
                  </tr>
                ))}
                {costProfitRows.length === 0 && (
                  <tr>
                    <td colSpan={8} className="p-8 text-center text-slate-400 text-sm">
                      {t('No items.')}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab: Item Card */}
      {activeReport === 'itemcard' && (
        <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-4 md:p-6 space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-bold text-base md:text-lg text-slate-900 flex-1">
              {t('Item Card   Movement Audit Trail')}
            </h2>
            <div className="w-56">
              <AutoCompleteBox
                rows={itemAcRows}
                placeholder={t('Search item')}
                onPick={(row) => setCardItemId(row.id)}
              />
            </div>
            <label className="text-xs text-slate-500 flex items-center gap-1">
              {t('From')}{' '}
              <input
                type="date"
                value={cardRange.from}
                onChange={(e) => setCardRange((p) => ({ ...p, from: e.target.value }))}
                className="border border-slate-300 rounded-lg px-2 py-1 text-xs"
              />
            </label>
            <label className="text-xs text-slate-500 flex items-center gap-1">
              {t('Until')}{' '}
              <input
                type="date"
                value={cardRange.until}
                onChange={(e) => setCardRange((p) => ({ ...p, until: e.target.value }))}
                className="border border-slate-300 rounded-lg px-2 py-1 text-xs"
              />
            </label>
            <select
              value={cardBranch}
              onChange={(e) => setCardBranch(e.target.value)}
              className="border border-slate-300 rounded-xl px-2.5 py-1 text-xs bg-white cursor-pointer"
            >
              <option value="0">{t('All branches')}</option>
              {db.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>

          {cardItemId && (
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-sm">
                <thead className="text-[11px] text-slate-500 uppercase bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-3 py-2.5">{t('Date')}</th>
                    <th className="text-left px-3 py-2.5">{t('Doc')}</th>
                    <th className="text-left px-3 py-2.5">{t('Ref')}</th>
                    <th className="text-left px-3 py-2.5">{t('Party')}</th>
                    <th className="text-left px-3 py-2.5">{t('Note')}</th>
                    <th className="text-center px-3 py-2.5">{t('Qty')}</th>
                    <th className="text-center px-3 py-2.5">{t('Stock')}</th>
                    <th className="text-center px-3 py-2.5">{t('Running')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {itemCardRows.map((r) => (
                    <tr key={r.key} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2 text-xs text-slate-500">{fmtDate(r.date)}</td>
                      <td className="px-3 py-2 text-xs">
                        <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${r.cls}`}>
                          {r.type}
                        </span>
                      </td>
                      <td className="px-3 py-2 font-mono text-xs font-semibold text-slate-800">{r.no}</td>
                      <td className="px-3 py-2 text-xs text-slate-700">{r.party}</td>
                      <td className="px-3 py-2 text-xs text-slate-500">{r.note}</td>
                      <td className="text-center py-2 font-medium">
                        {r.qty > 0 ? `+${r.qty}` : r.qty}
                      </td>
                      <td
                        className={`text-center py-2 font-semibold ${
                          r.delta > 0 ? 'text-emerald-600' : r.delta < 0 ? 'text-rose-600' : 'text-slate-400'
                        }`}
                      >
                        {r.delta > 0 ? `+${r.delta}` : r.delta || '—'}
                      </td>
                      <td className="text-center py-2 font-bold text-slate-900">{r.run}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {!cardItemId && (
            <div className="p-8 text-center text-slate-400 text-sm">
              {t('Choose an item to see its full movement history.')}
            </div>
          )}
        </div>
      )}

      {/* Tab: Item Velocity */}
      {activeReport === 'movement' && (
        <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-4 md:p-6 space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-bold text-base md:text-lg text-slate-900 flex-1">
              {t('Item Velocity')}
            </h2>
            <label className="text-xs text-slate-500 flex items-center gap-1">
              {t('From')}{' '}
              <input
                type="date"
                value={range.from}
                onChange={(e) => setRange((p) => ({ ...p, from: e.target.value }))}
                className="border border-slate-300 rounded-lg px-2 py-1 text-xs"
              />
            </label>
            <label className="text-xs text-slate-500 flex items-center gap-1">
              {t('To')}{' '}
              <input
                type="date"
                value={range.end}
                onChange={(e) => setRange((p) => ({ ...p, end: e.target.value }))}
                className="border border-slate-300 rounded-lg px-2 py-1 text-xs"
              />
            </label>
            <button
              type="button"
              onClick={() =>
                exportCSV(
                  'item-velocity',
                  movementRows.map((r) => ({
                    item: r.name,
                    sku: r.sku,
                    ...(canSales
                      ? {
                          invoiced: r.sold,
                          ...(isDirectSale ? {} : { delivered: r.delivered }),
                          revenue: r.revenue,
                        }
                      : {}),
                    ...(canPur ? { bought: r.purchased } : {}),
                    endStock: r.endStock,
                    velocityPerDay: r.velocity,
                    class: r.cls,
                  }))
                )
              }
              className="bg-emerald-600 hover:bg-emerald-700 text-white p-2 rounded-xl text-xs flex items-center justify-center cursor-pointer shadow-md shadow-emerald-500/20"
            >
              <Download className="w-4 h-4" />
            </button>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-sm">
              <thead className="text-[11px] text-slate-500 uppercase bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="text-left px-3 py-2.5">{t('Item')}</th>
                  {canSales && <th className="text-center px-3 py-2.5">{t('Invoiced')}</th>}
                  {canSales && !isDirectSale && <th className="text-center px-3 py-2.5">{t('Delivered')}</th>}
                  {canSales && <th className="text-center px-3 py-2.5">{t('Revenue')}</th>}
                  {canPur && <th className="text-center px-3 py-2.5">{t('Bought')}</th>}
                  <th className="text-center px-3 py-2.5">{t('End Stock')}</th>
                  <th className="text-center px-3 py-2.5">{t('Velocity/d')}</th>
                  <th className="text-center px-3 py-2.5">{t('Class')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {movementRows.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2.5 font-medium text-slate-900">
                      {r.name} <span className="text-xs text-slate-400 font-mono ml-1">{r.sku}</span>
                    </td>
                    {canSales && <td className="text-center py-2.5 font-semibold text-slate-900">{r.sold}</td>}
                    {canSales && !isDirectSale && (
                      <td className="text-center py-2.5 font-bold text-slate-900">{r.delivered}</td>
                    )}
                    {canSales && <td className="text-center py-2.5 text-xs text-slate-700">{fmt(r.revenue)}</td>}
                    {canPur && <td className="text-center py-2.5">{r.purchased}</td>}
                    <td className="text-center py-2.5 font-semibold text-slate-900">{r.endStock}</td>
                    <td className="text-center py-2.5 font-mono text-xs">{r.velocity.toFixed(2)}</td>
                    <td className="text-center py-2.5">
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-xs font-semibold capitalize ${
                          r.cls === 'fast'
                            ? 'bg-emerald-100 text-emerald-700'
                            : r.cls === 'slow'
                            ? 'bg-amber-100 text-amber-700'
                            : 'bg-rose-100 text-rose-700'
                        }`}
                      >
                        {r.cls}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab: Expenses Report */}
      {activeReport === 'expenses' && (
        <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-4 md:p-6 space-y-4">
          <div className="flex flex-wrap items-center gap-2 md:gap-3">
            <h2 className="font-bold text-base md:text-lg text-slate-900 flex-1 min-w-[160px]">
              {t('Expenses Report')}
            </h2>
            <input
              type="text"
              value={expSearch}
              onChange={(e) => setExpSearch(e.target.value)}
              placeholder={t('Search voucher / type / account / note')}
              className="border border-slate-300 rounded-xl px-3 py-1.5 text-xs sm:text-sm w-full sm:w-48 bg-white"
            />
            <select
              aria-label={t('Expense Type')}
              value={expCategory}
              onChange={(e) => setExpCategory(e.target.value)}
              className="border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs sm:text-sm bg-white cursor-pointer"
            >
              <option value="">{t('All categories')}</option>
              {expenseCategoriesList.map((c) => (
                <option key={c} value={c}>
                  {t(c)}
                </option>
              ))}
            </select>
            <select
              aria-label={t('Branch')}
              value={expBranch}
              onChange={(e) => setExpBranch(e.target.value)}
              className="border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs sm:text-sm bg-white cursor-pointer"
            >
              <option value="0">{t('All branches')}</option>
              {accessibleBranches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <label className="text-xs text-slate-500 flex items-center gap-1">
              {t('From')}{' '}
              <input
                type="date"
                value={expRange.from}
                onChange={(e) => setExpRange((p) => ({ ...p, from: e.target.value }))}
                className="border border-slate-300 rounded-lg px-2 py-1 text-xs"
              />
            </label>
            <label className="text-xs text-slate-500 flex items-center gap-1">
              {t('To')}{' '}
              <input
                type="date"
                value={expRange.to}
                onChange={(e) => setExpRange((p) => ({ ...p, to: e.target.value }))}
                className="border border-slate-300 rounded-lg px-2 py-1 text-xs"
              />
            </label>
            <div className="inline-flex rounded-xl border border-slate-200 overflow-hidden bg-slate-50 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setExpViewMode('entries')}
                className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer ${
                  expViewMode === 'entries'
                    ? 'bg-blue-600 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t('Detailed Entries')}
              </button>
              <button
                type="button"
                onClick={() => setExpViewMode('category')}
                className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer ${
                  expViewMode === 'category'
                    ? 'bg-blue-600 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t('By Category')}
              </button>
              <button
                type="button"
                onClick={() => setExpViewMode('branch')}
                className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer ${
                  expViewMode === 'branch'
                    ? 'bg-blue-600 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t('By Branch')}
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                if (expViewMode === 'category') {
                  exportCSV(
                    'expenses-by-category',
                    expenseReport.summary.byCategory.map((c) => ({
                      category: c.category,
                      entries: c.entryCount,
                      totalAmount: c.totalAmount,
                    }))
                  );
                } else if (expViewMode === 'branch') {
                  exportCSV(
                    'expenses-by-branch',
                    expenseReport.summary.byBranch.map((b) => ({
                      branch: b.branchName,
                      entries: b.entryCount,
                      totalAmount: b.totalAmount,
                    }))
                  );
                } else {
                  exportCSV(
                    'expenses-report',
                    expenseReport.entries.map((r) => ({
                      no: r.no,
                      date: r.date,
                      source: r.source,
                      branch: r.branchName,
                      category: r.category,
                      accountOrProvider: r.accountName,
                      amount: r.amount,
                      note: r.note,
                    }))
                  );
                }
              }}
              title="Export CSV"
              className="bg-emerald-600 hover:bg-emerald-700 text-white p-2 rounded-xl text-xs flex items-center justify-center cursor-pointer shadow-md shadow-emerald-500/20"
            >
              <Download className="w-4 h-4" />
            </button>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={expIncludeService}
              onChange={(e) => setExpIncludeService(e.target.checked)}
              className="w-4 h-4 rounded text-blue-600 focus:ring-blue-500 cursor-pointer"
            />
            <span>{t('Include unlinked Service Receipts (reconciles with Income Statement)')}</span>
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="min-w-0 overflow-hidden rounded-xl border border-slate-200 p-3 bg-rose-50/50 flex flex-col justify-center">
              <div className="text-[11px] uppercase tracking-wider font-semibold text-rose-700">
                {t('Total Operating Expenses')}
              </div>
              <div className="text-base sm:text-lg font-bold text-rose-700 tabular-nums break-words mt-0.5">
                {fmt(expenseReport.summary.totalAmount)}
              </div>
            </div>
            <div className="min-w-0 overflow-hidden rounded-xl border border-slate-200 p-3 bg-amber-50/50 flex flex-col justify-center">
              <div className="text-[11px] uppercase tracking-wider font-semibold text-amber-700">
                {t('Direct Branch Expenses')}
              </div>
              <div className="text-base sm:text-lg font-bold text-amber-800 tabular-nums break-words mt-0.5">
                {fmt(expenseReport.summary.directExpensesTotal)}
              </div>
            </div>
            <ExpenseCategoryPieCard
              byCategory={expenseReport.summary.byCategory}
              totalAmount={expenseReport.summary.totalAmount}
              className="sm:col-span-2"
            />
          </div>

          {expViewMode === 'entries' && (
            <>
              {/* Mobile Entries */}
              <div className="md:hidden border border-slate-200 rounded-xl divide-y divide-slate-200 overflow-hidden bg-white">
                {expenseReport.entries.map((r) => (
                  <div key={r.key} className="p-3.5 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-xs font-bold text-slate-900">{r.no}</span>
                          <span className="text-xs text-slate-500">{fmtDate(r.date)}</span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-700">
                            {t(r.category)}
                          </span>
                        </div>
                        <div className="text-xs text-slate-600 mt-1">
                          {r.branchName} · {r.accountName}
                        </div>
                        {r.note && (
                          <div className="text-xs text-slate-500 break-words mt-0.5">{r.note}</div>
                        )}
                      </div>
                      <div className="font-bold text-sm text-rose-600 tabular-nums shrink-0">
                        {fmt(r.amount)}
                      </div>
                    </div>
                  </div>
                ))}
                {expenseReport.entries.length === 0 && (
                  <div className="p-8 text-center text-slate-400 text-sm">
                    {t('No expenses found for the selected filters.')}
                  </div>
                )}
              </div>

              {/* Desktop Entries Table */}
              <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-sm">
                  <thead className="text-[11px] text-slate-500 uppercase bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="text-left px-3 py-2.5">{t('No')}</th>
                      <th className="text-left px-3 py-2.5">{t('Date')}</th>
                      <th className="text-left px-3 py-2.5">{t('Branch')}</th>
                      <th className="text-left px-3 py-2.5">{t('Category')}</th>
                      <th className="text-left px-3 py-2.5">{t('Paid From')}</th>
                      <th className="text-left px-3 py-2.5">{t('Note')}</th>
                      <th className="text-right px-3 py-2.5">{t('Amount')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {expenseReport.entries.map((r) => (
                      <tr key={r.key} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                          {r.no}
                        </td>
                        <td className="px-3 py-2.5 text-xs text-slate-500 whitespace-nowrap">
                          {fmtDate(r.date)}
                        </td>
                        <td className="px-3 py-2.5 text-xs text-slate-700">{r.branchName}</td>
                        <td className="px-3 py-2.5">
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700 whitespace-nowrap">
                            {t(r.category)}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-xs text-slate-700">{r.accountName}</td>
                        <td className="px-3 py-2.5 text-xs text-slate-500 max-w-xs truncate">
                          {r.note || '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right font-bold text-rose-600 tabular-nums whitespace-nowrap">
                          {fmt(r.amount)}
                        </td>
                      </tr>
                    ))}
                    {expenseReport.entries.length === 0 && (
                      <tr>
                        <td colSpan={7} className="p-8 text-center text-slate-400 text-sm">
                          {t('No expenses found for the selected filters.')}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {expViewMode === 'category' && (
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-sm">
                <thead className="text-[11px] text-slate-500 uppercase bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-3 py-2.5">{t('Category')}</th>
                    <th className="text-center px-3 py-2.5">{t('Entries')}</th>
                    <th className="text-right px-3 py-2.5">{t('Share %')}</th>
                    <th className="text-right px-3 py-2.5">{t('Total')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {expenseReport.summary.byCategory.map((c) => {
                    const share =
                      expenseReport.summary.totalAmount > 0
                        ? ((c.totalAmount / expenseReport.summary.totalAmount) * 100).toFixed(1)
                        : '0.0';
                    return (
                      <tr key={c.category} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5 font-medium text-slate-900">{t(c.category)}</td>
                        <td className="text-center px-3 py-2.5 text-xs text-slate-600 tabular-nums">
                          {c.entryCount}
                        </td>
                        <td className="text-right px-3 py-2.5 text-xs text-slate-500 tabular-nums">
                          {share}%
                        </td>
                        <td className="text-right px-3 py-2.5 font-bold text-rose-600 tabular-nums">
                          {fmt(c.totalAmount)}
                        </td>
                      </tr>
                    );
                  })}
                  {expenseReport.summary.byCategory.length === 0 && (
                    <tr>
                      <td colSpan={4} className="p-8 text-center text-slate-400 text-sm">
                        {t('No expenses found for the selected filters.')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}

          {expViewMode === 'branch' && (
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-sm">
                <thead className="text-[11px] text-slate-500 uppercase bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-3 py-2.5">{t('Branch')}</th>
                    <th className="text-center px-3 py-2.5">{t('Entries')}</th>
                    <th className="text-right px-3 py-2.5">{t('Share %')}</th>
                    <th className="text-right px-3 py-2.5">{t('Total')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {expenseReport.summary.byBranch.map((b) => {
                    const share =
                      expenseReport.summary.totalAmount > 0
                        ? ((b.totalAmount / expenseReport.summary.totalAmount) * 100).toFixed(1)
                        : '0.0';
                    return (
                      <tr key={b.branchId} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5 font-medium text-slate-900">{b.branchName}</td>
                        <td className="text-center px-3 py-2.5 text-xs text-slate-600 tabular-nums">
                          {b.entryCount}
                        </td>
                        <td className="text-right px-3 py-2.5 text-xs text-slate-500 tabular-nums">
                          {share}%
                        </td>
                        <td className="text-right px-3 py-2.5 font-bold text-rose-600 tabular-nums">
                          {fmt(b.totalAmount)}
                        </td>
                      </tr>
                    );
                  })}
                  {expenseReport.summary.byBranch.length === 0 && (
                    <tr>
                      <td colSpan={4} className="p-8 text-center text-slate-400 text-sm">
                        {t('No expenses found for the selected filters.')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab: Loss Report */}
      {activeReport === 'loss' && (
        <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-4 md:p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-bold text-base md:text-lg text-slate-900">
              {t('Head-Office Loss / Write-off Audit Report')}
            </h2>
            <button
              type="button"
              onClick={() =>
                exportCSV(
                  'loss-writeoffs',
                  lossRows.map((r) => ({
                    date: r.date,
                    source: r.source,
                    ref: r.no,
                    branch: branchName(r.branchId),
                    reason: r.reason,
                    loss: canViewCompanyWorth() ? r.loss : '***',
                  }))
                )
              }
              className="bg-emerald-600 hover:bg-emerald-700 text-white p-2 rounded-xl text-xs flex items-center justify-center cursor-pointer shadow-md shadow-emerald-500/20"
            >
              <Download className="w-4 h-4" />
            </button>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-sm">
              <thead className="text-[11px] text-slate-500 uppercase bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="text-left px-3 py-2.5">{t('Date')}</th>
                  <th className="text-left px-3 py-2.5">{t('Source')}</th>
                  <th className="text-left px-3 py-2.5">{t('Ref')}</th>
                  <th className="text-left px-3 py-2.5">{t('Branch')}</th>
                  <th className="text-left px-3 py-2.5">{t('Reason')}</th>
                  <th className="text-center px-3 py-2.5">{t('Loss')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {lossRows.map((r) => (
                  <tr key={r.key} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2.5 text-xs text-slate-500">{fmtDate(r.date)}</td>
                    <td className="px-3 py-2.5 text-xs font-medium text-slate-700">{r.source}</td>
                    <td className="px-3 py-2.5 font-mono text-xs font-semibold text-slate-900">{r.no}</td>
                    <td className="px-3 py-2.5 text-xs text-slate-600">{branchName(r.branchId)}</td>
                    <td className="px-3 py-2.5 text-xs text-slate-600">{r.reason}</td>
                    <td className="text-center py-2.5 font-bold text-rose-600 font-mono">
                      {canViewCompanyWorth() ? fmt(r.loss) : '***'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="text-right font-bold text-rose-600 text-base">
            {t('Total write-offs')}: {canViewCompanyWorth() ? fmt(lossRows.reduce((a, r) => a + r.loss, 0)) : '*** (Restricted)'}
          </div>
        </div>
      )}

      {/* Tab: Audit Log */}
      {activeReport === 'audit' && (
        <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-4 md:p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-bold text-base md:text-lg text-slate-900">{t('Audit Log')}</h2>
            <button
              type="button"
              onClick={() =>
                exportCSV(
                  'audit-log',
                  db.audit.map((a) => ({
                    time: fmtDateTime(a.ts),
                    user: a.user,
                    action: a.action,
                    details: a.details,
                  }))
                )
              }
              className="bg-emerald-600 hover:bg-emerald-700 text-white p-2 rounded-xl text-xs flex items-center justify-center cursor-pointer shadow-md shadow-emerald-500/20"
            >
              <Download className="w-4 h-4" />
            </button>
          </div>

          <div className="overflow-x-auto max-h-[70vh] border border-slate-200 rounded-xl">
            <table className="w-full text-sm">
              <thead className="text-[11px] text-slate-500 uppercase bg-slate-50 border-b border-slate-200 sticky top-0">
                <tr>
                  <th className="text-left px-3 py-2.5">{t('Time')}</th>
                  <th className="text-left px-3 py-2.5">{t('User')}</th>
                  <th className="text-left px-3 py-2.5">{t('Action')}</th>
                  <th className="text-left px-3 py-2.5">{t('Details')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {[...db.audit].reverse().map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2 text-xs font-mono text-slate-500">{fmtDateTime(a.ts)}</td>
                    <td className="px-3 py-2 text-xs font-semibold text-slate-800">{a.user}</td>
                    <td className="px-3 py-2 text-xs font-bold text-slate-900">{a.action}</td>
                    <td className="px-3 py-2 text-xs text-slate-600">{a.details}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab: Deleted Records Archive */}
      {activeReport === 'deleted' && (
        <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-4 md:p-6 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="font-bold text-base md:text-lg text-slate-900 flex items-center gap-2">
                <Archive className="w-4 h-4 text-slate-600 shrink-0" />
                <span>{t('Delete Records')}</span>
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {t('Complete history of deleted records across the system. Restoring creates an empty husk without affecting stock or balances.')}
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                exportCSV(
                  'deleted-records',
                  filteredDeletedRecords.map((r) => ({
                    type: t(DELETED_ENTITY_META[r.entityType]?.label || r.entityType),
                    docNo: r.docNo,
                    label: r.label,
                    branch: r.branchId ? branchName(r.branchId) : t('Company-wide'),
                    deletedAt: fmtDateTime(r.deletedAt),
                    deletedBy: r.deletedBy,
                    originalAmount: renderDeletedAmount(r),
                    summary: r.summary,
                    status: r.huskRestoredAt
                      ? `Husk restored ${fmtDateTime(r.huskRestoredAt)}`
                      : 'Archived',
                  }))
                )
              }
              title="Export CSV"
              className="bg-emerald-600 hover:bg-emerald-700 text-white p-2 rounded-xl text-xs flex items-center justify-center shrink-0 cursor-pointer shadow-md shadow-emerald-500/20"
            >
              <Download className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={delSearch}
              onChange={(e) => setDelSearch(e.target.value)}
              placeholder={t('Search doc no / name / user...')}
              className="border border-slate-300 rounded-xl px-3 py-1.5 text-xs sm:text-sm flex-1 min-w-[180px] sm:max-w-xs bg-white"
            />
            <select
              aria-label={t('Type')}
              value={delType}
              onChange={(e) => setDelType(e.target.value as 'all' | DeletedEntityType)}
              className="border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs sm:text-sm bg-white cursor-pointer"
            >
              <option value="all">{t('All types')}</option>
              {DELETED_ENTITY_TYPES.filter((et) => {
                if (sessionUser?.role !== 'admin' && (et === 'branch' || et === 'user')) return false;
                if (
                  isDirectSale &&
                  et === 'delivery' &&
                  !scopedDeletedRecords.some((r) => r.entityType === 'delivery')
                ) {
                  return false;
                }
                return true;
              }).map((et) => (
                <option key={et} value={et}>
                  {t(DELETED_ENTITY_META[et].label)}
                </option>
              ))}
            </select>
            <select
              aria-label={t('Branch')}
              value={delBranch}
              onChange={(e) => setDelBranch(e.target.value)}
              className="border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs sm:text-sm bg-white cursor-pointer"
            >
              <option value="0">{t('All branches')}</option>
              <option value="__global__">{t('Company-wide')}</option>
              {accessibleBranches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <select
              aria-label={t('Status')}
              value={delStatus}
              onChange={(e) => setDelStatus(e.target.value as 'all' | 'pending' | 'restored')}
              className="border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs sm:text-sm bg-white cursor-pointer"
            >
              <option value="all">{t('All statuses')}</option>
              <option value="pending">{t('Archived only')}</option>
              <option value="restored">{t('Restored as Husk')}</option>
            </select>
            <label className="text-xs text-slate-500 flex items-center gap-1">
              {t('From')}{' '}
              <input
                type="date"
                value={delRange.from}
                onChange={(e) => setDelRange((p) => ({ ...p, from: e.target.value }))}
                className="border border-slate-300 rounded-lg px-2 py-1 text-xs"
              />
            </label>
            <label className="text-xs text-slate-500 flex items-center gap-1">
              {t('To')}{' '}
              <input
                type="date"
                value={delRange.to}
                onChange={(e) => setDelRange((p) => ({ ...p, to: e.target.value }))}
                className="border border-slate-300 rounded-lg px-2 py-1 text-xs"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="min-w-0 rounded-xl border border-slate-200 p-3 bg-slate-50/60">
              <div className="text-[11px] uppercase tracking-wider font-semibold text-slate-500">
                {t('Total Archived')}
              </div>
              <div className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                {filteredDeletedRecords.length}
              </div>
            </div>
            <div className="min-w-0 rounded-xl border border-slate-200 p-3 bg-amber-50/50">
              <div className="text-[11px] uppercase tracking-wider font-semibold text-amber-800">
                {t('Pending Restore')}
              </div>
              <div className="text-lg font-bold text-amber-800 tabular-nums mt-0.5">
                {deletedPendingCount}
              </div>
            </div>
            <div className="min-w-0 rounded-xl border border-slate-200 p-3 bg-emerald-50/50">
              <div className="text-[11px] uppercase tracking-wider font-semibold text-emerald-700">
                {t('Restored as Husk')}
              </div>
              <div className="text-lg font-bold text-emerald-700 tabular-nums mt-0.5">
                {deletedRestoredCount}
              </div>
            </div>
          </div>

          {/* Mobile Deleted Records List */}
          <div className="md:hidden border border-slate-200 rounded-xl divide-y divide-slate-200 overflow-hidden bg-white">
            {filteredDeletedRecords.map((r) => {
              const typeLabel = t(DELETED_ENTITY_META[r.entityType]?.label || r.entityType);
              return (
                <div key={r.id} className="p-3.5 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-semibold">
                          {typeLabel}
                        </span>
                        <span className="font-mono text-xs font-bold text-slate-900">{r.docNo}</span>
                      </div>
                      <div className="font-semibold text-sm text-slate-900 mt-1 break-words">{r.label}</div>
                      <div className="text-xs text-slate-500">
                        {r.branchId ? branchName(r.branchId) : t('Company-wide')} · {r.deletedBy} · {fmtDateTime(r.deletedAt)}
                      </div>
                    </div>
                    <div className="text-right shrink-0 tabular-nums">
                      <div className="text-xs font-bold text-slate-900">{renderDeletedAmount(r)}</div>
                      {r.huskRestoredAt ? (
                        <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-semibold">
                          {t('Restored')}
                        </span>
                      ) : (
                        <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-semibold">
                          {t('Archived')}
                        </span>
                      )}
                    </div>
                  </div>
                  {r.summary && (
                    <div className="text-xs text-slate-600 bg-slate-50 rounded-lg px-2.5 py-1.5 break-words">
                      {r.summary}
                    </div>
                  )}
                  {r.huskRestoredAt && (
                    <div className="text-[11px] text-emerald-700">
                      {t('Restored by')} {r.huskRestoredBy || '—'} · {fmtDateTime(r.huskRestoredAt)}
                    </div>
                  )}
                  {canRestoreDeleted() && !r.huskRestoredAt && (
                    <div className="pt-1 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => openRestoreModal(r)}
                        className="px-3 py-1.5 rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        {t('Restore Husk')}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
            {filteredDeletedRecords.length === 0 && (
              <div className="p-8 text-center text-slate-400 text-sm">
                {t('No deleted records match your filters.')}
              </div>
            )}
          </div>

          {/* Desktop Deleted Records Table */}
          <div className="hidden md:block overflow-x-auto max-h-[70vh] border border-slate-200 rounded-xl">
            <table className="w-full text-xs">
              <thead className="text-[11px] text-slate-500 uppercase bg-slate-50 border-b border-slate-200 sticky top-0">
                <tr>
                  <th className="text-left px-2.5 py-2.5">{t('Type')}</th>
                  <th className="text-left px-2.5 py-2.5">{t('Ref')}</th>
                  <th className="text-left px-2.5 py-2.5">{t('Account')} / {t('Name')}</th>
                  <th className="text-left px-2.5 py-2.5">{t('Branch')}</th>
                  <th className="text-left px-2.5 py-2.5">{t('Deleted By')}</th>
                  <th className="text-left px-2.5 py-2.5">{t('Summary')}</th>
                  <th className="text-right px-2.5 py-2.5">{t('Amount')}</th>
                  <th className="text-center px-2.5 py-2.5">{t('Status')}</th>
                  {canRestoreDeleted() && (
                    <th className="text-right px-2.5 py-2.5">{t('Action')}</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredDeletedRecords.map((r) => {
                  const typeLabel = t(DELETED_ENTITY_META[r.entityType]?.label || r.entityType);
                  return (
                    <tr key={r.id} className="hover:bg-slate-50/70">
                      <td className="px-2.5 py-2 whitespace-nowrap">
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[11px] font-semibold">
                          {typeLabel}
                        </span>
                      </td>
                      <td className="px-2.5 py-2 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                        {r.docNo}
                      </td>
                      <td className="px-2.5 py-2 text-xs font-medium text-slate-800 max-w-[135px] truncate" title={r.label}>
                        {r.label}
                      </td>
                      <td className="px-2.5 py-2 text-xs text-slate-600 max-w-[115px] truncate" title={r.branchId ? branchName(r.branchId) : t('Company-wide')}>
                        {r.branchId ? branchName(r.branchId) : t('Company-wide')}
                      </td>
                      <td className="px-2.5 py-2 whitespace-nowrap">
                        <div className="text-xs font-medium text-slate-700 leading-tight">{r.deletedBy}</div>
                        <div className="text-[10px] font-mono text-slate-400 leading-tight">{fmtDateTime(r.deletedAt)}</div>
                      </td>
                      <td className="px-2.5 py-2 text-xs text-slate-500 max-w-[165px] truncate" title={r.summary}>
                        {r.summary || '—'}
                      </td>
                      <td className="px-2.5 py-2 text-right font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                        {renderDeletedAmount(r)}
                      </td>
                      <td className="px-2.5 py-2 text-center whitespace-nowrap">
                        {r.huskRestoredAt ? (
                          <div className="inline-flex flex-col items-center">
                            <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-semibold inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3" />
                              {t('Restored Husk')}
                            </span>
                            <span className="text-[10px] text-slate-400 mt-0.5">
                              {r.huskRestoredBy || '—'} · {fmtDateTime(r.huskRestoredAt)}
                            </span>
                          </div>
                        ) : (
                          <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-semibold">
                            {t('Archived')}
                          </span>
                        )}
                      </td>
                      {canRestoreDeleted() && (
                        <td className="px-2.5 py-2 text-right whitespace-nowrap">
                          {!r.huskRestoredAt ? (
                            <button
                              type="button"
                              onClick={() => openRestoreModal(r)}
                              className="px-2 py-1 rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" />
                              {t('Restore Husk')}
                            </button>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
                {filteredDeletedRecords.length === 0 && (
                  <tr>
                    <td
                      colSpan={canRestoreDeleted() ? 9 : 8}
                      className="p-8 text-center text-slate-400 text-sm"
                    >
                      {t('No deleted records match your filters.')}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Restore Husk Confirmation Modal */}
      <Modal
        isOpen={Boolean(restoreTarget)}
        onClose={() => {
          setRestoreTarget(null);
          setRestoreOverrides({});
        }}
        title={t('Restore Empty Husk?')}
        maxWidth="max-w-lg"
      >
        {restoreTarget && (
          <div className="space-y-4 text-xs sm:text-sm">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700 text-[11px] font-semibold">
                  {t(DELETED_ENTITY_META[restoreTarget.entityType]?.label || restoreTarget.entityType)}
                </span>
                <span className="font-mono text-xs font-bold text-slate-900">
                  {restoreTarget.docNo}
                </span>
              </div>
              <div className="font-semibold text-slate-900">{restoreTarget.label}</div>
              {restoreTarget.summary && (
                <div className="text-xs text-slate-500">{restoreTarget.summary}</div>
              )}
            </div>

            <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3 text-xs text-blue-900 leading-relaxed">
              {t(
                'Restoring creates an empty husk only (keeps the document number, date, and party, with 0 quantities, 0 amounts, and 0 balances so inventory, cash, and financial reports remain unaffected). You can later edit the husk if needed.'
              )}
            </div>

            {restoreBaseCheck?.missingParents.needsBranch && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('Select replacement branch (original branch was deleted)')}
                </label>
                <select
                  value={restoreOverrides.branchId || ''}
                  onChange={(e) =>
                    setRestoreOverrides((prev) => ({ ...prev, branchId: e.target.value }))
                  }
                  className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs sm:text-sm bg-white"
                >
                  {(sessionUser?.role === 'admin' ? db.branches : accessibleBranches).length === 0 ? (
                    <option value="">{t('No branches available')}</option>
                  ) : (
                    (sessionUser?.role === 'admin' ? db.branches : accessibleBranches).map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.code})
                      </option>
                    ))
                  )}
                </select>
              </div>
            )}

            {restoreBaseCheck?.missingParents.needsCustomer && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('Select replacement customer / supplier (original account was deleted)')}
                </label>
                <select
                  value={restoreOverrides.customerId || ''}
                  onChange={(e) =>
                    setRestoreOverrides((prev) => ({ ...prev, customerId: e.target.value }))
                  }
                  className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs sm:text-sm bg-white"
                >
                  {db.customers.length === 0 ? (
                    <option value="">{t('No accounts available')}</option>
                  ) : (
                    db.customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))
                  )}
                </select>
              </div>
            )}

            {restoreBaseCheck?.missingParents.needsAccount && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('Select replacement money account (original account was deleted)')}
                </label>
                <select
                  value={restoreOverrides.accountId || ''}
                  onChange={(e) =>
                    setRestoreOverrides((prev) => ({ ...prev, accountId: e.target.value }))
                  }
                  className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs sm:text-sm bg-white"
                >
                  {db.accounts.filter((a) => a.type !== 'cheques').length === 0 ? (
                    <option value="">{t('No money accounts available')}</option>
                  ) : (
                    db.accounts
                      .filter((a) => a.type !== 'cheques')
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))
                  )}
                </select>
              </div>
            )}

            {restoreLiveCheck && !restoreLiveCheck.ok && restoreLiveCheck.reason && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-800 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span>{t(restoreLiveCheck.reason)}</span>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => {
                  setRestoreTarget(null);
                  setRestoreOverrides({});
                }}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs sm:text-sm font-medium cursor-pointer"
              >
                {t('Cancel')}
              </button>
              <button
                type="button"
                disabled={!restoreLiveCheck?.ok}
                onClick={() => {
                  if (!restoreTarget) return;
                  const res = restoreDeletedHusk(restoreTarget, restoreOverrides);
                  if (res.ok) {
                    setRestoreTarget(null);
                    setRestoreOverrides({});
                  }
                }}
                className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 shadow-md shadow-blue-500/20 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                {t('Confirm Restore Husk')}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
