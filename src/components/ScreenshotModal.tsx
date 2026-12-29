import React, { useRef, useState } from 'react';
import {
  Camera,
  Check,
  ImagePlus,
  Mail,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { EXPENSE_CATEGORIES } from '../data/presets';
import { BatchScreenshotInputItem } from '../hooks/useHouseholdStore';
import { parseBillingEmailText } from '../lib/emailParser';
import { getCurrentMonth, getTodayISO, UTILITY_META } from '../lib/finance';
import { parseOcrTextToBankData } from '../lib/ocrParser';
import {
  analyzeScreenshot,
  generateSampleBankScreenshot,
  SamplePresetId,
} from '../lib/screenshotAnalyzer';
import {
  Account,
  CategoryId,
  CoupleNames,
  InputSource,
  InvestmentAsset,
  MemberRole,
  Owner,
  ScreenshotAnalysisResult,
  UtilityKind,
} from '../types/kakeibo';

const NEW_INVESTMENT_VALUE = '__new__';

interface ScreenshotQueueItem {
  id: string;
  fileName: string;
  previewUrl: string;
  status: 'analyzing' | 'ready';
  progressPct: number;
  progressText: string;
  analysis: ScreenshotAnalysisResult | null;
  recordType: 'bank_balance' | 'card_bill' | 'investment_value' | 'utility_bill' | 'expense';
  accountId: string;
  investmentId: string;
  newInvestmentName: string;
  utilityKind: UtilityKind;
  providerName: string;
  billingMonth: string;
  coveredMonths: 1 | 2;
  usageStr: string;
  usageUnit: 'kWh' | 'm3';
  utilityStatus: 'scheduled' | 'paid';
  expenseTitle: string;
  categoryId: CategoryId;
  expenseOwner: Owner;
  transactionDate: string;
  amountStr: string;
  dueDate: string;
  noteOverride?: string;
}

interface EmailDraftRow {
  id: string;
  recordType: 'card_bill' | 'utility_bill';
  utilityKind?: UtilityKind;
  providerName?: string;
  billingMonth?: string;
  coveredMonths?: 1 | 2;
  usageValue?: number;
  usageUnit?: 'kWh' | 'm3';
  accountId: string;
  label: string;
  amountStr: string;
  dueDate: string;
  note: string;
}

interface ScreenshotModalProps {
  accounts: Account[];
  investments: InvestmentAsset[];
  coupleNames: CoupleNames;
  activeMember: MemberRole;
  geminiApiKey: string;
  preselectedAccountId?: string;
  initialTab?: 'screenshot' | 'email';
  onClose: () => void;
  onApplyItems: (items: BatchScreenshotInputItem[]) => void;
  onOpenAiSettings: () => void;
}

const SAMPLE_BUTTONS: Array<{ id: SamplePresetId; label: string; hintText: string }> = [
  {
    id: 'yucho',
    label: 'ゆうちょ銀行（残高 ¥150,000）',
    hintText: 'ゆうちょ通帳 通常貯金 現在高 150,000円',
  },
  {
    id: 'dcard',
    label: 'dカード GOLD（請求 ¥78,200）',
    hintText: 'dカード GOLD ご請求予定金額 78,200円 お支払い日：2026年12月10日',
  },
  {
    id: 'olive_bank',
    label: 'Olive銀行（残高 ¥712,500）',
    hintText: '三井住友銀行 Olive 普通預金残高 712,500円 Vポイント 1,420 pt',
  },
  {
    id: 'olive_card',
    label: 'Oliveクレカ（請求 ¥64,300）',
    hintText: 'Vpass Olive クレジットモード お支払い予定金額 64,300円 お支払日 2026/12/26',
  },
  {
    id: 'daishi',
    label: '第四北越銀行（残高 ¥438,000）',
    hintText: '第四北越銀行アプリ 普通預金 残高 438,000円',
  },
  {
    id: 'sbi',
    label: '住信SBI（残高 ¥1,285,000）',
    hintText: '住信SBIネット銀行 代表口座 普通預金 口座残高 1,285,000円',
  },
  {
    id: 'smbc_email',
    label: '三井住友銀行 引落メール（¥82,500）',
    hintText:
      '【三井住友銀行】口座引き落としの事前お知らせ\n口座引落予定日：2026年12月26日\n◆明細 1\n引落金額：82,500円\n内容 ： ミツイスミトモカード（カ',
  },
  {
    id: 'moneytree_list',
    label: 'Moneytree 一覧（4件一括）',
    hintText:
      'Moneytree 口座一覧\n三井住友銀行 Olive 715,000円\n第四北越銀行 435,000円\nゆうちょ銀行 162,000円\nSBI証券 NISA 1,180,000円',
  },
  {
    id: 'sbi_portfolio',
    label: 'SBI証券 資産一覧（5件一括）',
    hintText:
      'SBI証券 保有資産一覧\nトヨタ自動車(7203) 310,000円\nNTT(9432) 242,000円\n三菱UFJ(8306) 385,000円\nNISA 1,180,000円\nSBI iDeCo 670,000円',
  },
  {
    id: 'tohoku_electric',
    label: '東北電力（電気 ¥11,800）',
    hintText:
      '東北電力 よりそうeねっと\n2026年12月分 電気料金のお知らせ\nご請求予定金額 11,800円\n使用電力量 320 kWh\n引落予定日：2026年12月26日',
  },
  {
    id: 'tohoku_jisseki_12m',
    label: '東北電力 実績一覧（4ヶ月一括）',
    hintText:
      '電気ご使用実績\n東北電力\n2026年08月 205kWh 6,800円 618円 2026年08月25日\n2026年09月 188kWh 6,150円 559円 2026年09月25日\n2026年10月 196kWh 6,420円 583円 2026年10月26日\n2026年11月 240kWh 7,950円 722円 -',
  },
  {
    id: 'gas_slip',
    label: 'ガス検針票・郵便（¥6,400）',
    hintText:
      'ガスご使用量・料金のお知らせ（郵便）\n2026年12月分 都市ガス\n今回ご請求額 6,400円\nガスご使用量 38 m3\n納期限：2026年12月27日',
  },
  {
    id: 'water_slip',
    label: '水道検針票・2ヶ月分（¥7,800）',
    hintText:
      '上下水道使用量・料金のお知らせ\n11月〜12月分（2ヶ月分）\n今回ご請求予定額 7,800円\nご使用水量 36 m3\n納期限：2026年12月28日',
  },
  {
    id: 'car_repair_bill',
    label: '自動車整備・請求書（¥18,480）',
    hintText:
      '整備明細書（サンプル）\nサンプル自動車整備工場\n合計 16,800円\n消費税(10%) 1,680円\n総計 18,480円\n発行日 8年12月15日',
  },
];

const SYNTHETIC_SMBC_EMAIL = `件名: 【三井住友銀行】口座引き落としの事前お知らせ
口座引落予定日： 2026年12月26日

◆明細 1
引落金額： 82,500円
内容 ： ミツイスミトモカード（カ`;

const SYNTHETIC_DCARD_EMAIL = `件名: dカード GOLD お支払い金額確定のご案内
お支払い予定日： 2026年12月10日
ご請求予定金額： 78,200円
ご利用ポイント： 1,250 pt`;

const SYNTHETIC_TOHOKU_EMAIL = `件名: 【東北電力】電気料金のお知らせ（よりそうeねっと）
2026年12月分
使用電力量： 320 kWh
ご請求金額： 11,800円
口座引落予定日： 2026年12月26日
振替口座： 三井住友銀行`;

function defaultDueDateForAccount(account: Account | undefined): string {
  const day = account?.paymentDay ?? 10;
  const now = new Date();
  const offset = now.getDate() <= day ? 0 : 1;
  const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    Math.min(day, last),
  ).padStart(2, '0')}`;
}

function pickMatchingAccountId(
  nextRecordType: 'bank_balance' | 'card_bill',
  currentAccountId: string,
  accounts: Account[],
): string {
  const active = accounts.filter((a) => a.isActive);
  const desiredType = nextRecordType === 'card_bill' ? 'credit_card' : 'bank';
  const current = active.find((a) => a.id === currentAccountId);
  if (current?.type === desiredType) return current.id;

  if (currentAccountId === 'acc-olive-bank' && desiredType === 'credit_card') {
    const oliveCard = active.find((a) => a.id === 'acc-olive-card');
    if (oliveCard) return oliveCard.id;
  }
  if (currentAccountId === 'acc-olive-card' && desiredType === 'bank') {
    const oliveBank = active.find((a) => a.id === 'acc-olive-bank');
    if (oliveBank) return oliveBank.id;
  }
  if (currentAccountId === 'acc-dcard-wife' && desiredType === 'bank') {
    const linked = active.find((a) => a.id === (current?.withdrawalAccountId || 'acc-yucho-wife'));
    if (linked) return linked.id;
  }
  if (currentAccountId === 'acc-yucho-wife' && desiredType === 'credit_card') {
    const dcard = active.find((a) => a.id === 'acc-dcard-wife');
    if (dcard) return dcard.id;
  }

  const sameOwner = current
    ? active.find((a) => a.type === desiredType && a.owner === current.owner)
    : undefined;
  return sameOwner?.id ?? active.find((a) => a.type === desiredType)?.id ?? currentAccountId;
}

export const ScreenshotModal: React.FC<ScreenshotModalProps> = ({
  accounts,
  investments,
  coupleNames,
  activeMember,
  geminiApiKey,
  preselectedAccountId,
  initialTab = 'screenshot',
  onClose,
  onApplyItems,
  onOpenAiSettings,
}) => {
  const [activeTab, setActiveTab] = useState<'screenshot' | 'email'>(initialTab);
  const [queue, setQueue] = useState<ScreenshotQueueItem[]>([]);
  const [isDragOver, setIsDragOver] = useState(false);
  const [showSamples, setShowSamples] = useState(false);
  const [showEmailSamples, setShowEmailSamples] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Email tab state
  const [emailText, setEmailText] = useState('');
  const [emailProviderLabel, setEmailProviderLabel] = useState('');
  const [emailSummary, setEmailSummary] = useState('');
  const [emailRows, setEmailRows] = useState<EmailDraftRow[]>([]);

  const activeAccounts = accounts.filter((a) => a.isActive);
  const activeInvestments = investments.filter((inv) => inv.isActive);
  const cardAccounts = activeAccounts.filter((a) => a.type === 'credit_card');

  const enqueueFiles = async (
    files: File[],
    sampleFallbackHint?: string,
  ) => {
    for (const file of files) {
      const id = `q-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const localUrl = URL.createObjectURL(file);
      const initialAccount =
        activeAccounts.find((a) => a.id === preselectedAccountId) ?? activeAccounts[0];

      const currentMonth = getCurrentMonth();
      const placeholder: ScreenshotQueueItem = {
        id,
        fileName: file.name,
        previewUrl: localUrl,
        status: 'analyzing',
        progressPct: 10,
        progressText: '画像を読み込み中…',
        analysis: null,
        recordType: initialAccount?.type === 'credit_card' ? 'card_bill' : 'bank_balance',
        accountId: initialAccount?.id ?? '',
        investmentId: activeInvestments[0]?.id ?? NEW_INVESTMENT_VALUE,
        newInvestmentName: 'SBI証券（証券合計）',
        utilityKind: 'electricity',
        providerName: '東北電力',
        billingMonth: currentMonth,
        coveredMonths: 1,
        usageStr: '',
        usageUnit: 'kWh',
        utilityStatus: 'scheduled',
        expenseTitle: '',
        categoryId: 'other_expense',
        expenseOwner: 'shared',
        transactionDate: getTodayISO(),
        amountStr: '',
        dueDate: defaultDueDateForAccount(initialAccount),
      };

      setQueue((prev) => [...prev, placeholder]);

      const { prepared, result } = await analyzeScreenshot(file, accounts, activeMember, {
        geminiApiKey,
        investments: activeInvestments,
        onProgress: (pct, text) => {
          setQueue((prev) =>
            prev.map((q) =>
              q.id === id ? { ...q, progressPct: pct, progressText: text } : q,
            ),
          );
        },
      });

      const expectedBatchCount = sampleFallbackHint
        ? sampleFallbackHint
            .split('\n')
            .filter((l) => /[\d,]+円/.test(l) && !/引落金額/.test(l)).length
        : 0;
      let finalResult = result;
      if (
        sampleFallbackHint &&
        (result.engine === 'manual' ||
          result.amount === null ||
          (expectedBatchCount >= 2 &&
            (!result.batchItems || result.batchItems.length < expectedBatchCount)))
      ) {
        finalResult = parseOcrTextToBankData(
          sampleFallbackHint,
          accounts,
          activeMember,
          new Date(),
          activeInvestments,
        );
      }

      const resolvedPreview = prepared.dataUrl || localUrl;
      if (prepared.dataUrl) {
        URL.revokeObjectURL(localUrl);
      }

      if (finalResult.batchItems && finalResult.batchItems.length >= 2) {
        const expandedRows: ScreenshotQueueItem[] = finalResult.batchItems.map((b, idx) => {
          const itemAccId =
            b.recordType === 'utility_bill' || b.recordType === 'expense'
              ? b.accountId ?? ''
              : b.recordType === 'investment_value'
                ? initialAccount?.id || activeAccounts[0]?.id || ''
                : b.accountId ||
                  pickMatchingAccountId(
                    b.recordType,
                    initialAccount?.id || activeAccounts[0]?.id || '',
                    accounts,
                  );
          const itemAcc = accounts.find((a) => a.id === itemAccId);
          const uKind = b.utilityKind ?? 'electricity';
          const uMeta = UTILITY_META[uKind];
          return {
            id: `${id}-${idx}`,
            fileName: `${file.name} — ${b.label || `#${idx + 1}`}`,
            previewUrl: resolvedPreview,
            status: 'ready',
            progressPct: 100,
            progressText: '一括解析完了',
            analysis: {
              ...finalResult,
              amount: b.amount,
              dueDate: b.dueDate ?? finalResult.dueDate,
              summary: `${b.label} / ¥${b.amount.toLocaleString('ja-JP')}`,
            },
            recordType: b.recordType,
            accountId: itemAccId,
            investmentId: b.investmentId || activeInvestments[0]?.id || NEW_INVESTMENT_VALUE,
            newInvestmentName:
              b.label && !/^Moneytree\s*証券合計$/.test(b.label)
                ? b.label
                : 'SBI証券（証券合計）',
            utilityKind: uKind,
            providerName: b.providerName || uMeta.defaultProvider,
            billingMonth:
              b.billingMonth || finalResult.billingMonth || b.dueDate?.slice(0, 7) || currentMonth,
            coveredMonths: b.coveredMonths ?? (uKind === 'water' ? 2 : 1),
            usageStr: b.usageValue !== undefined ? String(b.usageValue) : '',
            usageUnit: b.usageUnit ?? uMeta.usageUnit,
            utilityStatus: b.utilityStatus ?? 'scheduled',
            expenseTitle: b.expenseTitle || b.label || '',
            categoryId: b.categoryId ?? 'other_expense',
            expenseOwner: b.owner ?? 'shared',
            transactionDate: b.transactionDate || getTodayISO(),
            amountStr: b.amount > 0 ? String(b.amount) : '',
            dueDate:
              b.recordType === 'utility_bill' || b.recordType === 'expense'
                ? b.dueDate ?? finalResult.dueDate ?? ''
                : b.dueDate || defaultDueDateForAccount(itemAcc),
            noteOverride: b.note,
          };
        });
        setQueue((prev) => prev.flatMap((q) => (q.id === id ? expandedRows : [q])));
        continue;
      }

      if (
        finalResult.batchItems?.length === 1 &&
        finalResult.batchItems[0].recordType === 'investment_value'
      ) {
        const singleInv = finalResult.batchItems[0];
        setQueue((prev) =>
          prev.map((q) =>
            q.id === id
              ? {
                  ...q,
                  previewUrl: resolvedPreview,
                  status: 'ready',
                  progressPct: 100,
                  progressText: '解析完了',
                  analysis: finalResult,
                  recordType: 'investment_value',
                  investmentId:
                    singleInv.investmentId || activeInvestments[0]?.id || NEW_INVESTMENT_VALUE,
                  newInvestmentName:
                    singleInv.label && !/^Moneytree\s*証券合計$/.test(singleInv.label)
                      ? singleInv.label
                      : 'SBI証券（証券合計）',
                  amountStr: String(singleInv.amount),
                  noteOverride: singleInv.note,
                }
              : q,
          ),
        );
        continue;
      }

      if (
        finalResult.batchItems?.length === 1 &&
        finalResult.batchItems[0].recordType === 'utility_bill'
      ) {
        const singleUtil = finalResult.batchItems[0];
        const uKind = singleUtil.utilityKind ?? 'electricity';
        const uMeta = UTILITY_META[uKind];
        setQueue((prev) =>
          prev.map((q) =>
            q.id === id
              ? {
                  ...q,
                  previewUrl: resolvedPreview,
                  status: 'ready',
                  progressPct: 100,
                  progressText: '解析完了',
                  analysis: finalResult,
                  recordType: 'utility_bill',
                  accountId: singleUtil.accountId ?? '',
                  utilityKind: uKind,
                  providerName: singleUtil.providerName || uMeta.defaultProvider,
                  billingMonth:
                    singleUtil.billingMonth ||
                    finalResult.billingMonth ||
                    singleUtil.dueDate?.slice(0, 7) ||
                    currentMonth,
                  coveredMonths: singleUtil.coveredMonths ?? (uKind === 'water' ? 2 : 1),
                  usageStr:
                    singleUtil.usageValue !== undefined ? String(singleUtil.usageValue) : '',
                  usageUnit: singleUtil.usageUnit ?? uMeta.usageUnit,
                  utilityStatus: singleUtil.utilityStatus ?? 'scheduled',
                  amountStr: singleUtil.amount > 0 ? String(singleUtil.amount) : '',
                  dueDate: singleUtil.dueDate ?? finalResult.dueDate ?? '',
                  noteOverride: singleUtil.note,
                }
              : q,
          ),
        );
        continue;
      }

      if (
        finalResult.batchItems?.length === 1 &&
        finalResult.batchItems[0].recordType === 'expense'
      ) {
        const singleExp = finalResult.batchItems[0];
        setQueue((prev) =>
          prev.map((q) =>
            q.id === id
              ? {
                  ...q,
                  previewUrl: resolvedPreview,
                  status: 'ready',
                  progressPct: 100,
                  progressText: '解析完了',
                  analysis: finalResult,
                  recordType: 'expense',
                  accountId: singleExp.accountId ?? '',
                  expenseTitle: singleExp.expenseTitle || singleExp.label || '',
                  categoryId: singleExp.categoryId ?? 'other_expense',
                  expenseOwner: singleExp.owner ?? 'shared',
                  transactionDate: singleExp.transactionDate || getTodayISO(),
                  amountStr: singleExp.amount > 0 ? String(singleExp.amount) : '',
                  dueDate: '',
                  noteOverride: singleExp.note,
                }
              : q,
          ),
        );
        continue;
      }

      const resolvedAccountId =
        finalResult.recordType === 'utility_bill' || finalResult.recordType === 'expense'
          ? finalResult.suggestedAccountId || ''
          : preselectedAccountId && finalResult.detectedPreset === 'other'
            ? preselectedAccountId
            : finalResult.suggestedAccountId || initialAccount?.id || '';
      const resolvedAccount = accounts.find((a) => a.id === resolvedAccountId);

      setQueue((prev) =>
        prev.map((q) =>
          q.id === id
            ? {
                ...q,
                previewUrl: resolvedPreview,
                status: 'ready',
                progressPct: 100,
                progressText: '解析完了',
                analysis: finalResult,
                recordType: finalResult.recordType,
                accountId: resolvedAccountId,
                amountStr: finalResult.amount !== null ? String(finalResult.amount) : '',
                dueDate:
                  finalResult.dueDate ||
                  (finalResult.recordType === 'utility_bill' ||
                  finalResult.recordType === 'expense'
                    ? ''
                    : defaultDueDateForAccount(resolvedAccount)),
              }
            : q,
        ),
      );
    }
  };

  const handleRunSample = async (preset: SamplePresetId, hintText: string) => {
    const sampleFile = await generateSampleBankScreenshot(preset);
    await enqueueFiles([sampleFile], hintText);
  };

  const updateItem = (id: string, patch: Partial<ScreenshotQueueItem>) => {
    setQueue((prev) => prev.map((q) => (q.id === id ? { ...q, ...patch } : q)));
  };

  const addRowFromSameScreenshot = (sourceItem: ScreenshotQueueItem) => {
    setQueue((prev) => {
      const sameImageRows = prev.filter((q) => q.previewUrl === sourceItem.previewUrl);
      const usedAccountIds = new Set(sameImageRows.map((q) => q.accountId));
      const hasCard = sameImageRows.some((q) => q.recordType === 'card_bill');
      const hasInv = sameImageRows.some((q) => q.recordType === 'investment_value');

      let nextRecordType: ScreenshotQueueItem['recordType'] =
        sourceItem.recordType === 'utility_bill' || sourceItem.recordType === 'expense'
          ? sourceItem.recordType
          : 'bank_balance';
      let nextAccountId =
        sourceItem.recordType === 'utility_bill' || sourceItem.recordType === 'expense'
          ? ''
          : activeAccounts.find((a) => a.type === 'bank' && !usedAccountIds.has(a.id))?.id ??
            activeAccounts.find((a) => a.type === 'bank')?.id ??
            sourceItem.accountId;

      if (sourceItem.recordType !== 'utility_bill' && sourceItem.recordType !== 'expense') {
        if (!hasCard && cardAccounts.length > 0 && sameImageRows.length === 1) {
          nextRecordType = 'card_bill';
          nextAccountId = cardAccounts[0].id;
        } else if (!hasInv && sameImageRows.length >= 2) {
          nextRecordType = 'investment_value';
        } else if (
          !activeAccounts.some((a) => a.type === 'bank' && !usedAccountIds.has(a.id)) &&
          !hasCard &&
          cardAccounts.length > 0
        ) {
          nextRecordType = 'card_bill';
          nextAccountId = cardAccounts[0].id;
        }
      }

      const nextAcc = accounts.find((a) => a.id === nextAccountId);
      const baseName = sourceItem.fileName.split(' — ')[0];
      const nextUtilKind: UtilityKind =
        sourceItem.utilityKind === 'electricity'
          ? 'gas'
          : sourceItem.utilityKind === 'gas'
            ? 'water'
            : 'electricity';
      const nextUtilMeta = UTILITY_META[nextUtilKind];
      const newRow: ScreenshotQueueItem = {
        id: `q-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        fileName: `${baseName} — 追加項目 #${sameImageRows.length + 1}`,
        previewUrl: sourceItem.previewUrl,
        status: 'ready',
        progressPct: 100,
        progressText: '追加項目',
        analysis: sourceItem.analysis
          ? {
              ...sourceItem.analysis,
              amount: null,
              summary: '同じスクショから追加（金額・種別を選択してください）',
            }
          : null,
        recordType: nextRecordType,
        accountId: nextAccountId,
        investmentId: activeInvestments[0]?.id ?? NEW_INVESTMENT_VALUE,
        newInvestmentName: 'SBI証券（証券合計）',
        utilityKind: nextUtilKind,
        providerName: nextUtilMeta.defaultProvider,
        billingMonth: sourceItem.billingMonth || getCurrentMonth(),
        coveredMonths: nextUtilKind === 'water' ? 2 : 1,
        usageStr: '',
        usageUnit: nextUtilMeta.usageUnit,
        utilityStatus: 'scheduled',
        expenseTitle: '',
        categoryId: sourceItem.categoryId || 'other_expense',
        expenseOwner: sourceItem.expenseOwner || 'shared',
        transactionDate: sourceItem.transactionDate || getTodayISO(),
        amountStr: '',
        dueDate:
          nextRecordType === 'utility_bill' || nextRecordType === 'expense'
            ? ''
            : defaultDueDateForAccount(nextAcc),
      };

      const idx = prev.findIndex((q) => q.id === sourceItem.id);
      if (idx < 0) return [...prev, newRow];
      const copy = [...prev];
      copy.splice(idx + 1, 0, newRow);
      return copy;
    });
  };

  const removeItem = (id: string) => {
    setQueue((prev) => {
      const target = prev.find((q) => q.id === id);
      const rest = prev.filter((q) => q.id !== id);
      if (
        target?.previewUrl.startsWith('blob:') &&
        !rest.some((r) => r.previewUrl === target.previewUrl)
      ) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return rest;
    });
  };

  const buildPayload = (item: ScreenshotQueueItem): BatchScreenshotInputItem | null => {
    const cleanAmount = Number(item.amountStr.replace(/[^0-9]/g, ''));
    if (!Number.isFinite(cleanAmount) || item.amountStr.trim() === '') {
      return null;
    }
    const source: InputSource =
      item.analysis?.engine === 'gemini' ? 'screenshot_ai' : 'screenshot_ocr';

    if (item.recordType === 'utility_bill') {
      const usageNum = item.usageStr.trim() ? Number(item.usageStr) : undefined;
      return {
        recordType: 'utility_bill',
        utilityKind: item.utilityKind,
        providerName:
          item.providerName.trim() || UTILITY_META[item.utilityKind].defaultProvider,
        billingMonth: item.billingMonth || getCurrentMonth(),
        coveredMonths: item.coveredMonths,
        usageValue:
          usageNum !== undefined && Number.isFinite(usageNum) && usageNum >= 0
            ? usageNum
            : undefined,
        usageUnit: item.usageUnit,
        dueDate: item.dueDate || undefined,
        accountId: item.accountId || undefined,
        utilityStatus: item.utilityStatus,
        amount: cleanAmount,
        source,
        note: item.noteOverride ?? `${item.fileName} より反映`,
      };
    }

    if (item.recordType === 'expense') {
      return {
        recordType: 'expense',
        categoryId: item.categoryId,
        owner: item.expenseOwner,
        expenseTitle:
          item.expenseTitle.trim() || item.fileName.split(' — ')[0] || '支出・請求書',
        transactionDate: item.transactionDate || getTodayISO(),
        accountId: item.accountId || undefined,
        amount: cleanAmount,
        source,
        note: item.noteOverride ?? `${item.fileName} より反映`,
      };
    }

    if (item.recordType === 'investment_value') {
      if (!item.investmentId) return null;
      const isNew = item.investmentId === NEW_INVESTMENT_VALUE;
      return {
        recordType: 'investment_value',
        investmentId: isNew ? undefined : item.investmentId,
        newInvestmentName: isNew
          ? item.newInvestmentName.trim() || 'SBI証券（証券合計）'
          : undefined,
        amount: cleanAmount,
        source,
        note: item.noteOverride ?? `${item.fileName} より反映`,
      };
    }

    if (!item.accountId) return null;
    return {
      recordType: item.recordType,
      accountId: item.accountId,
      amount: cleanAmount,
      source,
      dueDate: item.recordType === 'card_bill' ? item.dueDate : undefined,
      billingMonth: item.recordType === 'card_bill' ? item.dueDate.slice(0, 7) : undefined,
      note: item.noteOverride ?? `${item.fileName} より反映`,
    };
  };

  const applySingle = (item: ScreenshotQueueItem) => {
    const payload = buildPayload(item);
    if (!payload) return;
    onApplyItems([payload]);
    const remainingCount = queue.filter((q) => q.id !== item.id).length;
    removeItem(item.id);
    if (remainingCount === 0) {
      onClose();
    }
  };

  const readyValidItems = queue
    .filter((q) => q.status === 'ready')
    .map(buildPayload)
    .filter((x): x is BatchScreenshotInputItem => x !== null);

  const applyAll = () => {
    if (readyValidItems.length === 0) return;
    onApplyItems(readyValidItems);
    onClose();
  };

  const toggleDaishiOwner = (item: ScreenshotQueueItem) => {
    const nextId =
      item.accountId === 'acc-daishi-husband'
        ? 'acc-daishi-wife'
        : 'acc-daishi-husband';
    updateItem(item.id, { accountId: nextId });
  };

  const handleParseEmail = (textOverride?: string) => {
    const targetText = textOverride ?? emailText;
    const parsed = parseBillingEmailText(targetText, accounts);
    setEmailProviderLabel(parsed.providerLabel);
    setEmailSummary(parsed.summary);
    const currentMonth = getCurrentMonth();
    setEmailRows(
      parsed.items.map((item, idx) => {
        if (item.recordType === 'utility_bill') {
          const uKind = item.utilityKind ?? 'electricity';
          return {
            id: `email-${Date.now().toString(36)}-${idx}`,
            recordType: 'utility_bill',
            utilityKind: uKind,
            providerName: item.providerName ?? UTILITY_META[uKind].defaultProvider,
            billingMonth:
              item.billingMonth || item.dueDate?.slice(0, 7) || parsed.dueDate?.slice(0, 7) || currentMonth,
            coveredMonths: item.coveredMonths ?? (uKind === 'water' ? 2 : 1),
            usageValue: item.usageValue,
            usageUnit: item.usageUnit ?? UTILITY_META[uKind].usageUnit,
            accountId: item.accountId ?? '',
            label: item.label,
            amountStr: String(item.amount),
            dueDate: item.dueDate || parsed.dueDate || '',
            note: item.note ?? 'メールより取込',
          };
        }
        const fallbackCardId = cardAccounts[0]?.id ?? activeAccounts[0]?.id ?? '';
        const accId = item.accountId || fallbackCardId;
        const acc = accounts.find((a) => a.id === accId);
        return {
          id: `email-${Date.now().toString(36)}-${idx}`,
          recordType: 'card_bill',
          accountId: accId,
          label: item.label,
          amountStr: String(item.amount),
          dueDate: item.dueDate || parsed.dueDate || defaultDueDateForAccount(acc),
          note: item.note ?? '請求メールより取込',
        };
      }),
    );
  };

  const validEmailPayloads: BatchScreenshotInputItem[] = emailRows
    .map((row): BatchScreenshotInputItem | null => {
      const amt = Number(row.amountStr.replace(/[^0-9]/g, ''));
      if (!Number.isFinite(amt) || amt <= 0) return null;
      if (row.recordType === 'utility_bill') {
        const uKind = row.utilityKind ?? 'electricity';
        return {
          recordType: 'utility_bill',
          utilityKind: uKind,
          providerName: row.providerName ?? UTILITY_META[uKind].defaultProvider,
          billingMonth:
            row.billingMonth || row.dueDate.slice(0, 7) || getCurrentMonth(),
          coveredMonths: row.coveredMonths ?? (uKind === 'water' ? 2 : 1),
          usageValue: row.usageValue,
          usageUnit: row.usageUnit ?? UTILITY_META[uKind].usageUnit,
          accountId: row.accountId || undefined,
          dueDate: row.dueDate || undefined,
          utilityStatus: 'scheduled',
          amount: amt,
          source: 'email',
          note: row.note,
        };
      }
      if (!row.accountId) return null;
      return {
        recordType: 'card_bill',
        accountId: row.accountId,
        amount: amt,
        source: 'email',
        dueDate: row.dueDate,
        billingMonth: row.dueDate.slice(0, 7),
        note: row.note,
      };
    })
    .filter((x): x is BatchScreenshotInputItem => x !== null);

  const handleApplyEmail = () => {
    if (validEmailPayloads.length === 0) return;
    onApplyItems(validEmailPayloads);
    onClose();
  };

  return (
    <div
      id="screenshot-modal"
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="スクリーンショット入力"
    >
      <div className="modal-panel">
        <div className="modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div className="brand-mark" style={{ width: 32, height: 32 }}>
              {activeTab === 'email' ? <Mail size={17} /> : <Camera size={17} />}
            </div>
            <div>
              <h2 className="card-title" style={{ fontSize: 16 }}>
                {activeTab === 'email'
                  ? '請求メール本文から自動取込'
                  : 'スクショから残高・投資・光熱費・請求額を入力'}
              </h2>
              <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                {activeTab === 'email'
                  ? '三井住友銀行・Vpass・dカード・東北電力のメールを貼り付けて自動抽出します'
                  : '銀行・クレカ・Moneytree・SBI証券・電気/ガス/水道の検針票に対応しています'}
              </div>
            </div>
          </div>

          <button
            id="screenshot-modal-close-btn"
            type="button"
            className="btn btn-secondary btn-xs"
            onClick={onClose}
            aria-label="閉じる"
          >
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          {/* Mode Tab Switcher */}
          <div className="filter-tabs" role="tablist" aria-label="入力方法切替" style={{ alignSelf: 'flex-start' }}>
            <button
              id="modal-tab-screenshot"
              type="button"
              role="tab"
              aria-selected={activeTab === 'screenshot'}
              className={`filter-tab ${activeTab === 'screenshot' ? 'active' : ''}`}
              onClick={() => setActiveTab('screenshot')}
            >
              <Camera size={14} style={{ marginRight: 5, verticalAlign: '-2px' }} />
              スクショから読取
            </button>
            <button
              id="modal-tab-email"
              type="button"
              role="tab"
              aria-selected={activeTab === 'email'}
              className={`filter-tab ${activeTab === 'email' ? 'active' : ''}`}
              onClick={() => setActiveTab('email')}
            >
              <Mail size={14} style={{ marginRight: 5, verticalAlign: '-2px' }} />
              請求メール本文から取込
            </button>
          </div>

          {activeTab === 'email' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div
                style={{
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 12,
                  padding: '10px 12px',
                  background: '#FAF8F3',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-heading)' }}>
                    サンプル例で試す
                  </span>
                  <button
                    type="button"
                    className="btn btn-xs btn-secondary"
                    onClick={() => setShowEmailSamples((v) => !v)}
                  >
                    {showEmailSamples ? '隠す' : '開く'}
                  </button>
                </div>
                {showEmailSamples && (
                  <div className="chip-row" style={{ marginTop: 9 }}>
                    <button
                      id="email-sample-smbc"
                      type="button"
                      className="amount-chip"
                      onClick={() => {
                        setEmailText(SYNTHETIC_SMBC_EMAIL);
                        setEmailRows([]);
                        setEmailSummary('');
                      }}
                    >
                      三井住友銀行 引落事前メール例（¥82,500）
                    </button>
                    <button
                      id="email-sample-dcard"
                      type="button"
                      className="amount-chip"
                      onClick={() => {
                        setEmailText(SYNTHETIC_DCARD_EMAIL);
                        setEmailRows([]);
                        setEmailSummary('');
                      }}
                    >
                      dカード GOLD 請求メール例（¥78,200）
                    </button>
                    <button
                      id="email-sample-tohoku"
                      type="button"
                      className="amount-chip"
                      onClick={() => {
                        setEmailText(SYNTHETIC_TOHOKU_EMAIL);
                        setEmailRows([]);
                        setEmailSummary('');
                      }}
                    >
                      東北電力 電気料金メール例（¥11,800）
                    </button>
                  </div>
                )}
              </div>

              <div className="field">
                <label htmlFor="email-paste-textarea" className="field-label">
                  メール本文を貼り付け
                </label>
                <textarea
                  id="email-paste-textarea"
                  className="input"
                  rows={6}
                  style={{ width: '100%', fontFamily: 'inherit', resize: 'vertical' }}
                  placeholder="三井住友銀行・Vpass・dカード GOLD・東北電力（よりそうeねっと）のメール本文を貼り付けてください"
                  value={emailText}
                  onChange={(e) => setEmailText(e.target.value)}
                />
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <button
                  id="email-parse-btn"
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={!emailText.trim()}
                  onClick={() => handleParseEmail()}
                >
                  <Wand2 size={15} />
                  メール本文を解析
                </button>
                {emailSummary && (
                  <span style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                    {emailProviderLabel ? `【${emailProviderLabel}】` : ''}
                    {emailSummary}
                  </span>
                )}
              </div>

              {emailRows.length > 0 && (
                <div className="list-stack">
                  {emailRows.map((row) => (
                    <div
                      key={row.id}
                      className="list-row list-row-white"
                      style={{ display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: 10 }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span className="pill pill-safe">
                          {row.recordType === 'utility_bill'
                            ? `光熱費メール解析（${
                                row.utilityKind === 'electricity'
                                  ? '電気'
                                  : row.utilityKind === 'water'
                                    ? '水道'
                                    : 'ガス'
                              }）`
                            : 'メール解析結果'}
                        </span>
                        <button
                          type="button"
                          className="btn btn-xs btn-danger-soft"
                          onClick={() =>
                            setEmailRows((prev) => prev.filter((r) => r.id !== row.id))
                          }
                          aria-label="明細を削除"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>

                      {row.recordType === 'utility_bill' ? (
                        <div className="form-grid form-grid-2">
                          <div className="field">
                            <label className="field-label">支払方法・口座</label>
                            <select
                              className="select"
                              value={row.accountId}
                              onChange={(e) =>
                                setEmailRows((prev) =>
                                  prev.map((r) =>
                                    r.id === row.id ? { ...r, accountId: e.target.value } : r,
                                  ),
                                )
                              }
                            >
                              <option value="">振込票・コンビニ・指定なし</option>
                              {activeAccounts.map((a) => (
                                <option key={a.id} value={a.id}>
                                  {a.name}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="field">
                            <label className="field-label">請求金額（円）</label>
                            <input
                              type="number"
                              inputMode="numeric"
                              min={0}
                              className="input tabular-nums"
                              value={row.amountStr}
                              onChange={(e) =>
                                setEmailRows((prev) =>
                                  prev.map((r) =>
                                    r.id === row.id ? { ...r, amountStr: e.target.value } : r,
                                  ),
                                )
                              }
                            />
                          </div>

                          <div className="field">
                            <label className="field-label">対象月</label>
                            <input
                              type="month"
                              className="input"
                              value={row.billingMonth ?? ''}
                              onChange={(e) =>
                                setEmailRows((prev) =>
                                  prev.map((r) =>
                                    r.id === row.id ? { ...r, billingMonth: e.target.value } : r,
                                  ),
                                )
                              }
                            />
                          </div>

                          <div className="field">
                            <label className="field-label">引落予定日・納期限</label>
                            <input
                              type="date"
                              className="input"
                              value={row.dueDate}
                              onChange={(e) =>
                                setEmailRows((prev) =>
                                  prev.map((r) =>
                                    r.id === row.id ? { ...r, dueDate: e.target.value } : r,
                                  ),
                                )
                              }
                            />
                          </div>
                        </div>
                      ) : (
                        <div className="form-grid form-grid-3">
                          <div className="field">
                            <label className="field-label">対象カード・口座</label>
                            <select
                              className="select"
                              value={row.accountId}
                              onChange={(e) =>
                                setEmailRows((prev) =>
                                  prev.map((r) =>
                                    r.id === row.id ? { ...r, accountId: e.target.value } : r,
                                  ),
                                )
                              }
                            >
                              {activeAccounts.map((a) => (
                                <option key={a.id} value={a.id}>
                                  {a.name}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="field">
                            <label className="field-label">引落金額（円）</label>
                            <input
                              type="number"
                              inputMode="numeric"
                              min={0}
                              className="input tabular-nums"
                              value={row.amountStr}
                              onChange={(e) =>
                                setEmailRows((prev) =>
                                  prev.map((r) =>
                                    r.id === row.id ? { ...r, amountStr: e.target.value } : r,
                                  ),
                                )
                              }
                            />
                          </div>

                          <div className="field">
                            <label className="field-label">引き落とし予定日</label>
                            <input
                              type="date"
                              className="input"
                              value={row.dueDate}
                              onChange={(e) =>
                                setEmailRows((prev) =>
                                  prev.map((r) =>
                                    r.id === row.id ? { ...r, dueDate: e.target.value } : r,
                                  ),
                                )
                              }
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <>
          {/* Engine indicator */}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              padding: '9px 12px',
              borderRadius: 10,
              background: geminiApiKey ? 'var(--safe-bg)' : 'var(--bg-subtle)',
              fontSize: 12,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
              <Sparkles size={14} />
              {geminiApiKey
                ? 'Gemini AI 高精度読取が有効です'
                : 'ブラウザOCR読取モード（APIキー不要）'}
            </div>
            {!geminiApiKey && (
              <button
                type="button"
                className="btn btn-xs btn-secondary"
                onClick={() => {
                  onClose();
                  onOpenAiSettings();
                }}
              >
                高精度AIを設定
              </button>
            )}
          </div>

          {/* Dropzone / File Picker */}
          <div
            className={`dropzone ${isDragOver ? 'dragover' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragOver(true);
            }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragOver(false);
              const files = Array.from(e.dataTransfer.files).filter(
                (f) =>
                  f.type.startsWith('image/') ||
                  f.type === 'application/pdf' ||
                  /\.pdf$/i.test(f.name),
              );
              if (files.length > 0) void enqueueFiles(files);
            }}
          >
            <Upload size={24} color="var(--ink-primary)" />
            <div style={{ fontWeight: 700, fontSize: 14 }}>
              郵便の検針票（写真）・スクショ・PDFを選択（複数まとめてOK）
            </div>
            <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
              銀行・クレカ・Moneytree・電気（東北電力PDF/画面）・ガス・水道・請求書・レシートを読み取れます
            </div>
            <input
              ref={fileInputRef}
              id="screenshot-file-input"
              type="file"
              accept="image/*,application/pdf,.pdf"
              multiple
              style={{ display: 'none' }}
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                if (files.length > 0) void enqueueFiles(files);
                e.target.value = '';
              }}
            />
            <button
              id="screenshot-choose-files-btn"
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => fileInputRef.current?.click()}
            >
              <ImagePlus size={16} />
              写真を撮る / スクショ・PDFを選ぶ
            </button>
          </div>

          {/* Sample Screenshot Test Strip */}
          <div
            style={{
              border: '1px solid var(--border-subtle)',
              borderRadius: 12,
              padding: '10px 12px',
              background: '#FAF8F3',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  color: 'var(--ink-heading)',
                }}
              >
                <Wand2 size={14} />
                お試しサンプルスクショで動作テスト
              </span>
              <button
                type="button"
                className="btn btn-xs btn-secondary"
                onClick={() => setShowSamples((s) => !s)}
              >
                {showSamples ? '隠す' : '開く'}
              </button>
            </div>

            {showSamples && (
              <div className="chip-row" style={{ marginTop: 9 }}>
                {SAMPLE_BUTTONS.map((sample) => (
                  <button
                    key={sample.id}
                    id={`sample-screenshot-${sample.id}`}
                    type="button"
                    className="amount-chip"
                    onClick={() => void handleRunSample(sample.id, sample.hintText)}
                  >
                    {sample.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Review Queue */}
          {queue.length > 0 && (
            <div className="list-stack">
              {(() => {
                const readyUtilityRows = queue.filter(
                  (q) => q.status === 'ready' && q.recordType === 'utility_bill',
                );
                if (readyUtilityRows.length < 2) return null;
                const paidCount = readyUtilityRows.filter(
                  (q) => q.utilityStatus === 'paid',
                ).length;
                const scheduledCount = readyUtilityRows.length - paidCount;
                const totalYen = readyUtilityRows.reduce(
                  (sum, q) => sum + (Number(q.amountStr.replace(/[^0-9]/g, '')) || 0),
                  0,
                );
                const firstAccount = readyUtilityRows[0].accountId;
                const bulkSelectValue = readyUtilityRows.every(
                  (q) => q.accountId === firstAccount,
                )
                  ? firstAccount
                  : '';

                return (
                  <div
                    id="utility-bulk-bar"
                    style={{
                      border: '1px solid var(--border-subtle)',
                      borderRadius: 12,
                      padding: '10px 12px',
                      background: '#FAF8F3',
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                    }}
                  >
                    <div style={{ fontSize: 12, color: 'var(--ink-heading)' }}>
                      <strong>光熱費 {readyUtilityRows.length}件</strong>
                      <span style={{ color: 'var(--ink-secondary)', marginLeft: 8 }}>
                        支払済 {paidCount}件 · 支払予定 {scheduledCount}件 · 合計 ¥
                        {totalYen.toLocaleString('ja-JP')}
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <label
                        htmlFor="utility-bulk-account-select"
                        style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-heading)' }}
                      >
                        支払方法・口座をまとめて設定
                      </label>
                      <select
                        id="utility-bulk-account-select"
                        className="select"
                        style={{ minWidth: 200, width: 'auto' }}
                        value={bulkSelectValue}
                        onChange={(e) => {
                          const nextAccountId = e.target.value;
                          setQueue((prev) =>
                            prev.map((q) =>
                              q.recordType === 'utility_bill'
                                ? { ...q, accountId: nextAccountId }
                                : q,
                            ),
                          );
                        }}
                      >
                        <option value="">振込票・コンビニ・現金</option>
                        {activeAccounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                );
              })()}

              {queue.map((item, qIdx) => {
                const isDaishi =
                  item.accountId === 'acc-daishi-husband' ||
                  item.accountId === 'acc-daishi-wife';
                const firstThumbIdx = queue.findIndex((q) => q.previewUrl === item.previewUrl);
                const showThumb = firstThumbIdx === qIdx;
                return (
                  <div
                    key={item.id}
                    className="queue-item"
                    style={!showThumb ? { gridTemplateColumns: '1fr' } : undefined}
                  >
                    {showThumb && (
                      <div className="queue-thumb-wrap">
                        <img
                          src={item.previewUrl}
                          alt={item.fileName}
                          className="queue-thumb"
                        />
                      </div>
                    )}

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                          {!showThumb && (
                            <span className="pill pill-neutral" style={{ flexShrink: 0 }}>
                              同じ書類 #{firstThumbIdx + 1}
                            </span>
                          )}
                          <div style={{ fontSize: 13, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {item.fileName}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn btn-xs btn-danger-soft"
                          onClick={() => removeItem(item.id)}
                          aria-label="キューから削除"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>

                      {item.status === 'analyzing' ? (
                        <div>
                          <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginBottom: 4 }}>
                            {item.progressText} ({item.progressPct}%)
                          </div>
                          <div className="progress-track">
                            <div
                              className="progress-fill"
                              style={{
                                width: `${item.progressPct}%`,
                                background: 'var(--ink-primary)',
                              }}
                            />
                          </div>
                        </div>
                      ) : (
                        <>
                          {item.analysis && (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                              <span
                                className={`pill ${
                                  item.analysis.confidence === 'high'
                                    ? 'pill-safe'
                                    : item.analysis.confidence === 'medium'
                                      ? 'pill-warning'
                                      : 'pill-neutral'
                                }`}
                              >
                                {item.analysis.engine === 'gemini'
                                  ? 'AI解析'
                                  : item.analysis.engine === 'ocr'
                                    ? 'OCR解析'
                                    : '手入力補助'}
                              </span>
                              <span style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                                {item.analysis.summary}
                              </span>
                            </div>
                          )}

                          <div className="filter-tabs">
                            <button
                              type="button"
                              className={`filter-tab ${
                                item.recordType === 'bank_balance' ? 'active' : ''
                              }`}
                              onClick={() => {
                                const nextAccId = pickMatchingAccountId(
                                  'bank_balance',
                                  item.accountId,
                                  accounts,
                                );
                                updateItem(item.id, {
                                  recordType: 'bank_balance',
                                  accountId: nextAccId,
                                });
                              }}
                            >
                              銀行残高として記録
                            </button>
                            <button
                              type="button"
                              className={`filter-tab ${
                                item.recordType === 'card_bill' ? 'active' : ''
                              }`}
                              onClick={() => {
                                const nextAccId = pickMatchingAccountId(
                                  'card_bill',
                                  item.accountId,
                                  accounts,
                                );
                                const nextAcc = accounts.find((a) => a.id === nextAccId);
                                updateItem(item.id, {
                                  recordType: 'card_bill',
                                  accountId: nextAccId,
                                  dueDate: defaultDueDateForAccount(nextAcc),
                                });
                              }}
                            >
                              クレカ請求額として記録
                            </button>
                            <button
                              type="button"
                              className={`filter-tab ${
                                item.recordType === 'investment_value' ? 'active' : ''
                              }`}
                              onClick={() =>
                                updateItem(item.id, {
                                  recordType: 'investment_value',
                                  investmentId:
                                    item.investmentId ||
                                    activeInvestments[0]?.id ||
                                    NEW_INVESTMENT_VALUE,
                                })
                              }
                            >
                              証券・投資として記録
                            </button>
                            <button
                              type="button"
                              className={`filter-tab ${
                                item.recordType === 'utility_bill' ? 'active' : ''
                              }`}
                              onClick={() => {
                                const meta = UTILITY_META[item.utilityKind];
                                updateItem(item.id, {
                                  recordType: 'utility_bill',
                                  providerName: item.providerName || meta.defaultProvider,
                                  coveredMonths:
                                    item.utilityKind === 'water' ? 2 : item.coveredMonths,
                                  usageUnit: meta.usageUnit,
                                  accountId:
                                    item.analysis?.recordType === 'utility_bill'
                                      ? item.accountId
                                      : '',
                                  dueDate: item.analysis?.dueDate ?? '',
                                });
                              }}
                            >
                              光熱費（電気・ガス・水道）
                            </button>
                            <button
                              type="button"
                              className={`filter-tab ${
                                item.recordType === 'expense' ? 'active' : ''
                              }`}
                              onClick={() =>
                                updateItem(item.id, {
                                  recordType: 'expense',
                                  accountId:
                                    item.analysis?.recordType === 'expense'
                                      ? item.accountId
                                      : '',
                                  transactionDate: item.transactionDate || getTodayISO(),
                                })
                              }
                            >
                              支出・請求書・レシート
                            </button>
                          </div>

                          {item.recordType === 'utility_bill' ? (
                            <div className="form-grid form-grid-2">
                              <div className="field">
                                <label className="field-label">光熱費の種別</label>
                                <select
                                  className="select"
                                  value={item.utilityKind}
                                  onChange={(e) => {
                                    const nextKind = e.target.value as UtilityKind;
                                    const prevDefault =
                                      UTILITY_META[item.utilityKind].defaultProvider;
                                    const nextMeta = UTILITY_META[nextKind];
                                    const nextProvider =
                                      !item.providerName || item.providerName === prevDefault
                                        ? nextMeta.defaultProvider
                                        : item.providerName;
                                    updateItem(item.id, {
                                      utilityKind: nextKind,
                                      providerName: nextProvider,
                                      coveredMonths: nextMeta.defaultCoveredMonths,
                                      usageUnit: nextMeta.usageUnit,
                                    });
                                  }}
                                >
                                  <option value="electricity">電気（東北電力）</option>
                                  <option value="gas">ガス（郵便・検針票）</option>
                                  <option value="water">水道（2ヶ月ごと）</option>
                                </select>
                              </div>

                              <div className="field">
                                <label className="field-label">会社・名称</label>
                                <input
                                  type="text"
                                  className="input"
                                  placeholder="例: 東北電力・水道局"
                                  value={item.providerName}
                                  onChange={(e) =>
                                    updateItem(item.id, { providerName: e.target.value })
                                  }
                                />
                              </div>

                              <div className="field">
                                <label className="field-label">請求金額（円）</label>
                                <input
                                  type="number"
                                  inputMode="numeric"
                                  min={0}
                                  className="input input-lg-amount tabular-nums"
                                  placeholder="金額を確認・入力"
                                  value={item.amountStr}
                                  onChange={(e) =>
                                    updateItem(item.id, { amountStr: e.target.value })
                                  }
                                />
                              </div>

                              <div className="field">
                                <label className="field-label">対象月</label>
                                <input
                                  type="month"
                                  className="input"
                                  value={item.billingMonth}
                                  onChange={(e) =>
                                    updateItem(item.id, { billingMonth: e.target.value })
                                  }
                                />
                              </div>

                              <div className="field">
                                <label className="field-label">請求期間</label>
                                <select
                                  className="select"
                                  value={String(item.coveredMonths)}
                                  onChange={(e) =>
                                    updateItem(item.id, {
                                      coveredMonths: Number(e.target.value) === 2 ? 2 : 1,
                                    })
                                  }
                                >
                                  <option value="1">1ヶ月分（毎月）</option>
                                  <option value="2">2ヶ月分（水道など隔月・グラフは月割）</option>
                                </select>
                              </div>

                              <div className="field">
                                <label className="field-label">支払方法・口座</label>
                                <select
                                  className="select"
                                  value={item.accountId}
                                  onChange={(e) =>
                                    updateItem(item.id, { accountId: e.target.value })
                                  }
                                >
                                  <option value="">振込票・コンビニ・現金</option>
                                  {activeAccounts.map((a) => (
                                    <option key={a.id} value={a.id}>
                                      {a.name}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div className="field">
                                <label className="field-label">引落日・納期限（任意）</label>
                                <input
                                  type="date"
                                  className="input"
                                  value={item.dueDate}
                                  onChange={(e) =>
                                    updateItem(item.id, { dueDate: e.target.value })
                                  }
                                />
                              </div>

                              <div className="field">
                                <label className="field-label">
                                  使用量（{item.usageUnit}・任意）
                                </label>
                                <input
                                  type="number"
                                  inputMode="decimal"
                                  step="0.1"
                                  min={0}
                                  className="input tabular-nums"
                                  placeholder={`例: 320 ${item.usageUnit}`}
                                  value={item.usageStr}
                                  onChange={(e) =>
                                    updateItem(item.id, { usageStr: e.target.value })
                                  }
                                />
                              </div>

                              <div className="field">
                                <label className="field-label">支払い状態</label>
                                <select
                                  className="select"
                                  value={item.utilityStatus}
                                  onChange={(e) =>
                                    updateItem(item.id, {
                                      utilityStatus:
                                        e.target.value === 'paid' ? 'paid' : 'scheduled',
                                    })
                                  }
                                >
                                  <option value="scheduled">引き落とし・支払予定</option>
                                  <option value="paid">支払済み</option>
                                </select>
                              </div>
                            </div>
                          ) : item.recordType === 'expense' ? (
                            <div className="form-grid form-grid-2">
                              <div className="field">
                                <label className="field-label">品目・店名</label>
                                <input
                                  type="text"
                                  className="input"
                                  placeholder="例: 自動車整備工場・スーパー"
                                  value={item.expenseTitle}
                                  onChange={(e) =>
                                    updateItem(item.id, { expenseTitle: e.target.value })
                                  }
                                />
                              </div>

                              <div className="field">
                                <label className="field-label">金額（円）</label>
                                <input
                                  type="number"
                                  inputMode="numeric"
                                  min={0}
                                  className="input input-lg-amount tabular-nums"
                                  placeholder="金額を確認・入力"
                                  value={item.amountStr}
                                  onChange={(e) =>
                                    updateItem(item.id, { amountStr: e.target.value })
                                  }
                                />
                              </div>

                              <div className="field">
                                <label className="field-label">カテゴリ</label>
                                <select
                                  className="select"
                                  value={item.categoryId}
                                  onChange={(e) =>
                                    updateItem(item.id, {
                                      categoryId: e.target.value as CategoryId,
                                    })
                                  }
                                >
                                  {EXPENSE_CATEGORIES.map((cat) => (
                                    <option key={cat.id} value={cat.id}>
                                      {cat.label}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div className="field">
                                <label className="field-label">日付</label>
                                <input
                                  type="date"
                                  className="input"
                                  value={item.transactionDate}
                                  onChange={(e) =>
                                    updateItem(item.id, { transactionDate: e.target.value })
                                  }
                                />
                              </div>

                              <div className="field">
                                <label className="field-label">負担区分</label>
                                <select
                                  className="select"
                                  value={item.expenseOwner}
                                  onChange={(e) =>
                                    updateItem(item.id, {
                                      expenseOwner: e.target.value as Owner,
                                    })
                                  }
                                >
                                  <option value="shared">共通</option>
                                  <option value="husband">{coupleNames.husband}</option>
                                  <option value="wife">{coupleNames.wife}</option>
                                </select>
                              </div>

                              <div className="field">
                                <label className="field-label">支払方法・口座（任意）</label>
                                <select
                                  className="select"
                                  value={item.accountId}
                                  onChange={(e) =>
                                    updateItem(item.id, { accountId: e.target.value })
                                  }
                                >
                                  <option value="">現金・振込・指定なし</option>
                                  {activeAccounts.map((a) => (
                                    <option key={a.id} value={a.id}>
                                      {a.name}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>
                          ) : (
                            <>
                              <div className="form-grid form-grid-2">
                                {item.recordType === 'investment_value' ? (
                                  <div className="field">
                                    <label className="field-label">対象の証券・積立資産</label>
                                    <select
                                      className="select"
                                      value={item.investmentId}
                                      onChange={(e) =>
                                        updateItem(item.id, { investmentId: e.target.value })
                                      }
                                    >
                                      {activeInvestments.map((inv) => (
                                        <option key={inv.id} value={inv.id}>
                                          {inv.name}（
                                          {inv.category === 'stock'
                                            ? '個別株'
                                            : inv.category === 'nisa'
                                              ? 'NISA'
                                              : 'iDeCo'}
                                          ）
                                        </option>
                                      ))}
                                      <option value={NEW_INVESTMENT_VALUE}>
                                        ＋ 新規作成して登録（{item.newInvestmentName || 'SBI証券（証券合計）'}）
                                      </option>
                                    </select>
                                    {item.investmentId === NEW_INVESTMENT_VALUE && (
                                      <input
                                        type="text"
                                        className="input"
                                        style={{ marginTop: 6 }}
                                        placeholder="資産名（例: SBI証券（証券合計））"
                                        value={item.newInvestmentName}
                                        onChange={(e) =>
                                          updateItem(item.id, { newInvestmentName: e.target.value })
                                        }
                                      />
                                    )}
                                  </div>
                                ) : (
                                  <div className="field">
                                    <div
                                      style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                      }}
                                    >
                                      <label className="field-label">対象口座・カード</label>
                                      {isDaishi && (
                                        <button
                                          type="button"
                                          className="btn btn-xs btn-secondary"
                                          onClick={() => toggleDaishiOwner(item)}
                                        >
                                          {coupleNames.husband} ⇄ {coupleNames.wife} 切替
                                        </button>
                                      )}
                                    </div>
                                    <select
                                      className="select"
                                      value={item.accountId}
                                      onChange={(e) => {
                                        const nextAcc = accounts.find((a) => a.id === e.target.value);
                                        updateItem(item.id, {
                                          accountId: e.target.value,
                                          recordType:
                                            nextAcc?.type === 'credit_card'
                                              ? 'card_bill'
                                              : 'bank_balance',
                                          dueDate: defaultDueDateForAccount(nextAcc),
                                        });
                                      }}
                                    >
                                      {(() => {
                                        const desiredType =
                                          item.recordType === 'card_bill' ? 'credit_card' : 'bank';
                                        const matching = activeAccounts.filter((a) => a.type === desiredType);
                                        const options = matching.length > 0 ? matching : activeAccounts;
                                        return options.map((a) => (
                                          <option key={a.id} value={a.id}>
                                            {a.name}（
                                            {a.owner === 'husband'
                                              ? coupleNames.husband
                                              : a.owner === 'wife'
                                                ? coupleNames.wife
                                                : '共通'}
                                            ）
                                          </option>
                                        ));
                                      })()}
                                    </select>
                                  </div>
                                )}

                                <div className="field">
                                  <label className="field-label">
                                    {item.recordType === 'investment_value'
                                      ? '現在評価額（円）'
                                      : item.recordType === 'bank_balance'
                                        ? '読み取り残高（円）'
                                        : '請求予定金額（円）'}
                                  </label>
                                  <input
                                    type="number"
                                    inputMode="numeric"
                                    min={0}
                                    className="input input-lg-amount tabular-nums"
                                    placeholder="金額を確認・入力"
                                    value={item.amountStr}
                                    onChange={(e) =>
                                      updateItem(item.id, { amountStr: e.target.value })
                                    }
                                  />
                                </div>
                              </div>

                              {item.recordType === 'card_bill' && (
                                <div className="field" style={{ maxWidth: 220 }}>
                                  <label className="field-label">引き落とし予定日</label>
                                  <input
                                    type="date"
                                    className="input"
                                    value={item.dueDate}
                                    onChange={(e) =>
                                      updateItem(item.id, { dueDate: e.target.value })
                                    }
                                  />
                                </div>
                              )}
                            </>
                          )}

                          {item.analysis && item.analysis.candidates.length > 0 && (
                            <div>
                              <div className="field-label" style={{ marginBottom: 4 }}>
                                検出された金額候補（タップで反映）
                              </div>
                              <div className="chip-row">
                                {item.analysis.candidates.map((cand) => (
                                  <button
                                    key={`${cand.amount}-${cand.label}`}
                                    type="button"
                                    className={`amount-chip tabular-nums ${
                                      Number(item.amountStr) === cand.amount ? 'selected' : ''
                                    }`}
                                    onClick={() =>
                                      updateItem(item.id, { amountStr: String(cand.amount) })
                                    }
                                  >
                                    ¥{cand.amount.toLocaleString('ja-JP')}（{cand.label}）
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

                          <div
                            style={{
                              display: 'flex',
                              flexWrap: 'wrap',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              gap: 8,
                            }}
                          >
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm add-row-from-screenshot-btn"
                              onClick={() => addRowFromSameScreenshot(item)}
                            >
                              <Plus size={14} />
                              このスクショから項目を追加
                            </button>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              disabled={!buildPayload(item)}
                              onClick={() => applySingle(item)}
                            >
                              <Check size={15} />
                              この内容で反映
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
            </>
          )}
        </div>

        <div className="modal-foot">
          {activeTab === 'email' ? (
            <>
              <span style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                {validEmailPayloads.length > 0
                  ? `${validEmailPayloads.length}件の請求予定を反映できます`
                  : 'メール本文を貼り付けて「メール本文を解析」を押してください'}
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn-secondary" onClick={onClose}>
                  閉じる
                </button>
                <button
                  id="email-apply-btn"
                  type="button"
                  className="btn btn-primary"
                  disabled={validEmailPayloads.length === 0}
                  onClick={handleApplyEmail}
                >
                  <Check size={16} />
                  この請求を反映（{validEmailPayloads.length}件）
                </button>
              </div>
            </>
          ) : (
            <>
              <span style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                {readyValidItems.length > 0
                  ? `${readyValidItems.length}件の内容を家計簿に反映できます`
                  : 'スクショを選択または上のサンプルボタンでお試しください'}
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn-secondary" onClick={onClose}>
                  閉じる
                </button>
                <button
                  id="screenshot-apply-all-btn"
                  type="button"
                  className="btn btn-primary"
                  disabled={readyValidItems.length === 0}
                  onClick={applyAll}
                >
                  <Check size={16} />
                  まとめて反映（{readyValidItems.length}件）
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
