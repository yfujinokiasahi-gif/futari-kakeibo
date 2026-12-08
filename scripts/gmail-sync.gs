/**
 * ふたり家計 (Futari Kakeibo) — Gmail × Google Apps Script 自動請求取込スクリプト
 *
 * 【セットアップ手順】
 * 1. https://script.google.com で「新しいプロジェクト」を作成し、このファイルの内容をすべて貼り付けます。
 * 2. Yahoo!メール等でカード会社・銀行メールを受け取っている場合は、Gmail 側で
 *    「設定 → アカウントとインポート → 他のアカウントのメールを確認（POP3）」またはメール転送を有効化します。
 * 3. 下の CONFIG に、アプリ画面「同期・設定」で作成した Supabase 接続情報・世帯コード・合言葉を入力します。
 * 4. 上部メニューから `testParseSample` を選んで「実行」し、解析ログを確認します。
 * 5. `syncBillingEmailsToSupabase` を一度実行して Gmail / 外部通信の権限を許可します。
 * 6. 左メニューの時計アイコン（トリガー）→「トリガーを追加」から
 *    `syncBillingEmailsToSupabase` を「時間主導型・日付ベース・毎日午前8時〜9時」に設定すれば自動化完了です。
 */

const CONFIG = {
  SUPABASE_URL: 'https://YOUR-PROJECT.supabase.co',
  SUPABASE_ANON_KEY: 'YOUR_SUPABASE_ANON_KEY',
  SYNC_CODE: 'FUTARI-XXXXXX',
  PASSCODE: 'YOUR_PASSCODE',
  PROCESSED_LABEL: 'ふたり家計/取込済',
  LOOKBACK_DAYS: 14,
};

/**
 * src/lib/sync.ts と同一形式の SHA-256 (hex小文字) を計算する
 * @param {string} input
 * @returns {string}
 */
function sha256Hex_(input) {
  const bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    input,
    Utilities.Charset.UTF_8,
  );
  return bytes
    .map((b) => ('0' + ((b + 256) % 256).toString(16)).slice(-2))
    .join('');
}

/**
 * 全角数字や全角コロンを正規化する
 * @param {string} raw
 * @returns {string}
 */
function normalizeText_(raw) {
  return String(raw || '')
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[，、]/g, ',')
    .replace(/[￥]/g, '¥')
    .replace(/[：]/g, ':')
    .replace(/[／]/g, '/')
    .replace(/\u3000/g, ' ');
}

/**
 * Supabase RPC を呼び出す
 * @param {string} fnName
 * @param {Object} payload
 * @returns {Object}
 */
