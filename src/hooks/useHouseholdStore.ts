import { useCallback, useEffect, useRef, useState } from 'react';
import { createBlankHouseholdState, createDemoHouseholdState } from '../data/presets';
import {
  createFixedCostTransactions,
  getCurrentMonth,
  getTodayISO,
  UTILITY_META,
} from '../lib/finance';
import {
  loadHouseholdState,
  loadLocalPreferences,
  mergeHouseholdStates,
  parseImportedHouseholdJson,
  saveHouseholdState,
  saveLocalPreferences,
} from '../lib/storage';
import {
  createHouseholdRoom,
  isSyncConfigured,
  pullStateFromCloud,
  pushStateToCloud,
  RealtimeSubscription,
  subscribeHouseholdRealtime,
} from '../lib/sync';
import {
  Account,
  BalanceSnapshot,
  CardBill,
  CategoryId,
  FixedCostTemplate,
  HouseholdState,
  InputSource,
  InvestmentAsset,
  InvestmentCategory,
  InvestmentSnapshot,
  LocalPreferences,
  MemberRole,
  Owner,
  SyncConfig,
  SyncStatus,
  Transaction,
  UtilityBill,
  UtilityKind,
} from '../types/kakeibo';

function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

export interface BatchScreenshotInputItem {
  recordType: 'bank_balance' | 'card_bill' | 'investment_value' | 'utility_bill' | 'expense';
  accountId?: string;
  investmentId?: string;
  newInvestmentName?: string;
  newInvestmentCategory?: InvestmentCategory;
  utilityKind?: UtilityKind;
  providerName?: string;
  coveredMonths?: 1 | 2;
  usageValue?: number;
  usageUnit?: 'kWh' | 'm3';
  utilityStatus?: 'scheduled' | 'paid';
  categoryId?: CategoryId;
  owner?: Owner;
  expenseTitle?: string;
  transactionDate?: string;
  amount: number;
  source: InputSource;
  dueDate?: string;
  billingMonth?: string;
  note?: string;
}

export interface UpsertUtilityBillInput {
  id?: string;
  kind: UtilityKind;
  providerName: string;
  billingMonth: string;
  amount: number;
  coveredMonths: 1 | 2;
  usageValue?: number;
  usageUnit?: 'kWh' | 'm3';
  dueDate?: string;
  accountId?: string;
  status?: 'scheduled' | 'paid';
  source: InputSource;
  note?: string;
}

function upsertUtilityBillIntoLists(
  utilityBills: UtilityBill[],
  transactions: Transaction[],
  input: UpsertUtilityBillInput,
  recordedBy: MemberRole,
  nowIso: string,
): { utilityBills: UtilityBill[]; transactions: Transaction[]; billId: string } {
  const billingMonth = input.billingMonth || getCurrentMonth();
  const cleanAmount = Math.max(0, Math.round(input.amount));
  const coveredMonths: 1 | 2 = input.coveredMonths === 2 ? 2 : 1;
  const meta = UTILITY_META[input.kind];
  const providerName = input.providerName.trim() || meta.defaultProvider;
  const usageUnit = input.usageUnit ?? meta.usageUnit;
  const usageValue =
    typeof input.usageValue === 'number' && Number.isFinite(input.usageValue)
      ? input.usageValue
      : undefined;

  const existing = utilityBills.find(
    (b) =>
      (input.id && b.id === input.id) ||
      (b.kind === input.kind && b.billingMonth === billingMonth),
  );

  const billId = existing ? existing.id : `util-${input.kind}-${billingMonth}`;
  const resolvedAccountId =
    input.accountId !== undefined
      ? input.accountId.trim() || undefined
      : existing?.accountId;
  const resolvedDueDate =
    input.dueDate !== undefined ? input.dueDate.trim() || undefined : existing?.dueDate;
  const resolvedStatus: 'scheduled' | 'paid' = input.status ?? existing?.status ?? 'scheduled';

  const updatedBill: UtilityBill = {
    id: billId,
    kind: input.kind,
    providerName,
    billingMonth,
    amount: cleanAmount,
    coveredMonths,
    usageValue: usageValue ?? existing?.usageValue,
    usageUnit,
    dueDate: resolvedDueDate,
    accountId: resolvedAccountId,
    status: resolvedStatus,
    recordedBy,
    source: input.source,
    note: input.note ?? existing?.note,
    updatedAt: nowIso,
  };

  const nextUtilityBills = existing
    ? utilityBills.map((b) => (b.id === existing.id ? updatedBill : b))
    : [...utilityBills, updatedBill];

  const txId = `tx-${billId}`;
  const currentMonth = getCurrentMonth();
  const txDate =
    updatedBill.dueDate ||
    (billingMonth === currentMonth ? getTodayISO() : `${billingMonth}-25`);
  const txTitle = `${meta.shortLabel}（${updatedBill.providerName}${
    updatedBill.coveredMonths === 2 ? '・2ヶ月分' : ''
  }）`;

  const existingTxIdx = transactions.findIndex(
    (t) => t.id === txId || t.utilityBillId === billId,
  );
  const txRecord: Transaction = {
    id: existingTxIdx >= 0 ? transactions[existingTxIdx].id : txId,
    type: 'expense',
    title: txTitle,
    amount: cleanAmount,
    date: txDate,
    categoryId: 'utilities',
    owner: 'shared',
    accountId: updatedBill.accountId,
    utilityBillId: billId,
    createdBy: recordedBy,
    updatedAt: nowIso,
  };
  const nextTransactions =
    existingTxIdx >= 0
      ? transactions.map((t, i) => (i === existingTxIdx ? txRecord : t))
      : [...transactions, txRecord];

  return { utilityBills: nextUtilityBills, transactions: nextTransactions, billId };
}

