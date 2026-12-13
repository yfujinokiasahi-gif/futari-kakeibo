import { Account, BatchDetectedItem, UtilityKind } from '../types/kakeibo';
import {
  extractBillingMonth,
  extractDueDate,
  extractUtilityUsage,
  normalizeJapaneseNumberText,
} from './ocrParser';

export interface ParsedEmailResult {
  matched: boolean;
  providerLabel: string;
  dueDate?: string;
  items: BatchDetectedItem[];
  summary: string;
}

function findCardId(accounts: Account[], presetKey: 'olive_card' | 'dcard'): string {
  const active = accounts.filter((a) => a.isActive);
  return (
    active.find((a) => a.presetKey === presetKey)?.id ??
    active.find((a) => a.type === 'credit_card')?.id ??
    ''
  );
}

function findBankId(accounts: Account[], presetKey: 'olive_bank' | 'daishi' | 'yucho' | 'sbi'): string | undefined {
  return accounts.find((a) => a.isActive && a.presetKey === presetKey)?.id;
}

function detectUtilityPaymentAccountId(text: string, accounts: Account[]): string | undefined {
  const paymentLines = text
    .split(/\r?\n/)
    .filter((l) => /お?支払(?:方法)?|振替口座|引落口座|決済/.test(l))
    .join('\n');
  if (!paymentLines) return undefined;
  const active = accounts.filter((a) => a.isActive);
  if (/d\s*カード|ドコモ/i.test(paymentLines)) return active.find((a) => a.presetKey === 'dcard')?.id;
  if (/クレジットカード|olive.*クレジット|vpass|三井住友カード/i.test(paymentLines)) {
    return active.find((a) => a.presetKey === 'olive_card')?.id;
  }
  if (/三井住友銀行|olive/i.test(paymentLines)) return active.find((a) => a.presetKey === 'olive_bank')?.id;
  if (/第四北越|第四銀行|北越銀行/i.test(paymentLines)) return active.find((a) => a.presetKey === 'daishi')?.id;
  if (/ゆうちょ/i.test(paymentLines)) return active.find((a) => a.presetKey === 'yucho')?.id;
  if (/住信\s*sbi/i.test(paymentLines)) return active.find((a) => a.presetKey === 'sbi')?.id;
  return undefined;
}

function parseYenDigits(raw: string): number | null {
  const clean = raw.replace(/,/g, '').trim();
  if (!clean) return null;
  const num = Number(clean);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round(num);
}

