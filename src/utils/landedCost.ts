import type {
  Arrival,
  DatabaseSchema,
  Delivery,
  Disposal,
  Intake,
  Invoice,
  LateCostNotice,
  ServiceAllocationMethod,
  ServiceReceipt,
  StockBatch,
  Transfer,
} from '../types';
import { r2, uid } from './formatters';
import { intakeExchangeRate, resolveBaseCurrency, roundRate } from './currency';

export const r4 = (v: number | string | null | undefined): number => {
  return Math.round((Number(v) || 0) * 10000) / 10000;
};

export const serviceReceiptForeignTotal = (
  srv: Pick<ServiceReceipt, 'lines'> | null | undefined
): number => {
  return r2((srv?.lines || []).reduce((sum, l) => sum + r2(+l.amount || 0), 0));
};

export const serviceReceiptBaseTotal = (
  srv: Pick<ServiceReceipt, 'lines' | 'currency' | 'exchangeRate'> | null | undefined,
  baseCurrency = '$'
): number => {
  if (!srv) return 0;
  const foreign = serviceReceiptForeignTotal(srv);
  const rate = intakeExchangeRate(srv, baseCurrency);
  return r2(foreign * rate);
};

/**
 * Distributes `totalAmount` across `weights` using largest-remainder integer-cent rounding
 * so the sum of allocations matches `r2(totalAmount)` exactly.
 */
export function distributeByWeight(totalAmount: number, weights: number[]): number[] {
  const n = weights.length;
  if (n === 0) return [];
  const totalCents = Math.round(r2(totalAmount) * 100);
  if (totalCents === 0) return weights.map(() => 0);

  const safeWeights = weights.map((w) => (Number.isFinite(w) && w > 0 ? w : 0));
  const sumW = safeWeights.reduce((a, b) => a + b, 0);
  const effectiveWeights = sumW > 0 ? safeWeights : weights.map(() => 1);
  const effSum = effectiveWeights.reduce((a, b) => a + b, 0);

  const exact = effectiveWeights.map((w) => (totalCents * w) / effSum);
  const floors = exact.map((e) => Math.floor(e));
  let remainder = totalCents - floors.reduce((a, b) => a + b, 0);

  const ranked = exact
    .map((e, idx) => ({ idx, frac: e - floors[idx] }))
    .sort((a, b) => b.frac - a.frac || a.idx - b.idx);

  for (let i = 0; i < ranked.length && remainder > 0; i++) {
    floors[ranked[i].idx] += 1;
    remainder -= 1;
  }

  return floors.map((c) => r2(c / 100));
}

export interface ServiceAllocationTarget {
  intakeId: string;
  intakeNo: string;
  itemId: string;
  qty: number;
  goodsBaseValue: number;
  allocatedBaseCost: number;
  allocatedPerUnit: number;
}

export interface ServiceAllocationResult {
  serviceReceiptId: string;
  serviceBaseTotal: number;
  method: ServiceAllocationMethod;
  byIntakeTotal: Record<string, number>;
  targets: ServiceAllocationTarget[];
}

/**
 * Allocates a single ServiceReceipt's total base cost across all lines of its linked Intakes.
 */
