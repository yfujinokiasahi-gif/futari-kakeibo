import {
  Account,
  BankPresetKey,
  BatchDetectedItem,
  InvestmentAsset,
  MemberRole,
  ScreenshotAnalysisResult,
} from '../types/kakeibo';
import { matchAccountIdFromPreset, parseOcrTextToBankData } from './ocrParser';

export interface PreparedScreenshot {
  dataUrl: string;
  base64: string;
  mimeType: string;
  ocrDataUrl?: string;
}

/**
 * Moneytree などの「有彩色・暗色背景＋白文字」スクリーンショットは、
 * 通常のグレースケールOCRだと文字のコントラストが低く誤読しやすい。
 * 画像中央に有彩色・暗色背景が多い場合だけ、白〜薄白の文字を黒、背景を白に
 * 変換した OCR 専用キャンバスを生成する（通常の白背景スクショには触れない）。
 */
function buildLightTextOcrDataUrl(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): string | undefined {
  try {
    const imgData = ctx.getImageData(0, 0, width, height);
    const data = imgData.data;

    // Sample interior area (10%..85% vertically, 5%..95% horizontally) to detect colored/dark bg
    let sampleCount = 0;
    let nonWhiteBgCount = 0;
    const yStart = Math.floor(height * 0.1);
    const yEnd = Math.floor(height * 0.85);
    const xStart = Math.floor(width * 0.05);
    const xEnd = Math.floor(width * 0.95);
    const step = Math.max(2, Math.floor(Math.min(width, height) / 120));

    for (let y = yStart; y < yEnd; y += step) {
      for (let x = xStart; x < xEnd; x += step) {
        const idx = (y * width + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const minC = Math.min(r, g, b);
        const maxC = Math.max(r, g, b);
        sampleCount += 1;
        // Colored background (e.g. orange/blue/green) or dark mode background
        if (minC < 150 && (maxC - minC > 45 || maxC < 110)) {
          nonWhiteBgCount += 1;
        }
      }
    }

    if (sampleCount === 0 || nonWhiteBgCount / sampleCount < 0.35) {
      return undefined;
    }

    const outCanvas = document.createElement('canvas');
    outCanvas.width = width;
    outCanvas.height = height;
    const outCtx = outCanvas.getContext('2d');
    if (!outCtx) return undefined;

    const outData = outCtx.createImageData(width, height);
    const dst = outData.data;
    for (let i = 0; i < data.length; i += 4) {
      const m = Math.min(data[i], data[i + 1], data[i + 2]);
      let v: number;
      if (m <= 105) {
        v = 255;
      } else if (m >= 210) {
        v = 0;
      } else {
        v = Math.round((255 * (210 - m)) / (210 - 105));
      }
      dst[i] = v;
      dst[i + 1] = v;
      dst[i + 2] = v;
      dst[i + 3] = 255;
    }
    outCtx.putImageData(outData, 0, 0);
    return outCanvas.toDataURL('image/png');
  } catch {
    return undefined;
  }
}

/**
 * 東北電力「よりそうeねっと」の「過去のご使用実績」のような、
 * 白背景＋オレンジ/薄橙の罫線・見出しセルの表は Tesseract が罫線を枠と誤認して
 * セル内の数字を読み飛ばしやすい。暖色系の罫線・背景を白に消去し、2倍拡大＋黒文字強調する。
 */
function buildWarmTableCleanOcrDataUrl(
  img: HTMLImageElement,
  srcCtx: CanvasRenderingContext2D,
  srcWidth: number,
  srcHeight: number,
): string | undefined {
  try {
    const sampleData = srcCtx.getImageData(0, 0, srcWidth, srcHeight).data;
    let sampleCount = 0;
    let warmCount = 0;
    let lightCount = 0;
    const step = Math.max(2, Math.floor(Math.min(srcWidth, srcHeight) / 140));
    for (let y = 0; y < srcHeight; y += step) {
      for (let x = 0; x < srcWidth; x += step) {
        const idx = (y * srcWidth + x) * 4;
        const r = sampleData[idx];
        const g = sampleData[idx + 1];
        const b = sampleData[idx + 2];
        sampleCount += 1;
        if (r > 180 && g > 110 && r - b > 40) {
          warmCount += 1;
        }
        if (Math.min(r, g, b) > 190) {
          lightCount += 1;
        }
      }
    }

    if (sampleCount === 0 || warmCount / sampleCount < 0.04 || lightCount / sampleCount < 0.3) {
      return undefined;
    }

    const scale = Math.min(2, 2560 / Math.max(img.width, img.height, 1));
    const w2 = Math.max(1, Math.round(img.width * scale));
    const h2 = Math.max(1, Math.round(img.height * scale));
    const outCanvas = document.createElement('canvas');
    outCanvas.width = w2;
    outCanvas.height = h2;
    const outCtx = outCanvas.getContext('2d');
    if (!outCtx) return undefined;

    outCtx.fillStyle = '#FFFFFF';
    outCtx.fillRect(0, 0, w2, h2);
    outCtx.imageSmoothingEnabled = true;
    outCtx.drawImage(img, 0, 0, w2, h2);

    const imgData = outCtx.getImageData(0, 0, w2, h2);
    const d = imgData.data;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      let v = 255;
      if (mx < 155 && mx - mn < 45) {
        v = mx < 110 ? 0 : Math.min(255, (mx - 110) * 4);
      }
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v;
      d[i + 3] = 255;
    }
    outCtx.putImageData(imgData, 0, 0);
    return outCanvas.toDataURL('image/png');
  } catch {
    return undefined;
  }
}

