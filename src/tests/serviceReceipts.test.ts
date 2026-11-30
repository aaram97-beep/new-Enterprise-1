import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyData } from '../data/seedData.ts';
import type {
  Arrival,
  Customer,
  DatabaseSchema,
  Delivery,
  Disposal,
  Intake,
  Invoice,
  ServiceReceipt,
  Transfer,
} from '../types/index.ts';
import {
  canActAsCustomer,
  canActAsProvider,
  canActAsService,
  canMakePayment,
  canReceivePayment,
} from '../utils/accountRoles.ts';
import {
  allocateServiceReceipt,
  computeIntakeLandedSummary,
  computeItemCostProfitRows,
  distributeByWeight,
  getLandedUnitCostForIntakeItem,
  recalculateLandedCostsForIntakes,
  serviceReceiptBaseTotal,
  serviceReceiptForeignTotal,
} from '../utils/landedCost.ts';
import { buildIntakeArrivalLines } from '../utils/arrivalHelpers.ts';
import {
  accBalance,
  computeBalanceSheet,
  computeJournal,
  computePnL,
  computeTrialBalance,
  custBalance,
  paidToServiceReceipt,
  serviceReceiptBalance,
  serviceReceiptForeignBalance,
  serviceReceiptTotal,
  supplierNativeBalances,
} from '../utils/calculations.ts';
import { computeIntakeAllocationSettlement } from '../utils/currency.ts';

function setupBaseDb(): DatabaseSchema {
  const db = emptyData();
  db.settings.currency = 'USD';
  db.customers = [
    {
      id: 'sup-1',
      name: 'Supplier Alpha',
      phone: '',
      address: '',
      openingBalance: 0,
      isProvider: true,
      accountType: 'provider',
      allowedMoneyMoves: 'making',
    },
    {
      id: 'sup-2',
      name: 'Supplier Beta',
      phone: '',
      address: '',
      openingBalance: 0,
      isProvider: true,
      accountType: 'provider',
      allowedMoneyMoves: 'making',
    },
    {
      id: 'svc-intl',
      name: 'Global Ocean Freight',
      phone: '',
      address: '',
      openingBalance: 0,
      isProvider: false,
      accountType: 'service',
      allowedMoneyMoves: 'making',
    },
    {
      id: 'svc-dom',
      name: 'National Inland Trucking',
      phone: '',
      address: '',
      openingBalance: 0,
      isProvider: false,
      accountType: 'service',
      allowedMoneyMoves: 'making',
    },
    {
      id: 'cust-1',
      name: 'City Pharmacy',
      phone: '',
      address: '',
      openingBalance: 0,
      isProvider: false,
      accountType: 'customer',
      allowedMoneyMoves: 'receiving',
    },
  ];
  db.items = [
    {
      id: 'item-a',
      sku: 'SKU-A',
      name: 'Widget A',
      company: 'Alpha',
      group: 'Med',
      cost: 10,
      price: 20,
      reorder: 5,
      barcode: '',
      note: '',
      batch: true,
    },
    {
      id: 'item-b',
      sku: 'SKU-B',
      name: 'Widget B',
      company: 'Beta',
      group: 'Med',
      cost: 30,
      price: 50,
      reorder: 5,
      barcode: '',
      note: '',
      batch: true,
    },
  ];
  db.accounts = [
    { id: 'acc-cash', name: 'Main Cash', type: 'cashbox', branchId: 'b1', opening: 10000 },
  ];
  return db;
}

