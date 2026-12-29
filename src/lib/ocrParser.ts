import {
  Account,
  BankPresetKey,
  BatchDetectedItem,
  CategoryId,
  InvestmentAsset,
  MemberRole,
  ScreenshotAnalysisResult,
  UtilityKind,
} from '../types/kakeibo';
import { parseBillingEmailText } from './emailParser';

export function normalizeJapaneseNumberText(input: string): string {
  return input
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[，、]/g, ',')
    .replace(/[￥]/g, '¥')
    .replace(/[．]/g, '.')
    .replace(/[－−]/g, '-')
    .replace(/[：]/g, ':')
    .replace(/[／]/g, '/')
    .replace(/\u3000/g, ' ')
    .replace(
      /([\u3040-\u30FF\u3400-\u9FFF\uF900-\uFAFF々ー・])[ \t]+(?=[\u3040-\u30FF\u3400-\u9FFF\uF900-\uFAFF々ー・])/g,
      '$1',
    );
}

export interface BankDetection {
  preset: BankPresetKey;
  recordType: 'bank_balance' | 'card_bill';
  confidenceBoost: number;
}

export function detectBankAndKind(
  normalizedText: string,
  _activeOwner: MemberRole,
): BankDetection {
  const lower = normalizedText.toLowerCase();

  // Credit cards first so Olive Credit vs Olive Bank and dカード GOLD are accurately separated
  if (/d\s*カード|d\s*card|ドコモ|docomo|d払い/i.test(normalizedText)) {
    const isCardTerm = /請求|支払|引落|ご利用|確定|確定額|口座振替/.test(normalizedText);
    return {
      preset: 'dcard',
      recordType: 'card_bill',
      confidenceBoost: isCardTerm ? 3 : 2,
    };
  }

  if (
    /vpass|olive.*クレジット|クレジットモード|フレキシブルペイ.*クレジット|ご利用金額|お支払い予定金額/.test(
      lower,
    )
  ) {
    return {
      preset: 'olive_card',
      recordType: 'card_bill',
      confidenceBoost: 3,
    };
  }

  if (/ゆうちょ|貯金残高|通常貯金|ゆうちょ通帳|jp\s*bank/i.test(normalizedText)) {
    return {
      preset: 'yucho',
      recordType: 'bank_balance',
      confidenceBoost: 3,
    };
  }

  if (/住信|sbi|ﾈｯﾄ銀行|ネット銀行|代表口座|ハイブリッド預金|目的別口座/i.test(normalizedText)) {
    return {
      preset: 'sbi',
      recordType: 'bank_balance',
      confidenceBoost: 3,
    };
  }

  if (/第四北越|第四銀行|北越銀行|だいし/i.test(normalizedText)) {
    return {
      preset: 'daishi',
      recordType: 'bank_balance',
      confidenceBoost: 3,
    };
  }

  if (/olive|三井住友|smbc|残高別|普通預金/i.test(lower)) {
    const looksLikeCard = /支払予定|ご請求|カード利用|引落予定/.test(normalizedText);
    return {
      preset: looksLikeCard ? 'olive_card' : 'olive_bank',
      recordType: looksLikeCard ? 'card_bill' : 'bank_balance',
      confidenceBoost: 2,
    };
  }

  const looksLikeCard = /ご請求|お支払い予定|お支払予定|引き落とし|引落予定|カード/.test(
    normalizedText,
  );
  return {
    preset: 'other',
    recordType: looksLikeCard ? 'card_bill' : 'bank_balance',
    confidenceBoost: 0,
  };
}

export interface AmountCandidate {
  amount: number;
  label: string;
  score: number;
}

const POSITIVE_KEYWORDS: Array<[RegExp, number, string]> = [
  [/お?支払(い)?予定(金額|額)?|ご?請求(予定)?(金額|額)?|今回ご請求|確定(金額|額)/, 8, '請求・引落予定'],
  [/残高合計|現在残高|普通預金残高|貯金残高|現在高|口座残高|残高/, 8, '預金残高'],
  [/引落(し)?(予定)?(金額|額)?|口座振替(金額|額)?/, 6, '引落額'],
  [/代表口座/, 5, '代表口座'],
  [/合計/, 3, '合計'],
];

const NEGATIVE_KEYWORDS: Array<[RegExp, number, string]> = [
  [/ポイント|dポイント|vポイント|\bpt\b/i, -12, 'ポイント除外'],
  [/利用可能枠|限度額|ショッピング枠|キャッシング枠|リボ/, -10, '利用枠除外'],
  [/口座番号|店番|支店番号|お客様番号|問合|tel|電話/i, -12, '番号除外'],
  [/キャンペーン|特典|還元/, -6, '特典除外'],
];

export function extractAmountCandidates(normalizedText: string): AmountCandidate[] {
  const lines = normalizedText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const scored = new Map<number, AmountCandidate>();

  const numberPattern = /(?:¥|\\)?\s*(\d{1,3}(?:,\d{3})+|\d{3,8})\s*(円)?/g;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const prevLine = i > 0 ? lines[i - 1] : '';
    const context = `${prevLine} ${line}`;

    // Skip lines that look purely like dates or timestamps
    if (/^\d{4}[/-]\d{1,2}[/-]\d{1,2}/.test(line) && !/[円¥]/.test(line)) {
      continue;
    }

    let match: RegExpExecArray | null;
    numberPattern.lastIndex = 0;
    while ((match = numberPattern.exec(line)) !== null) {
      const rawDigits = match[1].replace(/,/g, '');
      const hasComma = match[1].includes(',');
      const hasCurrency = Boolean(match[2]) || match[0].includes('¥') || match[0].includes('\\');

      // Filter out unformatted 4-digit years (e.g. 2026) or 7-digit account numbers without currency/comma
      if (!hasComma && !hasCurrency) {
        if (rawDigits.length === 4 && Number(rawDigits) >= 1990 && Number(rawDigits) <= 2100) {
          continue;
        }
        if (rawDigits.length >= 7) {
          continue;
        }
      }

      const value = Number(rawDigits);
      if (!Number.isFinite(value) || value < 100 || value > 99999999) {
        continue;
      }

      // Skip date/time fragments like 2026/12/10 -> 2026
      const beforeChar = line[match.index - 1] ?? '';
      const afterChar = line[match.index + match[0].length] ?? '';
      if (beforeChar === '/' || afterChar === '/' || afterChar === ':' || beforeChar === ':') {
        continue;
      }
      if (afterChar === '年' || afterChar === '月' || afterChar === '日') {
        continue;
      }

      let score = 1;
      let label = '候補金額';
      if (hasCurrency) score += 3;
      if (hasComma) score += 2;

      for (const [regex, delta, tag] of POSITIVE_KEYWORDS) {
        if (regex.test(line)) {
          score += delta;
          label = tag;
        } else if (regex.test(prevLine)) {
          score += Math.ceil(delta * 0.6);
          label = tag;
        }
      }

      for (const [regex, delta] of NEGATIVE_KEYWORDS) {
        if (regex.test(context)) {
          score += delta;
        }
      }

      if (score <= 0) continue;

      const existing = scored.get(value);
      if (!existing || existing.score < score) {
        scored.set(value, { amount: value, label, score });
      }
    }
  }

  return Array.from(scored.values())
    .sort((a, b) => b.score - a.score || b.amount - a.amount)
    .slice(0, 6);
}