export function allocateServiceReceipt(
  srv: Pick<ServiceReceipt, 'id' | 'intakeIds' | 'allocationMethod' | 'lines' | 'currency' | 'exchangeRate'>,
  intakes: Intake[],
  baseCurrency = '$'
): ServiceAllocationResult {
  const srvBase = serviceReceiptBaseTotal(srv, baseCurrency);
  const method: ServiceAllocationMethod = srv.allocationMethod === 'qty' ? 'qty' : 'value';
  const linkedIds = Array.from(new Set((srv.intakeIds || []).filter(Boolean)));
  const byIntakeTotal: Record<string, number> = {};

  interface RawSlot {
    intakeId: string;
    intakeNo: string;
    itemId: string;
    qty: number;
    goodsBaseValue: number;
  }
  const slots: RawSlot[] = [];

  for (const intakeId of linkedIds) {
    const intake = intakes.find((i) => i.id === intakeId);
    if (!intake) continue;
    const rate = intakeExchangeRate(intake, baseCurrency);
    for (const line of intake.lines || []) {
      const qty = r2(+line.qty || 0);
      if (!line.itemId || qty <= 0) continue;
      const goodsBaseValue = r2(qty * (+line.cost || 0) * rate);
      slots.push({
        intakeId: intake.id,
        intakeNo: intake.no,
        itemId: line.itemId,
        qty,
        goodsBaseValue,
      });
    }
  }

  if (slots.length === 0 || srvBase <= 0) {
    return {
      serviceReceiptId: srv.id,
      serviceBaseTotal: srvBase,
      method,
      byIntakeTotal,
      targets: [],
    };
  }

  const weights =
    method === 'qty'
      ? slots.map((s) => s.qty)
      : slots.map((s) => s.goodsBaseValue);
  const allocated = distributeByWeight(srvBase, weights);

  const targets: ServiceAllocationTarget[] = slots.map((s, idx) => {
    const allocBase = allocated[idx] ?? 0;
    byIntakeTotal[s.intakeId] = r2((byIntakeTotal[s.intakeId] || 0) + allocBase);
    return {
      intakeId: s.intakeId,
      intakeNo: s.intakeNo,
      itemId: s.itemId,
      qty: s.qty,
      goodsBaseValue: s.goodsBaseValue,
      allocatedBaseCost: allocBase,
      allocatedPerUnit: s.qty > 0 ? r4(allocBase / s.qty) : 0,
    };
  });

  return {
    serviceReceiptId: srv.id,
    serviceBaseTotal: srvBase,
    method,
    byIntakeTotal,
    targets,
  };
}

export interface IntakeItemLandedBreakdown {
  intakeId: string;
  itemId: string;
  qty: number;
  goodsBaseTotal: number;
  goodsUnitCost: number;
  serviceBaseTotal: number;
  serviceUnitCost: number;
  landedTotal: number;
  landedUnitCost: number;
  serviceBreakdown: {
    serviceReceiptId: string;
    serviceReceiptNo: string;
    providerId: string;
    allocatedBaseCost: number;
  }[];
}

export interface IntakeLandedSummary {
  intakeId: string;
  goodsBaseTotal: number;
  serviceBaseTotal: number;
  landedTotal: number;
  attachedServices: {
    serviceReceipt: ServiceReceipt;
    allocatedToThisIntake: number;
  }[];
  byItem: Record<string, IntakeItemLandedBreakdown>;
}

/**
 * Computes the complete landed cost summary (goods + all attached shipping/service receipts)
 * for a given Purchase Receipt (`Intake`).
 */
