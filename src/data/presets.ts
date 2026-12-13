import {
  Account,
  BalanceSnapshot,
  CardBill,
  CategoryDef,
  CategoryId,
  FixedCostTemplate,
  HouseholdState,
  InvestmentAsset,
  InvestmentSnapshot,
  MonthlyBudget,
  Transaction,
  UtilityBill,
} from '../types/kakeibo';

export const CATEGORIES: CategoryDef[] = [
  { id: 'food', label: '食費', kind: 'expense', color: '#C45D3E' },
  { id: 'daily', label: '日用品', kind: 'expense', color: '#D98A4E' },
  { id: 'housing', label: '住居費', kind: 'expense', color: '#1B3B36' },
  { id: 'utilities', label: '水道光熱費', kind: 'expense', color: '#2F7D8C' },
  { id: 'telecom', label: '通信費', kind: 'expense', color: '#4A7C59' },
  { id: 'transport', label: '交通・車', kind: 'expense', color: '#5D7087' },
  { id: 'insurance', label: '医療・保険', kind: 'expense', color: '#8F6A4A' },
  { id: 'entertainment', label: '趣味・外食', kind: 'expense', color: '#B85D78' },
  { id: 'savings', label: '教育・積立', kind: 'expense', color: '#3E6B5C' },
  { id: 'other_expense', label: 'その他支出', kind: 'expense', color: '#7A817D' },
  { id: 'salary', label: '給与・賞与', kind: 'income', color: '#1F7A53' },
  { id: 'other_income', label: 'その他収入', kind: 'income', color: '#3B8270' },
];

export const EXPENSE_CATEGORIES = CATEGORIES.filter((c) => c.kind === 'expense');
export const INCOME_CATEGORIES = CATEGORIES.filter((c) => c.kind === 'income');

export function getCategoryDef(id: CategoryId): CategoryDef {
  return CATEGORIES.find((c) => c.id === id) ?? CATEGORIES[9];
}

export function createDefaultAccounts(timestamp = '2026-01-01T00:00:00.000Z'): Account[] {
  return [
    {
      id: 'acc-olive-bank',
      name: '三井住友銀行 Olive',
      shortName: 'Olive銀行',
      subtitle: '口座（夫）',
      owner: 'husband',
      type: 'bank',
      presetKey: 'olive_bank',
      color: '#1A7F5A',
      isActive: true,
      updatedAt: timestamp,
    },
    {
      id: 'acc-olive-card',
      name: 'Olive クレジット',
      shortName: 'Oliveクレカ',
      subtitle: 'クレジットモード（毎月26日引落）',
      owner: 'husband',
      type: 'credit_card',
      presetKey: 'olive_card',
      color: '#115E43',
      withdrawalAccountId: 'acc-olive-bank',
      closingDay: 31,
      paymentDay: 26,
      isActive: true,
      updatedAt: timestamp,
    },
    {
      id: 'acc-daishi-husband',
      name: '第四北越銀行（夫）',
      shortName: '第四北越（夫）',
      subtitle: '旧・第四銀行',
      owner: 'husband',
      type: 'bank',
      presetKey: 'daishi',
      color: '#1E6B7B',
      isActive: true,
      updatedAt: timestamp,
    },
    {
      id: 'acc-sbi-husband',
      name: '住信SBIネット銀行',
      shortName: '住信SBI',
      subtitle: '代表口座（夫）',
      owner: 'husband',
      type: 'bank',
      presetKey: 'sbi',
      color: '#2B5B84',
      isActive: true,
      updatedAt: timestamp,
    },
    {
      id: 'acc-daishi-wife',
      name: '第四北越銀行（妻）',
      shortName: '第四北越（妻）',
      subtitle: '旧・第四銀行',
      owner: 'wife',
      type: 'bank',
      presetKey: 'daishi',
      color: '#C45D3E',
      isActive: true,
      updatedAt: timestamp,
    },
    {
      id: 'acc-yucho-wife',
      name: 'ゆうちょ銀行（妻）',
      shortName: 'ゆうちょ（妻）',
      subtitle: '通常貯金',
      owner: 'wife',
      type: 'bank',
      presetKey: 'yucho',
      color: '#2E7D5B',
      isActive: true,
      updatedAt: timestamp,
    },
    {
      id: 'acc-dcard-wife',
      name: 'dカード GOLD（妻）',
      shortName: 'dカード GOLD',
      subtitle: 'ドコモゴールド（毎月10日引落）',
      owner: 'wife',
      type: 'credit_card',
      presetKey: 'dcard',
      color: '#B68938',
      withdrawalAccountId: 'acc-yucho-wife',
      closingDay: 15,
      paymentDay: 10,
      isActive: true,
      updatedAt: timestamp,
    },
  ];
}

