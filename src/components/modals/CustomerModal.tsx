import React, { useState, useEffect } from 'react';
import { useIMS } from '../../context/IMSContext';
import { Modal } from '../common/Modal';
import { r2, uid } from '../../utils/formatters';
import {
  ACCOUNT_TYPE_OPTIONS,
  MONEY_MOVE_OPTIONS,
  deriveLegacyIsProvider,
  normalizeCustomerAccount,
  resolveAccountType,
  resolveAllowedMoneyMoves,
} from '../../utils/accountRoles';
import type { AccountType, AllowedMoneyMoves, Customer } from '../../types';

interface CustomerModalProps {
  isOpen: boolean;
  onClose: () => void;
  customer: Customer;
}

export const CustomerModal: React.FC<CustomerModalProps> = ({
  isOpen,
  onClose,
  customer,
}) => {
  const { saveCustomer, toastMsg, t } = useIMS();
  const [draft, setDraft] = useState<Customer>(() => normalizeCustomerAccount(customer));

  useEffect(() => {
    setDraft(normalizeCustomerAccount(customer));
  }, [customer, isOpen]);

  const currentAccountType = resolveAccountType(draft);
  const currentMoneyMoves = resolveAllowedMoneyMoves(draft);

  const handleSave = () => {
    if (!draft.name || !draft.name.trim()) {
      toastMsg(t('Account name is required'), 'error');
      return;
    }

    const accountType = resolveAccountType(draft);
    const allowedMoneyMoves = resolveAllowedMoneyMoves(draft);

    const rec: Customer = {
      id: draft.id || uid(),
      name: draft.name.trim(),
      phone: (draft.phone || '').trim(),
      address: (draft.address || '').trim(),
      openingBalance: r2(draft.openingBalance),
      isProvider: deriveLegacyIsProvider(accountType),
      accountType,
      allowedMoneyMoves,
      note: (draft.note || '').trim(),
    };

    saveCustomer(rec);
    onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`${draft.id ? t('Edit') : t('+ New')} ${t('Account')}`}
      maxWidth="max-w-lg"
    >
      <div className="space-y-4 text-xs">
        <div>
          <label htmlFor="customer-name" className="block font-semibold text-slate-700 uppercase mb-1">
            {t('Name')} *
          </label>
          <input
            id="customer-name"
            type="text"
            required
            value={draft.name}
            onChange={(e) => setDraft((p) => ({ ...p, name: e.target.value }))}
            className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm bg-white"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="customer-phone" className="block font-semibold text-slate-700 uppercase mb-1">
              {t('Phone')}
            </label>
            <input
              id="customer-phone"
              type="text"
              value={draft.phone}
              onChange={(e) => setDraft((p) => ({ ...p, phone: e.target.value }))}
              className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm bg-white"
            />
          </div>
          <div>
            <label htmlFor="customer-opening-balance" className="block font-semibold text-slate-700 uppercase mb-1">
              {t('Opening balance')}
            </label>
            <input
              id="customer-opening-balance"
              type="number"
              step="0.01"
              value={draft.openingBalance || ''}
              onChange={(e) => setDraft((p) => ({ ...p, openingBalance: +e.target.value }))}
              className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm font-semibold bg-white"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="customer-account-type"
              className="block font-semibold text-slate-700 uppercase mb-1"
            >
              {t('Account Type')}
            </label>
            <select
              id="customer-account-type"
              value={currentAccountType}
              onChange={(e) => {
                const nextType = e.target.value as AccountType;
                setDraft((p) => ({
                  ...p,
                  accountType: nextType,
                  isProvider: deriveLegacyIsProvider(nextType),
                }));
              }}
              className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm bg-white cursor-pointer"
            >
              {ACCOUNT_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {t(opt.label)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label
              htmlFor="customer-money-moves"
              className="block font-semibold text-slate-700 uppercase mb-1"
            >
              {t('Money Moves Allowed')}
            </label>
            <select
              id="customer-money-moves"
              value={currentMoneyMoves}
              onChange={(e) => {
                const nextMoves = e.target.value as AllowedMoneyMoves;
                setDraft((p) => ({ ...p, allowedMoneyMoves: nextMoves }));
              }}
              className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm bg-white cursor-pointer"
            >
              {MONEY_MOVE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {t(opt.label)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label htmlFor="customer-address" className="block font-semibold text-slate-700 uppercase mb-1">
            {t('Address')}
          </label>
          <input
            id="customer-address"
            type="text"
            value={draft.address}
            onChange={(e) => setDraft((p) => ({ ...p, address: e.target.value }))}
            className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm bg-white"
          />
        </div>

        <div>
          <label htmlFor="customer-note" className="block font-semibold text-slate-700 uppercase mb-1">
            {t('Note')}
          </label>
          <input
            id="customer-note"
            type="text"
            value={draft.note || ''}
            onChange={(e) => setDraft((p) => ({ ...p, note: e.target.value }))}
            placeholder={t('Credit terms, tax ID, or customer remarks')}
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
