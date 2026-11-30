import type {
  DatabaseSchema,
  Intake,
  Payment,
  PaymentAllocation,
  ServiceReceipt,
} from '../types';
import { fmt, r2 } from './formatters';

export const PRESET_CURRENCIES = [
  'USD',
  'EUR',
  'GBP',
  'LYD',
  'AED',
  'SAR',
  'EGP',
  'TRY',
  'CNY',
  'JPY',
  'CHF',
  'CAD',
] as const;

export type FxPayableDoc = Pick<
  Intake | ServiceReceipt,
  'id' | 'currency' | 'exchangeRate' | 'foreignTotal' | 'total'
>;

/**
 * Rounds an FX rate to 6 decimal places so fractional rates like 1.085 or 4.8725
 * are preserved accurately without floating-point noise.
 */
export const roundRate = (rate: number | string | null | undefined): number => {
  const n = Number(rate);
  if (!Number.isFinite(n) || n <= 0) return 1;
  return Math.round(n * 1_000_000) / 1_000_000;
};

export const normalizeCurrency = (cur?: string | null): string => {
  return String(cur ?? '').trim();
};

export const resolveBaseCurrency = (
  dbOrCurrency?: Pick<DatabaseSchema, 'settings'> | string | null
): string => {
  if (typeof dbOrCurrency === 'string') {
    return normalizeCurrency(dbOrCurrency) || '$';
  }
  return normalizeCurrency(dbOrCurrency?.settings?.currency) || '$';
};

/**
 * Returns the currency of an Intake or ServiceReceipt, falling back to base currency.
 */
export const intakeCurrency = (
  doc: Pick<FxPayableDoc, 'currency'> | null | undefined,
  baseCurrency = '$'
): string => {
  const c = normalizeCurrency(doc?.currency);
  return c || normalizeCurrency(baseCurrency) || '$';
};

/**
 * True if the document was recorded in a currency different from the company's base currency.
 */
export const isForeignIntake = (
  doc: Pick<FxPayableDoc, 'currency'> | null | undefined,
  baseCurrency = '$'
): boolean => {
  const c = normalizeCurrency(doc?.currency);
  const base = normalizeCurrency(baseCurrency) || '$';
  return Boolean(c && c.toLowerCase() !== base.toLowerCase());
};

/**
 * Returns the booking exchange rate (base currency units per 1 unit of foreign currency).
 * Always returns 1 when the document is in the base currency.
 */
export const intakeExchangeRate = (
  doc: Pick<FxPayableDoc, 'currency' | 'exchangeRate'> | null | undefined,
  baseCurrency = '$'
): number => {
  if (!doc || !isForeignIntake(doc, baseCurrency)) return 1;
  const r = Number(doc.exchangeRate);
  return Number.isFinite(r) && r > 0 ? roundRate(r) : 1;
};

/**
 * Builds deduplicated list of selectable currencies: base currency first,
 * then presets, plus any currencies already present on existing intakes or service receipts.
 */
export const getCurrencyOptions = (
  baseCurrency: string,
  intakes?: Pick<Intake, 'currency'>[],
  serviceReceipts?: Pick<ServiceReceipt, 'currency'>[]
): string[] => {
  const base = normalizeCurrency(baseCurrency) || '$';
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (val?: string | null) => {
    const clean = normalizeCurrency(val);
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  };

  push(base);
  PRESET_CURRENCIES.forEach((c) => push(c));
  (intakes || []).forEach((i) => push(i.currency));
  (serviceReceipts || []).forEach((s) => push(s.currency));
  return out;
};

/**
 * Formats an amount along with a currency code/symbol (e.g. "1,000.00 EUR").
 */
export const fmtWithCurrency = (
  amount: number | string | null | undefined,
  currency?: string | null,
  decimals?: number
): string => {
  const cur = normalizeCurrency(currency);
  const formatted = fmt(amount, decimals);
  return cur ? `${formatted} ${cur}` : formatted;
};

/**
 * Computes the booked base AP relieved and realized FX gain/loss for a single
 * PaymentAllocation targeting an Intake or ServiceReceipt.
 *
 * Sign convention for fxDiff:
 *   fxDiff = actualBasePaid - bookedBaseRelieved
 *   - fxDiff > 0 => Foreign Exchange Loss (we paid MORE base currency than booked AP)
 *   - fxDiff < 0 => Foreign Exchange Gain (we paid LESS base currency than booked AP)
 */