function extractFullOrReiwaDates(line: string): Array<{ iso: string; index: number }> {
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const results: Array<{ iso: string; index: number }> = [];
  const usedRanges: Array<[number, number]> = [];
  const overlaps = (start: number, end: number) =>
    usedRanges.some(([s, e]) => start < e && end > s);

  const reiwaRe = /(?:令和|R)\s*(元|\d{1,2})\s*[年./-]\s*(\d{1,2})\s*[月./-]\s*(\d{1,2})\s*日?/gi;
  let m: RegExpExecArray | null;
  while ((m = reiwaRe.exec(line)) !== null) {
    const eraYear = m[1] === '元' ? 1 : Number(m[1]);
    const y = 2018 + eraYear;
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (y >= 2019 && y <= 2050 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      results.push({ iso: `${y}-${pad2(mo)}-${pad2(d)}`, index: m.index });
      usedRanges.push([m.index, m.index + m[0].length]);
    }
  }

  const adRe = /(\d{4})\s*[年/-]\s*(\d{1,2})\s*[月/-]\s*(\d{1,2})\s*日?/g;
  while ((m = adRe.exec(line)) !== null) {
    if (overlaps(m.index, m.index + m[0].length)) continue;
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (y >= 2020 && y <= 2050 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      results.push({ iso: `${y}-${pad2(mo)}-${pad2(d)}`, index: m.index });
      usedRanges.push([m.index, m.index + m[0].length]);
    }
  }

  // Bare Reiwa dates without 令和/R prefix (e.g. 8年10月31日 -> 2026-10-31)
  const bareReiwaRe = /(?:^|[^\d])(\d{1,2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/g;
  while ((m = bareReiwaRe.exec(line)) !== null) {
    const start = m.index;
    const end = m.index + m[0].length;
    if (overlaps(start, end)) continue;
    const era = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (era >= 1 && era <= 30 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      const y = 2018 + era;
      results.push({ iso: `${y}-${pad2(mo)}-${pad2(d)}`, index: start });
      usedRanges.push([start, end]);
    }
  }

  return results.sort((a, b) => a.index - b.index);
}

export function extractDueDate(
  normalizedText: string,
  referenceDate = new Date(),
): string | undefined {
  const lines = normalizedText.split(/\r?\n/);
  const entries = lines.map((line, idx) => ({
    line,
    prevLine: idx > 0 ? lines[idx - 1] : '',
  }));
  const dueHeaderRe = /引落|支払|振替|期日|納期限/;
  // Prefer lines mentioning payment date or directly under a payment-date header row
  const prioritized = [
    ...entries.filter((e) => dueHeaderRe.test(e.line) || dueHeaderRe.test(e.prevLine)),
    ...entries,
  ];

  for (const { line, prevLine } of prioritized) {
    const dates = extractFullOrReiwaDates(line);
    if (dates.length >= 2) {
      const ctx = `${prevLine} ${line}`;
      if (/発行日/.test(ctx) && /期日|支払/.test(ctx)) {
        return dates[dates.length - 1].iso;
      }
      return dates[0].iso;
    }
    if (dates.length === 1) {
      return dates[0].iso;
    }

    // 12月10日 or 12/10
    const short = line.match(/(?<!\d)(\d{1,2})\s*[月/]\s*(\d{1,2})\s*日?/);
    if (short) {
      const m = Number(short[1]);
      const d = Number(short[2]);
      if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        let y = referenceDate.getFullYear();
        if (referenceDate.getMonth() + 1 === 12 && m === 1) {
          y += 1;
        }
        return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      }
    }
  }

  return undefined;
}

export function extractBillingMonth(
  normalizedText: string,
  referenceDate = new Date(),
  fallbackDueDate?: string,
): { billingMonth: string; isTwoMonthSpan: boolean } {
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const refM = referenceDate.getMonth() + 1;

  // 1. 2ヶ月分表記（例: 令和8年10〜11月分, 2026年10・11月分, 10月〜11月分, 10・11月分）
  const spanReiwa = normalizedText.match(
    /(?:令和|R)\s*(元|\d{1,2})\s*[年./-]?\s*(\d{1,2})\s*月?\s*[〜~\-・\/]\s*(\d{1,2})\s*月\s*(?:分|請求|検針|使用)?/i,
  );
  if (spanReiwa) {
    let y = 2018 + (spanReiwa[1] === '元' ? 1 : Number(spanReiwa[1]));
    const m1 = Number(spanReiwa[2]);
    const m2 = Number(spanReiwa[3]);
    if (m1 >= 1 && m1 <= 12 && m2 >= 1 && m2 <= 12) {
      if (m1 > m2) y += 1;
      return { billingMonth: `${y}-${pad2(m2)}`, isTwoMonthSpan: true };
    }
  }

  const spanAd = normalizedText.match(
    /(?:(\d{4})\s*年\s*)?(\d{1,2})\s*月?\s*[〜~\-・]\s*(\d{1,2})\s*月\s*(?:分|請求|検針|使用)/,
  );
  if (spanAd) {
    let y = spanAd[1] ? Number(spanAd[1]) : referenceDate.getFullYear();
    const m1 = Number(spanAd[2]);
    const m2 = Number(spanAd[3]);
    if (m1 >= 1 && m1 <= 12 && m2 >= 1 && m2 <= 12) {
      if (spanAd[1]) {
        if (m1 > m2) y += 1;
      } else if (m1 > m2 && refM === 12) {
        y += 1;
      } else if (m2 === 12 && refM === 1) {
        y -= 1;
      }
      return { billingMonth: `${y}-${pad2(m2)}`, isTwoMonthSpan: true };
    }
  }

  // 2. 明示的な「〜月分」（令和 / 西暦）
  const reiwaBun = normalizedText.match(
    /(?:令和|R)\s*(元|\d{1,2})\s*[年./-]\s*(\d{1,2})\s*月\s*(?:分|ご請求分|請求分|利用分|検針分)/i,
  );
  if (reiwaBun) {
    const y = 2018 + (reiwaBun[1] === '元' ? 1 : Number(reiwaBun[1]));
    const m = Number(reiwaBun[2]);
    if (m >= 1 && m <= 12) {
      return { billingMonth: `${y}-${pad2(m)}`, isTwoMonthSpan: false };
    }
  }

  const adBun = normalizedText.match(
    /(\d{4})\s*[年./-]\s*(\d{1,2})\s*月\s*(?:分|ご請求分|請求分|利用分|検針分)/,
  );
  if (adBun) {
    const y = Number(adBun[1]);
    const m = Number(adBun[2]);
    if (y >= 2020 && y <= 2050 && m >= 1 && m <= 12) {
      return { billingMonth: `${y}-${pad2(m)}`, isTwoMonthSpan: false };
    }
  }

  // 3. ラベル付き対象月
  const labeledMonth = normalizedText.match(
    /(?:対象月|請求月|ご請求月|利用月|検針月)\s*[:\s]*(?:(\d{4})\s*[年./-]\s*)?(\d{1,2})\s*月?/,
  );
  if (labeledMonth) {
    let y = labeledMonth[1] ? Number(labeledMonth[1]) : referenceDate.getFullYear();
    const m = Number(labeledMonth[2]);
    if (m >= 1 && m <= 12) {
      if (!labeledMonth[1]) {
        if (m === 12 && refM === 1) y -= 1;
        else if (m === 1 && refM === 12) y += 1;
      }
      return { billingMonth: `${y}-${pad2(m)}`, isTwoMonthSpan: false };
    }
  }

  // 4. 短縮「○月分」
  const shortBun = normalizedText.match(/(?<!\d)(\d{1,2})\s*月分/);
  if (shortBun) {
    const m = Number(shortBun[1]);
    if (m >= 1 && m <= 12) {
      let y = referenceDate.getFullYear();
      if (m === 12 && refM === 1) y -= 1;
      else if (m === 1 && refM === 12) y += 1;
      return { billingMonth: `${y}-${pad2(m)}`, isTwoMonthSpan: false };
    }
  }

  // 5. 日付の「日」が続かない令和・西暦年月
  const reiwaYm = normalizedText.match(
    /(?:令和|R)\s*(元|\d{1,2})\s*[年./-]\s*(\d{1,2})\s*月(?!\s*\d{1,2}\s*日)/i,
  );
  if (reiwaYm) {
    const y = 2018 + (reiwaYm[1] === '元' ? 1 : Number(reiwaYm[1]));
    const m = Number(reiwaYm[2]);
    if (m >= 1 && m <= 12) {
      return { billingMonth: `${y}-${pad2(m)}`, isTwoMonthSpan: false };
    }
  }

  // 6. 発行日・検針日行（またはその直前行にラベルがある行）の日付
  const lines = normalizedText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const prevLine = i > 0 ? lines[i - 1] : '';
    if (/発行日|検針日/.test(line) || /発行日|検針日/.test(prevLine)) {
      const dates = extractFullOrReiwaDates(line);
      if (dates.length > 0) {
        return { billingMonth: dates[0].iso.slice(0, 7), isTwoMonthSpan: false };
      }
    }
  }

  // 7. JA 5桁和暦取引日（例: 81020LPガス -> 2026-10）
  for (const line of lines) {
    if (!/ガス|水道|電気|L\s*P/i.test(line)) continue;
    const txMatch = line.match(
      /(?<!\d)([1-9])(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?=\D|$)/,
    );
    if (txMatch) {
      const y = 2018 + Number(txMatch[1]);
      const m = txMatch[2];
      return { billingMonth: `${y}-${m}`, isTwoMonthSpan: false };
    }
  }

  if (fallbackDueDate && /^\d{4}-\d{2}/.test(fallbackDueDate)) {
    return { billingMonth: fallbackDueDate.slice(0, 7), isTwoMonthSpan: false };
  }

  return {
    billingMonth: `${referenceDate.getFullYear()}-${pad2(refM)}`,
    isTwoMonthSpan: false,
  };
}

export function extractUtilityUsage(
  normalizedText: string,
  kind: UtilityKind,
): { usageValue?: number; usageUnit: 'kWh' | 'm3' } {
  const lines = normalizedText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (kind === 'electricity') {
    const preferred = [
      ...lines.filter((l) => /使用電力量|ご使用量|使用量/.test(l)),
      ...lines,
    ];
    for (const line of preferred) {
      const m = line.match(/(\d{1,5}(?:,\d{3})*(?:\.\d+)?)\s*k\s*w\s*h/i);
      if (m) {
        const val = Number(m[1].replace(/,/g, ''));
        if (Number.isFinite(val) && val >= 0) {
          return { usageValue: val, usageUnit: 'kWh' };
        }
      }
    }
    return { usageUnit: 'kWh' };
  }

  const nonPointer = lines.filter((l) => !/指針/.test(l));
  const preferred = [
    ...nonPointer.filter((l) => /ご使用水量|ご使用量|使用水量|使用量/.test(l)),
    ...nonPointer,
    ...lines,
  ];
  for (const line of preferred) {
    const m = line.match(/(\d{1,5}(?:,\d{3})*(?:\.\d+)?)\s*(?:m\s*[3³]|㎥|立方メートル)/i);
    if (m) {
      const val = Number(m[1].replace(/,/g, ''));
      if (Number.isFinite(val) && val >= 0) {
        return { usageValue: val, usageUnit: 'm3' };
      }
    }
  }

  // Fallback: compute gas/water usage from meter pointer delta (今回指針 - 前回指針)
  const pointerLines = lines.filter((l) => /指針/.test(l));
  if (pointerLines.length >= 2) {
    const parsePointer = (line: string): number | null => {
      const afterLabel = line.match(/指針[^\d]{0,8}(\d{1,6})(?:\s*[.,]\s*(\d{1,2}))?/);
      if (afterLabel) {
        const raw = afterLabel[2] ? `${afterLabel[1]}.${afterLabel[2]}` : afterLabel[1];
        const v = Number(raw);
        if (Number.isFinite(v) && v >= 0) return v;
      }
      const decMatch = line.match(/(\d{1,6})\s*[.,]\s*(\d{1,2})/);
      if (decMatch) {
        const v = Number(`${decMatch[1]}.${decMatch[2]}`);
        if (Number.isFinite(v) && v >= 0) return v;
      }
      return null;
    };

    const prevLine = pointerLines.find((l) => /前回.*指針/.test(l));
    const currLine = pointerLines.find((l) => /今回.*指針/.test(l));
    const prevVal = prevLine ? parsePointer(prevLine) : null;
    let currVal = currLine ? parsePointer(currLine) : null;

    // Handle OCR-garbled 今回 (e.g. 訪回指針 / 入回指針) by picking the other pointer line
    if (currVal === null && prevVal !== null) {
      for (const pl of pointerLines) {
        if (pl === prevLine) continue;
        const candidate = parsePointer(pl);
        if (candidate !== null && candidate !== prevVal) {
          currVal = candidate;
          break;
        }
      }
    }

    if (
      currVal !== null &&
      prevVal !== null &&
      currVal > prevVal &&
      currVal - prevVal < 500
    ) {
      return {
        usageValue: Math.round((currVal - prevVal) * 100) / 100,
        usageUnit: 'm3',
      };
    }
  }

  return { usageUnit: 'm3' };
}