export async function compressScreenshotFile(file: File): Promise<PreparedScreenshot> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('画像の読み込みに失敗しました'));
    reader.onload = () => {
      const originalDataUrl = String(reader.result ?? '');
      const img = new Image();
      img.onerror = () => {
        const comma = originalDataUrl.indexOf(',');
        resolve({
          dataUrl: originalDataUrl,
          base64: comma >= 0 ? originalDataUrl.slice(comma + 1) : '',
          mimeType: file.type || 'image/jpeg',
        });
      };
      img.onload = () => {
        const maxDim = 1280;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          const comma = originalDataUrl.indexOf(',');
          resolve({
            dataUrl: originalDataUrl,
            base64: comma >= 0 ? originalDataUrl.slice(comma + 1) : '',
            mimeType: file.type || 'image/jpeg',
          });
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const ocrDataUrl =
          buildLightTextOcrDataUrl(ctx, width, height) ??
          buildWarmTableCleanOcrDataUrl(img, ctx, width, height);
        const outMime = 'image/jpeg';
        const dataUrl = canvas.toDataURL(outMime, 0.88);
        const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
        resolve({ dataUrl, base64, mimeType: outMime, ocrDataUrl });
      };
      img.src = originalDataUrl;
    };
    reader.readAsDataURL(file);
  });
}

