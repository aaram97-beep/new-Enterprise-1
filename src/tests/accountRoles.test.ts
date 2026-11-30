import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canActAsCustomer,
  canActAsProvider,
  canActAsService,
  canDoMoneyMove,
  canMakePayment,
  canReceivePayment,
  deriveLegacyIsProvider,
  formatAccountTypeLabel,
  normalizeCustomerAccount,
  parseImportedAccountType,
  parseImportedMoneyMoves,
  resolveAccountType,
  resolveAllowedMoneyMoves,
} from '../utils/accountRoles.ts';
import { sanitizeRecordForFirestore } from '../utils/firestoreSync.ts';
import type { AccountType, AllowedMoneyMoves, Customer } from '../types/index.ts';

test('legacy customer migration derives accountType, allowedMoneyMoves, and keeps isProvider synced', () => {
  const legacyCustomer: Customer = {
    id: 'c-leg-1',
    name: 'Legacy Buyer',
    phone: '',
    address: '',
    openingBalance: 0,
    isProvider: false,
  };
  assert.equal(resolveAccountType(legacyCustomer), 'customer');
  assert.equal(resolveAllowedMoneyMoves(legacyCustomer), 'both');

  const normCust = normalizeCustomerAccount(legacyCustomer);
  assert.equal(normCust.accountType, 'customer');
  assert.equal(normCust.allowedMoneyMoves, 'both');
  assert.equal(normCust.isProvider, false);

  const legacyProvider: Customer = {
    id: 'c-leg-2',
    name: 'Legacy Vendor',
    phone: '',
    address: '',
    openingBalance: 0,
    isProvider: true,
  };
  assert.equal(resolveAccountType(legacyProvider), 'both');
  assert.equal(resolveAllowedMoneyMoves(legacyProvider), 'both');

  const normProv = normalizeCustomerAccount(legacyProvider);
  assert.equal(normProv.accountType, 'both');
  assert.equal(normProv.allowedMoneyMoves, 'both');
  assert.equal(normProv.isProvider, true);

  assert.equal(deriveLegacyIsProvider('customer'), false);
  assert.equal(deriveLegacyIsProvider('provider'), true);
  assert.equal(deriveLegacyIsProvider('both'), true);
  assert.equal(deriveLegacyIsProvider('service'), false);
  assert.equal(formatAccountTypeLabel('service'), 'Service Provider');
});

test('all 12 (accountType x allowedMoneyMoves) combinations gate invoices, returns, purchases, service receipts, payments, and checks', () => {
  const roles: AccountType[] = ['customer', 'provider', 'both', 'service'];
  const moves: AllowedMoneyMoves[] = ['making', 'receiving', 'both'];

  for (const accountType of roles) {
    for (const allowedMoneyMoves of moves) {
      const account = normalizeCustomerAccount({
        id: `${accountType}-${allowedMoneyMoves}`,
        name: 'Test Account',
        accountType,
        allowedMoneyMoves,
      });

      const expectCustomer = accountType === 'customer' || accountType === 'both';
      const expectProvider = accountType === 'provider' || accountType === 'both';
      const expectService = accountType === 'service';
      const expectMakePay = allowedMoneyMoves === 'making' || allowedMoneyMoves === 'both';
      const expectRecvPay = allowedMoneyMoves === 'receiving' || allowedMoneyMoves === 'both';

      // Invoices & Return Slips
      assert.equal(canActAsCustomer(account), expectCustomer);
      // Purchases (goods suppliers)
      assert.equal(canActAsProvider(account), expectProvider);
      // Shipping / Service Receipts
      assert.equal(canActAsService(account), expectService);
      // Payments out & in + Checks (receiving)
      assert.equal(canMakePayment(account), expectMakePay);
      assert.equal(canReceivePayment(account), expectRecvPay);
      assert.equal(canDoMoneyMove(account, 'out'), expectMakePay);
      assert.equal(canDoMoneyMove(account, 'in'), expectRecvPay);
      // Legacy boolean stays synchronized with goods-provider role
      assert.equal(account.isProvider, expectProvider);
    }
  }
});

test('CSV import parser handles explicit columns, Arabic values, service providers, and legacy provider fallback', () => {
  assert.equal(parseImportedAccountType('Provider', false), 'provider');
  assert.equal(parseImportedAccountType('Customer', true), 'customer');
  assert.equal(parseImportedAccountType('Both', false), 'both');
  assert.equal(parseImportedAccountType('Service Provider', false), 'service');
  assert.equal(parseImportedAccountType('shipping', false), 'service');
  assert.equal(parseImportedAccountType('شحن', false), 'service');
  assert.equal(parseImportedAccountType('مقدم خدمة', false), 'service');
  assert.equal(parseImportedAccountType('مورد', false), 'provider');
  assert.equal(parseImportedAccountType('عميل ومورد', false), 'both');
  assert.equal(parseImportedAccountType('', true), 'both');
  assert.equal(parseImportedAccountType('', false), 'customer');

  assert.equal(parseImportedMoneyMoves('Making Payment'), 'making');
  assert.equal(parseImportedMoneyMoves('receiving'), 'receiving');
  assert.equal(parseImportedMoneyMoves('دفع فقط'), 'making');
  assert.equal(parseImportedMoneyMoves('استلام فقط'), 'receiving');
  assert.equal(parseImportedMoneyMoves('Both'), 'both');
  assert.equal(parseImportedMoneyMoves(''), 'both');
});

test('sanitizeRecordForFirestore preserves accountType (including service), allowedMoneyMoves, and syncs isProvider', () => {
  const providerOnly = sanitizeRecordForFirestore(
    'customers',
    {
      id: 'cust-p1',
      name: 'Supplier Co',
      phone: '0770',
      address: 'Baghdad',
      openingBalance: 100,
      accountType: 'provider',
      allowedMoneyMoves: 'making',
      isProvider: false,
    },
    'b1'
  );
  assert.equal(providerOnly.accountType, 'provider');
  assert.equal(providerOnly.allowedMoneyMoves, 'making');
  assert.equal(providerOnly.isProvider, true);

  const serviceAcc = sanitizeRecordForFirestore(
    'customers',
    {
      id: 'cust-s1',
      name: 'DHL Freight Co',
      phone: '0772',
      address: 'Erbil',
      openingBalance: 0,
      accountType: 'service',
      allowedMoneyMoves: 'making',
      isProvider: true,
    },
    'b1'
  );
  assert.equal(serviceAcc.accountType, 'service');
  assert.equal(serviceAcc.allowedMoneyMoves, 'making');
  assert.equal(serviceAcc.isProvider, false);

  const recvOnly = sanitizeRecordForFirestore(
    'customers',
    {
      id: 'cust-c1',
      name: 'Retail Buyer',
      phone: '0771',
      address: 'Basra',
      openingBalance: 0,
      isProvider: false,
      allowedMoneyMoves: 'receiving',
    },
    'b1'
  );
  assert.equal(recvOnly.accountType, 'customer');
  assert.equal(recvOnly.allowedMoneyMoves, 'receiving');
  assert.equal(recvOnly.isProvider, false);
});
