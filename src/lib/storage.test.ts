import { describe, expect, it } from 'vitest';
import { createBlankHouseholdState, createDemoHouseholdState } from '../data/presets';
import {
  exportHouseholdJson,
  mergeHouseholdStates,
  parseImportedHouseholdJson,
  stripDemoSampleData,
} from './storage';

describe('storage merge and serialization', () => {
  it('merges concurrent edits from husband and wife without overwriting each other', () => {
    const base = createDemoHouseholdState(new Date('2026-12-05T10:00:00.000Z'));
    const husbandLocal = structuredClone(base);
    const wifeRemote = structuredClone(base);

    // Husband updates Olive bank balance at 11:00
    husbandLocal.snapshots.push({
      id: 'snap-husband-new',
      accountId: 'acc-olive-bank',
      balance: 705000,
      recordedAt: '2026-12-05T11:00:00.000Z',
      recordedBy: 'husband',
      source: 'screenshot_ai',
      updatedAt: '2026-12-05T11:00:00.000Z',
    });

    // Wife updates ゆうちょ銀行 balance at 11:05 and adds an expense
    wifeRemote.snapshots.push({
      id: 'snap-wife-new',
      accountId: 'acc-yucho-wife',
      balance: 150000,
      recordedAt: '2026-12-05T11:05:00.000Z',
      recordedBy: 'wife',
      source: 'screenshot_ocr',
      updatedAt: '2026-12-05T11:05:00.000Z',
    });
    wifeRemote.transactions.push({
      id: 'tx-wife-new',
      type: 'expense',
      title: '子ども用品',
      amount: 3200,
      date: '2026-12-05',
      categoryId: 'daily',
      owner: 'wife',
      accountId: 'acc-dcard-wife',
      createdBy: 'wife',
      updatedAt: '2026-12-05T11:05:00.000Z',
    });

    const merged = mergeHouseholdStates(husbandLocal, wifeRemote);
    expect(merged.snapshots.some((s) => s.id === 'snap-husband-new')).toBe(true);
    expect(merged.snapshots.some((s) => s.id === 'snap-wife-new')).toBe(true);
    expect(merged.transactions.some((t) => t.id === 'tx-wife-new')).toBe(true);
  });

  it('respects tombstone deletions across devices', () => {
    const base = createDemoHouseholdState(new Date('2026-12-05T10:00:00.000Z'));
    const local = structuredClone(base);
    const remote = structuredClone(base);

    const targetId = remote.transactions[0].id;
    remote.transactions = remote.transactions.filter((t) => t.id !== targetId);
    remote.deletedIds[targetId] = '2026-12-05T12:00:00.000Z';

    const merged = mergeHouseholdStates(local, remote);
    expect(merged.transactions.some((t) => t.id === targetId)).toBe(false);
    expect(merged.deletedIds[targetId]).toBe('2026-12-05T12:00:00.000Z');
  });

  it('exports and imports JSON safely', () => {
    const base = createDemoHouseholdState(new Date('2026-12-05T10:00:00.000Z'));
    const json = exportHouseholdJson(base);
    const parsed = parseImportedHouseholdJson(json);
    expect(parsed.accounts).toHaveLength(base.accounts.length);
    expect(parsed.snapshots).toHaveLength(base.snapshots.length);
  });

  it('creates blank initial state with 7 accounts and all zero budgets/records', () => {
    const blank = createBlankHouseholdState(new Date('2026-12-08T00:00:00.000Z'));
    expect(blank.accounts).toHaveLength(7);
    expect(blank.snapshots).toHaveLength(0);
    expect(blank.cardBills).toHaveLength(0);
    expect(blank.fixedCosts).toHaveLength(0);
    expect(blank.transactions).toHaveLength(0);
    expect(blank.investments).toHaveLength(0);
    expect(blank.investmentSnapshots).toHaveLength(0);
    expect(blank.utilityBills).toHaveLength(0);
    expect(blank.budgets.every((b) => b.limit === 0)).toBe(true);
  });

  it('strips demo sample items & demo budgets while preserving real user entries', () => {
    const now = new Date('2026-12-08T00:00:00.000Z');
    const demoWithUserEntry = createDemoHouseholdState(now);
    demoWithUserEntry.snapshots.push({
      id: 'snap-user-real',
      accountId: 'acc-olive-bank',
      balance: 250000,
      recordedAt: '2026-12-08T01:00:00.000Z',
      recordedBy: 'husband',
      source: 'manual',
      updatedAt: '2026-12-08T01:00:00.000Z',
    });
    demoWithUserEntry.investments.push({
      id: 'inv-user-real',
      category: 'nisa',
      name: 'My Real NISA',
      owner: 'husband',
      broker: 'SBI証券',
      currentValue: 500000,
      costBasis: 450000,
      isActive: true,
      updatedAt: '2026-12-08T01:00:00.000Z',
    });
    demoWithUserEntry.utilityBills.push({
      id: 'util-user-water-2026-12',
      kind: 'water',
      providerName: '水道局',
      billingMonth: '2026-12',
      amount: 7800,
      coveredMonths: 2,
      status: 'scheduled',
      recordedBy: 'wife',
      source: 'screenshot_ocr',
      updatedAt: '2026-12-08T01:00:00.000Z',
    });

    const cleaned = stripDemoSampleData(demoWithUserEntry, now);
    expect(cleaned.accounts).toHaveLength(7);
    expect(cleaned.snapshots).toHaveLength(1);
    expect(cleaned.snapshots[0].id).toBe('snap-user-real');
    expect(cleaned.cardBills).toHaveLength(0);
    expect(cleaned.fixedCosts).toHaveLength(0);
    expect(cleaned.transactions).toHaveLength(0);
    expect(cleaned.investments).toHaveLength(1);
    expect(cleaned.investments[0].id).toBe('inv-user-real');
    expect(cleaned.investmentSnapshots).toHaveLength(0);
    expect(cleaned.utilityBills).toHaveLength(1);
    expect(cleaned.utilityBills[0].id).toBe('util-user-water-2026-12');
    expect(cleaned.budgets.every((b) => b.limit === 0)).toBe(true);
    expect(cleaned.deletedIds['bill-demo-olive']).toBe(now.toISOString());
  });

  it('merges concurrent utilityBills across husband & wife devices and handles legacy states missing utilityBills', () => {
    const base = createBlankHouseholdState(new Date('2026-12-08T00:00:00.000Z'));
    const husbandLocal = structuredClone(base);
    const wifeRemote = structuredClone(base);

    husbandLocal.utilityBills.push({
      id: 'util-electricity-2026-12',
      kind: 'electricity',
      providerName: '東北電力',
      billingMonth: '2026-12',
      amount: 11800,
      coveredMonths: 1,
      status: 'scheduled',
      recordedBy: 'husband',
      source: 'email',
      updatedAt: '2026-12-10T09:00:00.000Z',
    });
    wifeRemote.utilityBills.push({
      id: 'util-water-2026-12',
      kind: 'water',
      providerName: '水道局',
      billingMonth: '2026-12',
      amount: 7800,
      coveredMonths: 2,
      status: 'scheduled',
      recordedBy: 'wife',
      source: 'screenshot_ocr',
      updatedAt: '2026-12-10T10:00:00.000Z',
    });

    const merged = mergeHouseholdStates(husbandLocal, wifeRemote);
    expect(merged.utilityBills).toHaveLength(2);
    expect(merged.utilityBills.some((u) => u.kind === 'electricity')).toBe(true);
    expect(merged.utilityBills.some((u) => u.kind === 'water')).toBe(true);
  });
});