export function computeIntakeLandedSummary(
  intake: Intake,
  allIntakes: Intake[],
  serviceReceipts: ServiceReceipt[],
  baseCurrency = '$'
): IntakeLandedSummary {
  const rate = intakeExchangeRate(intake, baseCurrency);
  const byItem: Record<string, IntakeItemLandedBreakdown> = {};

  (intake.lines || []).forEach((l) => {
    const qty = r2(+l.qty || 0);
    if (!l.itemId || qty <= 0) return;
    const lineGoodsBase = r2(qty * (+l.cost || 0) * rate);
    const prev = byItem[l.itemId];
    if (prev) {
      prev.qty = r2(prev.qty + qty);
      prev.goodsBaseTotal = r2(prev.goodsBaseTotal + lineGoodsBase);
      prev.goodsUnitCost = prev.qty > 0 ? r4(prev.goodsBaseTotal / prev.qty) : 0;
      prev.landedTotal = r2(prev.goodsBaseTotal + prev.serviceBaseTotal);
      prev.landedUnitCost = prev.qty > 0 ? r4(prev.landedTotal / prev.qty) : 0;
    } else {
      byItem[l.itemId] = {
        intakeId: intake.id,
        itemId: l.itemId,
        qty,
        goodsBaseTotal: lineGoodsBase,
        goodsUnitCost: qty > 0 ? r4(lineGoodsBase / qty) : r4((+l.cost || 0) * rate),
        serviceBaseTotal: 0,
        serviceUnitCost: 0,
        landedTotal: lineGoodsBase,
        landedUnitCost: qty > 0 ? r4(lineGoodsBase / qty) : r4((+l.cost || 0) * rate),
        serviceBreakdown: [],
      };
    }
  });

  const attachedServices: { serviceReceipt: ServiceReceipt; allocatedToThisIntake: number }[] = [];
  let totalServiceForIntake = 0;

  (serviceReceipts || []).forEach((srv) => {
    if (!(srv.intakeIds || []).includes(intake.id)) return;
    const allocRes = allocateServiceReceipt(srv, allIntakes, baseCurrency);
    const allocatedForThis = r2(allocRes.byIntakeTotal[intake.id] || 0);
    attachedServices.push({
      serviceReceipt: srv,
      allocatedToThisIntake: allocatedForThis,
    });
    totalServiceForIntake = r2(totalServiceForIntake + allocatedForThis);

    const perItemFromThisSrv: Record<string, number> = {};
    allocRes.targets
      .filter((t) => t.intakeId === intake.id)
      .forEach((t) => {
        perItemFromThisSrv[t.itemId] = r2(
          (perItemFromThisSrv[t.itemId] || 0) + t.allocatedBaseCost
        );
      });

    Object.entries(perItemFromThisSrv).forEach(([itemId, addAmt]) => {
      const entry = byItem[itemId];
      if (!entry) return;
      entry.serviceBaseTotal = r2(entry.serviceBaseTotal + addAmt);
      entry.serviceUnitCost = entry.qty > 0 ? r4(entry.serviceBaseTotal / entry.qty) : 0;
      entry.landedTotal = r2(entry.goodsBaseTotal + entry.serviceBaseTotal);
      entry.landedUnitCost = entry.qty > 0 ? r4(entry.landedTotal / entry.qty) : 0;
      entry.serviceBreakdown.push({
        serviceReceiptId: srv.id,
        serviceReceiptNo: srv.no,
        providerId: srv.providerId,
        allocatedBaseCost: addAmt,
      });
    });
  });

  const goodsBaseTotal = r2(
    Object.values(byItem).reduce((s, e) => s + e.goodsBaseTotal, 0)
  );
  const landedTotal = r2(goodsBaseTotal + totalServiceForIntake);

  return {
    intakeId: intake.id,
    goodsBaseTotal,
    serviceBaseTotal: totalServiceForIntake,
    landedTotal,
    attachedServices,
    byItem,
  };
}

/**
 * Returns the landed base unit cost for `(intake, itemId)`, including goods and
 * all linked service receipts.
 */
export function getLandedUnitCostForIntakeItem(
  intake: Intake,
  itemId: string,
  allIntakes: Intake[],
  serviceReceipts: ServiceReceipt[],
  baseCurrency = '$'
): number {
  const summary = computeIntakeLandedSummary(intake, allIntakes, serviceReceipts, baseCurrency);
  const entry = summary.byItem[itemId];
  if (entry) return entry.landedUnitCost;
  const line = (intake.lines || []).find((l) => l.itemId === itemId);
  if (!line) return 0;
  return r4((+line.cost || 0) * intakeExchangeRate(intake, baseCurrency));
}

export interface LandedPropagationTrigger {
  serviceReceiptId: string;
  serviceReceiptNo: string;
  isDelete?: boolean;
  previousAllocatedByIntake?: Record<string, number>;
  ts?: number;
}

export interface LandedPropagationResult {
  db: DatabaseSchema;
  affectedArrivalIds: string[];
  affectedStockIds: string[];
  lateNoticesAdded: { intakeId: string; notice: LateCostNotice }[];
}

