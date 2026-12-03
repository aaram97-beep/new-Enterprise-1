import React, { useState, useEffect, useMemo } from 'react';
import { useIMS } from '../../context/IMSContext';
import { Modal } from '../common/Modal';
import { AutoCompleteBox } from '../common/AutoCompleteBox';
import { r2, fmt, fmtDate, todayStr, addDays, uid, parseDiscountInput } from '../../utils/formatters';
import {
  invBalance,
  intakeBalance,
  intakeForeignBalance,
  serviceReceiptBalance,
  serviceReceiptForeignBalance,
  custBalance,
  accBalance,
  openingBalanceRemaining,
  supplierNativeBalances,
} from '../../utils/calculations';
import {
  computeIntakeAllocationSettlement,
  fmtWithCurrency,
  intakeCurrency,
  intakeExchangeRate,
  isForeignIntake,
  resolveBaseCurrency,
  roundRate,
} from '../../utils/currency';
import {
  canDoMoneyMove,
  canMakePayment,
  canReceivePayment,
  formatAccountTypeLabel,
  resolveAccountType,
} from '../../utils/accountRoles';
import type { Intake, ServiceReceipt, Payment, PaymentAllocation, CheckDoc } from '../../types';
import { Plus, Trash2 } from 'lucide-react';

interface PaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  payment?: Payment | null;
  initialCustomer?: string | null;
  initialDirection?: 'in' | 'out';
  initialAmount?: number;
  initialNote?: string;
  lockedCustomer?: boolean;
  initialDocId?: string;
}

interface PaymentAllocationLine {
  id: string;
  docKey: string; // '' | 'opening' | invoiceId | intakeId | serviceReceiptId
  amount: number | '';
  foreignAmount: number | '';
  exchangeRate: string;
}

