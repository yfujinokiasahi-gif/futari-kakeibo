import { describe, expect, it } from 'vitest';
import { createDefaultAccounts } from '../data/presets';
import { parseBillingEmailText } from './emailParser';

const accounts = createDefaultAccounts();

describe('emailParser', () => {
  it('parses single-item SMBC direct debit pre-notification email (synthetic data)', () => {
    const email = `
      件名: 【三井住友銀行】口座引き落としの事前お知らせ
      口座引落予定日： 2026年12月26日

      ◆明細 1
      引落金額： 82,500円
      内容 ： ミツイスミトモカード（カ
    `;
    const res = parseBillingEmailText(email, accounts, new Date('2026-12-05'));
    expect(res.matched).toBe(true);
    expect(res.dueDate).toBe('2026-12-26');
    expect(res.items).toHaveLength(1);
    expect(res.items[0].accountId).toBe('acc-olive-card');
    expect(res.items[0].amount).toBe(82500);
    expect(res.items[0].dueDate).toBe('2026-12-26');
    expect(res.items[0].billingMonth).toBe('2026-12');
  });

  it('parses multi-item SMBC email and routes each item to Olive vs dカード GOLD', () => {
    const email = `
      【三井住友銀行】口座引き落としの事前お知らせ
      口座引落予定日：2026年12月28日

      ◆明細 1
      引落金額：65,000円
      内容 ： ミツイスミトモカード（カ

      ◆明細 2
      引落金額：48,000円
      内容 ： ＮＴＴファイナンス（dカード）
    `;
    const res = parseBillingEmailText(email, accounts, new Date('2026-12-05'));
    expect(res.matched).toBe(true);
    expect(res.items).toHaveLength(2);
    expect(res.items[0].accountId).toBe('acc-olive-card');
    expect(res.items[0].amount).toBe(65000);
    expect(res.items[1].accountId).toBe('acc-dcard-wife');
    expect(res.items[1].amount).toBe(48000);
  });

  it('parses dカード GOLD billing email and ignores point balance lines', () => {
    const email = `
      dカード GOLD ご請求確定のご案内
      保有dポイント： 4,820 pt
      ご利用可能枠： 1,500,000円
      ご請求予定金額： 78,200円
      お支払い日： 2026年12月10日
    `;
    const res = parseBillingEmailText(email, accounts, new Date('2026-12-05'));
    expect(res.matched).toBe(true);
    expect(res.items).toHaveLength(1);
    expect(res.items[0].accountId).toBe('acc-dcard-wife');
    expect(res.items[0].amount).toBe(78200);
    expect(res.items[0].dueDate).toBe('2026-12-10');
  });

  it('parses 東北電力（よりそうeねっと）electricity email into utility_bill with usage & dueDate', () => {
    const email = `
      件名: 【東北電力】電気料金のお知らせ（よりそうeねっと）
      2026年12月分 電気料金確定のお知らせ
      使用電力量： 320 kWh
      ご請求金額： 11,800円
      口座引落予定日： 2026年12月26日
      振替口座： 三井住友銀行
    `;
    const res = parseBillingEmailText(email, accounts, new Date('2026-12-05'));
    expect(res.matched).toBe(true);
    expect(res.items).toHaveLength(1);
    expect(res.items[0].recordType).toBe('utility_bill');
    expect(res.items[0].utilityKind).toBe('electricity');
    expect(res.items[0].providerName).toBe('東北電力');
    expect(res.items[0].billingMonth).toBe('2026-12');
    expect(res.items[0].amount).toBe(11800);
    expect(res.items[0].usageValue).toBe(320);
    expect(res.items[0].usageUnit).toBe('kWh');
    expect(res.items[0].accountId).toBe('acc-olive-bank');
  });

  it('returns helpful notice for login-only 東北電力 email without yen amount', () => {
    const email = `
      件名: 【東北電力】料金確定のご案内
      よりそうeねっとにログインして電気料金をご確認ください。
      https://www.tohoku-epco.co.jp/
    `;
    const res = parseBillingEmailText(email, accounts, new Date('2026-12-05'));
    expect(res.matched).toBe(false);
    expect(res.items).toHaveLength(0);
    expect(res.summary).toContain('本文に金額の記載がありません');
  });

  it('separates utility debit (トウホクデンリョク) from credit card bill in SMBC multi-item email', () => {
    const email = `
      【三井住友銀行】口座引き落としの事前お知らせ
      口座引落予定日：2026年12月26日

      ◆明細 1
      引落金額：65,000円
      内容 ： ミツイスミトモカード（カ

      ◆明細 2
      引落金額：11,800円
      内容 ： トウホクデンリョク（カ
    `;
    const res = parseBillingEmailText(email, accounts, new Date('2026-12-05'));
    expect(res.matched).toBe(true);
    expect(res.items).toHaveLength(2);
    expect(res.items[0].recordType).toBe('card_bill');
    expect(res.items[0].accountId).toBe('acc-olive-card');
    expect(res.items[1].recordType).toBe('utility_bill');
    expect(res.items[1].utilityKind).toBe('electricity');
    expect(res.items[1].accountId).toBe('acc-olive-bank');
    expect(res.items[1].amount).toBe(11800);
  });

  it('does not misclassify 東北電力 email mentioning dカード payment method as card_bill', () => {
    const email = `
      件名: 【東北電力】電気料金確定のお知らせ（よりそうeねっと）
      2026年12月分 電気料金
      使用電力量： 295 kWh
      ご請求金額： 10,450円
      お支払方法： dカード払い
      お支払い予定日： 2026年12月26日
    `;
    const res = parseBillingEmailText(email, accounts, new Date('2026-12-05'));
    expect(res.matched).toBe(true);
    expect(res.items).toHaveLength(1);
    expect(res.items[0].recordType).toBe('utility_bill');
    expect(res.items[0].utilityKind).toBe('electricity');
    expect(res.items[0].accountId).toBe('acc-dcard-wife');
    expect(res.items[0].amount).toBe(10450);
  });
});
