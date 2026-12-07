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
  isActive: boolean;
  updatedAt: string;
}

export type InputSource = 'screenshot_ai' | 'screenshot_ocr' | 'manual' | 'seed';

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

export interface FixedCostTemplate {
  id: string;
  title: string;
  amount: number;
  categoryId: CategoryId;
  owner: Owner;
  accountId: string;
  dayOfMonth: number;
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
  deletedIds: Record<string, string>;
  updatedAt: string;
}

export interface WithdrawalSafetyItem {
  id: string;
  kind: 'card_bill' | 'fixed_cost';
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

export interface ScreenshotAnalysisResult {
  engine: 'gemini' | 'ocr' | 'manual';
  recordType: 'bank_balance' | 'card_bill';
  detectedPreset: BankPresetKey;
  suggestedAccountId: string;
  amount: number | null;
  candidates: Array<{
    amount: number;
    label: string;
    score: number;
  }>;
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
