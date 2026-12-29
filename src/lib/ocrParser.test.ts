import { describe, expect, it } from 'vitest';
import { createDefaultAccounts, createDefaultInvestments } from '../data/presets';
import { parseMultiEntryOcrText, parseOcrTextToBankData } from './ocrParser';

const accounts = createDefaultAccounts();
const investments = createDefaultInvestments();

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

  it('parses SMBC billing notification screenshot text into card_bill', () => {
    const raw = `
      【三井住友銀行】口座引き落としの事前お知らせ
      口座引落予定日：2026年12月26日
      ◆明細 1
      引落金額： 82,500円
      内容 ： ミツイスミトモカード（カ
    `;
    const res = parseOcrTextToBankData(raw, accounts, 'husband', new Date('2026-12-05'), investments);
    expect(res.recordType).toBe('card_bill');
    expect(res.suggestedAccountId).toBe('acc-olive-card');
    expect(res.amount).toBe(82500);
    expect(res.dueDate).toBe('2026-12-26');
    expect(res.confidence).toBe('high');
  });

  it('extracts multiple bank & NISA entries from Moneytree summary list screenshot', () => {
    const raw = `
      Moneytree 口座一覧
      合計 2,492,000円
      三井住友銀行 Olive 715,000円
      第四北越銀行 435,000円
      ゆうちょ銀行 162,000円
      SBI証券 NISA 1,180,000円
    `;
    const batch = parseMultiEntryOcrText(raw, accounts, investments, 'husband');
    expect(batch).toHaveLength(4);
    expect(batch.find((b) => b.accountId === 'acc-olive-bank')?.amount).toBe(715000);
    expect(batch.find((b) => b.accountId === 'acc-daishi-husband')?.amount).toBe(435000);
    expect(batch.find((b) => b.accountId === 'acc-yucho-wife')?.amount).toBe(162000);
    expect(batch.find((b) => b.investmentId === 'inv-demo-nisa')?.amount).toBe(1180000);

    const res = parseOcrTextToBankData(raw, accounts, 'husband', new Date('2026-12-05'), investments);
    expect(res.batchItems).toHaveLength(4);
  });

  it('extracts multiple SBI securities holdings (stocks, NISA, iDeCo) from portfolio screenshot', () => {
    const raw = `
      SBI証券 保有資産一覧
      評価額合計 2,787,000円
      トヨタ自動車(7203) 310,000円
      NTT(9432) 242,000円
      三菱UFJ(8306) 385,000円
      NISA 1,180,000円
      SBI iDeCo 670,000円
    `;
    const res = parseOcrTextToBankData(raw, accounts, 'husband', new Date('2026-12-05'), investments);
    expect(res.batchItems).toHaveLength(5);
    expect(res.batchItems?.find((b) => b.investmentId === 'inv-demo-stock-1')?.amount).toBe(310000);
    expect(res.batchItems?.find((b) => b.investmentId === 'inv-demo-stock-2')?.amount).toBe(242000);
    expect(res.batchItems?.find((b) => b.investmentId === 'inv-demo-stock-3')?.amount).toBe(385000);
    expect(res.batchItems?.find((b) => b.investmentId === 'inv-demo-nisa')?.amount).toBe(1180000);
    expect(res.batchItems?.find((b) => b.investmentId === 'inv-demo-ideco')?.amount).toBe(670000);
  });
});

describe('parseMultiEntryOcrText (split lines / duplicates / unmatched)', () => {
  it('pairs names with amounts on following lines and keeps unmatched rows', () => {
    
    const text = [
      'ゆうちょ銀行',
      '更新 12:30',
      '¥120,000',
      '第四北越銀行',
      '¥340,000',
      '第四北越銀行',
      '¥56,000',
      'どこかの信用金庫',
      '¥78,000',
    ].join('\n');
    const items = parseMultiEntryOcrText(text, accounts, investments, 'husband');
    expect(items.length).toBe(4);
    const daishi = items.filter((i) => i.label.includes('第四'));
    expect(new Set(daishi.map((i) => i.accountId)).size).toBe(2);
    expect(items.some((i) => !i.accountId && i.amount === 78000)).toBe(true);
  });
});