export function matchAccountIdFromPreset(
  preset: BankPresetKey,
  accounts: Account[],
  activeOwner: MemberRole,
): string {
  const activeAccounts = accounts.filter((a) => a.isActive);

  if (preset === 'daishi') {
    const owned = activeAccounts.find(
      (a) => a.presetKey === 'daishi' && a.owner === activeOwner,
    );
    if (owned) return owned.id;
  }

  if (preset !== 'other') {
    const exact = activeAccounts.find((a) => a.presetKey === preset);
    if (exact) return exact.id;
  }

  // Fallback to first active bank account owned by activeOwner, or any active account
  return (
    activeAccounts.find((a) => a.owner === activeOwner && a.type === 'bank')?.id ??
    activeAccounts[0]?.id ??
    ''
  );
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractLinePositiveAmount(line: string): number | null {
  // Remove stock/fund tickers inside parentheses e.g. (7203), (9432) and dates
  const cleaned = line
    .replace(/[（(][0-9A-Za-z]{4,6}[）)]/g, ' ')
    .replace(/\d{4}[/-]\d{1,2}[/-]\d{1,2}/g, ' ')
    .replace(/\d{4}\s*年\s*\d{1,2}\s*月(?:\s*\d{1,2}\s*日)?/g, ' ')
    .replace(/,\s+(?=\d{3})/g, ',')
    .replace(/(\d{1,3})\.(\d{3})(?!\d)/g, '$1,$2');

  const pattern = /(?:([+\-＋−▲△])\s*)?(?:¥|\\)?\s*(\d{1,3}(?:,\d{3})+|\d{3,8})\s*(円|株|口|pt|ポイント|%|％)?/gi;
  let match: RegExpExecArray | null;
  let fallback: number | null = null;

  while ((match = pattern.exec(cleaned)) !== null) {
    const sign = match[1];
    const numStr = match[2].replace(/,/g, '');
    const unit = (match[3] ?? '').toLowerCase();
    if (unit === '株' || unit === '口' || unit === 'pt' || unit === 'ポイント' || unit === '%' || unit === '％') {
      continue;
    }
    const val = Number(numStr);
    if (!Number.isFinite(val) || val < 100 || val > 999999999) continue;
    // Skip signed P&L adjustments when unsigned balance exists
    if (sign) {
      if (fallback === null) fallback = val;
      continue;
    }
    return Math.round(val);
  }

  return fallback;
}

function matchInvestmentFromLine(
  line: string,
  investments: InvestmentAsset[],
): InvestmentAsset | undefined {
  const activeInv = investments.filter((inv) => inv.isActive);
  if (activeInv.length === 0) return undefined;

  // Avoid matching bank deposit lines from 住信SBIネット銀行
  if (/住信\s*sbi|sbi\s*ネット銀行|代表口座|ハイブリッド預金/i.test(line)) {
    return undefined;
  }

  const compactLine = line.replace(/\s+/g, '').toLowerCase();

  // 1. Ticker match (e.g. 7203, 9432, 8306)
  for (const inv of activeInv) {
    if (inv.ticker && new RegExp(`(?:^|[^0-9A-Za-z])${escapeRegExp(inv.ticker)}(?:$|[^0-9A-Za-z])`, 'i').test(line)) {
      return inv;
    }
  }

  // 2. Direct name or simplified base-name match
  for (const inv of activeInv) {
    const compactName = inv.name.replace(/\s+/g, '').toLowerCase();
    if (compactName.length >= 2 && compactLine.includes(compactName)) {
      return inv;
    }
    const baseName = inv.name
      .replace(/[（(].*?[）)]/g, '')
      .replace(/(?:ホールディングス|株式会社|投信|証券|積立|SBI)/g, '')
      .replace(/\s+/g, '')
      .toLowerCase();
    if (baseName.length >= 2 && compactLine.includes(baseName)) {
      return inv;
    }
  }

  // 3. Category keyword fallback (NISA / iDeCo)
  if (/ideco|イデコ|確定拠出|ベネフィット/i.test(line)) {
    return activeInv.find((inv) => inv.category === 'ideco');
  }
  if (/nisa|ニーサ|つみたて|オルカン|全世界株式|e?maxis|s&p\s*500/i.test(line)) {
    return activeInv.find((inv) => inv.category === 'nisa');
  }

  return undefined;
}

function matchAccountFromLine(
  line: string,
  accounts: Account[],
  activeOwner: MemberRole,
): Account | undefined {
  const active = accounts.filter((a) => a.isActive);
  if (active.length === 0) return undefined;

  // Direct account name match
  const compactLine = line.replace(/\s+/g, '').toLowerCase();
  for (const acc of active) {
    const compactShort = acc.shortName.replace(/\s+/g, '').toLowerCase();
    if (compactShort.length >= 3 && compactLine.includes(compactShort)) {
      return acc;
    }
  }

  if (/dカード|d\s*card|ドコモ|docomo/i.test(line)) {
    return active.find((a) => a.presetKey === 'dcard');
  }
  if (/vpass|olive.*クレジット|三井住友カード/i.test(line)) {
    return active.find((a) => a.presetKey === 'olive_card');
  }
  if (/ゆうちょ|jp\s*bank/i.test(line)) {
    return active.find((a) => a.presetKey === 'yucho');
  }
  if (/第四北越|第四銀行|北越銀行|だいし/i.test(line)) {
    const ownerHint: MemberRole = /妻/.test(line)
      ? 'wife'
      : /夫/.test(line)
        ? 'husband'
        : activeOwner;
    return (
      active.find((a) => a.presetKey === 'daishi' && a.owner === ownerHint) ??
      active.find((a) => a.presetKey === 'daishi')
    );
  }
  if (/住信\s*sbi|sbi\s*ネット銀行|ネット銀行|ハイブリッド預金/i.test(line)) {
    return active.find((a) => a.presetKey === 'sbi');
  }
  if (/olive|三井住友銀行|smbc/i.test(line)) {
    const isCard = /クレジット|請求|引落|支払/.test(line);
    return active.find((a) => a.presetKey === (isCard ? 'olive_card' : 'olive_bank'));
  }

  return undefined;
}

export function parseMultiEntryOcrText(
  normalizedText: string,
  accounts: Account[],
  investments: InvestmentAsset[],
  activeOwner: MemberRole,
): BatchDetectedItem[] {
  const rawLines = normalizedText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const items: BatchDetectedItem[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < rawLines.length; i += 1) {
    let line = rawLines[i];

    // Skip aggregate total / header / limit lines
    if (
      /評価額合計|資産合計|残高合計|口座別|総資産|ポイント|pt\b|利用可能枠|限度額|^合計[\s:¥\\0-9,円]*$/i.test(
        line,
      ) &&
      !/nisa|ideco|トヨタ|ntt|三菱|olive|第四|ゆうちょ|住信/i.test(line)
    ) {
      continue;
    }

    // If header contains e.g. "評価額合計 2,787,000円", skip it explicitly
    if (/^(?:評価額)?合計\b/.test(line)) {
      continue;
    }

    // Moneytree「パーソナル」カテゴリ合計画面（銀行口座 / クレジットカード / 証券）
    // OCRは「銀行 口座」「クレ ジッ トカ ー ド」のように文字間に空白が入るため、空白を除いて判定する
    const compactLine = line.replace(/\s+/g, '');
    const catMatch = /^(銀行口座|クレジットカード|証券|電子マネー|その他)$/.exec(compactLine);
    if (catMatch) {
      const cat = catMatch[1];
      if (cat === '電子マネー' || cat === 'その他') continue;
      let catAmount: number | null = null;
      for (let j = i + 1; j < Math.min(rawLines.length, i + 4); j += 1) {
        if (/^(銀行口座|クレジットカード|証券|電子マネー|その他)$/.test(rawLines[j].replace(/\s+/g, ''))) break;
        const a = extractLinePositiveAmount(rawLines[j]);
        if (a !== null) {
          catAmount = a;
          i = j;
          break;
        }
      }
      const key = `cat:${cat}`;
      if (!seen.has(key)) {
        seen.add(key);
        items.push({
          recordType:
            cat === '銀行口座'
              ? 'bank_balance'
              : cat === 'クレジットカード'
                ? 'card_bill'
                : 'investment_value',
          label: `Moneytree ${cat}合計`,
          amount: catAmount ?? 0,
          confidence: 'medium',
          note:
            catAmount === null
              ? '金額を読み取れませんでした。手入力してください'
              : 'カテゴリ合計です。反映先の口座/資産を選んでください',
        });
      }
      continue;
    }

    let amount = extractLinePositiveAmount(line);
    if (amount === null) {
      // Name and amount may be split across up to 3 following lines (typical OCR of list UIs)
      for (let j = i + 1; j < Math.min(rawLines.length, i + 4); j += 1) {
        const nextLine = rawLines[j];
        if (/更新|\d{1,2}:\d{2}|\d{4}[\/年]\d{1,2}/.test(nextLine) && extractLinePositiveAmount(nextLine) === null) {
          continue;
        }
        if (/合計|総資産|ポイント|利用可能枠|限度額/.test(nextLine)) break;
        if (/^(銀行口座|クレジットカード|証券|電子マネー|その他)$/.test(nextLine.replace(/\s+/g, ''))) break;
        const nextAmt = extractLinePositiveAmount(nextLine);
        if (nextAmt === null) continue;
        const nextIsOwnEntry =
          matchInvestmentFromLine(nextLine, investments) ||
          matchAccountFromLine(nextLine, accounts, activeOwner);
        if (nextIsOwnEntry) break;
        line = `${line} ${nextLine}`;
        amount = nextAmt;
        i = j;
        break;
      }
    }

    if (amount === null) continue;

    const inv = matchInvestmentFromLine(line, investments);
    if (inv) {
      const dedupeKey = `inv:${inv.id}`;
      if (!seen.has(dedupeKey)) {
        seen.add(dedupeKey);
        items.push({
          recordType: 'investment_value',
          investmentId: inv.id,
          label: inv.name,
          amount,
          confidence: 'high',
          note: '一括読取より反映',
        });
      }
      continue;
    }

    let acc = matchAccountFromLine(line, accounts, activeOwner);
    if (acc) {
      let recordType: 'card_bill' | 'bank_balance' =
        acc.type === 'credit_card' ? 'card_bill' : 'bank_balance';
      let key = `${recordType}:${acc.id}`;
      if (seen.has(key) && acc.presetKey) {
        // Same institution listed twice (e.g. 夫婦それぞれの第四北越) → use the other owner's account
        const alt = accounts.find(
          (a) =>
            a.isActive &&
            a.presetKey === acc!.presetKey &&
            a.id !== acc!.id &&
            !seen.has(`${recordType}:${a.id}`),
        );
        if (alt) {
          acc = alt;
          recordType = alt.type === 'credit_card' ? 'card_bill' : 'bank_balance';
          key = `${recordType}:${alt.id}`;
        }
      }
      if (!seen.has(key)) {
        seen.add(key);
        items.push({
          recordType,
          accountId: acc.id,
          label: acc.name,
          amount,
          confidence: 'high',
          note: '一覧スクショより反映',
        });
      }
      continue;
    }

    // Unmatched institution: keep it as a row so the user can pick the account manually
    const text = line.replace(/[¥\\\d,，.円\s+\-−]/g, '');
    if (text.length >= 2 && /銀行|信金|信用|金庫|農協|証券|カード|bank|card/i.test(text) && amount >= 1) {
      const key = `unmatched:${text}:${amount}`;
      if (!seen.has(key)) {
        seen.add(key);
        items.push({
          recordType: /カード|請求|引落|支払/.test(line) ? 'card_bill' : 'bank_balance',
          label: `${text.slice(0, 16)}（口座を選択）`,
          amount,
          confidence: 'low',
          note: '口座を手動で選択してください',
        });
      }
    }
  }

  // Moneytree カテゴリ画面で「クレジットカード」の見出しだけOCRで欠落した場合、
  // マイナス記号付きの金額行（例: -¥128,400 / -\128,400）をカード請求合計として補完する
  if ((seen.has('cat:銀行口座') || seen.has('cat:証券')) && !seen.has('cat:クレジットカード')) {
    for (const rawLine of rawLines) {
      if (/(?:^|\s)[-−]\s*(?:¥|\\)\s*\d/.test(rawLine)) {
        const negAmt = extractLinePositiveAmount(rawLine);
        if (negAmt !== null) {
          seen.add('cat:クレジットカード');
          const bankIdx = items.findIndex((it) => it.label === 'Moneytree 銀行口座合計');
          const cardItem: BatchDetectedItem = {
            recordType: 'card_bill',
            label: 'Moneytree クレジットカード合計',
            amount: negAmt,
            confidence: 'medium',
            note: 'カテゴリ合計です。反映先のカードを選んでください',
          };
          if (bankIdx >= 0) {
            items.splice(bankIdx + 1, 0, cardItem);
          } else {
            items.push(cardItem);
          }
          break;
        }
      }
    }
  }

  return items;
}

export function parseUtilitySlipOcrText(
  normalizedText: string,
  accounts: Account[],
  activeOwner: MemberRole,
  referenceDate = new Date(),
): {
  item: BatchDetectedItem;
  candidates: AmountCandidate[];
  providerLabel: string;
} | null {
  const isWater = /水道料金|上下水道|下水道使用料|水道局|ご使用水量|使用水量|水道使用量|水道メータ|水栓番号/.test(
    normalizedText,
  );
  const isGas =
    /ガス料金|都市ガス|プロパンガス|L\s*P\s*ガス|L\s*P\s*G|ガス(?:基本|設備|従量)?料金|ガス(?:ご?使用量|使用量)|北陸ガス|東京ガス|大阪ガス|東邦ガス|西部ガス|蒲原ガス|越後天然ガス|ニチガス|京葉ガス|静岡ガス|(?:ガス.*検針|検針.*ガス)/i.test(
      normalizedText,
    );
  const isElectric =
    /東北電力|よりそう\s*e\s*ねっと|tohoku-epco|電気料金|電気(?:ご?使用量|使用量)|使用電力量|従量電灯|よりそう[＋+]/i.test(
      normalizedText,
    ) ||
    (/\bk\s*w\s*h\b/i.test(normalizedText) && /料金|請求|支払|引落|検針|使用/.test(normalizedText));

  if (!isWater && !isGas && !isElectric) {
    return null;
  }

  const kind: UtilityKind = isWater ? 'water' : isGas ? 'gas' : 'electricity';

  let providerName =
    kind === 'electricity' ? '東北電力' : kind === 'gas' ? 'ガス' : '水道局';
  if (kind === 'electricity') {
    if (!/東北電力|よりそう\s*e\s*ねっと|tohoku-epco/i.test(normalizedText)) {
      const m = normalizedText.match(/([^\s　]+電力)/);
      providerName = m ? m[1].slice(0, 20) : '電気';
    }
  } else if (kind === 'gas') {
    const known = normalizedText.match(
      /(北陸ガス|東京ガス|大阪ガス|東邦ガス|西部ガス|蒲原ガス|越後天然ガス|ニチガス|京葉ガス|静岡ガス)/,
    );
    if (known) {
      providerName = known[1];
    } else if (/L\s*P\s*ガス|L\s*P\s*G/i.test(normalizedText)) {
      providerName = /購買取引明細書|組合|農協|\bJA\b/i.test(normalizedText)
        ? 'LPガス（JA）'
        : 'LPガス';
    } else {
      const m = normalizedText.match(/([一-龥ァ-ヶーA-Za-z]{2,12}ガス)/);
      if (m && !/プロパン|都市/.test(m[1])) {
        providerName = m[1];
      }
    }
  } else {
    const m = normalizedText.match(
      /([一-龥]{2,8}(?:都|道|府|県|市|区|町|村)\s*(?:上下)?水道(?:局|部|課|事業)?)/,
    );
    if (m) {
      providerName = m[1].replace(/\s+/g, '').slice(0, 20);
    }
  }

  const dueDate = extractDueDate(normalizedText, referenceDate);
  const { billingMonth, isTwoMonthSpan } = extractBillingMonth(
    normalizedText,
    referenceDate,
    dueDate,
  );
  const coveredMonths: 1 | 2 =
    kind === 'water' || isTwoMonthSpan || /2\s*[ヶかカヵ]月|隔月/.test(normalizedText)
      ? 2
      : 1;
  const { usageValue, usageUnit } = extractUtilityUsage(normalizedText, kind);

  const lines = normalizedText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const highKw =
    /(?:今回)?ご?請求(?:予定)?(?:金額|額)|請求合計|料金合計|お?支払(?:い)?(?:予定)?(?:金額|額)|口座振替(?:予定)?(?:金額|額)|引落(?:予定)?(?:金額|額)|納入(?:金額|額)|お買上(?:げ)?合計|当月請求額合計|当月お買い上げ額|合\s*計/;
  const medKw = /(?:電気|ガス|上下水道|水道)(?:ご?使用)?料金/;
  const penaltyKw =
    /基本料金|設備料金|従量料金|燃料費調整|原料費調整|再エネ|再生可能|消費税|内消費税|うち消費税|下水道使用料|前回|前年|前月請求|当月ご入金|入金額|ご入金|入金|ポイント|\bpt\b/i;

  const scored = new Map<number, AmountCandidate>();
  let hasExplicitTotal = false;

  const numPattern = /(\d{1,3}(?:,\d{3})+|\d{3,7})\s*(円|kwh|m3|m³|㎥|立方|a|w|v|pt|ポイント|%|％|日間|日分|口径|回)?/gi;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    if (
      /指針|お客様番号|お客さま番号|供給地点|水栓番号|検針番号|契約番号|照会番号|tel|電話/i.test(
        rawLine,
      ) &&
      !/請求|支払|引落|合計/.test(rawLine)
    ) {
      continue;
    }

    const line = rawLine
      .replace(/[（(][0-9A-Za-z]{4,6}[）)]/g, ' ')
      .replace(/\d{4}[/-]\d{1,2}[/-]\d{1,2}/g, ' ')
      .replace(/\d{4}\s*年\s*\d{1,2}\s*月(?:\s*\d{1,2}\s*日)?/g, ' ')
      .replace(/(?:令和|R)\s*(?:元|\d{1,2})\s*[年./-]\s*\d{1,2}\s*[月./-]\s*\d{1,2}\s*日?/gi, ' ')
      .replace(/(?<!\d)\d{1,2}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日/g, ' ')
      .replace(
        /(?<!\d)[1-9](?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?=\s*(?:L\s*P|ガス|入金|水道|電気))/gi,
        ' ',
      )
      .replace(/,\s+(?=\d{3})/g, ',')
      .replace(/(\d{1,3})\.(\d{3})(?!\d)/g, '$1,$2');
    const prevLine = i > 0 ? lines[i - 1] : '';
    const prev2Line = i > 1 ? lines[i - 2] : '';
    const summaryHeaderCtx = `${prevLine} ${prev2Line}`;
    const isSummaryValueRow =
      /前月請求/.test(summaryHeaderCtx) && /当月請求/.test(summaryHeaderCtx);
    const isPurchaseTotalLine = /お買上(?:げ)?合計/.test(line);

    const lineMatches: Array<{
      value: number;
      hasComma: boolean;
      hasCurrency: boolean;
      nearBefore: string;
      rawMatch: string;
    }> = [];

    let match: RegExpExecArray | null;
    numPattern.lastIndex = 0;
    while ((match = numPattern.exec(line)) !== null) {
      const unit = (match[2] ?? '').toLowerCase();
      if (
        unit === 'kwh' ||
        unit === 'm3' ||
        unit === 'm³' ||
        unit === '㎥' ||
        unit === '立方' ||
        unit === 'a' ||
        unit === 'w' ||
        unit === 'v' ||
        unit === 'pt' ||
        unit === 'ポイント' ||
        unit === '%' ||
        unit === '％' ||
        unit === '日間' ||
        unit === '日分' ||
        unit === '口径' ||
        unit === '回'
      ) {
        continue;
      }

      const rawDigits = match[1].replace(/,/g, '');
      const hasComma = match[1].includes(',');
      const nearBefore = line.slice(Math.max(0, match.index - 20), match.index);
      const hasYenPrefix = /[¥\\]\s*$/.test(nearBefore);
      const hasCurrency = unit === '円' || hasYenPrefix;

      if (!hasComma && !hasCurrency) {
        if (rawDigits.length === 4 && Number(rawDigits) >= 1990 && Number(rawDigits) <= 2100) {
          continue;
        }
        if (rawDigits.length >= 6) {
          continue;
        }
      }

      const beforeChar = line[match.index - 1] ?? '';
      const afterChar = line[match.index + match[0].length] ?? '';
      if (
        beforeChar === '/' ||
        afterChar === '/' ||
        afterChar === ':' ||
        beforeChar === ':' ||
        afterChar === '年' ||
        afterChar === '月' ||
        afterChar === '日' ||
        afterChar === '号' ||
        afterChar === '番'
      ) {
        continue;
      }

      const value = Number(rawDigits);
      if (!Number.isFinite(value) || value < 100 || value > 9999999) {
        continue;
      }

      lineMatches.push({
        value,
        hasComma,
        hasCurrency,
        nearBefore,
        rawMatch: match[0],
      });
    }

    if (isSummaryValueRow && lineMatches.length >= 2) {
      const rightmost = lineMatches[lineMatches.length - 1];
      let score = 13;
      if (rightmost.hasCurrency) score += 3;
      if (rightmost.hasComma) score += 2;
      hasExplicitTotal = true;
      const existing = scored.get(rightmost.value);
      if (!existing || existing.score < score) {
        scored.set(rightmost.value, {
          amount: rightmost.value,
          label: '当月請求額合計',
          score,
        });
      }
      continue;
    }

    for (let mIdx = 0; mIdx < lineMatches.length; mIdx += 1) {
      const lm = lineMatches[mIdx];
      let score = 1;
      let label = '候補金額';
      if (lm.hasCurrency) score += 3;
      if (lm.hasComma) score += 2;

      const localContext = `${lm.nearBefore} ${lm.rawMatch}`;
      let isHighOnThis = false;
      if (
        isPurchaseTotalLine &&
        mIdx === 0
      ) {
        score += 11;
        label = '当月お買上げ合計';
        isHighOnThis = true;
        hasExplicitTotal = true;
      } else if (isPurchaseTotalLine && mIdx > 0 && lineMatches[0].value >= lm.value * 3) {
        // Trailing tax column on お買上げ合計 row
        score -= 6;
      } else if (highKw.test(localContext)) {
        score += 10;
        label = '請求合計';
        isHighOnThis = true;
        hasExplicitTotal = true;
      } else if (highKw.test(line)) {
        score += 9;
        label = '請求合計';
        isHighOnThis = true;
        hasExplicitTotal = true;
      } else if (highKw.test(prevLine)) {
        score += 7;
        label = '請求合計';
        isHighOnThis = true;
        hasExplicitTotal = true;
      } else if (medKw.test(line)) {
        score += 5;
        label = kind === 'water' ? '水道料金' : kind === 'gas' ? 'ガス料金' : '電気料金';
      } else if (medKw.test(prevLine)) {
        score += 3;
        label = kind === 'water' ? '水道料金' : kind === 'gas' ? 'ガス料金' : '電気料金';
      }

      if (!isHighOnThis && penaltyKw.test(localContext)) {
        score -= 8;
      } else if (!isHighOnThis && penaltyKw.test(line)) {
        score -= 6;
      }

      if (score <= 0) continue;

      const existing = scored.get(lm.value);
      if (!existing || existing.score < score) {
        scored.set(lm.value, { amount: lm.value, label, score });
      }
    }
  }

  // Water slip fallback: if no explicit total line exists, sum 水道料金 + 下水道使用料
  if (kind === 'water' && !hasExplicitTotal) {
    let waterOnlyAmt: number | null = null;
    let sewerAmt: number | null = null;
    for (const rawLine of lines) {
      if (/水道料金/.test(rawLine) && !/上下水道|下水道/.test(rawLine)) {
        const a = extractLinePositiveAmount(rawLine);
        if (a !== null) waterOnlyAmt = a;
      } else if (/下水道(?:使用)?料/.test(rawLine)) {
        const a = extractLinePositiveAmount(rawLine);
        if (a !== null) sewerAmt = a;
      }
    }
    if (waterOnlyAmt !== null && sewerAmt !== null) {
      const sumAmt = waterOnlyAmt + sewerAmt;
      const existing = scored.get(sumAmt);
      if (!existing || existing.score < 15) {
        scored.set(sumAmt, {
          amount: sumAmt,
          label: '水道+下水道 合計',
          score: 15,
        });
      }
    }
  }

  const candidates = Array.from(scored.values())
    .sort((a, b) => b.score - a.score || b.amount - a.amount)
    .slice(0, 6);

  const top = candidates[0] ?? null;

  // Check payment method / linked account only on payment method lines
  let accountId: string | undefined;
  const paymentLines = lines.filter((l) =>
    /振替口座|引落口座|支払口座|お支払方法|支払方法|決済方法/.test(l),
  );
  for (const pLine of paymentLines) {
    if (/振込票|払込票|コンビニ|納入通知書/.test(pLine)) {
      accountId = undefined;
      break;
    }
    const matched = matchAccountFromLine(pLine, accounts, activeOwner);
    if (matched) {
      accountId = matched.id;
      break;
    }
  }

  const kindTitle =
    kind === 'electricity' ? '電気（東北電力）' : kind === 'gas' ? 'ガス' : '水道（2ヶ月ごと）';
  const monthLabel = `${Number(billingMonth.split('-')[1])}月分`;
  const usageLabel = usageValue !== undefined ? ` (${usageValue}${usageUnit})` : '';

  const item: BatchDetectedItem = {
    recordType: 'utility_bill',
    accountId,
    utilityKind: kind,
    providerName,
    coveredMonths,
    usageValue,
    usageUnit,
    label: `${providerName} ${monthLabel}${coveredMonths === 2 ? '・2ヶ月分' : ''}`,
    amount: top ? top.amount : 0,
    dueDate,
    billingMonth,
    confidence: top && top.score >= 8 ? 'high' : top ? 'medium' : 'low',
    note: `${kindTitle}${usageLabel} スクショより読取`,
  };

  return {
    item,
    candidates,
    providerLabel: providerName,
  };
}

