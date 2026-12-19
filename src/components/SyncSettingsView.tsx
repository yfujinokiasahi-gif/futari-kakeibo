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
  return `// ふたり家計 - Gmail × GAS 請求・光熱費自動取込 (scripts/gmail-sync.gs)
const CONFIG = {
  SUPABASE_URL: '${url}',
  SUPABASE_ANON_KEY: '${key}',
  SYNC_CODE: '${code}',
  PASSCODE: '${pass}',
  PROCESSED_LABEL: 'ふたり家計/取込済',
  LOOKBACK_DAYS: 35,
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

function extractDueDate_(text, now) {
  const lines = text.split(/\\r?\\n/);
  const prioritized = lines.filter((l) => /引落|支払|振替|期日|納期限/.test(l)).concat(lines);
  for (let i = 0; i < prioritized.length; i++) {
    const line = prioritized[i];
    const reiwa = line.match(/(?:令和|R)\\s*(元|\\d{1,2})\\s*[年./-]\\s*(\\d{1,2})\\s*[月./-]\\s*(\\d{1,2})\\s*日?/i);
    if (reiwa) {
      const y = 2018 + (reiwa[1] === '元' ? 1 : Number(reiwa[1]));
      return y + '-' + ('0' + reiwa[2]).slice(-2) + '-' + ('0' + reiwa[3]).slice(-2);
    }
    const full = line.match(/(\\d{4})\\s*[年/-]\\s*(\\d{1,2})\\s*[月/-]\\s*(\\d{1,2})\\s*日?/);
    if (full) {
      return full[1] + '-' + ('0' + full[2]).slice(-2) + '-' + ('0' + full[3]).slice(-2);
    }
    const md = line.match(/(?:^|[^\\d])(\\d{1,2})\\s*[月/]\\s*(\\d{1,2})\\s*日?/);
    if (md) {
      const m = Number(md[1]);
      const y = now.getMonth() + 1 === 12 && m === 1 ? now.getFullYear() + 1 : now.getFullYear();
      return y + '-' + ('0' + m).slice(-2) + '-' + ('0' + md[2]).slice(-2);
    }
  }
  return '';
}

function extractBillingMonth_(text, now, fallbackDue) {
  const pad2 = (n) => ('0' + n).slice(-2);
  const refM = now.getMonth() + 1;
  const adBun = text.match(/(\\d{4})\\s*[年./-]\\s*(\\d{1,2})\\s*月\\s*(?:分|ご請求分|請求分|利用分|検針分)/);
  if (adBun) return adBun[1] + '-' + pad2(Number(adBun[2]));
  const shortBun = text.match(/(?:^|[^\\d])(\\d{1,2})\\s*月分/);
  if (shortBun) {
    const m = Number(shortBun[1]);
    let y = now.getFullYear();
    if (m === 12 && refM === 1) y -= 1;
    else if (m === 1 && refM === 12) y += 1;
    return y + '-' + pad2(m);
  }
  return fallbackDue ? fallbackDue.slice(0, 7) : now.getFullYear() + '-' + pad2(refM);
}

function parseBillingEmail_(subject, body) {
  const text = (subject + '\\n' + body).replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[：]/g, ':').replace(/[，、]/g, ',').replace(/[￥]/g, '¥');
  const now = new Date();
  const dueDate = extractDueDate_(text, now) || (now.getFullYear() + '-' + ('0' + (now.getMonth() + 1)).slice(-2) + '-26');
  const items = [];
  if (/口座引き落としの事前お知らせ|口座引落予定日/.test(text) || (/引落金額\\s*:/.test(text) && /内容\\s*:/.test(text))) {
    const blocks = text.indexOf('◆明細') >= 0 ? text.split(/◆明細\\s*\\d*/).slice(1) : [text];
    blocks.forEach((blk) => {
      const mAmt = blk.match(/引落金額\\s*:\\s*[¥\\\\]?\\s*([\\d,]+)\\s*円?/);
      const mC = blk.match(/内容\\s*:\\s*([^\\r\\n]+)/);
      if (!mAmt) return;
      const amount = Number(mAmt[1].replace(/,/g, ''));
      const payee = mC ? mC[1].trim() : '口座引き落とし';
      if (amount <= 0) return;
      if (/トウホクデンリョク|東北電力|デンリョク|電力/i.test(payee)) {
        items.push({ recordType: 'utility_bill', utilityKind: 'electricity', providerName: '東北電力', coveredMonths: 1, usageUnit: 'kWh', accountId: 'acc-olive-bank', amount: amount, dueDate: dueDate, billingMonth: dueDate.slice(0, 7), note: 'SMBC自動取込(' + payee + ')' });
        return;
      }
      if (/ガス|ｶﾞｽ|ﾎｸﾘｸｶﾞｽ|ﾆﾁｶﾞｽ/i.test(payee)) {
        items.push({ recordType: 'utility_bill', utilityKind: 'gas', providerName: 'ガス', coveredMonths: 1, usageUnit: 'm3', accountId: 'acc-olive-bank', amount: amount, dueDate: dueDate, billingMonth: dueDate.slice(0, 7), note: 'SMBC自動取込(' + payee + ')' });
        return;
      }
      if (/スイドウ|水道|上下水道/i.test(payee)) {
        items.push({ recordType: 'utility_bill', utilityKind: 'water', providerName: '水道局', coveredMonths: 2, usageUnit: 'm3', accountId: 'acc-olive-bank', amount: amount, dueDate: dueDate, billingMonth: dueDate.slice(0, 7), note: 'SMBC自動取込(' + payee + ')' });
        return;
      }
      const accId = /dカード|ドコモ|nttファイナンス/i.test(payee) ? 'acc-dcard-wife' : 'acc-olive-card';
      items.push({ recordType: 'card_bill', accountId: accId, amount: amount, dueDate: dueDate, billingMonth: dueDate.slice(0, 7), note: 'GAS自動取込(' + payee + ')' });
    });
    if (items.length > 0) return items;
  } else if (/東北電力|よりそうeねっと|tohoku-epco/i.test(text) || (/電気料金/.test(text) && /お知らせ|確定|ご請求|お支払/.test(text))) {
    const exactDue = extractDueDate_(text, now);
    const bm = extractBillingMonth_(text, now, exactDue || dueDate);
    const cleaned = text.split(/\\r?\\n/).filter((l) => !/ポイント|\\bpt\\b|内消費税|前年|前回|前月/i.test(l) || /請求|合計|支払|引落/.test(l)).join('\\n').replace(/\\d+(?:,\\d{3})*(?:\\.\\d+)?\\s*kwh/gi, ' ');
    const mAmt = cleaned.match(/(?:今回)?(?:ご?請求(?:予定)?(?:金額|額)|電気料金(?:合計)?|料金合計|お?支払(?:い)?(?:予定)?(?:金額|額)|引落(?:予定)?(?:金額|額))\\s*[:]?\\s*[¥\\\\]?\\s*([\\d,]+)\\s*円?/) || cleaned.match(/([\\d,]+)\\s*円/);
    const mKwh = text.match(/(\\d{1,5}(?:,\\d{3})*(?:\\.\\d+)?)\\s*kwh/i);
    if (mAmt) {
      const amount = Number(mAmt[1].replace(/,/g, ''));
      if (amount > 0) items.push({ recordType: 'utility_bill', utilityKind: 'electricity', providerName: '東北電力', coveredMonths: 1, usageValue: mKwh ? Number(mKwh[1].replace(/,/g, '')) : undefined, usageUnit: 'kWh', amount: amount, dueDate: exactDue || '', billingMonth: bm, note: '東北電力メール自動取込' });
    }
  } else if (/dカード|ドコモ/i.test(text) && /請求|支払/.test(text)) {
    const cleaned = text.split(/\\r?\\n/).filter((l) => !/ポイント|pt\\b/i.test(l)).join('\\n');
    const mAmt = cleaned.match(/(?:請求|支払)[金額予定]*\\s*[:]?\\s*[¥\\\\]?\\s*([\\d,]+)\\s*円?/);
    if (mAmt) items.push({ recordType: 'card_bill', accountId: 'acc-dcard-wife', amount: Number(mAmt[1].replace(/,/g, '')), dueDate: dueDate, billingMonth: dueDate.slice(0, 7), note: 'GAS自動取込(dカード)' });
  } else if (/vpass|三井住友カード|olive/i.test(text) && /請求|支払/.test(text)) {
    const mAmt = text.match(/(?:お?支払(?:い)?(?:予定)?金額|ご?請求金額)\\s*[:]?\\s*[¥\\\\]?\\s*([\\d,]+)\\s*円?/);
    if (mAmt) items.push({ recordType: 'card_bill', accountId: 'acc-olive-card', amount: Number(mAmt[1].replace(/,/g, '')), dueDate: dueDate, billingMonth: dueDate.slice(0, 7), note: 'GAS自動取込(Vpass)' });
  }
  return items;
}

function syncBillingEmailsToSupabase() {
  const label = GmailApp.getUserLabelByName(CONFIG.PROCESSED_LABEL) || GmailApp.createLabel(CONFIG.PROCESSED_LABEL);
  const query = '(from:SMBC_service@dn.smbc.co.jp OR from:tohoku-epco.co.jp OR subject:口座引き落としの事前お知らせ OR subject:三井住友 OR subject:Olive OR subject:dカード OR subject:Vpass OR subject:東北電力 OR subject:よりそうeねっと OR subject:電気料金 OR subject:ガス料金 OR subject:水道料金) -label:"' + CONFIG.PROCESSED_LABEL + '" newer_than:' + CONFIG.LOOKBACK_DAYS + 'd';
  const threads = GmailApp.search(query, 0, 20);
  Logger.log('Gmail検索ヒット: ' + threads.length + '件');
  const parsed = [];
  const pendingThreads = [];
  threads.forEach((th) => {
    const msg = th.getMessages().pop();
    const hits = parseBillingEmail_(msg.getSubject(), msg.getPlainBody());
    Logger.log('確認: [' + msg.getSubject() + '] -> 抽出 ' + hits.length + '件');
    if (hits.length > 0) pendingThreads.push(th);
    hits.forEach((h) => parsed.push({ hit: h }));
  });
  if (parsed.length === 0) {
    Logger.log('新規の取込対象メールはありませんでした。');
    return;
  }
  const cleanCode = CONFIG.SYNC_CODE.toUpperCase().trim();
  const hash = sha256Hex_(cleanCode + ':' + CONFIG.PASSCODE);
  const pull = callSupabaseRpc_('sync_pull_household', { p_sync_code: cleanCode, p_passcode_hash: hash });
  if (!pull.ok || !pull.state) throw new Error('Supabase pull failed: ' + pull.error);
  const st = pull.state;
  st.cardBills = st.cardBills || [];
  st.utilityBills = st.utilityBills || [];
  st.transactions = st.transactions || [];
  const nowIso = new Date().toISOString();
  parsed.forEach(({ hit }) => {
    if (hit.recordType === 'utility_bill') {
      const billId = 'util-' + hit.utilityKind + '-' + hit.billingMonth;
      const uIdx = st.utilityBills.findIndex((b) => b.id === billId || (b.kind === hit.utilityKind && b.billingMonth === hit.billingMonth));
      const existing = uIdx >= 0 ? st.utilityBills[uIdx] : null;
      const resolvedId = existing ? existing.id : billId;
      const billObj = { id: resolvedId, kind: hit.utilityKind, providerName: hit.providerName || '東北電力', billingMonth: hit.billingMonth, amount: hit.amount, coveredMonths: hit.coveredMonths || (hit.utilityKind === 'water' ? 2 : 1), usageValue: hit.usageValue !== undefined ? hit.usageValue : (existing && existing.usageValue), usageUnit: hit.usageUnit || (hit.utilityKind === 'electricity' ? 'kWh' : 'm3'), dueDate: hit.dueDate || (existing && existing.dueDate) || undefined, accountId: hit.accountId || (existing && existing.accountId) || undefined, status: (existing && existing.status) || 'scheduled', recordedBy: 'husband', source: 'email', note: hit.note, updatedAt: nowIso };
      if (uIdx >= 0) st.utilityBills[uIdx] = billObj;
      else st.utilityBills.push(billObj);
      const txId = 'tx-' + resolvedId;
      const tIdx = st.transactions.findIndex((t) => t.id === txId || t.utilityBillId === resolvedId);
      const shortK = hit.utilityKind === 'electricity' ? '電気' : hit.utilityKind === 'gas' ? 'ガス' : '水道';
      const txObj = { id: tIdx >= 0 ? st.transactions[tIdx].id : txId, type: 'expense', title: shortK + '（' + billObj.providerName + (billObj.coveredMonths === 2 ? '・2ヶ月分' : '') + '）', amount: hit.amount, date: billObj.dueDate || (hit.billingMonth + '-25'), categoryId: 'utilities', owner: 'shared', accountId: billObj.accountId || undefined, utilityBillId: resolvedId, createdBy: 'husband', updatedAt: nowIso };
      if (tIdx >= 0) st.transactions[tIdx] = txObj;
      else st.transactions.push(txObj);
      return;
    }
    const bm = hit.dueDate.slice(0, 7);
    const idx = st.cardBills.findIndex((b) => b.accountId === hit.accountId && b.billingMonth === bm && b.status === 'scheduled');
    if (idx >= 0) {
      st.cardBills[idx].amount = hit.amount; st.cardBills[idx].dueDate = hit.dueDate;
      st.cardBills[idx].source = 'email'; st.cardBills[idx].note = hit.note; st.cardBills[idx].updatedAt = nowIso;
    } else {
      st.cardBills.push({ id: 'bill-gas-' + Date.now() + '-' + Math.floor(Math.random() * 1000), accountId: hit.accountId, billingMonth: bm, amount: hit.amount, dueDate: hit.dueDate, status: 'scheduled', recordedBy: 'husband', source: 'email', note: hit.note, updatedAt: nowIso });
    }
  });
  st.updatedAt = nowIso;
  const push = callSupabaseRpc_('sync_push_household', { p_sync_code: cleanCode, p_passcode_hash: hash, p_state: st, p_expected_version: pull.version });
  if (!push.ok) throw new Error('Supabase push failed: ' + push.error);
  pendingThreads.forEach((th) => th.addLabel(label));
  Logger.log('Supabaseへ ' + parsed.length + '件（' + pendingThreads.length + '通）を反映しました (v' + push.version + ')');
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
            請求・電気代メール自動取込（Gmail × GAS 連携・完全無料）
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
          三井住友銀行の「口座引き落としの事前お知らせ」、Vpass、dカード GOLD に加えて、<strong>東北電力（よりそうeねっと）</strong>の電気料金メールから毎日自動で請求・光熱費を反映できます（メールに金額記載がない場合は、よりそうeねっと画面のスクショ読取も使えます）。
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