/**
 * Propagates landed cost recalculations across ALL items of `affectedIntakeIds`:
 *  1. Updates `ArrivalLine.cost` on every Arrival linked to an affected Intake
 *  2. Updates `StockBatch.cost` ONLY on stocks belonging to those linked arrivals/intakes
 *     (never mutating unrelated stock batches on hand!)
 *  3. Updates `DeliveryLine.cost` on deliveries referencing those arrivals/intakes (and matching `InvoiceLine.cost`)
 *  4. Updates `TransferLine.cost` and `DisposalLine.cost` (+ `disposal.loss`) on linked batches
 *  5. If any items from an affected Intake had already arrived & sold (`soldQtyAffected > 0`),
 *     appends a structured `LateCostNotice` onto that `Intake.lateCostNotices` for accountant visibility.
 */
export function recalculateLandedCostsForIntakes(
  sourceDb: DatabaseSchema,
  affectedIntakeIds: string[],
  trigger?: LandedPropagationTrigger
): LandedPropagationResult {
  const baseCurrency = resolveBaseCurrency(sourceDb);
  const uniqueIntakeIds = Array.from(new Set(affectedIntakeIds.filter(Boolean)));
  if (uniqueIntakeIds.length === 0) {
    return { db: sourceDb, affectedArrivalIds: [], affectedStockIds: [], lateNoticesAdded: [] };
  }

  const affectedSet = new Set(uniqueIntakeIds);
  const landedCostByIntakeItem = new Map<string, number>();
  const summaryByIntake = new Map<string, IntakeLandedSummary>();

  for (const iid of uniqueIntakeIds) {
    const intake = (sourceDb.intakes || []).find((i) => i.id === iid);
    if (!intake) continue;
    const summary = computeIntakeLandedSummary(
      intake,
      sourceDb.intakes || [],
      sourceDb.serviceReceipts || [],
      baseCurrency
    );
    summaryByIntake.set(iid, summary);
    Object.values(summary.byItem).forEach((b) => {
      landedCostByIntakeItem.set(`${iid}::${b.itemId}`, b.landedUnitCost);
    });
  }

  const affectedArrivalsList = (sourceDb.arrivals || []).filter(
    (arr) => Boolean(arr.intakeId && affectedSet.has(arr.intakeId))
  );
  const affectedArrivalIdSet = new Set(affectedArrivalsList.map((a) => a.id));
  const taggedArrivalIds = new Set<string>();
  (sourceDb.stocks || []).forEach((s) => {
    if (s.arrivalId && affectedArrivalIdSet.has(s.arrivalId)) taggedArrivalIds.add(s.arrivalId);
  });
  (sourceDb.deliveries || []).forEach((d) => {
    (d.lines || []).forEach((l) => {
      if (l.arrivalId && affectedArrivalIdSet.has(l.arrivalId)) taggedArrivalIds.add(l.arrivalId);
    });
  });

  const arrivalToIntake = new Map<string, string>();
  const affectedArrivalIds: string[] = [];
  const affectedStockIds: string[] = [];
  const legacySignatureKeys = new Set<string>();

  const nextArrivals: Arrival[] = (sourceDb.arrivals || []).map((arr) => {
    if (!arr.intakeId || !affectedSet.has(arr.intakeId)) return arr;
    arrivalToIntake.set(arr.id, arr.intakeId);
    affectedArrivalIds.push(arr.id);
    const useLegacyFallback = !taggedArrivalIds.has(arr.id);
    const nextLines = (arr.lines || []).map((l) => {
      if (useLegacyFallback) {
        legacySignatureKeys.add(
          `${arr.intakeId}::${arr.branchId}::${l.itemId}::${(l.batchNo || '').trim()}::${l.expiry || ''}`
        );
      }
      const landed = landedCostByIntakeItem.get(`${arr.intakeId}::${l.itemId}`);
      if (landed === undefined) return l;
      return { ...l, cost: roundRate(landed) };
    });
    return { ...arr, lines: nextLines };
  });

  const arrivalIdSet = new Set(affectedArrivalIds);

  // Build exact fallback lookup ONLY for legacy arrivals that have no tagged stock/delivery rows
  const stockMatchesAffectedBatch = (s: StockBatch): string | null => {
    if (s.arrivalId && arrivalIdSet.has(s.arrivalId)) {
      return arrivalToIntake.get(s.arrivalId) || s.intakeId || null;
    }
    if (s.intakeId && affectedSet.has(s.intakeId)) {
      return s.intakeId;
    }
    if (!s.arrivalId && !s.intakeId && legacySignatureKeys.size > 0) {
      for (const iid of uniqueIntakeIds) {
        const sig = `${iid}::${s.branchId}::${s.itemId}::${(s.batchNo || '').trim()}::${s.expiry || ''}`;
        if (legacySignatureKeys.has(sig)) {
          return iid;
        }
      }
    }
    return null;
  };

  const stockToIntake = new Map<string, string>();
  const nextStocks: StockBatch[] = (sourceDb.stocks || []).map((s) => {
    const matchedIntakeId = stockMatchesAffectedBatch(s);
    if (!matchedIntakeId) return s;
    stockToIntake.set(s.id, matchedIntakeId);
    const landed = landedCostByIntakeItem.get(`${matchedIntakeId}::${s.itemId}`);
    if (landed === undefined) return s;
    affectedStockIds.push(s.id);
    return {
      ...s,
      intakeId: s.intakeId || matchedIntakeId,
      cost: roundRate(landed),
    };
  });

  // Track sold quantities affected per intake for accountant late-cost notices
  const soldQtyByIntake = new Map<string, number>();
  const arrivedQtyByIntake = new Map<string, number>();
  nextArrivals.forEach((a) => {
    if (!a.intakeId || !affectedSet.has(a.intakeId)) return;
    const sumQ = (a.lines || []).reduce((acc, l) => acc + r2(+l.qty || 0), 0);
    arrivedQtyByIntake.set(a.intakeId, r2((arrivedQtyByIntake.get(a.intakeId) || 0) + sumQ));
  });

  const directSaleCostUpdates = new Map<string, number>(); // `${invoiceId}::${itemId}::${stockId||batchNo}` -> newCost

  const nextDeliveries: Delivery[] = (sourceDb.deliveries || []).map((d) => {
    let changed = false;
    const nextLines = (d.lines || []).map((l) => {
      let matchedIntakeId: string | undefined;
      if (l.intakeId && affectedSet.has(l.intakeId)) {
        matchedIntakeId = l.intakeId;
      } else if (l.arrivalId && arrivalIdSet.has(l.arrivalId)) {
        matchedIntakeId = arrivalToIntake.get(l.arrivalId);
      } else if (l.stockId && stockToIntake.has(l.stockId)) {
        matchedIntakeId = stockToIntake.get(l.stockId);
      }
      if (!matchedIntakeId) return l;

      soldQtyByIntake.set(
        matchedIntakeId,
        r2((soldQtyByIntake.get(matchedIntakeId) || 0) + r2(+l.qty || 0))
      );
      const landed = landedCostByIntakeItem.get(`${matchedIntakeId}::${l.itemId}`);
      if (landed === undefined) return l;
      changed = true;
      if (d.invoiceId) {
        directSaleCostUpdates.set(
          `${d.invoiceId}::${l.itemId}::${l.stockId || ''}`,
          roundRate(landed)
        );
      }
      return { ...l, cost: roundRate(landed) };
    });
    return changed ? { ...d, lines: nextLines } : d;
  });

  const nextInvoices: Invoice[] = (sourceDb.invoices || []).map((inv) => {
    let changed = false;
    const nextLines = (inv.lines || []).map((l) => {
      let matchedIntakeId: string | undefined;
      if (l.intakeId && affectedSet.has(l.intakeId)) matchedIntakeId = l.intakeId;
      else if (l.arrivalId && arrivalIdSet.has(l.arrivalId)) matchedIntakeId = arrivalToIntake.get(l.arrivalId);
      else if (l.stockId && stockToIntake.has(l.stockId)) matchedIntakeId = stockToIntake.get(l.stockId);

      if (matchedIntakeId) {
        const landed = landedCostByIntakeItem.get(`${matchedIntakeId}::${l.itemId || ''}`);
        if (landed !== undefined) {
          changed = true;
          return { ...l, cost: roundRate(landed) };
        }
      }
      const key = `${inv.id}::${l.itemId || ''}::${l.stockId || ''}`;
      if (directSaleCostUpdates.has(key)) {
        changed = true;
        return { ...l, cost: directSaleCostUpdates.get(key) };
      }
      return l;
    });
    return changed ? { ...inv, lines: nextLines } : inv;
  });

  const nextTransfers: Transfer[] = (sourceDb.transfers || []).map((tr) => {
    let changed = false;
    const nextLines = (tr.lines || []).map((l) => {
      let matchedIntakeId: string | undefined;
      if (l.intakeId && affectedSet.has(l.intakeId)) matchedIntakeId = l.intakeId;
      else if (l.arrivalId && arrivalIdSet.has(l.arrivalId)) matchedIntakeId = arrivalToIntake.get(l.arrivalId);
      else if (l.stockId && stockToIntake.has(l.stockId)) matchedIntakeId = stockToIntake.get(l.stockId);
      if (!matchedIntakeId) return l;
      const landed = landedCostByIntakeItem.get(`${matchedIntakeId}::${l.itemId}`);
      if (landed === undefined) return l;
      changed = true;
      return { ...l, cost: roundRate(landed) };
    });
    return changed ? { ...tr, lines: nextLines } : tr;
  });

  const nextDisposals: Disposal[] = (sourceDb.disposals || []).map((dp) => {
    let changed = false;
    const nextLines = (dp.lines || []).map((l) => {
      let matchedIntakeId: string | undefined;
      if (l.intakeId && affectedSet.has(l.intakeId)) matchedIntakeId = l.intakeId;
      else if (l.arrivalId && arrivalIdSet.has(l.arrivalId)) matchedIntakeId = arrivalToIntake.get(l.arrivalId);
      else if (l.stockId && stockToIntake.has(l.stockId)) matchedIntakeId = stockToIntake.get(l.stockId);
      if (!matchedIntakeId || !l.itemId) return l;
      const landed = landedCostByIntakeItem.get(`${matchedIntakeId}::${l.itemId}`);
      if (landed === undefined) return l;
      changed = true;
      return { ...l, cost: roundRate(landed) };
    });
    if (!changed) return dp;
    const loss =
      dp.status === 'approved'
        ? r2(nextLines.reduce((a, l) => a + r2((+l.qty || 0) * (+l.cost || 0)), 0))
        : dp.loss;
    return { ...dp, lines: nextLines, ...(loss !== undefined ? { loss } : {}) };
  });

  const lateNoticesAdded: { intakeId: string; notice: LateCostNotice }[] = [];
  const ts = trigger?.ts ?? Date.now();

  const nextIntakes: Intake[] = (sourceDb.intakes || []).map((intake) => {
    if (!affectedSet.has(intake.id)) return intake;
    const arrivedQty = arrivedQtyByIntake.get(intake.id) || 0;
    const soldQty = soldQtyByIntake.get(intake.id) || 0;

    if (!trigger || arrivedQty <= 0.005 || soldQty <= 0.005) {
      return intake;
    }

    const srv = (sourceDb.serviceReceipts || []).find(
      (s) => s.id === trigger.serviceReceiptId
    );
    const allocNow = srv
      ? allocateServiceReceipt(srv, sourceDb.intakes || [], baseCurrency).byIntakeTotal[
          intake.id
        ] || 0
      : 0;
    const prevAlloc = trigger.previousAllocatedByIntake?.[intake.id] || 0;
    const delta = r2(allocNow - prevAlloc);

    if (Math.abs(delta) <= 0.005 && !trigger.isDelete) {
      return intake;
    }

    const actionWord = trigger.isDelete
      ? 'removed'
      : delta >= 0
      ? 'added'
      : 'adjusted';
    const notice: LateCostNotice = {
      id: uid(),
      ts,
      serviceReceiptId: trigger.serviceReceiptId,
      serviceReceiptNo: trigger.serviceReceiptNo,
      addedBaseAmount: trigger.isDelete ? r2(-prevAlloc) : delta,
      soldQtyAffected: soldQty,
      arrivedQtyAffected: arrivedQty,
      message: `Late shipping bill ${trigger.serviceReceiptNo} ${actionWord} after ${arrivedQty} unit(s) arrived and ${soldQty} unit(s) were already delivered/sold. Landed costs recalculated across all purchase units.`,
    };

    lateNoticesAdded.push({ intakeId: intake.id, notice });
    const existingNotices = Array.isArray(intake.lateCostNotices)
      ? intake.lateCostNotices
      : [];
    return {
      ...intake,
      lateCostNotices: [...existingNotices, notice].slice(-50),
    };
  });

  return {
    db: {
      ...sourceDb,
      intakes: nextIntakes,
      arrivals: nextArrivals,
      stocks: nextStocks,
      deliveries: nextDeliveries,
      invoices: nextInvoices,
      transfers: nextTransfers,
      disposals: nextDisposals,
    },
    affectedArrivalIds,
    affectedStockIds,
    lateNoticesAdded,
  };
}