export function parseUtilityHistoryTableText(
  normalizedText: string,
  _referenceDate = new Date(),
): {
  items: BatchDetectedItem[];
  providerLabel: string;
  summary: string;
} | null {
  if (/moneytree|口座一覧|保有資産一覧|全資産|◆明細/i.test(normalizedText)) {
    return null;
  }

  const isWater = /水道(?:使用|ご使用)実績|上下水道.*実績|水道料金.*ご使用水量/.test(
    normalizedText,
  );
  const isGas = /ガス(?:使用|ご使用)実績|ガス料金.*ご使用量/.test(normalizedText);
  const isElectric =
    /電気ご使用実績|ご使用電力量|東北電力|よりそう|電気料金|\bk\s*w\s*h\b/i.test(normalizedText);

  if (!isWater && !isGas && !isElectric) {
    return null;
  }

  const kind: UtilityKind = isWater ? 'water' : isGas ? 'gas' : 'electricity';
  let providerName =
    kind === 'electricity' ? '東北電力' : kind === 'gas' ? 'ガス' : '水道局';
  if (kind === 'electricity' && !/東北電力|よりそう|tohoku-epco/i.test(normalizedText)) {
    const pm = normalizedText.match(/([^\s　]+電力)/);
    providerName = pm ? pm[1].slice(0, 20) : '電気';
  }

  const pad2 = (n: number) => String(n).padStart(2, '0');
  const extractRowBillingMonth = (
    line: string,
  ): { billingMonth: string; tokenEnd: number; isTwoMonthSpan: boolean } | null => {
    const trimmed = line.trim();
    const prefixMatch = trimmed.match(/^(?:[•・*\-]?\s*(?:\d+\s+)?)/);
    const offset = prefixMatch ? prefixMatch[0].length : 0;
    const target = trimmed.slice(offset);

    const spanM = target.match(
      /^(?:(\d{4})\s*年\s*)?(\d{1,2})\s*月?\s*[〜~\-・]\s*(\d{1,2})\s*月(?:\s*分)?/,
    );
    if (spanM) {
      let y = spanM[1] ? Number(spanM[1]) : _referenceDate.getFullYear();
      const m1 = Number(spanM[2]);
      const m2 = Number(spanM[3]);
      if (m1 >= 1 && m1 <= 12 && m2 >= 1 && m2 <= 12) {
        if (m1 > m2 && spanM[1]) y += 1;
        return {
          billingMonth: `${y}-${pad2(m2)}`,
          tokenEnd: offset + spanM[0].length,
          isTwoMonthSpan: true,
        };
      }
    }

    const adM = target.match(
      /^(\d{4})\s*[年./-]\s*(\d{1,2})\s*月(?:\s*分)?(?!\s*\d{1,2}\s*日)/,
    );
    if (adM) {
      const y = Number(adM[1]);
      const m = Number(adM[2]);
      if (y >= 2015 && y <= 2050 && m >= 1 && m <= 12) {
        return {
          billingMonth: `${y}-${pad2(m)}`,
          tokenEnd: offset + adM[0].length,
          isTwoMonthSpan: false,
        };
      }
    }

    const reiwaM = target.match(
      /^(?:令和|R)\s*(元|\d{1,2})\s*[年./-]\s*(\d{1,2})\s*月(?:\s*分)?(?!\s*\d{1,2}\s*日)/i,
    );
    if (reiwaM) {
      const y = 2018 + (reiwaM[1] === '元' ? 1 : Number(reiwaM[1]));
      const m = Number(reiwaM[2]);
      if (y >= 2019 && y <= 2050 && m >= 1 && m <= 12) {
        return {
          billingMonth: `${y}-${pad2(m)}`,
          tokenEnd: offset + reiwaM[0].length,
          isTwoMonthSpan: false,
        };
      }
    }

    return null;
  };

  const lines = normalizedText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const byMonth = new Map<string, BatchDetectedItem>();

  for (let i = 0; i < lines.length; i += 1) {
    const startMatch = extractRowBillingMonth(lines[i]);
    if (!startMatch) continue;

    let combined = lines[i];
    if (!/[\d,]+円/.test(combined)) {
      for (let j = i + 1; j < Math.min(lines.length, i + 3); j += 1) {
        if (extractRowBillingMonth(lines[j])) break;
        combined = `${combined} ${lines[j]}`;
        i = j;
        if (/円/.test(combined)) break;
      }
    }

    const rest = combined
      .slice(startMatch.tokenEnd)
      .replace(/(\d{1,3})\.(\d{3})(?=円|\s|$)/g, '$1,$2');

    // Usage extraction on remainder
    const usageMatch = rest.match(/(\d{1,5}(?:,\d{3})*(?:\.\d+)?)\s*(k\s*w\s*h|m\s*[3³]|㎥)/i);
    const usageValue = usageMatch ? Number(usageMatch[1].replace(/,/g, '')) : undefined;
    const usageUnit: 'kWh' | 'm3' = kind === 'electricity' ? 'kWh' : 'm3';

    // Yen amounts extraction on remainder (skip dates)
    const cleanForYen = rest
      .replace(/\d{4}\s*[年/-]\s*\d{1,2}\s*[月/-]\s*\d{1,2}\s*日?/g, ' ')
      .replace(/(?:令和|R)\s*(?:元|\d{1,2})\s*[年./-]\s*\d{1,2}\s*[月./-]\s*\d{1,2}\s*日?/gi, ' ');
    const amounts: number[] = [];
    const yenPattern = /(?:¥|\\)?\s*(\d{1,3}(?:,\d{3})+|\d{2,7})\s*円/g;
    let ym: RegExpExecArray | null;
    while ((ym = yenPattern.exec(cleanForYen)) !== null) {
      const val = Math.round(Number(ym[1].replace(/,/g, '')));
      if (Number.isFinite(val) && val >= 100 && val <= 9999999) {
        amounts.push(val);
      }
    }

    if (amounts.length === 0) continue;

    // Tax sub-column rule: 東北電力「電気料金」「消費税等（再）」→ keep 電気料金 (amounts[0]), never sum
    const amount =
      amounts.length === 1 || /消費税/.test(normalizedText) || amounts[0] >= amounts[1] * 3
        ? amounts[0]
        : Math.max(...amounts);

    // Payment date extraction (入金日 / 引落日) after billingMonth
    let dueDate: string | undefined;
    const adDate = rest.match(/(\d{4})\s*[年/-]\s*(\d{1,2})\s*[月/-]\s*(\d{1,2})\s*日?/);
    if (adDate) {
      const y = Number(adDate[1]);
      const m = Number(adDate[2]);
      const d = Number(adDate[3]);
      if (y >= 2015 && y <= 2050 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        dueDate = `${y}-${pad2(m)}-${pad2(d)}`;
      }
    } else {
      const rwDate = rest.match(
        /(?:令和|R)\s*(元|\d{1,2})\s*[年./-]\s*(\d{1,2})\s*[月./-]\s*(\d{1,2})\s*日?/i,
      );
      if (rwDate) {
        const y = 2018 + (rwDate[1] === '元' ? 1 : Number(rwDate[1]));
        const m = Number(rwDate[2]);
        const d = Number(rwDate[3]);
        if (y >= 2019 && y <= 2050 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
          dueDate = `${y}-${pad2(m)}-${pad2(d)}`;
        }
      }
    }

    const coveredMonths: 1 | 2 = kind === 'water' || startMatch.isTwoMonthSpan ? 2 : 1;
    const utilityStatus: 'paid' | 'scheduled' = dueDate ? 'paid' : 'scheduled';
    const mNum = Number(startMatch.billingMonth.split('-')[1]);
    const usageLabel =
      usageValue !== undefined && Number.isFinite(usageValue) ? ` (${usageValue}${usageUnit})` : '';

    byMonth.set(startMatch.billingMonth, {
      recordType: 'utility_bill',
      utilityKind: kind,
      providerName,
      coveredMonths,
      usageValue: usageValue !== undefined && Number.isFinite(usageValue) ? usageValue : undefined,
      usageUnit,
      utilityStatus,
      label: `${providerName} ${startMatch.billingMonth}（${mNum}月分${coveredMonths === 2 ? '・2ヶ月分' : ''}）`,
      amount,
      dueDate,
      billingMonth: startMatch.billingMonth,
      confidence: 'high',
      note: `使用実績一覧より取込${usageLabel}`,
    });
  }

  const items = Array.from(byMonth.values()).sort((a, b) =>
    (b.billingMonth ?? '').localeCompare(a.billingMonth ?? ''),
  );

  if (items.length < 2) {
    return null;
  }

  const kindLabel = kind === 'electricity' ? '電気' : kind === 'gas' ? 'ガス' : '水道';
  const latest = items[0];
  const oldest = items[items.length - 1];
  return {
    items,
    providerLabel: `${providerName} ${kindLabel}使用実績一覧`,
    summary: `${providerName} ${items.length}ヶ月分（${oldest.billingMonth}〜${latest.billingMonth}）を一括検出しました`,
  };
}

