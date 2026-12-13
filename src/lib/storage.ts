import {
  createBlankHouseholdState,
  createDefaultBudgets,
  createZeroBudgets,
} from '../data/presets';
import { HouseholdState, LocalPreferences } from '../types/kakeibo';

const HOUSEHOLD_STORAGE_KEY = 'futari_kakeibo_state_v1';
const PREFS_STORAGE_KEY = 'futari_kakeibo_prefs_v1';
const CLEAN_START_MIGRATION_KEY = 'futari_kakeibo_clean_start_v2';

function isDemoEntityId(id: string): boolean {
  return id.includes('-demo-');
}

export function stripDemoSampleData(
  state: HouseholdState,
  now = new Date(),
): HouseholdState {
  const nowIso = now.toISOString();
  const deletedIds: Record<string, string> = { ...(state.deletedIds ?? {}) };
  let changed = false;

  const filterOut = <T extends { id: string }>(
    list: T[],
    extraPredicate?: (item: T) => boolean,
  ): T[] => {
    const kept: T[] = [];
    for (const item of list) {
      if (isDemoEntityId(item.id) || (extraPredicate && extraPredicate(item))) {
        deletedIds[item.id] = nowIso;
        changed = true;
      } else {
        kept.push(item);
      }
    }
    return kept;
  };

  const snapshots = filterOut(state.snapshots, (s) => s.source === 'seed');
  const cardBills = filterOut(state.cardBills);
  const fixedCosts = filterOut(state.fixedCosts);
  const transactions = filterOut(state.transactions);
  const investments = filterOut(state.investments ?? []);
  const investmentSnapshots = filterOut(
    state.investmentSnapshots ?? [],
    (s) => s.source === 'seed',
  );
  const utilityBills = filterOut(state.utilityBills ?? []);

  const defaultBudgetMap = new Map(
    createDefaultBudgets().map((b) => [b.categoryId, b.limit]),
  );
  const budgetsLookLikeDemo =
    state.budgets.length === defaultBudgetMap.size &&
    state.budgets.every((b) => defaultBudgetMap.get(b.categoryId) === b.limit);

  const budgets = budgetsLookLikeDemo ? createZeroBudgets(nowIso) : state.budgets;
  if (budgetsLookLikeDemo) {
    changed = true;
  }

  return {
    ...state,
    snapshots,
    cardBills,
    fixedCosts,
    transactions,
    budgets,
    investments,
    investmentSnapshots,
    utilityBills,
    deletedIds,
    updatedAt: changed ? nowIso : state.updatedAt,
  };
}

export function getDefaultLocalPreferences(): LocalPreferences {
  const envUrl =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? ''
      : '';
  const envKey =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ?? ''
      : '';

  return {
    activeMember: 'husband',
    geminiApiKey: '',
    syncConfig: {
      supabaseUrl: envUrl,
      supabaseAnonKey: envKey,
      syncCode: '',
      passcode: '',
    },
  };
}

export function loadLocalPreferences(): LocalPreferences {
  const defaults = getDefaultLocalPreferences();
  if (typeof window === 'undefined' || !window.localStorage) return defaults;
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<LocalPreferences>;
    return {
      activeMember: parsed.activeMember === 'wife' ? 'wife' : 'husband',
      geminiApiKey: typeof parsed.geminiApiKey === 'string' ? parsed.geminiApiKey : '',
      syncConfig: {
        supabaseUrl: parsed.syncConfig?.supabaseUrl || defaults.syncConfig.supabaseUrl,
        supabaseAnonKey:
          parsed.syncConfig?.supabaseAnonKey || defaults.syncConfig.supabaseAnonKey,
        syncCode: parsed.syncConfig?.syncCode || '',
        passcode: parsed.syncConfig?.passcode || '',
        lastSyncedAt: parsed.syncConfig?.lastSyncedAt,
        lastVersion: parsed.syncConfig?.lastVersion,
      },
    };
  } catch {
    return defaults;
  }
}

export function saveLocalPreferences(prefs: LocalPreferences): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadHouseholdState(): HouseholdState {
  if (typeof window === 'undefined' || !window.localStorage) {
    return createBlankHouseholdState();
  }
  try {
    const raw = window.localStorage.getItem(HOUSEHOLD_STORAGE_KEY);
    if (!raw) {
      const blank = createBlankHouseholdState();
      saveHouseholdState(blank);
      try {
        window.localStorage.setItem(CLEAN_START_MIGRATION_KEY, '1');
      } catch {
        // Ignore storage quota errors
      }
      return blank;
    }
    const parsed = JSON.parse(raw) as HouseholdState;
    if (!isValidHouseholdState(parsed)) {
      const blank = createBlankHouseholdState();
      saveHouseholdState(blank);
      try {
        window.localStorage.setItem(CLEAN_START_MIGRATION_KEY, '1');
      } catch {
        // Ignore storage quota errors
      }
      return blank;
    }
    const normalized: HouseholdState = {
      ...parsed,
      investments: Array.isArray(parsed.investments) ? parsed.investments : [],
      investmentSnapshots: Array.isArray(parsed.investmentSnapshots)
        ? parsed.investmentSnapshots
        : [],
      utilityBills: Array.isArray(parsed.utilityBills) ? parsed.utilityBills : [],
      deletedIds: parsed.deletedIds ?? {},
    };

    if (window.localStorage.getItem(CLEAN_START_MIGRATION_KEY) !== '1') {
      const cleaned = stripDemoSampleData(normalized);
      saveHouseholdState(cleaned);
      try {
        window.localStorage.setItem(CLEAN_START_MIGRATION_KEY, '1');
      } catch {
        // Ignore storage quota errors
      }
      return cleaned;
    }

    return normalized;
  } catch {
    const blank = createBlankHouseholdState();
    saveHouseholdState(blank);
    try {
      window.localStorage.setItem(CLEAN_START_MIGRATION_KEY, '1');
    } catch {
      // Ignore storage quota errors
    }
    return blank;
  }
}