export interface ItemCostProfitRow {
  itemId: string;
  sku: string;
  name: string;
  company: string;
  group: string;
  onHandQty: number;
  weightedUnitCost: number;
  catalogCost: number;
  sellingPrice: number;
  unitProfit: number;
  marginPct: number;
  stockCostValue: number;
  potentialRevenue: number;
  potentialProfit: number;
  layerCount: number;
}

/**
 * Computes per-item cost, profit, margin %, and inventory valuation from live stock layers
 * (preserving distinct landed cost batches and falling back to item.cost when out of stock).
 */
export function computeItemCostProfitRows(
  db: DatabaseSchema,
  branchId?: string | null
): ItemCostProfitRow[] {
  const isAll = !branchId || branchId === 'all';
  return (db.items || []).map((item) => {
    const layers = (db.stocks || []).filter(
      (s) =>
        s.itemId === item.id &&
        (isAll || s.branchId === branchId) &&
        (+s.qty || 0) > 0.005
    );
    const onHandQty = r2(layers.reduce((sum, s) => sum + (+s.qty || 0), 0));
    const stockCostValue = r2(
      layers.reduce((sum, s) => sum + r2((+s.qty || 0) * (+s.cost || 0)), 0)
    );
    const weightedUnitCost =
      onHandQty > 0.005
        ? r4(stockCostValue / onHandQty)
        : r4(+item.cost || 0);
    const sellingPrice = r2(+item.price || 0);
    const unitProfit = r2(sellingPrice - weightedUnitCost);
    const marginPct =
      sellingPrice > 0.005 ? r2((unitProfit / sellingPrice) * 100) : 0;
    const potentialRevenue = r2(onHandQty * sellingPrice);
    const potentialProfit = r2(potentialRevenue - stockCostValue);

    return {
      itemId: item.id,
      sku: item.sku || '',
      name: item.name,
      company: item.company || '',
      group: item.group || '',
      onHandQty,
      weightedUnitCost,
      catalogCost: r4(+item.cost || 0),
      sellingPrice,
      unitProfit,
      marginPct,
      stockCostValue,
      potentialRevenue,
      potentialProfit,
      layerCount: layers.length,
    };
  });
}