/**
 * 東北電力「よりそうeねっと」の「過去のご使用実績」のような横並び表（1月〜6月 / 7月〜12月）を解析する
 */
export function parseHorizontalUtilityGridText(
  normalizedText: string,
  referenceDate = new Date(),
): {
  items: BatchDetectedItem[];
  providerLabel: string;
  summary: string;
} | null {
  if (/moneytree|口座一覧|保有資産一覧|全資産|◆明細/i.test(normalizedText)) {
    return null;
  }

  const isWater = /水道|ご使用水量|使用水量/.test(normalizedText);
  const isGas = /ガス/.test(normalizedText);
  const kind: UtilityKind = isWater ? 'water' : isGas ? 'gas' : 'electricity';
  const usageUnit: 'kWh' | 'm3' = kind === 'electricity' ? 'kWh' : 'm3';
  let providerName =
    kind === 'electricity' ? '東北電力' : kind === 'gas' ? 'ガス' : '水道局';
  if (kind === 'electricity' && /電力/.test(normalizedText) && !/東北電力|よりそう|tohoku-epco/i.test(normalizedText)) {
    const pm = normalizedText.match(/([^\s　]+電力)/);
    if (pm) providerName = pm[1].slice(0, 20);
  }

  const lines = normalizedText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const parseMonthHeader = (line: string): number[] | null => {
    const tokens = Array.from(line.matchAll(/(?:(\d{1,2})|([@＠○〇a-zA-Z]))\s*月/g));
    if (tokens.length < 4 || tokens.length > 12) return null;

    const rawMonths: Array<number | null> = tokens.map((m) => {
      if (!m[1]) return null;
      const n = Number(m[1]);
      return n >= 1 && n <= 12 ? n : null;
    });

    const validCount = rawMonths.filter((m) => m !== null).length;
    if (validCount < 3) return null;

    // Repair single garbled or duplicate month in ascending sequence (e.g. [1,2,3,4,5,5] or [1,2,3,4,5,null] -> 6)
    const repaired = [...rawMonths];
    for (let i = 0; i < repaired.length; i += 1) {
      const prev = i > 0 ? repaired[i - 1] : null;
      const next = i + 1 < repaired.length ? repaired[i + 1] : null;
      const cur = repaired[i];
      if (cur === null) {
        if (prev !== null && prev < 12) repaired[i] = prev + 1;
        else if (next !== null && next > 1) repaired[i] = next - 1;
      } else if (prev !== null && cur === prev && prev < 12) {
        repaired[i] = prev + 1;
      }
    }

    if (repaired.some((m) => m === null || m < 1 || m > 12)) return null;
    return repaired as number[];
  };

  const headers: Array<{ lineIdx: number; months: number[] }> = [];
  for (let i = 0; i < lines.length; i += 1) {
    const parsed = parseMonthHeader(lines[i]);
    if (parsed) {
      headers.push({ lineIdx: i, months: parsed });
    }
  }

  if (headers.length === 0) return null;

  const pad2 = (n: number) => String(n).padStart(2, '0');
  const refY = referenceDate.getFullYear();
  const refM = referenceDate.getMonth() + 1;
  const currentMonth = `${refY}-${pad2(refM)}`;
  const byMonth = new Map<string, BatchDetectedItem>();

  for (let h = 0; h < headers.length; h += 1) {
    const startIdx = headers[h].lineIdx + 1;
    const endIdx = h + 1 < headers.length ? headers[h + 1].lineIdx : lines.length;
    const months = headers[h].months;

    let amountNums: number[] | null = null;
    let usageNums: number[] | null = null;

    for (let i = startIdx; i < Math.min(endIdx, startIdx + 7); i += 1) {
      const cleaned = lines[i].replace(/(\d{1,3})\.(\d{3})(?=\s|$|円)/g, '$1,$2');
      const matches = Array.from(cleaned.matchAll(/\b(\d{1,3}(?:,\d{3})+|\d{2,5})\b/g));
      if (matches.length < 4) continue;

      const nums = matches.map((m) => Number(m[1].replace(/,/g, '')));
      const commaCount = matches.filter((m) => m[1].includes(',')).length;
      const largeCount = nums.filter((n) => n >= 1000).length;

      if ((commaCount >= 3 || largeCount >= 3) && nums.length >= months.length) {
        amountNums = nums.slice(-months.length);
      } else if (!amountNums && nums.length === months.length && nums.every((n) => n < 2000)) {
        usageNums = nums;
      }
    }

    if (!amountNums) continue;

    for (let k = 0; k < months.length; k += 1) {
      const m = months[k];
      const amount = Math.round(amountNums[k]);
      if (!Number.isFinite(amount) || amount < 100) continue;
      const y = m <= refM ? refY : refY - 1;
      const billingMonth = `${y}-${pad2(m)}`;
      const usageValue = usageNums ? usageNums[k] : undefined;
      const utilityStatus: 'paid' | 'scheduled' =
        billingMonth < currentMonth ? 'paid' : 'scheduled';
      const usageLabel = usageValue !== undefined ? ` (${usageValue}${usageUnit})` : '';

      byMonth.set(billingMonth, {
        recordType: 'utility_bill',
        utilityKind: kind,
        providerName,
        coveredMonths: kind === 'water' ? 2 : 1,
        usageValue,
        usageUnit,
        utilityStatus,
        label: `${providerName} ${billingMonth}（${m}月分）`,
        amount,
        billingMonth,
        confidence: 'high',
        note: `過去のご使用実績表より取込${usageLabel}`,
      });
    }
  }

  const items = Array.from(byMonth.values()).sort((a, b) =>
    (b.billingMonth ?? '').localeCompare(a.billingMonth ?? ''),
  );
  if (items.length < 4) return null;

  const latest = items[0];
  const oldest = items[items.length - 1];
  return {
    items,
    providerLabel: `${providerName} ご使用実績表`,
    summary: `${providerName} ${items.length}ヶ月分（${oldest.billingMonth}〜${latest.billingMonth}）を一括検出しました`,
  };
}

