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
});
