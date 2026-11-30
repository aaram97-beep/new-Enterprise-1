import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyData } from '../data/seedData.ts';
import type { DatabaseSchema, Intake, Payment } from '../types/index.ts';
import {
  intakeForeignTotal,
  intakeTotal,
  paidToIntakeForeign,
  intakeForeignBalance,
  paidToIntake,
  intakeBalance,
  supplierNativeBalances,
  custBalance,
  computeJournal,
  computeTrialBalance,
  computePnL,
  computeBalanceSheet,
  accBalance,
} from '../utils/calculations.ts';
import {
  computeIntakeAllocationSettlement,
  intakeCurrency,
  intakeExchangeRate,
  isForeignIntake,
  paymentRealizedFxDiff,
} from '../utils/currency.ts';
import { buildIntakeArrivalLines } from '../utils/arrivalHelpers.ts';

function setupBaseDb(): DatabaseSchema {
  const db = emptyData();
  db.settings.currency = 'USD';
  db.customers.push({
    id: 'prov-eu',
    name: 'Berlin Pharma GmbH',
    phone: '+49-30-1111',
    address: 'Berlin',
    openingBalance: 0,
    isProvider: true,
    accountType: 'provider',
    allowedMoneyMoves: 'making',
  });
  db.items.push({
    id: 'item-1',
    sku: 'MED-1',
    name: 'Amoxicillin',
    company: 'Berlin Pharma',
    group: 'Abx',
    cost: 10,
    price: 20,
    reorder: 5,
    barcode: '',
    note: '',
    batch: false,
  });
  db.accounts = [
    { id: 'acc-cash', name: 'Main Cashbox', type: 'cashbox', branchId: 'b1', opening: 5000 },
  ];
  return db;
}