async function analyzeWithDirectGemini(
  prepared: PreparedScreenshot,
  accounts: Account[],
  investments: InvestmentAsset[],
  activeOwner: MemberRole,
  apiKey: string,
): Promise<ScreenshotAnalysisResult> {
  const activeOwnerLabel = activeOwner === 'wife' ? '妻 (wife)' : '夫 (husband)';
  const accountListText = accounts
    .filter((a) => a.isActive)
    .map(
      (a) =>
        `- id: "${a.id}", name: "${a.name}", owner: "${a.owner}", type: "${a.type}", presetKey: "${a.presetKey}"`,
    )
    .join('\n');

  const investmentListText = investments
    .filter((inv) => inv.isActive)
    .map(
      (inv) =>
        `- id: "${inv.id}", name: "${inv.name}", category: "${inv.category}", ticker: "${inv.ticker ?? ''}", broker: "${inv.broker}"`,
    )
    .join('\n');

  const prompt = `あなたは日本の家計簿アプリのアシスタントです。添付された日本の銀行アプリ、クレジットカードアプリ、資産管理アプリ（Moneytree等）、SBI証券ポートフォリオ、引き落としお知らせメール、または電気（東北電力等）・ガス・水道の検針票/郵便通知/Web明細のスクリーンショットから残高・請求予定額・投資評価額・光熱費を抽出し、厳密なJSONで返してください。

現在の操作ユーザー: ${activeOwnerLabel}
登録済み口座・カード一覧:
${accountListText}

登録済み投資・証券資産一覧:
${investmentListText || '（未登録）'}

抽出ルール:
1. 単一の銀行口座なら recordType="bank_balance"、単一のクレカ請求なら recordType="card_bill"、電気・ガス・水道の検針票/請求明細（郵便・スクショ・よりそうeねっと等）なら recordType="utility_bill"。
2. ポイント残高や利用可能枠、指針番号、お客様番号ではなく、預金残高・請求予定額・評価額を整数（円）で抽出してください。
3. 第四北越銀行は現在の操作ユーザー (${activeOwnerLabel}) 側の口座を優先してください。
4. Moneytreeの口座一覧、SBI証券の保有株/NISA/iDeCo一覧、または複数明細のある引き落とし通知メールのように「1枚の中に複数の口座・銘柄・明細」がある場合は、必ず batchItems 配列に各項目を入れてください。
   - 銀行残高: recordType="bank_balance", accountId に該当口座ID
   - クレカ請求: recordType="card_bill", accountId に該当カードID, dueDate="YYYY-MM-DD"
   - 株/NISA/iDeCo評価額: recordType="investment_value", investmentId に該当投資ID
   - 光熱費（電気/ガス/水道）: recordType="utility_bill", utilityKind=("electricity"|"gas"|"water"), providerName, billingMonth="YYYY-MM", coveredMonths=(水道や2ヶ月請求は 2、それ以外は 1), usageValue(数値), usageUnit=("kWh"|"m3"), utilityStatus=("paid"|"scheduled"), dueDate="YYYY-MM-DD|null", accountId(振込票/現金なら null、引落口座/カードが明記されていれば該当ID)
   - 「過去のご使用実績」のような横並びの12ヶ月表（1月〜6月・7月〜12月、ご使用量 kWh、ご請求金額 円）がある場合は、必ず12ヶ月すべてを batchItems 配列に utility_bill として展開してください（年が書かれていない場合は直近12ヶ月の年月を推定）。
   - JA「購買取引明細書」（LPガス等）の場合は、当月請求額合計 / お買上げ合計を amount にしてください（前月請求額合計・入金額・基本料金・うち消費税等は主金額にしない）。「8年10月31日」のような元号省略日付は令和8年（2026-10-31）として解釈し、m3表記がない場合は「今回指針 − 前回指針」を usageValue（m3）に算出してください。
   - 一般の請求書・自動車整備明細書・領収書・レシート（expense）の場合は、batchItems 配列に 1 件入れ、recordType="expense", categoryId=("food"|"daily"|"housing"|"utilities"|"telecom"|"transport"|"insurance"|"entertainment"|"savings"|"other_expense"), expenseTitle(店名・会社名や品目), transactionDate("YYYY-MM-DD"), 税込金額（総計 / 今回ご請求額）を amount に返してください。前回ご請求額・ご入金額・繰越残高・税抜金額は主金額にせず、振込先銀行口座が記載されていても accountId は null にしてください。
5. 単一の光熱費検針票/Web明細でも、必ず batchItems 配列に 1 件の utility_bill オブジェクトを入れてください。

JSON出力形式:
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
  "summary": "日本語の短い要約",
  "rawText": "読み取った主要文字"
}`;

  const resp = await fetch(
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
                  mime_type: prepared.mimeType,
                  data: prepared.base64,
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

  if (!resp.ok) {
    throw new Error(`Gemini APIエラー (${resp.status})`);
  }

  const data = (await resp.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const rawJson = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  const parsed = JSON.parse(rawJson);

  const topRecordType: ScreenshotAnalysisResult['recordType'] =
    parsed.recordType === 'expense'
      ? 'expense'
      : parsed.recordType === 'utility_bill'
        ? 'utility_bill'
        : parsed.recordType === 'card_bill'
          ? 'card_bill'
          : 'bank_balance';
  const detectedPreset: BankPresetKey = parsed.detectedPreset ?? 'other';
  const suggestedAccountId =
    accounts.some((a) => a.id === parsed.suggestedAccountId)
      ? parsed.suggestedAccountId
      : topRecordType === 'utility_bill' || topRecordType === 'expense'
        ? ''
        : matchAccountIdFromPreset(detectedPreset, accounts, activeOwner);

  const batchItems: BatchDetectedItem[] | undefined = Array.isArray(parsed.batchItems)
    ? parsed.batchItems
        .filter((x: unknown): x is BatchDetectedItem => Boolean(x && typeof x === 'object'))
        .map((x: BatchDetectedItem) => ({
          recordType:
            x.recordType === 'card_bill' ||
            x.recordType === 'investment_value' ||
            x.recordType === 'utility_bill' ||
            x.recordType === 'expense'
              ? x.recordType
              : 'bank_balance',
          accountId: x.accountId ?? undefined,
          investmentId: x.investmentId ?? undefined,
          utilityKind: x.utilityKind ?? undefined,
          providerName: x.providerName ?? undefined,
          coveredMonths:
            x.coveredMonths === 2 || x.utilityKind === 'water' ? (2 as const) : (1 as const),
          usageValue: typeof x.usageValue === 'number' ? x.usageValue : undefined,
          usageUnit:
            x.usageUnit === 'kWh' || x.usageUnit === 'm3'
              ? x.usageUnit
              : x.utilityKind === 'electricity'
                ? 'kWh'
                : x.utilityKind
                  ? 'm3'
                  : undefined,
          categoryId: x.categoryId ?? undefined,
          owner: x.owner ?? undefined,
          expenseTitle: x.expenseTitle ?? undefined,
          transactionDate: x.transactionDate ?? undefined,
          label: x.label || '',
          amount: typeof x.amount === 'number' ? Math.round(x.amount) : 0,
          dueDate: x.dueDate ?? undefined,
          billingMonth: x.billingMonth ?? undefined,
          confidence: x.confidence ?? 'medium',
          note: x.note,
        }))
        .filter((x: BatchDetectedItem) => x.amount > 0)
    : undefined;

  return {
    engine: 'gemini',
    recordType: topRecordType,
    detectedPreset,
    suggestedAccountId,
    amount: typeof parsed.amount === 'number' ? Math.round(parsed.amount) : null,
    candidates: Array.isArray(parsed.candidates) ? parsed.candidates : [],
    batchItems: batchItems && batchItems.length > 0 ? batchItems : undefined,
    dueDate: parsed.dueDate ?? undefined,
    billingMonth: parsed.billingMonth ?? undefined,
    confidence: parsed.confidence ?? 'high',
    rawText: parsed.rawText ?? '',
    summary: parsed.summary ?? 'Gemini AIで読み取りました',
  };
}

async function analyzeWithServerProxy(
  prepared: PreparedScreenshot,
  accounts: Account[],
  investments: InvestmentAsset[],
  activeOwner: MemberRole,
): Promise<ScreenshotAnalysisResult | null> {
  try {
    const resp = await fetch('/api/analyze-screenshot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: prepared.base64,
        mimeType: prepared.mimeType,
        activeOwner,
        accounts: accounts
          .filter((a) => a.isActive)
          .map((a) => ({
            id: a.id,
            name: a.name,
            owner: a.owner,
            type: a.type,
            presetKey: a.presetKey,
          })),
        investments: investments
          .filter((inv) => inv.isActive)
          .map((inv) => ({
            id: inv.id,
            name: inv.name,
            category: inv.category,
            ticker: inv.ticker,
            broker: inv.broker,
          })),
      }),
    });

    if (!resp.ok) return null;
    const parsed = (await resp.json()) as ScreenshotAnalysisResult;
    if (!parsed || typeof parsed.recordType !== 'string') return null;

    const suggestedAccountId = accounts.some((a) => a.id === parsed.suggestedAccountId)
      ? parsed.suggestedAccountId
      : parsed.recordType === 'utility_bill'
        ? ''
        : matchAccountIdFromPreset(parsed.detectedPreset, accounts, activeOwner);

    return {
      ...parsed,
      engine: 'gemini',
      suggestedAccountId,
    };
  } catch {
    return null;
  }
}