export function saveHouseholdState(state: HouseholdState): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(HOUSEHOLD_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

export function isValidHouseholdState(obj: unknown): obj is HouseholdState {
  if (!obj || typeof obj !== 'object') return false;
  const candidate = obj as Partial<HouseholdState>;
  return (
    Boolean(candidate.coupleNames) &&
    Array.isArray(candidate.accounts) &&
    Array.isArray(candidate.snapshots) &&
    Array.isArray(candidate.cardBills) &&
    Array.isArray(candidate.fixedCosts) &&
    Array.isArray(candidate.transactions) &&
    Array.isArray(candidate.budgets)
  );
}

function isoTime(iso: string | undefined): number {
  if (!iso) return 0;
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? 0 : t;
}

interface TimestampedEntity {
  id: string;
  updatedAt?: string;
}

function mergeEntityList<T extends TimestampedEntity>(
  localList: T[],
  remoteList: T[],
  deletedIds: Record<string, string>,
): T[] {
  const byId = new Map<string, T>();

  const consider = (item: T) => {
    const deletedAt = isoTime(deletedIds[item.id]);
    const itemAt = isoTime(item.updatedAt);
    if (deletedAt > 0 && deletedAt >= itemAt) {
      return;
    }
    const existing = byId.get(item.id);
    if (!existing || itemAt >= isoTime(existing.updatedAt)) {
      byId.set(item.id, item);
    }
  };

  localList.forEach(consider);
  remoteList.forEach(consider);

  return Array.from(byId.values());
}

/**
 * Conflict-free entity-level merge between local and remote household states.
 * Preserves concurrent additions/edits from husband and wife and respects tombstones.
 */
export function mergeHouseholdStates(
  local: HouseholdState,
  remote: HouseholdState,
): HouseholdState {
  // Merge tombstones taking the latest deletion timestamp
  const deletedIds: Record<string, string> = { ...(local.deletedIds ?? {}) };
  for (const [id, ts] of Object.entries(remote.deletedIds ?? {})) {
    if (!deletedIds[id] || isoTime(ts) > isoTime(deletedIds[id])) {
      deletedIds[id] = ts;
    }
  }

  const localUpdated = isoTime(local.updatedAt);
  const remoteUpdated = isoTime(remote.updatedAt);
  const newerIsRemote = remoteUpdated >= localUpdated;

  const budgetsMap = new Map<string, HouseholdState['budgets'][number]>();
  for (const b of [...local.budgets, ...remote.budgets]) {
    const existing = budgetsMap.get(b.categoryId);
    if (!existing || isoTime(b.updatedAt) >= isoTime(existing.updatedAt)) {
      budgetsMap.set(b.categoryId, b);
    }
  }

  return {
    coupleNames: newerIsRemote ? remote.coupleNames : local.coupleNames,
    accounts: mergeEntityList(local.accounts, remote.accounts, deletedIds),
    snapshots: mergeEntityList(local.snapshots, remote.snapshots, deletedIds),
    cardBills: mergeEntityList(local.cardBills, remote.cardBills, deletedIds),
    fixedCosts: mergeEntityList(local.fixedCosts, remote.fixedCosts, deletedIds),
    transactions: mergeEntityList(local.transactions, remote.transactions, deletedIds),
    budgets: Array.from(budgetsMap.values()),
    investments: mergeEntityList(
      local.investments ?? [],
      remote.investments ?? [],
      deletedIds,
    ),
    investmentSnapshots: mergeEntityList(
      local.investmentSnapshots ?? [],
      remote.investmentSnapshots ?? [],
      deletedIds,
    ),
    utilityBills: mergeEntityList(
      local.utilityBills ?? [],
      remote.utilityBills ?? [],
      deletedIds,
    ),
    deletedIds,
    updatedAt: new Date(Math.max(localUpdated, remoteUpdated, Date.now())).toISOString(),
  };
}

export function exportHouseholdJson(state: HouseholdState): string {
  return JSON.stringify(
    {
      app: 'futari-kakeibo',
      version: 1,
      exportedAt: new Date().toISOString(),
      state,
    },
    null,
    2,
  );
}

export function parseImportedHouseholdJson(jsonText: string): HouseholdState {
  const parsed = JSON.parse(jsonText) as unknown;
  if (parsed && typeof parsed === 'object' && 'state' in parsed) {
    const wrapped = parsed as { state: unknown };
    if (isValidHouseholdState(wrapped.state)) {
      return {
        ...wrapped.state,
        investments: Array.isArray(wrapped.state.investments) ? wrapped.state.investments : [],
        investmentSnapshots: Array.isArray(wrapped.state.investmentSnapshots)
          ? wrapped.state.investmentSnapshots
          : [],
        utilityBills: Array.isArray(wrapped.state.utilityBills)
          ? wrapped.state.utilityBills
          : [],
        deletedIds: wrapped.state.deletedIds ?? {},
      };
    }
  }
  if (isValidHouseholdState(parsed)) {
    return {
      ...parsed,
      investments: Array.isArray(parsed.investments) ? parsed.investments : [],
      investmentSnapshots: Array.isArray(parsed.investmentSnapshots)
        ? parsed.investmentSnapshots
        : [],
      utilityBills: Array.isArray(parsed.utilityBills) ? parsed.utilityBills : [],
      deletedIds: parsed.deletedIds ?? {},
    };
  }
  throw new Error('家計簿データの形式が正しくありません。');
}