function repairDotMatrixAmountTokens(line: string): string {
  const mapChar = (ch: string): string => {
    if (ch === 'T') return '7';
    if (ch === 'Q' || ch === 'O') return '0';
    if (ch === 'A') return '4';
    if (ch === 'l' || ch === 'I') return '1';
    return ch;
  };
  return line.replace(
    /(?<![A-Za-z0-9])(\d{1,3})[.,]\s*([0-9TQOAlI]{3})(?![A-Za-z0-9])/g,
    (full, head: string, tail: string) => {
      if (!/\d/.test(tail)) return full;
      const fixedTail = tail
        .split('')
        .map(mapChar)
        .join('');
      return `${head},${fixedTail}`;
    },
  );
}

export function parseExpenseDocumentOcrText(
  normalizedText: string,
  referenceDate = new Date(),
): {
  item: BatchDetectedItem;
  candidates: AmountCandidate[];
  categoryId: CategoryId;
  title: string;
  transactionDate: string;
} | null {
  // Guard: never hijack bank, card, portfolio, or Moneytree screens
  if (
    /moneytree|口座一覧|保有資産一覧|全資産|d\s*カード|vpass|olive.*クレジット|三井住友カード|住信\s*sbi|ゆうちょ通帳|普通預金残高|現在高|貯金残高|口座残高|◆明細/i.test(
      normalizedText,
    )
  ) {
    return null;
  }

  // Trigger on invoice / repair statement / receipt keywords (備明細 catches clipped 整備明細)
  if (
    !/請求書|整備明細|備明細|領収書|レシート|お買い上げ明細|納品書|お見積書|民間車検|車検工場|一般整備|自動車販売|診療明細|調剤明細|税抜金額|課税対象計|登録番号\s*:?\s*T\d{12,13}/i.test(
      normalizedText,
    )
  ) {
    return null;
  }

  // Category inference
  let categoryId: CategoryId = 'other_expense';
  if (
    /自動車|動車|車検|剖検|整備|整傷|タイヤ|オイル|ガソリン|給油|イグニッション|ウォッシャー|走行距離|原動機|総排気量|車両重量|CX-\d|5BA-/i.test(
      normalizedText,
    )
  ) {
    categoryId = 'transport';
  } else if (/病院|クリニック|医院|歯科|薬局|調剤|診療|医療|保険/.test(normalizedText)) {
    categoryId = 'insurance';
  } else if (/スーパー|食品|生鮮|青果|精肉|鮮魚|イオン|セブン|ローソン|ファミマ/.test(normalizedText)) {
    categoryId = 'food';
  } else if (/ドラッグ|ホームセンター|日用品|ダイソー|セリア/.test(normalizedText)) {
    categoryId = 'daily';
  } else if (/レストラン|カフェ|喫茶|居酒屋|食堂|ホテル|温泉/.test(normalizedText)) {
    categoryId = 'entertainment';
  } else if (/携帯|光回線|インターネット|プロバイダ/i.test(normalizedText)) {
    categoryId = 'telecom';
  } else if (/家賃|管理費|修繕|リフォーム/.test(normalizedText)) {
    categoryId = 'housing';
  }

  // Title extraction
  let title = '';
  const vendorMatch = normalizedText.match(
    /((?:株式会社|有限会社|合同会社|医療法人)[^\s\d()<>（）＜＞\n]{2,14})/,
  );
  if (vendorMatch) {
    const cleaned = vendorMatch[1]
      .replace(/[|｜:：,，.。、]+$/, '')
      .trim();
    if (cleaned.length >= 4) {
      title =
        categoryId === 'transport' &&
        /整備|整傷|備明細|車検|剖検/.test(normalizedText) &&
        !/整備/.test(cleaned)
          ? `${cleaned}（整備）`
          : cleaned;
    }
  }
  if (!title) {
    if (
      categoryId === 'transport' &&
      /整備|整傷|備明細|車検|剖検|自動車|動車/.test(normalizedText)
    ) {
      title = '自動車整備・車検';
    } else if (/請求書/.test(normalizedText)) {
      title = '請求書・支出';
    } else {
      title = 'レシート・支出';
    }
  }

  // Date extraction
  const lines = normalizedText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const pad2 = (n: number) => String(n).padStart(2, '0');
  let transactionDate = `${referenceDate.getFullYear()}-${pad2(referenceDate.getMonth() + 1)}-${pad2(referenceDate.getDate())}`;
  const datePriorityLines = [
    ...lines.filter((l) => /発行|締切|利用日|取引日|日付|請求日/.test(l)),
    ...lines,
  ];
  for (const dl of datePriorityLines) {
    const found = extractFullOrReiwaDates(dl);
    if (found.length > 0) {
      transactionDate = found[0].iso;
      break;
    }
  }

  // Amount extraction
  const skipLineRe =
    /お振込|振込先|口座番号|支店|出張所|当座|普通|TEL|FAX|〒|登録番号|お客様コード|伝票\s*No|車台番号|型式指定|類別区分|長さ|車両重量|総排気量|走行距離|\d+\s*km\b/i;
  const taxIncludedKw =
    /総\s*計|税込合計|今回ご?請求(?:金額|額)?|ご請求(?:金額|額)|領収(?:金額|額)|お支払い?(?:金額|額)/;
  const subtotalKw = /合\s*計|小\s*計|今回お買上|税抜(?:金額|額)?|課税対象計|対象計/;
  const taxKw = /消費税/;
  const penaltyKw = /繰越|残高|前回|ご入金|入金額|振込|部品|作業|技術|単価/;
  const summaryHeaderRe = /前回ご請求|ご入金額|調整|振込料|今回お買上|今回ご請求/;

  const numPattern =
    /(?:¥|\\)?\s*(\d{1,3}(?:,\d{3})+|\d{3,7})\s*(円|%|％|km|L|個|本|回|枚)?/gi;

  const scored = new Map<number, AmountCandidate>();
  let hasTaxIncludedTotal = false;
  let preTaxSubtotal: number | null = null;
  let taxAmount: number | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];
    if (skipLineRe.test(rawLine) && !taxIncludedKw.test(rawLine)) {
      continue;
    }

    const repaired = repairDotMatrixAmountTokens(rawLine)
      .replace(/[（(][0-9A-Za-z]{4,6}[）)]/g, ' ')
      .replace(/\d{4}[/-]\d{1,2}[/-]\d{1,2}/g, ' ')
      .replace(/\d{4}\s*年\s*\d{1,2}\s*月(?:\s*\d{1,2}\s*日)?/g, ' ')
      .replace(/(?:令和|R)\s*(?:元|\d{1,2})\s*[年./-]\s*\d{1,2}\s*[月./-]\s*\d{1,2}\s*日?/gi, ' ')
      .replace(/(?<!\d)\d{1,2}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日/g, ' ')
      .replace(/(?<!\d)\d{1,2}-\d{1,2}(?!\d)/g, ' ')
      .replace(/,\s+(?=\d{3})/g, ',')
      .replace(/(\d{1,3})\.(\d{3})(?!\d)/g, '$1,$2');

    const prevLine = i > 0 ? lines[i - 1] : '';
    const prev2Line = i > 1 ? lines[i - 2] : '';
    const headerCtx = `${prevLine} ${prev2Line}`;
    const isSummaryValueRow =
      (summaryHeaderRe.test(prevLine) || summaryHeaderRe.test(prev2Line)) &&
      /前回ご請求|今回ご請求|今回お買上/.test(headerCtx) &&
      !/消費税/.test(repaired);

    const lineMatches: Array<{
      value: number;
      hasComma: boolean;
      hasCurrency: boolean;
      rawMatch: string;
    }> = [];

    let m: RegExpExecArray | null;
    numPattern.lastIndex = 0;
    while ((m = numPattern.exec(repaired)) !== null) {
      const unit = (m[2] ?? '').toLowerCase();
      if (unit && unit !== '円') continue;
      const rawDigits = m[1].replace(/,/g, '');
      const hasComma = m[1].includes(',');
      const nearBefore = repaired.slice(Math.max(0, m.index - 10), m.index);
      const hasCurrency = unit === '円' || /[¥\\]\s*$/.test(nearBefore);

      if (!hasComma && !hasCurrency) {
        // Skip years, 6+ digit IDs, and 5-digit voucher numbers on detail rows
        if (rawDigits.length === 4 && Number(rawDigits) >= 1990 && Number(rawDigits) <= 2100) {
          continue;
        }
        if (rawDigits.length >= 6) continue;
        if (
          rawDigits.length === 5 &&
          /一般整備|整備代金|伝票/.test(rawLine) &&
          !taxIncludedKw.test(rawLine)
        ) {
          continue;
        }
      }

      const afterChar = repaired[m.index + m[0].length] ?? '';
      if (afterChar === '年' || afterChar === '月' || afterChar === '日' || afterChar === '番') {
        continue;
      }

      const value = Number(rawDigits);
      if (!Number.isFinite(value) || value < 100 || value > 9999999) continue;
      lineMatches.push({ value, hasComma, hasCurrency, rawMatch: m[0] });
    }

    if (lineMatches.length === 0) continue;

    if (isSummaryValueRow && lineMatches.length >= 2) {
      const rightmost = lineMatches[lineMatches.length - 1];
      let score = 14;
      if (rightmost.hasComma) score += 2;
      if (rightmost.hasCurrency) score += 2;
      hasTaxIncludedTotal = true;
      const existing = scored.get(rightmost.value);
      if (!existing || existing.score < score) {
        scored.set(rightmost.value, {
          amount: rightmost.value,
          label: '今回ご請求額',
          score,
        });
      }
      continue;
    }

    for (const lm of lineMatches) {
      let score = 1;
      let label = '候補金額';
      if (lm.hasCurrency) score += 3;
      if (lm.hasComma) score += 2;

      const isTaxLine = taxKw.test(rawLine) && !taxIncludedKw.test(rawLine);
      if (isTaxLine) {
        if (taxAmount === null || lm.value < taxAmount) {
          taxAmount = lm.value;
        }
        score -= 6;
      } else if (taxIncludedKw.test(rawLine)) {
        score += 13;
        label = '請求・総計（税込）';
        hasTaxIncludedTotal = true;
      } else if (subtotalKw.test(rawLine)) {
        score += 7;
        label = '合計（税抜候補）';
        if (
          /合\s*計|小\s*計|税抜|課税対象計|対象計/.test(rawLine) &&
          (preTaxSubtotal === null || lm.value > preTaxSubtotal)
        ) {
          preTaxSubtotal = lm.value;
        }
      } else if (penaltyKw.test(rawLine)) {
        score -= 7;
      }

      if (score <= 0) continue;
      const existing = scored.get(lm.value);
      if (!existing || existing.score < score) {
        scored.set(lm.value, { amount: lm.value, label, score });
      }
    }
  }

  // Fallback: compute 10% tax-included total from 合計/税抜金額 when green 総計 box is dropped by OCR
  if (
    !hasTaxIncludedTotal &&
    preTaxSubtotal !== null &&
    !/内消費|うち消費|税込/.test(normalizedText) &&
    /消費税|課税対象|対象計|税抜|整備明細|備明細/.test(normalizedText)
  ) {
    const taxIncluded =
      taxAmount !== null &&
      Math.abs(taxAmount - preTaxSubtotal * 0.1) <= Math.max(50, preTaxSubtotal * 0.03)
        ? preTaxSubtotal + taxAmount
        : Math.floor(preTaxSubtotal * 1.1);
    const existing = scored.get(taxIncluded);
    if (!existing || existing.score < 12) {
      scored.set(taxIncluded, {
        amount: taxIncluded,
        label: '総計（税込10%算出）',
        score: 12,
      });
    }
  }

  const candidates = Array.from(scored.values())
    .sort((a, b) => b.score - a.score || b.amount - a.amount)
    .slice(0, 6);
  const top = candidates[0] ?? null;

  const item: BatchDetectedItem = {
    recordType: 'expense',
    categoryId,
    owner: 'shared',
    expenseTitle: title,
    transactionDate,
    label: title,
    amount: top ? top.amount : 0,
    confidence: top && top.score >= 10 ? 'high' : top ? 'medium' : 'low',
    note: '請求書・明細書より読取',
  };

  return {
    item,
    candidates,
    categoryId,
    title,
    transactionDate,
  };
}

