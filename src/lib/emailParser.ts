import { Account, BatchDetectedItem } from '../types/kakeibo';
import { extractDueDate, normalizeJapaneseNumberText } from './ocrParser';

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

  // 2) Vpass / 三井住友カード お支払い金額確定メール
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

  // 3) dカード GOLD 請求案内メール
  if (/dカード|d\s*card|ドコモ|docomo/i.test(text) && /請求|支払|ご利用|引落/.test(text)) {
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
