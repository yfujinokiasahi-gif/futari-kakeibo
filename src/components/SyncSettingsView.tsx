import React, { useEffect, useRef, useState } from 'react';
import {
  Cloud,
  Copy,
  Download,
  KeyRound,
  Landmark,
  Mail,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Upload,
  Users,
} from 'lucide-react';
import { exportHouseholdJson } from '../lib/storage';
import { generateSyncCode, isSyncConfigured } from '../lib/sync';
import {
  Account,
  HouseholdState,
  LocalPreferences,
  Owner,
  SyncConfig,
  SyncStatus,
} from '../types/kakeibo';

interface SyncSettingsViewProps {
  state: HouseholdState;
  prefs: LocalPreferences;
  syncStatus: SyncStatus;
  syncError: string;
  onCreateSyncRoom: (config: SyncConfig) => Promise<void>;
  onJoinSyncRoom: (config: SyncConfig, preferRemote?: boolean) => Promise<void>;
  onDisconnectSync: () => void;
  onSyncNow: () => Promise<void>;
  onSaveGeminiKey: (key: string) => void;
  onUpdateCoupleNames: (husband: string, wife: string) => void;
  onUpdateAccount: (accountId: string, patch: Partial<Account>) => void;
  onAddAccount: (input: {
    name: string;
    shortName: string;
    subtitle: string;
    owner: Owner;
    type: 'bank' | 'credit_card';
    withdrawalAccountId?: string;
    paymentDay?: number;
  }) => void;
  onResetToDemo: () => void;
  onResetToBlank: () => void;
  onImportJson: (jsonText: string) => void;
  onOpenEmailImport: () => void;
  onShowToast: (msg: string, tone?: 'success' | 'info' | 'warning' | 'error') => void;
}

