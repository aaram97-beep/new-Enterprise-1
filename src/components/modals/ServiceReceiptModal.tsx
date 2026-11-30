import React, { useEffect, useMemo, useState } from 'react';
import { useIMS } from '../../context/IMSContext';
import { Modal } from '../common/Modal';
import { AutoCompleteBox } from '../common/AutoCompleteBox';
import { fmt, fmtDate, r2, todayStr, uid } from '../../utils/formatters';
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
import {
  canActAsService,
  formatAccountTypeLabel,
  resolveAccountType,
} from '../../utils/accountRoles';
import { intakeTotal } from '../../utils/calculations';
import {
  allocateServiceReceipt,
  r4,
  serviceReceiptBaseTotal,
  serviceReceiptForeignTotal,
} from '../../utils/landedCost';
import type {
  ServiceAllocationMethod,
  ServiceReceipt,
  ServiceReceiptLine,
} from '../../types';
import { AlertTriangle, Plus, Trash2, Truck } from 'lucide-react';

interface ServiceReceiptModalProps {
  isOpen: boolean;
  onClose: () => void;
  serviceReceipt: ServiceReceipt;
}

export const ServiceReceiptModal: React.FC<ServiceReceiptModalProps> = ({
  isOpen,
  onClose,
  serviceReceipt,
}) => {
  const { db, branchId, myBranches, sessionUser, saveServiceReceipt, nextNo, toastMsg, t } = useIMS();
  const baseCurrency = resolveBaseCurrency(db);
  const [draft, setDraft] = useState<ServiceReceipt>(serviceReceipt);
  const [currencyMode, setCurrencyMode] = useState<'preset' | 'custom'>('preset');
  const [customCurrency, setCustomCurrency] = useState<string>('');
  const [rateInput, setRateInput] = useState<string>('1');
  const [purchaseSearch, setPurchaseSearch] = useState<string>('');

  const currencyOptions = getCurrencyOptions(
    baseCurrency,
    db.intakes,
    db.serviceReceipts || []
  );

  useEffect(() => {
    if (!isOpen) return;
    const initCurrency = intakeCurrency(serviceReceipt, baseCurrency);
    const initForeign = isForeignIntake({ currency: initCurrency }, baseCurrency);
    const initRate = initForeign ? intakeExchangeRate(serviceReceipt, baseCurrency) : 1;
    const inOptions = currencyOptions.some(
      (c) => c.toLowerCase() === initCurrency.toLowerCase()
    );

    setDraft({
      ...serviceReceipt,
      branchId: serviceReceipt.branchId || (branchId === 'all' ? (myBranches[0]?.id || 'b1') : branchId),
      date: serviceReceipt.date || todayStr(),
      intakeIds: Array.isArray(serviceReceipt.intakeIds) ? [...serviceReceipt.intakeIds] : [],
      allocationMethod: serviceReceipt.allocationMethod === 'qty' ? 'qty' : 'value',
      currency: initCurrency,
      exchangeRate: initRate,
      lines: serviceReceipt.lines?.length
        ? serviceReceipt.lines.map((l) => ({
            description: l.description || '',
            amount: l.amount ?? 0,
          }))
        : [{ description: '', amount: 0 }],
    });

    if (inOptions) {
      setCurrencyMode('preset');
      setCustomCurrency('');
    } else {
      setCurrencyMode('custom');
      setCustomCurrency(initCurrency);
    }
    setRateInput(String(initRate));
    setPurchaseSearch('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serviceReceipt, branchId, isOpen, baseCurrency]);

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

  const serviceAcRows = db.customers
    .filter((c) => canActAsService(c))
    .map((c) => {
      const role = resolveAccountType(c);
      return {
        id: c.id,
        label: c.name,
        sub: `${c.phone || ''}${c.phone ? ' • ' : ''}${t(formatAccountTypeLabel(role))}`.trim(),
        code: c.phone || '',
      };
    });

  const selectedProvider = db.customers.find((c) => c.id === draft.providerId);
  const customerName = (id: string) => (db.customers.find((c) => c.id === id) || {}).name || '—';
  const itemName = (id: string) => (db.items.find((i) => i.id === id) || {}).name || '—';
  const branchName = (id: string) => (db.branches.find((b) => b.id === id) || {}).name || '—';

  const handleCurrencySelectChange = (val: string) => {
    if (val === '__custom__') {
      setCurrencyMode('custom');
      const nextCustom = customCurrency || '';
      setDraft((p) => ({ ...p, currency: nextCustom || baseCurrency }));
      if (rateInput === '1' || !rateInput) setRateInput('');
      return;
    }
    setCurrencyMode('preset');
    setCustomCurrency('');
    const nextIsForeign = val.toLowerCase() !== baseCurrency.toLowerCase();
    const nextRate = nextIsForeign
      ? parsedRate > 0 && val.toLowerCase() === (draft.currency || '').toLowerCase()
        ? parsedRate
        : val.toLowerCase() === (serviceReceipt.currency || '').toLowerCase() &&
          (serviceReceipt.exchangeRate || 0) > 0
        ? serviceReceipt.exchangeRate!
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

  const handleLineChange = (index: number, patch: Partial<ServiceReceiptLine>) => {
    setDraft((prev) => {
      const lines = [...prev.lines];
      lines[index] = { ...lines[index], ...patch };
      return { ...prev, lines };
    });
  };

  const handleAddLine = () => {
    setDraft((prev) => ({
      ...prev,
      lines: [...prev.lines, { description: '', amount: 0 }],
    }));
  };

  const handleRemoveLine = (index: number) => {
    setDraft((prev) => ({
      ...prev,
      lines:
        prev.lines.length > 1
          ? prev.lines.filter((_, i) => i !== index)
          : [{ description: '', amount: 0 }],
    }));
  };

  const toggleIntake = (intakeId: string) => {
    setDraft((prev) => {
      const current = new Set(prev.intakeIds || []);
      if (current.has(intakeId)) current.delete(intakeId);
      else current.add(intakeId);
      return { ...prev, intakeIds: Array.from(current) };
    });
  };

  // Purchases available to attach (across all suppliers!)
  const visibleIntakes = useMemo(() => {
    const allowedBranches =
      !sessionUser || sessionUser.role === 'admin'
        ? null
        : new Set(sessionUser.branchIds || []);
    const selectedSet = new Set(draft.intakeIds || []);
    const pq = purchaseSearch.trim().toLowerCase();

    return db.intakes
      .filter((p) => {
        if (allowedBranches && !allowedBranches.has(p.branchId) && !selectedSet.has(p.id)) {
          return false;
        }
        if (!pq) return true;
        const supName = customerName(p.providerId).toLowerCase();
        const itemsText = (p.lines || []).map((l) => itemName(l.itemId)).join(' ').toLowerCase();
        return (
          p.no.toLowerCase().includes(pq) ||
          supName.includes(pq) ||
          branchName(p.branchId).toLowerCase().includes(pq) ||
          itemsText.includes(pq)
        );
      })
      .slice()
      .reverse();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db.intakes, db.customers, db.branches, db.items, sessionUser, draft.intakeIds, purchaseSearch]);

  // Detect any selected purchases whose items already arrived and sold (late shipping notice trigger)
  const lateImpactIntakes = useMemo(() => {
    const selectedIds = draft.intakeIds || [];
    return selectedIds
      .map((iid) => {
        const intake = db.intakes.find((x) => x.id === iid);
        if (!intake) return null;
        const arrs = db.arrivals.filter((a) => a.intakeId === iid);
        const arrivedQty = r2(
          arrs.reduce(
            (sum, a) => sum + (a.lines || []).reduce((y, l) => y + (+l.qty || 0), 0),
            0
          )
        );
        if (arrivedQty <= 0.005) return null;

        const arrIdSet = new Set(arrs.map((a) => a.id));
        const stockIdSet = new Set(
          db.stocks
            .filter((s) => s.intakeId === iid || (s.arrivalId && arrIdSet.has(s.arrivalId)))
            .map((s) => s.id)
        );
        const soldQty = r2(
          db.deliveries.reduce(
            (sum, d) =>
              sum +
              (d.lines || [])
                .filter(
                  (l) =>
                    l.intakeId === iid ||
                    (l.arrivalId && arrIdSet.has(l.arrivalId)) ||
                    (l.stockId && stockIdSet.has(l.stockId))
                )
                .reduce((y, l) => y + (+l.qty || 0), 0),
            0
          )
        );
        if (soldQty <= 0.005) return null;
        return { intake, arrivedQty, soldQty };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [draft.intakeIds, db.intakes, db.arrivals, db.stocks, db.deliveries]);

  const previewSrv: ServiceReceipt = {
    ...draft,
    currency: foreignSelected ? activeCurrency : undefined,
    exchangeRate: foreignSelected ? effectiveRate : 1,
    lines: draft.lines.map((l) => ({
      description: (l.description || '').trim() || t('Shipping / Service Fee'),
      amount: r2(l.amount),
    })),
  };
  const foreignTotal = serviceReceiptForeignTotal(previewSrv);
  const baseTotal = foreignSelected
    ? effectiveRate > 0
      ? serviceReceiptBaseTotal(previewSrv, baseCurrency)
      : 0
    : foreignTotal;

  const allocationPreview = useMemo(() => {
    if (!(draft.intakeIds || []).length || baseTotal <= 0.005) return null;
    return allocateServiceReceipt(previewSrv, db.intakes, baseCurrency);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.intakeIds, draft.allocationMethod, draft.lines, activeCurrency, effectiveRate, baseTotal, db.intakes, baseCurrency]);

  const handleSave = () => {
    if (!draft.providerId) {
      toastMsg(t('Choose a service provider first'), 'error');
      return;
    }
    if (!canActAsService(selectedProvider)) {
      toastMsg(t('This account is not a Service Provider'), 'error');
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

    const validLines = draft.lines
      .filter((l) => r2(l.amount) > 0.005)
      .map((l) => ({
        description: (l.description || '').trim() || t('Shipping / Service Fee'),
        amount: r2(l.amount),
      }));

    if (!validLines.length) {
      toastMsg(t('Add at least one fee line with an amount greater than zero'), 'error');
      return;
    }

    const bId = draft.branchId || (branchId === 'all' ? (myBranches[0]?.id || 'b1') : branchId);
    const rec: ServiceReceipt = {
      id: draft.id || uid(),
      no: draft.no || nextNo(bId, 'SRV'),
      date: draft.date || todayStr(),
      providerId: draft.providerId,
      branchId: bId,
      intakeIds: Array.from(new Set((draft.intakeIds || []).filter(Boolean))),
      allocationMethod: draft.allocationMethod === 'qty' ? 'qty' : 'value',
      note: (draft.note || '').trim(),
      lines: validLines,
      total: 0,
    };

    if (foreignSelected) {
      rec.currency = activeCurrency.slice(0, 20);
      rec.exchangeRate = effectiveRate;
      rec.foreignTotal = serviceReceiptForeignTotal(rec);
    }

    rec.total = serviceReceiptBaseTotal(rec, baseCurrency);
    const res = saveServiceReceipt(rec);
    if (res.ok) onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`${draft.id ? t('Edit') : t('+ New')} ${t('Service Receipt')}`}
      subtitle={t('Record freight, customs, or delivery bills from a service provider and attach them to one or more purchase receipts.')}
      maxWidth="max-w-5xl"
    >
      <div className="space-y-4">
        {/* Provider, Branch, Date, Currency & Exchange Rate */}
        <div className="grid sm:grid-cols-12 gap-3 text-sm">
          <div className="sm:col-span-5">
            <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
              {t('Service Provider')} *
            </label>
            <AutoCompleteBox
              rows={serviceAcRows}
              placeholder={t('Search service provider')}
              defaultValue={selectedProvider ? selectedProvider.name : ''}
              onPick={(row) => setDraft((p) => ({ ...p, providerId: row.id }))}
            />
            {serviceAcRows.length === 0 ? (
              <div className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1 mt-1">
                {t('No service providers yet. Set an account Type to "Service Provider" in Customers & Providers.')}
              </div>
            ) : (
              selectedProvider && (
                <div className="text-[11px] text-slate-500 mt-1">
                  {t('Selected:')} <b>{selectedProvider.name}</b>
                </div>
              )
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

          <div className="sm:col-span-5">
            <label
              htmlFor="service-currency-select"
              className="block text-xs font-semibold text-slate-700 uppercase mb-1"
            >
              {t('Billing Currency')}
            </label>
            <div className="flex gap-2">
              <select
                id="service-currency-select"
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
                  placeholder="e.g. EUR"
                  className="w-28 border border-slate-300 rounded-xl px-2.5 py-2 text-sm bg-white font-mono uppercase"
                />
              )}
            </div>
          </div>

          <div className="sm:col-span-4">
            <label
              htmlFor="service-exchange-rate"
              className="block text-xs font-semibold text-slate-700 uppercase mb-1"
            >
              {t('Exchange Rate')}
            </label>
            <input
              id="service-exchange-rate"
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

          <div className="sm:col-span-3">
            <label
              htmlFor="service-allocation-method"
              className="block text-xs font-semibold text-slate-700 uppercase mb-1"
            >
              {t('Allocation Method')}
            </label>
            <select
              id="service-allocation-method"
              value={draft.allocationMethod || 'value'}
              onChange={(e) =>
                setDraft((p) => ({
                  ...p,
                  allocationMethod: e.target.value as ServiceAllocationMethod,
                }))
              }
              className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm bg-white cursor-pointer"
            >
              <option value="value">{t('By Value (proportional)')}</option>
              <option value="qty">{t('By Qty (per unit)')}</option>
            </select>
          </div>
        </div>

        {/* Fee Lines Table */}
        <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
          <table className="w-full text-sm">
            <thead className="text-[11px] text-slate-500 uppercase bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="text-left px-3 py-2.5">{t('Service / Charge Description')}</th>
                <th className="text-right px-3 py-2.5 w-44">
                  {t('Amount')} ({activeCurrency})
                </th>
                <th className="w-10 px-1"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {draft.lines.map((line, idx) => (
                <tr key={idx} className="hover:bg-slate-50/70">
                  <td className="px-3 py-2">
                    <input
                      type="text"
                      value={line.description}
                      onChange={(e) => handleLineChange(idx, { description: e.target.value })}
                      placeholder={t('e.g. Ocean Freight, Domestic Delivery, Customs Clearance')}
                      className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm bg-white"
                    />
                  </td>
                  <td className="px-3 py-2">
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      aria-label={`${t('Amount')} ${idx + 1}`}
                      value={line.amount || ''}
                      onChange={(e) => handleLineChange(idx, { amount: +e.target.value })}
                      className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-right text-sm font-semibold tabular-nums bg-white"
                    />
                  </td>
                  <td className="px-1 py-2 text-center">
                    <button
                      type="button"
                      onClick={() => handleRemoveLine(idx)}
                      className="text-slate-400 hover:text-rose-600 p-1 cursor-pointer"
                      title={t('Remove row')}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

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
              placeholder={t('Container / Waybill / Reference note')}
              className="border border-slate-300 rounded-lg w-full px-3 py-1.5 text-xs bg-white"
            />
          </div>
        </div>

        {/* Linked Purchase Receipts (Option B Multi-Supplier Shipment) */}
        <div className="border border-slate-200 rounded-xl p-3.5 bg-slate-50/70 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Truck className="w-4 h-4 text-indigo-600" />
              <span className="text-xs font-bold uppercase tracking-wide text-slate-800">
                {t('Attach to Purchase Receipts')} ({(draft.intakeIds || []).length})
              </span>
            </div>
            <input
              type="text"
              value={purchaseSearch}
              onChange={(e) => setPurchaseSearch(e.target.value)}
              placeholder={t('Filter purchases by receipt no / supplier / item')}
              className="border border-slate-300 rounded-lg px-2.5 py-1 text-xs bg-white w-full sm:w-64"
            />
          </div>

          <div className="max-h-44 overflow-y-auto border border-slate-200 rounded-lg bg-white divide-y divide-slate-100">
            {visibleIntakes.map((p) => {
              const checked = (draft.intakeIds || []).includes(p.id);
              const goodsBase = intakeTotal(p, baseCurrency);
              return (
                <label
                  key={p.id}
                  className={`flex items-center justify-between gap-3 px-3 py-2 text-xs cursor-pointer hover:bg-slate-50 ${
                    checked ? 'bg-indigo-50/70' : ''
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleIntake(p.id)}
                      className="rounded border-slate-300 text-indigo-600 cursor-pointer"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono font-bold text-slate-900">{p.no}</span>
                        <span className="font-medium text-slate-800">{customerName(p.providerId)}</span>
                        <span className="text-slate-400">• {fmtDate(p.date)}</span>
                        <span className="text-slate-400">• {branchName(p.branchId)}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {(p.lines || []).map((l) => `${itemName(l.itemId)} ×${l.qty}`).join(', ')}
                      </div>
                    </div>
                  </div>
                  <div className="shrink-0 font-mono font-semibold text-slate-700 tabular-nums">
                    {fmtWithCurrency(goodsBase, baseCurrency)}
                  </div>
                </label>
              );
            })}
            {visibleIntakes.length === 0 && (
              <div className="p-4 text-center text-xs text-slate-400">
                {t('No purchase receipts found.')}
              </div>
            )}
          </div>

          {(draft.intakeIds || []).length === 0 ? (
            <div className="text-[11px] text-slate-600 bg-white border border-slate-200 rounded-lg px-3 py-2">
              {t('No purchase receipts attached — this receipt will be recorded as an Operating Expense instead of Inventory landed cost.')}
            </div>
          ) : (
            lateImpactIntakes.length > 0 && (
              <div className="bg-amber-50 border border-amber-300 rounded-xl px-3 py-2.5 text-xs text-amber-900 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-bold">
                    {t('Late Shipping Bill Notice Will Be Recorded')}
                  </div>
                  <p className="text-[11px] leading-relaxed">
                    {t('Some selected purchase items have already arrived and been sold/delivered. Saving this bill will recalculate landed costs across ALL units in those purchases and attach an accountant notice to:')}{' '}
                    <b>
                      {lateImpactIntakes
                        .map((x) => `${x.intake.no} (${x.soldQty} sold)`)
                        .join(', ')}
                    </b>
                  </p>
                </div>
              </div>
            )
          )}
        </div>

        {/* Live Landed Allocation Preview */}
        {allocationPreview && allocationPreview.targets.length > 0 && (
          <div className="border border-indigo-200 rounded-xl overflow-hidden bg-indigo-50/30">
            <div className="px-3 py-2 bg-indigo-50 border-b border-indigo-200 text-[11px] font-bold uppercase tracking-wide text-indigo-900">
              {t('Shipping Allocation Preview')} ({draft.allocationMethod === 'qty' ? t('By Qty') : t('By Value')})
            </div>
            <div className="overflow-x-auto max-h-40">
              <table className="w-full text-xs">
                <thead className="text-[10px] uppercase text-slate-500 bg-white border-b border-slate-200">
                  <tr>
                    <th className="text-left px-3 py-1.5">{t('Purchase')}</th>
                    <th className="text-left px-3 py-1.5">{t('Item')}</th>
                    <th className="text-center px-2 py-1.5">{t('Qty')}</th>
                    <th className="text-right px-3 py-1.5">{t('Goods Base')}</th>
                    <th className="text-right px-3 py-1.5">{t('Shipping Added')}</th>
                    <th className="text-right px-3 py-1.5">{t('+ Shipping / Unit')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {allocationPreview.targets.map((tgt, idx) => (
                    <tr key={`${tgt.intakeId}-${tgt.itemId}-${idx}`}>
                      <td className="px-3 py-1.5 font-mono font-semibold text-slate-800">{tgt.intakeNo}</td>
                      <td className="px-3 py-1.5 text-slate-700">{itemName(tgt.itemId)}</td>
                      <td className="px-2 py-1.5 text-center tabular-nums">{tgt.qty}</td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-600">
                        {fmtWithCurrency(tgt.goodsBaseValue, baseCurrency)}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono font-semibold text-indigo-700 tabular-nums">
                        +{fmtWithCurrency(tgt.allocatedBaseCost, baseCurrency)}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-slate-700 tabular-nums">
                        +{r4(tgt.allocatedPerUnit)} {baseCurrency}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Total Bar */}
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
            className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold shadow-md shadow-indigo-500/20 cursor-pointer"
          >
            {t('Save Service Receipt')}
          </button>
        </div>
      </div>
    </Modal>
  );
};