async function analyzeWithBrowserOcr(
  prepared: PreparedScreenshot,
  accounts: Account[],
  investments: InvestmentAsset[],
  activeOwner: MemberRole,
  onProgress?: (pct: number, statusText: string) => void,
): Promise<ScreenshotAnalysisResult> {
  try {
    onProgress?.(10, 'OCRエンジンを読み込み中…');
    const Tesseract = await import('tesseract.js');

    const ocrSourceUrl = prepared.ocrDataUrl || prepared.dataUrl;
    const recognizePromise = Tesseract.recognize(ocrSourceUrl, 'jpn+eng', {
      logger: (m: { status?: string; progress?: number }) => {
        if (typeof m.progress === 'number') {
          const pct = Math.min(95, Math.max(15, Math.round(15 + m.progress * 80)));
          onProgress?.(pct, '画像を解析中…');
        }
      },
    });

    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('OCR_TIMEOUT')), 22000),
    );

    const ocrOutput = await Promise.race([recognizePromise, timeoutPromise]);
    const rawText = ocrOutput?.data?.text ?? '';
    onProgress?.(100, '解析完了');

    if (!rawText.trim()) {
      throw new Error('EMPTY_OCR_TEXT');
    }

    return parseOcrTextToBankData(rawText, accounts, activeOwner, new Date(), investments);
  } catch {
    const fallbackAccountId =
      accounts.find((a) => a.isActive && a.owner === activeOwner && a.type === 'bank')?.id ??
      accounts[0]?.id ??
      '';
    return {
      engine: 'manual',
      recordType: 'bank_balance',
      detectedPreset: 'other',
      suggestedAccountId: fallbackAccountId,
      amount: null,
      candidates: [],
      confidence: 'low',
      rawText: '',
      summary: '自動読み取りが利用できないため、左のスクショを見ながら金額を入力してください',
    };
  }
}

