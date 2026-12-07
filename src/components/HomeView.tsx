import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Camera,
  CheckCircle2,
  CreditCard,
  Edit3,
  PlusCircle,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  calculateMonthlyAssetChange,
  calculateMonthlySummary,
  calculateWithdrawalSafety,
  calculateYoYOverview,
  formatMonthJP,
  formatPercentSigned,
  formatRelativeTimeJP,
  formatShortDateJP,
  formatYen,
  getCurrentMonth,
  getLatestBalances,
  getPendingFixedCostsForMonth,
} from '../lib/finance';
import { HouseholdState } from '../types/kakeibo';
import { NavTab } from './Navigation';

interface HomeViewProps {
  state: HouseholdState;
  onOpenScreenshot: (preselectedAccountId?: string) => void;
  onOpenManualModal: (mode: 'balance' | 'card_bill', accountId: string, amount?: number) => void;
  onNavigate: (tab: NavTab) => void;
  onApplyFixedCosts: (month: string) => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  state,
  onOpenScreenshot,
  onOpenManualModal,
  onNavigate,
  onApplyFixedCosts,
}) => {
  const [ownerFilter, setOwnerFilter] = useState<'all' | 'husband' | 'wife'>('all');
  const currentMonth = getCurrentMonth();

  const assetOverview = useMemo(
    () => calculateMonthlyAssetChange(state.accounts, state.snapshots),
    [state.accounts, state.snapshots],
  );

  const yoyOverview = useMemo(
    () => calculateYoYOverview(state.accounts, state.snapshots),
    [state.accounts, state.snapshots],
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

  const monthlySummary = useMemo(
    () => calculateMonthlySummary(state.transactions, state.budgets, currentMonth),
    [state.transactions, state.budgets, currentMonth],
  );

  const pendingFixed = useMemo(
    () => getPendingFixedCostsForMonth(state.fixedCosts, state.transactions, currentMonth),
    [state.fixedCosts, state.transactions, currentMonth],
  );

  const dangerList = safeties.filter((s) => s.status === 'danger');
  const warningList = safeties.filter((s) => s.status === 'warning');

  const activeBanksAll = state.accounts.filter((a) => a.isActive && a.type === 'bank');
  const husbandBankCount = activeBanksAll.filter((a) => a.owner === 'husband').length;
  const wifeBankCount = activeBanksAll.filter((a) => a.owner === 'wife').length;
  const sharedBankCount = activeBanksAll.filter((a) => a.owner === 'shared').length;

  const bankAccounts = activeBanksAll.filter(
    (a) => ownerFilter === 'all' || a.owner === ownerFilter,
  );
  const creditCards = state.accounts.filter(
    (a) =>
      a.isActive &&
      a.type === 'credit_card' &&
      (ownerFilter === 'all' || a.owner === ownerFilter),
  );

  const husbandPct =
    assetOverview.currentTotal > 0
      ? Math.round((assetOverview.husbandTotal / assetOverview.currentTotal) * 100)
      : sharedBankCount > 0
        ? 34
        : 50;
  const wifePct =
    assetOverview.currentTotal > 0
      ? sharedBankCount > 0
        ? Math.round((assetOverview.wifeTotal / assetOverview.currentTotal) * 100)
        : 100 - husbandPct
      : sharedBankCount > 0
        ? 33
        : 50;
  const sharedPct = Math.max(0, 100 - husbandPct - wifePct);

  return (
    <div className="main-container">
      {/* 1. Hero Household Balance Card */}
      <section className="hero-card" aria-label="世帯合計残高">
        <div className="hero-top">
          <div>
            <div className="hero-label">夫婦の銀行口座 合計残高</div>
            <div className="hero-amount tabular-nums">
              {formatYen(assetOverview.currentTotal)}
            </div>
            {(assetOverview.change !== null || yoyOverview.diff !== null) && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {assetOverview.change !== null && (
                  <div className="hero-delta tabular-nums">
                    {assetOverview.change >= 0 ? <TrendingUp size={14} /> : <TrendingDown size={14} />}
                    <span>前月末比 {formatYen(assetOverview.change, { showSign: true })}</span>
                  </div>
                )}
                {yoyOverview.diff !== null && (
                  <div id="hero-yoy-delta" className="hero-delta tabular-nums">
                    {yoyOverview.diff >= 0 ? <TrendingUp size={14} /> : <TrendingDown size={14} />}
                    <span>
                      昨年同月比 {formatYen(yoyOverview.diff, { showSign: true })} (
                      {formatPercentSigned(yoyOverview.diffPct)})
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          <button
            id="home-hero-screenshot-btn"
            type="button"
            className="btn btn-light"
            onClick={() => onOpenScreenshot()}
          >
            <Camera size={16} />
            スクショで残高更新
          </button>
        </div>

        <div className="hero-split-bar" aria-hidden="true">
          <div className="hero-split-husband" style={{ width: `${husbandPct}%` }} />
          <div className="hero-split-wife" style={{ width: `${wifePct}%` }} />
          {sharedBankCount > 0 && (
            <div style={{ width: `${sharedPct}%`, background: '#88C49B', height: '100%' }} />
          )}
        </div>

        <div className="hero-split-legend">
          <span className="legend-item tabular-nums">
            <span className="legend-dot" style={{ background: '#67B7C7' }} />
            {state.coupleNames.husband}（{husbandBankCount}口座）: {formatYen(assetOverview.husbandTotal)}
          </span>
          <span className="legend-item tabular-nums">
            <span className="legend-dot" style={{ background: '#E8967A' }} />
            {state.coupleNames.wife}（{wifeBankCount}口座）: {formatYen(assetOverview.wifeTotal)}
          </span>
          {sharedBankCount > 0 && (
            <span className="legend-item tabular-nums">
              <span className="legend-dot" style={{ background: '#88C49B' }} />
              共通（{sharedBankCount}口座）: {formatYen(assetOverview.sharedTotal)}
            </span>
          )}
        </div>
      </section>

      {/* 2. Priority Withdrawal Shortfall Alert */}
      {dangerList.length > 0 ? (
        <section
          id="shortfall-alert-panel"
          className="alert-panel danger"
          aria-live="polite"
          aria-label="引き落とし残高不足アラート"
        >
          {dangerList.map((item) => (
            <div key={item.bankAccount.id} className="alert-row">
              <div>
                <div className="alert-title">
                  <AlertTriangle size={18} />
                  <span>
                    {item.bankAccount.name} が{' '}
                    <span className="tabular-nums">{formatYen(item.shortfallAmount)}</span>{' '}
                    不足する見込みです
                  </span>
                </div>
                <div className="alert-detail tabular-nums">
                  現在残高 {formatYen(item.currentBalance)} ／ 引き落とし予定合計{' '}
                  {formatYen(item.totalRequired)}（
                  {item.items
                    .map((i) => `${formatShortDateJP(i.dueDate)} ${i.title} ${formatYen(i.amount)}`)
                    .join('・')}
                  ）
                </div>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => onOpenScreenshot(item.bankAccount.id)}
                >
                  <Camera size={14} />
                  スクショで更新
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-secondary"
                  onClick={() =>
                    onOpenManualModal('balance', item.bankAccount.id, item.currentBalance)
                  }
                >
                  <Edit3 size={14} />
                  残高を手動更新
                </button>
              </div>
            </div>
          ))}
        </section>
      ) : warningList.length > 0 ? (
        <section className="alert-panel warning" aria-label="残高余裕わずかのお知らせ">
          {warningList.map((item) => (
            <div key={item.bankAccount.id} className="alert-row">
              <div>
                <div className="alert-title">
                  <AlertTriangle size={18} />
                  <span>
                    {item.bankAccount.name} の引き落とし後残高が{' '}
                    <span className="tabular-nums">{formatYen(item.projectedAfterAll)}</span>{' '}
                    になります（3万円未満）
                  </span>
                </div>
                <div className="alert-detail tabular-nums">
                  現在残高 {formatYen(item.currentBalance)} − 予定 {formatYen(item.totalRequired)}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm btn-secondary"
                onClick={() => onNavigate('accounts')}
              >
                詳細を確認
              </button>
            </div>
          ))}
        </section>
      ) : (
        <section id="withdrawal-safe-panel" className="alert-panel safe" aria-label="引き落とし安全確認">
          <div className="alert-row">
            <div className="alert-title">
              <CheckCircle2 size={18} />
              <span>予定されているクレジットカード・固定費の引き落としはすべて安心です</span>
            </div>
            <button
              type="button"
              className="btn btn-xs btn-secondary"
              onClick={() => onNavigate('accounts')}
            >
              引き落とし予定を見る
            </button>
          </div>
        </section>
      )}

      {/* 3. Bank Accounts Overview */}
      <section className="card">
        <div className="card-header">
          <h2 className="card-title">銀行口座別の残高</h2>
          <div className="filter-tabs" role="tablist" aria-label="口座所有者フィルタ">
            <button
              type="button"
              className={`filter-tab ${ownerFilter === 'all' ? 'active' : ''}`}
              onClick={() => setOwnerFilter('all')}
            >
              すべて
            </button>
            <button
              type="button"
              className={`filter-tab ${ownerFilter === 'husband' ? 'active' : ''}`}
              onClick={() => setOwnerFilter('husband')}
            >
              {state.coupleNames.husband}
            </button>
            <button
              type="button"
              className={`filter-tab ${ownerFilter === 'wife' ? 'active' : ''}`}
              onClick={() => setOwnerFilter('wife')}
            >
              {state.coupleNames.wife}
            </button>
          </div>
        </div>

        <div className="accounts-grid">
          {bankAccounts.map((acc) => {
            const info = latestMap[acc.id];
            const safety = safeties.find((s) => s.bankAccount.id === acc.id);
            const ownerLabel =
              acc.owner === 'husband'
                ? state.coupleNames.husband
                : acc.owner === 'wife'
                  ? state.coupleNames.wife
                  : '共通';
            const ownerClass =
              acc.owner === 'husband'
                ? 'pill-husband'
                : acc.owner === 'wife'
                  ? 'pill-wife'
                  : 'pill-shared';

            return (
              <div
                key={acc.id}
                className={`account-card ${safety?.status === 'danger' ? 'danger-border' : ''}`}
              >
                <div>
                  <div className="account-card-head">
                    <div>
                      <div className="account-name">{acc.name}</div>
                      <div className="account-sub">{acc.subtitle}</div>
                    </div>
                    <span className={`pill ${ownerClass}`}>{ownerLabel}</span>
                  </div>

                  <div style={{ marginTop: 12 }}>
                    <div className="account-balance tabular-nums">
                      {formatYen(info?.balance ?? 0)}
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                      {safety?.status === 'danger' && (
                        <span className="pill pill-danger tabular-nums">
                          引落 {formatYen(safety.shortfallAmount)} 不足
                        </span>
                      )}
                      {safety?.status === 'warning' && (
                        <span className="pill pill-warning tabular-nums">
                          引落後 {formatYen(safety.projectedAfterAll)}
                        </span>
                      )}
                      {safety?.status === 'safe' && (
                        <span className="pill pill-safe tabular-nums">
                          引落予定 {formatYen(safety.totalRequired)} 安心
                        </span>
                      )}
                      {info?.delta !== null && info?.delta !== undefined && info.delta !== 0 && (
                        <span className="pill pill-neutral tabular-nums">
                          前回比 {formatYen(info.delta, { showSign: true })}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="account-foot">
                  <span>更新: {formatRelativeTimeJP(info?.lastUpdatedAt ?? null)}</span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-xs btn-secondary"
                      onClick={() => onOpenManualModal('balance', acc.id, info?.balance)}
                    >
                      手入力
                    </button>
                    <button
                      type="button"
                      className="btn btn-xs btn-primary"
                      onClick={() => onOpenScreenshot(acc.id)}
                    >
                      スクショ
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 4. Credit Cards & Monthly Budget Preview */}
      <div className="two-col-grid">
        <section className="card">
          <div className="card-header">
            <h2 className="card-title">
              <CreditCard size={18} />
              クレジットカード引き落とし予定
            </h2>
            <button
              type="button"
              className="btn btn-xs btn-secondary"
              onClick={() => onNavigate('accounts')}
            >
              管理 <ArrowRight size={13} />
            </button>
          </div>

          <div className="list-stack">
            {creditCards.map((card) => {
              const bill = state.cardBills
                .filter((b) => b.accountId === card.id && b.status === 'scheduled')
                .sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
              const withdrawalBank = state.accounts.find((a) => a.id === card.withdrawalAccountId);
              const bankSafety = safeties.find(
                (s) => s.bankAccount.id === card.withdrawalAccountId,
              );

              return (
                <div key={card.id} className="list-row">
                  <div>
                    <div style={{ fontWeight: 700, color: 'var(--ink-heading)' }}>
                      {card.name}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                      引落口座: {withdrawalBank?.name ?? '未設定'}
                      {bill ? ` ／ ${formatShortDateJP(bill.dueDate)} 引落予定` : ''}
                    </div>
                  </div>

                  <div style={{ textAlign: 'right' }}>
                    <div className="tabular-nums" style={{ fontSize: 17, fontWeight: 700 }}>
                      {bill ? formatYen(bill.amount) : '請求未登録'}
                    </div>
                    {bill && bankSafety && (
                      <span
                        className={`pill ${
                          bankSafety.status === 'danger'
                            ? 'pill-danger'
                            : bankSafety.status === 'warning'
                              ? 'pill-warning'
                              : 'pill-safe'
                        }`}
                      >
                        {bankSafety.status === 'danger'
                          ? '残高不足注意'
                          : bankSafety.status === 'warning'
                            ? '残高やや少'
                            : '引落OK'}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="card">
          <div className="card-header">
            <h2 className="card-title">{formatMonthJP(currentMonth)} の家計サマリー</h2>
            <button
              type="button"
              className="btn btn-xs btn-secondary"
              onClick={() => onNavigate('budget')}
            >
              詳しく <ArrowRight size={13} />
            </button>
          </div>

          <div className="kpi-grid">
            <div className="kpi-box">
              <div className="kpi-label">今月の収入</div>
              <div className="kpi-value tabular-nums" style={{ color: 'var(--safe)' }}>
                {formatYen(monthlySummary.incomeTotal)}
              </div>
            </div>
            <div className="kpi-box">
              <div className="kpi-label">今月の支出</div>
              <div className="kpi-value tabular-nums">
                {formatYen(monthlySummary.expenseTotal)}
              </div>
            </div>
            <div className="kpi-box">
              <div className="kpi-label">収支差額</div>
              <div
                className="kpi-value tabular-nums"
                style={{
                  color: monthlySummary.netCashFlow >= 0 ? 'var(--safe)' : 'var(--danger)',
                }}
              >
                {formatYen(monthlySummary.netCashFlow, { showSign: true })}
              </div>
            </div>
          </div>

          <div
            style={{
              marginTop: 14,
              padding: '11px 14px',
              borderRadius: 12,
              background: pendingFixed.length > 0 ? 'var(--warning-bg)' : 'var(--safe-bg)',
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <div style={{ fontSize: 13, fontWeight: 600 }}>
              {pendingFixed.length > 0
                ? `今月まだ未登録の固定費が ${pendingFixed.length}件（${formatYen(
                    pendingFixed.reduce((s, f) => s + f.amount, 0),
                  )}）あります`
                : '今月の固定費テンプレートはすべて登録済みです'}
            </div>
            {pendingFixed.length > 0 ? (
              <button
                type="button"
                className="btn btn-xs btn-primary"
                onClick={() => onApplyFixedCosts(currentMonth)}
              >
                <PlusCircle size={13} />
                一括登録する
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-xs btn-secondary"
                onClick={() => onNavigate('budget')}
              >
                固定費管理
              </button>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