describe('Moneytree category summary screen', () => {
  it('expands 銀行口座 / クレジットカード(マイナス) / 証券 into rows', () => {
    const raw = ['全資産', '¥1,500,000', '銀行口座', '¥300,000', 'クレジットカード', '-¥120,000', '電子マネー', '¥0', '証券', '¥1,200,000', 'その他'].join('\n');
    const res = parseOcrTextToBankData(raw, accounts, 'husband', new Date('2026-12-05'), investments);
    expect(res.batchItems?.map((b) => [b.recordType, b.amount])).toEqual([
      ['bank_balance', 300000],
      ['card_bill', 120000],
      ['investment_value', 1200000],
    ]);
  });
});

describe('Moneytree category screen with noisy OCR', () => {
  it('keeps a row even when the card amount is garbled', () => {
    const raw = ['全 資産', '間 9820.624 間', '銀行 口座', '\\412,345 上', 'クレ ジッ トカ ー ド', 'ゴン アク アン 5 リン', '電子 マネ ー', '\\0 則', '証券', '\\2,468,101 ご', 'その 他'].join('\n');
    const res = parseOcrTextToBankData(raw, accounts, 'husband', new Date('2026-12-05'), investments);
    expect(res.batchItems?.map((b) => [b.recordType, b.amount])).toEqual([
      ['bank_balance', 412345],
      ['card_bill', 0],
      ['investment_value', 2468101],
    ]);
  });

  it('infers credit card row from negative currency line when card header is missed, even with empty investments', () => {
    const raw = [
      '全 資産',
      '\\1,950,000',
      '銀行 口座',
      '\\412.345 マ て',
      '-\\128,400 ご',
      '電子 マネ ー',
      '\\O マ て',
      '証券',
      '\\1,666,055 ご',
      'その 他',
    ].join('\n');
    const res = parseOcrTextToBankData(raw, accounts, 'husband', new Date('2026-12-05'), []);
    expect(res.batchItems?.map((b) => [b.recordType, b.amount])).toEqual([
      ['bank_balance', 412345],
      ['card_bill', 128400],
      ['investment_value', 1666055],
    ]);
  });
});

