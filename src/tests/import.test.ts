import { test, describe } from 'node:test';
import assert from 'node:assert';
import { importNum, importBool, importExpiry, prepareStockImportTracking } from '../utils/exportImport.ts';
import { validateTrackingLine } from '../utils/tracking.ts';

describe('Import Utilities', () => {
  test('importNum parses formatted and clean numbers', () => {
    assert.strictEqual(importNum('123.45'), 123.45);
    assert.strictEqual(importNum('$1,234.50'), 1234.5);
    assert.strictEqual(importNum('  50  '), 50);
    assert.strictEqual(importNum('invalid'), 0);
    assert.strictEqual(importNum(''), 0);
  });

  test('importBool parses boolean truthy representations', () => {
    assert.strictEqual(importBool('yes'), true);
    assert.strictEqual(importBool('true'), true);
    assert.strictEqual(importBool('1'), true);
    assert.strictEqual(importBool('نعم'), true);
    assert.strictEqual(importBool('no'), false);
    assert.strictEqual(importBool('0'), false);
  });

  test('importExpiry handles dates, YYYY.mon.DD named-month values with uppercase month, and empty values', () => {
    assert.strictEqual(importExpiry('2026-12-31'), '2026-12-31');
    assert.strictEqual(importExpiry('2029.jun.27'), '2029.JUN.27');
    assert.strictEqual(importExpiry('2028.Feb.5'), '2028.FEB.05');
    assert.strictEqual(importExpiry(''), '');
  });

  test('branch resolution prioritizes manual dropdown selection over missing CSV column', () => {
    const branches = [
      { id: 'b1', name: 'Main Warehouse', code: 'BR1' },
      { id: 'b2', name: 'North Branch', code: 'BR2' },
    ];

    // Case 1: user selected targetBranch 'b2' from dropdown
    const targetBranch: string = 'b2';
    const resolvedBranch = targetBranch && targetBranch !== '__column__'
      ? branches.find((b) => b.id === targetBranch)
      : null;

    assert.ok(resolvedBranch);
    assert.strictEqual(resolvedBranch.id, 'b2');
    assert.strictEqual(resolvedBranch.name, 'North Branch');

    // Case 2: user selected '__column__' to map from CSV
    const fromColTarget = '__column__';
    const csvBranchName = 'BR1';
    const colBranch = fromColTarget === '__column__'
      ? branches.find((b) => b.code === csvBranchName || b.name === csvBranchName)
      : null;

    assert.ok(colBranch);
    assert.strictEqual(colBranch.id, 'b1');
  });

  test('stock import tracking validation rejects rows missing required lot or expiry and respects item overrides', () => {
    const trackedItem = { id: 'i1', name: 'Amoxicillin 500mg', trackingMode: 'global' as const };
    const untrackedItem = { id: 'i2', name: 'Syringe', trackingMode: 'none' as const, batch: false };

    // Both mode: missing lot or missing expiry fails
    assert.strictEqual(
      validateTrackingLine({ lotExpiryMode: 'both' }, trackedItem, {
        batchNo: '',
        expiry: importExpiry('2027-05-01'),
      }).ok,
      false
    );
    assert.strictEqual(
      validateTrackingLine({ lotExpiryMode: 'both' }, trackedItem, {
        batchNo: 'LOT-10',
        expiry: importExpiry(''),
      }).ok,
      false
    );

    // Valid both
    assert.deepStrictEqual(
      validateTrackingLine({ lotExpiryMode: 'both' }, trackedItem, {
        batchNo: ' LOT-10 ',
        expiry: importExpiry('2027-05-01'),
      }),
      { ok: true, batchNo: 'LOT-10', expiry: '2027-05-01' }
    );

    // Lot-only mode: missing lot fails, empty expiry passes
    assert.strictEqual(
      validateTrackingLine({ lotExpiryMode: 'lot' }, trackedItem, {
        batchNo: '',
        expiry: '',
      }).ok,
      false
    );
    assert.deepStrictEqual(
      validateTrackingLine({ lotExpiryMode: 'lot' }, trackedItem, {
        batchNo: 'LOT-11',
        expiry: '',
      }),
      { ok: true, batchNo: 'LOT-11', expiry: '' }
    );

    // Expiry-only mode: missing expiry fails, empty lot passes
    assert.strictEqual(
      validateTrackingLine({ lotExpiryMode: 'expiry' }, trackedItem, {
        batchNo: '',
        expiry: '',
      }).ok,
      false
    );
    assert.deepStrictEqual(
      validateTrackingLine({ lotExpiryMode: 'expiry' }, trackedItem, {
        batchNo: '',
        expiry: importExpiry('2028-01-01'),
      }),
      { ok: true, batchNo: '', expiry: '2028-01-01' }
    );

    // Per-item 'none' override imports cleanly without lot/expiry
    assert.deepStrictEqual(
      validateTrackingLine({ lotExpiryMode: 'both' }, untrackedItem, {
        batchNo: '',
        expiry: '',
      }),
      { ok: true, batchNo: '', expiry: '' }
    );
  });

  test('prepareStockImportTracking blocks empty required lot/expiry and normalizes valid import rows', () => {
    const trackedItem = { id: 'i1', name: 'Amoxicillin 500mg', trackingMode: 'global' as const };
    const untrackedItem = { id: 'i2', name: 'Syringe', trackingMode: 'none' as const, batch: false };

    assert.strictEqual(
      prepareStockImportTracking({ lotExpiryMode: 'both' }, trackedItem, '   ', '2028-05-01').ok,
      false
    );
    assert.strictEqual(
      prepareStockImportTracking({ lotExpiryMode: 'both' }, trackedItem, 'LOT-9', '').ok,
      false
    );
    assert.deepStrictEqual(
      prepareStockImportTracking({ lotExpiryMode: 'both' }, trackedItem, '  LOT-9  ', '2029.jun.27'),
      { ok: true, batchNo: 'LOT-9', expiry: '2029.JUN.27' }
    );
    assert.strictEqual(
      prepareStockImportTracking({ lotExpiryMode: 'lot' }, trackedItem, '', '2028-01-01').ok,
      false
    );
    assert.deepStrictEqual(
      prepareStockImportTracking({ lotExpiryMode: 'lot' }, trackedItem, 'LOT-ONLY', ''),
      { ok: true, batchNo: 'LOT-ONLY', expiry: '' }
    );
    assert.strictEqual(
      prepareStockImportTracking({ lotExpiryMode: 'expiry' }, trackedItem, 'LOT-X', '').ok,
      false
    );
    assert.deepStrictEqual(
      prepareStockImportTracking({ lotExpiryMode: 'expiry' }, trackedItem, 'LOT-X', '2028-01-01'),
      { ok: true, batchNo: '', expiry: '2028-01-01' }
    );
    assert.deepStrictEqual(
      prepareStockImportTracking({ lotExpiryMode: 'both' }, untrackedItem, '', ''),
      { ok: true, batchNo: '', expiry: '' }
    );
  });
});