export interface ToastMessage {
  id: string;
  tone: 'success' | 'info' | 'warning' | 'error';
  message: string;
}

export function useHouseholdStore() {
  const [state, setState] = useState<HouseholdState>(() => loadHouseholdState());
  const [prefs, setPrefs] = useState<LocalPreferences>(() => loadLocalPreferences());
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(() => {
    const initial = loadLocalPreferences();
    if (!isSyncConfigured(initial.syncConfig)) return 'local_only';
    return typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'connecting';
  });
  const [syncError, setSyncError] = useState<string>('');
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const senderIdRef = useRef<string>(makeId('device'));
  const stateRef = useRef(state);
  stateRef.current = state;
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const realtimeRef = useRef<RealtimeSubscription | null>(null);
  const pushTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback(
    (message: string, tone: ToastMessage['tone'] = 'success') => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      setToast({ id: makeId('toast'), tone, message });
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null);
      }, 3600);
    },
    [],
  );

  // Persist household state locally on every change
  useEffect(() => {
    saveHouseholdState(state);
  }, [state]);

  // Persist local preferences on every change
  useEffect(() => {
    saveLocalPreferences(prefs);
  }, [prefs]);

  const updateSyncMeta = useCallback((version: number) => {
    setPrefs((prev) => ({
      ...prev,
      syncConfig: {
        ...prev.syncConfig,
        lastVersion: version,
        lastSyncedAt: new Date().toISOString(),
      },
    }));
  }, []);

  const pullAndMergeNow = useCallback(
    async (silent = false) => {
      const cfg = prefsRef.current.syncConfig;
      if (!isSyncConfigured(cfg)) {
        setSyncStatus('local_only');
        return;
      }
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setSyncStatus('offline');
        return;
      }
      try {
        setSyncStatus('syncing');
        const { state: remoteState, version } = await pullStateFromCloud(cfg);
        const merged = mergeHouseholdStates(stateRef.current, remoteState);
        setState(merged);
        updateSyncMeta(version);
        setSyncStatus('synced');
        setSyncError('');
        if (!silent) showToast('パートナーの最新データを同期しました', 'info');
      } catch (err) {
        setSyncStatus('error');
        const msg = err instanceof Error ? err.message : '同期エラー';
        setSyncError(msg);
        if (!silent) showToast(msg, 'error');
      }
    },
    [showToast, updateSyncMeta],
  );

  const pushLatestToCloud = useCallback(
    async (nextState: HouseholdState) => {
      const cfg = prefsRef.current.syncConfig;
      if (!isSyncConfigured(cfg)) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setSyncStatus('offline');
        return;
      }
      try {
        setSyncStatus('syncing');
        const res = await pushStateToCloud(cfg, nextState, cfg.lastVersion);
        if (res.state !== nextState) {
          setState(mergeHouseholdStates(nextState, res.state));
        }
        updateSyncMeta(res.version);
        setSyncStatus('synced');
        setSyncError('');
        await realtimeRef.current?.broadcastUpdate(res.version);
      } catch (err) {
        setSyncStatus('error');
        setSyncError(err instanceof Error ? err.message : 'クラウド保存エラー');
      }
    },
    [updateSyncMeta],
  );

  const scheduleCloudPush = useCallback(
    (nextState: HouseholdState) => {
      if (!isSyncConfigured(prefsRef.current.syncConfig)) return;
      if (pushTimerRef.current) window.clearTimeout(pushTimerRef.current);
      pushTimerRef.current = window.setTimeout(() => {
        void pushLatestToCloud(nextState);
      }, 450);
    },
    [pushLatestToCloud],
  );

  // Manage Realtime subscription & online recovery
  useEffect(() => {
    const cfg = prefs.syncConfig;
    if (!isSyncConfigured(cfg)) {
      setSyncStatus('local_only');
      return;
    }

    let cancelled = false;
    void (async () => {
      await pullAndMergeNow(true);
      if (cancelled) return;
      const sub = await subscribeHouseholdRealtime(cfg, senderIdRef.current, () => {
        void pullAndMergeNow(false);
      });
      if (cancelled) {
        sub.unsubscribe();
        return;
      }
      realtimeRef.current = sub;
    })();

    const onOnline = () => {
      void pullAndMergeNow(true).then(() => pushLatestToCloud(stateRef.current));
    };
    const onOffline = () => setSyncStatus('offline');

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      cancelled = true;
      realtimeRef.current?.unsubscribe();
      realtimeRef.current = null;
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [
    prefs.syncConfig.supabaseUrl,
    prefs.syncConfig.supabaseAnonKey,
    prefs.syncConfig.syncCode,
    prefs.syncConfig.passcode,
    pullAndMergeNow,
    pushLatestToCloud,
  ]);

  const commitState = useCallback(
    (updater: (prev: HouseholdState) => HouseholdState) => {
      setState((prev) => {
        const next = updater(prev);
        const withTs: HouseholdState = {
          ...next,
          updatedAt: new Date().toISOString(),
        };
        scheduleCloudPush(withTs);
        return withTs;
      });
    },
    [scheduleCloudPush],
  );

  // Preferences setters
  const setActiveMember = useCallback((member: MemberRole) => {
    setPrefs((prev) => ({ ...prev, activeMember: member }));
  }, []);

  const setGeminiApiKey = useCallback(
    (geminiApiKey: string) => {
      setPrefs((prev) => ({ ...prev, geminiApiKey: geminiApiKey.trim() }));
      showToast('Gemini AIキーをこの端末に保存しました');
    },
    [showToast],
  );

  const createSyncRoom = useCallback(
    async (syncConfig: SyncConfig) => {
      setSyncStatus('connecting');
      const result = await createHouseholdRoom(syncConfig, stateRef.current);
      setPrefs((prev) => ({
        ...prev,
        syncConfig: {
          ...syncConfig,
          syncCode: syncConfig.syncCode.toUpperCase().trim(),
          lastVersion: result.version,
          lastSyncedAt: new Date().toISOString(),
        },
      }));
      setSyncStatus('synced');
      setSyncError('');
      showToast(`世帯ルーム「${syncConfig.syncCode.toUpperCase().trim()}」を作成しました`);
    },
    [showToast],
  );

  const joinSyncRoom = useCallback(
    async (syncConfig: SyncConfig, preferRemote = true) => {
      setSyncStatus('connecting');
      const { state: remoteState, version } = await pullStateFromCloud(syncConfig);
      const nextState = preferRemote
        ? remoteState
        : mergeHouseholdStates(stateRef.current, remoteState);
      stateRef.current = nextState;
      setState(nextState);
      const updatedCfg: SyncConfig = {
        ...syncConfig,
        syncCode: syncConfig.syncCode.toUpperCase().trim(),
        lastVersion: version,
        lastSyncedAt: new Date().toISOString(),
      };
      setPrefs((prev) => ({ ...prev, syncConfig: updatedCfg }));
      if (!preferRemote) {
        const pushed = await pushStateToCloud(updatedCfg, nextState, version);
        setPrefs((prev) => ({
          ...prev,
          syncConfig: {
            ...updatedCfg,
            lastVersion: pushed.version,
            lastSyncedAt: new Date().toISOString(),
          },
        }));
      }
      setSyncStatus('synced');
      setSyncError('');
      showToast('パートナーの世帯ルームに参加しました');
    },
    [showToast],
  );

  const disconnectSync = useCallback(() => {
    realtimeRef.current?.unsubscribe();
    realtimeRef.current = null;
    setPrefs((prev) => ({
      ...prev,
      syncConfig: {
        ...prev.syncConfig,
        syncCode: '',
        passcode: '',
        lastVersion: undefined,
        lastSyncedAt: undefined,
      },
    }));
    setSyncStatus('local_only');
    setSyncError('');
    showToast('クラウド同期を解除しました（端末データは保持されます）', 'info');
  }, [showToast]);

  // Domain mutations
  const recordBalanceSnapshot = useCallback(
    (input: {
      accountId: string;
      balance: number;
      source: InputSource;
      recordedAt?: string;
      note?: string;
    }) => {
      const nowIso = new Date().toISOString();
      const snap: BalanceSnapshot = {
        id: makeId('snap'),
        accountId: input.accountId,
        balance: Math.max(0, Math.round(input.balance)),
        recordedAt: input.recordedAt ?? nowIso,
        recordedBy: prefsRef.current.activeMember,
        source: input.source,
        note: input.note,
        updatedAt: nowIso,
      };
      commitState((prev) => ({
        ...prev,
        snapshots: [...prev.snapshots, snap],
      }));
      showToast('口座残高を更新しました');
    },
    [commitState, showToast],
  );

  const deleteSnapshot = useCallback(
    (snapshotId: string) => {
      const nowIso = new Date().toISOString();
      commitState((prev) => ({
        ...prev,
        snapshots: prev.snapshots.filter((s) => s.id !== snapshotId),
        deletedIds: { ...prev.deletedIds, [snapshotId]: nowIso },
      }));
      showToast('残高履歴を削除しました', 'info');
    },
    [commitState, showToast],
  );

  const upsertCardBill = useCallback(
    (input: {
      id?: string;
      accountId: string;
      amount: number;
      dueDate: string;
      billingMonth?: string;
      source: InputSource;
      note?: string;
    }) => {
      const nowIso = new Date().toISOString();
      const billingMonth = input.billingMonth || input.dueDate.slice(0, 7);
      commitState((prev) => {
        const existing = prev.cardBills.find(
          (b) =>
            (input.id && b.id === input.id) ||
            (b.accountId === input.accountId &&
              b.billingMonth === billingMonth &&
              b.status === 'scheduled'),
        );
        if (existing) {
          return {
            ...prev,
            cardBills: prev.cardBills.map((b) =>
              b.id === existing.id
                ? {
                    ...b,
                    amount: Math.max(0, Math.round(input.amount)),
                    dueDate: input.dueDate,
                    billingMonth,
                    recordedBy: prefsRef.current.activeMember,
                    source: input.source,
                    note: input.note ?? b.note,
                    updatedAt: nowIso,
                  }
                : b,
            ),
          };
        }
        const created: CardBill = {
          id: makeId('bill'),
          accountId: input.accountId,
          billingMonth,
          amount: Math.max(0, Math.round(input.amount)),
          dueDate: input.dueDate,
          status: 'scheduled',
          recordedBy: prefsRef.current.activeMember,
          source: input.source,
          note: input.note,
          updatedAt: nowIso,
        };
        return {
          ...prev,
          cardBills: [...prev.cardBills, created],
        };
      });
      showToast('カード引き落とし予定額を登録しました');
    },
    [commitState, showToast],
  );

  const markCardBillPaid = useCallback(
    (billId: string) => {
      const nowIso = new Date().toISOString();
      commitState((prev) => ({
        ...prev,
        cardBills: prev.cardBills.map((b) =>
          b.id === billId ? { ...b, status: 'paid', updatedAt: nowIso } : b,
        ),
      }));
      showToast('引き落とし済みに更新しました');
    },
    [commitState, showToast],
  );

  const deleteCardBill = useCallback(
    (billId: string) => {
      const nowIso = new Date().toISOString();
      commitState((prev) => ({
        ...prev,
        cardBills: prev.cardBills.filter((b) => b.id !== billId),
        deletedIds: { ...prev.deletedIds, [billId]: nowIso },
      }));
      showToast('請求予定を削除しました', 'info');
    },
    [commitState, showToast],
  );

  const applyBatchScreenshotResults = useCallback(
    (items: BatchScreenshotInputItem[]) => {
      if (items.length === 0) return;
      const nowIso = new Date().toISOString();
      const recordedBy = prefsRef.current.activeMember;

      commitState((prev) => {
        const nextSnapshots = [...prev.snapshots];
        const nextBills = [...prev.cardBills];
        const nextInvestments = [...(prev.investments ?? [])];
        const nextInvSnapshots = [...(prev.investmentSnapshots ?? [])];
        let nextUtilityBills = [...(prev.utilityBills ?? [])];
        let nextTransactions = [...prev.transactions];
        const nextDeletedIds: Record<string, string> = { ...(prev.deletedIds ?? {}) };

        for (const item of items) {
          const cleanAmount = Math.max(0, Math.round(item.amount));
          if (item.recordType === 'expense') {
            nextTransactions.push({
              id: makeId('tx'),
              type: 'expense',
              title: item.expenseTitle?.trim() || '支出',
              amount: cleanAmount,
              date: item.transactionDate || getTodayISO(),
              categoryId: item.categoryId ?? 'other_expense',
              owner: item.owner ?? 'shared',
              accountId: item.accountId || undefined,
              createdBy: recordedBy,
              updatedAt: nowIso,
            });
          } else if (item.recordType === 'utility_bill') {
            const kind = item.utilityKind ?? 'electricity';
            const coveredMonths: 1 | 2 =
              item.coveredMonths === 2 || kind === 'water' ? 2 : 1;
            const res = upsertUtilityBillIntoLists(
              nextUtilityBills,
              nextTransactions,
              {
                kind,
                providerName: item.providerName ?? UTILITY_META[kind].defaultProvider,
                billingMonth:
                  item.billingMonth ||
                  (item.dueDate ? item.dueDate.slice(0, 7) : getCurrentMonth()),
                amount: cleanAmount,
                coveredMonths,
                usageValue: item.usageValue,
                usageUnit: item.usageUnit ?? UTILITY_META[kind].usageUnit,
                dueDate: item.dueDate,
                accountId: item.accountId,
                status: item.utilityStatus ?? 'scheduled',
                source: item.source,
                note: item.note,
              },
              recordedBy,
              nowIso,
            );
            nextUtilityBills = res.utilityBills;
            nextTransactions = res.transactions;
            delete nextDeletedIds[res.billId];
            delete nextDeletedIds[`tx-${res.billId}`];
          } else if (item.recordType === 'investment_value') {
            let targetInvId = item.investmentId;
            let idx = targetInvId
              ? nextInvestments.findIndex((inv) => inv.id === targetInvId)
              : -1;

            if (idx >= 0) {
              nextInvestments[idx] = {
                ...nextInvestments[idx],
                currentValue: cleanAmount,
                updatedAt: nowIso,
              };
            } else {
              const createdName = item.newInvestmentName?.trim() || 'SBI証券（証券合計）';
              // Reuse newly created asset in the same batch if name matches, otherwise create new
              const existingSameName = nextInvestments.find(
                (inv) => inv.isActive && inv.name === createdName,
              );
              if (existingSameName) {
                targetInvId = existingSameName.id;
                idx = nextInvestments.findIndex((inv) => inv.id === targetInvId);
                nextInvestments[idx] = {
                  ...nextInvestments[idx],
                  currentValue: cleanAmount,
                  updatedAt: nowIso,
                };
              } else {
                const newInv: InvestmentAsset = {
                  id: makeId('inv'),
                  category: item.newInvestmentCategory ?? 'nisa',
                  name: createdName,
                  owner: recordedBy,
                  broker: 'SBI証券',
                  currentValue: cleanAmount,
                  costBasis: cleanAmount,
                  isActive: true,
                  note: item.note ?? 'スクショ一括取込より自動作成',
                  updatedAt: nowIso,
                };
                nextInvestments.push(newInv);
                targetInvId = newInv.id;
                idx = nextInvestments.length - 1;
              }
            }

            if (targetInvId) {
              nextInvSnapshots.push({
                id: makeId('isnap'),
                investmentId: targetInvId,
                value: cleanAmount,
                costBasis: idx >= 0 ? nextInvestments[idx].costBasis : undefined,
                recordedAt: nowIso,
                recordedBy,
                source: item.source,
                note: item.note ?? '一括読取より評価額を更新',
                updatedAt: nowIso,
              });
            }
          } else if (item.recordType === 'bank_balance' && item.accountId) {
            nextSnapshots.push({
              id: makeId('snap'),
              accountId: item.accountId,
              balance: cleanAmount,
              recordedAt: nowIso,
              recordedBy,
              source: item.source,
              note: item.note ?? 'スクリーンショットより登録',
              updatedAt: nowIso,
            });
          } else if (item.recordType === 'card_bill' && item.accountId) {
            const cardAcc = prev.accounts.find((a) => a.id === item.accountId);
            const fallbackDay = cardAcc?.paymentDay ?? 10;
            const now = new Date();
            const offset = now.getDate() <= fallbackDay ? 0 : 1;
            const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
            const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
            const safeDay = Math.min(fallbackDay, last);
            const defaultDue = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(safeDay).padStart(2, '0')}`;
            const dueDate = item.dueDate || defaultDue;
            const billingMonth = item.billingMonth || dueDate.slice(0, 7);

            const existingIdx = nextBills.findIndex(
              (b) =>
                b.accountId === item.accountId &&
                b.billingMonth === billingMonth &&
                b.status === 'scheduled',
            );
            if (existingIdx >= 0) {
              nextBills[existingIdx] = {
                ...nextBills[existingIdx],
                amount: cleanAmount,
                dueDate,
                recordedBy,
                source: item.source,
                note: item.note ?? 'スクリーンショットより更新',
                updatedAt: nowIso,
              };
            } else {
              nextBills.push({
                id: makeId('bill'),
                accountId: item.accountId,
                billingMonth,
                amount: cleanAmount,
                dueDate,
                status: 'scheduled',
                recordedBy,
                source: item.source,
                note: item.note ?? 'スクリーンショットより登録',
                updatedAt: nowIso,
              });
            }
          }
        }

        return {
          ...prev,
          snapshots: nextSnapshots,
          cardBills: nextBills,
          investments: nextInvestments,
          investmentSnapshots: nextInvSnapshots,
          utilityBills: nextUtilityBills,
          transactions: nextTransactions,
          deletedIds: nextDeletedIds,
        };
      });

      const hasEmail = items.some((i) => i.source === 'email');
      showToast(
        hasEmail
          ? `${items.length}件の請求メール明細を反映しました`
          : `${items.length}件の取込内容を反映しました`,
      );
    },
    [commitState, showToast],
  );

  const addFixedCost = useCallback(
    (input: Omit<FixedCostTemplate, 'id' | 'updatedAt'>) => {
      const nowIso = new Date().toISOString();
      const fc: FixedCostTemplate = {
        ...input,
        id: makeId('fc'),
        amount: Math.max(0, Math.round(input.amount)),
        updatedAt: nowIso,
      };
      commitState((prev) => ({
        ...prev,
        fixedCosts: [...prev.fixedCosts, fc],
      }));
      showToast('固定費テンプレートを追加しました');
    },
    [commitState, showToast],
  );

  const updateFixedCost = useCallback(
    (id: string, patch: Partial<FixedCostTemplate>) => {
      const nowIso = new Date().toISOString();
      commitState((prev) => ({
        ...prev,
        fixedCosts: prev.fixedCosts.map((fc) =>
          fc.id === id ? { ...fc, ...patch, updatedAt: nowIso } : fc,
        ),
      }));
    },
    [commitState],
  );

  const deleteFixedCost = useCallback(
    (id: string) => {
      const nowIso = new Date().toISOString();
      commitState((prev) => ({
        ...prev,
        fixedCosts: prev.fixedCosts.filter((fc) => fc.id !== id),
        deletedIds: { ...prev.deletedIds, [id]: nowIso },
      }));
      showToast('固定費を削除しました', 'info');
    },
    [commitState, showToast],
  );

  const applyMonthlyFixedCosts = useCallback(
    (month = getCurrentMonth()) => {
      const previewTxs = createFixedCostTransactions(
        stateRef.current.fixedCosts,
        stateRef.current.transactions,
        month,
        prefsRef.current.activeMember,
      );
      if (previewTxs.length === 0) {
        showToast('今月の固定費はすべて登録済みです', 'info');
        return;
      }
      commitState((prev) => {
        const newTxs = createFixedCostTransactions(
          prev.fixedCosts,
          prev.transactions,
          month,
          prefsRef.current.activeMember,
        );
        if (newTxs.length === 0) return prev;
        return {
          ...prev,
          transactions: [...prev.transactions, ...newTxs],
        };
      });
      showToast(`${previewTxs.length}件の固定費を今月の支出に登録しました`);
    },
    [commitState, showToast],
  );

  const addTransaction = useCallback(
    (input: {
      type: 'expense' | 'income';
      title: string;
      amount: number;
      date: string;
      categoryId: CategoryId;
      owner: Owner;
      accountId?: string;
    }) => {
      const nowIso = new Date().toISOString();
      const tx: Transaction = {
        id: makeId('tx'),
        ...input,
        amount: Math.max(0, Math.round(input.amount)),
        createdBy: prefsRef.current.activeMember,
        updatedAt: nowIso,
      };
      commitState((prev) => ({
        ...prev,
        transactions: [...prev.transactions, tx],
      }));
      showToast(input.type === 'income' ? '収入を記録しました' : '支出を記録しました');
    },
    [commitState, showToast],
  );

  const deleteTransaction = useCallback(
    (txId: string) => {
      const nowIso = new Date().toISOString();
      commitState((prev) => ({
        ...prev,
        transactions: prev.transactions.filter((t) => t.id !== txId),
        deletedIds: { ...prev.deletedIds, [txId]: nowIso },
      }));
      showToast('明細を削除しました', 'info');
    },
    [commitState, showToast],
  );

  const updateBudget = useCallback(
    (categoryId: CategoryId, limit: number) => {
      const nowIso = new Date().toISOString();
      const cleanLimit = Math.max(0, Math.round(limit));
      commitState((prev) => {
        const exists = prev.budgets.some((b) => b.categoryId === categoryId);
        const budgets = exists
          ? prev.budgets.map((b) =>
              b.categoryId === categoryId
                ? { ...b, limit: cleanLimit, updatedAt: nowIso }
                : b,
            )
          : [...prev.budgets, { categoryId, limit: cleanLimit, updatedAt: nowIso }];
        return { ...prev, budgets };
      });
      showToast('カテゴリ予算を更新しました');
    },
    [commitState, showToast],
  );

  const updateAccount = useCallback(
    (accountId: string, patch: Partial<Account>) => {
      const nowIso = new Date().toISOString();
      commitState((prev) => ({
        ...prev,
        accounts: prev.accounts.map((a) =>
          a.id === accountId ? { ...a, ...patch, updatedAt: nowIso } : a,
        ),
      }));
      showToast('口座設定を更新しました');
    },
    [commitState, showToast],
  );

  const addAccount = useCallback(
    (input: {
      name: string;
      shortName: string;
      subtitle: string;
      owner: Owner;
      type: 'bank' | 'credit_card';
      withdrawalAccountId?: string;
      paymentDay?: number;
    }) => {
      const nowIso = new Date().toISOString();
      const acc: Account = {
        id: makeId('acc'),
        name: input.name.trim(),
        shortName: input.shortName.trim() || input.name.trim().slice(0, 10),
        subtitle: input.subtitle.trim() || (input.type === 'bank' ? '銀行口座' : 'クレジットカード'),
        owner: input.owner,
        type: input.type,
        presetKey: 'other',
        color:
          input.owner === 'husband'
            ? '#1E6B7B'
            : input.owner === 'wife'
              ? '#C45D3E'
              : '#4A7C59',
        withdrawalAccountId: input.withdrawalAccountId,
        paymentDay: input.paymentDay,
        isActive: true,
        updatedAt: nowIso,
      };
      commitState((prev) => ({
        ...prev,
        accounts: [...prev.accounts, acc],
      }));
      showToast(`「${acc.name}」を追加しました`);
    },
    [commitState, showToast],
  );

  const addInvestment = useCallback(
    (input: {
      category: InvestmentCategory;
      name: string;
      ticker?: string;
      shares?: number;
      owner: Owner;
      broker?: string;
      currentValue: number;
      costBasis: number;
      monthlyContribution?: number;
      note?: string;
    }) => {
      const nowIso = new Date().toISOString();
      const recordedBy = prefsRef.current.activeMember;
      const cleanVal = Math.max(0, Math.round(input.currentValue));
      const cleanCost = Math.max(0, Math.round(input.costBasis));
      const cleanMonthly =
        typeof input.monthlyContribution === 'number' && input.monthlyContribution > 0
          ? Math.round(input.monthlyContribution)
          : undefined;
      const defaultBroker =
        input.category === 'ideco' ? 'SBIベネフィット（iDeCo）' : 'SBI証券';

      const inv: InvestmentAsset = {
        id: makeId('inv'),
        category: input.category,
        name: input.name.trim(),
        ticker: input.ticker?.trim() || undefined,
        shares: typeof input.shares === 'number' && input.shares > 0 ? input.shares : undefined,
        owner: input.owner,
        broker: input.broker?.trim() || defaultBroker,
        currentValue: cleanVal,
        costBasis: cleanCost,
        monthlyContribution: cleanMonthly,
        isActive: true,
        note: input.note?.trim() || undefined,
        updatedAt: nowIso,
      };
      const snap: InvestmentSnapshot = {
        id: makeId('isnap'),
        investmentId: inv.id,
        value: cleanVal,
        costBasis: cleanCost,
        recordedAt: nowIso,
        recordedBy,
        source: 'manual',
        note: '銘柄を登録',
        updatedAt: nowIso,
      };
      commitState((prev) => ({
        ...prev,
        investments: [...(prev.investments ?? []), inv],
        investmentSnapshots: [...(prev.investmentSnapshots ?? []), snap],
      }));
      showToast(`「${inv.name}」を追加しました`);
    },
    [commitState, showToast],
  );

  const updateInvestment = useCallback(
    (investmentId: string, patch: Partial<InvestmentAsset>) => {
      const nowIso = new Date().toISOString();
      const recordedBy = prefsRef.current.activeMember;
      commitState((prev) => {
        const currentList = prev.investments ?? [];
        const existing = currentList.find((inv) => inv.id === investmentId);
        if (!existing) return prev;

        const nextVal =
          typeof patch.currentValue === 'number'
            ? Math.max(0, Math.round(patch.currentValue))
            : existing.currentValue;
        const nextCost =
          typeof patch.costBasis === 'number'
            ? Math.max(0, Math.round(patch.costBasis))
            : existing.costBasis;

        const nextInvestments = currentList.map((inv) =>
          inv.id === investmentId
            ? {
                ...inv,
                ...patch,
                currentValue: nextVal,
                costBasis: nextCost,
                updatedAt: nowIso,
              }
            : inv,
        );

        const nextInvSnapshots = [...(prev.investmentSnapshots ?? [])];
        if (typeof patch.currentValue === 'number') {
          nextInvSnapshots.push({
            id: makeId('isnap'),
            investmentId,
            value: nextVal,
            costBasis: nextCost,
            recordedAt: nowIso,
            recordedBy,
            source: 'manual',
            note: '評価額を手入力更新',
            updatedAt: nowIso,
          });
        }

        return {
          ...prev,
          investments: nextInvestments,
          investmentSnapshots: nextInvSnapshots,
        };
      });
      showToast('証券資産を更新しました');
    },
    [commitState, showToast],
  );

  const deleteInvestment = useCallback(
    (investmentId: string) => {
      const nowIso = new Date().toISOString();
      commitState((prev) => {
        const tombstones: Record<string, string> = {
          ...(prev.deletedIds ?? {}),
          [investmentId]: nowIso,
        };
        for (const s of prev.investmentSnapshots ?? []) {
          if (s.investmentId === investmentId) {
            tombstones[s.id] = nowIso;
          }
        }
        return {
          ...prev,
          investments: (prev.investments ?? []).filter((inv) => inv.id !== investmentId),
          investmentSnapshots: (prev.investmentSnapshots ?? []).filter(
            (s) => s.investmentId !== investmentId,
          ),
          deletedIds: tombstones,
        };
      });
      showToast('証券資産を削除しました', 'info');
    },
    [commitState, showToast],
  );

  const updateCoupleNames = useCallback(
    (husband: string, wife: string) => {
      commitState((prev) => ({
        ...prev,
        coupleNames: {
          husband: husband.trim() || '私',
          wife: wife.trim() || '妻',
        },
      }));
      showToast('表示名を保存しました');
    },
    [commitState, showToast],
  );

  const upsertUtilityBill = useCallback(
    (input: UpsertUtilityBillInput) => {
      const nowIso = new Date().toISOString();
      const recordedBy = prefsRef.current.activeMember;
      commitState((prev) => {
        const res = upsertUtilityBillIntoLists(
          prev.utilityBills ?? [],
          prev.transactions,
          input,
          recordedBy,
          nowIso,
        );
        const nextDeletedIds: Record<string, string> = { ...(prev.deletedIds ?? {}) };
        delete nextDeletedIds[res.billId];
        delete nextDeletedIds[`tx-${res.billId}`];
        return {
          ...prev,
          utilityBills: res.utilityBills,
          transactions: res.transactions,
          deletedIds: nextDeletedIds,
        };
      });
      showToast(`${UTILITY_META[input.kind].shortLabel}の請求を登録しました`);
    },
    [commitState, showToast],
  );

  const markUtilityBillPaid = useCallback(
    (billId: string) => {
      const nowIso = new Date().toISOString();
      commitState((prev) => ({
        ...prev,
        utilityBills: (prev.utilityBills ?? []).map((b) =>
          b.id === billId ? { ...b, status: 'paid', updatedAt: nowIso } : b,
        ),
      }));
      showToast('支払済みに更新しました');
    },
    [commitState, showToast],
  );

  const deleteUtilityBill = useCallback(
    (billId: string) => {
      const nowIso = new Date().toISOString();
      commitState((prev) => {
        const tombstones: Record<string, string> = {
          ...(prev.deletedIds ?? {}),
          [billId]: nowIso,
        };
        for (const tx of prev.transactions) {
          if (tx.utilityBillId === billId || tx.id === `tx-${billId}`) {
            tombstones[tx.id] = nowIso;
          }
        }
        return {
          ...prev,
          utilityBills: (prev.utilityBills ?? []).filter((b) => b.id !== billId),
          transactions: prev.transactions.filter(
            (t) => t.utilityBillId !== billId && t.id !== `tx-${billId}`,
          ),
          deletedIds: tombstones,
        };
      });
      showToast('光熱費の記録を削除しました', 'info');
    },
    [commitState, showToast],
  );

  const resetToDemo = useCallback(() => {
    const demo = createDemoHouseholdState();
    commitState(() => demo);
    showToast('サンプルデータに戻しました', 'info');
  }, [commitState, showToast]);

  const resetToBlank = useCallback(() => {
    const nowIso = new Date().toISOString();
    commitState((prev) => {
      const blank = createBlankHouseholdState();
      const tombstones: Record<string, string> = { ...(prev.deletedIds ?? {}) };
      for (const s of prev.snapshots) tombstones[s.id] = nowIso;
      for (const b of prev.cardBills) tombstones[b.id] = nowIso;
      for (const f of prev.fixedCosts) tombstones[f.id] = nowIso;
      for (const t of prev.transactions) tombstones[t.id] = nowIso;
      for (const inv of prev.investments ?? []) tombstones[inv.id] = nowIso;
      for (const isnap of prev.investmentSnapshots ?? []) tombstones[isnap.id] = nowIso;
      for (const ub of prev.utilityBills ?? []) tombstones[ub.id] = nowIso;
      return { ...blank, deletedIds: tombstones };
    });
    showToast('残高・明細をクリアして新しく開始しました', 'info');
  }, [commitState, showToast]);

  const importJsonState = useCallback(
    (jsonText: string) => {
      const parsed = parseImportedHouseholdJson(jsonText);
      commitState(() => parsed);
      showToast('バックアップデータを復元しました');
    },
    [commitState, showToast],
  );

  return {
    state,
    prefs,
    syncStatus,
    syncError,
    toast,
    dismissToast: () => setToast(null),
    setActiveMember,
    setGeminiApiKey,
    createSyncRoom,
    joinSyncRoom,
    disconnectSync,
    pullAndMergeNow,
    pushNow: () => pushLatestToCloud(stateRef.current),
    recordBalanceSnapshot,
    deleteSnapshot,
    upsertCardBill,
    markCardBillPaid,
    deleteCardBill,
    applyBatchScreenshotResults,
    upsertUtilityBill,
    markUtilityBillPaid,
    deleteUtilityBill,
    addFixedCost,
    updateFixedCost,
    deleteFixedCost,
    applyMonthlyFixedCosts,
    addTransaction,
    deleteTransaction,
    updateBudget,
    updateAccount,
    addAccount,
    addInvestment,
    updateInvestment,
    deleteInvestment,
    updateCoupleNames,
    resetToDemo,
    resetToBlank,
    importJsonState,
    showToast,
  };
}
