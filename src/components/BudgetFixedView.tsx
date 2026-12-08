import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  CalendarCheck2,
  ChevronLeft,
  ChevronRight,
  Plus,
  PlusCircle,
  Trash2,
} from 'lucide-react';
import {
  CATEGORIES,
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  getCategoryDef,
} from '../data/presets';
import {
  calculateMonthlySummary,
  formatMonthJP,
  formatShortDateJP,
  formatYen,
  getCurrentMonth,
  getPendingFixedCostsForMonth,
  getTodayISO,
  shiftMonth,
} from '../lib/finance';
import { CategoryId, FixedCostTemplate, HouseholdState, Owner } from '../types/kakeibo';

interface BudgetFixedViewProps {
  state: HouseholdState;
  onAddTransaction: (input: {
    type: 'expense' | 'income';
    title: string;
    amount: number;
    date: string;
    categoryId: CategoryId;
    owner: Owner;
    accountId?: string;
  }) => void;
  onDeleteTransaction: (txId: string) => void;
  onApplyFixedCosts: (month: string) => void;
  onAddFixedCost: (input: Omit<FixedCostTemplate, 'id' | 'updatedAt'>) => void;
  onUpdateFixedCost: (id: string, patch: Partial<FixedCostTemplate>) => void;
  onDeleteFixedCost: (id: string) => void;
  onUpdateBudget: (categoryId: CategoryId, limit: number) => void;
}