describe('utility inspection slip OCR (東北電力・ガス・水道)', () => {
  it('parses postal gas inspection slip with Reiwa dates into utility_bill', () => {
    const raw = `
      ガスご使用量・料金のお知らせ
      検針日 令和8年12月2日
      令和8年11月分
      ガスご使用量 38 m3
      今回ご請求額 6,400円
      内消費税等 581円
      納期限 令和8年12月27日
      お支払方法 振込票
    `;
    const res = parseOcrTextToBankData(raw, accounts, 'husband', new Date('2026-12-05'), investments);
    expect(res.recordType).toBe('utility_bill');
    expect(res.amount).toBe(6400);
    expect(res.billingMonth).toBe('2026-11');
    expect(res.dueDate).toBe('2026-12-27');
    expect(res.suggestedAccountId).toBe('');
    expect(res.batchItems?.[0]).toMatchObject({
      recordType: 'utility_bill',
      utilityKind: 'gas',
      coveredMonths: 1,
      usageValue: 38,
      usageUnit: 'm3',
      amount: 6400,
    });
  });

  it('parses 2-month postal water slip, sums 水道+下水道 when total missing, and never misclassifies bank mention', () => {
    const raw = `
      新潟市水道局 上下水道使用量のお知らせ
      10月〜11月分
      水道料金 4,200円
      下水道使用料 3,600円
      ご使用水量 36 m3
      振替口座 第四北越銀行
      口座振替日 2026年12月25日
    `;
    const res = parseOcrTextToBankData(raw, accounts, 'husband', new Date('2026-12-05'), investments);
    expect(res.recordType).toBe('utility_bill');
    expect(res.amount).toBe(7800);
    expect(res.billingMonth).toBe('2026-11');
    expect(res.dueDate).toBe('2026-12-25');
    expect(res.suggestedAccountId).toBe('acc-daishi-husband');
    expect(res.batchItems?.[0]).toMatchObject({
      recordType: 'utility_bill',
      utilityKind: 'water',
      coveredMonths: 2,
      usageValue: 36,
      usageUnit: 'm3',
      amount: 7800,
    });
  });

  it('parses 東北電力 よりそうeねっと screenshot text', () => {
    const raw = `
      東北電力 よりそうeねっと
      2026年12月分 電気料金のお知らせ
      ご請求予定金額 11,800円
      使用電力量 320 kWh
      引落予定日：2026年12月26日
    `;
    const res = parseOcrTextToBankData(raw, accounts, 'husband', new Date('2026-12-05'), investments);
    expect(res.recordType).toBe('utility_bill');
    expect(res.amount).toBe(11800);
    expect(res.billingMonth).toBe('2026-12');
    expect(res.batchItems?.[0]).toMatchObject({
      utilityKind: 'electricity',
      providerName: '東北電力',
      coveredMonths: 1,
      usageValue: 320,
      usageUnit: 'kWh',
    });
  });

  it('handles Tesseract-spaced Japanese characters on 東北電力 screenshot', () => {
    const raw = `
      東 北 電 力 よ り そ う e ね っ と
      2026年12月分 電 気 料 金 の お 知 ら せ
      ご 請 求 予 定 金 額 11,800 円
      使 用 電 力 量 320 kWh
      引 落 予 定 日 ： 2026年12月26日
    `;
    const res = parseOcrTextToBankData(raw, accounts, 'husband', new Date('2026-12-05'), investments);
    expect(res.recordType).toBe('utility_bill');
    expect(res.amount).toBe(11800);
    expect(res.dueDate).toBe('2026-12-26');
    expect(res.batchItems?.[0]).toMatchObject({
      utilityKind: 'electricity',
      providerName: '東北電力',
      coveredMonths: 1,
      usageValue: 320,
      usageUnit: 'kWh',
    });
  });

  it('handles Tesseract-spaced Japanese characters on postal ガス検針票', () => {
    const raw = `
      ガ ス ご 使 用 量 ・ 料 金 の お 知 ら せ
      2026年12月分 都 市 ガ ス
      今 回 ご 請 求 額 6,400 円
      ガ ス ご 使 用 量 38 m3
      納 期 限 ： 2026年12月27日
    `;
    const res = parseOcrTextToBankData(raw, accounts, 'husband', new Date('2026-12-05'), investments);
    expect(res.recordType).toBe('utility_bill');
    expect(res.amount).toBe(6400);
    expect(res.dueDate).toBe('2026-12-27');
    expect(res.batchItems?.[0]).toMatchObject({
      utilityKind: 'gas',
      coveredMonths: 1,
      usageValue: 38,
      usageUnit: 'm3',
    });
  });

  it('handles Tesseract-spaced Japanese characters on 2-month postal 水道検針票', () => {
    const raw = `
      上 下 水 道 使 用 量 ・ 料 金 の お 知 ら せ
      11 月 〜 12 月 分 （ 2 ヶ 月 分 ）
      今 回 ご 請 求 予 定 金 額 7,800 円
      ご 使 用 水 量 36 m3
      納 期 限 ： 2026年12月28日
    `;
    const res = parseOcrTextToBankData(raw, accounts, 'husband', new Date('2026-12-05'), investments);
    expect(res.recordType).toBe('utility_bill');
    expect(res.amount).toBe(7800);
    expect(res.dueDate).toBe('2026-12-28');
    expect(res.batchItems?.[0]).toMatchObject({
      utilityKind: 'water',
      coveredMonths: 2,
      usageValue: 36,
      usageUnit: 'm3',
    });
  });

  it('classifies electricity slip by kWh + billing words even if colored header text was missed by OCR', () => {
    const raw = `
      ご 請 求 予 定 金 額
      11,800 円
      使 用 電 力 量 320 kWh
      引 落 予 定 日 ： 2026年12月26日
    `;
    const res = parseOcrTextToBankData(raw, accounts, 'husband', new Date('2026-12-05'), investments);
    expect(res.recordType).toBe('utility_bill');
    expect(res.amount).toBe(11800);
    expect(res.batchItems?.[0]).toMatchObject({
      utilityKind: 'electricity',
      usageValue: 320,
      usageUnit: 'kWh',
    });
  });
});

