import React, { useState } from 'react';
import { X } from 'lucide-react';
import { Account } from '../types/kakeibo';

interface ManualEntryModalProps {
  mode: 'balance' | 'card_bill';
  accounts: Account[];
  initialAccountId: string;
  initialAmount?: number;
  initialDueDate?: string;
  onClose: () => void;
  onSubmitBalance: (accountId: string, balance: number, note?: string) => void;
  onSubmitCardBill: (accountId: string, amount: number, dueDate: string, note?: string) => void;
}

export const ManualEntryModal: React.FC<ManualEntryModalProps> = ({
  mode,
  accounts,
  initialAccountId,
  initialAmount,
  initialDueDate,
  onClose,
  onSubmitBalance,
  onSubmitCardBill,
}) => {
  const filteredAccounts = accounts.filter(
    (a) => a.isActive && a.type === (mode === 'balance' ? 'bank' : 'credit_card'),
  );
  const [accountId, setAccountId] = useState(
    filteredAccounts.some((a) => a.id === initialAccountId)
      ? initialAccountId
      : filteredAccounts[0]?.id ?? '',
  );
  const [amountStr, setAmountStr] = useState(
    initialAmount !== undefined ? String(initialAmount) : '',
  );
  const defaultDue = (() => {
    if (initialDueDate) return initialDueDate;
    const acc = accounts.find((a) => a.id === initialAccountId);
    const day = acc?.paymentDay ?? 10;
    const now = new Date();
    const offset = now.getDate() <= day ? 0 : 1;
    const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      Math.min(day, last),
    ).padStart(2, '0')}`;
  })();
  const [dueDate, setDueDate] = useState(defaultDue);
  const [note, setNote] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number(amountStr.replace(/[^0-9]/g, ''));
    if (!accountId || Number.isNaN(parsed)) return;
    if (mode === 'balance') {
      onSubmitBalance(accountId, parsed, note.trim() || '手入力で更新');
    } else {
      onSubmitCardBill(accountId, parsed, dueDate, note.trim() || '手入力で更新');
    }
    onClose();
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="手動入力">
      <div className="modal-panel" style={{ maxWidth: 480 }}>
        <div className="modal-head">
          <h2 className="card-title">
            {mode === 'balance' ? '銀行残高を手動で更新' : 'カード引き落とし予定額を更新'}
          </h2>
          <button
            type="button"
            className="btn btn-secondary btn-xs"
            onClick={onClose}
            aria-label="閉じる"
          >
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="modal-body">
            <div className="field">
              <label htmlFor="manual-account-select" className="field-label">
                対象口座・カード
              </label>
              <select
                id="manual-account-select"
                className="select"
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
              >
                {filteredAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}（{a.subtitle}）
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor="manual-amount-input" className="field-label">
                {mode === 'balance' ? '現在の残高（円）' : '引き落とし予定金額（円）'}
              </label>
              <input
                id="manual-amount-input"
                type="number"
                inputMode="numeric"
                min={0}
                required
                className="input input-lg-amount tabular-nums"
                placeholder="例: 150000"
                value={amountStr}
                onChange={(e) => setAmountStr(e.target.value)}
              />
            </div>

            {mode === 'card_bill' && (
              <div className="field">
                <label htmlFor="manual-due-input" className="field-label">
                  引き落とし日
                </label>
                <input
                  id="manual-due-input"
                  type="date"
                  required
                  className="input"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                />
              </div>
            )}

            <div className="field">
              <label htmlFor="manual-note-input" className="field-label">
                メモ（任意）
              </label>
              <input
                id="manual-note-input"
                type="text"
                className="input"
                placeholder="例: ボーナス入金後、家電購入分など"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
          </div>

          <div className="modal-foot">
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              キャンセル
            </button>
            <button id="manual-save-btn" type="submit" className="btn btn-primary">
              保存する
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