export const computeIntakeAllocationSettlement = (params: {
  intake: FxPayableDoc;
  baseCurrency: string;
  remainingForeignBalance: number;
  remainingBookedBaseBalance: number;
  foreignAmount: number;
  paymentExchangeRate: number;
}): {
  foreignSettled: number;
  paymentExchangeRate: number;
  actualBasePaid: number;
  bookedBaseRelieved: number;
  fxDiff: number;
} => {
  const {
    intake,
    baseCurrency,
    remainingForeignBalance,
    remainingBookedBaseBalance,
    foreignAmount,
    paymentExchangeRate,
  } = params;

  const foreignSettled = r2(Math.max(0, foreignAmount));
  const rate = isForeignIntake(intake, baseCurrency)
    ? roundRate(paymentExchangeRate)
    : 1;
  const bookingRate = intakeExchangeRate(intake, baseCurrency);

  const actualBasePaid = isForeignIntake(intake, baseCurrency)
    ? r2(foreignSettled * rate)
    : foreignSettled;

  // When settling the entire remaining foreign balance (within rounding tolerance),
  // relieve the exact remaining booked base balance so zero cent residuals remain.
  const isFullSettlement =
    remainingForeignBalance > 0.005 &&
    Math.abs(foreignSettled - remainingForeignBalance) <= 0.005;

  const bookedBaseRelieved = !isForeignIntake(intake, baseCurrency)
    ? foreignSettled
    : isFullSettlement
    ? r2(Math.max(0, remainingBookedBaseBalance))
    : r2(foreignSettled * bookingRate);

  const fxDiff = isForeignIntake(intake, baseCurrency)
    ? r2(actualBasePaid - bookedBaseRelieved)
    : 0;

  return {
    foreignSettled,
    paymentExchangeRate: rate,
    actualBasePaid,
    bookedBaseRelieved,
    fxDiff,
  };
};

/**
 * Extracts normalized settlement figures from an existing stored PaymentAllocation.
 */
export const resolveIntakeAllocationNumbers = (
  alloc: PaymentAllocation,
  doc: FxPayableDoc | undefined,
  baseCurrency = '$'
): {
  foreignSettled: number;
  bookedBaseRelieved: number;
  actualBaseSettled: number;
  fxDiff: number;
} => {
  const actualBaseSettled = r2(+alloc.amount || 0);
  if (!doc || !isForeignIntake(doc, baseCurrency)) {
    return {
      foreignSettled: actualBaseSettled,
      bookedBaseRelieved: actualBaseSettled,
      actualBaseSettled,
      fxDiff: 0,
    };
  }

  const bookingRate = intakeExchangeRate(doc, baseCurrency);
  const foreignSettled =
    alloc.foreignAmount != null && Number.isFinite(Number(alloc.foreignAmount))
      ? r2(Number(alloc.foreignAmount))
      : bookingRate > 0
      ? r2(actualBaseSettled / bookingRate)
      : actualBaseSettled;

  const bookedBaseRelieved =
    alloc.bookedAmount != null && Number.isFinite(Number(alloc.bookedAmount))
      ? r2(Number(alloc.bookedAmount))
      : alloc.fxDiff != null && Number.isFinite(Number(alloc.fxDiff))
      ? r2(actualBaseSettled - Number(alloc.fxDiff))
      : r2(foreignSettled * bookingRate);

  const fxDiff =
    alloc.fxDiff != null && Number.isFinite(Number(alloc.fxDiff))
      ? r2(Number(alloc.fxDiff))
      : r2(actualBaseSettled - bookedBaseRelieved);

  return {
    foreignSettled,
    bookedBaseRelieved,
    actualBaseSettled,
    fxDiff,
  };
};

/**
 * Sums realized FX difference across all intake & service receipt allocations in a Payment.
 * Positive => FX Loss (Debit), Negative => FX Gain (Credit).
 */
export const paymentRealizedFxDiff = (
  db: Pick<DatabaseSchema, 'intakes' | 'settings'> & { serviceReceipts?: ServiceReceipt[] },
  payment: Pick<Payment, 'dir' | 'allocs'>
): number => {
  if (payment.dir !== 'out') return 0;
  const baseCurrency = resolveBaseCurrency(db);
  return r2(
    (payment.allocs || []).reduce((sum, alloc) => {
      if (alloc.type === 'intake') {
        const intake = (db.intakes || []).find((x) => x.id === alloc.docId);
        const res = resolveIntakeAllocationNumbers(alloc, intake, baseCurrency);
        return r2(sum + res.fxDiff);
      }
      if (alloc.type === 'service') {
        const srv = (db.serviceReceipts || []).find((x) => x.id === alloc.docId);
        const res = resolveIntakeAllocationNumbers(alloc, srv, baseCurrency);
        return r2(sum + res.fxDiff);
      }
      return sum;
    }, 0)
  );
};
