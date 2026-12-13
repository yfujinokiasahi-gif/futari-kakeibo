import { describe, expect, it } from 'vitest';
import {
  createBlankHouseholdState,
  createDefaultInvestments,
  createDemoHouseholdState,
} from '../data/presets';
import { UtilityBill } from '../types/kakeibo';
import {
  buildBalanceHistorySeries,
  buildCombinedAssetHistorySeries,
  buildCombinedYoYComparisonSeries,
  buildUtilityMonthlySeries,
  buildYoYComparisonSeries,
  calculateCombinedYoYOverview,
  calculateInvestmentOverview,
  calculateMonthlyAssetChange,
  calculateMonthlySummary,
  calculateUtilitySummaries,
  calculateWithdrawalSafety,
  calculateYoYOverview,
  createFixedCostTransactions,
  formatPercentSigned,
  formatYen,
  getPendingFixedCostsForMonth,
  isFixedCostActiveInMonth,
} from './finance';

describe('finance calculations', () => {
  it('detects shortfall on ゆうちょ銀行（妻） in demo state without double-counting card fixed costs', () => {
    const fixedNow = new Date('2026-12-05T10:00:00.000Z');
    const state = createDemoHouseholdState(fixedNow);
    const safeties = calculateWithdrawalSafety(
      state.accounts,
      state.snapshots,
      state.cardBills,
      state.fixedCosts,
      '2026-12-05',
    );

    const yucho = safeties.find((s) => s.bankAccount.id === 'acc-yucho-wife');
    expect(yucho).toBeDefined();
    expect(yucho?.currentBalance).toBe(100000);
    // dカード GOLD bill is 118400; telecom fixed cost (14200) is on acc-dcard-wife, NOT double-counted!
    expect(yucho?.scheduledCardTotal).toBe(118400);
    expect(yucho?.scheduledDirectFixedTotal).toBe(0);
    expect(yucho?.shortfallAmount).toBe(18400);
    expect(yucho?.status).toBe('danger');

    // Olive bank has 685000, Olive card bill 74800 + rent 128000 = 202800 (utilities 18500 & subs 4800 are on Olive Card, NOT double-counted!)
    const olive = safeties.find((s) => s.bankAccount.id === 'acc-olive-bank');
    expect(olive?.scheduledCardTotal).toBe(74800);
    expect(olive?.scheduledDirectFixedTotal).toBe(128000);
    expect(olive?.projectedAfterAll).toBe(685000 - 202800);
    expect(olive?.status).toBe('safe');
  });

  it('triggers warning state when remaining balance after withdrawals is under ¥30,000', () => {
    const fixedNow = new Date('2026-12-05T10:00:00.000Z');
    const state = createDemoHouseholdState(fixedNow);
    state.snapshots.push({
      id: 'snap-yucho-warning',
      accountId: 'acc-yucho-wife',
      balance: 135000,
      recordedAt: '2026-12-05T11:00:00.000Z',
      recordedBy: 'wife',
      source: 'manual',
      updatedAt: '2026-12-05T11:00:00.000Z',
    });

    const safeties = calculateWithdrawalSafety(
      state.accounts,
      state.snapshots,
      state.cardBills,
      state.fixedCosts,
      '2026-12-05',
    );
    const yucho = safeties.find((s) => s.bankAccount.id === 'acc-yucho-wife');
    expect(yucho?.projectedAfterAll).toBe(135000 - 118400);
    expect(yucho?.shortfallAmount).toBe(0);
    expect(yucho?.status).toBe('warning');
  });

  it('excludes direct-debit fixed costs whose dayOfMonth already passed', () => {
    const fixedNow = new Date('2026-12-05T10:00:00.000Z');
    const state = createDemoHouseholdState(fixedNow);
    // SBI NISA is dayOfMonth=1; on 2026-12-05 it should not be counted as upcoming
    const safeties = calculateWithdrawalSafety(
      state.accounts,
      state.snapshots,
      state.cardBills,
      state.fixedCosts,
      '2026-12-05',
    );
    const sbi = safeties.find((s) => s.bankAccount.id === 'acc-sbi-husband');
    expect(sbi?.scheduledDirectFixedTotal).toBe(0);
    expect(sbi?.status).toBe('idle');
  });

  it('builds 6-month balance history series with carry-forward and accurate totals', () => {
    const fixedNow = new Date('2026-12-05T10:00:00.000Z');
    const state = createDemoHouseholdState(fixedNow);
    const series = buildBalanceHistorySeries(state.accounts, state.snapshots, 6, fixedNow);

    expect(series).toHaveLength(6);
    const latest = series[5];
    expect(latest.month).toBe('2026-12');
    // 685000 + 368000 + 1240000 = 2293000 (husband), 420000 + 100000 = 520000 (wife)
    expect(latest.husbandTotal).toBe(2293000);
    expect(latest.wifeTotal).toBe(520000);
    expect(latest.total).toBe(2813000);

    const assetChange = calculateMonthlyAssetChange(state.accounts, state.snapshots, fixedNow);
    expect(assetChange.currentTotal).toBe(2813000);
    expect(assetChange.previousMonthTotal).toBe(2721000);
    expect(assetChange.change).toBe(92000);
  });

  it('registers pending fixed costs idempotently for the month', () => {
    const fixedNow = new Date('2026-12-05T10:00:00.000Z');
    const state = createDemoHouseholdState(fixedNow);

    const pendingBefore = getPendingFixedCostsForMonth(
      state.fixedCosts,
      state.transactions,
      '2026-12',
    );
    expect(pendingBefore).toHaveLength(3);

    const newTxs = createFixedCostTransactions(
      state.fixedCosts,
      state.transactions,
      '2026-12',
      'husband',
      fixedNow,
    );
    expect(newTxs).toHaveLength(3);

    const combined = [...state.transactions, ...newTxs];
    const pendingAfter = getPendingFixedCostsForMonth(state.fixedCosts, combined, '2026-12');
    expect(pendingAfter).toHaveLength(0);

    // Calling again produces 0 duplicates
    const duplicateCheck = createFixedCostTransactions(
      state.fixedCosts,
      combined,
      '2026-12',
      'wife',
      fixedNow,
    );
    expect(duplicateCheck).toHaveLength(0);

    const summary = calculateMonthlySummary(combined, state.budgets, '2026-12');
    expect(summary.incomeTotal).toBe(525000);
    expect(summary.expenseTotal).toBe(251500);
    expect(summary.netCashFlow).toBe(273500);
  });

  it('tracks shared bank account balances cleanly in sharedTotal and currentTotal', () => {
    const fixedNow = new Date('2026-12-05T10:00:00.000Z');
    const state = createDemoHouseholdState(fixedNow);
    state.accounts.push({
      id: 'acc-shared-bank',
      name: '夫婦共通貯金口座',
      shortName: '共通貯金',
      subtitle: '共通口座',
      owner: 'shared',
      type: 'bank',
      presetKey: 'other',
      color: '#4A7C59',
      isActive: true,
      updatedAt: fixedNow.toISOString(),
    });
    state.snapshots.push({
      id: 'snap-shared-1',
      accountId: 'acc-shared-bank',
      balance: 250000,
      recordedAt: '2026-12-04T10:00:00.000Z',
      recordedBy: 'husband',
      source: 'manual',
      updatedAt: '2026-12-04T10:00:00.000Z',
    });

    const assetChange = calculateMonthlyAssetChange(state.accounts, state.snapshots, fixedNow);
    expect(assetChange.sharedTotal).toBe(250000);
    expect(assetChange.husbandTotal).toBe(2293000);
    expect(assetChange.wifeTotal).toBe(520000);
    expect(assetChange.currentTotal).toBe(3063000);
  });

  it('builds 12-month history series and computes accurate YoY overview on 24-month demo data', () => {
    const fixedNow = new Date('2026-12-05T10:00:00.000Z');
    const state = createDemoHouseholdState(fixedNow);

    const series12 = buildBalanceHistorySeries(state.accounts, state.snapshots, 12, fixedNow);
    expect(series12).toHaveLength(12);
    expect(series12[0].month).toBe('2026-01');
    expect(series12[0].label).toBe('26/1月');
    expect(series12[11].month).toBe('2026-12');
    expect(series12[11].total).toBe(2813000);

    const yoy = calculateYoYOverview(state.accounts, state.snapshots, fixedNow);
    expect(yoy.currentTotal).toBe(2813000);
    expect(yoy.lastYearTotal).toBe(2188000);
    expect(yoy.diff).toBe(625000);
    expect(yoy.diffPct).toBe(28.6);
    expect(formatPercentSigned(yoy.diffPct)).toBe('+28.6%');

    const yucho = yoy.accounts.find((a) => a.account.id === 'acc-yucho-wife');
    expect(yucho?.currentBalance).toBe(100000);
    expect(yucho?.lastYearBalance).toBe(158000);
    expect(yucho?.diff).toBe(-58000);
    expect(yucho?.diffPct).toBe(-36.7);
    expect(formatPercentSigned(yucho?.diffPct ?? null)).toBe('-36.7%');

    const yoySeriesTotal = buildYoYComparisonSeries(
      state.accounts,
      state.snapshots,
      12,
      'total',
      fixedNow,
    );
    expect(yoySeriesTotal).toHaveLength(12);
    expect(yoySeriesTotal[11].currentYear).toBe(2813000);
    expect(yoySeriesTotal[11].previousYear).toBe(2188000);
    expect(yoySeriesTotal[11].diff).toBe(625000);

    const yoySeriesOlive = buildYoYComparisonSeries(
      state.accounts,
      state.snapshots,
      12,
      'acc-olive-bank',
      fixedNow,
    );
    expect(yoySeriesOlive[11].currentYear).toBe(685000);
    expect(yoySeriesOlive[11].previousYear).toBe(495000);
    expect(yoySeriesOlive[11].diff).toBe(190000);
    expect(yoySeriesOlive[11].diffPct).toBe(38.4);
  });

  it('returns null for YoY previous year metrics when no snapshot existed 12 months ago', () => {
    const fixedNow = new Date('2026-12-05T10:00:00.000Z');
    const blank = createBlankHouseholdState(fixedNow);
    blank.snapshots.push({
      id: 'snap-recent-only',
      accountId: 'acc-olive-bank',
      balance: 500000,
      recordedAt: '2026-10-15T10:00:00.000Z',
      recordedBy: 'husband',
      source: 'manual',
      updatedAt: '2026-10-15T10:00:00.000Z',
    });

    const yoy = calculateYoYOverview(blank.accounts, blank.snapshots, fixedNow);
    expect(yoy.currentTotal).toBe(500000);
    expect(yoy.lastYearTotal).toBeNull();
    expect(yoy.diff).toBeNull();
    expect(yoy.diffPct).toBeNull();
    expect(formatPercentSigned(yoy.diffPct)).toBe('—');

    const series = buildYoYComparisonSeries(blank.accounts, blank.snapshots, 12, 'total', fixedNow);
    expect(series.every((p) => p.previousYear === null)).toBe(true);
    expect(series[11].currentYear).toBe(500000);
  });

  it('formats Japanese yen cleanly', () => {
    expect(formatYen(150000)).toBe('¥150,000');
    expect(formatYen(-18400)).toBe('-¥18,400');
    expect(formatYen(93000, { showSign: true })).toBe('+¥93,000');
  });

  it('summarizes SBI investments (stocks, NISA, iDeCo) accurately', () => {
    const invs = createDefaultInvestments();
    const overview = calculateInvestmentOverview(invs);
    expect(overview.totalValue).toBe(2660000);
    expect(overview.totalCostBasis).toBe(2252000);
    expect(overview.totalGain).toBe(408000);
    expect(overview.monthlyContributionTotal).toBe(73000);
    expect(overview.byCategory.stock.count).toBe(3);
    expect(overview.byCategory.nisa.value).toBe(1120000);
    expect(overview.byCategory.ideco.value).toBe(645000);
  });

  it('builds combined bank + SBI investment history and YoY overview on demo state', () => {
    const fixedNow = new Date('2026-12-05T10:00:00.000Z');
    const state = createDemoHouseholdState(fixedNow);

    const combinedSeries = buildCombinedAssetHistorySeries(
      state.accounts,
      state.snapshots,
      state.investments,
      state.investmentSnapshots,
      12,
      fixedNow,
    );
    expect(combinedSeries).toHaveLength(12);
    const latest = combinedSeries[11];
    expect(latest.bankTotal).toBe(2813000);
    expect(latest.investmentTotal).toBe(2660000);
    expect(latest.grandTotal).toBe(5473000);

    const combinedYoY = calculateCombinedYoYOverview(
      state.accounts,
      state.snapshots,
      state.investments,
      state.investmentSnapshots,
      fixedNow,
    );
    expect(combinedYoY.grandTotal.current).toBe(5473000);
    expect(combinedYoY.grandTotal.diff).not.toBeNull();
    expect(combinedYoY.grandTotal.diff ?? 0).toBeGreaterThan(0);

    const nisaYoY = buildCombinedYoYComparisonSeries(
      state.accounts,
      state.snapshots,
      state.investments,
      state.investmentSnapshots,
      12,
      'inv_nisa',
      fixedNow,
    );
    expect(nisaYoY).toHaveLength(12);
    expect(nisaYoY[11].currentYear).toBe(1120000);
    expect(nisaYoY[11].previousYear).not.toBeNull();
  });

  it('excludes excludeFromTotal banks from bankTotal & grandTotal while keeping withdrawal safety', () => {
    const fixedNow = new Date('2026-12-05T10:00:00.000Z');
    const state = createDemoHouseholdState(fixedNow);
    state.accounts = state.accounts.map((a) =>
      a.id === 'acc-sbi-husband' ? { ...a, excludeFromTotal: true } : a,
    );

    const combinedYoY = calculateCombinedYoYOverview(
      state.accounts,
      state.snapshots,
      state.investments,
      state.investmentSnapshots,
      fixedNow,
    );
    expect(combinedYoY.bankTotal.current).toBe(2813000 - 1240000);
    expect(combinedYoY.grandTotal.current).toBe(5473000 - 1240000);

    const safeties = calculateWithdrawalSafety(
      state.accounts,
      state.snapshots,
      state.cardBills,
      state.fixedCosts,
      '2026-12-05',
    );
    const sbiSafety = safeties.find((s) => s.bankAccount.id === 'acc-sbi-husband');
    expect(sbiSafety).toBeDefined();
    expect(sbiSafety?.currentBalance).toBe(1240000);
  });

  it('tracks bimonthly water bills, monthly normalization, and check reminders accurately', () => {
    const bills: UtilityBill[] = [
      {
        id: 'util-elec-prev',
        kind: 'electricity',
        providerName: '東北電力',
        billingMonth: '2025-12',
        amount: 10500,
        coveredMonths: 1,
        status: 'paid',
        recordedBy: 'husband',
        source: 'email',
        updatedAt: '2025-12-20T00:00:00.000Z',
      },
      {
        id: 'util-elec-curr',
        kind: 'electricity',
        providerName: '東北電力',
        billingMonth: '2026-12',
        amount: 11800,
        coveredMonths: 1,
        usageValue: 320,
        usageUnit: 'kWh',
        status: 'scheduled',
        recordedBy: 'husband',
        source: 'email',
        updatedAt: '2026-12-10T00:00:00.000Z',
      },
      {
        id: 'util-water-oct',
        kind: 'water',
        providerName: '水道局',
        billingMonth: '2026-10',
        amount: 7800,
        coveredMonths: 2,
        usageValue: 36,
        usageUnit: 'm3',
        status: 'paid',
        recordedBy: 'wife',
        source: 'screenshot_ocr',
        updatedAt: '2026-10-25T00:00:00.000Z',
      },
    ];

    // In November (1 month after Oct water bill), water is already checked!
    const novSummary = calculateUtilitySummaries(bills, new Date('2026-11-15T10:00:00.000Z'));
    const waterNov = novSummary.find((s) => s.kind === 'water');
    expect(waterNov?.needsCheck).toBe(false);
    expect(waterNov?.monthlyEquivalent).toBe(3900);

    // In December (2 months after Oct water bill), water prompts check!
    const decSummary = calculateUtilitySummaries(bills, new Date('2026-12-15T10:00:00.000Z'));
    const waterDec = decSummary.find((s) => s.kind === 'water');
    expect(waterDec?.needsCheck).toBe(true);

    const elecDec = decSummary.find((s) => s.kind === 'electricity');
    expect(elecDec?.needsCheck).toBe(false);
    expect(elecDec?.yoyDiff).toBe(1300);

    // Normalized chart series splits 7,800 evenly between 2026-09 and 2026-10
    const norm = buildUtilityMonthlySeries(bills, 12, 'normalized', new Date('2026-12-15T10:00:00.000Z'));
    expect(norm.find((p) => p.month === '2026-09')?.water).toBe(3900);
    expect(norm.find((p) => p.month === '2026-10')?.water).toBe(3900);

    const billed = buildUtilityMonthlySeries(bills, 12, 'billed', new Date('2026-12-15T10:00:00.000Z'));
    expect(billed.find((p) => p.month === '2026-09')?.water).toBe(0);
    expect(billed.find((p) => p.month === '2026-10')?.water).toBe(7800);
  });

  it('respects bimonthly parity for fixed costs and includes bank utility bills in withdrawal safety without double-counting', () => {
    const blank = createBlankHouseholdState(new Date('2026-12-05T10:00:00.000Z'));
    blank.snapshots.push({
      id: 'snap-daishi',
      accountId: 'acc-daishi-husband',
      balance: 100000,
      recordedAt: '2026-12-01T10:00:00.000Z',
      recordedBy: 'husband',
      source: 'manual',
      updatedAt: '2026-12-01T10:00:00.000Z',
    });
    blank.fixedCosts.push({
      id: 'fc-water-even',
      title: '水道（偶数月）',
      amount: 7800,
      categoryId: 'utilities',
      owner: 'shared',
      accountId: 'acc-daishi-husband',
      dayOfMonth: 27,
      frequency: 'bimonthly',
      bimonthlyParity: 'even',
      isActive: true,
      updatedAt: '2026-12-01T10:00:00.000Z',
    });

    expect(isFixedCostActiveInMonth(blank.fixedCosts[0], '2026-12')).toBe(true);
    expect(isFixedCostActiveInMonth(blank.fixedCosts[0], '2026-11')).toBe(false);
    expect(getPendingFixedCostsForMonth(blank.fixedCosts, [], '2026-11')).toHaveLength(0);
    expect(getPendingFixedCostsForMonth(blank.fixedCosts, [], '2026-12')).toHaveLength(1);

    const utils: UtilityBill[] = [
      {
        id: 'util-direct-bank',
        kind: 'electricity',
        providerName: '東北電力',
        billingMonth: '2026-12',
        amount: 11800,
        coveredMonths: 1,
        dueDate: '2026-12-26',
        accountId: 'acc-daishi-husband', // bank direct debit -> counts
        status: 'scheduled',
        recordedBy: 'husband',
        source: 'email',
        updatedAt: '2026-12-05T00:00:00.000Z',
      },
      {
        id: 'util-card-paid',
        kind: 'gas',
        providerName: 'ガス',
        billingMonth: '2026-12',
        amount: 6400,
        coveredMonths: 1,
        accountId: 'acc-olive-card', // card payment -> NOT direct-counted against bank
        status: 'scheduled',
        recordedBy: 'wife',
        source: 'screenshot_ocr',
        updatedAt: '2026-12-05T00:00:00.000Z',
      },
      {
        id: 'util-slip-cash',
        kind: 'water',
        providerName: '水道局',
        billingMonth: '2026-12',
        amount: 7800,
        coveredMonths: 2,
        accountId: '', // postal payment slip -> NOT deducted from bank
        status: 'scheduled',
        recordedBy: 'wife',
        source: 'screenshot_ocr',
        updatedAt: '2026-12-05T00:00:00.000Z',
      },
    ];

    const safeties = calculateWithdrawalSafety(
      blank.accounts,
      blank.snapshots,
      blank.cardBills,
      blank.fixedCosts,
      '2026-12-05',
      utils,
    );
    const daishi = safeties.find((s) => s.bankAccount.id === 'acc-daishi-husband');
    expect(daishi?.scheduledDirectFixedTotal).toBe(7800 + 11800);
    expect(daishi?.items.some((i) => i.kind === 'utility_bill')).toBe(true);
  });
});
