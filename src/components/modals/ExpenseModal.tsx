import React, { useState, useEffect, useMemo } from 'react';
import { useIMS } from '../../context/IMSContext';
import { Modal } from '../common/Modal';
import { r2, fmt, todayStr, uid } from '../../utils/formatters';
import { accBalance } from '../../utils/calculations';
import {
  getAccessibleExpenseAccounts,
  resolveExpenseBranchId,
  resolveExpenseCategories,
} from '../../utils/expenses';
import type { Expense } from '../../types';

interface ExpenseModalProps {
  isOpen: boolean;
  onClose: () => void;
  expense?: Expense | null;
}

export const ExpenseModal: React.FC<ExpenseModalProps> = ({ isOpen, onClose, expense }) => {
  const { db, branchId, myBranches, sessionUser, saveExpense, nextNo, toastMsg, t } = useIMS();
  const isEditing = Boolean(expense && expense.id);

  const [expBranchId, setExpBranchId] = useState('');
  const [accountId, setAccountId] = useState('');
  const [category, setCategory] = useState('');
  const [amount, setAmount] = useState<number>(0);
  const [date, setDate] = useState(todayStr());
  const [note, setNote] = useState('');

  const configuredCategories = useMemo(
    () => resolveExpenseCategories(db.settings),
    [db.settings]
  );

  const categoryOptions = useMemo(() => {
    const cur = (category || '').trim();
    if (cur && !configuredCategories.includes(cur)) {
      return [cur, ...configuredCategories];
    }
    return configuredCategories;
  }, [configuredCategories, category]);

  const accessibleAccounts = useMemo(
    () =>
      getAccessibleExpenseAccounts(
        db.accounts,
        sessionUser,
        expBranchId,
        expense?.accountId
      ),
    [db.accounts, sessionUser, expBranchId, expense?.accountId]
  );

  useEffect(() => {
    if (!isOpen) return;
    const activeDefaultBranch =
      branchId && branchId !== 'all' && myBranches.some((b) => b.id === branchId)
        ? branchId
        : myBranches[0]?.id || db.branches[0]?.id || 'b1';

    if (expense && expense.id) {
      const resolvedBranch = resolveExpenseBranchId(
        expense,
        db.accounts,
        db.branches,
        activeDefaultBranch
      );
      setExpBranchId(resolvedBranch);
      setAccountId(expense.accountId || '');
      setCategory(expense.category || configuredCategories[0] || 'Other');
      setAmount(+expense.amount || 0);
      setDate(expense.date || todayStr());
      setNote(expense.note || '');
    } else {
      const targetBranch = expense?.branchId || activeDefaultBranch;
      const scopedAccounts = getAccessibleExpenseAccounts(
        db.accounts,
        sessionUser,
        targetBranch
      );
      const defaultAcc =
        scopedAccounts.find((a) => a.type === 'cashbox' && a.branchId === targetBranch) ||
        scopedAccounts.find((a) => a.branchId === targetBranch) ||
        scopedAccounts[0];
      setExpBranchId(targetBranch);
      setAccountId(defaultAcc ? defaultAcc.id : '');
      setCategory(configuredCategories[0] || 'Other');
      setAmount(0);
      setDate(todayStr());
      setNote('');
    }
  }, [isOpen, expense, branchId, myBranches, db.branches, db.accounts, sessionUser, configuredCategories]);

  const handleBranchChange = (newBranchId: string) => {
    setExpBranchId(newBranchId);
    if (!isEditing) {
      const scoped = getAccessibleExpenseAccounts(db.accounts, sessionUser, newBranchId);
      const branchCash =
        scoped.find((a) => a.type === 'cashbox' && a.branchId === newBranchId) ||
        scoped.find((a) => a.branchId === newBranchId) ||
        scoped[0];
      if (branchCash) {
        setAccountId(branchCash.id);
      }
    }
  };

  const selectedAccount = db.accounts.find((a) => a.id === accountId);

  const handleSave = () => {
    const amt = r2(amount);
    if (!expBranchId) {
      toastMsg(t('Choose a branch'), 'error');
      return;
    }
    if (!accountId) {
      toastMsg(t('Choose an account'), 'error');
      return;
    }
    if (amt <= 0) {
      toastMsg(t('Enter an amount'), 'error');
      return;
    }

    const rec: Expense = {
      id: isEditing && expense ? expense.id : uid(),
      no:
        isEditing && expense
          ? expense.no
          : nextNo(expBranchId || selectedAccount?.branchId || 'b1', 'EXP'),
      date: date || todayStr(),
      branchId: expBranchId,
      category: (category || configuredCategories[0] || 'Other').trim(),
      accountId,
      amount: amt,
      note: note.trim(),
    };

    const res = saveExpense(rec);
    if (res && !res.ok) {
      toastMsg(res.error || 'Unable to save expense', 'error');
      return;
    }
    onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={isEditing ? `${t('Edit Expense')} ${expense?.no || ''}` : t('New Expense')}
      maxWidth="max-w-lg"
    >
      <div className="space-y-4 text-xs">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="expense-branch" className="block font-semibold text-slate-700 uppercase mb-1">
              {t('Branch')}
            </label>
            <select
              id="expense-branch"
              value={expBranchId}
              onChange={(e) => handleBranchChange(e.target.value)}
              className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm bg-white cursor-pointer"
            >
              <option value="">{t('choose')}</option>
              {myBranches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="expense-type" className="block font-semibold text-slate-700 uppercase mb-1">
              {t('Expense Type')}
            </label>
            <select
              id="expense-type"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm bg-white cursor-pointer"
            >
              {categoryOptions.map((c) => (
                <option key={c} value={c}>
                  {t(c)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label htmlFor="expense-account" className="block font-semibold text-slate-700 uppercase mb-1">
            {t('Paid From')}
          </label>
          <select
            id="expense-account"
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm bg-white cursor-pointer"
          >
            <option value="">{t('choose')}</option>
            {accessibleAccounts.map((a) => {
              const accBranch = a.branchId
                ? db.branches.find((b) => b.id === a.branchId)?.name
                : null;
              return (
                <option key={a.id} value={a.id}>
                  {a.name}
                  {accBranch ? ` (${accBranch})` : ''} • {fmt(accBalance(db, a))}
                </option>
              );
            })}
          </select>
          {accessibleAccounts.length === 0 && (
            <p className="mt-1 text-[11px] text-amber-700">
              {t('No cashbox or bank account is available for your branch.')}
            </p>
          )}
          {selectedAccount && (
            <p className="mt-1 text-[11px] text-slate-500">
              {t('Current balance')}: <span className="font-semibold text-slate-700 tabular-nums">{fmt(accBalance(db, selectedAccount))}</span>
            </p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="expense-amount" className="block font-semibold text-slate-700 uppercase mb-1">
              {t('Amount')}
            </label>
            <input
              id="expense-amount"
              type="number"
              step="0.01"
              min="0"
              value={amount || ''}
              onChange={(e) => setAmount(+e.target.value)}
              className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm font-semibold bg-white tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="expense-date" className="block font-semibold text-slate-700 uppercase mb-1">
              {t('Date')}
            </label>
            <input
              id="expense-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm bg-white"
            />
          </div>
        </div>

        <div>
          <label htmlFor="expense-note" className="block font-semibold text-slate-700 uppercase mb-1">
            {t('Note')}
          </label>
          <input
            id="expense-note"
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t('Note')}
            className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm bg-white"
          />
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm font-medium cursor-pointer"
          >
            {t('Cancel')}
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold shadow-md shadow-blue-500/20 cursor-pointer"
          >
            {t('Save')}
          </button>
        </div>
      </div>
    </Modal>
  );
};
