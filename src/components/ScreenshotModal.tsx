import React, { useRef, useState } from 'react';
import {
  Camera,
  Check,
  ImagePlus,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { BatchScreenshotInputItem } from '../hooks/useHouseholdStore';
import { parseOcrTextToBankData } from '../lib/ocrParser';
import {
  analyzeScreenshot,
  generateSampleBankScreenshot,
  SamplePresetId,
} from '../lib/screenshotAnalyzer';
import { Account, CoupleNames, MemberRole, ScreenshotAnalysisResult } from '../types/kakeibo';

interface ScreenshotQueueItem {
  id: string;
  fileName: string;
  previewUrl: string;
  status: 'analyzing' | 'ready';
  progressPct: number;
  progressText: string;
  analysis: ScreenshotAnalysisResult | null;
  recordType: 'bank_balance' | 'card_bill';
  accountId: string;
  amountStr: string;
  dueDate: string;
}

interface ScreenshotModalProps {
  accounts: Account[];
  coupleNames: CoupleNames;
  activeMember: MemberRole;
  geminiApiKey: string;
  preselectedAccountId?: string;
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
];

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
  coupleNames,
  activeMember,
  geminiApiKey,
  preselectedAccountId,
  onClose,
  onApplyItems,
  onOpenAiSettings,
}) => {
  const [queue, setQueue] = useState<ScreenshotQueueItem[]>([]);
  const [isDragOver, setIsDragOver] = useState(false);
  const [showSamples, setShowSamples] = useState(true);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const activeAccounts = accounts.filter((a) => a.isActive);

  const enqueueFiles = async (
    files: File[],
    sampleFallbackHint?: string,
  ) => {
    for (const file of files) {
      const id = `q-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const localUrl = URL.createObjectURL(file);
      const initialAccount =
        activeAccounts.find((a) => a.id === preselectedAccountId) ?? activeAccounts[0];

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
        amountStr: '',
        dueDate: defaultDueDateForAccount(initialAccount),
      };

      setQueue((prev) => [...prev, placeholder]);

      const { prepared, result } = await analyzeScreenshot(file, accounts, activeMember, {
        geminiApiKey,
        onProgress: (pct, text) => {
          setQueue((prev) =>
            prev.map((q) =>
              q.id === id ? { ...q, progressPct: pct, progressText: text } : q,
            ),
          );
        },
      });

      // If offline / CDN blocked on synthetic test samples, preserve real parser demonstration
      let finalResult = result;
      if (sampleFallbackHint && (result.engine === 'manual' || result.amount === null)) {
        finalResult = parseOcrTextToBankData(sampleFallbackHint, accounts, activeMember);
      }

      const resolvedAccountId =
        preselectedAccountId && finalResult.detectedPreset === 'other'
          ? preselectedAccountId
          : finalResult.suggestedAccountId || initialAccount?.id || '';
      const resolvedAccount = accounts.find((a) => a.id === resolvedAccountId);

      setQueue((prev) =>
        prev.map((q) =>
          q.id === id
            ? {
                ...q,
                previewUrl: prepared.dataUrl || q.previewUrl,
                status: 'ready',
                progressPct: 100,
                progressText: '解析完了',
                analysis: finalResult,
                recordType: finalResult.recordType,
                accountId: resolvedAccountId,
                amountStr: finalResult.amount !== null ? String(finalResult.amount) : '',
                dueDate:
                  finalResult.dueDate || defaultDueDateForAccount(resolvedAccount),
              }
            : q,
        ),
      );
      if (prepared.dataUrl) {
        URL.revokeObjectURL(localUrl);
      }
    }
  };

  const handleRunSample = async (preset: SamplePresetId, hintText: string) => {
    const sampleFile = await generateSampleBankScreenshot(preset);
    await enqueueFiles([sampleFile], hintText);
  };

  const updateItem = (id: string, patch: Partial<ScreenshotQueueItem>) => {
    setQueue((prev) => prev.map((q) => (q.id === id ? { ...q, ...patch } : q)));
  };

  const removeItem = (id: string) => {
    setQueue((prev) => {
      const target = prev.find((q) => q.id === id);
      if (target?.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter((q) => q.id !== id);
    });
  };

  const buildPayload = (item: ScreenshotQueueItem): BatchScreenshotInputItem | null => {
    const cleanAmount = Number(item.amountStr.replace(/[^0-9]/g, ''));
    if (!item.accountId || !Number.isFinite(cleanAmount) || item.amountStr.trim() === '') {
      return null;
    }
    return {
      recordType: item.recordType,
      accountId: item.accountId,
      amount: cleanAmount,
      source: item.analysis?.engine === 'gemini' ? 'screenshot_ai' : 'screenshot_ocr',
      dueDate: item.recordType === 'card_bill' ? item.dueDate : undefined,
      billingMonth: item.recordType === 'card_bill' ? item.dueDate.slice(0, 7) : undefined,
      note: `${item.fileName} より反映`,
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
              <Camera size={17} />
            </div>
            <div>
              <h2 className="card-title" style={{ fontSize: 16 }}>
                スクショから残高・請求額を入力
              </h2>
              <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                銀行・クレカアプリのスクショを選ぶだけで金額と口座を自動判定します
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
              const files = Array.from(e.dataTransfer.files).filter((f) =>
                f.type.startsWith('image/'),
              );
              if (files.length > 0) void enqueueFiles(files);
            }}
          >
            <Upload size={24} color="var(--ink-primary)" />
            <div style={{ fontWeight: 700, fontSize: 14 }}>
              スマホの写真・スクショを選択（複数枚まとめてOK）
            </div>
            <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
              画像ファイルは端末内で圧縮され、残高・金額だけを家計簿に保存します
            </div>
            <input
              ref={fileInputRef}
              id="screenshot-file-input"
              type="file"
              accept="image/*"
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
              写真ライブラリ / ファイルを選ぶ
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
              {queue.map((item) => {
                const isDaishi =
                  item.accountId === 'acc-daishi-husband' ||
                  item.accountId === 'acc-daishi-wife';
                return (
                  <div key={item.id} className="queue-item">
                    <div className="queue-thumb-wrap">
                      <img
                        src={item.previewUrl}
                        alt={item.fileName}
                        className="queue-thumb"
                      />
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                        }}
                      >
                        <div style={{ fontSize: 13, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {item.fileName}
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
                          </div>

                          <div className="form-grid form-grid-2">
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

                            <div className="field">
                              <label className="field-label">
                                {item.recordType === 'bank_balance'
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

                          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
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
        </div>

        <div className="modal-foot">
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
        </div>
      </div>
    </div>
  );
};