describe('multi-month utility history table OCR / PDF parser', () => {
  it('parses a 12-month synthetic 東北電力 ご使用実績 table, ignores 消費税等（再）, and infers paid vs scheduled', () => {
    const syntheticTable = [
      '■ 電気ご使用実績 東北電力株式会社',
      '作成日： 2026年12月14日',
      '■ご使用実績一覧',
      'ご使用月 ご使用電力量 電気料金 消費税等（再） 入金日',
      '2025年12月 185kWh 6,200円 563円 2025年12月24日',
      '2026年01月 240kWh 8,100円 736円 2026年01月26日',
      '2026年02月 230kWh 7,750円 704円 2026年02月25日',
      '2026年03月 215kWh 7,200円 654円 2026年03月25日',
      '2026年04月 205kWh 6,900円 627円 2026年04月24日',
      '2026年05月 190kWh 6,400円 581円 2026年05月27日',
      '2026年06月 160kWh 5,500円 500円 2026年06月24日',
      '2026年07月 180kWh 6,050円 550円 2026年07月27日',
      '2026年08月 210kWh 7,100円 645円 2026年08月26日',
      '2026年09月 175kWh 5,900円 536円 2026年09月28日',
      '2026年10月 170kWh 5,750円 522円 2026年10月26日',
      '2026年11月 225kWh 7,600円 690円 -',
    ].join('\n');

    const res = parseOcrTextToBankData(syntheticTable, accounts, 'husband', new Date('2026-12-14'));
    expect(res.recordType).toBe('utility_bill');
    expect(res.batchItems).toHaveLength(12);
    // Sorted newest-first
    expect(res.batchItems?.[0]).toMatchObject({
      utilityKind: 'electricity',
      providerName: '東北電力',
      billingMonth: '2026-11',
      amount: 7600,
      usageValue: 225,
      usageUnit: 'kWh',
      utilityStatus: 'scheduled',
      dueDate: undefined,
    });
    expect(res.batchItems?.[11]).toMatchObject({
      billingMonth: '2025-12',
      amount: 6200,
      usageValue: 185,
      utilityStatus: 'paid',
      dueDate: '2025-12-24',
    });
    // Ensure all 11 older months are paid and never sum tax column
    expect(res.batchItems?.filter((i) => i.utilityStatus === 'paid')).toHaveLength(11);
    expect(res.batchItems?.filter((i) => i.utilityStatus === 'scheduled')).toHaveLength(1);
    // Creation date 2026-12-14 is NOT misparsed as a 2026-12 billing row
    expect(res.batchItems?.some((i) => i.billingMonth === '2026-12')).toBe(false);
  });

  it('handles Tesseract-spaced multi-month table rows', () => {
    const raw = [
      '東 北 電 力 電 気 ご 使 用 実 績',
      '2026年09月 188kWh 6,150円 559円 2026年09月25日',
      '2026年10月 196kWh 6,420円 583円 2026年10月26日',
      '2026年11月 240kWh 7,950円 722円 -',
    ].join('\n');
    const res = parseOcrTextToBankData(raw, accounts, 'husband', new Date('2026-12-14'));
    expect(res.recordType).toBe('utility_bill');
    expect(res.batchItems).toHaveLength(3);
    expect(res.batchItems?.[0]).toMatchObject({
      billingMonth: '2026-11',
      amount: 7950,
      utilityStatus: 'scheduled',
    });
    expect(res.batchItems?.[2]).toMatchObject({
      billingMonth: '2026-09',
      amount: 6150,
      utilityStatus: 'paid',
      dueDate: '2026-09-25',
    });
  });

  it('does not trigger multi-month table mode on a single-month 東北電力 slip', () => {
    const singleRaw = [
      '東北電力 よりそうeねっと',
      '2026年12月分 電気料金のお知らせ',
      'ご請求予定金額 11,800円',
      '使用電力量 320 kWh',
      '引落予定日：2026年12月26日',
    ].join('\n');
    const res = parseOcrTextToBankData(singleRaw, accounts, 'husband', new Date('2026-12-05'));
    expect(res.recordType).toBe('utility_bill');
    expect(res.batchItems).toHaveLength(1);
    expect(res.batchItems?.[0].billingMonth).toBe('2026-12');
    expect(res.batchItems?.[0].utilityStatus).toBeUndefined();
  });

  it('parses 2x6 horizontal 12-month utility grid (よりそうeねっと 過去のご使用実績) with synthetic figures', () => {
    const gridOcr = [
      'よ り そ う e ね っ と 東 北 電 力',
      '過去のご使用実績',
      '月 1 月 2 月 3 月 4 月 5 月 6 月',
      'ご使用量 (kWh) 210 205 198 185 170 155',
      'ご請求金額 (円) 7.100 6.900 6.650 6.200 5.750 5.200',
      '月 7 月 8 月 9 月 10 月 11 月 12 月',
      'ご使用量 (kWh) 180 195 172 165 215 260',
      'ご請求金額 (円) 6.050 6.550 5.800 5.550 7.250 8.800',
    ].join('\n');

    const res = parseOcrTextToBankData(gridOcr, accounts, 'husband', new Date('2026-12-15'));
    expect(res.recordType).toBe('utility_bill');
    expect(res.batchItems).toHaveLength(12);
    expect(res.batchItems?.[0]).toMatchObject({
      utilityKind: 'electricity',
      providerName: '東北電力',
      billingMonth: '2026-12',
      amount: 8800,
      usageValue: 260,
      usageUnit: 'kWh',
      utilityStatus: 'scheduled',
    });
    expect(res.batchItems?.[11]).toMatchObject({
      billingMonth: '2026-01',
      amount: 7100,
      usageValue: 210,
      utilityStatus: 'paid',
    });
    expect(res.batchItems?.filter((i) => i.utilityStatus === 'paid')).toHaveLength(11);
  });

  it('parses cropped 2x6 horizontal grid even when 6月 header is garbled by OCR', () => {
    const croppedOcr = [
      '月 1 月 2 月 3 月 4 月 5 月 @ 月',
      'Wa 210 205 198 185 170 155',
      '7.100 6.900 6.650 6.200 5.750 5.200',
      '月 7 月 8 月 9 月 10 月 11 月 12 月',
      'Wa 180 195 172 165 215 260',
      '6.050 6.550 5.800 5.550 7.250 8.800',
    ].join('\n');

    const res = parseOcrTextToBankData(croppedOcr, accounts, 'husband', new Date('2026-12-15'));
    expect(res.recordType).toBe('utility_bill');
    expect(res.batchItems).toHaveLength(12);
    expect(res.batchItems?.find((i) => i.billingMonth === '2026-06')).toMatchObject({
      amount: 5200,
      usageValue: 155,
      utilityStatus: 'paid',
    });
  });
});

