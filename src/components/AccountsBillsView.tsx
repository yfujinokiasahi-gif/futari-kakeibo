import React, { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Edit3,
  Mail,
  Plus,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import {
  buildBalanceHistorySeries,
  buildCombinedAssetHistorySeries,
  buildCombinedYoYComparisonSeries,
  calculateCombinedYoYOverview,
  calculateInvestmentOverview,
  calculateWithdrawalSafety,
  calculateYoYOverview,
  formatPercentSigned,
  formatShortDateJP,
  formatYen,
  getAccountSnapshotsSorted,
  getLatestBalances,
} from '../lib/finance';
import {
  Account,
  HouseholdState,
  InvestmentAsset,
  InvestmentCategory,
  Owner,
} from '../types/kakeibo';

interface AccountsBillsViewProps {
  state: HouseholdState;
  onOpenScreenshot: (preselectedAccountId?: string) => void;
  onOpenEmailImport: () => void;
  onOpenManualModal: (
    mode: 'balance' | 'card_bill',
    accountId: string,
    amount?: number,
    dueDate?: string,
  ) => void;
  onMarkCardBillPaid: (billId: string) => void;
  onDeleteSnapshot: (snapshotId: string) => void;
  onUpdateAccount: (accountId: string, patch: Partial<Account>) => void;
  onAddInvestment: (input: {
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
  }) => void;
  onUpdateInvestment: (investmentId: string, patch: Partial<InvestmentAsset>) => void;
  onDeleteInvestment: (investmentId: string) => void;
}

function formatAxisManYen(val: number): string {
  if (val === 0) return '0';
  const man = val / 10000;
  return Number.isInteger(man) ? `${man}万` : `${man.toFixed(1)}万`;
}

const SOURCE_LABELS: Record<string, string> = {
  screenshot_ai: 'AI読取',
  screenshot_ocr: 'OCR読取',
  manual: '手入力',
  email: 'メール取込',
  seed: '初期データ',
};

const INV_CAT_LABELS: Record<InvestmentCategory, string> = {
  stock: '個別株',
  nisa: 'NISA',
  ideco: 'iDeCo',
};

export const AccountsBillsView: React.FC<AccountsBillsViewProps> = ({
  state,
  onOpenScreenshot,
  onOpenEmailImport,
  onOpenManualModal,
  onMarkCardBillPaid,
  onDeleteSnapshot,
  onUpdateAccount,
  onAddInvestment,
  onUpdateInvestment,
  onDeleteInvestment,
}) => {
  const [rangeMonths, setRangeMonths] = useState<6 | 12>(12);
  const [assetScope, setAssetScope] = useState<'combined' | 'bank' | 'investment'>('combined');
  const [chartMode, setChartMode] = useState<'couple' | 'accounts' | 'yoy'>('couple');
  const [yoyTarget, setYoyTarget] = useState<string>('grand_total');
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);

  // SBI investment UI state
  const [invCatFilter, setInvCatFilter] = useState<'all' | InvestmentCategory>('all');
  const [editingInvId, setEditingInvId] = useState<string | null>(null);
  const [editingInvVal, setEditingInvVal] = useState<string>('');
  const [showAddInvForm, setShowAddInvForm] = useState(false);
  const [newInvCat, setNewInvCat] = useState<InvestmentCategory>('stock');
  const [newInvName, setNewInvName] = useState('');
  const [newInvTicker, setNewInvTicker] = useState('');
  const [newInvValue, setNewInvValue] = useState('');
  const [newInvCost, setNewInvCost] = useState('');
  const [newInvMonthly, setNewInvMonthly] = useState('');

  const bankAccounts = useMemo(
    () => state.accounts.filter((a) => a.isActive && a.type === 'bank'),
    [state.accounts],
  );
  const creditCards = useMemo(
    () => state.accounts.filter((a) => a.isActive && a.type === 'credit_card'),
    [state.accounts],
  );
  const activeInvestments = useMemo(
    () => (state.investments ?? []).filter((inv) => inv.isActive),
    [state.investments],
  );
  const invOverview = useMemo(
    () => calculateInvestmentOverview(activeInvestments),
    [activeInvestments],
  );

  const historySeries = useMemo(
    () => buildBalanceHistorySeries(state.accounts, state.snapshots, rangeMonths),
    [state.accounts, state.snapshots, rangeMonths],
  );

  const combinedSeries = useMemo(
    () =>
      buildCombinedAssetHistorySeries(
        state.accounts,
        state.snapshots,
        state.investments ?? [],
        state.investmentSnapshots ?? [],
        rangeMonths,
      ),
    [state.accounts, state.snapshots, state.investments, state.investmentSnapshots, rangeMonths],
  );

  const yoySeries = useMemo(
    () =>
      buildCombinedYoYComparisonSeries(
        state.accounts,
        state.snapshots,
        state.investments ?? [],
        state.investmentSnapshots ?? [],
        rangeMonths,
        yoyTarget,
      ),
    [
      state.accounts,
      state.snapshots,
      state.investments,
      state.investmentSnapshots,
      rangeMonths,
      yoyTarget,
    ],
  );

  const yoyOverview = useMemo(
    () => calculateYoYOverview(state.accounts, state.snapshots),
    [state.accounts, state.snapshots],
  );

  const combinedYoY = useMemo(
    () =>
      calculateCombinedYoYOverview(
        state.accounts,
        state.snapshots,
        state.investments ?? [],
        state.investmentSnapshots ?? [],
      ),
    [state.accounts, state.snapshots, state.investments, state.investmentSnapshots],
  );

  const hasAnyYoYData = useMemo(
    () => yoySeries.some((p) => p.previousYear !== null),
    [yoySeries],
  );

  const safeties = useMemo(
    () =>
      calculateWithdrawalSafety(
        state.accounts,
        state.snapshots,
        state.cardBills,
        state.fixedCosts,
        undefined,
        state.utilityBills ?? [],
      ),
    [state.accounts, state.snapshots, state.cardBills, state.fixedCosts, state.utilityBills],
  );

  const latestMap = useMemo(
    () => getLatestBalances(state.accounts, state.snapshots),
    [state.accounts, state.snapshots],
  );

  const handleAddInvestmentSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newInvName.trim();
    const val = Number(newInvValue.replace(/[^0-9]/g, ''));
    const cost = newInvCost.trim()
      ? Number(newInvCost.replace(/[^0-9]/g, ''))
      : val;
    const monthly = newInvMonthly.trim()
      ? Number(newInvMonthly.replace(/[^0-9]/g, ''))
      : undefined;

    if (!cleanName || !Number.isFinite(val)) return;

    onAddInvestment({
      category: newInvCat,
      name: cleanName,
      ticker: newInvTicker.trim() || undefined,
      owner: 'husband',
      currentValue: val,
      costBasis: Number.isFinite(cost) ? cost : val,
      monthlyContribution: monthly,
    });
    setNewInvName('');
    setNewInvTicker('');
    setNewInvValue('');
    setNewInvCost('');
    setNewInvMonthly('');
    setShowAddInvForm(false);
  };

  return (
    <div className="main-container">
      <div className="page-header">
        <div>
          <h2 className="page-title">資産推移・SBI投資・引き落とし管理</h2>
          <p className="page-subtitle">
            銀行預金＋SBI投資の1年推移・昨年同月比（YoY）、SBI個別株/NISA/iDeCo、引き落とし安全チェック
          </p>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onOpenEmailImport}
          >
            <Mail size={16} />
            請求メール取込
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onOpenScreenshot()}
          >
            <Camera size={16} />
            スクショで残高/投資/請求を更新
          </button>
        </div>
      </div>

      {/* 1. Asset & Balance Trend Chart (6M / 1Y + YoY Comparison) */}
      <section className="card">
        <div className="card-header" style={{ alignItems: 'flex-start' }}>
          <div>
            <h3 className="card-title">
              過去{rangeMonths === 12 ? '1年（12ヶ月）' : '6ヶ月'}の資産推移
            </h3>
            <div className="filter-tabs" role="group" aria-label="表示対象スコープ" style={{ marginTop: 8 }}>
              <button
                id="scope-combined"
                type="button"
                className={`filter-tab ${
                  chartMode !== 'yoy' && assetScope === 'combined' ? 'active' : ''
                }`}
                onClick={() => {
                  setAssetScope('combined');
                  if (chartMode === 'yoy') setChartMode('couple');
                }}
              >
                総資産（預金＋投資）
              </button>
              <button
                id="scope-bank"
                type="button"
                className={`filter-tab ${
                  chartMode !== 'yoy' && assetScope === 'bank' ? 'active' : ''
                }`}
                onClick={() => {
                  setAssetScope('bank');
                  if (chartMode === 'yoy') setChartMode('couple');
                }}
              >
                銀行預金
              </button>
              <button
                id="scope-investment"
                type="button"
                className={`filter-tab ${
                  chartMode !== 'yoy' && assetScope === 'investment' ? 'active' : ''
                }`}
                onClick={() => {
                  setAssetScope('investment');
                  if (chartMode === 'yoy') setChartMode('couple');
                }}
              >
                SBI投資
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <div className="filter-tabs" role="group" aria-label="表示期間">
              <button
                id="range-6m-btn"
                type="button"
                className={`filter-tab ${rangeMonths === 6 ? 'active' : ''}`}
                onClick={() => setRangeMonths(6)}
              >
                6ヶ月
              </button>
              <button
                id="range-12m-btn"
                type="button"
                className={`filter-tab ${rangeMonths === 12 ? 'active' : ''}`}
                onClick={() => setRangeMonths(12)}
              >
                1年
              </button>
            </div>
            <div className="filter-tabs" role="group" aria-label="表示モード">
              <button
                id="chart-mode-couple"
                type="button"
                className={`filter-tab ${
                  chartMode === 'couple' && assetScope === 'bank' ? 'active' : ''
                }`}
                onClick={() => {
                  setAssetScope('bank');
                  setChartMode('couple');
                }}
              >
                夫婦別（積上）
              </button>
              <button
                id="chart-mode-accounts"
                type="button"
                className={`filter-tab ${
                  chartMode === 'accounts' && assetScope === 'bank' ? 'active' : ''
                }`}
                onClick={() => {
                  setAssetScope('bank');
                  setChartMode('accounts');
                }}
              >
                {bankAccounts.length}口座比較
              </button>
              <button
                id="chart-mode-yoy"
                type="button"
                className={`filter-tab ${chartMode === 'yoy' ? 'active' : ''}`}
                onClick={() => setChartMode('yoy')}
              >
                昨年対比
              </button>
            </div>
          </div>
        </div>

        {chartMode === 'yoy' && (
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              marginBottom: 12,
              padding: '10px 12px',
              borderRadius: 10,
              background: 'var(--bg-subtle)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <label htmlFor="yoy-target-select" className="field-label" style={{ margin: 0 }}>
                比較対象
              </label>
              <select
                id="yoy-target-select"
                className="select"
                style={{ width: 'auto', minWidth: 210, padding: '6px 10px' }}
                value={yoyTarget}
                onChange={(e) => setYoyTarget(e.target.value)}
              >
                <option value="grand_total">世帯総資産（銀行＋SBI投資）</option>
                <option value="total">銀行預金合計</option>
                <option value="investment_total">SBI投資合計</option>
                <option value="inv_stock">SBI 個別株</option>
                <option value="inv_nisa">SBI NISA</option>
                <option value="inv_ideco">SBI iDeCo</option>
                <option value="husband">{state.coupleNames.husband}の口座合計</option>
                <option value="wife">{state.coupleNames.wife}の口座合計</option>
                {bankAccounts.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                    {b.excludeFromTotal ? '（集計除外）' : ''}
                  </option>
                ))}
              </select>
            </div>
            {!hasAnyYoYData && (
              <span style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                昨年の同時期データはまだ記録されていません。継続して残高を記録すると昨年対比線が表示されます。
              </span>
            )}
          </div>
        )}

        <div className="chart-box" id="balance-history-chart">
          <ResponsiveContainer width="100%" height="100%">
            {chartMode === 'yoy' ? (
              <LineChart data={yoySeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E6E1D6" />
                <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#5C6560' }} />
                <YAxis
                  tickFormatter={formatAxisManYen}
                  width={52}
                  tick={{ fontSize: 12, fill: '#5C6560' }}
                />
                <Tooltip
                  labelFormatter={(_, payload) => {
                    const p = payload?.[0]?.payload as
                      | { fullLabel?: string; diff?: number | null; diffPct?: number | null }
                      | undefined;
                    if (!p) return '';
                    return p.diff !== null && p.diff !== undefined
                      ? `${p.fullLabel}（昨年同月比 ${formatYen(p.diff, { showSign: true })} / ${formatPercentSigned(p.diffPct ?? null)}）`
                      : String(p.fullLabel ?? '');
                  }}
                  formatter={(value: unknown) =>
                    value === null || value === undefined ? '未記録' : formatYen(Number(value))
                  }
                  contentStyle={{
                    borderRadius: 12,
                    border: '1px solid #E6E1D6',
                    fontSize: 13,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Line
                  type="monotone"
                  dataKey="currentYear"
                  name="今年"
                  stroke="#1B3B36"
                  strokeWidth={3}
                  dot={{ r: 3 }}
                />
                <Line
                  type="monotone"
                  dataKey="previousYear"
                  name="昨年同月"
                  stroke="#8C8577"
                  strokeWidth={2}
                  strokeDasharray="6 4"
                  dot={{ r: 2.5 }}
                  connectNulls={false}
                />
              </LineChart>
            ) : assetScope === 'combined' ? (
              <AreaChart data={combinedSeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E6E1D6" />
                <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#5C6560' }} />
                <YAxis
                  tickFormatter={formatAxisManYen}
                  width={52}
                  tick={{ fontSize: 12, fill: '#5C6560' }}
                />
                <Tooltip
                  wrapperStyle={{ maxWidth: '88%', zIndex: 20 }}
                  labelFormatter={(_, payload) =>
                    String((payload?.[0]?.payload as { fullLabel?: string } | undefined)?.fullLabel ?? '')
                  }
                  formatter={(value: unknown) => formatYen(Number(value ?? 0))}
                  contentStyle={{
                    borderRadius: 12,
                    border: '1px solid #E6E1D6',
                    fontSize: 12,
                    whiteSpace: 'normal',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Area
                  type="monotone"
                  dataKey="bankTotal"
                  name="銀行預金合計"
                  stackId="1"
                  stroke="#1E6B7B"
                  fill="#CBE4EA"
                  strokeWidth={2}
                />
                <Area
                  type="monotone"
                  dataKey="investmentTotal"
                  name="SBI投資合計"
                  stackId="1"
                  stroke="#6F5CC3"
                  fill="#E1DCFB"
                  strokeWidth={2}
                />
              </AreaChart>
            ) : assetScope === 'investment' ? (
              <AreaChart data={combinedSeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E6E1D6" />
                <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#5C6560' }} />
                <YAxis
                  tickFormatter={formatAxisManYen}
                  width={52}
                  tick={{ fontSize: 12, fill: '#5C6560' }}
                />
                <Tooltip
                  labelFormatter={(_, payload) =>
                    String((payload?.[0]?.payload as { fullLabel?: string } | undefined)?.fullLabel ?? '')
                  }
                  formatter={(value: unknown) => formatYen(Number(value ?? 0))}
                  contentStyle={{
                    borderRadius: 12,
                    border: '1px solid #E6E1D6',
                    fontSize: 13,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Area
                  type="monotone"
                  dataKey="nisaTotal"
                  name="NISA"
                  stackId="1"
                  stroke="#2B7A5B"
                  fill="#D0ECDF"
                  strokeWidth={2}
                />
                <Area
                  type="monotone"
                  dataKey="stockTotal"
                  name="個別株"
                  stackId="1"
                  stroke="#1E6B7B"
                  fill="#CBE4EA"
                  strokeWidth={2}
                />
                <Area
                  type="monotone"
                  dataKey="idecoTotal"
                  name="iDeCo"
                  stackId="1"
                  stroke="#6F5CC3"
                  fill="#E1DCFB"
                  strokeWidth={2}
                />
              </AreaChart>
            ) : chartMode === 'couple' ? (
              <AreaChart data={historySeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E6E1D6" />
                <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#5C6560' }} />
                <YAxis
                  tickFormatter={formatAxisManYen}
                  width={52}
                  tick={{ fontSize: 12, fill: '#5C6560' }}
                />
                <Tooltip
                  labelFormatter={(_, payload) =>
                    String((payload?.[0]?.payload as { fullLabel?: string } | undefined)?.fullLabel ?? '')
                  }
                  formatter={(value: unknown) => formatYen(Number(value ?? 0))}
                  contentStyle={{
                    borderRadius: 12,
                    border: '1px solid #E6E1D6',
                    fontSize: 13,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Area
                  type="monotone"
                  dataKey="husbandTotal"
                  name={`${state.coupleNames.husband}の口座合計`}
                  stackId="1"
                  stroke="#1E6B7B"
                  fill="#CBE4EA"
                  strokeWidth={2}
                />
                <Area
                  type="monotone"
                  dataKey="wifeTotal"
                  name={`${state.coupleNames.wife}の口座合計`}
                  stackId="1"
                  stroke="#C45D3E"
                  fill="#F5D5CA"
                  strokeWidth={2}
                />
              </AreaChart>
            ) : (
              <LineChart data={historySeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E6E1D6" />
                <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#5C6560' }} />
                <YAxis
                  tickFormatter={formatAxisManYen}
                  width={52}
                  tick={{ fontSize: 12, fill: '#5C6560' }}
                />
                <Tooltip
                  labelFormatter={(_, payload) =>
                    String((payload?.[0]?.payload as { fullLabel?: string } | undefined)?.fullLabel ?? '')
                  }
                  formatter={(value: unknown) => formatYen(Number(value ?? 0))}
                  contentStyle={{
                    borderRadius: 12,
                    border: '1px solid #E6E1D6',
                    fontSize: 13,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                {bankAccounts.map((bank) => (
                  <Line
                    key={bank.id}
                    type="monotone"
                    dataKey={bank.id}
                    name={bank.shortName}
                    stroke={bank.color}
                    strokeWidth={2.5}
                    dot={{ r: 3 }}
                  />
                ))}
              </LineChart>
            )}
          </ResponsiveContainer>
        </div>

        {/* Year-over-Year Summary Strip */}
        <div id="yoy-summary-strip" className="yoy-summary-box">
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              marginBottom: 10,
            }}
          >
            <div>
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-secondary)' }}>
                世帯総資産 昨年同月比（銀行預金＋SBI投資）
              </div>
              <div
                className="tabular-nums"
                style={{ fontSize: 14, fontWeight: 700, color: 'var(--ink-heading)', marginTop: 2 }}
              >
                現在 {formatYen(combinedYoY.grandTotal.current)} ／ 昨年同月{' '}
                {combinedYoY.grandTotal.lastYear !== null
                  ? formatYen(combinedYoY.grandTotal.lastYear)
                  : '記録なし'}
              </div>
            </div>
            {combinedYoY.grandTotal.diff !== null ? (
              <span
                className={`pill tabular-nums ${
                  combinedYoY.grandTotal.diff >= 0 ? 'pill-safe' : 'pill-danger'
                }`}
              >
                {formatYen(combinedYoY.grandTotal.diff, { showSign: true })}（
                {formatPercentSigned(combinedYoY.grandTotal.diffPct)}）
              </span>
            ) : (
              <span className="pill pill-neutral">昨年データなし</span>
            )}
          </div>

          <div className="yoy-mini-grid">
            {[
              {
                key: 'grand_total',
                label: '世帯総資産',
                current: combinedYoY.grandTotal.current,
                diff: combinedYoY.grandTotal.diff,
                diffPct: combinedYoY.grandTotal.diffPct,
              },
              {
                key: 'total',
                label: '銀行預金合計',
                current: combinedYoY.bankTotal.current,
                diff: combinedYoY.bankTotal.diff,
                diffPct: combinedYoY.bankTotal.diffPct,
              },
              {
                key: 'investment_total',
                label: 'SBI投資合計',
                current: combinedYoY.investmentTotal.current,
                diff: combinedYoY.investmentTotal.diff,
                diffPct: combinedYoY.investmentTotal.diffPct,
              },
            ].map((m) => {
              const isSelected = chartMode === 'yoy' && yoyTarget === m.key;
              return (
                <button
                  key={m.key}
                  type="button"
                  className={`yoy-mini-card ${isSelected ? 'active' : ''}`}
                  onClick={() => {
                    setChartMode('yoy');
                    setYoyTarget(m.key);
                  }}
                >
                  <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-heading)' }}>
                    {m.label}
                  </div>
                  <div className="tabular-nums" style={{ fontSize: 13, fontWeight: 700 }}>
                    {formatYen(m.current)}
                  </div>
                  <div
                    className="tabular-nums"
                    style={{
                      fontSize: 12,
                      fontWeight: 600,
                      color:
                        m.diff === null
                          ? 'var(--ink-muted)'
                          : m.diff >= 0
                            ? 'var(--safe)'
                            : 'var(--danger)',
                    }}
                  >
                    {m.diff !== null
                      ? `${formatYen(m.diff, { showSign: true })} (${formatPercentSigned(m.diffPct)})`
                      : '昨年データなし'}
                  </div>
                </button>
              );
            })}

            {yoyOverview.accounts.map((item) => {
              const isSelected = chartMode === 'yoy' && yoyTarget === item.account.id;
              return (
                <button
                  key={item.account.id}
                  type="button"
                  className={`yoy-mini-card ${isSelected ? 'active' : ''}`}
                  onClick={() => {
                    setChartMode('yoy');
                    setYoyTarget(item.account.id);
                  }}
                >
                  <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-heading)' }}>
                    {item.account.shortName}
                  </div>
                  <div className="tabular-nums" style={{ fontSize: 13, fontWeight: 700 }}>
                    {formatYen(item.currentBalance)}
                  </div>
                  <div
                    className="tabular-nums"
                    style={{
                      fontSize: 12,
                      fontWeight: 600,
                      color:
                        item.diff === null
                          ? 'var(--ink-muted)'
                          : item.diff >= 0
                            ? 'var(--safe)'
                            : 'var(--danger)',
                    }}
                  >
                    {item.diff !== null
                      ? `${formatYen(item.diff, { showSign: true })} (${formatPercentSigned(item.diffPct)})`
                      : '昨年データなし'}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* 1.5 SBI Securities & Investments Management */}
      <section id="sbi-investments-section" className="card" aria-label="SBI証券・投資資産">
        <div className="card-header">
          <h3 className="card-title">
            <TrendingUp size={18} />
            SBI証券・投資資産（個別株・NISA・iDeCo）
          </h3>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button
              type="button"
              className="btn btn-xs btn-primary"
              onClick={() => onOpenScreenshot()}
            >
              <Camera size={13} />
              スクショで一括更新
            </button>
            <button
              id="toggle-add-investment-btn"
              type="button"
              className="btn btn-xs btn-secondary"
              onClick={() => setShowAddInvForm((v) => !v)}
            >
              <Plus size={13} />
              {showAddInvForm ? '閉じる' : '銘柄・積立を追加'}
            </button>
          </div>
        </div>

        <div className="kpi-grid" style={{ marginBottom: 14 }}>
          <div className="kpi-box">
            <div className="kpi-label">評価額合計</div>
            <div className="kpi-value tabular-nums">{formatYen(invOverview.totalValue)}</div>
            <div style={{ fontSize: 11, color: 'var(--ink-secondary)', marginTop: 2 }}>
              買付元本 {formatYen(invOverview.totalCostBasis)}
            </div>
          </div>
          <div className="kpi-box">
            <div className="kpi-label">評価損益・損益率</div>
            <div
              className="kpi-value tabular-nums"
              style={{ color: invOverview.totalGain >= 0 ? 'var(--safe)' : 'var(--danger)' }}
            >
              {formatYen(invOverview.totalGain, { showSign: true })}（
              {formatPercentSigned(invOverview.totalGainPct)}）
            </div>
          </div>
          <div className="kpi-box">
            <div className="kpi-label">毎月の積立合計</div>
            <div className="kpi-value tabular-nums">
              {formatYen(invOverview.monthlyContributionTotal)} / 月
            </div>
          </div>
        </div>

        {showAddInvForm && (
          <form
            id="add-investment-form"
            onSubmit={handleAddInvestmentSubmit}
            style={{
              padding: 14,
              borderRadius: 12,
              background: 'var(--bg-subtle)',
              marginBottom: 14,
            }}
          >
            <div className="field-label" style={{ marginBottom: 8 }}>
              SBI証券の保有銘柄・NISA・iDeCoを追加
            </div>
            <div className="form-grid form-grid-3">
              <div className="field">
                <label className="field-label">区分</label>
                <select
                  className="select"
                  value={newInvCat}
                  onChange={(e) => setNewInvCat(e.target.value as InvestmentCategory)}
                >
                  <option value="stock">個別株</option>
                  <option value="nisa">NISA</option>
                  <option value="ideco">iDeCo（SBIベネフィット）</option>
                </select>
              </div>
              <div className="field">
                <label className="field-label">銘柄・ファンド名</label>
                <input
                  type="text"
                  className="input"
                  required
                  placeholder="例: ソニーG / eMAXIS Slim 全世界"
                  value={newInvName}
                  onChange={(e) => setNewInvName(e.target.value)}
                />
              </div>
              <div className="field">
                <label className="field-label">銘柄コード（任意）</label>
                <input
                  type="text"
                  className="input"
                  placeholder="例: 6758"
                  value={newInvTicker}
                  onChange={(e) => setNewInvTicker(e.target.value)}
                />
              </div>
              <div className="field">
                <label className="field-label">現在評価額（円）</label>
                <input
                  type="number"
                  min={0}
                  required
                  className="input tabular-nums"
                  placeholder="例: 350000"
                  value={newInvValue}
                  onChange={(e) => setNewInvValue(e.target.value)}
                />
              </div>
              <div className="field">
                <label className="field-label">買付元本（円）</label>
                <input
                  type="number"
                  min={0}
                  className="input tabular-nums"
                  placeholder="未入力なら評価額と同額"
                  value={newInvCost}
                  onChange={(e) => setNewInvCost(e.target.value)}
                />
              </div>
              <div className="field">
                <label className="field-label">毎月積立額（円・任意）</label>
                <input
                  type="number"
                  min={0}
                  className="input tabular-nums"
                  placeholder="例: 50000"
                  value={newInvMonthly}
                  onChange={(e) => setNewInvMonthly(e.target.value)}
                />
              </div>
            </div>
            <div style={{ marginTop: 10, display: 'flex', gap: 8 }}>
              <button type="submit" className="btn btn-primary btn-sm">
                <Plus size={14} />
                登録する
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setShowAddInvForm(false)}
              >
                キャンセル
              </button>
            </div>
          </form>
        )}

        <div className="filter-tabs" role="tablist" aria-label="投資カテゴリフィルタ" style={{ marginBottom: 12 }}>
          {(
            [
              ['all', `すべて (${activeInvestments.length})`],
              ['stock', '個別株'],
              ['nisa', 'NISA'],
              ['ideco', 'iDeCo'],
            ] as const
          ).map(([catKey, catLabel]) => (
            <button
              key={catKey}
              type="button"
              className={`filter-tab ${invCatFilter === catKey ? 'active' : ''}`}
              onClick={() => setInvCatFilter(catKey)}
            >
              {catLabel}
            </button>
          ))}
        </div>

        <div className="list-stack">
          {(() => {
            const filteredInvs = activeInvestments.filter(
              (inv) => invCatFilter === 'all' || inv.category === invCatFilter,
            );
            if (filteredInvs.length === 0) {
              return (
                <div
                  style={{
                    padding: '16px 14px',
                    borderRadius: 10,
                    background: 'var(--bg-subtle)',
                    fontSize: 13,
                    color: 'var(--ink-secondary)',
                  }}
                >
                  まだ銘柄・積立が登録されていません。上の「銘柄・積立を追加」または「スクショで一括更新」から登録できます。
                </div>
              );
            }
            return filteredInvs.map((inv) => {
              const gain = inv.currentValue - inv.costBasis;
              const gainPct =
                inv.costBasis > 0 ? Math.round((gain / inv.costBasis) * 1000) / 10 : null;
              const isEditing = editingInvId === inv.id;

              return (
                <div key={inv.id} className="list-row list-row-white" style={{ display: 'block' }}>
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                    }}
                  >
                    <div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                        <span
                          className={`pill ${
                            inv.category === 'nisa'
                              ? 'pill-safe'
                              : inv.category === 'ideco'
                                ? 'pill-husband'
                                : 'pill-neutral'
                          }`}
                        >
                          {INV_CAT_LABELS[inv.category]}
                        </span>
                        <span style={{ fontWeight: 700, fontSize: 15 }}>{inv.name}</span>
                        {inv.ticker && <span className="pill pill-neutral">{inv.ticker}</span>}
                        {inv.monthlyContribution && inv.monthlyContribution > 0 && (
                          <span className="pill pill-neutral tabular-nums">
                            毎月 {formatYen(inv.monthlyContribution)}
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 4 }}>
                        {inv.broker} ／ 買付元本 {formatYen(inv.costBasis)} ／ 損益{' '}
                        <strong
                          className="tabular-nums"
                          style={{ color: gain >= 0 ? 'var(--safe)' : 'var(--danger)' }}
                        >
                          {formatYen(gain, { showSign: true })} ({formatPercentSigned(gainPct)})
                        </strong>
                        {inv.note ? ` · ${inv.note}` : ''}
                      </div>
                    </div>

                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                      {isEditing ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <input
                            type="number"
                            min={0}
                            className="input tabular-nums"
                            style={{ width: 130, padding: '4px 8px' }}
                            value={editingInvVal}
                            onChange={(e) => setEditingInvVal(e.target.value)}
                          />
                          <button
                            type="button"
                            className="btn btn-xs btn-primary"
                            onClick={() => {
                              const nextVal = Number(editingInvVal.replace(/[^0-9]/g, ''));
                              if (Number.isFinite(nextVal)) {
                                onUpdateInvestment(inv.id, { currentValue: nextVal });
                              }
                              setEditingInvId(null);
                            }}
                          >
                            保存
                          </button>
                          <button
                            type="button"
                            className="btn btn-xs btn-secondary"
                            onClick={() => setEditingInvId(null)}
                          >
                            取消
                          </button>
                        </div>
                      ) : (
                        <>
                          <span className="tabular-nums" style={{ fontSize: 19, fontWeight: 700 }}>
                            {formatYen(inv.currentValue)}
                          </span>
                          <button
                            type="button"
                            className="btn btn-xs btn-secondary"
                            onClick={() => {
                              setEditingInvId(inv.id);
                              setEditingInvVal(String(inv.currentValue));
                            }}
                          >
                            <Edit3 size={13} />
                            評価額を更新
                          </button>
                          <button
                            type="button"
                            className="btn btn-xs btn-danger-soft"
                            onClick={() => onDeleteInvestment(inv.id)}
                            aria-label={`${inv.name}を削除`}
                          >
                            <Trash2 size={13} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            });
          })()}
        </div>
      </section>

      {/* 2. Credit Cards & Withdrawal Safety Check */}
      <section className="card">
        <div className="card-header">
          <h3 className="card-title">
            <CreditCard size={18} />
            クレジットカード請求＆引き落とし口座チェック
          </h3>
          <button
            id="open-email-import-btn"
            type="button"
            className="btn btn-xs btn-secondary"
            onClick={onOpenEmailImport}
          >
            <Mail size={13} />
            請求メール本文から取込
          </button>
        </div>

        <div className="two-col-grid">
          {creditCards.map((card) => {
            const bill = state.cardBills
              .filter((b) => b.accountId === card.id && b.status === 'scheduled')
              .sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
            const bankSafety = safeties.find(
              (s) => s.bankAccount.id === card.withdrawalAccountId,
            );

            return (
              <div
                key={card.id}
                className={`account-card ${
                  bankSafety?.status === 'danger' ? 'danger-border' : ''
                }`}
              >
                <div className="account-card-head">
                  <div>
                    <div className="account-name">{card.name}</div>
                    <div className="account-sub">{card.subtitle}</div>
                  </div>
                  <span
                    className={`pill ${
                      card.owner === 'husband'
                        ? 'pill-husband'
                        : card.owner === 'wife'
                          ? 'pill-wife'
                          : 'pill-shared'
                    }`}
                  >
                    {card.owner === 'husband'
                      ? state.coupleNames.husband
                      : card.owner === 'wife'
                        ? state.coupleNames.wife
                        : '共通'}
                  </span>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div className="field">
                    <label
                      htmlFor={`card-bank-select-${card.id}`}
                      className="field-label"
                    >
                      引き落とし口座
                    </label>
                    <select
                      id={`card-bank-select-${card.id}`}
                      className="select"
                      value={card.withdrawalAccountId ?? ''}
                      onChange={(e) =>
                        onUpdateAccount(card.id, { withdrawalAccountId: e.target.value })
                      }
                    >
                      {bankAccounts.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}（残高 {formatYen(latestMap[b.id]?.balance ?? 0)}）
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="list-row">
                    <div>
                      <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                        次回引き落とし予定
                        {bill ? `（${formatShortDateJP(bill.dueDate)}）` : ''}
                      </div>
                      <div className="tabular-nums" style={{ fontSize: 21, fontWeight: 700 }}>
                        {bill ? formatYen(bill.amount) : '未登録'}
                      </div>
                    </div>

                    {bankSafety && bill && (
                      <div style={{ textAlign: 'right' }}>
                        <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                          引落後見込み
                        </div>
                        <div
                          className="tabular-nums"
                          style={{
                            fontSize: 15,
                            fontWeight: 700,
                            color:
                              bankSafety.projectedAfterAll < 0
                                ? 'var(--danger)'
                                : bankSafety.projectedAfterAll < 30000
                                  ? 'var(--warning)'
                                  : 'var(--safe)',
                          }}
                        >
                          {formatYen(bankSafety.projectedAfterAll, { showSign: true })}
                        </div>
                      </div>
                    )}
                  </div>

                  {!bill ? (
                    <div
                      style={{
                        fontSize: 12,
                        color: 'var(--ink-secondary)',
                      }}
                    >
                      次回の請求予定が未登録です（スクショまたは手入力で登録できます）
                    </div>
                  ) : (
                    bankSafety && (
                      <div
                        style={{
                          fontSize: 12,
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                          color:
                            bankSafety.status === 'danger'
                              ? 'var(--danger)'
                              : bankSafety.status === 'warning'
                                ? 'var(--warning)'
                                : 'var(--safe)',
                          fontWeight: 600,
                        }}
                      >
                        {bankSafety.status === 'danger' ? (
                          <>
                            <AlertTriangle size={14} />
                            <span>
                              {bankSafety.bankAccount.shortName}が{' '}
                              {formatYen(bankSafety.shortfallAmount)} 不足しています
                            </span>
                          </>
                        ) : (
                          <>
                            <CheckCircle2 size={14} />
                            <span>{bankSafety.bankAccount.shortName} の残高で引き落とし可能です</span>
                          </>
                        )}
                      </div>
                    )
                  )}
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
                  <button
                    type="button"
                    className="btn btn-xs btn-primary"
                    onClick={() => onOpenScreenshot(card.id)}
                  >
                    <Camera size={13} />
                    スクショ読取
                  </button>
                  <button
                    type="button"
                    className="btn btn-xs btn-secondary"
                    onClick={() =>
                      onOpenManualModal('card_bill', card.id, bill?.amount, bill?.dueDate)
                    }
                  >
                    <Edit3 size={13} />
                    請求額を更新
                  </button>
                  {bill && (
                    <button
                      type="button"
                      className="btn btn-xs btn-secondary"
                      onClick={() => onMarkCardBillPaid(bill.id)}
                    >
                      <Check size={13} />
                      引落済みにする
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 3. Bank Account List & Snapshot History */}
      <section className="card">
        <div className="card-header">
          <h3 className="card-title">銀行口座別の残高と記録履歴</h3>
        </div>

        <div className="list-stack">
          {safeties.map((safety) => {
            const acc = safety.bankAccount;
            const history = getAccountSnapshotsSorted(state.snapshots, acc.id);
            const isOpen = expandedHistoryId === acc.id;

            return (
              <div key={acc.id} className="list-row list-row-white" style={{ display: 'block' }}>
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontWeight: 700, fontSize: 15 }}>{acc.name}</span>
                      <span
                        className={`pill ${
                          acc.owner === 'husband'
                            ? 'pill-husband'
                            : acc.owner === 'wife'
                              ? 'pill-wife'
                              : 'pill-shared'
                        }`}
                      >
                        {acc.owner === 'husband'
                          ? state.coupleNames.husband
                          : acc.owner === 'wife'
                            ? state.coupleNames.wife
                            : '共通'}
                      </span>
                      {acc.excludeFromTotal && <span className="pill pill-neutral">集計除外</span>}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 2 }}>
                      {safety.totalRequired > 0
                        ? `引落予定合計 ${formatYen(safety.totalRequired)}（残高差引 ${formatYen(
                            safety.projectedAfterAll,
                            { showSign: true },
                          )}）`
                        : 'この口座からの直近引き落とし予定なし'}
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                    <span className="tabular-nums" style={{ fontSize: 20, fontWeight: 700 }}>
                      {formatYen(safety.currentBalance)}
                    </span>
                    <button
                      type="button"
                      className="btn btn-xs btn-primary"
                      onClick={() => onOpenScreenshot(acc.id)}
                    >
                      スクショ
                    </button>
                    <button
                      type="button"
                      className="btn btn-xs btn-secondary"
                      onClick={() =>
                        onOpenManualModal('balance', acc.id, safety.currentBalance)
                      }
                    >
                      手入力
                    </button>
                    <button
                      id={`toggle-exclude-${acc.id}`}
                      type="button"
                      className="btn btn-xs btn-secondary"
                      onClick={() =>
                        onUpdateAccount(acc.id, { excludeFromTotal: !acc.excludeFromTotal })
                      }
                    >
                      {acc.excludeFromTotal ? '集計に含める' : '集計から除外'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-xs btn-secondary"
                      onClick={() => setExpandedHistoryId(isOpen ? null : acc.id)}
                      aria-expanded={isOpen}
                    >
                      履歴({history.length})
                      {isOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                    </button>
                  </div>
                </div>

                {isOpen && (
                  <div
                    style={{
                      marginTop: 12,
                      paddingTop: 12,
                      borderTop: '1px solid var(--border-subtle)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                    }}
                  >
                    {history.length === 0 ? (
                      <div style={{ fontSize: 13, color: 'var(--ink-muted)' }}>
                        まだ残高の記録がありません。
                      </div>
                    ) : (
                      history.slice(0, 12).map((snap) => (
                        <div
                          key={snap.id}
                          style={{
                            display: 'flex',
                            flexWrap: 'wrap',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 8,
                            fontSize: 13,
                            padding: '6px 10px',
                            borderRadius: 8,
                            background: 'var(--bg-subtle)',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span className="tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                              {new Date(snap.recordedAt).toLocaleDateString('ja-JP')}
                            </span>
                            <span className="pill pill-neutral">
                              {SOURCE_LABELS[snap.source] ?? snap.source}
                            </span>
                            <span style={{ color: 'var(--ink-muted)' }}>
                              記録:{' '}
                              {snap.recordedBy === 'husband'
                                ? state.coupleNames.husband
                                : state.coupleNames.wife}
                            </span>
                            {snap.note && (
                              <span style={{ color: 'var(--ink-secondary)' }}>· {snap.note}</span>
                            )}
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <strong className="tabular-nums">{formatYen(snap.balance)}</strong>
                            <button
                              type="button"
                              className="btn btn-xs btn-danger-soft"
                              onClick={() => onDeleteSnapshot(snap.id)}
                              aria-label="履歴を削除"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