describe('Multi-Currency Purchasing & Foreign Accounts Payable (Option 2)', () => {
  test('backward compatibility: base-currency intake without currency/exchangeRate behaves identically', () => {
    const db = setupBaseDb();
    const intake: Intake = {
      id: 'int-base',
      no: 'INT-1000',
      date: '2026-11-01',
      providerId: 'prov-eu',
      branchId: 'b1',
      lines: [{ itemId: 'item-1', qty: 10, cost: 50 }],
      total: 500,
    };
    db.intakes.push(intake);

    assert.equal(isForeignIntake(intake, 'USD'), false);
    assert.equal(intakeCurrency(intake, 'USD'), 'USD');
    assert.equal(intakeExchangeRate(intake, 'USD'), 1);
    assert.equal(intakeForeignTotal(intake), 500);
    assert.equal(intakeTotal(intake, 'USD'), 500);
    assert.equal(intakeBalance(db, intake), 500);
    assert.equal(custBalance(db, db.customers[0]), -500);

    const arrivalDraft = buildIntakeArrivalLines(intake, [], null, 'USD');
    assert.equal(arrivalDraft[0].cost, 50);
  });

  test('foreign purchase arrival converts item unit costs to base currency and balances trial balance', () => {
    const db = setupBaseDb();
    const intake: Intake = {
      id: 'int-eu-1',
      no: 'INT-1001',
      date: '2026-11-05',
      providerId: 'prov-eu',
      branchId: 'b1',
      currency: 'EUR',
      exchangeRate: 1.1,
      foreignTotal: 1000,
      total: 1100,
      lines: [{ itemId: 'item-1', qty: 10, cost: 100 }],
    };
    db.intakes.push(intake);

    assert.equal(isForeignIntake(intake, 'USD'), true);
    assert.equal(intakeForeignTotal(intake), 1000);
    assert.equal(intakeTotal(intake, 'USD'), 1100);
    assert.equal(intakeForeignBalance(db, intake), 1000);
    assert.equal(intakeBalance(db, intake), 1100);

    const native = supplierNativeBalances(db, 'prov-eu');
    assert.equal(native.length, 1);
    assert.equal(native[0].currency, 'EUR');
    assert.equal(native[0].foreignBalance, 1000);
    assert.equal(native[0].baseBalance, 1100);

    // Arrival converts 100 EUR -> 110 USD
    const arrivalDraft = buildIntakeArrivalLines(intake, [], null, 'USD');
    assert.equal(arrivalDraft[0].cost, 110);
    db.stocks.push({
      id: 'stk-1',
      itemId: 'item-1',
      branchId: 'b1',
      batchNo: 'LOT-1',
      expiry: '2028-01-01',
      qty: 10,
      cost: arrivalDraft[0].cost,
    });

    const tb = computeTrialBalance(db);
    assert.equal(tb.totals.dr, 1100);
    assert.equal(tb.totals.cr, 1100);
    assert.equal(
      tb.rows.some((r) => r.acct === 'Opening Balance Difference'),
      false
    );

    const bs = computeBalanceSheet(db);
    assert.equal(bs.inventory, 1100);
    assert.equal(bs.ap, 1100);
    assert.equal(bs.assets - bs.ap, bs.equity);
  });

  test('full settlement at higher payment exchange rate records Foreign Exchange Loss and zeroes AP', () => {
    const db = setupBaseDb();
    const intake: Intake = {
      id: 'int-eu-1',
      no: 'INT-1001',
      date: '2026-11-05',
      providerId: 'prov-eu',
      branchId: 'b1',
      currency: 'EUR',
      exchangeRate: 1.1,
      foreignTotal: 1000,
      total: 1100,
      lines: [{ itemId: 'item-1', qty: 10, cost: 100 }],
    };
    db.intakes.push(intake);
    db.stocks.push({
      id: 'stk-1',
      itemId: 'item-1',
      branchId: 'b1',
      batchNo: 'LOT-1',
      expiry: '2028-01-01',
      qty: 10,
      cost: 110,
    });

    const settlement = computeIntakeAllocationSettlement({
      intake,
      baseCurrency: 'USD',
      remainingForeignBalance: intakeForeignBalance(db, intake),
      remainingBookedBaseBalance: intakeBalance(db, intake),
      foreignAmount: 1000,
      paymentExchangeRate: 1.15,
    });

    assert.equal(settlement.actualBasePaid, 1150);
    assert.equal(settlement.bookedBaseRelieved, 1100);
    assert.equal(settlement.fxDiff, 50);

    const pay: Payment = {
      id: 'pay-1',
      no: 'PAY-1001',
      date: '2026-11-12',
      customerId: 'prov-eu',
      amount: settlement.actualBasePaid,
      disc: 0,
      method: 'cash',
      dir: 'out',
      branchId: 'b1',
      accountId: 'acc-cash',
      allocs: [
        {
          type: 'intake',
          docId: intake.id,
          amount: settlement.actualBasePaid,
          currency: 'EUR',
          foreignAmount: settlement.foreignSettled,
          exchangeRate: settlement.paymentExchangeRate,
          bookedAmount: settlement.bookedBaseRelieved,
          fxDiff: settlement.fxDiff,
        },
      ],
    };
    db.payments.push(pay);

    assert.equal(paidToIntakeForeign(db, intake), 1000);
    assert.equal(intakeForeignBalance(db, intake), 0);
    assert.equal(paidToIntake(db, intake), 1100);
    assert.equal(intakeBalance(db, intake), 0);
    assert.equal(custBalance(db, db.customers[0]), 0);
    assert.equal(accBalance(db, db.accounts[0]), 3850); // 5000 - 1150
    assert.equal(paymentRealizedFxDiff(db, pay), 50);

    // Journal & Trial Balance must balance cleanly
    const journal = computeJournal(db);
    const payEntry = journal.find((j) => j.ref === 'PAY-1001');
    assert.ok(payEntry);
    const apLine = payEntry.lines.find((l) => l.acct === 'Accounts Payable');
    const fxLine = payEntry.lines.find((l) => l.acct === 'Foreign Exchange Loss');
    const cashLine = payEntry.lines.find((l) => l.acct === 'Cash');
    assert.equal(apLine?.dr, 1100);
    assert.equal(fxLine?.dr, 50);
    assert.equal(cashLine?.cr, 1150);

    const tb = computeTrialBalance(db);
    assert.equal(tb.totals.dr, tb.totals.cr);
    assert.equal(
      tb.rows.some((r) => r.acct === 'Opening Balance Difference'),
      false
    );

    const pnl = computePnL(db);
    assert.equal(pnl.fxLoss, 50);
    assert.equal(pnl.fxGain, 0);
    assert.equal(pnl.netIncome, -50);

    const bs = computeBalanceSheet(db);
    assert.equal(bs.ap, 0);
    assert.equal(bs.cash, 3850);
    assert.equal(bs.inventory, 1100);
    assert.equal(bs.assets - bs.ap, bs.equity);
    // Starting equity was 5000 cash -> after 50 FX loss, equity = 4950
    assert.equal(bs.equity, 4950);
  });

  test('settlement at lower payment exchange rate records Foreign Exchange Gain and increases equity', () => {
    const db = setupBaseDb();
    const intake: Intake = {
      id: 'int-eu-2',
      no: 'INT-1002',
      date: '2026-11-05',
      providerId: 'prov-eu',
      branchId: 'b1',
      currency: 'EUR',
      exchangeRate: 1.1,
      foreignTotal: 1000,
      total: 1100,
      lines: [{ itemId: 'item-1', qty: 10, cost: 100 }],
    };
    db.intakes.push(intake);
    db.stocks.push({
      id: 'stk-2',
      itemId: 'item-1',
      branchId: 'b1',
      batchNo: 'LOT-2',
      expiry: '2028-01-01',
      qty: 10,
      cost: 110,
    });

    const settlement = computeIntakeAllocationSettlement({
      intake,
      baseCurrency: 'USD',
      remainingForeignBalance: 1000,
      remainingBookedBaseBalance: 1100,
      foreignAmount: 1000,
      paymentExchangeRate: 1.02,
    });

    assert.equal(settlement.actualBasePaid, 1020);
    assert.equal(settlement.bookedBaseRelieved, 1100);
    assert.equal(settlement.fxDiff, -80);

    db.payments.push({
      id: 'pay-2',
      no: 'PAY-1002',
      date: '2026-11-15',
      customerId: 'prov-eu',
      amount: settlement.actualBasePaid,
      disc: 0,
      method: 'cash',
      dir: 'out',
      branchId: 'b1',
      accountId: 'acc-cash',
      allocs: [
        {
          type: 'intake',
          docId: intake.id,
          amount: settlement.actualBasePaid,
          currency: 'EUR',
          foreignAmount: settlement.foreignSettled,
          exchangeRate: settlement.paymentExchangeRate,
          bookedAmount: settlement.bookedBaseRelieved,
          fxDiff: settlement.fxDiff,
        },
      ],
    });

    assert.equal(intakeForeignBalance(db, intake), 0);
    assert.equal(intakeBalance(db, intake), 0);
    assert.equal(custBalance(db, db.customers[0]), 0);

    const tb = computeTrialBalance(db);
    assert.equal(tb.totals.dr, tb.totals.cr);
    assert.equal(
      tb.rows.some((r) => r.acct === 'Opening Balance Difference'),
      false
    );

    const pnl = computePnL(db);
    assert.equal(pnl.fxGain, 80);
    assert.equal(pnl.fxLoss, 0);
    assert.equal(pnl.netIncome, 80);

    const bs = computeBalanceSheet(db);
    assert.equal(bs.ap, 0);
    assert.equal(bs.equity, 5080); // 5000 + 80 FX gain
  });

  test('partial payments in foreign currency track remaining native debt and eliminate penny rounding residual on full payoff', () => {
    const db = setupBaseDb();
    // Fractional rate 1.0875 -> 333.33 EUR * 1.0875 = 362.50, etc.
    const intake: Intake = {
      id: 'int-eu-3',
      no: 'INT-1003',
      date: '2026-11-01',
      providerId: 'prov-eu',
      branchId: 'b1',
      currency: 'EUR',
      exchangeRate: 1.0875,
      foreignTotal: 1000,
      total: 1087.5,
      lines: [{ itemId: 'item-1', qty: 10, cost: 100 }],
    };
    db.intakes.push(intake);

    // Part 1: Pay 600 EUR @ 1.12 = 672 USD paid, booked relieved = 600 * 1.0875 = 652.50 USD (FX Loss 19.50)
    const part1 = computeIntakeAllocationSettlement({
      intake,
      baseCurrency: 'USD',
      remainingForeignBalance: intakeForeignBalance(db, intake),
      remainingBookedBaseBalance: intakeBalance(db, intake),
      foreignAmount: 600,
      paymentExchangeRate: 1.12,
    });
    assert.equal(part1.actualBasePaid, 672);
    assert.equal(part1.bookedBaseRelieved, 652.5);
    assert.equal(part1.fxDiff, 19.5);

    db.payments.push({
      id: 'pay-p1',
      no: 'PAY-P1',
      date: '2026-11-05',
      customerId: 'prov-eu',
      amount: part1.actualBasePaid,
      disc: 0,
      method: 'cash',
      dir: 'out',
      branchId: 'b1',
      accountId: 'acc-cash',
      allocs: [
        {
          type: 'intake',
          docId: intake.id,
          amount: part1.actualBasePaid,
          currency: 'EUR',
          foreignAmount: part1.foreignSettled,
          exchangeRate: part1.paymentExchangeRate,
          bookedAmount: part1.bookedBaseRelieved,
          fxDiff: part1.fxDiff,
        },
      ],
    });

    assert.equal(intakeForeignBalance(db, intake), 400);
    assert.equal(intakeBalance(db, intake), 435); // 1087.50 - 652.50
    assert.equal(custBalance(db, db.customers[0]), -435);

    // Part 2: Pay remaining 400 EUR @ 1.05 = 420 USD paid, booked relieved = 435 USD (FX Gain 15.00)
    const part2 = computeIntakeAllocationSettlement({
      intake,
      baseCurrency: 'USD',
      remainingForeignBalance: intakeForeignBalance(db, intake),
      remainingBookedBaseBalance: intakeBalance(db, intake),
      foreignAmount: 400,
      paymentExchangeRate: 1.05,
    });
    assert.equal(part2.actualBasePaid, 420);
    assert.equal(part2.bookedBaseRelieved, 435);
    assert.equal(part2.fxDiff, -15);

    db.payments.push({
      id: 'pay-p2',
      no: 'PAY-P2',
      date: '2026-11-10',
      customerId: 'prov-eu',
      amount: part2.actualBasePaid,
      disc: 0,
      method: 'cash',
      dir: 'out',
      branchId: 'b1',
      accountId: 'acc-cash',
      allocs: [
        {
          type: 'intake',
          docId: intake.id,
          amount: part2.actualBasePaid,
          currency: 'EUR',
          foreignAmount: part2.foreignSettled,
          exchangeRate: part2.paymentExchangeRate,
          bookedAmount: part2.bookedBaseRelieved,
          fxDiff: part2.fxDiff,
        },
      ],
    });

    assert.equal(intakeForeignBalance(db, intake), 0);
    assert.equal(intakeBalance(db, intake), 0);
    assert.equal(custBalance(db, db.customers[0]), 0);
    assert.equal(supplierNativeBalances(db, 'prov-eu').length, 0);

    const tb = computeTrialBalance(db);
    assert.equal(tb.totals.dr, tb.totals.cr);
    const pnl = computePnL(db);
    assert.equal(pnl.fxLoss, 19.5);
    assert.equal(pnl.fxGain, 15);
    assert.equal(pnl.netFx, -4.5);

    const bs = computeBalanceSheet(db);
    assert.equal(bs.ap, 0);
    assert.equal(bs.assets - bs.ap, bs.equity);
  });

  test('settlement discount combined with foreign payment balances Trial Balance and Customer Balance', () => {
    const db = setupBaseDb();
    const intake: Intake = {
      id: 'int-eu-4',
      no: 'INT-1004',
      date: '2026-11-01',
      providerId: 'prov-eu',
      branchId: 'b1',
      currency: 'EUR',
      exchangeRate: 1.1,
      foreignTotal: 500,
      total: 550,
      lines: [{ itemId: 'item-1', qty: 5, cost: 100 }],
    };
    db.intakes.push(intake);

    // Total settled against invoice in USD at rate 1.20 = 600 USD (500 EUR * 1.20)
    // Supplier gives 25 USD settlement discount, so cash paid = 575 USD, disc = 25 USD
    const settlement = computeIntakeAllocationSettlement({
      intake,
      baseCurrency: 'USD',
      remainingForeignBalance: 500,
      remainingBookedBaseBalance: 550,
      foreignAmount: 500,
      paymentExchangeRate: 1.2,
    });

    db.payments.push({
      id: 'pay-disc',
      no: 'PAY-DISC',
      date: '2026-11-08',
      customerId: 'prov-eu',
      amount: 575,
      disc: 25,
      method: 'cash',
      dir: 'out',
      branchId: 'b1',
      accountId: 'acc-cash',
      allocs: [
        {
          type: 'intake',
          docId: intake.id,
          amount: settlement.actualBasePaid, // 600
          currency: 'EUR',
          foreignAmount: settlement.foreignSettled, // 500
          exchangeRate: settlement.paymentExchangeRate, // 1.2
          bookedAmount: settlement.bookedBaseRelieved, // 550
          fxDiff: settlement.fxDiff, // +50
        },
      ],
    });

    assert.equal(intakeForeignBalance(db, intake), 0);
    assert.equal(intakeBalance(db, intake), 0);
    assert.equal(custBalance(db, db.customers[0]), 0);

    const tb = computeTrialBalance(db);
    // Dr AP 550 + Dr FX Loss 50 = 600; Cr Cash 575 + Cr Disc Received 25 = 600
    assert.equal(tb.totals.dr, tb.totals.cr);
    assert.equal(
      tb.rows.some((r) => r.acct === 'Opening Balance Difference'),
      false
    );
  });
});
