import { describe, expect, it } from 'vitest';
import { createDefaultAccounts } from '../data/presets';
import { parseOcrTextToBankData } from './ocrParser';

const accounts = createDefaultAccounts();

describe('ocrParser', () => {
  it('parses ゆうちょ銀行 screenshot text and extracts savings balance', () => {
    const raw = `
      ゆうちょ通帳アプリ
      通常貯金
      現在高
      150,000円
      記号 11230 番号 45678901
    `;
    const result = parseOcrTextToBankData(raw, accounts, 'wife');
    expect(result.detectedPreset).toBe('yucho');
    expect(result.recordType).toBe('bank_balance');
    expect(result.suggestedAccountId).toBe('acc-yucho-wife');
    expect(result.amount).toBe(150000);
    expect(result.confidence).toBe('high');
  });

  it('parses dカード GOLD bill, ignores dポイント & credit limit, and extracts due date', () => {
    const raw = `
      dカード GOLD
      お支払い予定金額
      118,400円
      引落日：2026年12月10日
      保有dポイント 4,820 pt
      ご利用可能枠 1,500,000円
    `;
    const result = parseOcrTextToBankData(raw, accounts, 'wife', new Date('2026-12-05'));
    expect(result.detectedPreset).toBe('dcard');
    expect(result.recordType).toBe('card_bill');
    expect(result.suggestedAccountId).toBe('acc-dcard-wife');
    expect(result.amount).toBe(118400);
    expect(result.dueDate).toBe('2026-12-10');
    expect(result.billingMonth).toBe('2026-12');
  });

  it('distinguishes Olive bank balance vs Olive credit Vpass bill', () => {
    const oliveBankText = `
      三井住友銀行 Olive
      残高別預金
      普通預金残高
      ¥685,000
      Vポイント 1,250pt
    `;
    const bankRes = parseOcrTextToBankData(oliveBankText, accounts, 'husband');
    expect(bankRes.detectedPreset).toBe('olive_bank');
    expect(bankRes.recordType).toBe('bank_balance');
    expect(bankRes.suggestedAccountId).toBe('acc-olive-bank');
    expect(bankRes.amount).toBe(685000);

    const oliveCardText = `
      Vpass Olive フレキシブルペイ クレジットモード
      次回お支払い予定金額
      74,800円
      お支払日 12/26
    `;
    const cardRes = parseOcrTextToBankData(
      oliveCardText,
      accounts,
      'husband',
      new Date('2026-12-05'),
    );
    expect(cardRes.detectedPreset).toBe('olive_card');
    expect(cardRes.recordType).toBe('card_bill');
    expect(cardRes.suggestedAccountId).toBe('acc-olive-card');
    expect(cardRes.amount).toBe(74800);
    expect(cardRes.dueDate).toBe('2026-12-26');
  });

  it('disambiguates 第四北越銀行 between husband and wife using activeOwner', () => {
    const raw = `
      第四北越銀行アプリ
      普通預金 残高
      ４２０，０００円
    `;
    const husbandRes = parseOcrTextToBankData(raw, accounts, 'husband');
    expect(husbandRes.detectedPreset).toBe('daishi');
    expect(husbandRes.suggestedAccountId).toBe('acc-daishi-husband');
    expect(husbandRes.amount).toBe(420000);

    const wifeRes = parseOcrTextToBankData(raw, accounts, 'wife');
    expect(wifeRes.detectedPreset).toBe('daishi');
    expect(wifeRes.suggestedAccountId).toBe('acc-daishi-wife');
    expect(wifeRes.amount).toBe(420000);
  });

  it('parses 住信SBIネット銀行 representative account balance', () => {
    const raw = `
      住信SBIネット銀行
      代表口座 普通預金
      口座残高
      1,240,000 円
    `;
    const res = parseOcrTextToBankData(raw, accounts, 'husband');
    expect(res.detectedPreset).toBe('sbi');
    expect(res.suggestedAccountId).toBe('acc-sbi-husband');
    expect(res.amount).toBe(1240000);
  });
});