export function parseOcrTextToBankData(
  rawText: string,
  accounts: Account[],
  activeOwner: MemberRole,
  referenceDate = new Date(),
  investments: InvestmentAsset[] = [],
): ScreenshotAnalysisResult {
  const normalized = normalizeJapaneseNumberText(rawText);

  // 0. Check multi-month utility history tables (e.g. 東北電力「電気ご使用実績」PDF / 画面) BEFORE single-slip/email detection
  const historyTable = parseUtilityHistoryTableText(normalized, referenceDate);
  if (historyTable) {
    const first = historyTable.items[0];
    return {
      engine: 'ocr',
      recordType: 'utility_bill',
      detectedPreset: 'other',
      suggestedAccountId: '',
      amount: first.amount,
      candidates: historyTable.items.slice(0, 6).map((item) => ({
        amount: item.amount,
        label: item.label,
        score: 12,
      })),
      batchItems: historyTable.items,
      dueDate: first.dueDate,
      billingMonth: first.billingMonth,
      confidence: 'high',
      rawText,
      summary: historyTable.summary,
    };
  }

  // 0.5 Check 2x6 horizontal utility grid tables (e.g. よりそうeねっと「過去のご使用実績」スクショ)
  const horizontalGrid = parseHorizontalUtilityGridText(normalized, referenceDate);
  if (horizontalGrid) {
    const first = horizontalGrid.items[0];
    return {
      engine: 'ocr',
      recordType: 'utility_bill',
      detectedPreset: 'other',
      suggestedAccountId: '',
      amount: first.amount,
      candidates: horizontalGrid.items.slice(0, 6).map((item) => ({
        amount: item.amount,
        label: item.label,
        score: 12,
      })),
      batchItems: horizontalGrid.items,
      billingMonth: first.billingMonth,
      confidence: 'high',
      rawText,
      summary: horizontalGrid.summary,
    };
  }

  // 1. Check if the screenshot is a billing email (SMBC 口座引き落としお知らせ, Vpass, dカード GOLD, 東北電力)
  const looksLikeBillingEmail =
    /口座引き落としの事前お知らせ|口座引落予定日|SMBC_service@dn\.smbc\.co\.jp/i.test(normalized) ||
    /◆明細/.test(normalized) ||
    (/引落金額\s*:/.test(normalized) && /内容\s*:/.test(normalized)) ||
    (/東北電力|よりそう\s*e\s*ねっと|tohoku-epco/i.test(normalized) &&
      /電気料金|ご請求|お支払|ご使用量/.test(normalized));

  if (looksLikeBillingEmail) {
    const emailParsed = parseBillingEmailText(normalized, accounts, referenceDate);
    if (emailParsed.matched && emailParsed.items.length > 0) {
      const first = emailParsed.items[0];
      const matchedAcc = accounts.find((a) => a.id === first.accountId);
      const isUtility = first.recordType === 'utility_bill';
      return {
        engine: 'ocr',
        recordType: isUtility
          ? 'utility_bill'
          : first.recordType === 'bank_balance'
            ? 'bank_balance'
            : 'card_bill',
        detectedPreset: matchedAcc?.presetKey ?? (isUtility ? 'other' : 'olive_card'),
        suggestedAccountId:
          first.accountId ??
          (isUtility ? '' : matchAccountIdFromPreset('olive_card', accounts, activeOwner)),
        amount: first.amount,
        candidates: emailParsed.items.map((item) => ({
          amount: item.amount,
          label: item.label,
          score: 12,
        })),
        batchItems:
          emailParsed.items.length >= 2 || isUtility ? emailParsed.items : undefined,
        dueDate: emailParsed.dueDate ?? first.dueDate,
        billingMonth: first.billingMonth,
        confidence: 'high',
        rawText,
        summary: emailParsed.summary,
      };
    }
  }

  // 1.5 Check utility inspection / postal slips (電気・ガス・水道) BEFORE bank list/single bank detection
  // Postal slips often list `振替口座：第四北越銀行`, so check utility keywords first unless Moneytree/SBI list.
  if (!/moneytree|口座一覧|保有資産一覧|全資産/i.test(normalized)) {
    const utility = parseUtilitySlipOcrText(normalized, accounts, activeOwner, referenceDate);
    if (utility) {
      const matchedAcc = utility.item.accountId
        ? accounts.find((a) => a.id === utility.item.accountId)
        : undefined;
      const topAmt = utility.candidates[0]?.amount ?? null;
      return {
        engine: 'ocr',
        recordType: 'utility_bill',
        detectedPreset: matchedAcc?.presetKey ?? 'other',
        suggestedAccountId: utility.item.accountId ?? '',
        amount: topAmt,
        candidates: utility.candidates,
        batchItems: [utility.item],
        dueDate: utility.item.dueDate,
        billingMonth: utility.item.billingMonth,
        confidence: utility.item.confidence,
        rawText,
        summary: topAmt
          ? `${utility.item.label} / ¥${topAmt.toLocaleString('ja-JP')} を検出`
          : `${utility.item.label}（金額を手入力してください）`,
      };
    }
  }

  // 1.7 Check general expense invoices / automotive repair statements / receipts BEFORE multi-entry bank detection
  // Invoices often list multiple transfer-destination banks (e.g. 第四北越銀行 / 農協), which would otherwise look like a bank list.
  const expense = parseExpenseDocumentOcrText(normalized, referenceDate);
  if (expense) {
    return {
      engine: 'ocr',
      recordType: 'expense',
      detectedPreset: 'other',
      suggestedAccountId: '',
      amount: expense.item.amount > 0 ? expense.item.amount : null,
      candidates: expense.candidates,
      batchItems: [expense.item],
      confidence: expense.item.confidence,
      rawText,
      summary:
        expense.item.amount > 0
          ? `${expense.title} / ¥${expense.item.amount.toLocaleString('ja-JP')} を検出`
          : `${expense.title}（金額を手入力してください）`,
    };
  }

  // 2. Check multi-entry lists (Moneytree account list / SBI portfolio)
  const multiItems = parseMultiEntryOcrText(normalized, accounts, investments, activeOwner);
  const matchedCount = multiItems.filter((m) => m.accountId || m.investmentId || m.confidence === 'medium').length;
  if (
    matchedCount >= 2 ||
    (matchedCount === 1 && multiItems[0].recordType === 'investment_value') ||
    (matchedCount === 1 && multiItems.length >= 2)
  ) {
    const firstAccountItem = multiItems.find((m) => m.accountId);
    const matchedAcc = firstAccountItem
      ? accounts.find((a) => a.id === firstAccountItem.accountId)
      : undefined;
    const summaryPreview = multiItems
      .slice(0, 3)
      .map((m) => `${m.label} ¥${m.amount.toLocaleString('ja-JP')}`)
      .join(' / ');

    return {
      engine: 'ocr',
      recordType: firstAccountItem?.recordType === 'card_bill' ? 'card_bill' : 'bank_balance',
      detectedPreset: matchedAcc?.presetKey ?? 'other',
      suggestedAccountId:
        firstAccountItem?.accountId ??
        matchAccountIdFromPreset('other', accounts, activeOwner),
      amount: multiItems[0].amount,
      candidates: multiItems.slice(0, 6).map((item, idx) => ({
        amount: item.amount,
        label: item.label,
        score: 12 - idx,
      })),
      batchItems: multiItems,
      confidence: multiItems.length >= 2 ? 'high' : 'medium',
      rawText,
      summary: `${multiItems.length}件を一括検出（${summaryPreview}${multiItems.length > 3 ? ' …' : ''}）`,
    };
  }

  // 3. Single account / card bill fallback
  const detection = detectBankAndKind(normalized, activeOwner);
  const candidates = extractAmountCandidates(normalized);
  const suggestedAccountId = matchAccountIdFromPreset(
    detection.preset,
    accounts,
    activeOwner,
  );
  const matchedAccount = accounts.find((a) => a.id === suggestedAccountId);

  const dueDate =
    detection.recordType === 'card_bill'
      ? extractDueDate(normalized, referenceDate)
      : undefined;

  const top = candidates[0] ?? null;
  const confidence: ScreenshotAnalysisResult['confidence'] =
    top && top.score >= 8 && detection.preset !== 'other'
      ? 'high'
      : top && (top.score >= 5 || detection.preset !== 'other')
        ? 'medium'
        : 'low';

  const accountLabel = matchedAccount ? matchedAccount.name : '口座未特定';
  const summary = top
    ? `${accountLabel} / ¥${top.amount.toLocaleString('ja-JP')} を検出`
    : `${accountLabel}（金額を手入力または候補から選択してください）`;

  return {
    engine: 'ocr',
    recordType: detection.recordType,
    detectedPreset: detection.preset,
    suggestedAccountId,
    amount: top ? top.amount : null,
    candidates,
    dueDate,
    billingMonth: dueDate ? dueDate.slice(0, 7) : undefined,
    confidence,
    rawText,
    summary,
  };
}