describe('JA 購買取引明細書 (LPガス) OCR parser', () => {
  it('detects OCR-spaced L P ガス, computes pointer delta m3, picks お買上げ合計, and ignores footer bank transfer guide', () => {
    const raw = [
      '購買 取引 明細 書',
      '80920L P ガス 基本 料金 10 % 2500',
      'L P ガス 設備 料金 0',
      '訪 回 指針 512. 60 10 % 115 9840',
      '前 回 指針 501. 10',
      'ぐ 〇 の 〇 お 買上 げ 合 計 〇 ぐ の 12340 1121',
      '80926 入 金 14200',
      '振込 口座 が 不明 な 場合 は 以下 の 第 四 北 越 銀行 へ 振込 くだ さい 。',
    ].join('\n');

    const res = parseOcrTextToBankData(raw, accounts, 'husband', new Date('2026-12-28'));
    expect(res.recordType).toBe('utility_bill');
    expect(res.amount).toBe(12340);
    expect(res.billingMonth).toBe('2026-09');
    expect(res.suggestedAccountId).toBe('');
    expect(res.batchItems?.[0]).toMatchObject({
      recordType: 'utility_bill',
      utilityKind: 'gas',
      providerName: 'LPガス（JA）',
      amount: 12340,
      billingMonth: '2026-09',
      usageValue: 11.5,
      usageUnit: 'm3',
    });
  });

  it('picks rightmost 当月請求額合計 even when smaller than 前月請求額合計 and parses bare Reiwa dates', () => {
    const raw = [
      '購買取引明細書',
      '明細書発行日 | お支払い期日',
      '8年09月30日 8年10月20日',
      '80920 LPガス基本料金 2,100',
      '前月請求額合計 当月ご入金額 当月お買い上げ額 当月請求額合計',
      '14,200 14,200 7,890 7,890',
    ].join('\n');

    const res = parseOcrTextToBankData(raw, accounts, 'husband', new Date('2026-12-28'));
    expect(res.recordType).toBe('utility_bill');
    expect(res.amount).toBe(7890);
    expect(res.billingMonth).toBe('2026-09');
    expect(res.dueDate).toBe('2026-10-20');
    expect(res.batchItems?.[0]).toMatchObject({
      utilityKind: 'gas',
      providerName: 'LPガス（JA）',
      amount: 7890,
      billingMonth: '2026-09',
      dueDate: '2026-10-20',
    });
  });
});

