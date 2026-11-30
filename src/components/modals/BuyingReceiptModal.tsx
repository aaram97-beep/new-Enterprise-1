import React, { useState, useEffect } from 'react';
import { useIMS } from '../../context/IMSContext';
import { Modal } from '../common/Modal';
import { AutoCompleteBox } from '../common/AutoCompleteBox';
import { r2, fmt, fmtDateTime, todayStr, uid } from '../../utils/formatters';
import { intakeForeignTotal, intakeTotal } from '../../utils/calculations';
import {
  fmtWithCurrency,
  getCurrencyOptions,
  intakeCurrency,
  intakeExchangeRate,
  isForeignIntake,
  normalizeCurrency,
  resolveBaseCurrency,
  roundRate,
} from '../../utils/currency';
import { computeIntakeLandedSummary, r4 } from '../../utils/landedCost';
import {
  canActAsProvider,
  formatAccountTypeLabel,
  resolveAccountType,
} from '../../utils/accountRoles';
import type { Intake, IntakeLine } from '../../types';
import { AlertTriangle, Plus, Trash2, Truck } from 'lucide-react';

interface BuyingReceiptModalProps {
  isOpen: boolean;
  onClose: () => void;
  intake: Intake;
}

export const BuyingReceiptModal: React.FC<BuyingReceiptModalProps> = ({
  isOpen,
  onClose,
  intake,
}) => {
  const { db, branchId, myBranches, saveIntake, nextNo, toastMsg, stockOf, canViewCost, t } = useIMS();
  const baseCurrency = resolveBaseCurrency(db);
  const [draft, setDraft] = useState<Intake>(intake);
  const [currencyMode, setCurrencyMode] = useState<'preset' | 'custom'>('preset');
  const [customCurrency, setCustomCurrency] = useState<string>('');
  const [rateInput, setRateInput] = useState<string>('1');

  const currencyOptions = getCurrencyOptions(baseCurrency, db.intakes, db.serviceReceipts || []);

  useEffect(() => {
    if (!isOpen) return;
    const initCurrency = intakeCurrency(intake, baseCurrency);
    const initForeign = isForeignIntake({ currency: initCurrency }, baseCurrency);
    const initRate = initForeign ? intakeExchangeRate(intake, baseCurrency) : 1;
    const inOptions = currencyOptions.some(
      (c) => c.toLowerCase() === initCurrency.toLowerCase()
    );

    setDraft({
      ...intake,
      branchId: intake.branchId || branchId,
      date: intake.date || todayStr(),
      currency: initCurrency,
      exchangeRate: initRate,
      lines: intake.lines?.length
        ? intake.lines.map((l) => ({
            ...l,
            itemId: l.itemId || '',
            qty: l.qty || 1,
            cost:
              l.cost !== undefined
                ? l.cost
                : (db.items.find((i) => i.id === l.itemId) || {}).cost || 0,
            code: l.code || (db.items.find((i) => i.id === l.itemId) || {}).sku || '',
          }))
        : [{ itemId: '', qty: 1, cost: 0, code: '' }],
    });

    if (inOptions) {
      setCurrencyMode('preset');
      setCustomCurrency('');
    } else {
      setCurrencyMode('custom');
      setCustomCurrency(initCurrency);
    }
    setRateInput(String(initRate));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intake, branchId, isOpen, baseCurrency]);

  const activeCurrency =
    currencyMode === 'custom'
      ? normalizeCurrency(customCurrency) || baseCurrency
      : normalizeCurrency(draft.currency) || baseCurrency;
  const foreignSelected = activeCurrency.toLowerCase() !== baseCurrency.toLowerCase();
  const parsedRate = Number(rateInput);
  const effectiveRate = foreignSelected
    ? Number.isFinite(parsedRate) && parsedRate > 0
      ? roundRate(parsedRate)
      : 0
    : 1;

  const providerAcRows = db.customers
    .filter((c) => canActAsProvider(c))
    .map((c) => {
      const role = resolveAccountType(c);
      const roleNote = role === 'both' ? `   ${t(formatAccountTypeLabel(role))}` : '';
      return {
        id: c.id,
        label: c.name,
        sub: `${c.phone || ''}${roleNote}`.trim(),
        code: c.phone || '',
      };
    });

  const itemAcRows = db.items.map((i) => ({
    id: i.id,
    label: i.name,
    sub: `${i.sku || ''}   stock ${stockOf(i.id, draft.branchId)}`.trim(),
    code: i.barcode || i.sku || '',
  }));

  const selectedProvider = db.customers.find((c) => c.id === draft.providerId);

  const handleCurrencySelectChange = (val: string) => {
    if (val === '__custom__') {
      setCurrencyMode('custom');
      const nextCustom = customCurrency || '';
      setDraft((p) => ({ ...p, currency: nextCustom || baseCurrency }));
      if (rateInput === '1' || !rateInput) {
        setRateInput('');
      }
      return;
    }
    setCurrencyMode('preset');
    setCustomCurrency('');
    const nextIsForeign = val.toLowerCase() !== baseCurrency.toLowerCase();
    const nextRate = nextIsForeign
      ? parsedRate > 0 && val.toLowerCase() === (draft.currency || '').toLowerCase()
        ? parsedRate
        : val.toLowerCase() === (intake.currency || '').toLowerCase() && (intake.exchangeRate || 0) > 0
        ? intake.exchangeRate!
        : ''
      : 1;
    setDraft((p) => ({
      ...p,
      currency: val,
      exchangeRate: nextIsForeign ? (typeof nextRate === 'number' ? nextRate : 0) : 1,
    }));
    setRateInput(nextRate === '' ? '' : String(nextRate));
  };

  const handleCustomCurrencyChange = (val: string) => {
    setCustomCurrency(val);
    const trimmed = normalizeCurrency(val);
    const nextIsForeign = Boolean(trimmed && trimmed.toLowerCase() !== baseCurrency.toLowerCase());
    setDraft((p) => ({
      ...p,
      currency: trimmed || baseCurrency,
      exchangeRate: nextIsForeign ? (parsedRate > 0 ? roundRate(parsedRate) : 0) : 1,
    }));
  };

  const handleRateChange = (val: string) => {
    setRateInput(val);
    const n = Number(val);
    setDraft((p) => ({
      ...p,
      exchangeRate: Number.isFinite(n) && n > 0 ? roundRate(n) : 0,
    }));
  };

  const handleLineChange = (index: number, patch: Partial<IntakeLine>) => {
    setDraft((prev) => {
      const lines = [...prev.lines];
      lines[index] = { ...lines[index], ...patch };
      return { ...prev, lines };
    });
  };

  const handlePickItem = (index: number, itemId: string) => {
    const it = db.items.find((i) => i.id === itemId);
    const suggestedCost = it
      ? foreignSelected && effectiveRate > 0
        ? r2(it.cost / effectiveRate)
        : it.cost
      : draft.lines[index].cost || 0;
    setDraft((prev) => {
      const lines = [...prev.lines];
      lines[index] = {
        ...lines[index],
        itemId,
        code: it ? (it.sku || it.name) : '',
        cost: suggestedCost,
      };
      return { ...prev, lines };
    });
  };

  const handleAddLine = () => {
    setDraft((prev) => ({
      ...prev,
      lines: [...prev.lines, { itemId: '', qty: 1, cost: 0, code: '' }],
    }));
  };

  const handleRemoveLine = (index: number) => {
    setDraft((prev) => ({
      ...prev,
      lines: prev.lines.filter((_, i) => i !== index),
    }));
  };

  const handleSave = () => {
    if (!draft.providerId) {
      toastMsg(t('Choose a provider first'), 'error');
      return;
    }
    if (!canActAsProvider(selectedProvider)) {
      toastMsg(t('This account cannot be used as a provider'), 'error');
      return;
    }
    if (currencyMode === 'custom' && !normalizeCurrency(customCurrency)) {
      toastMsg(t('Please enter a currency code or symbol'), 'error');
      return;
    }
    if (foreignSelected && !(effectiveRate > 0)) {
      toastMsg(t('Please enter a valid exchange rate greater than 0'), 'error');
      return;
    }
    const validLines = draft.lines.filter((l) => l.itemId && r2(l.qty) > 0);
    if (!validLines.length) {
      toastMsg(t('Add at least one line with an item and quantity'), 'error');
      return;
    }

    const bId = draft.branchId || branchId;
    const normalizedLines = validLines.map((l) => {
      const it = db.items.find((i) => i.id === l.itemId);
      return {
        itemId: l.itemId,
        qty: r2(l.qty),
        cost: r2(l.cost),
        code: it ? (it.sku || it.name) : l.code || '',
      };
    });

    const rec: Intake = {
      id: draft.id || uid(),
      no: draft.no || nextNo(bId, 'INT'),
      date: draft.date || todayStr(),
      providerId: draft.providerId,
      branchId: bId,
      note: draft.note || '',
      lines: normalizedLines,
      total: 0,
      ...(draft.lateCostNotices?.length ? { lateCostNotices: draft.lateCostNotices } : {}),
    };

    if (foreignSelected) {
      rec.currency = activeCurrency.slice(0, 20);
      rec.exchangeRate = effectiveRate;
      rec.foreignTotal = intakeForeignTotal(rec);
    }

    rec.total = intakeTotal(rec, baseCurrency);
    const res = saveIntake(rec);
    if (res.ok) onClose();
  };

  const previewIntake: Intake = {
    ...draft,
    currency: foreignSelected ? activeCurrency : undefined,
    exchangeRate: foreignSelected ? effectiveRate : 1,
    lines: draft.lines
      .filter((l) => l.itemId)
      .map((l) => ({
        itemId: l.itemId,
        qty: r2(l.qty),
        cost: r2(l.cost),
      })),
  };
  const foreignTotal = intakeForeignTotal(previewIntake);
  const baseTotal = foreignSelected
    ? effectiveRate > 0
      ? r2(foreignTotal * effectiveRate)
      : 0
    : foreignTotal;

  const landedSummary = draft.id
    ? computeIntakeLandedSummary(previewIntake, db.intakes, db.serviceReceipts || [], baseCurrency)
    : null;
  const lateNotices = Array.isArray(draft.lateCostNotices) ? draft.lateCostNotices : [];

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`${draft.id ? t('Edit') : t('+ New')} ${t('Purchase Receipt')}`}
      subtitle={t('Search items by name, set quantity and buying cost. Goods stay on the way until arrival note is created.')}
      maxWidth="max-w-5xl"
    >
      <div className="space-y-4">
        {/* Provider, Branch, Date, Currency & Exchange Rate */}
        <div className="grid sm:grid-cols-12 gap-3 text-sm">
          <div className="sm:col-span-5">
            <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
              {t('Provider')}
            </label>
            <AutoCompleteBox
              rows={providerAcRows}
              placeholder={t('Search provider')}
              defaultValue={selectedProvider ? selectedProvider.name : ''}
              onPick={(row) => setDraft((p) => ({ ...p, providerId: row.id }))}
            />
            {selectedProvider && (
              <div className="text-[11px] text-slate-500 mt-1">
                {t('Selected:')} <b>{selectedProvider.name}</b>
              </div>
            )}
          </div>
          <div className="sm:col-span-3">
            <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
              {t('Branch')}
            </label>
            <select
              value={draft.branchId}
              onChange={(e) => setDraft((p) => ({ ...p, branchId: e.target.value }))}
              className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm bg-white cursor-pointer"
            >
              {myBranches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-4">
            <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
              {t('Date')}
            </label>
            <input
              type="date"
              value={draft.date}
              onChange={(e) => setDraft((p) => ({ ...p, date: e.target.value }))}
              className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm bg-white"
            />
          </div>

          {/* Purchase Currency Dropdown + Exchange Rate beside it */}
          <div className="sm:col-span-5">
            <label
              htmlFor="purchase-currency-select"
              className="block text-xs font-semibold text-slate-700 uppercase mb-1"
            >
              {t('Purchase Currency')}
            </label>
            <div className="flex gap-2">
              <select
                id="purchase-currency-select"
                value={currencyMode === 'custom' ? '__custom__' : activeCurrency}
                onChange={(e) => handleCurrencySelectChange(e.target.value)}
                className="flex-1 border border-slate-300 rounded-xl px-3 py-2 text-sm bg-white cursor-pointer font-medium"
              >
                {currencyOptions.map((cur) => (
                  <option key={cur} value={cur}>
                    {cur}
                    {cur.toLowerCase() === baseCurrency.toLowerCase() ? ` (${t('Base')})` : ''}
                  </option>
                ))}
                <option value="__custom__">{t('Other currency...')}</option>
              </select>
              {currencyMode === 'custom' && (
                <input
                  type="text"
                  maxLength={20}
                  aria-label={t('Custom currency code')}
                  value={customCurrency}
                  onChange={(e) => handleCustomCurrencyChange(e.target.value)}
                  placeholder="e.g. TND"
                  className="w-28 border border-slate-300 rounded-xl px-2.5 py-2 text-sm bg-white font-mono uppercase"
                />
              )}
            </div>
          </div>

          <div className="sm:col-span-4">
            <label
              htmlFor="purchase-exchange-rate"
              className="block text-xs font-semibold text-slate-700 uppercase mb-1"
            >
              {t('Exchange Rate')}
            </label>
            <input
              id="purchase-exchange-rate"
              type="number"
              step="0.0001"
              min="0.0001"
              disabled={!foreignSelected}
              value={foreignSelected ? rateInput : '1'}
              onChange={(e) => handleRateChange(e.target.value)}
              placeholder={foreignSelected ? 'e.g. 5.20' : '1'}
              className={`w-full border rounded-xl px-3 py-2 text-sm tabular-nums ${
                foreignSelected
                  ? 'border-blue-300 bg-white text-slate-900 font-semibold'
                  : 'border-slate-200 bg-slate-100 text-slate-500 cursor-not-allowed'
              }`}
            />
            <div className="text-[11px] text-slate-500 mt-1">
              {foreignSelected
                ? `1 ${activeCurrency} = ${effectiveRate > 0 ? effectiveRate : '?'} ${baseCurrency}`
                : t('Base currency (rate 1)')}
            </div>
          </div>

          {foreignSelected && (
            <div className="sm:col-span-3 flex items-center">
              <div className="w-full rounded-xl bg-blue-50 border border-blue-200 px-3 py-2 text-xs text-blue-900">
                <div className="font-semibold text-[11px] uppercase text-blue-700">
                  {t('Booked AP & Stock')}
                </div>
                <div className="font-mono font-bold text-sm mt-0.5 tabular-nums">
                  {fmtWithCurrency(baseTotal, baseCurrency)}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Lines Table */}
        <div className="border border-slate-200 rounded-xl overflow-visible bg-white">
          <table className="w-full text-sm">
            <thead className="text-[11px] text-slate-500 uppercase bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="rounded-tl-xl text-left px-3 py-2.5 min-w-[180px]">{t('Item')}</th>
                <th className="text-center px-2 py-2.5 w-28">{t('Qty')}</th>
                <th className="text-center px-2 py-2.5 w-36">
                  {t('Buy price')} ({activeCurrency})
                </th>
                <th className="text-right px-3 py-2.5 w-36">
                  {t('Total')} ({activeCurrency})
                </th>
                <th className="rounded-tr-xl w-9 px-1"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {draft.lines.map((line, idx) => {
                const itemObj = db.items.find((i) => i.id === line.itemId);
                return (
                  <tr key={idx} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 [&>td]:align-top">
                    <td className="px-2.5 py-2">
                      <AutoCompleteBox
                        rows={itemAcRows}
                        placeholder={t('Item')}
                        defaultValue={itemObj ? itemObj.name : ''}
                        onPick={(row) => handlePickItem(idx, row.id)}
                      />
                      {line.itemId && (
                        <div className="text-[10px] text-slate-400 dark:text-slate-500 mt-1 flex items-center gap-2">
                          {itemObj?.sku && (
                            <span className="font-mono bg-slate-100 dark:bg-slate-800 px-1 py-0.2 rounded text-slate-600 dark:text-slate-300">
                              {itemObj.sku}
                            </span>
                          )}
                          <span>
                            {t('Stock:')} {stockOf(line.itemId, draft.branchId)}
                          </span>
                        </div>
                      )}
                    </td>
                    <td className="px-2 py-2">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={line.qty || ''}
                        onChange={(e) => handleLineChange(idx, { qty: +e.target.value })}
                        className="border border-slate-300 dark:border-slate-700 rounded-lg w-full min-w-[6rem] px-2.5 py-1.5 text-center text-sm tabular-nums bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100"
                      />
                    </td>
                    <td className="px-2 py-2">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={line.cost ?? ''}
                        onChange={(e) => handleLineChange(idx, { cost: +e.target.value })}
                        className="border border-slate-300 dark:border-slate-700 rounded-lg w-full min-w-[8rem] px-2.5 py-1.5 text-center text-sm tabular-nums bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100"
                      />
                    </td>
                    <td className="px-3 py-2 pt-3.5 text-right font-medium text-slate-700 dark:text-slate-200 text-sm tabular-nums whitespace-nowrap">
                      {fmt(r2((line.qty || 0) * (line.cost || 0)))} {activeCurrency}
                    </td>
                    <td className="px-1 py-2 pt-3 text-center">
                      <button
                        type="button"
                        onClick={() => handleRemoveLine(idx)}
                        className="text-slate-400 hover:text-rose-600 p-1 cursor-pointer transition-colors"
                        title={t('Remove row')}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Add line & Note */}
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <button
            type="button"
            onClick={handleAddLine}
            className="text-blue-600 hover:text-blue-800 font-semibold flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            {t('Add line')}
          </button>
          <div className="flex-1 min-w-[200px]">
            <input
              type="text"
              value={draft.note || ''}
              onChange={(e) => setDraft((p) => ({ ...p, note: e.target.value }))}
              placeholder={t('Note')}
              className="border border-slate-300 rounded-lg w-full px-3 py-1.5 text-xs"
            />
          </div>
        </div>

        {/* Accountant Late Shipping Cost Notices */}
        {lateNotices.length > 0 && (
          <div className="bg-amber-50 border border-amber-300 rounded-xl p-3 space-y-2 text-xs text-amber-950">
            <div className="flex items-center gap-2 font-bold text-amber-900">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
              <span>{t('Accountant Late Shipping Cost Notices')}</span>
            </div>
            <div className="space-y-1.5">
              {lateNotices.map((n) => (
                <div
                  key={n.id}
                  className="bg-white/80 border border-amber-200 rounded-lg px-2.5 py-2 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="space-y-0.5">
                    <div className="font-semibold text-amber-950">
                      <span className="font-mono">{n.serviceReceiptNo}</span> • {n.message}
                    </div>
                    <div className="text-[11px] text-amber-700">{fmtDateTime(n.ts)}</div>
                  </div>
                  <div className="font-mono font-bold text-amber-900 shrink-0">
                    {canViewCost()
                      ? `${n.addedBaseAmount >= 0 ? '+' : ''}${fmtWithCurrency(n.addedBaseAmount, baseCurrency)}`
                      : '***'}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Attached Shipping / Service Receipts & Landed Cost Summary */}
        {landedSummary && landedSummary.attachedServices.length > 0 && (
          <div className="bg-indigo-50/50 border border-indigo-200 rounded-xl p-3 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-bold text-indigo-900">
                <Truck className="w-4 h-4 text-indigo-600" />
                <span>{t('Attached Shipping & Service Costs')}</span>
              </div>
              <div className="font-mono font-bold text-indigo-900 tabular-nums">
                {canViewCost()
                  ? `${t('Landed Total')}: ${fmtWithCurrency(landedSummary.landedTotal, baseCurrency)}`
                  : '***'}
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {landedSummary.attachedServices.map(({ serviceReceipt: sr, allocatedToThisIntake }) => {
                const sp = db.customers.find((c) => c.id === sr.providerId);
                return (
                  <span
                    key={sr.id}
                    className="px-2 py-1 rounded-lg bg-white border border-indigo-200 text-indigo-900 font-medium"
                  >
                    <b className="font-mono">{sr.no}</b> ({sp?.name || '—'}):{' '}
                    {canViewCost() ? fmtWithCurrency(allocatedToThisIntake, baseCurrency) : '***'}
                  </span>
                );
              })}
            </div>
            <div className="overflow-x-auto border border-indigo-200 rounded-lg bg-white">
              <table className="w-full text-xs">
                <thead className="text-[10px] uppercase text-slate-500 bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-2.5 py-1.5">{t('Item')}</th>
                    <th className="text-center px-2 py-1.5">{t('Qty')}</th>
                    <th className="text-right px-2.5 py-1.5">{t('Goods / Unit')}</th>
                    <th className="text-right px-2.5 py-1.5">{t('Shipping / Unit')}</th>
                    <th className="text-right px-2.5 py-1.5">{t('Landed Unit Cost')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {Object.values(landedSummary.byItem).map((b) => {
                    const it = db.items.find((i) => i.id === b.itemId);
                    return (
                      <tr key={b.itemId}>
                        <td className="px-2.5 py-1.5 font-medium text-slate-800">{it?.name || '—'}</td>
                        <td className="px-2 py-1.5 text-center tabular-nums">{b.qty}</td>
                        <td className="px-2.5 py-1.5 text-right font-mono tabular-nums text-slate-600">
                          {canViewCost() ? r4(b.goodsUnitCost) : '***'}
                        </td>
                        <td className="px-2.5 py-1.5 text-right font-mono tabular-nums text-indigo-700">
                          {canViewCost() ? `+${r4(b.serviceUnitCost)}` : '***'}
                        </td>
                        <td className="px-2.5 py-1.5 text-right font-mono font-bold tabular-nums text-slate-900">
                          {canViewCost() ? `${r4(b.landedUnitCost)} ${baseCurrency}` : '***'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Total bar */}
        <div className="flex flex-wrap justify-between items-center gap-2 bg-slate-50 p-3 rounded-xl border border-slate-200">
          <span className="text-sm text-slate-500 font-medium">{t('Total:')}</span>
          <div className="text-right">
            <div className="text-lg font-bold text-slate-900 tabular-nums">
              {fmtWithCurrency(foreignTotal, activeCurrency)}
            </div>
            {foreignSelected && (
              <div className="text-xs text-slate-500 font-medium tabular-nums">
                {t('Base equivalent')}: {fmtWithCurrency(baseTotal, baseCurrency)} (@ {effectiveRate || '?'})
              </div>
            )}
          </div>
        </div>

        {/* Actions */}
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
            {t('Save   Items on the Way')}
          </button>
        </div>
      </div>
    </Modal>
  );
};