export async function analyzeScreenshot(
  file: File,
  accounts: Account[],
  activeOwner: MemberRole,
  options?: {
    geminiApiKey?: string;
    investments?: InvestmentAsset[];
    onProgress?: (pct: number, statusText: string) => void;
  },
): Promise<{ prepared: PreparedScreenshot; result: ScreenshotAnalysisResult }> {
  const investments = options?.investments ?? [];
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);

  if (isPdf) {
    try {
      options?.onProgress?.(20, 'PDFから文字を読み取り中…');
      const { extractPdfContent } = await import('./pdfExtractor');
      const pdf = await extractPdfContent(file);

      if (pdf.text.trim().length >= 20) {
        options?.onProgress?.(70, '明細データを解析中…');
        const parsed = parseOcrTextToBankData(
          pdf.text,
          accounts,
          activeOwner,
          new Date(),
          investments,
        );
        if ((parsed.batchItems && parsed.batchItems.length > 0) || parsed.amount !== null) {
          options?.onProgress?.(100, 'PDF解析完了');
          return {
            prepared: {
              dataUrl: pdf.previewDataUrl,
              base64: pdf.base64 ?? '',
              mimeType: pdf.mimeType ?? 'image/jpeg',
            },
            result: {
              ...parsed,
              summary: `PDF読取: ${parsed.summary}`,
            },
          };
        }
      }

      if (pdf.base64) {
        const preparedFromPdf: PreparedScreenshot = {
          dataUrl: pdf.previewDataUrl,
          base64: pdf.base64,
          mimeType: pdf.mimeType ?? 'image/jpeg',
        };
        const ocrResult = await analyzeWithBrowserOcr(
          preparedFromPdf,
          accounts,
          investments,
          activeOwner,
          options?.onProgress,
        );
        return { prepared: preparedFromPdf, result: ocrResult };
      }
    } catch {
      // Fall through cleanly if PDF library fails in constrained environment
    }
  }

  options?.onProgress?.(5, '画像を最適化中…');
  const prepared = await compressScreenshotFile(file);

  const clientKey =
    options?.geminiApiKey?.trim() ||
    (typeof import.meta !== 'undefined' && import.meta.env
      ? ((import.meta.env.VITE_GEMINI_API_KEY as string | undefined) ?? '').trim()
      : '');

  if (clientKey) {
    try {
      options?.onProgress?.(40, 'Gemini AIで解析中…');
      const aiResult = await analyzeWithDirectGemini(
        prepared,
        accounts,
        investments,
        activeOwner,
        clientKey,
      );
      options?.onProgress?.(100, 'AI解析完了');
      return { prepared, result: aiResult };
    } catch {
      // Fall through to proxy or local OCR
    }
  }

  options?.onProgress?.(25, 'サーバーAIを確認中…');
  const proxyResult = await analyzeWithServerProxy(prepared, accounts, investments, activeOwner);
  if (proxyResult) {
    options?.onProgress?.(100, 'AI解析完了');
    return { prepared, result: proxyResult };
  }

  const ocrResult = await analyzeWithBrowserOcr(
    prepared,
    accounts,
    investments,
    activeOwner,
    options?.onProgress,
  );
  return { prepared, result: ocrResult };
}