describe('expense invoice and repair statement OCR parser', () => {
  it('parses automotive monthly invoice, picks rightmost 今回ご請求額, parses bare Reiwa date, and ignores transfer bank guide', () => {
    const raw = [
      '12月分請求書',
      'サンプル自動車整備工場',
      '8年12月15日発行',
      'お振込みは 第四北越銀行 サンプル支店 普通 1234567 へ',
      'サンプル農協 サンプル出張所 9876543',
      '前回ご請求額 ご入金額 調整 今回お買上額 今回ご請求額',
      '31,000 31,000 0 18,480 18,480',
      '繰越残高 49,480',
    ].join('\n');

    const res = parseOcrTextToBankData(raw, accounts, 'husband', new Date('2026-12-28'));
    expect(res.recordType).toBe('expense');
    expect(res.amount).toBe(18480);
    expect(res.suggestedAccountId).toBe('');
    expect(res.batchItems?.[0]).toMatchObject({
      recordType: 'expense',
      categoryId: 'transport',
      amount: 18480,
      transactionDate: '2026-12-15',
    });
  });

  it('repairs dot-matrix subtotal and computes 10% tax-included total when 総計 box is dropped', () => {
    const raw = [
      '整備明細書',
      'サンプル自動車整備工場',
      '一般整備 12345 4,000',
      '合計 16.8TQ',
      '課税対象計 (10%)',
    ].join('\n');

    const res = parseOcrTextToBankData(raw, accounts, 'husband', new Date('2026-12-28'));
    expect(res.recordType).toBe('expense');
    expect(res.amount).toBe(18557);
    expect(res.suggestedAccountId).toBe('');
    expect(res.batchItems?.[0]).toMatchObject({
      recordType: 'expense',
      categoryId: 'transport',
      amount: 18557,
    });
  });
});


