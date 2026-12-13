import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface ExtractedPdfContent {
  text: string;
  pageCount: number;
  previewDataUrl: string;
  base64?: string;
  mimeType?: string;
}

function buildPdfBadgeSvgDataUrl(pageCount: number): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="480" viewBox="0 0 360 480">
  <rect width="360" height="480" rx="16" fill="#FAF8F3" stroke="#DCE2E8" stroke-width="3"/>
  <rect x="0" y="0" width="360" height="96" rx="16" fill="#1B3B36"/>
  <rect x="0" y="76" width="360" height="20" fill="#1B3B36"/>
  <text x="28" y="56" font-family="sans-serif" font-size="24" font-weight="bold" fill="#FFFFFF">PDF 実績・明細</text>
  <rect x="112" y="156" width="136" height="164" rx="12" fill="#FFFFFF" stroke="#C45B4D" stroke-width="3"/>
  <text x="180" y="246" text-anchor="middle" font-family="sans-serif" font-size="34" font-weight="bold" fill="#C45B4D">PDF</text>
  <text x="180" y="376" text-anchor="middle" font-family="sans-serif" font-size="20" font-weight="bold" fill="#1E293B">${pageCount} ページ読込済</text>
</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * Extracts coordinate-sorted text rows from PDF pages completely in-browser via pdfjs-dist,
 * and best-effort renders page 1 to JPEG for thumbnail preview / scanned-PDF fallback.
 */
export async function extractPdfContent(file: File): Promise<ExtractedPdfContent> {
  const buffer = await file.arrayBuffer();
  const data = new Uint8Array(buffer);

  const loadingTask = pdfjsLib.getDocument({
    data,
    useSystemFonts: true,
  });

  const pdf = await loadingTask.promise;
  const pageCount = pdf.numPages || 1;
  const maxTextPages = Math.min(pageCount, 5);
  const pageTexts: string[] = [];

  for (let p = 1; p <= maxTextPages; p += 1) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    const rows: Array<{ y: number; items: Array<{ x: number; str: string }> }> = [];

    for (const item of content.items) {
      if (!('str' in item)) continue;
      const trimmed = item.str.trim();
      if (!trimmed) continue;
      const transform = item.transform as number[];
      const x = typeof transform?.[4] === 'number' ? transform[4] : 0;
      const y = typeof transform?.[5] === 'number' ? transform[5] : 0;

      let row = rows.find((r) => Math.abs(r.y - y) <= 3);
      if (!row) {
        row = { y, items: [] };
        rows.push(row);
      }
      row.items.push({ x, str: trimmed });
    }

    rows.sort((a, b) => b.y - a.y);
    const lines = rows.map((row) =>
      row.items
        .sort((a, b) => a.x - b.x)
        .map((i) => i.str)
        .join(' '),
    );
    if (lines.length > 0) {
      pageTexts.push(lines.join('\n'));
    }
  }

  let previewDataUrl = buildPdfBadgeSvgDataUrl(pageCount);
  let base64: string | undefined;
  let mimeType: string | undefined;

  if (typeof document !== 'undefined') {
    try {
      const firstPage = await pdf.getPage(1);
      const baseVp = firstPage.getViewport({ scale: 1 });
      const scale = Math.min(2, 1000 / Math.max(baseVp.width, 1));
      const viewport = firstPage.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await firstPage.render({
          canvas,
          canvasContext: ctx,
          viewport,
        }).promise;
        const jpegUrl = canvas.toDataURL('image/jpeg', 0.85);
        if (jpegUrl.startsWith('data:image/jpeg;base64,')) {
          previewDataUrl = jpegUrl;
          base64 = jpegUrl.slice('data:image/jpeg;base64,'.length);
          mimeType = 'image/jpeg';
        }
      }
    } catch {
      // SVG badge previewDataUrl remains as safe fallback
    }
  }

  return {
    text: pageTexts.join('\n\n'),
    pageCount,
    previewDataUrl,
    base64,
    mimeType,
  };
}
