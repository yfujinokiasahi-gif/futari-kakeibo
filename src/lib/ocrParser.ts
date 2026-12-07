import {
  Account,
  BankPresetKey,
  MemberRole,
  ScreenshotAnalysisResult,
} from '../types/kakeibo';

export function normalizeJapaneseNumberText(input: string): string {
  return input
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[，、]/g, ',')
    .replace(/[￥]/g, '¥')
    .replace(/[．]/g, '.')
    .replace(/[－−]/g, '-')
    .replace(/[：]/g, ':')
    .replace(/[／]/g, '/')
    .replace(/\u3000/g, ' ');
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
  if (/dカード|d\s*card|ドコモ|docomo|d払い/i.test(normalizedText)) {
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

export function extractDueDate(
  normalizedText: string,
  referenceDate = new Date(),
): string | undefined {
  const lines = normalizedText.split(/\r?\n/);
  // Prefer lines mentioning payment date
  const prioritized = [
    ...lines.filter((l) => /引落|支払|振替|期日/.test(l)),
    ...lines,
  ];

  for (const line of prioritized) {
    // 2026年12月10日 or 2026/12/10 or 2026-12-10
    const full = line.match(/(\d{4})\s*[年/-]\s*(\d{1,2})\s*[月/-]\s*(\d{1,2})\s*日?/);
    if (full) {
      const y = Number(full[1]);
      const m = Number(full[2]);
      const d = Number(full[3]);
      if (y >= 2020 && y <= 2050 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      }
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

export function parseOcrTextToBankData(
  rawText: string,
  accounts: Account[],
  activeOwner: MemberRole,
  referenceDate = new Date(),
): ScreenshotAnalysisResult {
  const normalized = normalizeJapaneseNumberText(rawText);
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
