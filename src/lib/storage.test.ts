import { describe, expect, it } from 'vitest';
import { createDemoHouseholdState } from '../data/presets';
import {
  exportHouseholdJson,
  mergeHouseholdStates,
  parseImportedHouseholdJson,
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
});
