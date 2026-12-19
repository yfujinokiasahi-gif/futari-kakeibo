/**
 * ふたり家計 (Futari Kakeibo) — Gmail × Google Apps Script 自動請求・光熱費取込スクリプト
 *
 * 【セットアップ手順】
 * 1. https://script.google.com で「新しいプロジェクト」を作成し、このファイルの内容をすべて貼り付けます。
 * 2. Yahoo!メール等でカード会社・銀行・東北電力メールを受け取っている場合は、Gmail 側で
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
  LOOKBACK_DAYS: 35,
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
    .replace(/[．]/g, '.')
    .replace(/[－−]/g, '-')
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

function extractDueDate_(text, now) {
  const lines = text.split(/\r?\n/);
  const prioritized = lines.filter((l) => /引落|支払|振替|期日|納期限/.test(l)).concat(lines);

  for (let i = 0; i < prioritized.length; i++) {
    const line = prioritized[i];
    const reiwa = line.match(
      /(?:令和|R)\s*(元|\d{1,2})\s*[年./-]\s*(\d{1,2})\s*[月./-]\s*(\d{1,2})\s*日?/i,
    );
    if (reiwa) {
      const y = 2018 + (reiwa[1] === '元' ? 1 : Number(reiwa[1]));
      const m = Number(reiwa[2]);
      const d = Number(reiwa[3]);
      if (y >= 2019 && y <= 2050 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        return `${y}-${('0' + m).slice(-2)}-${('0' + d).slice(-2)}`;
      }
    }
    const full = line.match(/(\d{4})\s*[年/-]\s*(\d{1,2})\s*[月/-]\s*(\d{1,2})\s*日?/);
    if (full) {
      const y = Number(full[1]);
      const m = Number(full[2]);
      const d = Number(full[3]);
      if (y >= 2020 && y <= 2050 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        return `${y}-${('0' + m).slice(-2)}-${('0' + d).slice(-2)}`;
      }
    }
    const md = line.match(/(?:^|[^\d])(\d{1,2})\s*[月/]\s*(\d{1,2})\s*日?/);
    if (md) {
      const m = Number(md[1]);
      const d = Number(md[2]);
      if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        const y = now.getMonth() + 1 === 12 && m === 1 ? now.getFullYear() + 1 : now.getFullYear();
        return `${y}-${('0' + m).slice(-2)}-${('0' + d).slice(-2)}`;
      }
    }
  }
  return '';
}

function extractBillingMonth_(text, now, fallbackDueDate) {
  const pad2 = (n) => ('0' + n).slice(-2);
  const refM = now.getMonth() + 1;

  const spanAd = text.match(/(?:(\d{4})\s*年\s*)?(\d{1,2})\s*月?\s*[〜~\-・]\s*(\d{1,2})\s*月\s*(?:分|請求|検針|使用)/);
  if (spanAd) {
    let y = spanAd[1] ? Number(spanAd[1]) : now.getFullYear();
    const m1 = Number(spanAd[2]);
    const m2 = Number(spanAd[3]);
    if (m2 >= 1 && m2 <= 12) {
      if (spanAd[1] && m1 > m2) y += 1;
      else if (!spanAd[1] && m1 > m2 && refM === 12) y += 1;
      else if (!spanAd[1] && m2 === 12 && refM === 1) y -= 1;
      return { billingMonth: `${y}-${pad2(m2)}`, isTwoMonthSpan: true };
    }
  }

  const adBun = text.match(/(\d{4})\s*[年./-]\s*(\d{1,2})\s*月\s*(?:分|ご請求分|請求分|利用分|検針分)/);
  if (adBun) {
    return { billingMonth: `${adBun[1]}-${pad2(Number(adBun[2]))}`, isTwoMonthSpan: false };
  }

  const reiwaBun = text.match(/(?:令和|R)\s*(元|\d{1,2})\s*[年./-]\s*(\d{1,2})\s*月\s*(?:分|請求分|利用分)/i);
  if (reiwaBun) {
    const y = 2018 + (reiwaBun[1] === '元' ? 1 : Number(reiwaBun[1]));
    return { billingMonth: `${y}-${pad2(Number(reiwaBun[2]))}`, isTwoMonthSpan: false };
  }

  const shortBun = text.match(/(?:^|[^\d])(\d{1,2})\s*月分/);
  if (shortBun) {
    const m = Number(shortBun[1]);
    if (m >= 1 && m <= 12) {
      let y = now.getFullYear();
      if (m === 12 && refM === 1) y -= 1;
      else if (m === 1 && refM === 12) y += 1;
      return { billingMonth: `${y}-${pad2(m)}`, isTwoMonthSpan: false };
    }
  }

  if (fallbackDueDate) {
    return { billingMonth: fallbackDueDate.slice(0, 7), isTwoMonthSpan: false };
  }
  return { billingMonth: `${now.getFullYear()}-${pad2(refM)}`, isTwoMonthSpan: false };
}

function detectUtilityPaymentAccountId_(text) {
  const paymentLines = text
    .split(/\r?\n/)
    .filter((l) => /お?支払(?:方法)?|振替口座|引落口座|決済/.test(l))
    .join('\n');
  if (!paymentLines) return '';
  if (/dカード|ドコモ/i.test(paymentLines)) return 'acc-dcard-wife';
  if (/クレジットカード|olive.*クレジット|vpass|三井住友カード/i.test(paymentLines)) return 'acc-olive-card';
  if (/三井住友銀行|olive/i.test(paymentLines)) return 'acc-olive-bank';
  if (/第四北越|第四銀行|北越銀行/i.test(paymentLines)) return 'acc-daishi-husband';
  if (/ゆうちょ/i.test(paymentLines)) return 'acc-yucho-wife';
  if (/住信\s*sbi/i.test(paymentLines)) return 'acc-sbi-husband';
  return '';
}

/**
 * 三井住友銀行 / Vpass / dカード GOLD / 東北電力 / ガス・水道 メール本文から予定明細を抽出する
 * @param {string} subject
 * @param {string} body
 * @returns {{ items: Array<Object>, infoNote?: string }}
 */