function buildGasTemplate(cfg: SyncConfig): string {
  const url = cfg.supabaseUrl.trim() || 'https://YOUR-PROJECT.supabase.co';
  const key = cfg.supabaseAnonKey.trim() || 'YOUR_SUPABASE_ANON_KEY';
  const code = cfg.syncCode.trim() || 'FUTARI-XXXXXX';
  const pass = cfg.passcode.trim() || 'YOUR_PASSCODE';
  return `// ふたり家計 - Gmail × GAS 請求メール自動取込 (scripts/gmail-sync.gs)
const CONFIG = {
  SUPABASE_URL: '${url}',
  SUPABASE_ANON_KEY: '${key}',
  SYNC_CODE: '${code}',
  PASSCODE: '${pass}',
  PROCESSED_LABEL: 'ふたり家計/取込済',
  LOOKBACK_DAYS: 14,
};

function sha256Hex_(input) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, input, Utilities.Charset.UTF_8);
  return bytes.map((b) => ('0' + ((b + 256) % 256).toString(16)).slice(-2)).join('');
}

function callSupabaseRpc_(fnName, payload) {
  const res = UrlFetchApp.fetch(CONFIG.SUPABASE_URL.replace(/\\/+$/, '') + '/rest/v1/rpc/' + fnName, {
    method: 'post',
    contentType: 'application/json',
    headers: { apikey: CONFIG.SUPABASE_ANON_KEY, Authorization: 'Bearer ' + CONFIG.SUPABASE_ANON_KEY },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
  });
  return JSON.parse(res.getContentText() || '{}');
}

function parseBillingEmail_(subject, body) {
  const text = (subject + '\\n' + body).replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[：]/g, ':');
  const dueM = text.match(/(?:口座引落予定日|お?支払(?:い)?(?:予定)?日)\\s*[:\\s]*(\\d{4})\\s*[年/-]\\s*(\\d{1,2})\\s*[月/-]\\s*(\\d{1,2})/);
  const now = new Date();
  const dueDate = dueM
    ? dueM[1] + '-' + ('0' + dueM[2]).slice(-2) + '-' + ('0' + dueM[3]).slice(-2)
    : now.getFullYear() + '-' + ('0' + (now.getMonth() + 1)).slice(-2) + '-26';
  const items = [];
  if (/口座引き落としの事前お知らせ|口座引落予定日|引落金額/.test(text)) {
    const blocks = text.indexOf('◆明細') >= 0 ? text.split(/◆明細\\s*\\d*/).slice(1) : [text];
    blocks.forEach((blk) => {
      const mAmt = blk.match(/引落金額\\s*:\\s*[¥\\\\]?\\s*([\\d,]+)\\s*円?/);
      const mC = blk.match(/内容\\s*:\\s*([^\\r\\n]+)/);
      if (!mAmt) return;
      const amount = Number(mAmt[1].replace(/,/g, ''));
      const payee = mC ? mC[1].trim() : '口座引き落とし';
      const accId = /dカード|ドコモ|nttファイナンス/i.test(payee) ? 'acc-dcard-wife' : 'acc-olive-card';
      if (amount > 0) items.push({ accountId: accId, amount: amount, dueDate: dueDate, note: 'GAS自動取込(' + payee + ')' });
    });
  } else if (/dカード|ドコモ/i.test(text) && /請求|支払/.test(text)) {
    const cleaned = text.split(/\\r?\\n/).filter((l) => !/ポイント|pt\\b/i.test(l)).join('\\n');
    const mAmt = cleaned.match(/(?:請求|支払)[金額予定]*\\s*[:]?\\s*[¥\\\\]?\\s*([\\d,]+)\\s*円?/);
    if (mAmt) items.push({ accountId: 'acc-dcard-wife', amount: Number(mAmt[1].replace(/,/g, '')), dueDate: dueDate, note: 'GAS自動取込(dカード)' });
  } else if (/vpass|三井住友カード|olive/i.test(text) && /請求|支払/.test(text)) {
    const mAmt = text.match(/(?:お?支払(?:い)?(?:予定)?金額|ご?請求金額)\\s*[:]?\\s*[¥\\\\]?\\s*([\\d,]+)\\s*円?/);
    if (mAmt) items.push({ accountId: 'acc-olive-card', amount: Number(mAmt[1].replace(/,/g, '')), dueDate: dueDate, note: 'GAS自動取込(Vpass)' });
  }
  return items;
}

function syncBillingEmailsToSupabase() {
  const label = GmailApp.getUserLabelByName(CONFIG.PROCESSED_LABEL) || GmailApp.createLabel(CONFIG.PROCESSED_LABEL);
  const query = '(from:SMBC_service@dn.smbc.co.jp OR subject:口座引き落としの事前お知らせ OR subject:dカード OR subject:Vpass) -label:"' + CONFIG.PROCESSED_LABEL + '" newer_than:' + CONFIG.LOOKBACK_DAYS + 'd';
  const threads = GmailApp.search(query, 0, 20);
  const parsed = [];
  threads.forEach((th) => {
    const msg = th.getMessages().pop();
    const hits = parseBillingEmail_(msg.getSubject(), msg.getPlainBody());
    hits.forEach((h) => parsed.push({ hit: h, thread: th }));
  });
  if (parsed.length === 0) return;
  const cleanCode = CONFIG.SYNC_CODE.toUpperCase().trim();
  const hash = sha256Hex_(cleanCode + ':' + CONFIG.PASSCODE);
  const pull = callSupabaseRpc_('sync_pull_household', { p_sync_code: cleanCode, p_passcode_hash: hash });
  if (!pull.ok || !pull.state) throw new Error('Supabase pull failed: ' + pull.error);
  const st = pull.state;
  st.cardBills = st.cardBills || [];
  const nowIso = new Date().toISOString();
  parsed.forEach(({ hit, thread }) => {
    const bm = hit.dueDate.slice(0, 7);
    const idx = st.cardBills.findIndex((b) => b.accountId === hit.accountId && b.billingMonth === bm && b.status === 'scheduled');
    if (idx >= 0) {
      st.cardBills[idx].amount = hit.amount; st.cardBills[idx].dueDate = hit.dueDate;
      st.cardBills[idx].source = 'email'; st.cardBills[idx].note = hit.note; st.cardBills[idx].updatedAt = nowIso;
    } else {
      st.cardBills.push({ id: 'bill-gas-' + Date.now() + '-' + Math.floor(Math.random() * 1000), accountId: hit.accountId, billingMonth: bm, amount: hit.amount, dueDate: hit.dueDate, status: 'scheduled', recordedBy: 'husband', source: 'email', note: hit.note, updatedAt: nowIso });
    }
    thread.addLabel(label);
  });
  st.updatedAt = nowIso;
  const push = callSupabaseRpc_('sync_push_household', { p_sync_code: cleanCode, p_passcode_hash: hash, p_state: st, p_expected_version: pull.version });
  if (!push.ok) throw new Error('Supabase push failed: ' + push.error);
}`;
}