export const BudgetFixedView: React.FC<BudgetFixedViewProps> = ({
  state,
  onAddTransaction,
  onDeleteTransaction,
  onApplyFixedCosts,
  onAddFixedCost,
  onUpdateFixedCost,
  onDeleteFixedCost,
  onUpdateBudget,
}) => {
  const [selectedMonth, setSelectedMonth] = useState(getCurrentMonth());
  const [editingBudgetCat, setEditingBudgetCat] = useState<CategoryId | null>(null);
  const [budgetDraft, setBudgetDraft] = useState('');

  // Quick transaction form
  const [txType, setTxType] = useState<'expense' | 'income'>('expense');
  const [txTitle, setTxTitle] = useState('');
  const [txAmount, setTxAmount] = useState('');
  const [txDate, setTxDate] = useState(getTodayISO());
  const [txCategory, setTxCategory] = useState<CategoryId>('food');
  const [txOwner, setTxOwner] = useState<Owner>('shared');
  const [txAccountId, setTxAccountId] = useState(state.accounts[0]?.id ?? '');

  // Fixed cost creation toggle
  const [showNewFixedForm, setShowNewFixedForm] = useState(false);
  const [fcTitle, setFcTitle] = useState('');
  const [fcAmount, setFcAmount] = useState('');
  const [fcCategory, setFcCategory] = useState<CategoryId>('utilities');
  const [fcOwner, setFcOwner] = useState<Owner>('shared');
  const [fcAccountId, setFcAccountId] = useState(state.accounts[0]?.id ?? '');
  const [fcDay, setFcDay] = useState('27');

  const summary = useMemo(
    () => calculateMonthlySummary(state.transactions, state.budgets, selectedMonth),
    [state.transactions, state.budgets, selectedMonth],
  );

  const pendingFixed = useMemo(
    () => getPendingFixedCostsForMonth(state.fixedCosts, state.transactions, selectedMonth),
    [state.fixedCosts, state.transactions, selectedMonth],
  );

  const monthTransactions = useMemo(
    () =>
      state.transactions
        .filter((t) => t.date.startsWith(selectedMonth))
        .sort((a, b) => b.date.localeCompare(a.date)),
    [state.transactions, selectedMonth],
  );

  const chartData = useMemo(
    () =>
      summary.categories
        .filter((c) => c.spent > 0 || c.budget > 0)
        .map((c) => ({
          name: c.label,
          支出: c.spent,
          予算: c.budget,
          color: c.color,
        })),
    [summary.categories],
  );

  const handleTxSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number(txAmount);
    if (!txTitle.trim() || !Number.isFinite(amount) || amount <= 0) return;
    onAddTransaction({
      type: txType,
      title: txTitle.trim(),
      amount,
      date: txDate,
      categoryId: txCategory,
      owner: txOwner,
      accountId: txAccountId || undefined,
    });
    setTxTitle('');
    setTxAmount('');
  };

  const handleAddFixedSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number(fcAmount);
    const dayOfMonth = Math.min(31, Math.max(1, Number(fcDay) || 25));
    if (!fcTitle.trim() || !Number.isFinite(amount) || amount <= 0 || !fcAccountId) return;
    onAddFixedCost({
      title: fcTitle.trim(),
      amount,
      categoryId: fcCategory,
      owner: fcOwner,
      accountId: fcAccountId,
      dayOfMonth,
      isActive: true,
    });
    setFcTitle('');
    setFcAmount('');
    setShowNewFixedForm(false);
  };

  const handleChangeMonth = (delta: number) => {
    setSelectedMonth((prev) => {
      const next = shiftMonth(prev, delta);
      const current = getCurrentMonth();
      setTxDate(next === current ? getTodayISO() : `${next}-01`);
      return next;
    });
  };

  const pendingTotal = pendingFixed.reduce((sum, f) => sum + f.amount, 0);

  return (
    <div className="main-container">
      {/* Header + Month Selector */}
      <div className="page-header">
        <div>
          <h2 className="page-title">月次収支・予算・固定費</h2>
          <p className="page-subtitle">
            毎月の予算進捗、カテゴリ別グラフ、固定費のワンタップ一括登録
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => handleChangeMonth(-1)}
            aria-label="前月"
          >
            <ChevronLeft size={16} />
          </button>
          <span
            id="budget-selected-month"
            className="tabular-nums"
            style={{ fontWeight: 700, fontSize: 16, minWidth: 100, textAlign: 'center' }}
          >
            {formatMonthJP(selectedMonth)}
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => handleChangeMonth(1)}
            aria-label="翌月"
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      {/* 1. Monthly KPIs */}
      <section className="card">
        <div className="kpi-grid">
          <div className="kpi-box">
            <div className="kpi-label">収入合計</div>
            <div
              id="monthly-income-total"
              className="kpi-value tabular-nums"
              style={{ color: 'var(--safe)' }}
            >
              {formatYen(summary.incomeTotal)}
            </div>
          </div>
          <div className="kpi-box">
            <div className="kpi-label">支出合計</div>
            <div id="monthly-expense-total" className="kpi-value tabular-nums">
              {formatYen(summary.expenseTotal)}
            </div>
          </div>
          <div className="kpi-box">
            <div className="kpi-label">月間収支（黒字/赤字）</div>
            <div
              className="kpi-value tabular-nums"
              style={{ color: summary.netCashFlow >= 0 ? 'var(--safe)' : 'var(--danger)' }}
            >
              {formatYen(summary.netCashFlow, { showSign: true })}
            </div>
          </div>
        </div>
      </section>

      {/* 2. Fixed Costs One-Tap Batch Registration */}
      <section className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">
              <CalendarCheck2 size={18} />
              固定費テンプレート（毎月一括登録）
            </h3>
            <p className="page-subtitle">
              家賃・光熱費・通信費・保険などをワンタップで今月の支出に記録できます
            </p>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button
              id="toggle-new-fixed-cost-btn"
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setShowNewFixedForm((v) => !v)}
            >
              <Plus size={15} />
              固定費を追加
            </button>
            <button
              id="apply-fixed-costs-btn"
              type="button"
              className={`btn btn-sm ${
                pendingFixed.length > 0
                  ? 'btn-primary'
                  : state.fixedCosts.length === 0
                    ? 'btn-secondary'
                    : 'btn-safe'
              }`}
              disabled={pendingFixed.length === 0}
              onClick={() => onApplyFixedCosts(selectedMonth)}
            >
              <PlusCircle size={15} />
              {pendingFixed.length > 0
                ? `今月の固定費を一括登録（${pendingFixed.length}件・${formatYen(pendingTotal)}）`
                : state.fixedCosts.length === 0
                  ? '固定費テンプレート未登録'
                  : '今月分は登録済み ✓'}
            </button>
          </div>
        </div>

        {showNewFixedForm && (
          <form
            onSubmit={handleAddFixedSubmit}
            style={{
              padding: 14,
              borderRadius: 12,
              background: 'var(--bg-subtle)',
              marginBottom: 14,
            }}
          >
            <div className="form-grid form-grid-3">
              <div className="field">
                <label className="field-label">項目名</label>
                <input
                  type="text"
                  required
                  className="input"
                  placeholder="例: 水道代・駐車場"
                  value={fcTitle}
                  onChange={(e) => setFcTitle(e.target.value)}
                />
              </div>
              <div className="field">
                <label className="field-label">金額（円）</label>
                <input
                  type="number"
                  required
                  min={1}
                  className="input tabular-nums"
                  placeholder="12000"
                  value={fcAmount}
                  onChange={(e) => setFcAmount(e.target.value)}
                />
              </div>
              <div className="field">
                <label className="field-label">カテゴリ</label>
                <select
                  className="select"
                  value={fcCategory}
                  onChange={(e) => setFcCategory(e.target.value as CategoryId)}
                >
                  {EXPENSE_CATEGORIES.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label className="field-label">支払元の口座・カード</label>
                <select
                  className="select"
                  value={fcAccountId}
                  onChange={(e) => setFcAccountId(e.target.value)}
                >
                  {state.accounts
                    .filter((a) => a.isActive)
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                </select>
              </div>
              <div className="field">
                <label className="field-label">負担</label>
                <select
                  className="select"
                  value={fcOwner}
                  onChange={(e) => setFcOwner(e.target.value as Owner)}
                >
                  <option value="shared">共通</option>
                  <option value="husband">{state.coupleNames.husband}</option>
                  <option value="wife">{state.coupleNames.wife}</option>
                </select>
              </div>
              <div className="field">
                <label className="field-label">毎月の引落日</label>
                <input
                  type="number"
                  min={1}
                  max={31}
                  className="input tabular-nums"
                  value={fcDay}
                  onChange={(e) => setFcDay(e.target.value)}
                />
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setShowNewFixedForm(false)}
              >
                キャンセル
              </button>
              <button type="submit" className="btn btn-primary btn-sm">
                追加する
              </button>
            </div>
          </form>
        )}

        <div className="list-stack">
          {state.fixedCosts.length === 0 ? (
            <div
              style={{
                padding: '16px 14px',
                borderRadius: 10,
                background: 'var(--bg-subtle)',
                fontSize: 13,
                color: 'var(--ink-secondary)',
              }}
            >
              まだ固定費が登録されていません。上の「固定費を追加」から家賃・光熱費・通信費などを登録できます。
            </div>
          ) : (
            state.fixedCosts.map((fc) => {
              const acc = state.accounts.find((a) => a.id === fc.accountId);
              const cat = getCategoryDef(fc.categoryId);
              const alreadyApplied = state.transactions.some(
                (t) => t.date.startsWith(selectedMonth) && t.fixedCostId === fc.id,
              );
              return (
                <div key={fc.id} className="list-row">
                  <div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                      <span style={{ fontWeight: 700 }}>{fc.title}</span>
                      <span className="pill pill-neutral">{cat.label}</span>
                      {alreadyApplied ? (
                        <span className="pill pill-safe">今月登録済</span>
                      ) : fc.isActive ? (
                        <span className="pill pill-warning">今月未登録</span>
                      ) : (
                        <span className="pill pill-neutral">停止中</span>
                      )}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 2 }}>
                      支払元: {acc?.name ?? '未設定'} ／ 毎月{fc.dayOfMonth}日
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <strong className="tabular-nums" style={{ fontSize: 16 }}>
                      {formatYen(fc.amount)}
                    </strong>
                    <button
                      type="button"
                      className="btn btn-xs btn-secondary"
                      onClick={() => onUpdateFixedCost(fc.id, { isActive: !fc.isActive })}
                    >
                      {fc.isActive ? '停止' : '再開'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-xs btn-danger-soft"
                      onClick={() => onDeleteFixedCost(fc.id)}
                      aria-label="固定費を削除"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* 3. Category Chart & Budget Progress */}
      <div className="two-col-grid">
        <section className="card">
          <div className="card-header">
            <h3 className="card-title">カテゴリ別支出グラフ</h3>
          </div>
          <div className="chart-box" id="category-budget-chart">
            {chartData.length === 0 ? (
              <div
                style={{
                  height: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '0 16px',
                  textAlign: 'center',
                  fontSize: 13,
                  color: 'var(--ink-secondary)',
                }}
              >
                支出や予算を登録するとカテゴリ別グラフが表示されます
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={chartData}
                  layout="vertical"
                  margin={{ top: 4, right: 16, left: 6, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E6E1D6" />
                  <XAxis
                    type="number"
                    tickFormatter={(v) => `${Math.round(Number(v) / 10000)}万`}
                    tick={{ fontSize: 12, fill: '#5C6560' }}
                  />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={84}
                    tick={{ fontSize: 12, fill: '#252E2B' }}
                  />
                  <Tooltip
                    formatter={(v: unknown) => formatYen(Number(v ?? 0))}
                    contentStyle={{ borderRadius: 12, border: '1px solid #E6E1D6', fontSize: 13 }}
                  />
                  <Bar dataKey="支出" radius={[0, 6, 6, 0]}>
                    {chartData.map((entry, idx) => (
                      <Cell key={idx} fill={entry.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </section>

        <section className="card">
          <div className="card-header">
            <h3 className="card-title">カテゴリ別予算の進捗</h3>
          </div>
          <div className="list-stack">
            {summary.categories.map((cat) => (
              <div key={cat.categoryId} style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    fontSize: 13,
                  }}
                >
                  <span style={{ fontWeight: 700 }}>{cat.label}</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className="tabular-nums" style={{ fontSize: 13 }}>
                      <strong style={{ color: cat.isOver ? 'var(--danger)' : 'var(--ink-heading)' }}>
                        {formatYen(cat.spent)}
                      </strong>{' '}
                      / {formatYen(cat.budget)}
                    </span>
                    {editingBudgetCat === cat.categoryId ? (
                      <form
                        style={{ display: 'inline-flex', gap: 4 }}
                        onSubmit={(e) => {
                          e.preventDefault();
                          onUpdateBudget(cat.categoryId, Number(budgetDraft) || 0);
                          setEditingBudgetCat(null);
                        }}
                      >
                        <input
                          type="number"
                          className="input"
                          style={{ width: 92, padding: '3px 6px', fontSize: 12 }}
                          value={budgetDraft}
                          onChange={(e) => setBudgetDraft(e.target.value)}
                          autoFocus
                        />
                        <button type="submit" className="btn btn-xs btn-primary">
                          保存
                        </button>
                      </form>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-xs btn-secondary"
                        onClick={() => {
                          setEditingBudgetCat(cat.categoryId);
                          setBudgetDraft(String(cat.budget));
                        }}
                      >
                        予算編集
                      </button>
                    )}
                  </div>
                </div>
                <div className="progress-track">
                  <div
                    className="progress-fill"
                    style={{
                      width: `${Math.min(100, cat.percentage)}%`,
                      background: cat.isOver ? 'var(--danger)' : cat.color,
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* 4. Quick Add Expense/Income + Monthly Transactions */}
      <div className="two-col-grid">
        <section className="card">
          <div className="card-header">
            <h3 className="card-title">日々の支出・収入を追加</h3>
          </div>
          <form onSubmit={handleTxSubmit} className="form-grid">
            <div className="filter-tabs">
              <button
                type="button"
                className={`filter-tab ${txType === 'expense' ? 'active' : ''}`}
                onClick={() => {
                  setTxType('expense');
                  setTxCategory('food');
                }}
              >
                支出
              </button>
              <button
                type="button"
                className={`filter-tab ${txType === 'income' ? 'active' : ''}`}
                onClick={() => {
                  setTxType('income');
                  setTxCategory('salary');
                }}
              >
                収入
              </button>
            </div>

            <div className="form-grid form-grid-2">
              <div className="field">
                <label className="field-label">内容</label>
                <input
                  type="text"
                  required
                  className="input"
                  placeholder={txType === 'expense' ? '例: スーパー買い物' : '例: 給与・賞与'}
                  value={txTitle}
                  onChange={(e) => setTxTitle(e.target.value)}
                />
              </div>
              <div className="field">
                <label className="field-label">金額（円）</label>
                <input
                  type="number"
                  required
                  min={1}
                  className="input tabular-nums"
                  placeholder="3500"
                  value={txAmount}
                  onChange={(e) => setTxAmount(e.target.value)}
                />
              </div>
            </div>

            <div className="form-grid form-grid-3">
              <div className="field">
                <label className="field-label">日付</label>
                <input
                  type="date"
                  required
                  className="input"
                  value={txDate}
                  onChange={(e) => setTxDate(e.target.value)}
                />
              </div>
              <div className="field">
                <label className="field-label">カテゴリ</label>
                <select
                  className="select"
                  value={txCategory}
                  onChange={(e) => setTxCategory(e.target.value as CategoryId)}
                >
                  {(txType === 'expense' ? EXPENSE_CATEGORIES : INCOME_CATEGORIES).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label className="field-label">負担・担当</label>
                <select
                  className="select"
                  value={txOwner}
                  onChange={(e) => setTxOwner(e.target.value as Owner)}
                >
                  <option value="shared">共通</option>
                  <option value="husband">{state.coupleNames.husband}</option>
                  <option value="wife">{state.coupleNames.wife}</option>
                </select>
              </div>
            </div>

            <div className="field">
              <label className="field-label">口座・カード（任意）</label>
              <select
                className="select"
                value={txAccountId}
                onChange={(e) => setTxAccountId(e.target.value)}
              >
                <option value="">指定なし</option>
                {state.accounts
                  .filter((a) => a.isActive)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
              </select>
            </div>

            <button type="submit" className="btn btn-primary">
              <Plus size={16} />
              明細を記録する
            </button>
          </form>
        </section>

        <section className="card">
          <div className="card-header">
            <h3 className="card-title">
              {formatMonthJP(selectedMonth)} の記録一覧（{monthTransactions.length}件）
            </h3>
          </div>
          {monthTransactions.length === 0 ? (
            <div style={{ fontSize: 14, color: 'var(--ink-muted)', padding: '16px 0' }}>
              この月の記録はまだありません。上の「固定費を一括登録」または左のフォームから記録できます。
            </div>
          ) : (
            <div className="list-stack" style={{ maxHeight: 390, overflowY: 'auto' }}>
              {monthTransactions.map((tx) => {
                const cat = CATEGORIES.find((c) => c.id === tx.categoryId);
                const acc = state.accounts.find((a) => a.id === tx.accountId);
                return (
                  <div key={tx.id} className="list-row">
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span className="tabular-nums" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                          {formatShortDateJP(tx.date)}
                        </span>
                        <span style={{ fontWeight: 700, fontSize: 14 }}>{tx.title}</span>
                        {tx.fixedCostId && <span className="pill pill-shared">固定費</span>}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                        {cat?.label ?? 'その他'}
                        {acc ? ` · ${acc.shortName}` : ''}
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <strong
                        className="tabular-nums"
                        style={{
                          color: tx.type === 'income' ? 'var(--safe)' : 'var(--ink-heading)',
                        }}
                      >
                        {tx.type === 'income' ? '+' : ''}
                        {formatYen(tx.amount)}
                      </strong>
                      <button
                        type="button"
                        className="btn btn-xs btn-danger-soft"
                        onClick={() => onDeleteTransaction(tx.id)}
                        aria-label="明細を削除"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
