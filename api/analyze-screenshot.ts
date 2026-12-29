interface ApiRequest {
  method?: string;
  body?: unknown;
}

interface ApiResponse {
  status: (code: number) => { json: (data: unknown) => void };
  setHeader: (name: string, value: string) => void;
}

interface AccountHint {
  id: string;
  name: string;
  owner: string;
  type: string;
  presetKey: string;
}

interface InvestmentHint {
  id: string;
  name: string;
  category: string;
  ticker?: string;
  broker: string;
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader('Content-Type', 'application/json');

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    res.status(501).json({ error: 'GEMINI_NOT_CONFIGURED' });
    return;
  }

  try {
    const rawBody = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const body = (rawBody ?? {}) as {
      imageBase64?: string;
      mimeType?: string;
      activeOwner?: 'husband' | 'wife';
      accounts?: AccountHint[];
      investments?: InvestmentHint[];
    };

    if (!body.imageBase64) {
      res.status(400).json({ error: 'MISSING_IMAGE' });
      return;
    }

    const activeOwnerLabel = body.activeOwner === 'wife' ? '妻 (wife)' : '夫 (husband)';
    const accountListText = (body.accounts ?? [])
      .map((a) => `- id: "${a.id}", name: "${a.name}", owner: "${a.owner}", type: "${a.type}", presetKey: "${a.presetKey}"`)
      .join('\n');
    const investmentListText = (body.investments ?? [])
      .map((inv) => `- id: "${inv.id}", name: "${inv.name}", category: "${inv.category}", ticker: "${inv.ticker ?? ''}", broker: "${inv.broker}"`)
      .join('\n');

    const prompt = `あなたは日本の家計簿アプリのアシスタントです。添付された日本の銀行アプリ、クレジットカードアプリ、資産管理アプリ（Moneytree等）、SBI証券ポートフォリオ、引き落としお知らせメール、または電気（東北電力等）・ガス・水道の検針票/郵便通知/Web明細のスクリーンショットを解析し、正確なJSONを1つ返してください。

現在の操作ユーザー: ${activeOwnerLabel}
登録済み口座・カード一覧:
${accountListText}

登録済み投資・証券資産一覧:
${investmentListText || '（未登録）'}

抽出ルール:
1. 単一の銀行口座なら recordType = "bank_balance"、単一のクレカ請求なら recordType = "card_bill"、電気・ガス・水道の検針票/請求明細（郵便・スクショ・よりそうeねっと等）なら recordType = "utility_bill"、一般の請求書・自動車整備明細書・領収書・レシートなら recordType = "expense"。
2. 金額 (amount) は「普通預金残高」「現在高」「口座残高」「次回お支払い予定金額」「ご請求金額」「引落金額」「今回ご請求額」「総計」「税込合計」を整数（円）で抽出してください。ポイント、利用可能枠、指針番号、お客様番号、前回ご請求額、ご入金額、繰越残高、税抜金額は絶対に主金額にしないでください。
3. 第四北越銀行のように夫・妻の両方に口座がある場合は、現在の操作ユーザー (${activeOwnerLabel}) に合う方の account id を優先してください。
4. Moneytree一覧、SBI証券の保有株/NISA/iDeCo一覧、または複数明細のある引き落とし通知メールのように「1枚の中に複数の口座・銘柄・明細」がある場合は、batchItems 配列にすべての項目を返してください。
5. 光熱費（utility_bill）の場合は、単一画像でも batchItems 配列に 1 件入れ、utilityKind=("electricity"|"gas"|"water"), providerName, billingMonth("YYYY-MM"), coveredMonths(水道や2ヶ月分は 2、通常は 1), usageValue(数値), usageUnit=("kWh"|"m3"), dueDate("YYYY-MM-DD|null") を返してください。
6. 東北電力「過去のご使用実績」のような横並びの12ヶ月表（1月〜6月・7月〜12月、ご使用量 kWh、ご請求金額 円）の場合は、12ヶ月すべてを batchItems に展開してください（年が不明な場合は直近12ヶ月のYYYY-MMを推定）。
7. JA「購買取引明細書」（LPガス等）の場合は、当月請求額合計 / お買上げ合計を amount にしてください（前月請求額合計・入金額・基本料金・うち消費税等は主金額にしない）。「8年10月31日」のような元号省略日付は令和8年（2026-10-31）として解釈し、m3表記がない場合は「今回指針 − 前回指針」を usageValue（m3）に算出してください。
8. 一般の請求書・自動車整備明細書・領収書・レシート（expense）の場合は、batchItems 配列に 1 件入れ、recordType="expense", categoryId=("food"|"daily"|"housing"|"utilities"|"telecom"|"transport"|"insurance"|"entertainment"|"savings"|"other_expense"), expenseTitle(店名・会社名や品目), transactionDate("YYYY-MM-DD"), 税込金額を amount に返してください。振込先銀行口座が記載されていても accountId は null にしてください。
9. クレジットカードや光熱費の引き落とし日・納期限が読み取れる場合は dueDate ("YYYY-MM-DD") と billingMonth ("YYYY-MM") を返してください。

返すJSONスキーマ:
{
  "recordType": "bank_balance" | "card_bill" | "utility_bill" | "expense",
  "detectedPreset": "olive_bank" | "olive_card" | "daishi" | "sbi" | "yucho" | "dcard" | "other",
  "suggestedAccountId": "string",
  "amount": number | null,
  "candidates": [{ "amount": number, "label": "string", "score": number }],
  "batchItems": [{
    "recordType": "bank_balance" | "card_bill" | "investment_value" | "utility_bill" | "expense",
    "accountId": "string | null",
    "investmentId": "string | null",
    "utilityKind": "electricity" | "gas" | "water" | null,
    "providerName": "string | null",
    "coveredMonths": 1 | 2 | null,
    "usageValue": number | null,
    "usageUnit": "kWh" | "m3" | null,
    "categoryId": "food" | "daily" | "housing" | "utilities" | "telecom" | "transport" | "insurance" | "entertainment" | "savings" | "other_expense" | null,
    "expenseTitle": "string | null",
    "transactionDate": "YYYY-MM-DD | null",
    "label": "string",
    "amount": number,
    "dueDate": "YYYY-MM-DD | null",
    "billingMonth": "YYYY-MM | null",
    "confidence": "high" | "medium" | "low",
    "note": "string"
  }],
  "dueDate": "YYYY-MM-DD" | null,
  "billingMonth": "YYYY-MM" | null,
  "confidence": "high" | "medium" | "low",
  "summary": "日本語の簡潔な要約",
  "rawText": "読み取った主要テキスト"
}`;

    const geminiResponse = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: prompt },
                {
                  inline_data: {
                    mime_type: body.mimeType || 'image/jpeg',
                    data: body.imageBase64,
                  },
                },
              ],
            },
          ],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: 'application/json',
          },
        }),
      },
    );

    if (!geminiResponse.ok) {
      const errText = await geminiResponse.text();
      res.status(502).json({ error: 'GEMINI_UPSTREAM_ERROR', detail: errText.slice(0, 300) });
      return;
    }

    const payload = (await geminiResponse.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = payload.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    const parsed = JSON.parse(text);

    const recordType =
      parsed.recordType === 'utility_bill'
        ? 'utility_bill'
        : parsed.recordType === 'card_bill'
          ? 'card_bill'
          : 'bank_balance';

    res.status(200).json({
      engine: 'gemini',
      recordType,
      detectedPreset: parsed.detectedPreset ?? 'other',
      suggestedAccountId: parsed.suggestedAccountId ?? '',
      amount: typeof parsed.amount === 'number' ? Math.round(parsed.amount) : null,
      candidates: Array.isArray(parsed.candidates) ? parsed.candidates : [],
      batchItems: Array.isArray(parsed.batchItems) ? parsed.batchItems : undefined,
      dueDate: parsed.dueDate ?? undefined,
      billingMonth: parsed.billingMonth ?? undefined,
      confidence: parsed.confidence ?? 'medium',
      rawText: parsed.rawText ?? '',
      summary: parsed.summary ?? 'AIがスクリーンショットを読み取りました',
    });
  } catch (err) {
    res.status(500).json({
      error: 'ANALYZE_FAILED',
      detail: err instanceof Error ? err.message : 'Unknown error',
    });
  }
}
