import type {
  Arrival,
  Barter,
  Branch,
  CheckDoc,
  Customer,
  DatabaseSchema,
  DeletedEntityType,
  Delivery,
  Disposal,
  Expense,
  Intake,
  Invoice,
  Item,
  MoneyAccount,
  MoneyMove,
  Payment,
  ReturnInvoice,
  ReturnSlip,
  ServiceReceipt,
  Transfer,
  User,
} from '../types';
import {
  custBalance,
  effCheckStatus,
  intakeTotal,
  invoiceTotal,
  retInvTotal,
  serviceReceiptTotal,
} from './calculations';
import { fmtWithCurrency, resolveBaseCurrency } from './currency';
import { r2 } from './formatters';

export interface DeleteImpactPreview {
  title: string;
  subtitle: string;
  confirmLabel: string;
  variant: 'danger' | 'warning';
  impacts: string[];
  archiveNote: string;
  blockedReason?: string;
}

export function describeDeleteImpact(
  entityType: DeletedEntityType,
  record: unknown,
  db: DatabaseSchema,
  t: (k: string) => string = (k) => k,
  sessionUserId?: string
): DeleteImpactPreview {
  const baseCur = resolveBaseCurrency(db);
  const f = (n: number, cur = baseCur) => fmtWithCurrency(n, cur);
  const custName = (id?: string | null) =>
    db.customers.find((c) => c.id === id)?.name || t('Unknown account');
  const branchName = (id?: string | null) =>
    db.branches.find((b) => b.id === id)?.name || t('Branch');
  const acctName = (id?: string | null) =>
    db.accounts.find((a) => a.id === id)?.name || t('Account');
  const archiveNote = t('This can be restored in Reports-Delete Records');

  const impacts: string[] = [];

  switch (entityType) {
    case 'invoice': {
      const inv = record as Invoice;
      const cname = custName(inv.customerId);
      const isDirectSale = db.settings?.directSaleMode === true;
      const total = invoiceTotal(inv, db.settings?.taxRate || 0);
      const invDels = db.deliveries.filter((d) => d.invoiceId === inv.id);
      const delUnits = r2(
        invDels.reduce(
          (a, d) => a + (d.lines || []).reduce((s, l) => s + (+l.qty || 0), 0),
          0
        )
      );
      const linkedPays = db.payments.filter((p) =>
        (p.allocs || []).some((a) => a.type === 'invoice' && a.docId === inv.id)
      );

      if (delUnits > 0.005) {
        impacts.push(
          isDirectSale
            ? `${t('Returns')} ${delUnits} ${t('unit(s) back to')} ${branchName(inv.branchId)} ${t('stock')}.`
            : `${t('Returns')} ${delUnits} ${t('unit(s) back to stock and removes')} ${invDels.length} ${t('linked delivery slip(s)')}.`
        );
      } else if (invDels.length > 0 && !isDirectSale) {
        impacts.push(`${t('Removes')} ${invDels.length} ${t('linked delivery slip(s)')}.`);
      }
      if (total > 0.005) {
        impacts.push(`${t('Deducts')} ${f(total)} ${t('from')} ${cname}'s ${t('receivable balance')}.`);
      }
      if (linkedPays.length > 0) {
        impacts.push(
          `${t('Unlinks payment allocations from')} ${linkedPays.length} ${t('payment receipt(s) (collected cash remains untouched as on-account credit)')}.`
        );
      }
      if (impacts.length === 0) {
        impacts.push(t('Removes this empty invoice husk with zero stock or balance change.'));
      }
      return {
        title: t('Delete Invoice?'),
        subtitle: `${inv.no || inv.id} • ${cname}`,
        confirmLabel: t('Delete Invoice'),
        variant: 'danger',
        impacts,
        archiveNote,
      };
    }

    case 'delivery': {
      const del = record as Delivery;
      const units = r2((del.lines || []).reduce((a, l) => a + (+l.qty || 0), 0));
      const inv = del.invoiceId ? db.invoices.find((x) => x.id === del.invoiceId) : null;
      const slip = del.returnSlipId ? db.returnSlips.find((x) => x.id === del.returnSlipId) : null;

      if (units > 0.005) {
        impacts.push(`${t('Returns')} ${units} ${t('unit(s) back to')} ${branchName(del.branchId)} ${t('stock')}.`);
      }
      if (inv) {
        impacts.push(`${t('Reopens pending delivery backlog on invoice')} ${inv.no} (${t('invoice amount & balance stay unchanged')}).`);
      } else if (slip) {
        impacts.push(`${t('Reopens replacement balance on return slip')} ${slip.no}.`);
      } else if (impacts.length === 0) {
        impacts.push(t('Removes this delivery slip husk with zero stock change.'));
      }
      return {
        title: t('Delete Delivery Slip?'),
        subtitle: `${del.no || del.id} • ${custName(del.customerId)}`,
        confirmLabel: t('Delete Delivery'),
        variant: 'danger',
        impacts,
        archiveNote,
      };
    }

    case 'returnSlip': {
      const slip = record as ReturnSlip;
      const cname = custName(slip.customerId);
      const units = r2((slip.lines || []).reduce((a, l) => a + (+l.qty || 0), 0));
      const linkedCns = db.returnInvoices.filter(
        (x) => x.returnSlipId === slip.id || x.id === slip.returnInvoiceId
      );
      const cnSum = r2(linkedCns.reduce((a, x) => a + retInvTotal(x), 0));
      const linkedDels = db.deliveries.filter((d) => d.returnSlipId === slip.id);
      const delUnits = r2(
        linkedDels.reduce((a, d) => a + (d.lines || []).reduce((s, l) => s + (+l.qty || 0), 0), 0)
      );

      if (units > 0.005) {
        impacts.push(`${t('Deducts')} ${units} ${t('returned unit(s) from')} ${branchName(slip.branchId)} ${t('stock')}.`);
      }
      if (linkedCns.length > 0) {
        impacts.push(
          `${t('Also removes')} ${linkedCns.length} ${t('attached credit note(s)')}${cnSum > 0.005 ? `, ${t('adding')} ${f(cnSum)} ${t('back to')} ${cname}'s ${t('receivable balance')}` : ''}.`
        );
      }
      if (linkedDels.length > 0) {
        impacts.push(
          `${t('Removes')} ${linkedDels.length} ${t('replacement delivery slip(s) and returns')} ${delUnits} ${t('unit(s) back to stock')}.`
        );
      }
      if (impacts.length === 0) {
        impacts.push(t('Removes this empty return slip husk with zero stock change.'));
      }
      return {
        title: t('Delete Return Slip?'),
        subtitle: `${slip.no || slip.id} • ${cname}`,
        confirmLabel: t('Delete Return Slip'),
        variant: 'danger',
        impacts,
        archiveNote,
      };
    }

    case 'creditNote': {
      const cn = record as ReturnInvoice;
      const cname = custName(cn.customerId);
      const total = retInvTotal(cn);
      const slip = db.returnSlips.find((s) => s.id === cn.returnSlipId);

      if (total > 0.005) {
        impacts.push(`${t('Adds')} ${f(total)} ${t('back to')} ${cname}'s ${t('receivable balance (reverses credit reduction)')}.`);
      }
      if (slip) {
        impacts.push(`${t('Reopens remaining credit balance on return slip')} ${slip.no}.`);
      }
      if (impacts.length === 0) {
        impacts.push(t('Removes this empty credit note husk with zero balance change.'));
      }
      return {
        title: t('Delete Credit Note?'),
        subtitle: `${cn.no || cn.id} • ${cname}`,
        confirmLabel: t('Delete Credit Note'),
        variant: 'danger',
        impacts,
        archiveNote,
      };
    }

    case 'intake': {
      const intake = record as Intake;
      const pname = custName(intake.providerId);
      const linkedArrivals = db.arrivals.filter((a) => a.intakeId === intake.id);
      if (linkedArrivals.length > 0) {
        return {
          title: t('Cannot Delete Purchase Receipt'),
          subtitle: `${intake.no || intake.id} • ${pname}`,
          confirmLabel: t('Blocked'),
          variant: 'danger',
          impacts: [
            `${t('This purchase receipt already has')} ${linkedArrivals.length} ${t('arrival note(s) recorded in warehouse stock.')}`,
          ],
          archiveNote,
          blockedReason: `${t('Delete the arrival note(s) of')} ${intake.no} ${t('first before deleting this purchase receipt.')}`,
        };
      }
      const total = intakeTotal(intake, baseCur);
      const linkedSrvs = (db.serviceReceipts || []).filter((sr) =>
        (sr.intakeIds || []).includes(intake.id)
      );
      const linkedPays = db.payments.filter((p) =>
        (p.allocs || []).some((a) => a.type === 'intake' && a.docId === intake.id)
      );

      if (total > 0.005) {
        impacts.push(`${t('Deducts')} ${f(total)} ${t('from supplier')} ${pname}'s ${t('payable balance')}.`);
      }
      if (linkedSrvs.length > 0) {
        impacts.push(`${t('Detaches from')} ${linkedSrvs.length} ${t('linked service/shipping receipt(s) and recalculates landed costs')}.`);
      }
      if (linkedPays.length > 0) {
        impacts.push(`${t('Unlinks allocations from')} ${linkedPays.length} ${t('supplier payment(s)')}.`);
      }
      if (impacts.length === 0) {
        impacts.push(t('Removes this empty purchase receipt husk with zero balance change.'));
      }
      return {
        title: t('Delete Purchase Receipt?'),
        subtitle: `${intake.no || intake.id} • ${pname}`,
        confirmLabel: t('Delete Receipt'),
        variant: 'danger',
        impacts,
        archiveNote,
      };
    }

    case 'serviceReceipt': {
      const srv = record as ServiceReceipt;
      const pname = custName(srv.providerId);
      const total = serviceReceiptTotal(srv, baseCur);
      const linkedIntakes = (srv.intakeIds || []).filter((id) =>
        db.intakes.some((i) => i.id === id)
      );
      if (total > 0.005) {
        impacts.push(`${t('Deducts')} ${f(total)} ${t('from')} ${pname}'s ${t('payable balance')}.`);
      }
      if (linkedIntakes.length > 0) {
        impacts.push(
          `${t('Removes allocated shipping/service landed cost from')} ${linkedIntakes.length} ${t('purchase receipt(s) and remaining stock batches')}.`
        );
      } else if (total > 0.005) {
        impacts.push(`${t('Removes')} ${f(total)} ${t('from Operating Expenses')}.`);
      }
      if (impacts.length === 0) {
        impacts.push(t('Removes this empty service receipt husk with zero balance change.'));
      }
      return {
        title: t('Delete Service Receipt?'),
        subtitle: `${srv.no || srv.id} • ${pname}`,
        confirmLabel: t('Delete Service Receipt'),
        variant: 'danger',
        impacts,
        archiveNote,
      };
    }

    case 'arrival': {
      const arr = record as Arrival;
      const units = r2((arr.lines || []).reduce((a, l) => a + (+l.qty || 0), 0));
      const parentIntake = arr.intakeId ? db.intakes.find((i) => i.id === arr.intakeId) : null;
      if (units > 0.005) {
        impacts.push(`${t('Removes')} ${units} ${t('arrived unit(s) from')} ${branchName(arr.branchId)} ${t('stock')}.`);
      }
      if (parentIntake) {
        impacts.push(`${t('Reopens pending arrival quantities on purchase receipt')} ${parentIntake.no} (${t('payable balance stays unchanged')}).`);
      } else if (impacts.length === 0) {
        impacts.push(t('Removes this empty arrival note husk with zero stock change.'));
      }
      return {
        title: t('Delete Arrival Note?'),
        subtitle: `${arr.no || arr.id} • ${branchName(arr.branchId)}`,
        confirmLabel: t('Delete Arrival'),
        variant: 'danger',
        impacts,
        archiveNote,
      };
    }

    case 'payment': {
      const pay = record as Payment;
      const cname = custName(pay.customerId);
      const amt = r2(+pay.amount || 0);
      const disc = r2(+pay.disc || 0);
      const eff = r2(amt + disc);
      const aname = pay.accountId ? acctName(pay.accountId) : '';

      if (pay.dir === 'out') {
        if (amt > 0.005 && aname) {
          impacts.push(`${t('Adds')} ${f(amt)} ${t('back to')} ${aname}.`);
        }
        if (eff > 0.005) {
          impacts.push(`${t('Increases payable owed to')} ${cname} ${t('by')} ${f(eff)}.`);
        }
      } else {
        if (amt > 0.005 && aname) {
          impacts.push(`${t('Deducts')} ${f(amt)} ${t('from')} ${aname}.`);
        }
        if (eff > 0.005) {
          impacts.push(`${t('Adds')} ${f(eff)} ${t('back to')} ${cname}'s ${t('receivable balance')}.`);
        }
      }
      if ((pay.allocs || []).length > 0) {
        impacts.push(`${t('Reopens unpaid balance on')} ${(pay.allocs || []).length} ${t('allocated document(s)')}.`);
      }
      if (impacts.length === 0) {
        impacts.push(t('Removes this empty payment husk with zero cash or balance change.'));
      }
      return {
        title: t('Delete Payment?'),
        subtitle: `${pay.no || pay.id} • ${cname}`,
        confirmLabel: t('Delete Payment'),
        variant: 'danger',
        impacts,
        archiveNote,
      };
    }

    case 'check': {
      const chk = record as CheckDoc;
      const cname = custName(chk.customerId);
      const payoutSum = r2((chk.payouts || []).reduce((a, p) => a + (+p.amount || 0), 0));
      const rem = Math.max(0, r2((+chk.amount || 0) - payoutSum));
      const st = effCheckStatus(chk);

      if (st === 'received' && rem > 0.005) {
        impacts.push(`${t('Removes')} ${f(rem)} ${t('from Cheques in Hand')}.`);
      } else if ((st === 'deposited' || st === 'cleared') && chk.clearedAccountId && rem > 0.005) {
        impacts.push(`${t('Deducts')} ${f(rem)} ${t('from')} ${acctName(chk.clearedAccountId)}.`);
      }
      if (payoutSum > 0.005) {
        impacts.push(`${t('Reverses')} ${f(payoutSum)} ${t('of collected check payout(s) from cash/bank accounts')}.`);
      }
      if (impacts.length === 0) {
        impacts.push(t('Removes this empty check husk with zero account balance change.'));
      }
      return {
        title: t('Delete Check?'),
        subtitle: `${chk.no || chk.id}${chk.checkNo ? ` (#${chk.checkNo})` : ''} • ${cname}`,
        confirmLabel: t('Delete Check'),
        variant: 'danger',
        impacts,
        archiveNote,
      };
    }

    case 'barter': {
      const brt = record as Barter;
      const pname = custName(brt.partnerId);
      const giveUnits = r2((brt.giveLines || []).reduce((a, l) => a + (+l.qty || 0), 0));
      const recvUnits = r2((brt.recvLines || []).reduce((a, l) => a + (+l.qty || 0), 0));

      if (giveUnits > 0.005) {
        impacts.push(`${t('Returns')} ${giveUnits} ${t('given unit(s) back to')} ${branchName(brt.branchId)} ${t('stock')}.`);
      }
      if (recvUnits > 0.005) {
        impacts.push(`${t('Deducts')} ${recvUnits} ${t('received unit(s) from')} ${branchName(brt.branchId)} ${t('stock')}.`);
      }
      if ((brt.loss || 0) > 0.005) {
        impacts.push(`${t('Removes')} ${f(brt.loss)} ${t('from Write-offs & Exchange Loss')}.`);
      }
      if (impacts.length === 0) {
        impacts.push(t('Removes this empty barter husk with zero stock change.'));
      }
      return {
        title: t('Delete Barter Exchange?'),
        subtitle: `${brt.no || brt.id} • ${pname}`,
        confirmLabel: t('Delete Barter'),
        variant: 'danger',
        impacts,
        archiveNote,
      };
    }

    case 'expense': {
      const exp = record as Expense;
      const amt = r2(+exp.amount || 0);
      const aname = acctName(exp.accountId);
      if (amt > 0.005) {
        impacts.push(`${t('Returns')} ${f(amt)} ${t('back to')} ${aname}.`);
        impacts.push(`${t('Removes')} ${f(amt)} (${t(exp.category)}) ${t('from Operating Expenses')}.`);
      } else {
        impacts.push(t('Removes this empty expense husk with zero balance change.'));
      }
      return {
        title: t('Delete Expense?'),
        subtitle: `${exp.no || exp.id} • ${t(exp.category)}`,
        confirmLabel: t('Delete Expense'),
        variant: 'danger',
        impacts,
        archiveNote,
      };
    }

    case 'item': {
      const it = record as Item;
      const qty = r2(
        db.stocks.filter((s) => s.itemId === it.id).reduce((a, s) => a + (+s.qty || 0), 0)
      );
      impacts.push(`${t('Removes item')} "${it.name}" ${t('from the product catalog')}.`);
      if (qty > 0.005) {
        impacts.push(`${t('Deletes all')} ${qty} ${t('remaining stock unit(s) across warehouses for this item')}.`);
      }
      return {
        title: t('Delete Inventory Item?'),
        subtitle: `${it.sku || '—'} • ${it.name}`,
        confirmLabel: t('Delete Item'),
        variant: 'danger',
        impacts,
        archiveNote,
      };
    }

    case 'customer': {
      const cust = record as Customer;
      const bal = custBalance(db, cust);
      const refCount =
        db.invoices.filter((x) => x.customerId === cust.id).length +
        db.intakes.filter((x) => x.providerId === cust.id).length +
        db.payments.filter((x) => x.customerId === cust.id).length +
        db.checks.filter((x) => x.customerId === cust.id).length;
      impacts.push(`${t('Removes account profile for')} "${cust.name}".`);
      if (Math.abs(bal) > 0.005) {
        impacts.push(`${t('Active balance of')} ${f(bal)} ${t('will no longer appear in active ledgers/aging')}.`);
      }
      if (refCount > 0) {
        impacts.push(`${refCount} ${t('existing transaction(s) will show a missing account name until restored')}.`);
      }
      return {
        title: t('Delete Account?'),
        subtitle: cust.name,
        confirmLabel: t('Delete Account'),
        variant: 'danger',
        impacts,
        archiveNote,
      };
    }

    case 'account': {
      const acc = record as MoneyAccount;
      const used =
        db.payments.some((p) => p.accountId === acc.id) ||
        db.expenses.some((e) => e.accountId === acc.id) ||
        db.moneyMoves.some((m) => m.fromAccountId === acc.id || m.toAccountId === acc.id) ||
        db.checks.some(
          (c) => c.clearedAccountId === acc.id || (c.payouts || []).some((p) => p.accountId === acc.id)
        );
      if (used) {
        return {
          title: t('Cannot Delete Money Account'),
          subtitle: acc.name,
          confirmLabel: t('Blocked'),
          variant: 'danger',
          impacts: [t('This account is referenced by existing payments, expenses, checks, or transfers.')],
          archiveNote,
          blockedReason: t('Account has movements and cannot be deleted'),
        };
      }
      impacts.push(`${t('Removes money account')} "${acc.name}" (${t('opening balance')}: ${f(acc.opening)}).`);
      return {
        title: t('Delete Money Account?'),
        subtitle: acc.name,
        confirmLabel: t('Delete Account'),
        variant: 'danger',
        impacts,
        archiveNote,
      };
    }

    case 'branch': {
      const br = record as Branch;
      if (db.branches.length <= 1) {
        return {
          title: t('Cannot Delete Last Branch'),
          subtitle: `${br.code} • ${br.name}`,
          confirmLabel: t('Blocked'),
          variant: 'danger',
          impacts: [t('At least one warehouse branch must remain active in the workspace.')],
          archiveNote,
          blockedReason: t('Cannot delete the only remaining branch.'),
        };
      }
      const stockUnits = r2(
        db.stocks.filter((s) => s.branchId === br.id).reduce((a, s) => a + (+s.qty || 0), 0)
      );
      impacts.push(`${t('Removes branch')} "${br.name}" (${br.code}) ${t('and its document counters')}.`);
      if (stockUnits > 0.005) {
        impacts.push(`${t('Clears')} ${stockUnits} ${t('stock unit(s) currently stored in this branch')}.`);
      }
      impacts.push(t('Unassigns this branch from all employee user profiles.'));
      return {
        title: t('Delete Branch?'),
        subtitle: `${br.code} • ${br.name}`,
        confirmLabel: t('Delete Branch'),
        variant: 'danger',
        impacts,
        archiveNote,
      };
    }

    case 'user': {
      const usr = record as User;
      if (sessionUserId && usr.id === sessionUserId) {
        return {
          title: t('Cannot Delete Current Admin'),
          subtitle: `${usr.name} (@${usr.username})`,
          confirmLabel: t('Blocked'),
          variant: 'danger',
          impacts: [t('You are currently signed in with this administrator account.')],
          archiveNote,
          blockedReason: t('Cannot delete your own active admin account.'),
        };
      }
      impacts.push(`${t('Immediately revokes login access for')} "${usr.name}" (@${usr.username}).`);
      impacts.push(t('Logs the account in Reports-Delete Records (husk restore creates a clean inactive shell with no roles or branches).'));
      return {
        title: t('Delete Employee User?'),
        subtitle: `${usr.name} (@${usr.username})`,
        confirmLabel: t('Delete User'),
        variant: 'danger',
        impacts,
        archiveNote,
      };
    }
  }
}

export function describeCancelAction(
  kind: 'transfer' | 'disposal' | 'moneyMove',
  record: unknown,
  db: DatabaseSchema,
  t: (k: string) => string = (k) => k
): DeleteImpactPreview {
  const baseCur = resolveBaseCurrency(db);
  const f = (n: number) => fmtWithCurrency(n, baseCur);
  const branchName = (id?: string | null) =>
    db.branches.find((b) => b.id === id)?.name || t('Branch');
  const acctName = (id?: string | null) =>
    db.accounts.find((a) => a.id === id)?.name || t('Account');

  if (kind === 'transfer') {
    const tr = record as Transfer;
    const units = r2((tr.lines || []).reduce((a, l) => a + (+l.qty || 0), 0));
    return {
      title: t('Cancel Stock Transfer?'),
      subtitle: `${tr.no} • ${branchName(tr.fromBranchId)} → ${branchName(tr.toBranchId)}`,
      confirmLabel: t('Cancel Transfer'),
      variant: 'warning',
      impacts: [
        `${t('Marks transfer')} ${tr.no} ${t('as Cancelled')}.`,
        `${t('Returns')} ${units} ${t('in-transit unit(s) back to')} ${branchName(tr.fromBranchId)} ${t('stock')}.`,
      ],
      archiveNote: '',
    };
  }

  if (kind === 'disposal') {
    const disp = record as Disposal;
    const units = r2((disp.lines || []).reduce((a, l) => a + (+l.qty || 0), 0));
    const val = r2(
      (disp.lines || []).reduce((a, l) => a + r2((+l.qty || 0) * (+l.cost || 0)), 0)
    );
    return {
      title: t('Reject Disposal Request?'),
      subtitle: `${disp.no} • ${branchName(disp.branchId)}`,
      confirmLabel: t('Reject Disposal'),
      variant: 'warning',
      impacts: [
        `${t('Marks disposal request')} ${disp.no} (${units} ${t('unit(s)')}, ${f(val)}) ${t('as Rejected')}.`,
        t('Warehouse stock batches remain untouched.'),
      ],
      archiveNote: '',
    };
  }

  const mm = record as MoneyMove;
  return {
    title: t('Cancel Money Transfer?'),
    subtitle: `${mm.no} • ${acctName(mm.fromAccountId)} → ${acctName(mm.toAccountId)}`,
    confirmLabel: t('Cancel Transfer'),
    variant: 'warning',
    impacts: [
      `${t('Marks money transfer')} ${mm.no} (${f(mm.amount)}) ${t('as Cancelled')}.`,
      `${t('Returns')} ${f(mm.amount)} ${t('to')} ${acctName(mm.fromAccountId)}.`,
    ],
    archiveNote: '',
  };
}
