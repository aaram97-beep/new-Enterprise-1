import React, { useState } from 'react';
import { useIMS } from '../../context/IMSContext';
import { fmt, diffDays, todayStr } from '../../utils/formatters';
import { custBalance, supplierNativeBalances } from '../../utils/calculations';
import { fmtWithCurrency } from '../../utils/currency';
import { exportCSV } from '../../utils/exportImport';
import {
  ACCOUNT_TYPE_OPTIONS,
  MONEY_MOVE_OPTIONS,
  deriveLegacyIsProvider,
  formatAccountTypeLabel,
  formatMoneyMovesLabel,
  resolveAccountType,
  resolveAllowedMoneyMoves,
} from '../../utils/accountRoles';
import { Plus, Download, ArrowUpRight, Edit2, Trash2 } from 'lucide-react';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { describeDeleteImpact } from '../../utils/deleteImpact';
import type { AccountType, AllowedMoneyMoves, Customer } from '../../types';

interface CustomersViewProps {
  onNewCustomer: () => void;
  onEditCustomer: (cust: Customer) => void;
  onOpenLedger: (customerId: string) => void;
}

export const CustomersView: React.FC<CustomersViewProps> = ({
  onNewCustomer,
  onEditCustomer,
  onOpenLedger,
}) => {
  const { db, saveCustomer, deleteCustomer, t, canDelete, canEdit, canAccess } = useIMS();
  const canLedger = canAccess('ledger');
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | AccountType>('all');
  const [pendingDelete, setPendingDelete] = useState<Customer | null>(null);
  const today = todayStr();

  const q = search.trim().toLowerCase();
  let list = db.customers;
  if (roleFilter !== 'all') {
    list = list.filter((c) => resolveAccountType(c) === roleFilter);
  }
  if (q) {
    list = list.filter((c) =>
      `${c.name} ${c.phone || ''} ${c.address || ''}`.toLowerCase().includes(q)
    );
  }

  const handleAccountTypeChange = (c: Customer, nextType: AccountType) => {
    const updated: Customer = {
      ...c,
      accountType: nextType,
      allowedMoneyMoves: resolveAllowedMoneyMoves(c),
      isProvider: deriveLegacyIsProvider(nextType),
    };
    saveCustomer(updated);
  };

  const handleMoneyMovesChange = (c: Customer, nextMoves: AllowedMoneyMoves) => {
    const accountType = resolveAccountType(c);
    const updated: Customer = {
      ...c,
      accountType,
      allowedMoneyMoves: nextMoves,
      isProvider: deriveLegacyIsProvider(accountType),
    };
    saveCustomer(updated);
  };

  const handleExport = () => {
    exportCSV(
      'customer-balances',
      db.customers.map((c) => {
        const pays = db.payments.filter((p) => p.customerId === c.id && p.dir !== 'out');
        const lastPay = pays.length ? pays.map((p) => p.date).sort().pop() : '';
        const accountType = resolveAccountType(c);
        const allowedMoneyMoves = resolveAllowedMoneyMoves(c);
        return {
          name: c.name,
          phone: c.phone,
          address: c.address,
          accountType: formatAccountTypeLabel(accountType),
          allowedMoneyMoves: formatMoneyMovesLabel(allowedMoneyMoves),
          provider: deriveLegacyIsProvider(accountType) ? 'yes' : 'no',
          openingBalance: c.openingBalance || 0,
          currentBalance: custBalance(db, c),
          lastPayment: lastPay,
          daysSinceLastPayment: lastPay ? diffDays(today, lastPay) : '',
        };
      })
    );
  };

  const canEditCustomers = canEdit('customers');
  const showRoleDropdowns = db.settings.showCustomerListDropdowns !== false;

  return (
    <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-4 md:p-6 space-y-4">
      <div className="flex flex-wrap items-center gap-2 md:gap-3">
        <h2 className="font-bold text-base md:text-lg text-slate-900 flex-1">
          {t('Customers & Providers')}
        </h2>
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('Search name / phone')}
          className="border border-slate-300 rounded-xl px-3 py-1.5 text-xs sm:text-sm w-full sm:w-48 bg-white"
        />
        <select
          aria-label={t('Filter by account type')}
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value as 'all' | AccountType)}
          className="border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs sm:text-sm bg-white cursor-pointer"
        >
          <option value="all">{t('All account types')}</option>
          {ACCOUNT_TYPE_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {t(opt.label)}
            </option>
          ))}
        </select>
        {canEditCustomers && (
          <button
            type="button"
            onClick={onNewCustomer}
            className="bg-blue-600 hover:bg-blue-700 text-white px-3.5 py-1.5 rounded-xl text-xs sm:text-sm font-semibold flex items-center gap-1 shadow-md shadow-blue-500/20 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            {t('New Account')}
          </button>
        )}
        <button
          type="button"
          onClick={handleExport}
          title="Export CSV"
          className="bg-emerald-600 hover:bg-emerald-700 text-white p-2 rounded-xl text-xs sm:text-sm flex items-center justify-center cursor-pointer shadow-md shadow-emerald-500/20"
        >
          <Download className="w-4 h-4" />
        </button>
      </div>

      {/* Mobile Customers List */}
      <div className="md:hidden border border-slate-200 rounded-xl divide-y divide-slate-200 overflow-hidden bg-white">
        {list.map((c) => {
          const bal = custBalance(db, c);
          const nativeForeign = supplierNativeBalances(db, c.id).filter((b) => b.isForeign);
          const accountType = resolveAccountType(c);
          const moneyMoves = resolveAllowedMoneyMoves(c);
          return (
            <div key={c.id} className="p-3.5 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold text-sm text-slate-900 break-words">{c.name}</div>
                  <div className="text-xs text-slate-500 mt-0.5">{c.phone || '—'}</div>
                  {c.address && (
                    <div className="text-xs text-slate-400 break-words">{c.address}</div>
                  )}
                </div>
                <div className="text-right shrink-0">
                  <div className="text-[10px] uppercase text-slate-400">{t('Balance')}</div>
                  <div
                    className={`font-bold text-sm tabular-nums ${
                      bal > 0.005 ? 'text-rose-600' : bal < -0.005 ? 'text-amber-600' : 'text-slate-500'
                    }`}
                  >
                    {fmt(bal)}
                  </div>
                  {nativeForeign.length > 0 && (
                    <div className="flex flex-wrap justify-end gap-1 mt-0.5">
                      {nativeForeign.map((nb) => (
                        <span
                          key={nb.currency}
                          className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 text-[10px] font-semibold"
                        >
                          {fmtWithCurrency(nb.foreignBalance, nb.currency)}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {showRoleDropdowns && (
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <label className="block bg-slate-50 rounded-lg px-2 py-1.5">
                    <span className="block text-[10px] uppercase text-slate-500 font-semibold mb-1">
                      {t('Account Type')}
                    </span>
                    <select
                      aria-label={`${c.name} ${t('Account Type')}`}
                      value={accountType}
                      disabled={!canEditCustomers}
                      onChange={(e) => handleAccountTypeChange(c, e.target.value as AccountType)}
                      className="w-full border border-slate-300 rounded-md px-1.5 py-1 text-xs bg-white cursor-pointer disabled:cursor-not-allowed"
                    >
                      {ACCOUNT_TYPE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {t(opt.label)}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block bg-slate-50 rounded-lg px-2 py-1.5">
                    <span className="block text-[10px] uppercase text-slate-500 font-semibold mb-1">
                      {t('Money Moves Allowed')}
                    </span>
                    <select
                      aria-label={`${c.name} ${t('Money Moves Allowed')}`}
                      value={moneyMoves}
                      disabled={!canEditCustomers}
                      onChange={(e) => handleMoneyMovesChange(c, e.target.value as AllowedMoneyMoves)}
                      className="w-full border border-slate-300 rounded-md px-1.5 py-1 text-xs bg-white cursor-pointer disabled:cursor-not-allowed"
                    >
                      {MONEY_MOVE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {t(opt.label)}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}

              {(canLedger || canEditCustomers || canDelete('customers')) && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100 text-xs">
                  {canLedger && (
                    <button
                      type="button"
                      onClick={() => onOpenLedger(c.id)}
                      className="px-2.5 py-1.5 rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100 font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      {t('Ledger')}
                      <ArrowUpRight className="w-3 h-3" />
                    </button>
                  )}
                  {canEditCustomers && (
                    <button
                      type="button"
                      onClick={() => onEditCustomer(c)}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200 font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Edit2 className="w-3 h-3" />
                      {t('Edit')}
                    </button>
                  )}
                  {canDelete('customers') && (
                    <button
                      type="button"
                      onClick={() => setPendingDelete(c)}
                      className="px-2.5 py-1.5 rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-100 font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                      {t('Del')}
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {list.length === 0 && (
          <div className="p-8 text-center text-slate-400 text-sm">No accounts found.</div>
        )}
      </div>

      <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-xl">
        <table className="w-full text-sm">
          <thead className="text-[11px] text-slate-500 uppercase bg-slate-50 border-b border-slate-200">
            <tr>
              <th className="text-left px-3 py-2.5">{t('Name')}</th>
              <th className="text-left px-3 py-2.5">{t('Phone')}</th>
              <th className="text-left px-3 py-2.5">{t('Address')}</th>
              {showRoleDropdowns && (
                <>
                  <th className="text-left px-3 py-2.5">{t('Account Type')}</th>
                  <th className="text-left px-3 py-2.5">{t('Money Moves Allowed')}</th>
                </>
              )}
              <th className="text-center px-3 py-2.5">{t('Balance')}</th>
              <th className="text-right px-4 py-2.5">{t('Actions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {list.map((c) => {
              const bal = custBalance(db, c);
              const nativeForeign = supplierNativeBalances(db, c.id).filter((b) => b.isForeign);
              const accountType = resolveAccountType(c);
              const moneyMoves = resolveAllowedMoneyMoves(c);
              return (
                <tr key={c.id} className="hover:bg-slate-50/80 transition-colors">
                  <td className="px-3 py-2.5 font-medium text-slate-900">{c.name}</td>
                  <td className="px-3 py-2.5 text-xs text-slate-500">{c.phone || '—'}</td>
                  <td className="px-3 py-2.5 text-xs text-slate-500 max-w-xs truncate">
                    {c.address || '—'}
                  </td>
                  {showRoleDropdowns && (
                    <>
                      <td className="px-3 py-2">
                        <select
                          aria-label={`${c.name} ${t('Account Type')}`}
                          value={accountType}
                          disabled={!canEditCustomers}
                          onChange={(e) => handleAccountTypeChange(c, e.target.value as AccountType)}
                          className="border border-slate-300 rounded-lg px-2 py-1 text-xs bg-white cursor-pointer disabled:cursor-not-allowed"
                        >
                          {ACCOUNT_TYPE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {t(opt.label)}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3 py-2">
                        <select
                          aria-label={`${c.name} ${t('Money Moves Allowed')}`}
                          value={moneyMoves}
                          disabled={!canEditCustomers}
                          onChange={(e) => handleMoneyMovesChange(c, e.target.value as AllowedMoneyMoves)}
                          className="border border-slate-300 rounded-lg px-2 py-1 text-xs bg-white cursor-pointer disabled:cursor-not-allowed"
                        >
                          {MONEY_MOVE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {t(opt.label)}
                            </option>
                          ))}
                        </select>
                      </td>
                    </>
                  )}
                  <td
                    className={`text-center py-2.5 font-bold ${
                      bal > 0.005 ? 'text-rose-600' : bal < -0.005 ? 'text-amber-600' : 'text-slate-500'
                    }`}
                  >
                    <div>{fmt(bal)}</div>
                    {nativeForeign.length > 0 && (
                      <div className="flex flex-wrap justify-center gap-1 mt-0.5">
                        {nativeForeign.map((nb) => (
                          <span
                            key={nb.currency}
                            className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 text-[10px] font-semibold"
                          >
                            {fmtWithCurrency(nb.foreignBalance, nb.currency)}
                          </span>
                        ))}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap text-xs space-x-2">
                    {canLedger && (
                      <button
                        type="button"
                        onClick={() => onOpenLedger(c.id)}
                        className="text-blue-600 hover:text-blue-800 font-semibold hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                      >
                        {t('Ledger')}
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                    )}
                    {canEditCustomers && (
                      <button
                        type="button"
                        onClick={() => onEditCustomer(c)}
                        className="text-slate-600 hover:text-slate-800 font-semibold hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                      >
                        <Edit2 className="w-3 h-3" />
                        {t('Edit')}
                      </button>
                    )}
                    {canDelete('customers') && (
                      <button
                        type="button"
                        onClick={() => setPendingDelete(c)}
                        className="text-rose-600 hover:text-rose-800 font-semibold hover:underline cursor-pointer"
                      >
                        {t('Del')}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
            {list.length === 0 && (
              <tr>
                <td colSpan={showRoleDropdowns ? 7 : 5} className="p-8 text-center text-slate-400 text-sm">
                  No accounts found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <ConfirmDialog
        isOpen={Boolean(pendingDelete)}
        onClose={() => setPendingDelete(null)}
        preview={pendingDelete ? describeDeleteImpact('customer', pendingDelete, db, t) : null}
        onConfirm={() => {
          if (pendingDelete) {
            deleteCustomer(pendingDelete);
            setPendingDelete(null);
          }
        }}
      />
    </div>
  );
};
