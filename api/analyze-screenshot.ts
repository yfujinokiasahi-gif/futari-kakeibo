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
    };

    if (!body.imageBase64) {
      res.status(400).json({ error: 'MISSING_IMAGE' });
      return;
    }

    const activeOwnerLabel = body.activeOwner === 'wife' ? '妻 (wife)' : '夫 (husband)';
    const accountListText = (body.accounts ?? [])
      .map((a) => `- id: "${a.id}", name: "${a.name}", owner: "${a.owner}", type: "${a.type}", presetKey: "${a.presetKey}"`)
      .join('\n');

    const prompt = `あなたは日本の家計簿アプリのアシスタントです。添付された日本の銀行アプリまたはクレジットカードアプリのスクリーンショットを解析し、正確なJSONを1つ返してください。

現在の操作ユーザー: ${activeOwnerLabel}
登録済み口座一覧:
${accountListText}

抽出ルール:
1. 銀行口座の残高画面なら recordType = "bank_balance"、クレジットカードの請求額・支払い予定額画面なら recordType = "card_bill"。
2. 金額 (amount) は「普通預金残高」「現在高」「口座残高」または「次回お支払い予定金額」「ご請求金額」の数値を整数（円）で抽出してください。ポイント(Vポイント/dポイント)、利用可能枠、口座番号は絶対に主金額にしないでください。
3. 複数口座や候補金額があれば candidates に { amount, label, score } として最大4件入れてください。
4. 第四北越銀行（旧・第四銀行）のように夫・妻の両方に口座がある場合は、現在の操作ユーザー (${activeOwnerLabel}) に合う方の account id を優先してください。
5. クレジットカードの引き落とし日が読み取れる場合は dueDate を "YYYY-MM-DD" 形式で、請求月を billingMonth ("YYYY-MM") で返してください。不明なら null。
6. detectedPreset は "olive_bank" | "olive_card" | "daishi" | "sbi" | "yucho" | "dcard" | "other" のいずれか。

返すJSONスキーマ:
{
  "recordType": "bank_balance" | "card_bill",
  "detectedPreset": "olive_bank" | "olive_card" | "daishi" | "sbi" | "yucho" | "dcard" | "other",
  "suggestedAccountId": "string",
  "amount": number | null,
  "candidates": [{ "amount": number, "label": "string", "score": number }],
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

    res.status(200).json({
      engine: 'gemini',
      recordType: parsed.recordType === 'card_bill' ? 'card_bill' : 'bank_balance',
      detectedPreset: parsed.detectedPreset ?? 'other',
      suggestedAccountId: parsed.suggestedAccountId ?? '',
      amount: typeof parsed.amount === 'number' ? Math.round(parsed.amount) : null,
      candidates: Array.isArray(parsed.candidates) ? parsed.candidates : [],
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