function parseBillingEmail_(subject, body) {
  const text = normalizeText_(`${subject}\n${body}`);
  const now = new Date();
  const dueDate =
    extractDueDate_(text, now) ||
    `${now.getFullYear()}-${('0' + (now.getMonth() + 1)).slice(-2)}-26`;
  const billingMonth = dueDate.slice(0, 7);
  const items = [];

  // 1) 三井住友銀行「口座引き落としの事前お知らせ」（◆明細 1..N 対応）
  if (
    /口座引き落としの事前お知らせ|口座引落予定日/.test(text) ||
    (/引落金額\s*:/.test(text) && /内容\s*:/.test(text))
  ) {
    const blocks = text.indexOf('◆明細') >= 0 ? text.split(/◆明細\s*\d*/).slice(1) : [text];
    blocks.forEach((blk) => {
      const amountMatch = blk.match(/引落金額\s*:\s*(?:¥|\\)?\s*([\d,]+)\s*円?/);
      if (!amountMatch) return;
      const amount = Math.round(Number(amountMatch[1].replace(/,/g, '')));
      if (!amount || amount <= 0) return;

      const contentMatch = blk.match(/内容\s*:\s*([^\r\n]+)/);
      const payee = contentMatch ? contentMatch[1].trim() : '口座引き落とし';

      if (/トウホクデンリョク|東北電力|デンリョク|電力/i.test(payee)) {
        items.push({
          recordType: 'utility_bill',
          utilityKind: 'electricity',
          providerName: '東北電力',
          coveredMonths: 1,
          usageUnit: 'kWh',
          accountId: 'acc-olive-bank',
          amount,
          dueDate,
          billingMonth,
          note: `SMBC引落お知らせメール（${payee}）`,
        });
        return;
      }

      if (/ガス|ｶﾞｽ|ﾎｸﾘｸｶﾞｽ|ﾆﾁｶﾞｽ/i.test(payee)) {
        items.push({
          recordType: 'utility_bill',
          utilityKind: 'gas',
          providerName: 'ガス',
          coveredMonths: 1,
          usageUnit: 'm3',
          accountId: 'acc-olive-bank',
          amount,
          dueDate,
          billingMonth,
          note: `SMBC引落お知らせメール（${payee}）`,
        });
        return;
      }

      if (/スイドウ|水道|上下水道/i.test(payee)) {
        items.push({
          recordType: 'utility_bill',
          utilityKind: 'water',
          providerName: '水道局',
          coveredMonths: 2,
          usageUnit: 'm3',
          accountId: 'acc-olive-bank',
          amount,
          dueDate,
          billingMonth,
          note: `SMBC引落お知らせメール（${payee}）`,
        });
        return;
      }

      const accountId = /dカード|ドコモ|docomo|nttファイナンス/i.test(payee)
        ? 'acc-dcard-wife'
        : 'acc-olive-card';

      items.push({
        recordType: 'card_bill',
        accountId,
        amount,
        dueDate,
        billingMonth,
        note: `SMBC引落お知らせメール（${payee}）`,
      });
    });

    if (items.length > 0) return { items };
  }

  // 2) 東北電力（よりそうeねっと）/ 電気料金お知らせメール（カード払い記載でも光熱費を優先）
  if (
    /東北電力|よりそうeねっと|tohoku-epco/i.test(text) ||
    (/電気料金/.test(text) && /お知らせ|確定|ご請求|お支払/.test(text))
  ) {
    const exactDue = extractDueDate_(text, now);
    const bmInfo = extractBillingMonth_(text, now, exactDue || dueDate);
    const cleaned = text
      .split(/\r?\n/)
      .filter(
        (l) =>
          !/ポイント|\bpt\b|内消費税|うち消費税|前年|前回|前月/i.test(l) ||
          /ご?請求(?:予定)?(?:金額|額)|料金合計|お?支払(?:い)?(?:予定)?(?:金額|額)|引落/.test(l),
      )
      .join('\n')
      .replace(/\d+(?:,\d{3})*(?:\.\d+)?\s*kwh/gi, ' ');

    const mAmt =
      cleaned.match(
        /(?:今回)?(?:ご?請求(?:予定)?(?:金額|額)|電気料金(?:合計)?|料金合計|お?支払(?:い)?(?:予定)?(?:金額|額)|口座振替(?:予定)?(?:金額|額)|引落(?:予定)?(?:金額|額))\s*[:]?\s*(?:¥|\\)?\s*([\d,]+)\s*円?/,
      ) ||
      cleaned.match(/(?:¥|\\)\s*([\d,]+)/) ||
      cleaned.match(/([\d,]+)\s*円/);

    const mKwh = text.match(/(\d{1,5}(?:,\d{3})*(?:\.\d+)?)\s*kwh/i);
    const usageValue = mKwh ? Number(mKwh[1].replace(/,/g, '')) : undefined;
    const providerName = /東北電力|よりそうeねっと|tohoku-epco/i.test(text) ? '東北電力' : '電気';

    if (mAmt) {
      const amount = Math.round(Number(mAmt[1].replace(/,/g, '')));
      if (amount > 0) {
        items.push({
          recordType: 'utility_bill',
          utilityKind: 'electricity',
          providerName,
          coveredMonths: 1,
          usageValue,
          usageUnit: 'kWh',
          accountId: detectUtilityPaymentAccountId_(text),
          amount,
          dueDate: exactDue || '',
          billingMonth: bmInfo.billingMonth,
          note: `${providerName}メールより自動取込`,
        });
        return { items };
      }
    }
    return {
      items: [],
      infoNote: '東北電力メールを検出しましたが、本文に金額の記載がないためスキップしました（よりそうeねっと画面のスクショ読取をご利用ください）',
    };
  }

  // 3) ガス料金 / 水道料金 メール通知
  const isGasMail =
    /ガス料金|都市ガス|北陸ガス|東京ガス|大阪ガス|ニチガス|蒲原ガス|越後天然ガス/i.test(text) &&
    /請求|支払|引落|料金確定|お知らせ/.test(text);
  const isWaterMail =
    /水道料金|上下水道|水道局/.test(text) && /請求|支払|引落|納期限|お知らせ/.test(text);

  if (isGasMail || isWaterMail) {
    const kind = isWaterMail ? 'water' : 'gas';
    const exactDue = extractDueDate_(text, now);
    const bmInfo = extractBillingMonth_(text, now, exactDue || dueDate);
    const cleaned = text
      .split(/\r?\n/)
      .filter((l) => !/ポイント|\bpt\b|前年|前回|内消費税/i.test(l))
      .join('\n');
    const mAmt =
      cleaned.match(
        /(?:ご?請求(?:予定)?(?:金額|額)|料金合計|お?支払(?:い)?(?:予定)?(?:金額|額)|引落(?:予定)?(?:金額|額))\s*[:]?\s*(?:¥|\\)?\s*([\d,]+)\s*円?/,
      ) ||
      cleaned.match(/(?:¥|\\)\s*([\d,]+)/) ||
      cleaned.match(/([\d,]+)\s*円/);

    if (mAmt) {
      const amount = Math.round(Number(mAmt[1].replace(/,/g, '')));
      if (amount > 0) {
        const providerName = kind === 'water' ? '水道局' : 'ガス';
        items.push({
          recordType: 'utility_bill',
          utilityKind: kind,
          providerName,
          coveredMonths: kind === 'water' || bmInfo.isTwoMonthSpan ? 2 : 1,
          usageUnit: 'm3',
          accountId: detectUtilityPaymentAccountId_(text),
          amount,
          dueDate: exactDue || '',
          billingMonth: bmInfo.billingMonth,
          note: `${providerName}メールより自動取込`,
        });
        return { items };
      }
    }
  }

  // 4) Vpass / 三井住友カード お支払い金額確定メール
  if (/vpass|三井住友カード|olive/i.test(text) && /支払|請求|引落/.test(text)) {
    const mAmt =
      text.match(/(?:お?支払(?:い)?(?:予定)?金額|ご?請求(?:確定)?金額|引落金額)\s*[:]?\s*(?:¥|\\)?\s*([\d,]+)\s*円?/) ||
      text.match(/([\d,]+)\s*円/);
    if (mAmt) {
      const amount = Math.round(Number(mAmt[1].replace(/,/g, '')));
      if (amount > 0) {
        items.push({
          recordType: 'card_bill',
          accountId: 'acc-olive-card',
          amount,
          dueDate,
          billingMonth,
          note: 'Vpass請求メールより自動取込',
        });
      }
    }
    return { items };
  }

  // 5) dカード GOLD 請求メール（ポイント行を除外）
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
          recordType: 'card_bill',
          accountId: 'acc-dcard-wife',
          amount,
          dueDate,
          billingMonth,
          note: 'dカード請求メールより自動取込',
        });
      }
    }
    return { items };
  }

  return { items };
}

