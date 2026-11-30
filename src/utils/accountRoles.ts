import type { AccountType, AllowedMoneyMoves, Customer } from '../types';

export const ACCOUNT_TYPE_OPTIONS: { value: AccountType; label: string }[] = [
  { value: 'customer', label: 'Customer' },
  { value: 'provider', label: 'Provider' },
  { value: 'both', label: 'Both' },
  { value: 'service', label: 'Service Provider' },
];

export const MONEY_MOVE_OPTIONS: { value: AllowedMoneyMoves; label: string }[] = [
  { value: 'making', label: 'Making Payment' },
  { value: 'receiving', label: 'Receiving Payment' },
  { value: 'both', label: 'Both' },
];

export function isAccountType(value: unknown): value is AccountType {
  return value === 'customer' || value === 'provider' || value === 'both' || value === 'service';
}

export function isAllowedMoneyMoves(value: unknown): value is AllowedMoneyMoves {
  return value === 'making' || value === 'receiving' || value === 'both';
}

/**
 * Resolve effective AccountType for any customer record, safely migrating
 * legacy accounts that only persisted `isProvider: boolean`.
 */
export function resolveAccountType(
  customer?: Partial<Pick<Customer, 'accountType' | 'isProvider'>> | null
): AccountType {
  if (!customer) return 'customer';
  if (isAccountType(customer.accountType)) return customer.accountType;
  return customer.isProvider ? 'both' : 'customer';
}

/**
 * Resolve effective AllowedMoneyMoves for any customer record.
 * Defaults to `'both'` for new and legacy accounts.
 */
export function resolveAllowedMoneyMoves(
  customer?: Partial<Pick<Customer, 'allowedMoneyMoves'>> | null
): AllowedMoneyMoves {
  if (!customer) return 'both';
  if (isAllowedMoneyMoves(customer.allowedMoneyMoves)) return customer.allowedMoneyMoves;
  return 'both';
}

/**
 * Keep legacy `isProvider` synchronized with `accountType`.
 */
export function deriveLegacyIsProvider(accountType: AccountType): boolean {
  return accountType === 'provider' || accountType === 'both';
}

export function canActAsCustomer(
  customer?: Partial<Pick<Customer, 'accountType' | 'isProvider'>> | null
): boolean {
  if (!customer) return false;
  const role = resolveAccountType(customer);
  return role === 'customer' || role === 'both';
}

export function canActAsProvider(
  customer?: Partial<Pick<Customer, 'accountType' | 'isProvider'>> | null
): boolean {
  if (!customer) return false;
  const role = resolveAccountType(customer);
  return role === 'provider' || role === 'both';
}

export function canActAsService(
  customer?: Partial<Pick<Customer, 'accountType' | 'isProvider'>> | null
): boolean {
  if (!customer) return false;
  const role = resolveAccountType(customer);
  return role === 'service';
}

export function canMakePayment(
  customer?: Partial<Pick<Customer, 'allowedMoneyMoves'>> | null
): boolean {
  if (!customer) return false;
  const moves = resolveAllowedMoneyMoves(customer);
  return moves === 'making' || moves === 'both';
}

export function canReceivePayment(
  customer?: Partial<Pick<Customer, 'allowedMoneyMoves'>> | null
): boolean {
  if (!customer) return false;
  const moves = resolveAllowedMoneyMoves(customer);
  return moves === 'receiving' || moves === 'both';
}

export function canDoMoneyMove(
  customer: Partial<Pick<Customer, 'allowedMoneyMoves'>> | null | undefined,
  dir: 'in' | 'out'
): boolean {
  return dir === 'out' ? canMakePayment(customer) : canReceivePayment(customer);
}

/**
 * Normalize a Customer record so `accountType`, `allowedMoneyMoves`, and
 * legacy `isProvider` are always consistent.
 */
export function normalizeCustomerAccount<
  T extends Partial<Customer> & Pick<Customer, 'id' | 'name'>
>(customer: T): T & Customer {
  const accountType = resolveAccountType(customer);
  const allowedMoneyMoves = resolveAllowedMoneyMoves(customer);
  return {
    phone: '',
    address: '',
    openingBalance: 0,
    ...customer,
    accountType,
    allowedMoneyMoves,
    isProvider: deriveLegacyIsProvider(accountType),
  };
}

export function formatAccountTypeLabel(accountType: AccountType): string {
  switch (accountType) {
    case 'provider':
      return 'Provider';
    case 'both':
      return 'Both';
    case 'service':
      return 'Service Provider';
    default:
      return 'Customer';
  }
}

export function formatMoneyMovesLabel(moves: AllowedMoneyMoves): string {
  switch (moves) {
    case 'making':
      return 'Making Payment';
    case 'receiving':
      return 'Receiving Payment';
    default:
      return 'Both';
  }
}

/**
 * Parse an imported CSV value for Account Type, falling back cleanly to the
 * legacy `provider` column (`yes`/`no`) when `accountType` is absent or empty.
 */
export function parseImportedAccountType(
  rawAccountType: string | undefined | null,
  rawLegacyProvider: boolean | string | undefined | null
): AccountType {
  const norm = String(rawAccountType ?? '')
    .trim()
    .toLowerCase();
  if (norm) {
    if (
      norm === 'both' ||
      norm === 'customer & provider' ||
      norm === 'customer/provider' ||
      norm === 'all' ||
      norm === 'كلاهما' ||
      norm === 'عميل ومورد'
    ) {
      return 'both';
    }
    if (
      norm === 'provider' ||
      norm === 'supplier' ||
      norm === 'vendor' ||
      norm === 'مورد'
    ) {
      return 'provider';
    }
    if (
      norm === 'service' ||
      norm === 'service provider' ||
      norm === 'shipping' ||
      norm === 'freight' ||
      norm === 'carrier' ||
      norm === 'خدمات' ||
      norm === 'شحن' ||
      norm === 'مقدم خدمة'
    ) {
      return 'service';
    }
    if (
      norm === 'customer' ||
      norm === 'client' ||
      norm === 'buyer' ||
      norm === 'عميل' ||
      norm === 'زبون'
    ) {
      return 'customer';
    }
  }
  const legacyBool =
    typeof rawLegacyProvider === 'boolean'
      ? rawLegacyProvider
      : ['yes', 'y', 'true', '1', 'provider', 'نعم', 'مورد'].includes(
          String(rawLegacyProvider ?? '')
            .trim()
            .toLowerCase()
        );
  return legacyBool ? 'both' : 'customer';
}

/**
 * Parse an imported CSV value for Allowed Money Moves. Defaults to `'both'`.
 */
export function parseImportedMoneyMoves(
  rawMoves: string | undefined | null
): AllowedMoneyMoves {
  const norm = String(rawMoves ?? '')
    .trim()
    .toLowerCase();
  if (!norm) return 'both';
  if (
    norm === 'making' ||
    norm === 'making payment' ||
    norm === 'pay' ||
    norm === 'paying' ||
    norm === 'out' ||
    norm === 'payment out' ||
    norm === 'دفع فقط' ||
    norm === 'دفع' ||
    norm === 'صرف'
  ) {
    return 'making';
  }
  if (
    norm === 'receiving' ||
    norm === 'receiving payment' ||
    norm === 'receive' ||
    norm === 'in' ||
    norm === 'payment in' ||
    norm === 'استلام فقط' ||
    norm === 'قبض' ||
    norm === 'تحصيل' ||
    norm === 'استلام'
  ) {
    return 'receiving';
  }
  return 'both';
}
