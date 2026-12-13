import { EXPENSE_CATEGORIES } from '../data/presets';
import {
  Account,
  BalanceSnapshot,
  BankSafetySummary,
  BillingFrequency,
  CardBill,
  CategoryId,
  FixedCostTemplate,
  InvestmentAsset,
  InvestmentSnapshot,
  MonthlyBudget,
  MonthlySummary,
  MemberRole,
  Transaction,
  UtilityBill,
  UtilityKind,
  WithdrawalSafetyItem,
} from '../types/kakeibo';

export const WARNING_BUFFER_YEN = 30000;

export function formatYen(amount: number, opts?: { showSign?: boolean }): string {
  const rounded = Math.round(amount);
  const absFormatted = Math.abs(rounded).toLocaleString('ja-JP');
  if (rounded < 0) return `-¥${absFormatted}`;
  if (opts?.showSign && rounded > 0) return `+¥${absFormatted}`;
  return `¥${absFormatted}`;
}

export function getTodayISO(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getCurrentMonth(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function shiftMonth(month: string, delta: number): string {
  const [yStr, mStr] = month.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function formatMonthJP(month: string): string {
  const [y, m] = month.split('-');
  return `${y}年${Number(m)}月`;
}

export function formatShortDateJP(ymd: string): string {
  if (!ymd) return '';
  const parts = ymd.split('-');
  if (parts.length !== 3) return ymd;
  return `${Number(parts[1])}/${Number(parts[2])}`;
}

export function formatRelativeTimeJP(iso: string | null, now = new Date()): string {
  if (!iso) return '未記録';
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return '未記録';
  const diffMs = now.getTime() - ts;
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return 'たった今';
  if (diffMin < 60) return `${diffMin}分前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}時間前`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}日前`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export interface LatestBalanceInfo {
  accountId: string;
  balance: number;
  previousBalance: number | null;
  delta: number | null;
  lastUpdatedAt: string | null;
  latestSnapshot: BalanceSnapshot | null;
}

export function getAccountSnapshotsSorted(
  snapshots: BalanceSnapshot[],
  accountId: string,
): BalanceSnapshot[] {
  return snapshots
    .filter((s) => s.accountId === accountId)
    .sort((a, b) => new Date(b.recordedAt).getTime() - new Date(a.recordedAt).getTime());
}

export function getLatestBalances(
  accounts: Account[],
  snapshots: BalanceSnapshot[],
): Record<string, LatestBalanceInfo> {
  const result: Record<string, LatestBalanceInfo> = {};
  for (const acc of accounts) {
    if (acc.type !== 'bank') continue;
    const sorted = getAccountSnapshotsSorted(snapshots, acc.id);
    const latest = sorted[0] ?? null;
    const prev = sorted[1] ?? null;
    result[acc.id] = {
      accountId: acc.id,
      balance: latest ? latest.balance : 0,
      previousBalance: prev ? prev.balance : null,
      delta: latest && prev ? latest.balance - prev.balance : null,
      lastUpdatedAt: latest ? latest.recordedAt : null,
      latestSnapshot: latest,
    };
  }
  return result;
}

function makeFixedCostDueDate(referenceDateISO: string, dayOfMonth: number): string {
  const [yStr, mStr] = referenceDateISO.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const lastDay = new Date(y, m, 0).getDate();
  const safeDay = Math.min(Math.max(dayOfMonth, 1), lastDay);
  return `${y}-${String(m).padStart(2, '0')}-${String(safeDay).padStart(2, '0')}`;
}

export function isFixedCostActiveInMonth(fc: FixedCostTemplate, month: string): boolean {
  if (fc.frequency !== 'bimonthly') return true;
  const monthNum = Number(month.split('-')[1] ?? '0');
  if (!Number.isFinite(monthNum) || monthNum <= 0) return true;
  if (fc.bimonthlyParity === 'odd') return monthNum % 2 === 1;
  return monthNum % 2 === 0;
}

/**
 * Evaluates withdrawal safety for every active bank account.
 * Includes:
 * 1) Scheduled credit card bills whose card links to this bank via `withdrawalAccountId`.
 * 2) Active direct-debit fixed costs whose `accountId === bank.id` and `dayOfMonth >= referenceDay` (respecting monthly/bimonthly).
 * 3) Scheduled direct-debit utility bills whose `accountId === bank.id` (never credit cards or postal payment slips).
 * Fixed costs / utilities paid via credit card are NEVER double-counted here.
 */
export function calculateWithdrawalSafety(
  accounts: Account[],
  snapshots: BalanceSnapshot[],
  cardBills: CardBill[],
  fixedCosts: FixedCostTemplate[],
  referenceDateISO = getTodayISO(),
  utilityBills: UtilityBill[] = [],
): BankSafetySummary[] {
  const latestMap = getLatestBalances(accounts, snapshots);
  const bankAccounts = accounts.filter((a) => a.type === 'bank' && a.isActive);
  const cardById = new Map(
    accounts.filter((a) => a.type === 'credit_card' && a.isActive).map((a) => [a.id, a]),
  );

  const refDay = Number(referenceDateISO.split('-')[2] ?? '1');
  const refMonth = referenceDateISO.slice(0, 7);

  const summaries: BankSafetySummary[] = bankAccounts.map((bank) => {
    const info = latestMap[bank.id];
    const currentBalance = info ? info.balance : 0;
    const lastUpdatedAt = info ? info.lastUpdatedAt : null;

    const items: WithdrawalSafetyItem[] = [];
    let scheduledCardTotal = 0;
    let scheduledDirectFixedTotal = 0;

    // 1. Scheduled credit card bills linked to this bank
    for (const bill of cardBills) {
      if (bill.status !== 'scheduled') continue;
      const card = cardById.get(bill.accountId);
      if (!card || card.withdrawalAccountId !== bank.id) continue;
      scheduledCardTotal += bill.amount;
      items.push({
        id: bill.id,
        kind: 'card_bill',
        title: card.shortName || card.name,
        amount: bill.amount,
        dueDate: bill.dueDate,
        sourceAccountId: card.id,
      });
    }

    // 2. Direct-bank fixed costs remaining in reference month (excluding credit-card ones)
    for (const fc of fixedCosts) {
      if (!fc.isActive) continue;
      if (fc.accountId !== bank.id) continue; // Only direct debits from this bank
      if (!isFixedCostActiveInMonth(fc, refMonth)) continue;
      if (fc.dayOfMonth < refDay) continue;
      const dueDate = makeFixedCostDueDate(referenceDateISO, fc.dayOfMonth);
      if (!dueDate.startsWith(refMonth)) continue;
      scheduledDirectFixedTotal += fc.amount;
      items.push({
        id: fc.id,
        kind: 'fixed_cost',
        title: fc.title,
        amount: fc.amount,
        dueDate,
        sourceAccountId: bank.id,
      });
    }

    // 3. Direct-bank scheduled utility bills (strictly active bank accounts only)
    for (const ub of utilityBills) {
      if (ub.status !== 'scheduled') continue;
      if (!ub.accountId || ub.accountId !== bank.id) continue;
      scheduledDirectFixedTotal += ub.amount;
      items.push({
        id: ub.id,
        kind: 'utility_bill',
        title: ub.providerName,
        amount: ub.amount,
        dueDate: ub.dueDate || `${ub.billingMonth}-27`,
        sourceAccountId: bank.id,
      });
    }

    items.sort((a, b) => a.dueDate.localeCompare(b.dueDate));

    const totalRequired = scheduledCardTotal + scheduledDirectFixedTotal;
    const projectedAfterCards = currentBalance - scheduledCardTotal;
    const projectedAfterAll = currentBalance - totalRequired;
    const shortfallAmount = Math.max(0, totalRequired - currentBalance);

    let status: BankSafetySummary['status'] = 'idle';
    if (totalRequired > 0) {
      if (projectedAfterAll < 0) {
        status = 'danger';
      } else if (projectedAfterAll < WARNING_BUFFER_YEN) {
        status = 'warning';
      } else {
        status = 'safe';
      }
    }

    return {
      bankAccount: bank,
      currentBalance,
      lastUpdatedAt,
      scheduledCardTotal,
      scheduledDirectFixedTotal,
      totalRequired,
      projectedAfterCards,
      projectedAfterAll,
      shortfallAmount,
      status,
      items,
    };
  });

  const priority = { danger: 0, warning: 1, safe: 2, idle: 3 };
  return summaries.sort((a, b) => priority[a.status] - priority[b.status]);
}

export interface BalanceHistoryPoint {
  month: string;
  label: string;
  fullLabel: string;
  total: number;
  husbandTotal: number;
  wifeTotal: number;
  sharedTotal: number;
  [accountId: string]: number | string;
}

/**
 * Builds monthly balance series over the past `monthsCount` months using carry-forward
 * of the latest known snapshot on or before the end of each month.
 */
export function buildBalanceHistorySeries(
  accounts: Account[],
  snapshots: BalanceSnapshot[],
  monthsCount = 6,
  now = new Date(),
): BalanceHistoryPoint[] {
  const activeBanks = accounts.filter((a) => a.type === 'bank' && a.isActive);
  const sortedByAccount = new Map<string, BalanceSnapshot[]>();
  for (const bank of activeBanks) {
    sortedByAccount.set(
      bank.id,
      snapshots
        .filter((s) => s.accountId === bank.id)
        .sort((a, b) => new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime()),
    );
  }

  const points: BalanceHistoryPoint[] = [];
  for (let i = monthsCount - 1; i >= 0; i--) {
    const monthStart = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const monthEnd = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 0, 23, 59, 59, 999);
    const monthKey = `${monthStart.getFullYear()}-${String(monthStart.getMonth() + 1).padStart(2, '0')}`;
    const mNum = monthStart.getMonth() + 1;
    const isFirstPoint = i === monthsCount - 1;
    const label =
      monthsCount > 6 && (mNum === 1 || isFirstPoint)
        ? `${String(monthStart.getFullYear()).slice(2)}/${mNum}月`
        : `${mNum}月`;
    const fullLabel = `${monthStart.getFullYear()}年${mNum}月`;

    let total = 0;
    let husbandTotal = 0;
    let wifeTotal = 0;
    let sharedTotal = 0;
    const perAccount: Record<string, number> = {};

    for (const bank of activeBanks) {
      const list = sortedByAccount.get(bank.id) ?? [];
      let bal = 0;
      for (const snap of list) {
        if (new Date(snap.recordedAt).getTime() <= monthEnd.getTime()) {
          bal = snap.balance;
        }
      }
      perAccount[bank.id] = bal;
      if (!bank.excludeFromTotal) {
        total += bal;
        if (bank.owner === 'husband') husbandTotal += bal;
        else if (bank.owner === 'wife') wifeTotal += bal;
        else sharedTotal += bal;
      }
    }

    points.push({
      month: monthKey,
      label,
      fullLabel,
      total,
      husbandTotal,
      wifeTotal,
      sharedTotal,
      ...perAccount,
    });
  }

  return points;
}

export function formatPercentSigned(pct: number | null): string {
  if (pct === null || !Number.isFinite(pct)) return '—';
  const rounded = Math.round(pct * 10) / 10;
  if (rounded > 0) return `+${rounded.toFixed(1)}%`;
  if (rounded < 0) return `${rounded.toFixed(1)}%`;
  return '0.0%';
}

function getTargetAccountIds(accounts: Account[], target: string): Set<string> {
  const activeBanks = accounts.filter(
    (a) => a.type === 'bank' && a.isActive && !a.excludeFromTotal,
  );
  if (target === 'total') return new Set(activeBanks.map((a) => a.id));
  if (target === 'husband') {
    return new Set(activeBanks.filter((a) => a.owner === 'husband').map((a) => a.id));
  }
  if (target === 'wife') {
    return new Set(activeBanks.filter((a) => a.owner === 'wife').map((a) => a.id));
  }
  if (target === 'shared') {
    return new Set(activeBanks.filter((a) => a.owner === 'shared').map((a) => a.id));
  }
  return new Set([target]);
}

function getEarliestSnapshotTs(snapshots: BalanceSnapshot[], accountIds: Set<string>): number | null {
  let minTs: number | null = null;
  for (const s of snapshots) {
    if (!accountIds.has(s.accountId)) continue;
    const t = new Date(s.recordedAt).getTime();
    if (!Number.isNaN(t) && (minTs === null || t < minTs)) {
      minTs = t;
    }
  }
  return minTs;
}

function getEarliestInvestmentTs(
  snapshots: InvestmentSnapshot[],
  investmentIds: Set<string>,
): number | null {
  let minTs: number | null = null;
  for (const s of snapshots) {
    if (!investmentIds.has(s.investmentId)) continue;
    const t = new Date(s.recordedAt).getTime();
    if (!Number.isNaN(t) && (minTs === null || t < minTs)) {
      minTs = t;
    }
  }
  return minTs;
}

function getMonthEndTs(monthKey: string): number {
  const [yStr, mStr] = monthKey.split('-');
  return new Date(Number(yStr), Number(mStr), 0, 23, 59, 59, 999).getTime();
}

function readTargetValueFromPoint(point: BalanceHistoryPoint, target: string): number {
  if (target === 'total') return point.total;
  if (target === 'husband') return point.husbandTotal;
  if (target === 'wife') return point.wifeTotal;
  if (target === 'shared') return point.sharedTotal;
  return Number(point[target] ?? 0);
}

export interface YoYComparisonPoint {
  month: string;
  label: string;
  fullLabel: string;
  currentYear: number;
  previousYear: number | null;
  diff: number | null;
  diffPct: number | null;
}

export function buildYoYComparisonSeries(
  accounts: Account[],
  snapshots: BalanceSnapshot[],
  monthsCount = 12,
  target = 'total',
  now = new Date(),
): YoYComparisonPoint[] {
  const fullSeries = buildBalanceHistorySeries(accounts, snapshots, monthsCount + 12, now);
  const targetAccountIds = getTargetAccountIds(accounts, target);
  const earliestTs = getEarliestSnapshotTs(snapshots, targetAccountIds);

  const result: YoYComparisonPoint[] = [];
  for (let k = 0; k < monthsCount; k++) {
    const prev = fullSeries[k];
    const curr = fullSeries[k + 12];
    const currentYear = readTargetValueFromPoint(curr, target);
    const hasPrevData = earliestTs !== null && earliestTs <= getMonthEndTs(prev.month);
    const previousYear = hasPrevData ? readTargetValueFromPoint(prev, target) : null;
    const diff = previousYear !== null ? currentYear - previousYear : null;
    const diffPct =
      previousYear !== null && previousYear > 0 && diff !== null
        ? Math.round((diff / previousYear) * 1000) / 10
        : null;

    result.push({
      month: curr.month,
      label: curr.label,
      fullLabel: curr.fullLabel,
      currentYear,
      previousYear,
      diff,
      diffPct,
    });
  }

  return result;
}

export interface AccountYoYSummary {
  account: Account;
  currentBalance: number;
  lastYearBalance: number | null;
  diff: number | null;
  diffPct: number | null;
}

export interface YoYOverview {
  currentTotal: number;
  lastYearTotal: number | null;
  diff: number | null;
  diffPct: number | null;
  husband: {
    current: number;
    lastYear: number | null;
    diff: number | null;
    diffPct: number | null;
  };
  wife: {
    current: number;
    lastYear: number | null;
    diff: number | null;
    diffPct: number | null;
  };
  accounts: AccountYoYSummary[];
}

export function calculateYoYOverview(
  accounts: Account[],
  snapshots: BalanceSnapshot[],
  now = new Date(),
): YoYOverview {
  const series = buildBalanceHistorySeries(accounts, snapshots, 13, now);
  const lastYearPt = series[0];
  const currentPt = series[12];
  const lastYearEndTs = getMonthEndTs(lastYearPt.month);
  const activeBanks = accounts.filter(
    (a) => a.type === 'bank' && a.isActive && !a.excludeFromTotal,
  );

  const computeOwnerYoY = (owner: 'husband' | 'wife', current: number, lastYearVal: number) => {
    const ids = new Set(activeBanks.filter((a) => a.owner === owner).map((a) => a.id));
    const earliest = getEarliestSnapshotTs(snapshots, ids);
    const hasLastYear = earliest !== null && earliest <= lastYearEndTs;
    const lastYear = hasLastYear ? lastYearVal : null;
    const diff = lastYear !== null ? current - lastYear : null;
    const diffPct =
      lastYear !== null && lastYear > 0 && diff !== null
        ? Math.round((diff / lastYear) * 1000) / 10
        : null;
    return { current, lastYear, diff, diffPct };
  };

  const allBankIds = new Set(activeBanks.map((a) => a.id));
  const earliestAll = getEarliestSnapshotTs(snapshots, allBankIds);
  const hasLastYearTotal = earliestAll !== null && earliestAll <= lastYearEndTs;
  const lastYearTotal = hasLastYearTotal ? lastYearPt.total : null;
  const diff = lastYearTotal !== null ? currentPt.total - lastYearTotal : null;
  const diffPct =
    lastYearTotal !== null && lastYearTotal > 0 && diff !== null
      ? Math.round((diff / lastYearTotal) * 1000) / 10
      : null;

  const accountSummaries: AccountYoYSummary[] = activeBanks.map((account) => {
    const currentBalance = Number(currentPt[account.id] ?? 0);
    const earliestAcc = getEarliestSnapshotTs(snapshots, new Set([account.id]));
    const hasAccLastYear = earliestAcc !== null && earliestAcc <= lastYearEndTs;
    const lastYearBalance = hasAccLastYear ? Number(lastYearPt[account.id] ?? 0) : null;
    const accDiff = lastYearBalance !== null ? currentBalance - lastYearBalance : null;
    const accDiffPct =
      lastYearBalance !== null && lastYearBalance > 0 && accDiff !== null
        ? Math.round((accDiff / lastYearBalance) * 1000) / 10
        : null;
    return {
      account,
      currentBalance,
      lastYearBalance,
      diff: accDiff,
      diffPct: accDiffPct,
    };
  });

  return {
    currentTotal: currentPt.total,
    lastYearTotal,
    diff,
    diffPct,
    husband: computeOwnerYoY('husband', currentPt.husbandTotal, lastYearPt.husbandTotal),
    wife: computeOwnerYoY('wife', currentPt.wifeTotal, lastYearPt.wifeTotal),
    accounts: accountSummaries,
  };
}

export interface InvestmentCategorySummary {
  count: number;
  value: number;
  costBasis: number;
  gain: number;
  gainPct: number | null;
  monthlyContribution: number;
}

export interface InvestmentOverview {
  totalValue: number;
  totalCostBasis: number;
  totalGain: number;
  totalGainPct: number | null;
  monthlyContributionTotal: number;
  byCategory: {
    stock: InvestmentCategorySummary;
    nisa: InvestmentCategorySummary;
    ideco: InvestmentCategorySummary;
  };
}

export function calculateInvestmentOverview(investments: InvestmentAsset[]): InvestmentOverview {
  const active = investments.filter((inv) => inv.isActive);

  const summarize = (list: InvestmentAsset[]): InvestmentCategorySummary => {
    let value = 0;
    let costBasis = 0;
    let monthlyContribution = 0;
    for (const inv of list) {
      value += inv.currentValue;
      costBasis += inv.costBasis;
      monthlyContribution += inv.monthlyContribution ?? 0;
    }
    const gain = value - costBasis;
    const gainPct = costBasis > 0 ? Math.round((gain / costBasis) * 1000) / 10 : null;
    return {
      count: list.length,
      value,
      costBasis,
      gain,
      gainPct,
      monthlyContribution,
    };
  };

  const stock = summarize(active.filter((i) => i.category === 'stock'));
  const nisa = summarize(active.filter((i) => i.category === 'nisa'));
  const ideco = summarize(active.filter((i) => i.category === 'ideco'));
  const all = summarize(active);

  return {
    totalValue: all.value,
    totalCostBasis: all.costBasis,
    totalGain: all.gain,
    totalGainPct: all.gainPct,
    monthlyContributionTotal: all.monthlyContribution,
    byCategory: { stock, nisa, ideco },
  };
}

export interface InvestmentHistoryPoint {
  month: string;
  label: string;
  fullLabel: string;
  total: number;
  stockTotal: number;
  nisaTotal: number;
  idecoTotal: number;
}

export function buildInvestmentHistorySeries(
  investments: InvestmentAsset[],
  investmentSnapshots: InvestmentSnapshot[],
  monthsCount = 12,
  now = new Date(),
): InvestmentHistoryPoint[] {
  const active = investments.filter((inv) => inv.isActive);
  const byInv = new Map<string, InvestmentSnapshot[]>();
  for (const inv of active) {
    byInv.set(
      inv.id,
      investmentSnapshots
        .filter((s) => s.investmentId === inv.id)
        .sort((a, b) => new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime()),
    );
  }

  const points: InvestmentHistoryPoint[] = [];
  for (let i = monthsCount - 1; i >= 0; i--) {
    const monthStart = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const monthEnd = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 0, 23, 59, 59, 999);
    const monthKey = `${monthStart.getFullYear()}-${String(monthStart.getMonth() + 1).padStart(2, '0')}`;
    const mNum = monthStart.getMonth() + 1;
    const isFirstPoint = i === monthsCount - 1;
    const label =
      monthsCount > 6 && (mNum === 1 || isFirstPoint)
        ? `${String(monthStart.getFullYear()).slice(2)}/${mNum}月`
        : `${mNum}月`;
    const fullLabel = `${monthStart.getFullYear()}年${mNum}月`;

    let total = 0;
    let stockTotal = 0;
    let nisaTotal = 0;
    let idecoTotal = 0;

    for (const inv of active) {
      const list = byInv.get(inv.id) ?? [];
      let val = 0;
      if (list.length === 0) {
        val = i === 0 ? inv.currentValue : 0;
      } else {
        for (const snap of list) {
          if (new Date(snap.recordedAt).getTime() <= monthEnd.getTime()) {
            val = snap.value;
          }
        }
      }
      total += val;
      if (inv.category === 'stock') stockTotal += val;
      else if (inv.category === 'nisa') nisaTotal += val;
      else idecoTotal += val;
    }

    points.push({
      month: monthKey,
      label,
      fullLabel,
      total,
      stockTotal,
      nisaTotal,
      idecoTotal,
    });
  }

  return points;
}

export interface CombinedAssetHistoryPoint {
  month: string;
  label: string;
  fullLabel: string;
  bankTotal: number;
  investmentTotal: number;
  grandTotal: number;
  stockTotal: number;
  nisaTotal: number;
  idecoTotal: number;
  husbandBankTotal: number;
  wifeBankTotal: number;
}

export function buildCombinedAssetHistorySeries(
  accounts: Account[],
  snapshots: BalanceSnapshot[],
  investments: InvestmentAsset[],
  investmentSnapshots: InvestmentSnapshot[],
  monthsCount = 12,
  now = new Date(),
): CombinedAssetHistoryPoint[] {
  const bankSeries = buildBalanceHistorySeries(accounts, snapshots, monthsCount, now);
  const invSeries = buildInvestmentHistorySeries(investments, investmentSnapshots, monthsCount, now);

  return bankSeries.map((b, idx) => {
    const inv = invSeries[idx];
    return {
      month: b.month,
      label: b.label,
      fullLabel: b.fullLabel,
      bankTotal: b.total,
      investmentTotal: inv.total,
      grandTotal: b.total + inv.total,
      stockTotal: inv.stockTotal,
      nisaTotal: inv.nisaTotal,
      idecoTotal: inv.idecoTotal,
      husbandBankTotal: b.husbandTotal,
      wifeBankTotal: b.wifeTotal,
    };
  });
}

export interface CombinedYoYOverview {
  grandTotal: {
    current: number;
    lastYear: number | null;
    diff: number | null;
    diffPct: number | null;
  };
  bankTotal: {
    current: number;
    lastYear: number | null;
    diff: number | null;
    diffPct: number | null;
  };
  investmentTotal: {
    current: number;
    lastYear: number | null;
    diff: number | null;
    diffPct: number | null;
  };
}

export function calculateCombinedYoYOverview(
  accounts: Account[],
  snapshots: BalanceSnapshot[],
  investments: InvestmentAsset[],
  investmentSnapshots: InvestmentSnapshot[],
  now = new Date(),
): CombinedYoYOverview {
  const combined = buildCombinedAssetHistorySeries(
    accounts,
    snapshots,
    investments,
    investmentSnapshots,
    13,
    now,
  );
  const lastYr = combined[0];
  const curr = combined[12];
  const lastYearEndTs = getMonthEndTs(lastYr.month);

  const activeBanks = accounts.filter(
    (a) => a.type === 'bank' && a.isActive && !a.excludeFromTotal,
  );
  const bankIds = new Set(activeBanks.map((a) => a.id));
  const earliestBank = getEarliestSnapshotTs(snapshots, bankIds);
  const hasBankLastYear = earliestBank !== null && earliestBank <= lastYearEndTs;

  const activeInvs = investments.filter((inv) => inv.isActive);
  const invIds = new Set(activeInvs.map((inv) => inv.id));
  const earliestInv = getEarliestInvestmentTs(investmentSnapshots, invIds);
  const hasInvLastYear = earliestInv !== null && earliestInv <= lastYearEndTs;

  const makeMetric = (current: number, lastYear: number | null) => {
    const diff = lastYear !== null ? current - lastYear : null;
    const diffPct =
      lastYear !== null && lastYear > 0 && diff !== null
        ? Math.round((diff / lastYear) * 1000) / 10
        : null;
    return { current, lastYear, diff, diffPct };
  };

  const bankLY = hasBankLastYear ? lastYr.bankTotal : null;
  const invLY = hasInvLastYear ? lastYr.investmentTotal : null;
  const hasGrandLY = hasBankLastYear || hasInvLastYear;
  const grandLY = hasGrandLY ? (bankLY ?? 0) + (invLY ?? 0) : null;

  return {
    grandTotal: makeMetric(curr.grandTotal, grandLY),
    bankTotal: makeMetric(curr.bankTotal, bankLY),
    investmentTotal: makeMetric(curr.investmentTotal, invLY),
  };
}

export function buildCombinedYoYComparisonSeries(
  accounts: Account[],
  snapshots: BalanceSnapshot[],
  investments: InvestmentAsset[],
  investmentSnapshots: InvestmentSnapshot[],
  monthsCount = 12,
  target = 'grand_total',
  now = new Date(),
): YoYComparisonPoint[] {
  if (
    target !== 'grand_total' &&
    target !== 'investment_total' &&
    target !== 'inv_stock' &&
    target !== 'inv_nisa' &&
    target !== 'inv_ideco'
  ) {
    return buildYoYComparisonSeries(accounts, snapshots, monthsCount, target, now);
  }

  const fullCombined = buildCombinedAssetHistorySeries(
    accounts,
    snapshots,
    investments,
    investmentSnapshots,
    monthsCount + 12,
    now,
  );

  const activeBanks = accounts.filter(
    (a) => a.type === 'bank' && a.isActive && !a.excludeFromTotal,
  );
  const activeInvs = investments.filter((inv) => inv.isActive);
  const earliestBank = getEarliestSnapshotTs(
    snapshots,
    new Set(activeBanks.map((a) => a.id)),
  );

  let invFilterIds: Set<string>;
  if (target === 'inv_stock') {
    invFilterIds = new Set(activeInvs.filter((i) => i.category === 'stock').map((i) => i.id));
  } else if (target === 'inv_nisa') {
    invFilterIds = new Set(activeInvs.filter((i) => i.category === 'nisa').map((i) => i.id));
  } else if (target === 'inv_ideco') {
    invFilterIds = new Set(activeInvs.filter((i) => i.category === 'ideco').map((i) => i.id));
  } else {
    invFilterIds = new Set(activeInvs.map((i) => i.id));
  }
  const earliestInv = getEarliestInvestmentTs(investmentSnapshots, invFilterIds);

  const readVal = (p: CombinedAssetHistoryPoint): number => {
    if (target === 'grand_total') return p.grandTotal;
    if (target === 'investment_total') return p.investmentTotal;
    if (target === 'inv_stock') return p.stockTotal;
    if (target === 'inv_nisa') return p.nisaTotal;
    return p.idecoTotal;
  };

  const result: YoYComparisonPoint[] = [];
  for (let k = 0; k < monthsCount; k++) {
    const prev = fullCombined[k];
    const curr = fullCombined[k + 12];
    const prevEndTs = getMonthEndTs(prev.month);
    const hasPrev =
      target === 'grand_total'
        ? (earliestBank !== null && earliestBank <= prevEndTs) ||
          (earliestInv !== null && earliestInv <= prevEndTs)
        : earliestInv !== null && earliestInv <= prevEndTs;

    const currentYear = readVal(curr);
    const previousYear = hasPrev ? readVal(prev) : null;
    const diff = previousYear !== null ? currentYear - previousYear : null;
    const diffPct =
      previousYear !== null && previousYear > 0 && diff !== null
        ? Math.round((diff / previousYear) * 1000) / 10
        : null;

    result.push({
      month: curr.month,
      label: curr.label,
      fullLabel: curr.fullLabel,
      currentYear,
      previousYear,
      diff,
      diffPct,
    });
  }

  return result;
}

export function calculateMonthlySummary(
  transactions: Transaction[],
  budgets: MonthlyBudget[],
  month: string,
): MonthlySummary {
  const monthTxs = transactions.filter((t) => t.date.startsWith(month));

  let incomeTotal = 0;
  let expenseTotal = 0;
  let husbandExpense = 0;
  let wifeExpense = 0;
  let sharedExpense = 0;

  const spentByCategory = new Map<CategoryId, number>();

  for (const tx of monthTxs) {
    if (tx.type === 'income') {
      incomeTotal += tx.amount;
    } else {
      expenseTotal += tx.amount;
      if (tx.owner === 'husband') husbandExpense += tx.amount;
      else if (tx.owner === 'wife') wifeExpense += tx.amount;
      else sharedExpense += tx.amount;
      spentByCategory.set(tx.categoryId, (spentByCategory.get(tx.categoryId) ?? 0) + tx.amount);
    }
  }

  const budgetMap = new Map(budgets.map((b) => [b.categoryId, b.limit]));

  const categories = EXPENSE_CATEGORIES.map((cat) => {
    const spent = spentByCategory.get(cat.id) ?? 0;
    const budget = budgetMap.get(cat.id) ?? 0;
    const percentage = budget > 0 ? Math.round((spent / budget) * 100) : spent > 0 ? 100 : 0;
    return {
      categoryId: cat.id,
      label: cat.label,
      color: cat.color,
      spent,
      budget,
      percentage,
      isOver: budget > 0 && spent > budget,
    };
  });

  return {
    month,
    incomeTotal,
    expenseTotal,
    netCashFlow: incomeTotal - expenseTotal,
    husbandExpense,
    wifeExpense,
    sharedExpense,
    categories,
  };
}

export function getPendingFixedCostsForMonth(
  fixedCosts: FixedCostTemplate[],
  transactions: Transaction[],
  month: string,
): FixedCostTemplate[] {
  const appliedIds = new Set(
    transactions
      .filter((t) => t.date.startsWith(month) && t.fixedCostId)
      .map((t) => t.fixedCostId as string),
  );
  return fixedCosts.filter(
    (fc) => fc.isActive && isFixedCostActiveInMonth(fc, month) && !appliedIds.has(fc.id),
  );
}

export function createFixedCostTransactions(
  fixedCosts: FixedCostTemplate[],
  existingTransactions: Transaction[],
  month: string,
  createdBy: MemberRole,
  now = new Date(),
): Transaction[] {
  const pending = getPendingFixedCostsForMonth(fixedCosts, existingTransactions, month);
  const [yStr, mStr] = month.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const lastDay = new Date(y, m, 0).getDate();
  const ts = now.toISOString();

  return pending.map((fc) => {
    const safeDay = Math.min(Math.max(fc.dayOfMonth, 1), lastDay);
    const date = `${month}-${String(safeDay).padStart(2, '0')}`;
    return {
      id: `tx-fc-${fc.id}-${month}`,
      type: 'expense',
      title: fc.title,
      amount: fc.amount,
      date,
      categoryId: fc.categoryId,
      owner: fc.owner,
      accountId: fc.accountId,
      fixedCostId: fc.id,
      createdBy,
      updatedAt: ts,
    };
  });
}

export function calculateMonthlyAssetChange(
  accounts: Account[],
  snapshots: BalanceSnapshot[],
  now = new Date(),
): {
  currentTotal: number;
  previousMonthTotal: number | null;
  change: number | null;
  husbandTotal: number;
  wifeTotal: number;
  sharedTotal: number;
} {
  const series = buildBalanceHistorySeries(accounts, snapshots, 2, now);
  const prev = series[0];
  const curr = series[1];
  const hasAnySnapshot = snapshots.length > 0;
  return {
    currentTotal: curr.total,
    previousMonthTotal: hasAnySnapshot ? prev.total : null,
    change: hasAnySnapshot ? curr.total - prev.total : null,
    husbandTotal: curr.husbandTotal,
    wifeTotal: curr.wifeTotal,
    sharedTotal: curr.sharedTotal,
  };
}

export const UTILITY_META: Record<
  UtilityKind,
  {
    label: string;
    shortLabel: string;
    defaultProvider: string;
    defaultCoveredMonths: 1 | 2;
    usageUnit: 'kWh' | 'm3';
    color: string;
  }
> = {
  electricity: {
    label: '電気（東北電力）',
    shortLabel: '電気',
    defaultProvider: '東北電力',
    defaultCoveredMonths: 1,
    usageUnit: 'kWh',
    color: '#D9822B',
  },
  gas: {
    label: 'ガス',
    shortLabel: 'ガス',
    defaultProvider: 'ガス',
    defaultCoveredMonths: 1,
    usageUnit: 'm3',
    color: '#C45B4D',
  },
  water: {
    label: '水道（2ヶ月ごと）',
    shortLabel: '水道',
    defaultProvider: '水道局',
    defaultCoveredMonths: 2,
    usageUnit: 'm3',
    color: '#2E7D9B',
  },
};

export interface UtilityKindSummary {
  kind: UtilityKind;
  label: string;
  shortLabel: string;
  defaultCycle: BillingFrequency;
  latestBill: UtilityBill | null;
  monthlyEquivalent: number;
  previousBill: UtilityBill | null;
  lastYearBill: UtilityBill | null;
  yoyDiff: number | null;
  needsCheck: boolean;
  statusMessage: string;
  nextExpectedMonth: string | null;
}

export function calculateUtilitySummaries(
  utilityBills: UtilityBill[],
  now = new Date(),
): UtilityKindSummary[] {
  const currentMonth = getCurrentMonth(now);
  const [currY, currM] = currentMonth.split('-').map(Number);

  const kinds: UtilityKind[] = ['electricity', 'gas', 'water'];
  return kinds.map((kind) => {
    const meta = UTILITY_META[kind];
    const sorted = utilityBills
      .filter((b) => b.kind === kind)
      .sort(
        (a, b) =>
          b.billingMonth.localeCompare(a.billingMonth) ||
          b.updatedAt.localeCompare(a.updatedAt),
      );

    const latestBill = sorted[0] ?? null;
    const previousBill = sorted[1] ?? null;
    const monthlyEquivalent = latestBill
      ? Math.round(latestBill.amount / (latestBill.coveredMonths || 1))
      : 0;
    const lastYearMonth = latestBill ? shiftMonth(latestBill.billingMonth, -12) : null;
    const lastYearBill = lastYearMonth
      ? sorted.find((b) => b.billingMonth === lastYearMonth) ?? null
      : null;
    const yoyDiff =
      latestBill && lastYearBill ? latestBill.amount - lastYearBill.amount : null;

    const step = kind === 'water' ? latestBill?.coveredMonths || 2 : 1;

    if (!latestBill) {
      return {
        kind,
        label: meta.label,
        shortLabel: meta.shortLabel,
        defaultCycle: kind === 'water' ? 'bimonthly' : 'monthly',
        latestBill: null,
        monthlyEquivalent: 0,
        previousBill: null,
        lastYearBill: null,
        yoyDiff: null,
        needsCheck: true,
        statusMessage:
          kind === 'electricity'
            ? '未登録（メール自動 / スクショ対応）'
            : '未登録（検針票・郵便を撮影）',
        nextExpectedMonth: currentMonth,
      };
    }

    const [billY, billM] = latestBill.billingMonth.split('-').map(Number);
    const monthsSinceLatest = (currY - billY) * 12 + (currM - billM);
    const needsCheck = monthsSinceLatest >= step;
    const nextExpectedMonth = shiftMonth(latestBill.billingMonth, step);
    const billMonthNum = Number(latestBill.billingMonth.split('-')[1]);
    const nextMonthNum = Number(nextExpectedMonth.split('-')[1]);

    let statusMessage: string;
    if (needsCheck) {
      statusMessage =
        kind === 'water'
          ? `${billMonthNum}月分まで記録済・${nextMonthNum}月検針票を確認`
          : `${billMonthNum}月分まで記録済・最新分を確認`;
    } else if (kind === 'water') {
      statusMessage = `${billMonthNum}月請求を確認済（次回 ${nextMonthNum}月頃）`;
    } else {
      statusMessage = `${billMonthNum}月分 確認済`;
    }

    return {
      kind,
      label: meta.label,
      shortLabel: meta.shortLabel,
      defaultCycle: kind === 'water' ? 'bimonthly' : 'monthly',
      latestBill,
      monthlyEquivalent,
      previousBill,
      lastYearBill,
      yoyDiff,
      needsCheck,
      statusMessage,
      nextExpectedMonth,
    };
  });
}

export interface UtilityChartPoint {
  month: string;
  label: string;
  fullLabel: string;
  electricity: number;
  gas: number;
  water: number;
  total: number;
}

export function buildUtilityMonthlySeries(
  utilityBills: UtilityBill[],
  monthsCount = 12,
  mode: 'billed' | 'normalized' = 'normalized',
  now = new Date(),
): UtilityChartPoint[] {
  const buckets = new Map<string, { electricity: number; gas: number; water: number }>();
  const months: string[] = [];

  for (let i = monthsCount - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    months.push(key);
    buckets.set(key, { electricity: 0, gas: 0, water: 0 });
  }

  for (const bill of utilityBills) {
    if (mode === 'normalized' && bill.coveredMonths === 2) {
      const firstHalf = Math.round(bill.amount / 2);
      const secondHalf = bill.amount - firstHalf;
      const prevMonth = shiftMonth(bill.billingMonth, -1);

      const curBucket = buckets.get(bill.billingMonth);
      if (curBucket) curBucket[bill.kind] += firstHalf;
      const prevBucket = buckets.get(prevMonth);
      if (prevBucket) prevBucket[bill.kind] += secondHalf;
    } else {
      const bucket = buckets.get(bill.billingMonth);
      if (bucket) {
        bucket[bill.kind] += bill.amount;
      }
    }
  }

  return months.map((month, idx) => {
    const [yStr, mStr] = month.split('-');
    const mNum = Number(mStr);
    const label =
      monthsCount > 6 && (mNum === 1 || idx === 0)
        ? `${yStr.slice(2)}/${mNum}月`
        : `${mNum}月`;
    const fullLabel = `${yStr}年${mNum}月`;
    const vals = buckets.get(month) ?? { electricity: 0, gas: 0, water: 0 };
    return {
      month,
      label,
      fullLabel,
      electricity: vals.electricity,
      gas: vals.gas,
      water: vals.water,
      total: vals.electricity + vals.gas + vals.water,
    };
  });
}