/**
 * Gmail を検索して未取込の請求・光熱費メールを Supabase のふたり家計データへ同期する
 */
function syncBillingEmailsToSupabase() {
  if (!CONFIG.SUPABASE_URL || CONFIG.SUPABASE_URL.includes('YOUR-PROJECT')) {
    throw new Error('CONFIG.SUPABASE_URL / SYNC_CODE 等を設定してください。');
  }

  const label =
    GmailApp.getUserLabelByName(CONFIG.PROCESSED_LABEL) ||
    GmailApp.createLabel(CONFIG.PROCESSED_LABEL);

  const query =
    '(from:SMBC_service@dn.smbc.co.jp OR from:tohoku-epco.co.jp OR subject:口座引き落としの事前お知らせ OR subject:三井住友 OR subject:Olive OR subject:dカード OR subject:Vpass OR subject:東北電力 OR subject:よりそうeねっと OR subject:電気料金 OR subject:ガス料金 OR subject:水道料金) ' +
    `-label:"${CONFIG.PROCESSED_LABEL}" newer_than:${CONFIG.LOOKBACK_DAYS}d`;

  const threads = GmailApp.search(query, 0, 20);
  Logger.log(`Gmail検索ヒット: ${threads.length}件`);
  const pending = [];

  threads.forEach((thread) => {
    const messages = thread.getMessages();
    const latestMsg = messages[messages.length - 1];
    const subject = latestMsg.getSubject();
    const parsed = parseBillingEmail_(subject, latestMsg.getPlainBody());
    const hitCount = parsed.items ? parsed.items.length : 0;
    Logger.log(`確認: [${subject}] -> 抽出 ${hitCount}件`);
    if (parsed.infoNote) {
      Logger.log(parsed.infoNote);
    }
    if (parsed.items && parsed.items.length > 0) {
      pending.push({ thread, hits: parsed.items });
    }
  });

  if (pending.length === 0) {
    Logger.log('新規の請求・光熱費メールはありませんでした。');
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
  state.utilityBills = Array.isArray(state.utilityBills) ? state.utilityBills : [];
  state.transactions = Array.isArray(state.transactions) ? state.transactions : [];
  const nowIso = new Date().toISOString();

  pending.forEach(({ hits }) => {
    hits.forEach((hit) => {
      if (hit.recordType === 'utility_bill') {
        const billId = `util-${hit.utilityKind}-${hit.billingMonth}`;
        const idx = state.utilityBills.findIndex(
          (b) =>
            b.id === billId ||
            (b.kind === hit.utilityKind && b.billingMonth === hit.billingMonth),
        );
        const existing = idx >= 0 ? state.utilityBills[idx] : null;
        const resolvedId = existing ? existing.id : billId;
        const billObj = {
          id: resolvedId,
          kind: hit.utilityKind,
          providerName: hit.providerName || '東北電力',
          billingMonth: hit.billingMonth,
          amount: hit.amount,
          coveredMonths: hit.coveredMonths || (hit.utilityKind === 'water' ? 2 : 1),
          usageValue: hit.usageValue !== undefined ? hit.usageValue : existing && existing.usageValue,
          usageUnit: hit.usageUnit || (hit.utilityKind === 'electricity' ? 'kWh' : 'm3'),
          dueDate: hit.dueDate || (existing && existing.dueDate) || undefined,
          accountId: hit.accountId || (existing && existing.accountId) || undefined,
          status: (existing && existing.status) || 'scheduled',
          recordedBy: 'husband',
          source: 'email',
          note: hit.note,
          updatedAt: nowIso,
        };
        if (idx >= 0) {
          state.utilityBills[idx] = billObj;
        } else {
          state.utilityBills.push(billObj);
        }

        const txId = `tx-${resolvedId}`;
        const txIdx = state.transactions.findIndex(
          (t) => t.id === txId || t.utilityBillId === resolvedId,
        );
        const shortKind =
          hit.utilityKind === 'electricity' ? '電気' : hit.utilityKind === 'gas' ? 'ガス' : '水道';
        const txRecord = {
          id: txIdx >= 0 ? state.transactions[txIdx].id : txId,
          type: 'expense',
          title: `${shortKind}（${billObj.providerName}${billObj.coveredMonths === 2 ? '・2ヶ月分' : ''}）`,
          amount: hit.amount,
          date: billObj.dueDate || `${hit.billingMonth}-25`,
          categoryId: 'utilities',
          owner: 'shared',
          accountId: billObj.accountId || undefined,
          utilityBillId: resolvedId,
          createdBy: 'husband',
          updatedAt: nowIso,
        };
        if (txIdx >= 0) {
          state.transactions[txIdx] = txRecord;
        } else {
          state.transactions.push(txRecord);
        }
        return;
      }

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

  pending.forEach(({ thread }) => {
    thread.addLabel(label);
  });

  Logger.log(`${pending.length}件のスレッドを Supabase (version ${pushRes.version}) へ反映しました。`);
}

/**
 * 合成テストデータでパーサー動作確認のみ行うテスト関数（外部通信なし）
 */
function testParseSample() {
  const smbcResult = parseBillingEmail_(
    '【三井住友銀行】口座引き落としの事前お知らせ',
    [
      '口座引落予定日： 2026年12月26日',
      '',
      '◆明細 1',
      '引落金額： 82,500円',
      '内容 ： ミツイスミトモカード（カ',
      '',
      '◆明細 2',
      '引落金額： 11,800円',
      '内容 ： トウホクデンリョク（カ',
    ].join('\n'),
  );
  const tohokuResult = parseBillingEmail_(
    '【東北電力】電気料金のお知らせ（よりそうeねっと）',
    [
      '2026年12月分',
      '使用電力量： 320 kWh',
      'ご請求金額： 11,800円',
      '口座引落予定日： 2026年12月26日',
    ].join('\n'),
  );
  Logger.log(JSON.stringify({ smbcResult, tohokuResult }, null, 2));
}