export type SamplePresetId =
  | 'yucho'
  | 'dcard'
  | 'olive_bank'
  | 'olive_card'
  | 'daishi'
  | 'sbi'
  | 'smbc_email'
  | 'moneytree_list'
  | 'sbi_portfolio'
  | 'tohoku_electric'
  | 'tohoku_jisseki_12m'
  | 'gas_slip'
  | 'water_slip'
  | 'car_repair_bill';

interface SamplePresetSpec {
  id: SamplePresetId;
  fileName: string;
  headerBg: string;
  brandTitle: string;
  subTitle: string;
  label: string;
  amountText: string;
  extraLines: string[];
}

const SAMPLE_SPECS: Record<SamplePresetId, SamplePresetSpec> = {
  yucho: {
    id: 'yucho',
    fileName: 'sample-yucho-balance.png',
    headerBg: '#1E7A55',
    brandTitle: 'ゆうちょ通帳',
    subTitle: '通常貯金 口座残高',
    label: '現在高',
    amountText: '150,000円',
    extraLines: ['記号 11230  通常貯金', '更新日 12月5日 19:30'],
  },
  dcard: {
    id: 'dcard',
    fileName: 'sample-dcard-bill.png',
    headerBg: '#9B7526',
    brandTitle: 'dカード GOLD',
    subTitle: '次回お支払い予定金額',
    label: 'ご請求予定金額',
    amountText: '78,200円',
    extraLines: ['お支払い日：2026年12月10日', '保有dポイント 4,820 pt'],
  },
  olive_bank: {
    id: 'olive_bank',
    fileName: 'sample-olive-bank.png',
    headerBg: '#166E4E',
    brandTitle: '三井住友銀行 Olive',
    subTitle: '残高別預金',
    label: '普通預金残高',
    amountText: '712,500円',
    extraLines: ['店番号 418', 'Vポイント 1,420 pt'],
  },
  olive_card: {
    id: 'olive_card',
    fileName: 'sample-olive-card.png',
    headerBg: '#104F38',
    brandTitle: 'Vpass Olive クレジットモード',
    subTitle: '次回お支払い予定',
    label: 'お支払い予定金額',
    amountText: '64,300円',
    extraLines: ['お支払日 2026/12/26', 'ご利用可能枠 1,000,000円'],
  },
  daishi: {
    id: 'daishi',
    fileName: 'sample-daishi-bank.png',
    headerBg: '#1E6B7B',
    brandTitle: '第四北越銀行アプリ',
    subTitle: '代表口座',
    label: '普通預金 残高',
    amountText: '438,000円',
    extraLines: ['新潟本店営業部', '更新完了'],
  },
  sbi: {
    id: 'sbi',
    fileName: 'sample-sbi-bank.png',
    headerBg: '#2B5B84',
    brandTitle: '住信SBIネット銀行',
    subTitle: '代表口座 普通預金',
    label: '口座残高',
    amountText: '1,285,000円',
    extraLines: ['スマート認証NEO済', 'SBIハイブリッド預金あり'],
  },
  smbc_email: {
    id: 'smbc_email',
    fileName: 'sample-smbc-debit-email.png',
    headerBg: '#166E4E',
    brandTitle: '【三井住友銀行】口座引き落としの事前お知らせ',
    subTitle: '口座引落予定日：2026年12月26日',
    label: '◆明細 1  引落金額：',
    amountText: '82,500円',
    extraLines: ['内容 ： ミツイスミトモカード（カ', 'テスト用サンプル通知'],
  },
  moneytree_list: {
    id: 'moneytree_list',
    fileName: 'sample-moneytree-list.png',
    headerBg: '#1F6A57',
    brandTitle: 'Moneytree 口座一覧（サンプル）',
    subTitle: '全口座・SBI投資まとめて表示',
    label: '口座別 残高・評価額',
    amountText: '合計 2,492,000円',
    extraLines: [
      '三井住友銀行 Olive  715,000円',
      '第四北越銀行  435,000円',
      'ゆうちょ銀行  162,000円',
      'SBI証券 NISA  1,180,000円',
    ],
  },
  sbi_portfolio: {
    id: 'sbi_portfolio',
    fileName: 'sample-sbi-portfolio.png',
    headerBg: '#1D4E78',
    brandTitle: 'SBI証券 保有資産一覧（サンプル）',
    subTitle: '個別株・NISA・iDeCo',
    label: '評価額合計 2,787,000円',
    amountText: 'NISA 1,180,000円',
    extraLines: [
      'トヨタ自動車(7203)  310,000円',
      'NTT(9432)  242,000円',
      '三菱UFJ(8306)  385,000円',
      'SBI iDeCo  670,000円',
    ],
  },
  tohoku_electric: {
    id: 'tohoku_electric',
    fileName: 'sample-tohoku-electric.png',
    headerBg: '#B86914',
    brandTitle: '東北電力 よりそうeねっと',
    subTitle: '2026年12月分 電気料金のお知らせ',
    label: 'ご請求予定金額',
    amountText: '11,800円',
    extraLines: ['東北電力 従量電灯B', '使用電力量 320 kWh', '引落予定日：2026年12月26日'],
  },
  tohoku_jisseki_12m: {
    id: 'tohoku_jisseki_12m',
    fileName: 'sample-tohoku-jisseki.png',
    headerBg: '#1B3B36',
    brandTitle: '東北電力 電気ご使用実績（一覧）',
    subTitle: 'ご使用実績一覧（サンプル複数月）',
    label: 'ご使用月 ご使用電力量 電気料金 入金日',
    amountText: '4ヶ月分一括',
    extraLines: [
      '2026年08月 205kWh 6,800円 618円 2026年08月25日',
      '2026年09月 188kWh 6,150円 559円 2026年09月25日',
      '2026年10月 196kWh 6,420円 583円 2026年10月26日',
      '2026年11月 240kWh 7,950円 722円 -',
    ],
  },
  gas_slip: {
    id: 'gas_slip',
    fileName: 'sample-gas-slip.png',
    headerBg: '#A64639',
    brandTitle: 'ガスご使用量・料金のお知らせ（郵便）',
    subTitle: '2026年12月分 都市ガス',
    label: '今回ご請求額',
    amountText: '6,400円',
    extraLines: ['ガスご使用量 38 m3', '納期限：2026年12月27日'],
  },
  water_slip: {
    id: 'water_slip',
    fileName: 'sample-water-slip.png',
    headerBg: '#246680',
    brandTitle: '上下水道使用量・料金のお知らせ',
    subTitle: '11月〜12月分（2ヶ月分）',
    label: '今回ご請求予定額',
    amountText: '7,800円',
    extraLines: ['11月〜12月分（2ヶ月分）', 'ご使用水量 36 m3', '納期限：2026年12月28日'],
  },
  car_repair_bill: {
    id: 'car_repair_bill',
    fileName: 'sample-car-repair-bill.png',
    headerBg: '#465B70',
    brandTitle: '整備明細書（サンプル）',
    subTitle: 'サンプル自動車整備工場',
    label: '総計（税込）',
    amountText: '18,480円',
    extraLines: [
      '合計 16,800円',
      '消費税(10%) 1,680円',
      '発行日 8年12月15日',
    ],
  },
};