export const SyncSettingsView: React.FC<SyncSettingsViewProps> = ({
  state,
  prefs,
  syncStatus,
  syncError,
  onCreateSyncRoom,
  onJoinSyncRoom,
  onDisconnectSync,
  onSyncNow,
  onSaveGeminiKey,
  onUpdateCoupleNames,
  onUpdateAccount,
  onAddAccount,
  onResetToDemo,
  onResetToBlank,
  onImportJson,
  onOpenEmailImport,
  onShowToast,
}) => {
  const [showGasPreview, setShowGasPreview] = useState(false);
  const [supabaseUrl, setSupabaseUrl] = useState(prefs.syncConfig.supabaseUrl);
  const [supabaseAnonKey, setSupabaseAnonKey] = useState(prefs.syncConfig.supabaseAnonKey);
  const [syncCode, setSyncCode] = useState(prefs.syncConfig.syncCode || generateSyncCode());
  const [passcode, setPasscode] = useState(prefs.syncConfig.passcode);
  const [syncBusy, setSyncBusy] = useState(false);

  const [geminiDraft, setGeminiDraft] = useState(prefs.geminiApiKey);
  const [husbandName, setHusbandName] = useState(state.coupleNames.husband);
  const [wifeName, setWifeName] = useState(state.coupleNames.wife);

  useEffect(() => {
    setHusbandName(state.coupleNames.husband);
    setWifeName(state.coupleNames.wife);
  }, [state.coupleNames.husband, state.coupleNames.wife]);

  const [newAccName, setNewAccName] = useState('');
  const [newAccOwner, setNewAccOwner] = useState<Owner>('husband');
  const [newAccType, setNewAccType] = useState<'bank' | 'credit_card'>('bank');
  const [newAccWithdrawal, setNewAccWithdrawal] = useState('acc-olive-bank');
  const [newAccDay, setNewAccDay] = useState('27');

  const importInputRef = useRef<HTMLInputElement>(null);

  const bankAccounts = state.accounts.filter((a) => a.isActive && a.type === 'bank');
  const cardAccounts = state.accounts.filter((a) => a.isActive && a.type === 'credit_card');
  const syncActive = isSyncConfigured(prefs.syncConfig);

  const handleCreateRoom = async () => {
    if (!supabaseUrl.trim() || !supabaseAnonKey.trim() || !syncCode.trim() || !passcode.trim()) {
      onShowToast('Supabase URL・Anon Key・世帯コード・合言葉を入力してください', 'warning');
      return;
    }
    setSyncBusy(true);
    try {
      await onCreateSyncRoom({
        supabaseUrl: supabaseUrl.trim(),
        supabaseAnonKey: supabaseAnonKey.trim(),
        syncCode: syncCode.trim().toUpperCase(),
        passcode: passcode.trim(),
      });
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'ルーム作成に失敗しました', 'error');
    } finally {
      setSyncBusy(false);
    }
  };

  const handleJoinRoom = async () => {
    if (!supabaseUrl.trim() || !supabaseAnonKey.trim() || !syncCode.trim() || !passcode.trim()) {
      onShowToast('Supabase URL・Anon Key・世帯コード・合言葉を入力してください', 'warning');
      return;
    }
    setSyncBusy(true);
    try {
      await onJoinSyncRoom({
        supabaseUrl: supabaseUrl.trim(),
        supabaseAnonKey: supabaseAnonKey.trim(),
        syncCode: syncCode.trim().toUpperCase(),
        passcode: passcode.trim(),
      });
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : '参加に失敗しました', 'error');
    } finally {
      setSyncBusy(false);
    }
  };

  const copyInviteText = async () => {
    const invite = `【ふたり家計 共有設定】\n世帯コード: ${prefs.syncConfig.syncCode || syncCode}\n合言葉: ${prefs.syncConfig.passcode || passcode}`;
    try {
      await navigator.clipboard.writeText(invite);
      onShowToast('LINE送信用テキストをコピーしました');
    } catch {
      onShowToast('コピーに失敗しました', 'warning');
    }
  };

  const handleDownloadJson = () => {
    const json = exportHouseholdJson(state);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `futari-kakeibo-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onShowToast('バックアップJSONをダウンロードしました');
  };

  const handleAddAccountSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAccName.trim()) return;
    onAddAccount({
      name: newAccName.trim(),
      shortName: newAccName.trim().slice(0, 10),
      subtitle: newAccType === 'bank' ? '銀行口座' : 'クレジットカード',
      owner: newAccOwner,
      type: newAccType,
      withdrawalAccountId: newAccType === 'credit_card' ? newAccWithdrawal : undefined,
      paymentDay: newAccType === 'credit_card' ? Number(newAccDay) || 27 : undefined,
    });
    setNewAccName('');
  };

  return (
    <div className="main-container">
      <div className="page-header">
        <div>
          <h2 className="page-title">夫婦リアルタイム同期・設定</h2>
          <p className="page-subtitle">
            Supabase同期で夫婦のスマホをリアルタイム共有し、AI読取や口座設定を管理します
          </p>
        </div>
      </div>

      {/* 1. Real-time Cloud Sync Card */}
      <section className="card" id="cloud-sync-card">
        <div className="card-header">
          <h3 className="card-title">
            <Cloud size={18} />
            夫婦リアルタイム共有（Supabase クラウド同期）
          </h3>
          <span
            className={`pill ${
              syncStatus === 'synced'
                ? 'pill-safe'
                : syncStatus === 'error' || syncStatus === 'offline'
                  ? 'pill-warning'
                  : 'pill-neutral'
            }`}
          >
            {syncStatus === 'synced'
              ? 'クラウド同期中'
              : syncStatus === 'offline'
                ? 'オフライン（復帰時に自動同期）'
                : syncStatus === 'error'
                  ? '同期エラー'
                  : '現在はローカル保存モード'}
          </span>
        </div>

        {syncError && (
          <div className="alert-panel danger" style={{ marginBottom: 14, padding: '10px 14px' }}>
            <div style={{ fontSize: 13, fontWeight: 600 }}>{syncError}</div>
          </div>
        )}

        <div className="form-grid form-grid-2">
          <div className="field">
            <label htmlFor="sync-supabase-url" className="field-label">
              Supabase Project URL
            </label>
            <input
              id="sync-supabase-url"
              type="url"
              className="input"
              placeholder="https://xxxxx.supabase.co"
              value={supabaseUrl}
              onChange={(e) => setSupabaseUrl(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="sync-supabase-key" className="field-label">
              Supabase Anon Key
            </label>
            <input
              id="sync-supabase-key"
              type="password"
              className="input"
              placeholder="eyJhbGci..."
              value={supabaseAnonKey}
              onChange={(e) => setSupabaseAnonKey(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="sync-room-code" className="field-label">
              世帯コード（夫婦共通）
            </label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                id="sync-room-code"
                type="text"
                className="input tabular-nums"
                placeholder="FUTARI-XXXXXX"
                value={syncCode}
                onChange={(e) => setSyncCode(e.target.value.toUpperCase())}
              />
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setSyncCode(generateSyncCode())}
              >
                自動生成
              </button>
            </div>
          </div>
          <div className="field">
            <label htmlFor="sync-passcode" className="field-label">
              合言葉（パスコード）
            </label>
            <input
              id="sync-passcode"
              type="password"
              className="input"
              placeholder="夫婦だけの合言葉（例: 4桁〜）"
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
            />
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
          {!syncActive ? (
            <>
              <button
                id="sync-create-room-btn"
                type="button"
                className="btn btn-primary btn-sm"
                disabled={syncBusy}
                onClick={() => void handleCreateRoom()}
              >
                新しい世帯ルームを作成（1人目）
              </button>
              <button
                id="sync-join-room-btn"
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={syncBusy}
                onClick={() => void handleJoinRoom()}
              >
                この世帯コードに参加（2人目）
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={syncBusy}
                onClick={() => void onSyncNow()}
              >
                <RefreshCw size={14} />
                今すぐ同期
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void copyInviteText()}>
                <Copy size={14} />
                妻/夫への共有情報をコピー
              </button>
              <button type="button" className="btn btn-danger-soft btn-sm" onClick={onDisconnectSync}>
                同期を解除
              </button>
            </>
          )}
        </div>

        <p style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 12, marginBottom: 0 }}>
          ※ Vercelに <code>VITE_SUPABASE_URL</code> と <code>VITE_SUPABASE_ANON_KEY</code>{' '}
          を設定してデプロイすると、2人目のスマホでは URL・Key の入力なしで「世帯コード」と「合言葉」だけで参加できます。詳細は{' '}
          <code>README.md</code> をご覧ください。
        </p>
      </section>

      {/* 2. Gemini AI Key & Couple Names */}
      <div className="two-col-grid">
        <section className="card" id="gemini-ai-settings-card">
          <div className="card-header">
            <h3 className="card-title">
              <Sparkles size={18} />
              スクショ高精度AI読取（Gemini API）
            </h3>
          </div>
          <p style={{ fontSize: 13, color: 'var(--ink-secondary)', marginTop: 0 }}>
            設定しなくても内蔵ブラウザOCRで動作しますが、Google AI Studio の無料 Gemini API
            キーを設定すると銀行スクショの認識精度が大きく向上します。
          </p>
          <div className="field">
            <label htmlFor="gemini-api-key-input" className="field-label">
              Gemini API Key（この端末にのみ保存）
            </label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                id="gemini-api-key-input"
                type="password"
                className="input"
                placeholder="AIzaSy..."
                value={geminiDraft}
                onChange={(e) => setGeminiDraft(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => onSaveGeminiKey(geminiDraft)}
              >
                <KeyRound size={14} />
                保存
              </button>
            </div>
          </div>
        </section>

        <section className="card">
          <div className="card-header">
            <h3 className="card-title">
              <Users size={18} />
              夫婦の表示名設定
            </h3>
          </div>
          <div className="form-grid form-grid-2">
            <div className="field">
              <label htmlFor="husband-name-input" className="field-label">
                夫側の表示名
              </label>
              <input
                id="husband-name-input"
                type="text"
                className="input"
                value={husbandName}
                onChange={(e) => setHusbandName(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="wife-name-input" className="field-label">
                妻側の表示名
              </label>
              <input
                id="wife-name-input"
                type="text"
                className="input"
                value={wifeName}
                onChange={(e) => setWifeName(e.target.value)}
              />
            </div>
          </div>
          <div style={{ marginTop: 12 }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => onUpdateCoupleNames(husbandName, wifeName)}
            >
              表示名を保存
            </button>
          </div>
        </section>
      </div>

      {/* 3. Account & Credit Card Linkage Management */}
      <section className="card" id="account-settings-card">
        <div className="card-header">
          <h3 className="card-title">
            <Landmark size={18} />
            口座・クレジットカード引落設定
          </h3>
        </div>

        <div className="list-stack" style={{ marginBottom: 16 }}>
          {cardAccounts.map((card) => (
            <div key={card.id} className="list-row">
              <div>
                <div style={{ fontWeight: 700 }}>{card.name}</div>
                <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                  所有者:{' '}
                  {card.owner === 'husband'
                    ? state.coupleNames.husband
                    : card.owner === 'wife'
                      ? state.coupleNames.wife
                      : '共通'}
                </div>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                <div className="field" style={{ minWidth: 200 }}>
                  <label className="field-label">引き落とし銀行口座</label>
                  <select
                    className="select"
                    value={card.withdrawalAccountId ?? ''}
                    onChange={(e) =>
                      onUpdateAccount(card.id, { withdrawalAccountId: e.target.value })
                    }
                  >
                    {bankAccounts.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field" style={{ width: 92 }}>
                  <label className="field-label">引落日</label>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    className="input tabular-nums"
                    value={card.paymentDay ?? 10}
                    onChange={(e) =>
                      onUpdateAccount(card.id, {
                        paymentDay: Math.min(31, Math.max(1, Number(e.target.value) || 10)),
                      })
                    }
                  />
                </div>
              </div>
            </div>
          ))}
        </div>

        <form
          onSubmit={handleAddAccountSubmit}
          style={{
            padding: 14,
            borderRadius: 12,
            background: 'var(--bg-subtle)',
          }}
        >
          <div className="field-label" style={{ marginBottom: 8 }}>
            新しい銀行口座・カードを追加
          </div>
          <div className="form-grid form-grid-3">
            <div className="field">
              <label className="field-label">口座・カード名</label>
              <input
                type="text"
                className="input"
                placeholder="例: 楽天カード / 地方銀行"
                value={newAccName}
                onChange={(e) => setNewAccName(e.target.value)}
              />
            </div>
            <div className="field">
              <label className="field-label">種別</label>
              <select
                className="select"
                value={newAccType}
                onChange={(e) => setNewAccType(e.target.value as 'bank' | 'credit_card')}
              >
                <option value="bank">銀行口座</option>
                <option value="credit_card">クレジットカード</option>
              </select>
            </div>
            <div className="field">
              <label className="field-label">所有者</label>
              <select
                className="select"
                value={newAccOwner}
                onChange={(e) => setNewAccOwner(e.target.value as Owner)}
              >
                <option value="husband">{state.coupleNames.husband}</option>
                <option value="wife">{state.coupleNames.wife}</option>
                <option value="shared">共通</option>
              </select>
            </div>
            {newAccType === 'credit_card' && (
              <>
                <div className="field">
                  <label className="field-label">引落口座</label>
                  <select
                    className="select"
                    value={newAccWithdrawal}
                    onChange={(e) => setNewAccWithdrawal(e.target.value)}
                  >
                    {bankAccounts.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label className="field-label">毎月の引落日</label>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    className="input tabular-nums"
                    value={newAccDay}
                    onChange={(e) => setNewAccDay(e.target.value)}
                  />
                </div>
              </>
            )}
          </div>
          <div style={{ marginTop: 10 }}>
            <button type="submit" className="btn btn-secondary btn-sm">
              <Plus size={14} />
              口座・カードを追加
            </button>
          </div>
        </form>
      </section>

      {/* 3.5 Gmail × GAS Billing Email Auto-Sync */}
      <section id="gas-sync-card" className="card">
        <div className="card-header">
          <h3 className="card-title">
            <Mail size={18} />
            請求メール自動取込（Gmail × GAS 連携・完全無料）
          </h3>
          <button
            type="button"
            className="btn btn-xs btn-secondary"
            onClick={onOpenEmailImport}
          >
            メール本文を手動取込
          </button>
        </div>

        <p style={{ fontSize: 13, color: 'var(--ink-secondary)', margin: '0 0 10px' }}>
          三井住友銀行の「口座引き落としの事前お知らせ」、Vpass、dカード GOLD のメールから、Google Apps Script（無料）を使って毎日自動で請求予定を反映できます。
        </p>

        <ol style={{ fontSize: 13, color: 'var(--ink-primary)', paddingLeft: 20, margin: '0 0 12px', lineHeight: 1.7 }}>
          <li>
            <strong>Yahoo!メール等をご利用の場合:</strong> Gmail の「設定 → アカウントとインポート → 他のアカウントのメールを確認（POP3）」またはメール転送で、請求通知メールを Gmail に届くようにします。
          </li>
          <li>
            上の「夫婦間クラウド同期（Supabase）」を設定しておくと、下のコピーボタンに <code>SYNC_CODE</code> と合言葉（<code>PASSCODE</code>）が自動入力されます。
          </li>
          <li>
            <a href="https://script.google.com" target="_blank" rel="noreferrer">script.google.com</a> で新しいプロジェクトを作成し、下のスクリプトを貼り付けて保存します（詳細版はリポジトリの <code>scripts/gmail-sync.gs</code>）。
          </li>
          <li>
            左メニューの時計アイコン（トリガー）から <code>syncBillingEmailsToSupabase</code> を「時間主導型・日付ベース・毎日午前8〜9時」に設定すると完全自動化できます。
          </li>
        </ol>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button
            id="copy-gas-script-btn"
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              const script = buildGasTemplate(prefs.syncConfig);
              if (navigator.clipboard?.writeText) {
                void navigator.clipboard.writeText(script);
              }
              onShowToast('GASスクリプトをコピーしました（script.google.com に貼り付けてください）');
            }}
          >
            <Copy size={14} />
            GAS 自動同期スクリプトをコピー
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setShowGasPreview((v) => !v)}
          >
            {showGasPreview ? 'コードを隠す' : 'コードを表示'}
          </button>
        </div>

        {showGasPreview && (
          <pre
            style={{
              marginTop: 12,
              padding: 12,
              borderRadius: 10,
              background: '#1E2421',
              color: '#F3F6F4',
              fontSize: 11,
              overflowX: 'auto',
              maxHeight: 280,
            }}
          >
            {buildGasTemplate(prefs.syncConfig)}
          </pre>
        )}
      </section>

      {/* 4. Backup & Reset */}
      <section className="card">
        <div className="card-header">
          <h3 className="card-title">バックアップ・データ初期化</h3>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={handleDownloadJson}>
            <Download size={15} />
            JSONで書き出す
          </button>

          <input
            ref={importInputRef}
            type="file"
            accept="application/json"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              const reader = new FileReader();
              reader.onload = () => {
                try {
                  onImportJson(String(reader.result ?? ''));
                } catch (err) {
                  onShowToast(
                    err instanceof Error ? err.message : '読み込みに失敗しました',
                    'error',
                  );
                }
              };
              reader.readAsText(file);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => importInputRef.current?.click()}
          >
            <Upload size={15} />
            JSONから復元
          </button>

          <button type="button" className="btn btn-secondary btn-sm" onClick={onResetToDemo}>
            <RotateCcw size={15} />
            サンプルデータを試す（デモ読込）
          </button>

          <button type="button" className="btn btn-danger-soft btn-sm" onClick={onResetToBlank}>
            残高・明細をすべてリセット（口座のみ残す）
          </button>
        </div>
      </section>
    </div>
  );
};