export function createDefaultBudgets(timestamp = '2026-01-01T00:00:00.000Z'): MonthlyBudget[] {
  const limits: Array<[CategoryId, number]> = [
    ['food', 65000],
    ['daily', 15000],
    ['housing', 128000],
    ['utilities', 22000],
    ['telecom', 16000],
    ['transport', 18000],
    ['insurance', 15000],
    ['entertainment', 25000],
    ['savings', 50000],
    ['other_expense', 15000],
  ];
  return limits.map(([categoryId, limit]) => ({
    categoryId,
    limit,
    updatedAt: timestamp,
  }));
}

export function createZeroBudgets(timestamp = '2026-01-01T00:00:00.000Z'): MonthlyBudget[] {
  return EXPENSE_CATEGORIES.map((c) => ({
    categoryId: c.id,
    limit: 0,
    updatedAt: timestamp,
  }));
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatMonthOffset(base: Date, monthOffset: number): string {
  const d = new Date(base.getFullYear(), base.getMonth() + monthOffset, 1);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

function formatDateInMonth(base: Date, monthOffset: number, day: number, hour = 10): string {
  const d = new Date(base.getFullYear(), base.getMonth() + monthOffset, 1);
  const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  const safeDay = Math.min(Math.max(day, 1), lastDay);
  const out = new Date(d.getFullYear(), d.getMonth(), safeDay, hour, 0, 0, 0);
  return out.toISOString();
}

function formatYmdInMonth(base: Date, monthOffset: number, day: number): string {
  const d = new Date(base.getFullYear(), base.getMonth() + monthOffset, 1);
  const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  const safeDay = Math.min(Math.max(day, 1), lastDay);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(safeDay)}`;
}

function nextUpcomingDueDate(base: Date, paymentDay: number): { dueDate: string; billingMonth: string } {
  const todayDay = base.getDate();
  const offset = todayDay <= paymentDay ? 0 : 1;
  const dueDate = formatYmdInMonth(base, offset, paymentDay);
  const billingMonth = formatMonthOffset(base, offset);
  return { dueDate, billingMonth };
}

export function createDefaultInvestments(ts = '2026-01-01T00:00:00.000Z'): InvestmentAsset[] {
  return [
    {
      id: 'inv-demo-stock-1',
      category: 'stock',
      name: 'トヨタ自動車',
      ticker: '7203',
      shares: 100,
      owner: 'husband',
      broker: 'SBI証券',
      currentValue: 295000,
      costBasis: 250000,
      isActive: true,
      note: '特定口座（日本株）',
      updatedAt: ts,
    },
    {
      id: 'inv-demo-stock-2',
      category: 'stock',
      name: 'NTT（日本電信電話）',
      ticker: '9432',
      shares: 1500,
      owner: 'husband',
      broker: 'SBI証券',
      currentValue: 234000,
      costBasis: 210000,
      isActive: true,
      note: '特定口座（日本株）',
      updatedAt: ts,
    },
    {
      id: 'inv-demo-stock-3',
      category: 'stock',
      name: '三菱UFJフィナンシャルG',
      ticker: '8306',
      shares: 200,
      owner: 'husband',
      broker: 'SBI証券',
      currentValue: 366000,
      costBasis: 280000,
      isActive: true,
      note: '特定口座（日本株）',
      updatedAt: ts,
    },
    {
      id: 'inv-demo-nisa',
      category: 'nisa',
      name: 'SBI証券 NISA（投資信託）',
      owner: 'husband',
      broker: 'SBI証券',
      currentValue: 1120000,
      costBasis: 960000,
      monthlyContribution: 50000,
      isActive: true,
      note: 'つみたて投資枠（毎月5万円）',
      updatedAt: ts,
    },
    {
      id: 'inv-demo-ideco',
      category: 'ideco',
      name: 'SBI iDeCo（SBIベネフィット）',
      owner: 'husband',
      broker: 'SBIベネフィット',
      currentValue: 645000,
      costBasis: 552000,
      monthlyContribution: 23000,
      isActive: true,
      note: '個人型確定拠出年金（毎月2.3万円）',
      updatedAt: ts,
    },
  ];
}

export function createBlankHouseholdState(now = new Date()): HouseholdState {
  const ts = now.toISOString();
  return {
    coupleNames: { husband: '私', wife: '妻' },
    accounts: createDefaultAccounts(ts),
    snapshots: [],
    cardBills: [],
    fixedCosts: [],
    transactions: [],
    budgets: createZeroBudgets(ts),
    investments: [],
    investmentSnapshots: [],
    utilityBills: [],
    deletedIds: {},
    updatedAt: ts,
  };
}

export function createDemoHouseholdState(now = new Date()): HouseholdState {
  const ts = now.toISOString();
  const accounts = createDefaultAccounts(ts);

  // 24 months of historical snapshots across all 5 bank accounts (enables 1-year & YoY comparison)
  const historySeries: Array<{
    accountId: string;
    recordedBy: 'husband' | 'wife';
    balances: number[];
  }> = [
    {
      accountId: 'acc-olive-bank',
      recordedBy: 'husband',
      balances: [
        340000, 355000, 362000, 378000, 390000, 415000, 430000, 422000, 445000, 460000, 478000, 495000,
        488000, 502000, 515000, 520000, 532000, 525000, 540000, 568000, 612000, 595000, 642000, 685000,
      ],
    },
    {
      accountId: 'acc-daishi-husband',
      recordedBy: 'husband',
      balances: [
        220000, 225000, 232000, 238000, 245000, 250000, 258000, 262000, 270000, 276000, 282000, 290000,
        294000, 298000, 304000, 308000, 312000, 310000, 315000, 328000, 336000, 349000, 355000, 368000,
      ],
    },
    {
      accountId: 'acc-sbi-husband',
      recordedBy: 'husband',
      balances: [
        620000, 645000, 668000, 690000, 715000, 740000, 765000, 790000, 812000, 835000, 860000, 885000,
        905000, 928000, 950000, 972000, 995000, 1005000, 1020000, 1065000, 1110000, 1152000, 1196000, 1240000,
      ],
    },
    {
      accountId: 'acc-daishi-wife',
      recordedBy: 'wife',
      balances: [
        295000, 300000, 308000, 312000, 318000, 325000, 330000, 335000, 342000, 348000, 354000, 360000,
        364000, 366000, 370000, 372000, 375000, 374000, 378000, 386000, 395000, 402000, 412000, 420000,
      ],
    },
    {
      accountId: 'acc-yucho-wife',
      recordedBy: 'wife',
      balances: [
        165000, 158000, 172000, 160000, 155000, 168000, 152000, 148000, 162000, 156000, 149000, 158000,
        151000, 146000, 154000, 149000, 144000, 148000, 145000, 138000, 129000, 142000, 116000, 100000,
      ],
    },
  ];

  const snapshots: BalanceSnapshot[] = [];
  historySeries.forEach((series) => {
    const lastIdx = series.balances.length - 1;
    series.balances.forEach((balance, idx) => {
      const monthOffset = idx - lastIdx; // -23 .. 0
      const iso =
        monthOffset === 0
          ? new Date(now.getTime() - 1000 * 60 * 60 * 3).toISOString()
          : formatDateInMonth(now, monthOffset, 25);
      snapshots.push({
        id: `snap-demo-${series.accountId}-${idx}`,
        accountId: series.accountId,
        balance,
        recordedAt: iso,
        recordedBy: series.recordedBy,
        source: idx === lastIdx ? 'screenshot_ai' : 'seed',
        note: idx === lastIdx ? 'アプリ残高スクショより記録' : undefined,
        updatedAt: iso,
      });
    });
  });

  const oliveDue = nextUpcomingDueDate(now, 26);
  const dcardDue = nextUpcomingDueDate(now, 10);

  const cardBills: CardBill[] = [
    {
      id: 'bill-demo-olive',
      accountId: 'acc-olive-card',
      billingMonth: oliveDue.billingMonth,
      amount: 74800,
      dueDate: oliveDue.dueDate,
      status: 'scheduled',
      recordedBy: 'husband',
      source: 'screenshot_ai',
      note: 'Vpassお支払い予定額より',
      updatedAt: ts,
    },
    {
      id: 'bill-demo-dcard',
      accountId: 'acc-dcard-wife',
      billingMonth: dcardDue.billingMonth,
      amount: 118400,
      dueDate: dcardDue.dueDate,
      status: 'scheduled',
      recordedBy: 'wife',
      source: 'screenshot_ai',
      note: 'dカードアプリ請求確定額より（家電購入含む）',
      updatedAt: ts,
    },
  ];

  // Ensure direct bank debits don't clash with the intentional ¥18,400 shortfall on acc-yucho-wife
  const safeDayForOliveDirect = Math.min(28, Math.max(now.getDate() + 1, 27));
  const safeDayForDaishiWifeDirect = Math.min(28, Math.max(now.getDate() + 1, 28));

  const fixedCosts: FixedCostTemplate[] = [
    {
      id: 'fc-demo-rent',
      title: '家賃・共益費',
      amount: 128000,
      categoryId: 'housing',
      owner: 'shared',
      accountId: 'acc-olive-bank',
      dayOfMonth: safeDayForOliveDirect,
      isActive: true,
      note: '三井住友銀行 Olive 口座引落',
      updatedAt: ts,
    },
    {
      id: 'fc-demo-utilities',
      title: '電気・ガス・水道（目安）',
      amount: 18500,
      categoryId: 'utilities',
      owner: 'shared',
      accountId: 'acc-olive-card',
      dayOfMonth: 26,
      isActive: true,
      note: 'Olive クレジット払い',
      updatedAt: ts,
    },
    {
      id: 'fc-demo-telecom',
      title: 'ドコモ携帯・ドコモ光（2人分）',
      amount: 14200,
      categoryId: 'telecom',
      owner: 'shared',
      accountId: 'acc-dcard-wife',
      dayOfMonth: 10,
      isActive: true,
      note: 'dカード GOLD 払い',
      updatedAt: ts,
    },
    {
      id: 'fc-demo-insurance',
      title: '夫婦医療・生命保険',
      amount: 9600,
      categoryId: 'insurance',
      owner: 'wife',
      accountId: 'acc-daishi-wife',
      dayOfMonth: safeDayForDaishiWifeDirect,
      isActive: true,
      note: '第四北越銀行（妻）引落',
      updatedAt: ts,
    },
    {
      id: 'fc-demo-nisa',
      title: 'つみたてNISA・将来積立',
      amount: 50000,
      categoryId: 'savings',
      owner: 'husband',
      accountId: 'acc-sbi-husband',
      dayOfMonth: 1,
      isActive: true,
      note: '住信SBIネット銀行 自動積立',
      updatedAt: ts,
    },
    {
      id: 'fc-demo-sub',
      title: '動画・音楽・クラウドサブスク',
      amount: 4800,
      categoryId: 'entertainment',
      owner: 'shared',
      accountId: 'acc-olive-card',
      dayOfMonth: 26,
      isActive: true,
      note: 'Olive クレジット払い',
      updatedAt: ts,
    },
  ];

  // Current month transactions: 3 fixed costs already applied, leaving 3 pending for 1-tap test
  const transactions: Transaction[] = [
    {
      id: 'tx-demo-salary-h',
      type: 'income',
      title: '給与振込（私）',
      amount: 310000,
      date: formatYmdInMonth(now, 0, 25),
      categoryId: 'salary',
      owner: 'husband',
      accountId: 'acc-olive-bank',
      createdBy: 'husband',
      updatedAt: ts,
    },
    {
      id: 'tx-demo-salary-w',
      type: 'income',
      title: '給与振込（妻）',
      amount: 215000,
      date: formatYmdInMonth(now, 0, 25),
      categoryId: 'salary',
      owner: 'wife',
      accountId: 'acc-daishi-wife',
      createdBy: 'wife',
      updatedAt: ts,
    },
    {
      id: 'tx-demo-fc-rent',
      type: 'expense',
      title: '家賃・共益費',
      amount: 128000,
      date: formatYmdInMonth(now, 0, safeDayForOliveDirect),
      categoryId: 'housing',
      owner: 'shared',
      accountId: 'acc-olive-bank',
      fixedCostId: 'fc-demo-rent',
      createdBy: 'husband',
      updatedAt: ts,
    },
    {
      id: 'tx-demo-fc-nisa',
      type: 'expense',
      title: 'つみたてNISA・将来積立',
      amount: 50000,
      date: formatYmdInMonth(now, 0, 1),
      categoryId: 'savings',
      owner: 'husband',
      accountId: 'acc-sbi-husband',
      fixedCostId: 'fc-demo-nisa',
      createdBy: 'husband',
      updatedAt: ts,
    },
    {
      id: 'tx-demo-fc-ins',
      type: 'expense',
      title: '夫婦医療・生命保険',
      amount: 9600,
      date: formatYmdInMonth(now, 0, safeDayForDaishiWifeDirect),
      categoryId: 'insurance',
      owner: 'wife',
      accountId: 'acc-daishi-wife',
      fixedCostId: 'fc-demo-insurance',
      createdBy: 'wife',
      updatedAt: ts,
    },
    {
      id: 'tx-demo-food-1',
      type: 'expense',
      title: '週末まとめ買い（スーパー）',
      amount: 14800,
      date: formatYmdInMonth(now, 0, Math.min(now.getDate(), 28)),
      categoryId: 'food',
      owner: 'shared',
      accountId: 'acc-olive-card',
      createdBy: 'wife',
      updatedAt: ts,
    },
    {
      id: 'tx-demo-daily-1',
      type: 'expense',
      title: 'ドラッグストア日用品',
      amount: 6400,
      date: formatYmdInMonth(now, 0, Math.max(1, Math.min(now.getDate() - 1, 28))),
      categoryId: 'daily',
      owner: 'wife',
      accountId: 'acc-dcard-wife',
      createdBy: 'wife',
      updatedAt: ts,
    },
    {
      id: 'tx-demo-food-2',
      type: 'expense',
      title: '夫婦ランチ＆カフェ',
      amount: 5200,
      date: formatYmdInMonth(now, 0, Math.max(1, Math.min(now.getDate() - 2, 28))),
      categoryId: 'entertainment',
      owner: 'shared',
      accountId: 'acc-olive-card',
      createdBy: 'husband',
      updatedAt: ts,
    },
  ];

  const investments = createDefaultInvestments(ts);
  const investmentHistorySeries: Array<{
    investmentId: string;
    values: number[];
  }> = [
    {
      investmentId: 'inv-demo-stock-1',
      values: [
        198000, 204000, 210000, 215000, 222000, 228000, 234000, 230000, 238000, 242000, 248000, 252000,
        256000, 260000, 265000, 268000, 272000, 275000, 278000, 282000, 286000, 289000, 292000, 295000,
      ],
    },
    {
      investmentId: 'inv-demo-stock-2',
      values: [
        182000, 185000, 188000, 192000, 195000, 198000, 201000, 204000, 206000, 209000, 211000, 214000,
        216000, 218000, 220000, 221000, 223000, 225000, 227000, 228000, 230000, 231000, 233000, 234000,
      ],
    },
    {
      investmentId: 'inv-demo-stock-3',
      values: [
        225000, 232000, 240000, 248000, 255000, 262000, 270000, 275000, 282000, 288000, 295000, 302000,
        308000, 315000, 322000, 328000, 334000, 340000, 345000, 350000, 354000, 358000, 362000, 366000,
      ],
    },
    {
      investmentId: 'inv-demo-nisa',
      values: [
        410000, 440000, 470000, 502000, 535000, 568000, 600000, 632000, 664000, 696000, 728000, 760000,
        792000, 824000, 856000, 888000, 920000, 952000, 982000, 1012000, 1040000, 1068000, 1095000, 1120000,
      ],
    },
    {
      investmentId: 'inv-demo-ideco',
      values: [
        280000, 295000, 310000, 325000, 340000, 356000, 372000, 388000, 404000, 420000, 436000, 452000,
        468000, 484000, 500000, 516000, 532000, 548000, 564000, 580000, 596000, 612000, 628000, 645000,
      ],
    },
  ];

  const investmentSnapshots: InvestmentSnapshot[] = [];
  investmentHistorySeries.forEach((series) => {
    const lastIdx = series.values.length - 1;
    series.values.forEach((value, idx) => {
      const monthOffset = idx - lastIdx;
      const iso =
        monthOffset === 0
          ? new Date(now.getTime() - 1000 * 60 * 60 * 2).toISOString()
          : formatDateInMonth(now, monthOffset, 25);
      investmentSnapshots.push({
        id: `inv-snap-demo-${series.investmentId}-${idx}`,
        investmentId: series.investmentId,
        value,
        recordedAt: iso,
        recordedBy: 'husband',
        source: idx === lastIdx ? 'screenshot_ai' : 'seed',
        updatedAt: iso,
      });
    });
  });

  const utilityBills: UtilityBill[] = [];
  for (let offset = -12; offset <= 0; offset++) {
    const bm = formatMonthOffset(now, offset);
    const monthNum = Number(bm.split('-')[1]);
    // 電気（東北電力・毎月）: 冬高めの合成推移
    const seasonalElec = [14800, 14200, 12500, 10200, 9100, 9400, 11800, 13200, 11400, 9600, 10800, 12600][monthNum - 1];
    const elecUsage = Math.round(seasonalElec / 34);
    utilityBills.push({
      id: `util-demo-elec-${bm}`,
      kind: 'electricity',
      providerName: '東北電力',
      billingMonth: bm,
      amount: seasonalElec,
      coveredMonths: 1,
      usageValue: elecUsage,
      usageUnit: 'kWh',
      dueDate: formatYmdInMonth(now, offset, 26),
      accountId: 'acc-olive-card',
      status: 'paid',
      recordedBy: 'husband',
      source: 'email',
      note: 'デモ用サンプル（東北電力）',
      updatedAt: ts,
    });

    // ガス（毎月）
    const seasonalGas = [8400, 8100, 7200, 5800, 4900, 4400, 4100, 3900, 4300, 5200, 6400, 7600][monthNum - 1];
    utilityBills.push({
      id: `util-demo-gas-${bm}`,
      kind: 'gas',
      providerName: 'ガス（検針票）',
      billingMonth: bm,
      amount: seasonalGas,
      coveredMonths: 1,
      usageValue: Math.round(seasonalGas / 160),
      usageUnit: 'm3',
      dueDate: formatYmdInMonth(now, offset, 27),
      accountId: '',
      status: 'paid',
      recordedBy: 'wife',
      source: 'screenshot_ocr',
      note: 'デモ用サンプル（郵便検針票）',
      updatedAt: ts,
    });

    // 水道（2ヶ月に1回：偶数月請求サンプル）
    if (monthNum % 2 === 0) {
      const waterAmount = 7400 + (monthNum === 8 ? 800 : 0);
      utilityBills.push({
        id: `util-demo-water-${bm}`,
        kind: 'water',
        providerName: '水道局（2ヶ月分）',
        billingMonth: bm,
        amount: waterAmount,
        coveredMonths: 2,
        usageValue: 36,
        usageUnit: 'm3',
        dueDate: formatYmdInMonth(now, offset, 27),
        accountId: '',
        status: 'paid',
        recordedBy: 'wife',
        source: 'screenshot_ocr',
        note: 'デモ用サンプル（2ヶ月分郵便）',
        updatedAt: ts,
      });
    }
  }

  return {
    coupleNames: { husband: '私', wife: '妻' },
    accounts,
    snapshots,
    cardBills,
    fixedCosts,
    transactions,
    budgets: createDefaultBudgets(ts),
    investments,
    investmentSnapshots,
    utilityBills,
    deletedIds: {},
    updatedAt: ts,
  };
}
