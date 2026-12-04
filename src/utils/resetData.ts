import type { DatabaseSchema, User } from '../types';
import { emptyData } from '../data/seedData';
import { createAuditEntry } from './firestoreSync';

function cloneValue<T>(val: T): T {
  if (typeof structuredClone === 'function') {
    return structuredClone(val);
  }
  return JSON.parse(JSON.stringify(val)) as T;
}

export function buildFreshBranchCounters(
  branches: DatabaseSchema['branches']
): DatabaseSchema['counters'] {
  const counters: DatabaseSchema['counters'] = {};
  for (const b of branches) {
    counters[b.id] = {
      INV: 1000,
      DEL: 1000,
      RSL: 1000,
      RIN: 1000,
      INT: 1000,
      SRV: 1000,
      ARR: 1000,
      TRF: 1000,
      DSP: 1000,
      CHK: 1000,
      BRT: 1000,
      PAY: 1000,
      MTR: 1000,
      EXP: 1000,
    };
  }
  return counters;
}

export interface OperationalResetOptions {
  actorName?: string;
  fallbackAdminUser?: User;
}

/**
 * Resets all operational/transactional & stock batch data while preserving:
 * - items (item catalog definitions stay intact; stock quantities/batches are cleared)
 * - users
 * - branches
 * - customers (customer, provider/supplier, service, and dual accounts)
 * - accounts (cashbox, bank, and cheques in hand accounts)
 * - all settings (unchanged)
 */
export function buildOperationalResetDb(
  prev: DatabaseSchema,
  options: OperationalResetOptions = {}
): DatabaseSchema {
  const blank = emptyData();

  const preservedBranches =
    Array.isArray(prev.branches) && prev.branches.length > 0
      ? cloneValue(prev.branches)
      : blank.branches;

  const preservedUsers =
    Array.isArray(prev.users) && prev.users.length > 0
      ? cloneValue(prev.users)
      : options.fallbackAdminUser
        ? [cloneValue(options.fallbackAdminUser)]
        : blank.users;

  const preservedCustomers = Array.isArray(prev.customers)
    ? cloneValue(prev.customers)
    : [];

  const preservedItems = Array.isArray(prev.items)
    ? cloneValue(prev.items)
    : [];

  const preservedAccounts = Array.isArray(prev.accounts)
    ? cloneValue(prev.accounts)
    : blank.accounts;

  const preservedSettings = {
    ...cloneValue(prev.settings || blank.settings),
    workspaceInitialized: true,
  };

  const actor = options.actorName?.trim() || 'Administrator';
  const prevAudit = Array.isArray(prev.audit) ? prev.audit.slice(-799) : [];

  return {
    ...blank,
    settings: preservedSettings,
    branches: preservedBranches,
    users: preservedUsers,
    customers: preservedCustomers,
    items: preservedItems,
    accounts: preservedAccounts,
    counters: buildFreshBranchCounters(preservedBranches),
    audit: [
      ...prevAudit,
      createAuditEntry(
        actor,
        'Operational data reset',
        'Reset stock batches & transactions; kept items, users, branches, accounts, and settings'
      ),
    ],
  };
}