function callSupabaseRpc_(fnName, payload) {
  const baseUrl = CONFIG.SUPABASE_URL.replace(/\/+$/, '');
  const resp = UrlFetchApp.fetch(`${baseUrl}/rest/v1/rpc/${fnName}`, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      apikey: CONFIG.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${CONFIG.SUPABASE_ANON_KEY}`,
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
  });

  const code = resp.getResponseCode();
  const bodyText = resp.getContentText();
  if (code < 200 || code >= 300) {
    throw new Error(`Supabase HTTP ${code}: ${bodyText}`);
  }
  return JSON.parse(bodyText || '{}');
}

/**
 * 三井住友銀行 / Vpass / dカード GOLD メール本文から引き落とし予定明細を抽出する
 * @param {string} subject
 * @param {string} body
 * @returns {Array<{accountId: string, amount: number, dueDate: string, billingMonth: string, note: string}>}
 */
function parseBillingEmail_(subject, body) {
  const text = normalizeText_(`${subject}\n${body}`);

  // 引落日の抽出（YYYY年MM月DD日 / YYYY/MM/DD / YYYY-MM-DD / MM月DD日）
  const fullDateMatch = text.match(
    /(?:口座引落予定日|お?支払(?:い)?(?:予定)?日|引落日)\s*[:\s]*(\d{4})\s*[年/-]\s*(\d{1,2})\s*[月/-]\s*(\d{1,2})\s*日?/,
  );
  const now = new Date();
  let dueDate;
  if (fullDateMatch) {
    dueDate = `${fullDateMatch[1]}-${('0' + fullDateMatch[2]).slice(-2)}-${('0' + fullDateMatch[3]).slice(-2)}`;
  } else {
    const mdMatch = text.match(/(?:口座引落予定日|お?支払(?:い)?(?:予定)?日)\s*[:\s]*(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
    if (mdMatch) {
      const m = Number(mdMatch[1]);
      const d = Number(mdMatch[2]);
      const y = m < now.getMonth() + 1 ? now.getFullYear() + 1 : now.getFullYear();
      dueDate = `${y}-${('0' + m).slice(-2)}-${('0' + d).slice(-2)}`;
    } else {
      const y = now.getFullYear();
      const m = ('0' + (now.getMonth() + 1)).slice(-2);
      dueDate = `${y}-${m}-26`;
    }
  }
  const billingMonth = dueDate.slice(0, 7);
  const items = [];

  // 1) 三井住友銀行「口座引き落としの事前お知らせ」（◆明細 1..N 対応）
  if (/口座引き落としの事前お知らせ|口座引落予定日/.test(text) || (/引落金額\s*:/.test(text) && /内容\s*:/.test(text))) {
    const blocks = text.indexOf('◆明細') >= 0 ? text.split(/◆明細\s*\d*/).slice(1) : [text];
    blocks.forEach((blk) => {
      const amountMatch = blk.match(/引落金額\s*:\s*(?:¥|\\)?\s*([\d,]+)\s*円?/);
      if (!amountMatch) return;
      const amount = Math.round(Number(amountMatch[1].replace(/,/g, '')));
      if (!amount || amount <= 0) return;

      const contentMatch = blk.match(/内容\s*:\s*([^\r\n]+)/);
      const payee = contentMatch ? contentMatch[1].trim() : '口座引き落とし';
      const accountId = /dカード|ドコモ|docomo|nttファイナンス/i.test(payee)
        ? 'acc-dcard-wife'
        : 'acc-olive-card';

      items.push({
        accountId,
        amount,
        dueDate,
        billingMonth,
        note: `SMBC引落お知らせメール（${payee}）`,
      });
    });

    if (items.length > 0) return items;
  }

  // 2) Vpass / 三井住友カード お支払い金額確定メール
  if (/vpass|三井住友カード|olive/i.test(text) && /支払|請求|引落/.test(text)) {
    const mAmt =
      text.match(/(?:お?支払(?:い)?(?:予定)?金額|ご?請求(?:確定)?金額|引落金額)\s*[:]?\s*(?:¥|\\)?\s*([\d,]+)\s*円?/) ||
      text.match(/([\d,]+)\s*円/);
    if (mAmt) {
      const amount = Math.round(Number(mAmt[1].replace(/,/g, '')));
      if (amount > 0) {
        items.push({
          accountId: 'acc-olive-card',
          amount,
          dueDate,
          billingMonth,
          note: 'Vpass請求メールより自動取込',
        });
      }
    }
    return items;
  }

  // 3) dカード GOLD 請求メール（ポイント行を除外）
  if (/dカード|d\s*card|ドコモ|docomo/i.test(text) && /請求|支払|引落/.test(text)) {
    const cleaned = text
      .split(/\r?\n/)
      .filter((line) => !/ポイント|pt\b|利用可能枠|限度額/i.test(line))
      .join('\n');
    const mAmt =
      cleaned.match(/(?:ご?請求(?:予定)?(?:金額|額)?|お?支払(?:い)?(?:予定)?(?:金額|額)?)\s*[:]?\s*(?:¥|\\)?\s*([\d,]+)\s*円?/) ||
      cleaned.match(/([\d,]+)\s*円/);
    if (mAmt) {
      const amount = Math.round(Number(mAmt[1].replace(/,/g, '')));
      if (amount > 0) {
        items.push({
          accountId: 'acc-dcard-wife',
          amount,
          dueDate,
          billingMonth,
          note: 'dカード請求メールより自動取込',
        });
      }
    }
  }

  return items;
}

/**
 * Gmail を検索して未取込の請求メールを Supabase のふたり家計データへ同期する
 */
function syncBillingEmailsToSupabase() {
  if (!CONFIG.SUPABASE_URL || CONFIG.SUPABASE_URL.includes('YOUR-PROJECT')) {
    throw new Error('CONFIG.SUPABASE_URL / SYNC_CODE 等を設定してください。');
  }

  const label =
    GmailApp.getUserLabelByName(CONFIG.PROCESSED_LABEL) ||
    GmailApp.createLabel(CONFIG.PROCESSED_LABEL);

  const query =
    '(from:SMBC_service@dn.smbc.co.jp OR subject:口座引き落としの事前お知らせ OR subject:dカード OR subject:Vpass) ' +
    `-label:"${CONFIG.PROCESSED_LABEL}" newer_than:${CONFIG.LOOKBACK_DAYS}d`;

  const threads = GmailApp.search(query, 0, 20);
  const pending = [];

  threads.forEach((thread) => {
    const messages = thread.getMessages();
    const latestMsg = messages[messages.length - 1];
    const hits = parseBillingEmail_(latestMsg.getSubject(), latestMsg.getPlainBody());
    if (hits.length > 0) {
      pending.push({ thread, hits });
    }
  });

  if (pending.length === 0) {
    Logger.log('新規の請求メールはありませんでした。');
    return;
  }

  const cleanCode = CONFIG.SYNC_CODE.toUpperCase().trim();
  const passcodeHash = sha256Hex_(`${cleanCode}:${CONFIG.PASSCODE}`);

  const pullRes = callSupabaseRpc_('sync_pull_household', {
    p_sync_code: cleanCode,
    p_passcode_hash: passcodeHash,
  });

  if (!pullRes.ok || !pullRes.state) {
    throw new Error(`sync_pull_household failed: ${pullRes.error || 'UNKNOWN'}`);
  }

  const state = pullRes.state;
  state.cardBills = Array.isArray(state.cardBills) ? state.cardBills : [];
  const nowIso = new Date().toISOString();

  pending.forEach(({ thread, hits }) => {
    hits.forEach((hit) => {
      const idx = state.cardBills.findIndex(
        (b) =>
          b.accountId === hit.accountId &&
          b.billingMonth === hit.billingMonth &&
          b.status === 'scheduled',
      );
      if (idx >= 0) {
        state.cardBills[idx] = {
          ...state.cardBills[idx],
          amount: hit.amount,
          dueDate: hit.dueDate,
          source: 'email',
          note: hit.note,
          updatedAt: nowIso,
        };
      } else {
        state.cardBills.push({
          id: `bill-gas-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
          accountId: hit.accountId,
          billingMonth: hit.billingMonth,
          amount: hit.amount,
          dueDate: hit.dueDate,
          status: 'scheduled',
          recordedBy: 'husband',
          source: 'email',
          note: hit.note,
          updatedAt: nowIso,
        });
      }
    });
    thread.addLabel(label);
  });

  state.updatedAt = nowIso;

  const pushRes = callSupabaseRpc_('sync_push_household', {
    p_sync_code: cleanCode,
    p_passcode_hash: passcodeHash,
    p_state: state,
    p_expected_version: pullRes.version,
  });

  if (!pushRes.ok) {
    throw new Error(`sync_push_household failed: ${pushRes.error || 'UNKNOWN'}`);
  }

  Logger.log(`${pending.length}件のスレッドを Supabase (version ${pushRes.version}) へ反映しました。`);
}

/**
 * 合成テストデータでパーサー動作確認のみ行うテスト関数（外部通信なし）
 */
function testParseSample() {
  const sampleSubject = '【三井住友銀行】口座引き落としの事前お知らせ';
  const sampleBody = [
    '口座引落予定日： 2026年12月26日',
    '',
    '◆明細 1',
    '引落金額： 82,500円',
    '内容 ： ミツイスミトモカード（カ',
  ].join('\n');

  const result = parseBillingEmail_(sampleSubject, sampleBody);
  Logger.log(JSON.stringify(result, null, 2));
}
