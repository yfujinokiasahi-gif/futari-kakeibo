export type MemberRole = 'husband' | 'wife';
export type Owner = MemberRole | 'shared';
export type AccountType = 'bank' | 'credit_card';

export type BankPresetKey =
  | 'olive_bank'
  | 'olive_card'
  | 'daishi'
  | 'sbi'
  | 'yucho'
  | 'dcard'
  | 'other';

export type CategoryId =
  | 'food'
  | 'daily'
  | 'housing'
  | 'utilities'
  | 'telecom'
  | 'transport'
  | 'insurance'
  | 'entertainment'
  | 'savings'
  | 'other_expense'
  | 'salary'
  | 'other_income';

export interface CategoryDef {
  id: CategoryId;
  label: string;
  kind: 'expense' | 'income';
  color: string;
}

export interface Account {
  id: string;
  name: string;
  shortName: string;
  subtitle: string;
  owner: Owner;
  type: AccountType;
  presetKey: BankPresetKey;
  color: string;
  withdrawalAccountId?: string;
  closingDay?: number;
  paymentDay?: number;
  excludeFromTotal?: boolean;
  isActive: boolean;
  updatedAt: string;
}

export type InputSource = 'screenshot_ai' | 'screenshot_ocr' | 'manual' | 'email' | 'seed';

export type InvestmentCategory = 'stock' | 'nisa' | 'ideco';

export interface InvestmentAsset {
  id: string;
  category: InvestmentCategory;
  name: string;
  ticker?: string;
  shares?: number;
  owner: Owner;
  broker: string;
  currentValue: number;
  costBasis: number;
  monthlyContribution?: number;
  isActive: boolean;
  note?: string;
  updatedAt: string;
}

export interface InvestmentSnapshot {
  id: string;
  investmentId: string;
  value: number;
  costBasis?: number;
  recordedAt: string;
  recordedBy: MemberRole;
  source: InputSource;
  note?: string;
  updatedAt: string;
}

export interface BalanceSnapshot {
  id: string;
  accountId: string;
  balance: number;
  recordedAt: string;
  recordedBy: MemberRole;
  source: InputSource;
  note?: string;
  updatedAt: string;
}

export interface CardBill {
  id: string;
  accountId: string;
  billingMonth: string; // YYYY-MM
  amount: number;
  dueDate: string; // YYYY-MM-DD
  status: 'scheduled' | 'paid';
  recordedBy: MemberRole;
  source: InputSource;
  note?: string;
  updatedAt: string;
}

export type UtilityKind = 'electricity' | 'gas' | 'water';
export type BillingFrequency = 'monthly' | 'bimonthly';
export type BimonthlyParity = 'odd' | 'even';

export interface UtilityBill {
  id: string;
  kind: UtilityKind;
  providerName: string;
  billingMonth: string; // YYYY-MM
  amount: number;
  coveredMonths: 1 | 2;
  usageValue?: number;
  usageUnit?: 'kWh' | 'm3';
  dueDate?: string; // YYYY-MM-DD
  accountId?: string;
  status: 'scheduled' | 'paid';
  recordedBy: MemberRole;
  source: InputSource;
  note?: string;
  updatedAt: string;
}

export interface FixedCostTemplate {
  id: string;
  title: string;
  amount: number;
  categoryId: CategoryId;
  owner: Owner;
  accountId: string;
  dayOfMonth: number;
  frequency?: BillingFrequency;
  bimonthlyParity?: BimonthlyParity;
  isActive: boolean;
  note?: string;
  updatedAt: string;
}

export interface Transaction {
  id: string;
  type: 'expense' | 'income';
  title: string;
  amount: number;
  date: string; // YYYY-MM-DD
  categoryId: CategoryId;
  owner: Owner;
  accountId?: string;
  fixedCostId?: string;
  utilityBillId?: string;
  createdBy: MemberRole;
  updatedAt: string;
}

export interface MonthlyBudget {
  categoryId: CategoryId;
  limit: number;
  updatedAt: string;
}

export interface CoupleNames {
  husband: string;
  wife: string;
}

export interface HouseholdState {
  coupleNames: CoupleNames;
  accounts: Account[];
  snapshots: BalanceSnapshot[];
  cardBills: CardBill[];
  fixedCosts: FixedCostTemplate[];
  transactions: Transaction[];
  budgets: MonthlyBudget[];
  investments: InvestmentAsset[];
  investmentSnapshots: InvestmentSnapshot[];
  utilityBills: UtilityBill[];
  deletedIds: Record<string, string>;
  updatedAt: string;
}

export interface WithdrawalSafetyItem {
  id: string;
  kind: 'card_bill' | 'fixed_cost' | 'utility_bill';
  title: string;
  amount: number;
  dueDate: string;
  sourceAccountId: string;
}

export interface BankSafetySummary {
  bankAccount: Account;
  currentBalance: number;
  lastUpdatedAt: string | null;
  scheduledCardTotal: number;
  scheduledDirectFixedTotal: number;
  totalRequired: number;
  projectedAfterCards: number;
  projectedAfterAll: number;
  shortfallAmount: number;
  status: 'danger' | 'warning' | 'safe' | 'idle';
  items: WithdrawalSafetyItem[];
}

export interface CategoryBreakdownItem {
  categoryId: CategoryId;
  label: string;
  color: string;
  spent: number;
  budget: number;
  percentage: number;
  isOver: boolean;
}

export interface MonthlySummary {
  month: string;
  incomeTotal: number;
  expenseTotal: number;
  netCashFlow: number;
  husbandExpense: number;
  wifeExpense: number;
  sharedExpense: number;
  categories: CategoryBreakdownItem[];
}

export interface BatchDetectedItem {
  recordType: 'bank_balance' | 'card_bill' | 'investment_value' | 'utility_bill' | 'expense';
  accountId?: string;
  investmentId?: string;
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
  label: string;
  amount: number;
  dueDate?: string;
  billingMonth?: string;
  confidence: 'high' | 'medium' | 'low';
  note?: string;
}

export interface ScreenshotAnalysisResult {
  engine: 'gemini' | 'ocr' | 'manual';
  recordType: 'bank_balance' | 'card_bill' | 'utility_bill' | 'expense';
  detectedPreset: BankPresetKey;
  suggestedAccountId: string;
  amount: number | null;
  candidates: Array<{
    amount: number;
    label: string;
    score: number;
  }>;
  batchItems?: BatchDetectedItem[];
  dueDate?: string;
  billingMonth?: string;
  confidence: 'high' | 'medium' | 'low';
  rawText: string;
  summary: string;
}

export interface SyncConfig {
  supabaseUrl: string;
  supabaseAnonKey: string;
  syncCode: string;
  passcode: string;
  lastSyncedAt?: string;
  lastVersion?: number;
}

export type SyncStatus =
  | 'local_only'
  | 'connecting'
  | 'synced'
  | 'syncing'
  | 'offline'
  | 'error';

export interface LocalPreferences {
  activeMember: MemberRole;
  geminiApiKey: string;
  syncConfig: SyncConfig;
}
