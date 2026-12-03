import React, { useState, useMemo, useEffect } from 'react';
import { useIMS } from '../../context/IMSContext';
import { fmt, fmtDate, addDays, todayStr } from '../../utils/formatters';
import { exportCSV } from '../../utils/exportImport';
import { printDocument } from '../../utils/printService';
import {
  computeExpensesReport,
  resolveExpenseCategories,
} from '../../utils/expenses';
import { ExpenseCategoryPieCard } from '../common/ExpenseCategoryPieCard';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { describeDeleteImpact } from '../../utils/deleteImpact';
import { isHuskRecord } from '../../utils/deletedRecords';
import { Plus, Download, Printer, Edit3, Trash2 } from 'lucide-react';
import type { Expense } from '../../types';

interface ExpensesViewProps {
  onNewExpense: () => void;
  onEditExpense: (exp: Expense) => void;
}

export const ExpensesView: React.FC<ExpensesViewProps> = ({
  onNewExpense,
  onEditExpense,
}) => {
  const {
    db,
    branchId,
    myBranches,
    sessionUser,
    deleteExpense,
    canEdit,
    canDelete,
    t,
  } = useIMS();

  const today = todayStr();
  const [search, setSearch] = useState('');
  const [selectedBranch, setSelectedBranch] = useState<string>(() =>
    branchId && branchId !== 'all' ? branchId : '0'
  );
  const [selectedCategory, setSelectedCategory] = useState('');
  const [range, setRange] = useState({ from: addDays(today, -365), to: today });
  const [pendingDelete, setPendingDelete] = useState<Expense | null>(null);

  useEffect(() => {
    if (branchId === 'all') {
      setSelectedBranch('0');
    } else if (branchId && myBranches.some((b) => b.id === branchId)) {
      setSelectedBranch(branchId);
    }
  }, [branchId, myBranches]);

  const allowedBranchIds =
    sessionUser && sessionUser.role !== 'admin' ? sessionUser.branchIds || [] : null;

  const categoryOptions = useMemo(() => {
    const base = resolveExpenseCategories(db.settings);
    const set = new Set(base);
    (db.expenses || []).forEach((e) => {
      const c = (e.category || '').trim();
      if (c) set.add(c);
    });
    return Array.from(set);
  }, [db.settings, db.expenses]);

  const report = useMemo(
    () =>
      computeExpensesReport(db, {
        branchId: selectedBranch,
        allowedBranchIds,
        category: selectedCategory,
        from: range.from,
        to: range.to,
        search,
        includeUnlinkedServiceReceipts: false,
      }),
    [db, selectedBranch, allowedBranchIds, selectedCategory, range.from, range.to, search]
  );

  const handleExport = () => {
    exportCSV(
      'branch-expenses',
      report.entries.map((r) => ({
        no: r.no,
        date: r.date,
        branch: r.branchName,
        category: r.category,
        account: r.accountName,
        amount: r.amount,
        note: r.note,
      }))
    );
  };

  return (
    <div className="space-y-4">
      {/* Header & Filters */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-4 md:p-5 space-y-4">
        <div className="flex flex-wrap items-center gap-2 md:gap-3">
          <div className="flex-1 min-w-[180px]">
            <h2 className="font-bold text-base md:text-lg text-slate-900">
              {t('Branch Operating Expenses')}
            </h2>
          </div>

          <button
            type="button"
            onClick={handleExport}
            title={t('Export CSV')}
            aria-label={t('Export CSV')}
            className="bg-emerald-600 hover:bg-emerald-700 text-white p-2 rounded-xl text-xs flex items-center justify-center cursor-pointer shadow-md shadow-emerald-500/20"
          >
            <Download className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onNewExpense}
            className="bg-blue-600 hover:bg-blue-700 text-white px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold flex items-center gap-1.5 shadow-md shadow-blue-500/20 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{t('New Expense')}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('Search expense no / note / category...')}
            className="border border-slate-300 rounded-xl px-3 py-1.5 text-xs sm:text-sm w-full sm:w-56 bg-white"
          />

          <select
            aria-label={t('Branch')}
            value={selectedBranch}
            onChange={(e) => setSelectedBranch(e.target.value)}
            className="border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs sm:text-sm bg-white cursor-pointer"
          >
            <option value="0">{t('All branches')}</option>
            {myBranches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>

          <select
            aria-label={t('Expense Type')}
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
            className="border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs sm:text-sm bg-white cursor-pointer"
          >
            <option value="">{t('All categories')}</option>
            {categoryOptions.map((c) => (
              <option key={c} value={c}>
                {t(c)}
              </option>
            ))}
          </select>

          <label className="text-xs text-slate-500 flex items-center gap-1">
            {t('From')}{' '}
            <input
              type="date"
              value={range.from}
              onChange={(e) => setRange((p) => ({ ...p, from: e.target.value }))}
              className="border border-slate-300 rounded-lg px-2 py-1 text-xs bg-white"
            />
          </label>
          <label className="text-xs text-slate-500 flex items-center gap-1">
            {t('To')}{' '}
            <input
              type="date"
              value={range.to}
              onChange={(e) => setRange((p) => ({ ...p, to: e.target.value }))}
              className="border border-slate-300 rounded-lg px-2 py-1 text-xs bg-white"
            />
          </label>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="min-w-0 overflow-hidden rounded-xl border border-slate-200 p-3 bg-rose-50/50 flex flex-col justify-center">
            <div className="text-[11px] uppercase tracking-wider font-semibold text-rose-700">
              {t('Total Expenses')}
            </div>
            <div className="text-base sm:text-xl font-bold text-rose-700 tabular-nums break-words mt-1">
              {fmt(report.summary.totalAmount)}
            </div>
          </div>

          <ExpenseCategoryPieCard
            byCategory={report.summary.byCategory}
            totalAmount={report.summary.totalAmount}
            className="md:col-span-2"
          />
        </div>
      </div>

      {/* Expense List */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs overflow-hidden">
        {/* Mobile Cards */}
        <div className="md:hidden divide-y divide-slate-200">
          {report.entries.map((r) => (
            <div key={r.key} className="p-3.5 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-xs font-bold text-slate-900">{r.no}</span>
                    {r.rawExpense && isHuskRecord('expense', r.rawExpense) && (
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-semibold uppercase tracking-wide">
                        {t('Husk')}
                      </span>
                    )}
                    <span className="text-xs text-slate-500">{fmtDate(r.date)}</span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-700">
                      {r.branchName}
                    </span>
                  </div>
                  <div className="font-semibold text-sm text-slate-900 mt-0.5 break-words">
                    {t(r.category)}
                  </div>
                  <div className="text-xs text-slate-500">{r.accountName}</div>
                  {r.note && (
                    <div className="text-[11px] text-slate-400 italic mt-0.5 break-words">
                      {r.note}
                    </div>
                  )}
                </div>
                <div className="font-bold text-sm text-rose-600 tabular-nums shrink-0">
                  {fmt(r.amount)}
                </div>
              </div>

              {r.rawExpense && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100 text-xs">
                  <button
                    type="button"
                    onClick={() => printDocument('expense', r.rawExpense, db)}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200 font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    {t('Print')}
                  </button>
                  {canEdit('expenses') && (
                    <button
                      type="button"
                      onClick={() => onEditExpense(r.rawExpense!)}
                      className="px-2.5 py-1.5 rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100 font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      {t('Edit')}
                    </button>
                  )}
                  {canDelete('expenses') && (
                    <button
                      type="button"
                      onClick={() => setPendingDelete(r.rawExpense!)}
                      className="px-2.5 py-1.5 rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-100 font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {t('Del')}
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}
          {report.entries.length === 0 && (
            <div className="p-8 text-center text-slate-400 text-sm">
              {t('No expenses match the selected filters.')}
            </div>
          )}
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-[11px] text-slate-500 uppercase bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="text-left px-4 py-2.5">{t('No')}</th>
                <th className="text-left px-3 py-2.5">{t('Date')}</th>
                <th className="text-left px-3 py-2.5">{t('Branch')}</th>
                <th className="text-left px-3 py-2.5">{t('Expense Type')}</th>
                <th className="text-left px-3 py-2.5">{t('Paid From')}</th>
                <th className="text-right px-3 py-2.5">{t('Amount')}</th>
                <th className="text-left px-3 py-2.5">{t('Note')}</th>
                <th className="text-right px-4 py-2.5">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {report.entries.map((r) => (
                <tr key={r.key} className="hover:bg-slate-50/70">
                  <td className="px-4 py-2.5 font-mono text-xs font-semibold whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <span>{r.no}</span>
                      {r.rawExpense && isHuskRecord('expense', r.rawExpense) && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-sans font-semibold uppercase tracking-wide">
                          {t('Husk')}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-xs text-slate-500 whitespace-nowrap">
                    {fmtDate(r.date)}
                  </td>
                  <td className="px-3 py-2.5 text-xs text-slate-700 whitespace-nowrap">
                    {r.branchName}
                  </td>
                  <td className="px-3 py-2.5 font-medium text-slate-800">{t(r.category)}</td>
                  <td className="px-3 py-2.5 text-xs text-slate-600">{r.accountName}</td>
                  <td className="px-3 py-2.5 text-right font-bold text-rose-600 tabular-nums whitespace-nowrap">
                    {fmt(r.amount)}
                  </td>
                  <td className="px-3 py-2.5 text-xs text-slate-500 max-w-xs break-words">
                    {r.note || '—'}
                  </td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap">
                    {r.rawExpense && (
                      <div className="inline-flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => printDocument('expense', r.rawExpense, db)}
                          title={t('Print')}
                          aria-label={`${t('Print')} ${r.no}`}
                          className="text-slate-500 hover:text-slate-900 cursor-pointer"
                        >
                          <Printer className="w-4 h-4" />
                        </button>
                        {canEdit('expenses') && (
                          <button
                            type="button"
                            onClick={() => onEditExpense(r.rawExpense!)}
                            className="text-blue-600 hover:text-blue-800 font-semibold text-xs hover:underline cursor-pointer"
                          >
                            {t('Edit')}
                          </button>
                        )}
                        {canDelete('expenses') && (
                          <button
                            type="button"
                            onClick={() => setPendingDelete(r.rawExpense!)}
                            className="text-rose-600 hover:text-rose-800 font-semibold text-xs hover:underline cursor-pointer"
                          >
                            {t('Del')}
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {report.entries.length === 0 && (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-slate-400 text-sm">
                    {t('No expenses match the selected filters.')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <ConfirmDialog
        preview={pendingDelete ? describeDeleteImpact('expense', pendingDelete, db, t) : null}
        onClose={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) deleteExpense(pendingDelete);
        }}
      />
    </div>
  );
};