export function parseBillingEmailText(
  rawText: string,
  accounts: Account[],
  referenceDate = new Date(),
): ParsedEmailResult {
  const text = normalizeJapaneseNumberText(rawText);
  if (!text.trim()) {
    return {
      matched: false,
      providerLabel: '未検出',
      items: [],
      summary: 'メール本文が空です',
    };
  }

  // 1) 三井住友銀行「口座引き落としの事前お知らせ」形式
  const isSmbcDebitNotice =
    /口座引き落としの事前お知らせ|口座引落予定日|SMBC_service@dn\.smbc\.co\.jp/i.test(text) ||
    (/引落金額\s*:/.test(text) && /内容\s*:/.test(text));

  if (isSmbcDebitNotice) {
    const dueMatch = text.match(/口座引落予定日\s*:\s*(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
    const dueDate = dueMatch
      ? `${dueMatch[1]}-${String(Number(dueMatch[2])).padStart(2, '0')}-${String(
          Number(dueMatch[3]),
        ).padStart(2, '0')}`
      : extractDueDate(text, referenceDate);

    const billingMonth = dueDate ? dueDate.slice(0, 7) : undefined;
    const rawBlocks = text.includes('◆明細') ? text.split(/◆明細\s*\d*/).slice(1) : [text];
    const items: BatchDetectedItem[] = [];

    for (const block of rawBlocks) {
      const amountMatch = block.match(/引落金額\s*:\s*(?:¥|\\)?\s*([\d,]+)\s*円?/);
      if (!amountMatch) continue;
      const amount = parseYenDigits(amountMatch[1]);
      if (!amount) continue;

      const contentMatch = block.match(/内容\s*:\s*([^\r\n]+)/);
      const payeeRaw = (contentMatch?.[1] ?? '口座引き落とし').trim();

      if (/トウホクデンリョク|東北電力|デンリョク|電力/i.test(payeeRaw)) {
        const elecBankId = findBankId(accounts, 'olive_bank');
        items.push({
          recordType: 'utility_bill',
          accountId: elecBankId,
          utilityKind: 'electricity',
          providerName: '東北電力',
          coveredMonths: 1,
          usageUnit: 'kWh',
          label: `東北電力（${payeeRaw}）`,
          amount,
          dueDate,
          billingMonth,
          confidence: 'high',
          note: `SMBC引落お知らせメール（${payeeRaw}）`,
        });
        continue;
      }

      if (/ガス|ｶﾞｽ|ﾎｸﾘｸｶﾞｽ|ﾆﾁｶﾞｽ/i.test(payeeRaw)) {
        const gasBankId = findBankId(accounts, 'olive_bank');
        items.push({
          recordType: 'utility_bill',
          accountId: gasBankId,
          utilityKind: 'gas',
          providerName: 'ガス',
          coveredMonths: 1,
          usageUnit: 'm3',
          label: `ガス（${payeeRaw}）`,
          amount,
          dueDate,
          billingMonth,
          confidence: 'high',
          note: `SMBC引落お知らせメール（${payeeRaw}）`,
        });
        continue;
      }

      if (/スイドウ|水道|上下水道/i.test(payeeRaw)) {
        const waterBankId = findBankId(accounts, 'olive_bank');
        items.push({
          recordType: 'utility_bill',
          accountId: waterBankId,
          utilityKind: 'water',
          providerName: '水道局',
          coveredMonths: 2,
          usageUnit: 'm3',
          label: `水道（${payeeRaw}・2ヶ月分）`,
          amount,
          dueDate,
          billingMonth,
          confidence: 'high',
          note: `SMBC引落お知らせメール（${payeeRaw}）`,
        });
        continue;
      }

      let accountId = findCardId(accounts, 'olive_card');
      let label = 'Olive クレジット';

      if (/dカード|ドコモ|docomo|nttファイナンス/i.test(payeeRaw)) {
        accountId = findCardId(accounts, 'dcard');
        label = 'dカード GOLD（妻）';
      } else if (/ミツイスミトモカ|三井住友カード|smbcカード|olive|vpass/i.test(payeeRaw)) {
        accountId = findCardId(accounts, 'olive_card');
        label = 'Olive クレジット';
      } else {
        label = payeeRaw;
      }

      items.push({
        recordType: 'card_bill',
        accountId,
        label,
        amount,
        dueDate,
        billingMonth,
        confidence: 'high',
        note: `SMBC引落お知らせメール（${payeeRaw}）`,
      });
    }

    if (items.length > 0) {
      return {
        matched: true,
        providerLabel: '三井住友銀行 口座引き落としお知らせ',
        dueDate,
        items,
        summary: `${items.length}件の引き落とし予定（${dueDate ?? '日付未検出'}）を検出しました`,
      };
    }
  }

  // 2) 東北電力（よりそう\s*e\s*ねっと）/ 電気料金お知らせメール（カード払い記載がある場合でも光熱費として優先判定）
  if (
    /東北電力|よりそう\s*e\s*ねっと|tohoku-epco/i.test(text) ||
    (/電気料金/.test(text) && /お知らせ|確定|ご請求|お支払/.test(text))
  ) {
    const dueDate = extractDueDate(text, referenceDate);
    const { billingMonth } = extractBillingMonth(text, referenceDate, dueDate);
    const { usageValue } = extractUtilityUsage(text, 'electricity');
    const cleanedLines = text
      .split(/\r?\n/)
      .filter(
        (l) =>
          !/ポイント|\bpt\b|内消費税|うち消費税|前年|前回|前月/i.test(l) ||
          /ご?請求(?:予定)?(?:金額|額)|料金合計|お?支払(?:い)?(?:予定)?(?:金額|額)|引落/.test(l),
      )
      .join('\n')
      .replace(/\d+(?:,\d{3})*(?:\.\d+)?\s*kwh/gi, ' ');

    const amountMatch =
      cleanedLines.match(
        /(?:今回)?(?:ご?請求(?:予定)?(?:金額|額)|電気料金(?:合計)?|料金合計|お?支払(?:い)?(?:予定)?(?:金額|額)|口座振替(?:予定)?(?:金額|額)|引落(?:予定)?(?:金額|額))\s*[:]?\s*(?:¥|\\)?\s*([\d,]+)\s*円?/,
      ) ??
      cleanedLines.match(/(?:¥|\\)\s*([\d,]+)/) ??
      cleanedLines.match(/([\d,]+)\s*円/);
    const amount = amountMatch ? parseYenDigits(amountMatch[1]) : null;
    const providerName = /東北電力|よりそう\s*e\s*ねっと|tohoku-epco/i.test(text) ? '東北電力' : '電気';

    if (amount) {
      const accountId = detectUtilityPaymentAccountId(text, accounts);
      const mNum = Number(billingMonth.split('-')[1]);
      return {
        matched: true,
        providerLabel: `${providerName} 電気料金メール`,
        dueDate,
        items: [
          {
            recordType: 'utility_bill',
            accountId,
            utilityKind: 'electricity',
            providerName,
            coveredMonths: 1,
            usageValue,
            usageUnit: 'kWh',
            label: `${providerName}（${mNum}月分）`,
            amount,
            dueDate,
            billingMonth,
            confidence: 'high',
            note: `${providerName}メールより取込${usageValue !== undefined ? ` (${usageValue}kWh)` : ''}`,
          },
        ],
        summary: `${providerName} ${billingMonth}分 ¥${amount.toLocaleString('ja-JP')} を検出しました`,
      };
    }

    return {
      matched: false,
      providerLabel: `${providerName}（金額記載なしメール）`,
      dueDate,
      items: [],
      summary:
        '東北電力の案内メールを検出しましたが、本文に金額の記載がありません（よりそうeねっと画面のスクショ取込、または「料金金額通知」メール設定をご利用ください）',
    };
  }

  // 3) ガス料金 / 水道料金 メール通知（契約がある場合・カード払い記載でも光熱費として優先判定）
  const isGasMail =
    /ガス料金|都市ガス|北陸ガス|東京ガス|大阪ガス|ニチガス|蒲原ガス|越後天然ガス/i.test(text) &&
    /請求|支払|引落|料金確定|お知らせ/.test(text);
  const isWaterMail =
    /水道料金|上下水道|水道局/.test(text) && /請求|支払|引落|納期限|お知らせ/.test(text);

  if (isGasMail || isWaterMail) {
    const kind: UtilityKind = isWaterMail ? 'water' : 'gas';
    const dueDate = extractDueDate(text, referenceDate);
    const { billingMonth, isTwoMonthSpan } = extractBillingMonth(text, referenceDate, dueDate);
    const coveredMonths: 1 | 2 = kind === 'water' || isTwoMonthSpan ? 2 : 1;
    const { usageValue } = extractUtilityUsage(text, kind);
    const cleaned = text
      .split(/\r?\n/)
      .filter((l) => !/ポイント|\bpt\b|前年|前回|内消費税/i.test(l))
      .join('\n');
    const amountMatch =
      cleaned.match(
        /(?:ご?請求(?:予定)?(?:金額|額)|料金合計|お?支払(?:い)?(?:予定)?(?:金額|額)|引落(?:予定)?(?:金額|額))\s*[:]?\s*(?:¥|\\)?\s*([\d,]+)\s*円?/,
      ) ??
      cleaned.match(/(?:¥|\\)\s*([\d,]+)/) ??
      cleaned.match(/([\d,]+)\s*円/);
    const amount = amountMatch ? parseYenDigits(amountMatch[1]) : null;
    if (amount) {
      const providerName = kind === 'water' ? '水道局' : 'ガス';
      const accountId = detectUtilityPaymentAccountId(text, accounts);
      const mNum = Number(billingMonth.split('-')[1]);
      return {
        matched: true,
        providerLabel: `${providerName} 請求メール`,
        dueDate,
        items: [
          {
            recordType: 'utility_bill',
            accountId,
            utilityKind: kind,
            providerName,
            coveredMonths,
            usageValue,
            usageUnit: 'm3',
            label: `${providerName}（${mNum}月分${coveredMonths === 2 ? '・2ヶ月分' : ''}）`,
            amount,
            dueDate,
            billingMonth,
            confidence: 'high',
            note: `${providerName}メールより取込`,
          },
        ],
        summary: `${providerName} ${billingMonth}分 ¥${amount.toLocaleString('ja-JP')} を検出しました`,
      };
    }
  }

  // 4) Vpass / 三井住友カード お支払い金額確定メール
  if (/vpass|三井住友カード|olive/i.test(text) && /支払|請求|引落/.test(text)) {
    const dueDate = extractDueDate(text, referenceDate);
    const amountMatch =
      text.match(/(?:お?支払(?:い)?(?:予定)?金額|ご?請求(?:確定)?金額|引落金額)\s*[:：]?\s*(?:¥|\\)?\s*([\d,]+)\s*円?/) ??
      text.match(/(?:¥|\\)\s*([\d,]+)/) ??
      text.match(/([\d,]+)\s*円/);
    const amount = amountMatch ? parseYenDigits(amountMatch[1]) : null;
    if (amount) {
      const accountId = findCardId(accounts, 'olive_card');
      return {
        matched: true,
        providerLabel: 'Vpass / Olive クレジット通知',
        dueDate,
        items: [
          {
            recordType: 'card_bill',
            accountId,
            label: 'Olive クレジット',
            amount,
            dueDate,
            billingMonth: dueDate?.slice(0, 7),
            confidence: 'high',
            note: 'Vpass請求メールより取込',
          },
        ],
        summary: `Olive クレジット ¥${amount.toLocaleString('ja-JP')} を検出しました`,
      };
    }
  }

  // 5) dカード GOLD 請求案内メール
  if (/d\s*カード|d\s*card|ドコモ|docomo/i.test(text) && /請求|支払|ご利用|引落/.test(text)) {
    const dueDate = extractDueDate(text, referenceDate);
    // Avoid matching point lines
    const cleanedLines = text
      .split(/\r?\n/)
      .filter((l) => !/ポイント|pt\b|利用可能枠|限度額/i.test(l))
      .join('\n');
    const amountMatch =
      cleanedLines.match(/(?:ご?請求(?:予定)?(?:金額|額)?|お?支払(?:い)?(?:予定)?(?:金額|額)?|ご利用金額)\s*[:：]?\s*(?:¥|\\)?\s*([\d,]+)\s*円?/) ??
      cleanedLines.match(/([\d,]+)\s*円/);
    const amount = amountMatch ? parseYenDigits(amountMatch[1]) : null;
    if (amount) {
      const accountId = findCardId(accounts, 'dcard');
      return {
        matched: true,
        providerLabel: 'dカード GOLD 請求メール',
        dueDate,
        items: [
          {
            recordType: 'card_bill',
            accountId,
            label: 'dカード GOLD（妻）',
            amount,
            dueDate,
            billingMonth: dueDate?.slice(0, 7),
            confidence: 'high',
            note: 'dカード請求メールより取込',
          },
        ],
        summary: `dカード GOLD ¥${amount.toLocaleString('ja-JP')} を検出しました`,
      };
    }
  }

  return {
    matched: false,
    providerLabel: '未対応形式',
    items: [],
    summary: 'メール本文から請求金額を特定できませんでした（金額を手入力してください）',
  };
}
