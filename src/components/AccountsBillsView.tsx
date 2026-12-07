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
  Trash2,
} from 'lucide-react';
import {
  buildBalanceHistorySeries,
  buildYoYComparisonSeries,
  calculateWithdrawalSafety,
  calculateYoYOverview,
  formatPercentSigned,
  formatShortDateJP,
  formatYen,
  getAccountSnapshotsSorted,
  getLatestBalances,
} from '../lib/finance';
import { Account, HouseholdState } from '../types/kakeibo';

interface AccountsBillsViewProps {
  state: HouseholdState;
  onOpenScreenshot: (preselectedAccountId?: string) => void;
  onOpenManualModal: (
    mode: 'balance' | 'card_bill',
    accountId: string,
    amount?: number,
    dueDate?: string,
  ) => void;
  onMarkCardBillPaid: (billId: string) => void;
  onDeleteSnapshot: (snapshotId: string) => void;
  onUpdateAccount: (accountId: string, patch: Partial<Account>) => void;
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
  seed: '初期データ',
};

export const AccountsBillsView: React.FC<AccountsBillsViewProps> = ({
  state,
  onOpenScreenshot,
  onOpenManualModal,
  onMarkCardBillPaid,
  onDeleteSnapshot,
  onUpdateAccount,
}) => {
  const [rangeMonths, setRangeMonths] = useState<6 | 12>(12);
  const [chartMode, setChartMode] = useState<'couple' | 'accounts' | 'yoy'>('couple');
  const [yoyTarget, setYoyTarget] = useState<string>('total');
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);

  const bankAccounts = useMemo(
    () => state.accounts.filter((a) => a.isActive && a.type === 'bank'),
    [state.accounts],
  );
  const creditCards = useMemo(
    () => state.accounts.filter((a) => a.isActive && a.type === 'credit_card'),
    [state.accounts],
  );

  const historySeries = useMemo(
    () => buildBalanceHistorySeries(state.accounts, state.snapshots, rangeMonths),
    [state.accounts, state.snapshots, rangeMonths],
  );

  const yoySeries = useMemo(
    () => buildYoYComparisonSeries(state.accounts, state.snapshots, rangeMonths, yoyTarget),
    [state.accounts, state.snapshots, rangeMonths, yoyTarget],
  );

  const yoyOverview = useMemo(
    () => calculateYoYOverview(state.accounts, state.snapshots),
    [state.accounts, state.snapshots],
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
      ),
    [state.accounts, state.snapshots, state.cardBills, state.fixedCosts],
  );

  const latestMap = useMemo(
    () => getLatestBalances(state.accounts, state.snapshots),
    [state.accounts, state.snapshots],
  );

  return (
    <div className="main-container">
      <div className="page-header">
        <div>
          <h2 className="page-title">口座残高推移・引き落とし管理</h2>
          <p className="page-subtitle">
            過去6ヶ月〜1年の残高トレンド、昨年同月比（YoY）、クレジットカード引き落とし前の残高チェック
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => onOpenScreenshot()}
        >
          <Camera size={16} />
          スクショで残高/請求を更新
        </button>
      </div>

      {/* 1. Balance Trend Chart (6M / 1Y + YoY Comparison) */}
      <section className="card">
        <div className="card-header">
          <h3 className="card-title">
            過去{rangeMonths === 12 ? '1年（12ヶ月）' : '6ヶ月'}の口座残高推移
          </h3>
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
                className={`filter-tab ${chartMode === 'couple' ? 'active' : ''}`}
                onClick={() => setChartMode('couple')}
              >
                夫婦別（積上）
              </button>
              <button
                id="chart-mode-accounts"
                type="button"
                className={`filter-tab ${chartMode === 'accounts' ? 'active' : ''}`}
                onClick={() => setChartMode('accounts')}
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
                style={{ width: 'auto', minWidth: 190, padding: '6px 10px' }}
                value={yoyTarget}
                onChange={(e) => setYoyTarget(e.target.value)}
              >
                <option value="total">世帯合計</option>
                <option value="husband">{state.coupleNames.husband}の口座合計</option>
                <option value="wife">{state.coupleNames.wife}の口座合計</option>
                {bankAccounts.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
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
            {chartMode === 'couple' ? (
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
            ) : chartMode === 'accounts' ? (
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
            ) : (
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
                世帯合計 昨年同月比（1年前との比較）
              </div>
              <div
                className="tabular-nums"
                style={{ fontSize: 14, fontWeight: 700, color: 'var(--ink-heading)', marginTop: 2 }}
              >
                現在 {formatYen(yoyOverview.currentTotal)} ／ 昨年同月{' '}
                {yoyOverview.lastYearTotal !== null ? formatYen(yoyOverview.lastYearTotal) : '記録なし'}
              </div>
            </div>
            {yoyOverview.diff !== null ? (
              <span
                className={`pill tabular-nums ${
                  yoyOverview.diff >= 0 ? 'pill-safe' : 'pill-danger'
                }`}
              >
                {formatYen(yoyOverview.diff, { showSign: true })}（
                {formatPercentSigned(yoyOverview.diffPct)}）
              </span>
            ) : (
              <span className="pill pill-neutral">昨年データなし</span>
            )}
          </div>

          <div className="yoy-mini-grid">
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

      {/* 2. Credit Cards & Withdrawal Safety Check */}
      <section className="card">
        <div className="card-header">
          <h3 className="card-title">
            <CreditCard size={18} />
            クレジットカード請求＆引き落とし口座チェック
          </h3>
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
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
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