export async function generateSampleBankScreenshot(
  preset: SamplePresetId,
): Promise<File> {
  const spec = SAMPLE_SPECS[preset];
  const canvas = document.createElement('canvas');
  canvas.width = 720;
  canvas.height = 960;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvasが利用できません');
  }

  // Clean high-contrast Japanese mobile app screen for reliable OCR
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, 720, 960);

  // Header bar
  ctx.fillStyle = spec.headerBg;
  ctx.fillRect(0, 0, 720, 148);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 34px "Noto Sans JP", "Hiragino Kaku Gothic ProN", sans-serif';
  ctx.fillText(spec.brandTitle, 36, 84);

  ctx.font = '23px "Noto Sans JP", "Hiragino Kaku Gothic ProN", sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.fillText(spec.subTitle, 36, 126);

  // Card box
  ctx.fillStyle = '#F7F8FA';
  ctx.fillRect(36, 188, 648, 520);
  ctx.strokeStyle = '#DCE2E8';
  ctx.lineWidth = 3;
  ctx.strokeRect(36, 188, 648, 520);

  ctx.fillStyle = '#334155';
  ctx.font = 'bold 32px "Noto Sans JP", "Hiragino Kaku Gothic ProN", sans-serif';
  ctx.fillText(spec.label, 68, 260);

  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 62px "DM Sans", "Noto Sans JP", sans-serif';
  ctx.fillText(spec.amountText, 68, 360);

  ctx.fillStyle = '#334155';
  ctx.font = '28px "Noto Sans JP", "Hiragino Kaku Gothic ProN", sans-serif';
  spec.extraLines.forEach((line, idx) => {
    ctx.fillText(line, 68, 444 + idx * 54);
  });

  // Footer note
  ctx.fillStyle = '#64748B';
  ctx.font = '24px "Noto Sans JP", sans-serif';
  ctx.fillText('サンプルテスト用スクリーンショット（個人情報なし）', 44, 890);

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/png'),
  );
  if (!blob) {
    throw new Error('サンプル画像の生成に失敗しました');
  }
  return new File([blob], spec.fileName, { type: 'image/png' });
}