export const PaymentModal: React.FC<PaymentModalProps> = ({
  isOpen,
  onClose,
  payment = null,
  initialCustomer = null,
  initialDirection = 'in',
  initialAmount = 0,
  initialNote = '',
  lockedCustomer = false,
  initialDocId,
}) => {
  const { db, branchId, confirmPayment, saveCheck, canAccess, nextNo, toastMsg, t } = useIMS();
  const isEdit = Boolean(payment?.id);
  const evalDb = useMemo(
    () =>
      isEdit && payment
        ? { ...db, payments: db.payments.filter((p) => p.id !== payment.id) }
        : db,
    [db, isEdit, payment]
  );
  const baseCurrency = resolveBaseCurrency(db);
  const canUseChecks = canAccess('checks');
  const [dir, setDir] = useState<'in' | 'out'>(initialDirection);
  const [customerId, setCustomerId] = useState<string | null>(initialCustomer);
  const [lines, setLines] = useState<PaymentAllocationLine[]>([
    { id: uid(), docKey: '', amount: '', foreignAmount: '', exchangeRate: '' },
  ]);
  const [disc, setDisc] = useState<number>(0);
  const [date, setDate] = useState<string>(todayStr());
  const [method, setMethod] = useState<string>('cash');
  const [accountId, setAccountId] = useState<string>('');
  const [note, setNote] = useState<string>(initialNote);

  // Check / Gov Officer fields
  const [checkNo, setCheckNo] = useState<string>('');
  const [checkDrawerType, setCheckDrawerType] = useState<'bank' | 'officer'>('bank');
  const [bankOrOfficer, setBankOrOfficer] = useState<string>('');
  const [checkDueDate, setCheckDueDate] = useState<string>(addDays(todayStr(), 30));

  const cashAccounts = db.accounts.filter((a) => a.type === 'cashbox');
  const bankAccounts = db.accounts.filter((a) => a.type === 'bank');
  const chequesAccount = db.accounts.find((a) => a.type === 'cheques');

  useEffect(() => {
    if (!isOpen) return;

    if (payment && payment.id) {
      const m = payment.method || 'cash';
      setDir(payment.dir === 'out' ? 'out' : 'in');
      setCustomerId(payment.customerId || null);
      setDisc(payment.disc || 0);
      setDate(payment.date || todayStr());
      setMethod(m);

      const rawNote = payment.note || '';
      const chkMatch = rawNote.match(/(?:\s*•\s*)?(?:Check No|رقم الشيك):\s*([^\s•]+)\s*$/i);
      if (m === 'check' && chkMatch) {
        setCheckNo(chkMatch[1]);
        setNote(rawNote.slice(0, chkMatch.index).trim());
      } else {
        setCheckNo('');
        setNote(rawNote);
      }
      setCheckDrawerType('bank');
      setBankOrOfficer('');
      setCheckDueDate(addDays(todayStr(), 30));

      const hasValidAcc = Boolean(
        payment.accountId && db.accounts.some((a) => a.id === payment.accountId)
      );
      if (hasValidAcc) {
        setAccountId(payment.accountId!);
      } else if (m === 'cash') {
        const defCash =
          db.accounts.find((a) => a.type === 'cashbox' && a.branchId === (payment.branchId || branchId)) ||
          db.accounts.find((a) => a.type === 'cashbox') ||
          db.accounts[0];
        setAccountId(defCash ? defCash.id : '');
      } else if (m === 'bank') {
        const defBank = db.accounts.find((a) => a.type === 'bank');
        setAccountId(defBank ? defBank.id : '');
      } else if (m === 'check') {
        const defCheq = db.accounts.find((a) => a.type === 'cheques');
        setAccountId(defCheq ? defCheq.id : '');
      } else {
        setAccountId('');
      }

      const allocs = payment.allocs || [];
      const mapped: PaymentAllocationLine[] = allocs.map((a) => ({
        id: uid(),
        docKey: a.type === 'opening' ? 'opening' : a.docId,
        amount: r2(+a.amount || 0),
        foreignAmount: a.foreignAmount != null ? r2(+a.foreignAmount) : '',
        exchangeRate: a.exchangeRate != null ? String(a.exchangeRate) : '',
      }));
      const allocSum = r2(allocs.reduce((sum, a) => sum + (+a.amount || 0), 0));
      const expectedGross = r2((+payment.amount || 0) + (+payment.disc || 0));
      const unalloc = r2(expectedGross - allocSum);
      if (unalloc > 0.005) {
        mapped.push({
          id: uid(),
          docKey: '',
          amount: unalloc,
          foreignAmount: '',
          exchangeRate: '',
        });
      }
      setLines(
        mapped.length > 0
          ? mapped
          : [{ id: uid(), docKey: '', amount: '', foreignAmount: '', exchangeRate: '' }]
      );
      return;
    }

    setDir(initialDirection);
    setCustomerId(initialCustomer);
    setDisc(0);
    setDate(todayStr());
    setMethod('cash');
    setNote(initialNote);

    setCheckNo('');
    setCheckDrawerType('bank');
    setBankOrOfficer('');
    setCheckDueDate(addDays(todayStr(), 30));

    const defaultAcc =
      db.accounts.find((a) => a.type === 'cashbox' && a.branchId === branchId) ||
      db.accounts.find((a) => a.type === 'cashbox') ||
      db.accounts[0];
    if (defaultAcc) setAccountId(defaultAcc.id);

    // Pre-select document if opened directly for an invoice / intake / service receipt
    let preselectedDocKey = initialDocId || '';
    if (!preselectedDocKey && initialCustomer && initialNote) {
      const match = initialNote.match(/For\s+([^\s]+)/i);
      if (match) {
        const docNo = match[1].toUpperCase();
        const pool =
          initialDirection === 'in'
            ? db.invoices
            : [...db.intakes, ...(db.serviceReceipts || [])];
        const found = pool.find((d) => (d.no || '').toUpperCase() === docNo);
        if (found) {
          preselectedDocKey = found.id;
        }
      }
    }

    let initForeignAmount: number | '' = '';
    let initRate = '';
    let initBaseAmount: number | '' = initialAmount > 0 ? initialAmount : '';

    if (preselectedDocKey && initialDirection === 'out') {
      const foundIntake = db.intakes.find((i) => i.id === preselectedDocKey);
      const foundService = (db.serviceReceipts || []).find((s) => s.id === preselectedDocKey);
      const fxDoc = foundIntake || foundService;
      if (fxDoc && isForeignIntake(fxDoc, baseCurrency)) {
        const bRate = intakeExchangeRate(fxDoc, baseCurrency);
        const fBal = foundIntake
          ? intakeForeignBalance(evalDb, foundIntake)
          : serviceReceiptForeignBalance(evalDb, foundService!);
        initRate = String(bRate);
        if (initialAmount > 0) {
          initForeignAmount = fBal > 0.005 ? fBal : r2(initialAmount / bRate);
          initBaseAmount = r2(Number(initForeignAmount) * bRate);
        }
      }
    }

    setLines([
      {
        id: uid(),
        docKey: preselectedDocKey,
        amount: initBaseAmount,
        foreignAmount: initForeignAmount,
        exchangeRate: initRate,
      },
    ]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    payment,
    initialCustomer,
    initialDirection,
    initialAmount,
    initialNote,
    initialDocId,
    branchId,
    baseCurrency,
    db.accounts,
    db.invoices,
    db.intakes,
    db.serviceReceipts,
    isOpen,
  ]);

  const custAcRows = db.customers
    .filter((c) => (dir === 'in' ? canReceivePayment(c) : canMakePayment(c)))
    .map((c) => {
      const role = resolveAccountType(c);
      const roleNote = role !== 'customer' ? `   ${t(formatAccountTypeLabel(role))}` : '';
      return {
        id: c.id,
        label: c.name,
        sub: `${c.phone || ''}${roleNote}`.trim(),
        code: c.phone || '',
      };
    });

  const selectedCustomer = db.customers.find((c) => c.id === customerId);
  const nativePayables =
    dir === 'out' && selectedCustomer
      ? supplierNativeBalances(evalDb, selectedCustomer.id).filter((b) => b.isForeign)
      : [];

  // Available open documents and opening balance for the selected customer
  const availableDocs = () => {
    if (!customerId) return [];
    const docs: {
      id: string;
      no: string;
      date?: string;
      balance: number;
      foreignBalance?: number;
      currency?: string;
      bookingRate?: number;
      isForeign?: boolean;
      intake?: Intake;
      service?: ServiceReceipt;
      type: 'invoice' | 'intake' | 'service' | 'opening';
      label: string;
    }[] = [];

    // 1. Opening balance debt (if any remains)
    const openRem = openingBalanceRemaining(evalDb, selectedCustomer);
    if (openRem > 0.005) {
      docs.push({
        id: 'opening',
        no: t('Opening Balance'),
        balance: openRem,
        type: 'opening',
        label: `${t('Opening Balance')} • ${t('Balance Due')}: ${fmtWithCurrency(openRem, baseCurrency)}`,
      });
    }

    // 2. Open invoices or buying/service receipts
    if (dir === 'in') {
      db.invoices.forEach((s) => {
        if (s.customerId === customerId) {
          const b = invBalance(evalDb, s);
          if (b > 0.005) {
            docs.push({
              id: s.id,
              no: s.no,
              date: s.date,
              balance: b,
              type: 'invoice',
              label: `${s.no} • ${fmtDate(s.date)} • ${t('Balance Due')}: ${fmt(b)}`,
            });
          }
        }
      });
    } else {
      db.intakes.forEach((p) => {
        if (p.providerId === customerId) {
          const isForeign = isForeignIntake(p, baseCurrency);
          const fBal = intakeForeignBalance(evalDb, p);
          const bBal = intakeBalance(evalDb, p);
          if ((isForeign ? fBal : bBal) > 0.005) {
            const cur = intakeCurrency(p, baseCurrency);
            const bRate = intakeExchangeRate(p, baseCurrency);
            docs.push({
              id: p.id,
              no: p.no,
              date: p.date,
              balance: bBal,
              foreignBalance: fBal,
              currency: cur,
              bookingRate: bRate,
              isForeign,
              intake: p,
              type: 'intake',
              label: isForeign
                ? `${p.no} • ${fmtDate(p.date)} • ${t('Balance Due')}: ${fmtWithCurrency(fBal, cur)} (= ${fmtWithCurrency(bBal, baseCurrency)} @ ${bRate})`
                : `${p.no} • ${fmtDate(p.date)} • ${t('Balance Due')}: ${fmt(bBal)}`,
            });
          }
        }
      });

      (db.serviceReceipts || []).forEach((sr) => {
        if (sr.providerId === customerId) {
          const isForeign = isForeignIntake(sr, baseCurrency);
          const fBal = serviceReceiptForeignBalance(evalDb, sr);
          const bBal = serviceReceiptBalance(evalDb, sr);
          if ((isForeign ? fBal : bBal) > 0.005) {
            const cur = intakeCurrency(sr, baseCurrency);
            const bRate = intakeExchangeRate(sr, baseCurrency);
            docs.push({
              id: sr.id,
              no: sr.no,
              date: sr.date,
              balance: bBal,
              foreignBalance: fBal,
              currency: cur,
              bookingRate: bRate,
              isForeign,
              service: sr,
              type: 'service',
              label: isForeign
                ? `${sr.no} (${t('Service')}) • ${fmtDate(sr.date)} • ${t('Balance Due')}: ${fmtWithCurrency(fBal, cur)} (= ${fmtWithCurrency(bBal, baseCurrency)} @ ${bRate})`
                : `${sr.no} (${t('Service')}) • ${fmtDate(sr.date)} • ${t('Balance Due')}: ${fmt(bBal)}`,
            });
          }
        }
      });
    }

    return docs.sort((a, b) => {
      if (a.id === 'opening') return -1;
      if (b.id === 'opening') return 1;
      return (a.date || '').localeCompare(b.date || '');
    });
  };

  const availableDocsList = availableDocs();

  const handleDirChange = (newDir: 'in' | 'out') => {
    if (lockedCustomer && selectedCustomer && !canDoMoneyMove(selectedCustomer, newDir)) {
      toastMsg(
        t(
          newDir === 'in'
            ? 'This account is not allowed to receive payments'
            : 'This account is not allowed to make payments'
        ),
        'error'
      );
      return;
    }
    setDir(newDir);
    if (!lockedCustomer && selectedCustomer && !canDoMoneyMove(selectedCustomer, newDir)) {
      setCustomerId(null);
    }
    setLines([{ id: uid(), docKey: '', amount: '', foreignAmount: '', exchangeRate: '' }]);
  };

  const handlePickCustomer = (newCustId: string) => {
    setCustomerId(newCustId);
    setLines([{ id: uid(), docKey: '', amount: '', foreignAmount: '', exchangeRate: '' }]);
  };

  const handleLineDocChange = (lineId: string, newDocKey: string) => {
    const pickedDoc = availableDocsList.find((d) => d.id === newDocKey);
    // Preserve user's entered amount without auto-filling empty amounts
    setLines((prev) =>
      prev.map((l) => {
        if (l.id !== lineId) return l;
        if (pickedDoc?.isForeign && pickedDoc.bookingRate) {
          const rate = pickedDoc.bookingRate;
          const nextForeign =
            l.amount !== '' && +l.amount > 0 ? r2(+l.amount / rate) : '';
          return {
            ...l,
            docKey: newDocKey,
            exchangeRate: String(rate),
            foreignAmount: nextForeign,
          };
        }
        return {
          ...l,
          docKey: newDocKey,
          foreignAmount: '',
          exchangeRate: '',
        };
      })
    );
  };

  const handleLineAmountChange = (lineId: string, val: string) => {
    const parsed = val === '' ? '' : Math.max(0, +val);
    setLines((prev) =>
      prev.map((l) => (l.id === lineId ? { ...l, amount: parsed } : l))
    );
  };

  const handleForeignLineChange = (
    lineId: string,
    patch: { foreignAmount?: string; exchangeRate?: string }
  ) => {
    setLines((prev) =>
      prev.map((l) => {
        if (l.id !== lineId) return l;
        const nextForeignRaw =
          patch.foreignAmount !== undefined
            ? patch.foreignAmount === ''
              ? ''
              : Math.max(0, +patch.foreignAmount)
            : l.foreignAmount;
        const nextRateStr =
          patch.exchangeRate !== undefined ? patch.exchangeRate : l.exchangeRate;
        const rateNum = Number(nextRateStr);
        const nextBase =
          nextForeignRaw !== '' && Number.isFinite(rateNum) && rateNum > 0
            ? r2(Number(nextForeignRaw) * roundRate(rateNum))
            : nextForeignRaw === ''
            ? ''
            : 0;
        return {
          ...l,
          foreignAmount: nextForeignRaw,
          exchangeRate: nextRateStr,
          amount: nextBase,
        };
      })
    );
  };

  const handleAddLine = () => {
    setLines((prev) => [
      ...prev,
      { id: uid(), docKey: '', amount: '', foreignAmount: '', exchangeRate: '' },
    ]);
  };

  const handleRemoveLine = (lineId: string) => {
    setLines((prev) => {
      const next = prev.filter((l) => l.id !== lineId);
      return next.length > 0
        ? next
        : [{ id: uid(), docKey: '', amount: '', foreignAmount: '', exchangeRate: '' }];
    });
  };

  const grossAllocated = r2(
    lines.reduce((sum, l) => sum + (+l.amount || 0), 0)
  );
  const dsc = r2(disc);
  const netPayment = r2(Math.max(0, grossAllocated - dsc));

  // Total realized FX difference across all foreign allocation lines
  const totalFxDiff = r2(
    lines.reduce((sum, l) => {
      const doc = availableDocsList.find((d) => d.id === l.docKey);
      const fxTarget = doc?.intake || doc?.service;
      if (!doc?.isForeign || !fxTarget || !(+l.foreignAmount > 0.005)) return sum;
      const rateNum = Number(l.exchangeRate);
      if (!(rateNum > 0)) return sum;
      const settlement = computeIntakeAllocationSettlement({
        intake: fxTarget,
        baseCurrency,
        remainingForeignBalance: doc.foreignBalance || 0,
        remainingBookedBaseBalance: doc.balance,
        foreignAmount: +l.foreignAmount,
        paymentExchangeRate: rateNum,
      });
      return r2(sum + settlement.fxDiff);
    }, 0)
  );

  const handleMethodChange = (newMethod: string) => {
    setMethod(newMethod);
    if (newMethod === 'cash') {
      const defAcc =
        cashAccounts.find((a) => a.branchId === branchId) ||
        cashAccounts[0];
      setAccountId(defAcc ? defAcc.id : '');
    } else if (newMethod === 'bank') {
      setAccountId(bankAccounts[0] ? bankAccounts[0].id : '');
    } else if (newMethod === 'check') {
      setAccountId(chequesAccount ? chequesAccount.id : '');
    }
  };

  const handleSave = () => {
    if (!customerId) {
      toastMsg(t('No account selected'), 'error');
      return;
    }
    if (!canDoMoneyMove(selectedCustomer, dir)) {
      toastMsg(
        t(
          dir === 'in'
            ? 'This account is not allowed to receive payments'
            : 'This account is not allowed to make payments'
        ),
        'error'
      );
      return;
    }

    // Validate foreign lines before filtering
    for (const l of lines) {
      const doc = availableDocsList.find((d) => d.id === l.docKey);
      if (doc?.isForeign) {
        const fAmt = +(l.foreignAmount || 0);
        const rateNum = Number(l.exchangeRate);
        if (fAmt > 0.005 && !(rateNum > 0)) {
          toastMsg(t('Please enter a valid exchange rate greater than 0'), 'error');
          return;
        }
        if (fAmt > (doc.foreignBalance || 0) + 0.005) {
          toastMsg(
            `${t('Amount exceeds invoice balance')} ${doc.no} (${fmtWithCurrency(doc.foreignBalance || 0, doc.currency)} ${t('Balance Due')})`,
            'error'
          );
          return;
        }
      }
    }

    const validLines = lines.filter((l) => +l.amount > 0.005);

    if (validLines.length === 0 && dsc <= 0.005) {
      toastMsg(t('Enter an amount to pay'), 'error');
      return;
    }

    if (grossAllocated > 0 && dsc > grossAllocated + 0.005) {
      toastMsg(t('Settlement discount cannot exceed payment amount'), 'error');
      return;
    }

    // Check specific validation
    if (method === 'check') {
      if (!canUseChecks) {
        toastMsg(t('Permission denied'), 'error');
        return;
      }
      if (!isEdit && !checkNo.trim()) {
        toastMsg(t('Please enter check number'), 'error');
        return;
      }
    } else if (method === 'bank') {
      if (!accountId) {
        toastMsg(t('Please select a valid money account'), 'error');
        return;
      }
    }

    // Validate that entered amounts do not exceed due balances if attached to a specific base doc
    for (const l of validLines) {
      if (l.docKey && l.docKey !== 'unallocated') {
        const doc = availableDocsList.find((d) => d.id === l.docKey);
        if (doc && !doc.isForeign && +l.amount > doc.balance + 0.005) {
          toastMsg(
            `${t('Amount exceeds invoice balance')} ${doc.no} (${fmt(doc.balance)} ${t('Balance Due')})`,
            'error'
          );
          return;
        }
      }
    }

    const allocs: PaymentAllocation[] = [];
    validLines.forEach((l) => {
      if (l.docKey && l.docKey !== 'unallocated') {
        if (l.docKey === 'opening') {
          allocs.push({
            type: 'opening',
            docId: 'opening',
            amount: r2(+l.amount),
          });
        } else {
          const doc = availableDocsList.find((d) => d.id === l.docKey);
          const fxTarget = doc?.intake || doc?.service;
          const allocType =
            dir === 'in' ? 'invoice' : doc?.type === 'service' ? 'service' : 'intake';
          if (doc?.isForeign && fxTarget) {
            const settlement = computeIntakeAllocationSettlement({
              intake: fxTarget,
              baseCurrency,
              remainingForeignBalance: doc.foreignBalance || 0,
              remainingBookedBaseBalance: doc.balance,
              foreignAmount: +(l.foreignAmount || 0),
              paymentExchangeRate: Number(l.exchangeRate),
            });
            allocs.push({
              type: allocType,
              docId: l.docKey,
              amount: settlement.actualBasePaid,
              currency: doc.currency,
              foreignAmount: settlement.foreignSettled,
              exchangeRate: settlement.paymentExchangeRate,
              bookedAmount: settlement.bookedBaseRelieved,
              fxDiff: settlement.fxDiff,
            });
          } else {
            allocs.push({
              type: allocType,
              docId: l.docKey,
              amount: r2(+l.amount),
            });
          }
        }
      }
    });

    const finalAccountId =
      method === 'check'
        ? (chequesAccount ? chequesAccount.id : null)
        : (accountId || null);

    const paymentNote =
      method === 'check' && checkNo.trim()
        ? `${note ? note + ' • ' : ''}${t('Check No')}: ${checkNo.trim()}`
        : note;

    const targetBranchId = payment?.branchId || branchId;
    const rec: Payment = {
      id: payment?.id || uid(),
      no: payment?.no || nextNo(targetBranchId, 'PAY'),
      date: date || todayStr(),
      customerId,
      amount: netPayment,
      disc: dsc,
      method,
      note: paymentNote,
      dir,
      allocs,
      branchId: targetBranchId,
      accountId: finalAccountId,
    };

    confirmPayment(rec);

    // If method is check and this is a new Payment in, automatically create the check in Checks
    if (!isEdit && canUseChecks && method === 'check' && dir === 'in' && checkNo.trim()) {
      const bankLabel =
        checkDrawerType === 'officer'
          ? (bankOrOfficer.trim() ? `${t('Gov Officer / Disbursing Entity')}: ${bankOrOfficer.trim()}` : t('Gov Officer / Disbursing Entity'))
          : (bankOrOfficer.trim() || t('Commercial Bank'));

      const checkRec: CheckDoc = {
        id: uid(),
        no: nextNo(targetBranchId, 'CHK'),
        customerId,
        checkNo: checkNo.trim(),
        bank: bankLabel,
        amount: netPayment,
        status: 'received',
        receivedDate: date || todayStr(),
        dueDate: checkDueDate || addDays(todayStr(), 30),
        payouts: [],
      };
      saveCheck(checkRec);
      toastMsg(t('Payment and Check recorded in Checks'));
    }

    onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        isEdit
          ? `${dir === 'out' ? t('Edit Payment out') : t('Edit Payment in')} • ${payment?.no || ''}`
          : dir === 'out'
          ? t('Payment out')
          : t('Payment in')
      }
      maxWidth="max-w-2xl"
    >
      <div className="space-y-4">
        {/* Direction switch */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={Boolean(lockedCustomer && selectedCustomer && !canReceivePayment(selectedCustomer))}
            onClick={() => handleDirChange('in')}
            className={`px-3 py-2 rounded-xl text-xs font-semibold border transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
              dir === 'in'
                ? 'bg-emerald-600 text-white border-emerald-600 shadow-md shadow-emerald-600/20'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {t('Receiving money')}
          </button>
          <button
            type="button"
            disabled={Boolean(lockedCustomer && selectedCustomer && !canMakePayment(selectedCustomer))}
            onClick={() => handleDirChange('out')}
            className={`px-3 py-2 rounded-xl text-xs font-semibold border transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
              dir === 'out'
                ? 'bg-amber-600 text-white border-amber-600 shadow-md shadow-amber-600/20'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {t('Paying money')}
          </button>
        </div>

        {/* Customer / Provider selection */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
            {dir === 'out' ? t('Provider') : t('Customer')}
          </label>
          {lockedCustomer && selectedCustomer ? (
            <div className="border border-slate-300 rounded-xl px-3 py-2 text-sm bg-slate-100 font-semibold text-slate-800">
              {selectedCustomer.name}
            </div>
          ) : (
            <AutoCompleteBox
              rows={custAcRows}
              placeholder={dir === 'out' ? t('Search provider') : t('Search customer')}
              defaultValue={selectedCustomer ? selectedCustomer.name : ''}
              onPick={(row) => handlePickCustomer(row.id)}
            />
          )}
        </div>

        {selectedCustomer && (
          <div className="text-xs text-slate-600 bg-slate-50 p-2.5 rounded-xl border border-slate-200 space-y-1">
            <div className="flex justify-between items-center">
              <span>
                {selectedCustomer.name} • {t('current balance')}
              </span>
              <b className="font-mono text-slate-900">
                {fmtWithCurrency(custBalance(evalDb, selectedCustomer), baseCurrency)}
              </b>
            </div>
            {nativePayables.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-amber-800">
                <span className="font-semibold">{t('Foreign payables')}:</span>
                {nativePayables.map((nb) => (
                  <span
                    key={nb.currency}
                    className="px-2 py-0.5 rounded-md bg-amber-100/80 border border-amber-200 font-mono font-semibold tabular-nums"
                  >
                    {fmtWithCurrency(nb.foreignBalance, nb.currency)}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Apply Payment To (Dynamic Lines with Dropdown + Amount) */}
        <div className="space-y-2 pt-2 border-t border-slate-100">
          <div className="flex items-center justify-between">
            <label className="block text-xs font-semibold text-slate-700 uppercase">
              {t('Apply Payment To')}
            </label>
            <span className="text-[11px] text-slate-400">
              {dir === 'in' ? t('Invoices / Opening Balance') : t('Receipts / Opening Balance')}
            </span>
          </div>

          <div className="space-y-2">
            {lines.map((line) => {
              // Exclude documents selected in other lines to prevent duplicate selection
              const otherSelectedDocKeys = new Set(
                lines
                  .filter((l) => l.id !== line.id && l.docKey && l.docKey !== 'unallocated')
                  .map((l) => l.docKey)
              );
              const selectedDoc = availableDocsList.find((d) => d.id === line.docKey);
              const fxTarget = selectedDoc?.intake || selectedDoc?.service;
              const isForeignLine = Boolean(selectedDoc?.isForeign && fxTarget);
              const rateNum = Number(line.exchangeRate);
              const settlementPreview =
                isForeignLine && fxTarget && +(line.foreignAmount || 0) > 0 && rateNum > 0
                  ? computeIntakeAllocationSettlement({
                      intake: fxTarget,
                      baseCurrency,
                      remainingForeignBalance: selectedDoc!.foreignBalance || 0,
                      remainingBookedBaseBalance: selectedDoc!.balance,
                      foreignAmount: +(line.foreignAmount || 0),
                      paymentExchangeRate: rateNum,
                    })
                  : null;

              return (
                <div
                  key={line.id}
                  className="p-2.5 bg-slate-50 border border-slate-200/90 rounded-xl space-y-2"
                >
                  <div className="flex items-center gap-2">
                    {/* Document / Opening Balance Dropdown */}
                    <div className="flex-1 min-w-0">
                      <select
                        value={line.docKey}
                        onChange={(e) => handleLineDocChange(line.id, e.target.value)}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white cursor-pointer truncate"
                      >
                        <option value="">{t('General / On-Account Payment')}</option>
                        {availableDocsList
                          .filter((d) => !otherSelectedDocKeys.has(d.id))
                          .map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.label}
                            </option>
                          ))}
                      </select>
                    </div>

                    {/* Base Amount Input (readonly-computed for foreign line, manual for base line) */}
                    {!isForeignLine && (
                      <div className="w-36 sm:w-44 shrink-0">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          placeholder={t('Amount')}
                          value={line.amount === '' ? '' : line.amount}
                          onChange={(e) => handleLineAmountChange(line.id, e.target.value)}
                          className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm font-semibold text-center bg-white tabular-nums"
                        />
                      </div>
                    )}

                    {/* Remove Line Button */}
                    {lines.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveLine(line.id)}
                        className="text-slate-400 hover:text-rose-600 p-1 cursor-pointer shrink-0"
                        title={t('Remove line')}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>

                  {/* Foreign Currency Payment Settlement Controls */}
                  {isForeignLine && selectedDoc && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1.5 border-t border-slate-200/80 text-xs">
                      <div>
                        <div className="flex items-center justify-between mb-0.5">
                          <label className="text-[10px] font-semibold uppercase text-slate-600">
                            {t('Foreign Amount')} ({selectedDoc.currency})
                          </label>
                          <button
                            type="button"
                            onClick={() =>
                              handleForeignLineChange(line.id, {
                                foreignAmount: String(selectedDoc.foreignBalance || 0),
                              })
                            }
                            className="text-[10px] font-semibold text-blue-600 hover:underline cursor-pointer"
                          >
                            {t('Full')}
                          </button>
                        </div>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          aria-label={`${t('Foreign Amount')} (${selectedDoc.currency})`}
                          placeholder={`0.00 ${selectedDoc.currency}`}
                          value={line.foreignAmount === '' ? '' : line.foreignAmount}
                          onChange={(e) =>
                            handleForeignLineChange(line.id, { foreignAmount: e.target.value })
                          }
                          className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm font-semibold text-center bg-white tabular-nums"
                        />
                      </div>

                      <div>
                        <label className="block text-[10px] font-semibold uppercase text-slate-600 mb-0.5">
                          {t('Payment Rate')} (1 {selectedDoc.currency} = {baseCurrency})
                        </label>
                        <input
                          type="number"
                          step="0.0001"
                          min="0.0001"
                          aria-label={t('Payment Rate')}
                          value={line.exchangeRate}
                          onChange={(e) =>
                            handleForeignLineChange(line.id, { exchangeRate: e.target.value })
                          }
                          placeholder={String(selectedDoc.bookingRate || 1)}
                          className="w-full border border-blue-300 rounded-lg px-2.5 py-1.5 text-sm font-semibold text-center bg-white tabular-nums"
                        />
                      </div>

                      <div>
                        <div className="text-[10px] font-semibold uppercase text-slate-600 mb-0.5">
                          {t('Base Amount')} ({baseCurrency})
                        </div>
                        <div className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5 text-sm font-bold text-center bg-white text-slate-900 tabular-nums">
                          {line.amount === '' ? '0.00' : fmt(line.amount)}
                        </div>
                      </div>

                      <div className="sm:col-span-3 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span className="text-slate-500">
                          {t('Booking rate')}: <b className="font-mono">{selectedDoc.bookingRate}</b> •{' '}
                          {t('Due')}:{' '}
                          <b className="font-mono">
                            {fmtWithCurrency(selectedDoc.foreignBalance || 0, selectedDoc.currency)}
                          </b>
                        </span>
                        {settlementPreview && Math.abs(settlementPreview.fxDiff) > 0.005 ? (
                          <span
                            className={`px-2 py-0.5 rounded-md font-semibold tabular-nums ${
                              settlementPreview.fxDiff > 0
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {settlementPreview.fxDiff > 0
                              ? `${t('Foreign Exchange Loss')}: +${fmtWithCurrency(settlementPreview.fxDiff, baseCurrency)}`
                              : `${t('Foreign Exchange Gain')}: ${fmtWithCurrency(Math.abs(settlementPreview.fxDiff), baseCurrency)}`}
                          </span>
                        ) : settlementPreview ? (
                          <span className="text-slate-500">{t('No FX gain/loss')}</span>
                        ) : null}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              onClick={handleAddLine}
              className="text-blue-600 hover:text-blue-800 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              {t('Add line')}
            </button>
          </div>
        </div>

        {/* Settlement Discount */}
        <div className="pt-2 border-t border-slate-100">
          <div className="flex items-center justify-between gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase">
                {t('Settlement discount')}
              </label>
              <span className="text-[11px] text-slate-400">
                {dir === 'in' ? t('Settlement discounts given') : t('Discount')}
              </span>
            </div>
            <div className="w-24 shrink-0">
              <input
                type="number"
                step="0.01"
                min="0"
                max={9999999}
                placeholder="0.00"
                value={disc || ''}
                onChange={(e) => {
                  const { display, numeric } = parseDiscountInput(e.target.value, 7);
                  if (e.target.value !== display) e.target.value = display;
                  setDisc(numeric);
                }}
                className="w-full border border-slate-300 rounded-lg px-2 py-1.5 text-sm font-semibold text-center bg-white tabular-nums"
              />
            </div>
          </div>
        </div>

        {/* Total Payment Amount Summary */}
        <div className="p-3 bg-slate-100 rounded-xl border border-slate-200 space-y-1.5">
          {dsc > 0 && (
            <>
              <div className="flex justify-between items-center text-xs text-slate-600">
                <span>{t('Subtotal')}</span>
                <span className="font-mono font-medium">{fmtWithCurrency(grossAllocated, baseCurrency)}</span>
              </div>
              <div className="flex justify-between items-center text-xs text-rose-600">
                <span>{t('Settlement discount')}</span>
                <span className="font-mono font-medium">- {fmtWithCurrency(dsc, baseCurrency)}</span>
              </div>
              <div className="border-t border-slate-300 my-1" />
            </>
          )}
          {Math.abs(totalFxDiff) > 0.005 && (
            <div
              className={`flex justify-between items-center text-xs font-semibold ${
                totalFxDiff > 0 ? 'text-rose-700' : 'text-emerald-700'
              }`}
            >
              <span>
                {totalFxDiff > 0 ? t('Foreign Exchange Loss') : t('Foreign Exchange Gain')}
              </span>
              <span className="font-mono">
                {totalFxDiff > 0 ? '+' : '-'} {fmtWithCurrency(Math.abs(totalFxDiff), baseCurrency)}
              </span>
            </div>
          )}
          <div className="flex justify-between items-center">
            <span className="text-xs font-bold text-slate-800 uppercase">
              {t('Total Payment')}
            </span>
            <span className="text-base font-extrabold text-slate-900 font-mono">
              {fmtWithCurrency(netPayment, baseCurrency)}
            </span>
          </div>
        </div>

        {/* Date & Method */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 uppercase mb-1">
              {t('Date')}
            </label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm bg-white"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 uppercase mb-1">
              {t('Method')}
            </label>
            <select
              value={method}
              onChange={(e) => handleMethodChange(e.target.value)}
              className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm bg-white cursor-pointer"
            >
              <option value="cash">{t('Branch Cashbox')}</option>
              <option value="bank">{t('Bank Account')}</option>
              {canUseChecks && <option value="check">{t('Check')}</option>}
            </select>
          </div>
        </div>

        {/* Method-Specific Account or Check / Officer Fields */}
        {method === 'cash' && (
          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
              {t('Branch Cashbox')}
            </label>
            <select
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs bg-white cursor-pointer"
            >
              {cashAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} • {fmt(accBalance(db, a))}
                </option>
              ))}
            </select>
            <div className="text-[10px] text-slate-400 mt-0.5">
              {t('Where the money goes / comes from.')}
            </div>
          </div>
        )}

        {method === 'bank' && (
          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
              {t('Bank Account')}
            </label>
            {bankAccounts.length > 0 ? (
              <select
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs bg-white cursor-pointer"
              >
                {bankAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} • {fmt(accBalance(db, a))}
                  </option>
                ))}
              </select>
            ) : (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-800">
                {t('No bank accounts recorded yet')}. {t('Please create a bank account in Banks & Cash section first')}.
              </div>
            )}
            <div className="text-[10px] text-slate-400 mt-0.5">
              {t('Where the money goes / comes from.')}
            </div>
          </div>
        )}

        {canUseChecks && method === 'check' && (
          <div className="space-y-3 p-3 bg-blue-50/70 border border-blue-200 rounded-xl">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-xs text-blue-900 uppercase">
                {t('Checks')} • {t('Cheques in Hand')}
              </span>
              <span className="text-[11px] text-blue-700">
                {dir === 'in' ? t('Payment and Check recorded in Checks') : t('Payout')}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 uppercase mb-1">
                  {t('Check / Order No')} *
                </label>
                <input
                  type="text"
                  value={checkNo}
                  onChange={(e) => setCheckNo(e.target.value)}
                  placeholder="e.g. CHK-10291"
                  className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-mono bg-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 uppercase mb-1">
                  {t('Issuer Type')}
                </label>
                <select
                  value={checkDrawerType}
                  onChange={(e) => setCheckDrawerType(e.target.value as 'bank' | 'officer')}
                  className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white cursor-pointer"
                >
                  <option value="bank">{t('Commercial Bank')}</option>
                  <option value="officer">{t('Gov Officer / Disbursing Entity')}</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 uppercase mb-1">
                  {checkDrawerType === 'officer'
                    ? t('Gov Officer / Disbursing Entity')
                    : t('Bank')}
                </label>
                <input
                  type="text"
                  value={bankOrOfficer}
                  onChange={(e) => setBankOrOfficer(e.target.value)}
                  placeholder={
                    checkDrawerType === 'officer'
                      ? 'e.g. Officer Mohamed / Min. of Health'
                      : 'e.g. Jumhouria Bank'
                  }
                  className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 uppercase mb-1">
                  {t('Check expiry date')}
                </label>
                <input
                  type="date"
                  value={checkDueDate}
                  onChange={(e) => setCheckDueDate(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white"
                />
              </div>
            </div>
          </div>
        )}

        {/* Note */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
            {t('Note')}
          </label>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs bg-white"
            placeholder={t('Note')}
          />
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
            className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold shadow-md shadow-emerald-500/20 cursor-pointer"
          >
            {isEdit ? t('Update Payment') : t('Record Payment')}
          </button>
        </div>
      </div>
    </Modal>
  );
};