describe('Service Accounts, Multi-Supplier Shipping Receipts & Late Cost Propagation', () => {
  test('service account is excluded from customer & goods-supplier roles while enabled for services and Payment Book', () => {
    const db = setupBaseDb();
    const svc = db.customers.find((c) => c.id === 'svc-intl') as Customer;
    assert.equal(canActAsService(svc), true);
    assert.equal(canActAsCustomer(svc), false);
    assert.equal(canActAsProvider(svc), false);
    assert.equal(canMakePayment(svc), true);
    assert.equal(canReceivePayment(svc), false);
  });

  test('distributeByWeight distributes cent-exact amounts with largest remainder', () => {
    const parts = distributeByWeight(100, [1, 1, 1]);
    assert.deepEqual(parts, [33.34, 33.33, 33.33]);
    assert.equal(
      Math.round(parts.reduce((a, b) => a + b, 0) * 100),
      10000
    );
  });

  test('Option B: one ServiceReceipt splits across multiple Purchase Receipts from different suppliers (by value and qty)', () => {
    const db = setupBaseDb();
    // Intake 1 from Supplier Alpha: 100 * $10 = $1,000
    const int1: Intake = {
      id: 'int-1',
      no: 'INT-1001',
      date: '2026-11-01',
      providerId: 'sup-1',
      branchId: 'b1',
      total: 1000,
      lines: [{ itemId: 'item-a', qty: 100, cost: 10 }],
    };
    // Intake 2 from Supplier Beta: 100 * $30 = $3,000
    const int2: Intake = {
      id: 'int-2',
      no: 'INT-1002',
      date: '2026-11-02',
      providerId: 'sup-2',
      branchId: 'b1',
      total: 3000,
      lines: [{ itemId: 'item-b', qty: 100, cost: 30 }],
    };
    db.intakes.push(int1, int2);

    // By value: $400 freight on ($1,000 + $3,000 = $4,000) => $100 to INT-1 (+$1/unit), $300 to INT-2 (+$3/unit)
    const srvByVal: ServiceReceipt = {
      id: 'srv-val',
      no: 'SRV-1001',
      date: '2026-11-03',
      providerId: 'svc-intl',
      branchId: 'b1',
      allocationMethod: 'value',
      intakeIds: ['int-1', 'int-2'],
      lines: [{ description: 'Sea Freight Container', amount: 400 }],
      total: 400,
    };
    const resVal = allocateServiceReceipt(srvByVal, db.intakes, 'USD');
    assert.equal(resVal.byIntakeTotal['int-1'], 100);
    assert.equal(resVal.byIntakeTotal['int-2'], 300);

    // By qty: 100 units vs 100 units => $200 to INT-1 (+$2/unit), $200 to INT-2 (+$2/unit)
    const srvByQty: ServiceReceipt = {
      ...srvByVal,
      id: 'srv-qty',
      allocationMethod: 'qty',
    };
    const resQty = allocateServiceReceipt(srvByQty, db.intakes, 'USD');
    assert.equal(resQty.byIntakeTotal['int-1'], 200);
    assert.equal(resQty.byIntakeTotal['int-2'], 200);

    db.serviceReceipts.push(srvByVal);
    assert.equal(getLandedUnitCostForIntakeItem(int1, 'item-a', db.intakes, db.serviceReceipts, 'USD'), 11);
    assert.equal(getLandedUnitCostForIntakeItem(int2, 'item-b', db.intakes, db.serviceReceipts, 'USD'), 33);

    const arrLines = buildIntakeArrivalLines(int1, [], null, 'USD', db.intakes, db.serviceReceipts);
    assert.equal(arrLines[0].cost, 11);
  });

  test('multi-stage shipping (international + domestic inside-country) stacks onto same Purchase Receipt', () => {
    const db = setupBaseDb();
    const int1: Intake = {
      id: 'int-1',
      no: 'INT-1001',
      date: '2026-11-01',
      providerId: 'sup-1',
      branchId: 'b1',
      total: 1000,
      lines: [{ itemId: 'item-a', qty: 100, cost: 10 }],
    };
    db.intakes.push(int1);

    const intlSrv: ServiceReceipt = {
      id: 'srv-1',
      no: 'SRV-1001',
      date: '2026-11-02',
      providerId: 'svc-intl',
      branchId: 'b1',
      allocationMethod: 'value',
      intakeIds: ['int-1'],
      lines: [{ description: 'International Air Freight', amount: 150 }],
      total: 150,
    };
    const domSrv: ServiceReceipt = {
      id: 'srv-2',
      no: 'SRV-1002',
      date: '2026-11-04',
      providerId: 'svc-dom',
      branchId: 'b1',
      allocationMethod: 'qty',
      intakeIds: ['int-1'],
      lines: [
        { description: 'Port Clearance', amount: 25 },
        { description: 'Domestic Trucking', amount: 25 },
      ],
      total: 50,
    };
    db.serviceReceipts.push(intlSrv, domSrv);

    const summary = computeIntakeLandedSummary(int1, db.intakes, db.serviceReceipts, 'USD');
    assert.equal(summary.goodsBaseTotal, 1000);
    assert.equal(summary.serviceBaseTotal, 200);
    assert.equal(summary.landedTotal, 1200);
    assert.equal(summary.attachedServices.length, 2);
    assert.equal(summary.byItem['item-a'].landedUnitCost, 12);
  });

  test('unlinked Service Receipt (intakeIds: []) posts to Operating Expenses and keeps Trial Balance balanced', () => {
    const db = setupBaseDb();
    const srvUnlinked: ServiceReceipt = {
      id: 'srv-opex',
      no: 'SRV-9001',
      date: '2026-11-05',
      providerId: 'svc-dom',
      branchId: 'b1',
      allocationMethod: 'value',
      intakeIds: [],
      lines: [{ description: 'Monthly Warehouse Courier Retainer', amount: 250 }],
      total: 250,
    };
    db.serviceReceipts.push(srvUnlinked);

    const tb = computeTrialBalance(db);
    assert.equal(tb.totals.dr, tb.totals.cr);
    const opexRow = tb.rows.find((r) => r.acct === 'Operating Expenses');
    const apRow = tb.rows.find((r) => r.acct === 'Accounts Payable');
    assert.equal(opexRow?.dr, 250);
    assert.equal(apRow?.cr, 250);

    const pnl = computePnL(db);
    assert.equal(pnl.opex, 250);
    assert.equal(pnl.netIncome, -250);

    const bs = computeBalanceSheet(db);
    assert.equal(bs.ap, 250);
    assert.equal(bs.inventory, 0);
    assert.equal(bs.assets - bs.ap, bs.equity);
  });

  test('strict batch-level cost isolation: existing stock layers ($10) are untouched when new shipment batch arrives ($12)', () => {
    const db = setupBaseDb();
    // Existing pre-shipment stock at $10 (including same batch/expiry & blank batch/expiry)
    db.stocks.push(
      {
        id: 'stk-old-same-lot',
        itemId: 'item-a',
        branchId: 'b1',
        batchNo: 'LOT-A',
        expiry: '2028-01-01',
        qty: 50,
        cost: 10,
      },
      {
        id: 'stk-old-blank',
        itemId: 'item-a',
        branchId: 'b1',
        batchNo: '',
        expiry: '',
        qty: 30,
        cost: 10,
      }
    );

    const int1: Intake = {
      id: 'int-1',
      no: 'INT-1001',
      date: '2026-11-10',
      providerId: 'sup-1',
      branchId: 'b1',
      total: 1000,
      lines: [{ itemId: 'item-a', qty: 100, cost: 10 }],
    };
    const arr1: Arrival = {
      id: 'arr-1',
      no: 'ARR-1001',
      date: '2026-11-11',
      intakeId: 'int-1',
      branchId: 'b1',
      lines: [{ itemId: 'item-a', qty: 100, cost: 10, batchNo: 'LOT-A', expiry: '2028-01-01' }],
    };
    // Linked stock layer tagged with arrivalId + intakeId
    db.intakes.push(int1);
    db.arrivals.push(arr1);
    db.stocks.push({
      id: 'stk-new',
      itemId: 'item-a',
      branchId: 'b1',
      batchNo: 'LOT-A',
      expiry: '2028-01-01',
      qty: 100,
      cost: 10,
      arrivalId: 'arr-1',
      intakeId: 'int-1',
    });

    const srv: ServiceReceipt = {
      id: 'srv-late',
      no: 'SRV-1005',
      date: '2026-11-15',
      providerId: 'svc-intl',
      branchId: 'b1',
      allocationMethod: 'qty',
      intakeIds: ['int-1'],
      lines: [{ description: 'Freight', amount: 200 }],
      total: 200,
    };
    db.serviceReceipts.push(srv);

    const res = recalculateLandedCostsForIntakes(db, ['int-1'], {
      serviceReceiptId: srv.id,
      serviceReceiptNo: srv.no,
      ts: 1700000001000,
    });

    const oldSameLot = res.db.stocks.find((s) => s.id === 'stk-old-same-lot');
    const oldBlank = res.db.stocks.find((s) => s.id === 'stk-old-blank');
    const newBatch = res.db.stocks.find((s) => s.id === 'stk-new');
    assert.equal(oldSameLot?.cost, 10);
    assert.equal(oldBlank?.cost, 10);
    assert.equal(newBatch?.cost, 12);

    // Weighted item cost across 80*$10 + 100*$12 = $2,000 / 180 = 11.1111
    const rows = computeItemCostProfitRows(res.db, 'b1');
    const rowA = rows.find((r) => r.itemId === 'item-a')!;
    assert.equal(rowA.onHandQty, 180);
    assert.equal(rowA.stockCostValue, 2000);
    assert.equal(rowA.weightedUnitCost, 11.1111);
    assert.equal(rowA.layerCount, 3);
  });

  test('late shipping bill after arrival & sale propagates to all purchase units, linked docs, COGS, and appends LateCostNotice', () => {
    const db = setupBaseDb();
    // Pre-existing batch @ $10 (unrelated to int-1)
    db.stocks.push({
      id: 'stk-unrelated',
      itemId: 'item-a',
      branchId: 'b1',
      batchNo: 'OLD-1',
      expiry: '2027-01-01',
      qty: 20,
      cost: 10,
    });

    // Purchase 100 units @ $10 = $1,000
    const int1: Intake = {
      id: 'int-1',
      no: 'INT-1001',
      date: '2026-11-01',
      providerId: 'sup-1',
      branchId: 'b1',
      total: 1000,
      lines: [{ itemId: 'item-a', qty: 100, cost: 10 }],
    };
    const arr1: Arrival = {
      id: 'arr-1',
      no: 'ARR-1001',
      date: '2026-11-02',
      intakeId: 'int-1',
      branchId: 'b1',
      lines: [{ itemId: 'item-a', qty: 100, cost: 10, batchNo: 'B-2026', expiry: '2028-06-01' }],
    };
    // Suppose 40 arrived units sold, 10 transferred, 5 disposed, 45 remain in stk-arr1
    db.stocks.push({
      id: 'stk-arr1',
      itemId: 'item-a',
      branchId: 'b1',
      batchNo: 'B-2026',
      expiry: '2028-06-01',
      qty: 45,
      cost: 10,
      arrivalId: 'arr-1',
      intakeId: 'int-1',
    });

    const inv1: Invoice = {
      id: 'inv-1',
      no: 'INV-1001',
      date: '2026-11-05',
      customerId: 'cust-1',
      branchId: 'b1',
      orderDiscType: 'amt',
      orderDiscVal: 0,
      sub: 800,
      discAmt: 0,
      tax: 0,
      total: 800,
      lines: [
        {
          itemId: 'item-a',
          qty: 40,
          price: 20,
          discType: 'amt',
          discVal: 0,
          cost: 10,
          stockId: 'stk-arr1',
          arrivalId: 'arr-1',
          intakeId: 'int-1',
        },
      ],
    };
    const del1: Delivery = {
      id: 'del-1',
      no: 'DEL-1001',
      date: '2026-11-05',
      invoiceId: 'inv-1',
      customerId: 'cust-1',
      branchId: 'b1',
      lines: [
        {
          itemId: 'item-a',
          qty: 40,
          batchNo: 'B-2026',
          expiry: '2028-06-01',
          cost: 10,
          stockId: 'stk-arr1',
          arrivalId: 'arr-1',
          intakeId: 'int-1',
        },
      ],
    };
    const trf1: Transfer = {
      id: 'trf-1',
      no: 'TRF-1001',
      date: '2026-11-06',
      fromBranchId: 'b1',
      toBranchId: 'b2',
      status: 'completed',
      lines: [
        {
          itemId: 'item-a',
          qty: 10,
          batchNo: 'B-2026',
          expiry: '2028-06-01',
          cost: 10,
          stockId: 'stk-arr1',
          arrivalId: 'arr-1',
          intakeId: 'int-1',
        },
      ],
    };
    const dsp1: Disposal = {
      id: 'dsp-1',
      no: 'DSP-1001',
      date: '2026-11-07',
      branchId: 'b1',
      status: 'approved',
      loss: 50,
      lines: [
        {
          itemId: 'item-a',
          qty: 5,
          batchNo: 'B-2026',
          cost: 10,
          stockId: 'stk-arr1',
          arrivalId: 'arr-1',
          intakeId: 'int-1',
          reason: 'Damaged',
        },
      ],
    };

    db.intakes.push(int1);
    db.arrivals.push(arr1);
    db.invoices.push(inv1);
    db.deliveries.push(del1);
    db.transfers.push(trf1);
    db.disposals.push(dsp1);

    // Late shipping bill arrives on Nov 12 for $200 (+$2/unit across ALL 100 units!)
    const lateSrv: ServiceReceipt = {
      id: 'srv-late-1',
      no: 'SRV-1010',
      date: '2026-11-12',
      providerId: 'svc-intl',
      branchId: 'b1',
      allocationMethod: 'value',
      intakeIds: ['int-1'],
      lines: [{ description: 'Late Port Demurrage & Freight', amount: 200 }],
      total: 200,
    };
    db.serviceReceipts.push(lateSrv);

    const res = recalculateLandedCostsForIntakes(db, ['int-1'], {
      serviceReceiptId: lateSrv.id,
      serviceReceiptNo: lateSrv.no,
      ts: 1700000002000,
    });

    // Check ArrivalLine, StockBatch (only linked), DeliveryLine, InvoiceLine, TransferLine, DisposalLine + loss
    assert.equal(res.db.arrivals[0].lines[0].cost, 12);
    assert.equal(res.db.stocks.find((s) => s.id === 'stk-arr1')?.cost, 12);
    assert.equal(res.db.stocks.find((s) => s.id === 'stk-unrelated')?.cost, 10);
    assert.equal(res.db.deliveries[0].lines[0].cost, 12);
    assert.equal(res.db.invoices[0].lines[0].cost, 12);
    assert.equal(res.db.transfers[0].lines[0].cost, 12);
    assert.equal(res.db.disposals[0].lines[0].cost, 12);
    assert.equal(res.db.disposals[0].loss, 60); // 5 * $12

    // Check accountant LateCostNotice on the purchase
    assert.equal(res.lateNoticesAdded.length, 1);
    const updatedIntake = res.db.intakes.find((i) => i.id === 'int-1')!;
    assert.equal(updatedIntake.lateCostNotices?.length, 1);
    const notice = updatedIntake.lateCostNotices![0];
    assert.equal(notice.serviceReceiptNo, 'SRV-1010');
    assert.equal(notice.addedBaseAmount, 200);
    assert.equal(notice.arrivedQtyAffected, 100);
    assert.equal(notice.soldQtyAffected, 40);
    assert.match(notice.message, /40 unit\(s\)/);

    // Verify invoice-based PnL reflects updated landed COGS (40 * $12 = $480, Disposal writeoff = $60)
    const pnl = computePnL(res.db, undefined, undefined, 'invoice');
    assert.equal(pnl.revenue, 800);
    assert.equal(pnl.cogs, 480);
    assert.equal(pnl.gross, 320);
    assert.equal(pnl.writeoffs, 60);
    assert.equal(pnl.opex, 0); // linked service is capitalized in Inventory/COGS, NOT opex!

    // Trial Balance & Balance Sheet invariants
    const tb = computeTrialBalance(res.db);
    assert.equal(tb.totals.dr, tb.totals.cr);
    const bs = computeBalanceSheet(res.db);
    assert.equal(bs.ap, 1200); // $1,000 supplier + $200 shipper
    assert.equal(bs.assets - bs.ap, bs.equity);

    // Deleting the late service receipt reverts costs back to $10 and adds a removal notice
    const prevAlloc = { 'int-1': 200 };
    const dbAfterDel: DatabaseSchema = {
      ...res.db,
      serviceReceipts: [],
    };
    const delRes = recalculateLandedCostsForIntakes(dbAfterDel, ['int-1'], {
      serviceReceiptId: lateSrv.id,
      serviceReceiptNo: lateSrv.no,
      isDelete: true,
      previousAllocatedByIntake: prevAlloc,
      ts: 1700000003000,
    });
    assert.equal(delRes.db.stocks.find((s) => s.id === 'stk-arr1')?.cost, 10);
    assert.equal(delRes.db.deliveries[0].lines[0].cost, 10);
    const updatedAfterDel = delRes.db.intakes.find((i) => i.id === 'int-1')!;
    assert.equal(updatedAfterDel.lateCostNotices?.length, 2);
    assert.equal(updatedAfterDel.lateCostNotices![1].addedBaseAmount, -200);
  });

  test('foreign-currency Service Receipt payment records FX Gain/Loss, zeroes balances, and keeps statements balanced', () => {
    const db = setupBaseDb();
    const int1: Intake = {
      id: 'int-1',
      no: 'INT-1001',
      date: '2026-11-01',
      providerId: 'sup-1',
      branchId: 'b1',
      total: 1000,
      lines: [{ itemId: 'item-a', qty: 100, cost: 10 }],
    };
    const arr1: Arrival = {
      id: 'arr-1',
      no: 'ARR-1001',
      date: '2026-11-02',
      intakeId: 'int-1',
      branchId: 'b1',
      lines: [{ itemId: 'item-a', qty: 100, cost: 12, batchNo: 'L1', expiry: '2028-01-01' }],
    };
    db.stocks.push({
      id: 'stk-1',
      itemId: 'item-a',
      branchId: 'b1',
      batchNo: 'L1',
      expiry: '2028-01-01',
      qty: 100,
      cost: 12,
      arrivalId: 'arr-1',
      intakeId: 'int-1',
    });

    // EUR 200 freight booked @ 1.00 = $200 base
    const srvFx: ServiceReceipt = {
      id: 'srv-fx',
      no: 'SRV-2001',
      date: '2026-11-02',
      providerId: 'svc-intl',
      branchId: 'b1',
      currency: 'EUR',
      exchangeRate: 1.0,
      foreignTotal: 200,
      total: 200,
      allocationMethod: 'value',
      intakeIds: ['int-1'],
      lines: [{ description: 'EUR Ocean Freight', amount: 200 }],
    };
    db.intakes.push(int1);
    db.arrivals.push(arr1);
    db.serviceReceipts.push(srvFx);

    assert.equal(serviceReceiptForeignTotal(srvFx), 200);
    assert.equal(serviceReceiptBaseTotal(srvFx, 'USD'), 200);
    assert.equal(serviceReceiptTotal(srvFx, 'USD'), 200);
    assert.equal(serviceReceiptBalance(db, srvFx), 200);
    assert.equal(serviceReceiptForeignBalance(db, srvFx), 200);
    assert.equal(custBalance(db, db.customers.find((c) => c.id === 'svc-intl')!), -200);

    const native = supplierNativeBalances(db, 'svc-intl');
    assert.equal(native.length, 1);
    assert.equal(native[0].currency, 'EUR');
    assert.equal(native[0].foreignBalance, 200);

    // Pay EUR 200 at rate 1.15 => $230 cash paid, $200 AP relieved, $30 FX Loss
    const settle = computeIntakeAllocationSettlement({
      intake: srvFx,
      baseCurrency: 'USD',
      remainingForeignBalance: 200,
      remainingBookedBaseBalance: 200,
      foreignAmount: 200,
      paymentExchangeRate: 1.15,
    });
    assert.equal(settle.actualBasePaid, 230);
    assert.equal(settle.bookedBaseRelieved, 200);
    assert.equal(settle.fxDiff, 30);

    db.payments.push({
      id: 'pay-srv',
      no: 'PAY-2001',
      date: '2026-11-10',
      customerId: 'svc-intl',
      amount: settle.actualBasePaid,
      disc: 0,
      method: 'cash',
      dir: 'out',
      branchId: 'b1',
      accountId: 'acc-cash',
      allocs: [
        {
          type: 'service',
          docId: srvFx.id,
          amount: settle.actualBasePaid,
          currency: 'EUR',
          foreignAmount: settle.foreignSettled,
          exchangeRate: settle.paymentExchangeRate,
          bookedAmount: settle.bookedBaseRelieved,
          fxDiff: settle.fxDiff,
        },
      ],
    });

    assert.equal(paidToServiceReceipt(db, srvFx), 200);
    assert.equal(serviceReceiptBalance(db, srvFx), 0);
    assert.equal(serviceReceiptForeignBalance(db, srvFx), 0);
    assert.equal(custBalance(db, db.customers.find((c) => c.id === 'svc-intl')!), 0);
    assert.equal(accBalance(db, db.accounts[0]), 9770); // 10000 - 230

    const journal = computeJournal(db);
    const srvJournal = journal.find((j) => j.ref === 'SRV-2001');
    assert.ok(srvJournal);
    assert.equal(srvJournal.lines.find((l) => l.acct === 'Inventory')?.dr, 200);
    assert.equal(srvJournal.lines.find((l) => l.acct === 'Accounts Payable')?.cr, 200);

    const tb = computeTrialBalance(db);
    assert.equal(tb.totals.dr, tb.totals.cr);
    const pnl = computePnL(db);
    assert.equal(pnl.fxLoss, 30);
    const bs = computeBalanceSheet(db);
    assert.equal(bs.ap, 1000); // only sup-1 remains unpaid
    assert.equal(bs.assets - bs.ap, bs.equity);
  });
});
