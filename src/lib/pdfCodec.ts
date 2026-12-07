import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFFont,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFPage,
  PDFRef,
  PDFString,
  StandardFonts,
} from 'pdf-lib';
import {
  MarkAnnotation,
  PageMetrics,
  ReviewGrade,
  getA4Scale,
} from '../types/annotations';
import { MathFonts, renderRichTextToPdfOps } from './pdfMath';

const MARKPDF_KEY = PDFName.of('MarkPDF');
const PAYLOAD_VERSION = 1;
const OBJ_STM_NAME = asciiBytes('/ObjStm');
const OBJ_NOP_NAME = asciiBytes('/ObjNop');
const STARTXREF_MARK = asciiBytes('startxref');

function asciiBytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
  return out;
}

function isPdfWhitespace(byte: number): boolean {
  return (
    byte === 0 ||
    byte === 9 ||
    byte === 10 ||
    byte === 12 ||
    byte === 13 ||
    byte === 32
  );
}

function indexOfBytes(
  haystack: Uint8Array,
  needle: Uint8Array,
  from = 0
): number {
  const last = haystack.length - needle.length;
  for (let i = from; i <= last; i++) {
    let matched = true;
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) {
        matched = false;
        break;
      }
    }
    if (matched) return i;
  }
  return -1;
}

function lastIndexOfBytes(haystack: Uint8Array, needle: Uint8Array): number {
  const last = haystack.length - needle.length;
  for (let i = last; i >= 0; i--) {
    let matched = true;
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) {
        matched = false;
        break;
      }
    }
    if (matched) return i;
  }
  return -1;
}

/**
 * The active xref is a classic table when `startxref` points at the keyword
 * `xref`. Object streams are not addressable from that table.
 */
function activeXrefIsClassicTable(bytes: Uint8Array): boolean {
  const at = lastIndexOfBytes(bytes, STARTXREF_MARK);
  if (at < 0) return false;
  let i = at + STARTXREF_MARK.length;
  while (i < bytes.length && isPdfWhitespace(bytes[i])) i++;
  if (i >= bytes.length || bytes[i] < 48 || bytes[i] > 57) return false;
  let offset = 0;
  while (i < bytes.length && bytes[i] >= 48 && bytes[i] <= 57) {
    offset = offset * 10 + (bytes[i] - 48);
    i++;
    if (offset > bytes.length) return false;
  }
  let j = offset;
  while (j < bytes.length && isPdfWhitespace(bytes[j])) j++;
  return (
    j + 4 <= bytes.length &&
    bytes[j] === 120 &&
    bytes[j + 1] === 114 &&
    bytes[j + 2] === 101 &&
    bytes[j + 3] === 102
  );
}

/**
 * pdf-lib imports every object stream and lets those objects replace ones
 * already read from the body. Submissions produced by XeLaTeX (xdvipdfmx)
 * and some PDF mergers keep a classic xref table as the authority and also
 * leave a stale object stream behind. That stream overwrites the catalog,
 * so the page tree points at a content stream and opening throws.
 * A classic xref table never references object streams, so renaming the
 * stream type makes pdf-lib keep the real objects. Files whose only xref
 * is a cross-reference stream are left untouched.
 */
export function preparePdfBytesForPdfLib(pdfBytes: Uint8Array): Uint8Array {
  if (indexOfBytes(pdfBytes, OBJ_STM_NAME) < 0) return pdfBytes;
  if (!activeXrefIsClassicTable(pdfBytes)) return pdfBytes;
  const copy = new Uint8Array(pdfBytes);
  let from = 0;
  while (from <= copy.length - OBJ_STM_NAME.length) {
    const at = indexOfBytes(copy, OBJ_STM_NAME, from);
    if (at < 0) break;
    copy.set(OBJ_NOP_NAME, at);
    from = at + OBJ_STM_NAME.length;
  }
  return copy;
}

interface StoredPayload {
  v: number;
  id: string;
  type: MarkAnnotation['type'];
  pageIndex: number;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  text?: string;
  fontSizeA4?: number;
  reviewGrade?: ReviewGrade;
}

export interface LoadedPdfResult {
  annotations: MarkAnnotation[];
  cleanDisplayBytes: Uint8Array;
  pageMetrics: PageMetrics[];
}

function hexToRgb01(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return [0.86, 0.15, 0.15];
  return [
    ((num >> 16) & 255) / 255,
    ((num >> 8) & 255) / 255,
    (num & 255) / 255,
  ];
}

function fmt(n: number): string {
  return Number.isFinite(n) ? Number(n.toFixed(3)).toString() : '0';
}

/**
 * Sanitize text for WinAnsi encoding used by PDF StandardFonts (Helvetica).
 * Common typographic punctuation and math symbols are mapped cleanly so pdf-lib never throws.
 */
function sanitizeForWinAnsi(input: string): string {
  const replacements: Record<string, string> = {
    '\u2018': "'",
    '\u2019': "'",
    '\u201C': '"',
    '\u201D': '"',
    '\u2013': '-',
    '\u2014': '--',
    '\u2026': '...',
    '\u2192': '->',
    '\u2190': '<-',
    '\u2194': '<->',
    '\u21D2': '=>',
    '\u2264': '<=',
    '\u2265': '>=',
    '\u2260': '!=',
    '\u2248': '~=',
    '\u00D7': 'x',
    '\u2713': 'v',
    '\u2717': 'x',
    '\u2212': '-',
    '\u00A0': ' ',
  };
  let out = '';
  for (const ch of input) {
    if (replacements[ch] !== undefined) {
      out += replacements[ch];
    } else {
      const code = ch.charCodeAt(0);
      if (code === 10 || code === 13 || code === 9 || (code >= 32 && code <= 255)) {
        out += ch;
      } else {
        out += '?';
      }
    }
  }
  return out;
}

function escapePdfLiteralString(str: string): string {
  return str
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function wrapTextLines(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number
): string[] {
  const safeText = sanitizeForWinAnsi(text);
  const paragraphs = safeText.split(/\r?\n/);
  const lines: string[] = [];
  const effectiveMaxWidth = Math.max(maxWidth, fontSize * 2);

  for (const para of paragraphs) {
    if (para.length === 0) {
      lines.push('');
      continue;
    }
    const words = para.split(/(\s+)/);
    let current = '';
    for (const token of words) {
      const candidate = current + token;
      const w = font.widthOfTextAtSize(candidate, fontSize);
      if (w <= effectiveMaxWidth || current.length === 0) {
        current = candidate;
      } else {
        lines.push(current.trimEnd());
        current = token.trimStart();
      }
    }
    if (current.length > 0) {
      lines.push(current.trimEnd());
    }
  }
  return lines.length > 0 ? lines : [''];
}

function getPageVisualBox(page: PDFPage): {
  cropX: number;
  cropY: number;
  cropW: number;
  cropH: number;
  visualW: number;
  visualH: number;
  rotation: number;
} {
  const box = page.getCropBox() || page.getMediaBox();
  const rawRot = ((page.getRotation().angle % 360) + 360) % 360;
  const swapped = rawRot === 90 || rawRot === 270;
  return {
    cropX: box.x,
    cropY: box.y,
    cropW: box.width,
    cropH: box.height,
    visualW: swapped ? box.height : box.width,
    visualH: swapped ? box.width : box.height,
    rotation: rawRot,
  };
}

/**
 * Convert a visual top-left box (x, y, width, height) in rotated page space
 * into PDF user-space [x1, y1, x2, y2] rect.
 */
function visualRectToPdfRect(
  ann: { x: number; y: number; width: number; height: number },
  box: ReturnType<typeof getPageVisualBox>
): [number, number, number, number] {
  const { cropX, cropY, cropW, cropH, rotation } = box;
  const { x, y, width, height } = ann;

  if (rotation === 0) {
    const x1 = cropX + x;
    const y2 = cropY + cropH - y;
    const x2 = x1 + width;
    const y1 = y2 - height;
    return [x1, y1, x2, y2];
  }

  if (rotation === 90) {
    // Visual top-left (0,0) -> PDF (cropX, cropY + cropH)
    // Visual +x -> PDF -y; Visual +y -> PDF +x
    const x1 = cropX + y;
    const x2 = cropX + y + height;
    const y2 = cropY + cropH - x;
    const y1 = cropY + cropH - (x + width);
    return [x1, y1, x2, y2];
  }

  if (rotation === 180) {
    const x2 = cropX + cropW - x;
    const x1 = x2 - width;
    const y1 = cropY + y;
    const y2 = y1 + height;
    return [x1, y1, x2, y2];
  }

  // rotation === 270
  const x2 = cropX + cropW - y;
  const x1 = x2 - height;
  const y1 = cropY + x;
  const y2 = y1 + width;
  return [x1, y1, x2, y2];
}

function buildRotationMatrix(
  rotation: number,
  w: number,
  h: number
): number[] {
  switch (rotation) {
    case 90:
      return [0, -1, 1, 0, 0, w];
    case 180:
      return [-1, 0, 0, -1, w, h];
    case 270:
      return [0, 1, -1, 0, h, 0];
    default:
      return [1, 0, 0, 1, 0, 0];
  }
}

function buildAppearanceStreamContent(
  ann: MarkAnnotation,
  a4Scale: number,
  helvetica: PDFFont,
  helveticaBold: PDFFont,
  mathFonts: MathFonts
): {
  stream: string;
  usedBold: boolean;
  usedRegular: boolean;
  usedItalic: boolean;
  usedSymbol: boolean;
} {
  const w = ann.width;
  const h = ann.height;
  const [r, g, b] = hexToRgb01(ann.color);
  const ops: string[] = [];
  let usedRegular = false;
  let usedBold = false;
  let usedItalic = false;
  let usedSymbol = false;

  if (ann.type === 'tick') {
    const strokeW = Math.max(1.5 * a4Scale, Math.min(w, h) * 0.13);
    ops.push('q');
    ops.push(`${fmt(r)} ${fmt(g)} ${fmt(b)} RG`);
    ops.push(`${fmt(strokeW)} w 1 J 1 j`);
    ops.push(
      `${fmt(w * 0.12)} ${fmt(h * 0.48)} m`,
      `${fmt(w * 0.38)} ${fmt(h * 0.18)} l`,
      `${fmt(w * 0.88)} ${fmt(h * 0.84)} l S`
    );
    ops.push('Q');
  } else if (ann.type === 'half-tick') {
    const strokeW = Math.max(1.5 * a4Scale, Math.min(w, h) * 0.125);
    ops.push('q');
    ops.push(`${fmt(r)} ${fmt(g)} ${fmt(b)} RG`);
    ops.push(`${fmt(strokeW)} w 1 J 1 j`);
    // Main checkmark
    ops.push(
      `${fmt(w * 0.12)} ${fmt(h * 0.48)} m`,
      `${fmt(w * 0.38)} ${fmt(h * 0.18)} l`,
      `${fmt(w * 0.88)} ${fmt(h * 0.84)} l S`
    );
    // Diagonal slash across the long right arm
    ops.push(
      `${fmt(w * 0.47)} ${fmt(h * 0.68)} m`,
      `${fmt(w * 0.82)} ${fmt(h * 0.36)} l S`
    );
    ops.push('Q');
  } else if (ann.type === 'cross') {
    const strokeW = Math.max(1.5 * a4Scale, Math.min(w, h) * 0.13);
    ops.push('q');
    ops.push(`${fmt(r)} ${fmt(g)} ${fmt(b)} RG`);
    ops.push(`${fmt(strokeW)} w 1 J 1 j`);
    ops.push(
      `${fmt(w * 0.18)} ${fmt(h * 0.18)} m`,
      `${fmt(w * 0.82)} ${fmt(h * 0.82)} l S`
    );
    ops.push(
      `${fmt(w * 0.18)} ${fmt(h * 0.82)} m`,
      `${fmt(w * 0.82)} ${fmt(h * 0.18)} l S`
    );
    ops.push('Q');
  } else if (ann.type === 'text') {
    const fontSizeA4 = ann.fontSizeA4 ?? 14;
    const fontSizePt = fontSizeA4 * a4Scale;
    const padX = 3 * a4Scale;
    const padY = 2 * a4Scale;
    const lineHeight = fontSizePt * 1.32;

    // Transparent background, no box/border — pure colored text over the PDF
    ops.push('q');
    const rich = renderRichTextToPdfOps(
      ann.text ?? '',
      sanitizeForWinAnsi,
      padX,
      h - padY - fontSizePt * 0.9,
      w - padX * 2,
      fontSizePt,
      lineHeight,
      mathFonts,
      [r, g, b]
    );
    ops.push(...rich.ops);
    usedRegular = rich.usedRegular;
    usedItalic = rich.usedItalic;
    usedSymbol = rich.usedSymbol;
    ops.push('Q');
  } else if (ann.type === 'review') {
    if (ann.reviewGrade === 'None') {
      // Hidden placeholder for below-A graded submissions: draws nothing on the PDF
      return {
        stream: '',
        usedBold: false,
        usedRegular: false,
        usedItalic: false,
        usedSymbol: false,
      };
    }
    usedBold = true;
    const label = sanitizeForWinAnsi(ann.reviewGrade ?? 'Good!');
    const fontSizeA4 = ann.fontSizeA4 ?? 20;
    const fontSizePt = fontSizeA4 * a4Scale;

    // Transparent background, no box/border — pure bold colored stamp text
    ops.push('q');
    const textW = helveticaBold.widthOfTextAtSize(label, fontSizePt);
    const textX = Math.max(2 * a4Scale, (w - textW) / 2);
    const textY = (h - fontSizePt * 0.72) / 2;

    ops.push('BT');
    ops.push(`/F2 ${fmt(fontSizePt)} Tf`);
    ops.push(`${fmt(r)} ${fmt(g)} ${fmt(b)} rg`);
    ops.push(
      `1 0 0 1 ${fmt(textX)} ${fmt(textY)} Tm (${escapePdfLiteralString(label)}) Tj`
    );
    ops.push('ET');
    ops.push('Q');
  }

  return {
    stream: ops.join('\n'),
    usedBold,
    usedRegular,
    usedItalic,
    usedSymbol,
  };
}

function getPageAnnotsArray(
  pdfDoc: PDFDocument,
  page: PDFPage
): PDFArray | undefined {
  const raw = page.node.get(PDFName.of('Annots'));
  if (!raw) return undefined;
  const resolved = pdfDoc.context.lookup(raw);
  return resolved instanceof PDFArray ? resolved : undefined;
}

function readPayloadFromAnnot(
  pdfDoc: PDFDocument,
  annotDict: PDFDict
): StoredPayload | null {
  const rawVal = annotDict.get(MARKPDF_KEY);
  if (!rawVal) return null;
  const resolved = pdfDoc.context.lookup(rawVal);
  let jsonStr: string | null = null;
  if (resolved instanceof PDFHexString) {
    jsonStr = resolved.decodeText();
  } else if (resolved instanceof PDFString) {
    jsonStr = resolved.decodeText();
  }
  if (!jsonStr) return null;
  try {
    const parsed = JSON.parse(jsonStr) as StoredPayload;
    if (parsed && typeof parsed.id === 'string' && typeof parsed.type === 'string') {
      return parsed;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Loads a PDF, extracts any MarkPDF annotations so they can be edited interactively,
 * computes per-page A4 scaling metrics, and returns clean PDF bytes (without MarkPDF
 * annotations) for pdf.js rendering so marks aren't double-drawn.
 */
export async function loadPdfAndAnnotations(
  pdfBytes: Uint8Array
): Promise<LoadedPdfResult> {
  const pdfDoc = await PDFDocument.load(preparePdfBytesForPdfLib(pdfBytes), {
    ignoreEncryption: true,
  });
  const pages = pdfDoc.getPages();
  const annotations: MarkAnnotation[] = [];
  const pageMetrics: PageMetrics[] = [];
  let strippedAny = false;

  pages.forEach((page, pageIndex) => {
    const box = getPageVisualBox(page);
    pageMetrics.push({
      pageIndex,
      width: box.visualW,
      height: box.visualH,
      rotation: box.rotation,
      a4Scale: getA4Scale(box.visualW, box.visualH),
    });

    const annots = getPageAnnotsArray(pdfDoc, page);
    if (!annots) return;

    const indicesToRemove: number[] = [];
    for (let i = 0; i < annots.size(); i++) {
      const entry = annots.get(i);
      const dict = pdfDoc.context.lookup(entry);
      if (dict instanceof PDFDict) {
        const payload = readPayloadFromAnnot(pdfDoc, dict);
        if (payload) {
          annotations.push({
            id: payload.id,
            type: payload.type,
            pageIndex,
            x: payload.x,
            y: payload.y,
            width: payload.width,
            height: payload.height,
            color: payload.color || '#dc2626',
            ...(payload.text !== undefined ? { text: payload.text } : {}),
            ...(payload.fontSizeA4 !== undefined
              ? { fontSizeA4: payload.fontSizeA4 }
              : {}),
            ...(payload.reviewGrade !== undefined
              ? { reviewGrade: payload.reviewGrade }
              : {}),
          });
          indicesToRemove.push(i);
        }
      }
    }

    if (indicesToRemove.length > 0) {
      strippedAny = true;
      for (let i = indicesToRemove.length - 1; i >= 0; i--) {
        annots.remove(indicesToRemove[i]);
      }
    }
  });

  const cleanDisplayBytes = strippedAny
    ? await pdfDoc.save()
    : new Uint8Array(pdfBytes);

  return {
    annotations,
    cleanDisplayBytes,
    pageMetrics,
  };
}

/**
 * Writes MarkPDF annotations into the PDF as real PDF annotations with crisp
 * vector appearance streams (/AP /N) and structured /MarkPDF metadata for
 * lossless re-editing on subsequent opens.
 */
export async function saveAnnotationsToPdf(
  originalBytes: Uint8Array,
  annotations: MarkAnnotation[]
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(preparePdfBytesForPdfLib(originalBytes), {
    ignoreEncryption: true,
  });
  const helvetica = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const helveticaBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const helveticaOblique = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);
  const symbolFont = await pdfDoc.embedFont(StandardFonts.Symbol);
  const mathFonts: MathFonts = {
    regular: helvetica,
    italic: helveticaOblique,
    symbol: symbolFont,
  };
  const pages = pdfDoc.getPages();

  // Group annotations by page
  const byPage = new Map<number, MarkAnnotation[]>();
  for (const ann of annotations) {
    const list = byPage.get(ann.pageIndex) ?? [];
    list.push(ann);
    byPage.set(ann.pageIndex, list);
  }

  pages.forEach((page, pageIndex) => {
    const box = getPageVisualBox(page);
    const a4Scale = getA4Scale(box.visualW, box.visualH);

    // Ensure Annots array exists
    let annots = getPageAnnotsArray(pdfDoc, page);
    if (annots) {
      // Remove any previous MarkPDF annotations cleanly
      for (let i = annots.size() - 1; i >= 0; i--) {
        const entry = annots.get(i);
        const dict = pdfDoc.context.lookup(entry);
        if (dict instanceof PDFDict && dict.get(MARKPDF_KEY)) {
          annots.remove(i);
        }
      }
    }

    const pageAnns = byPage.get(pageIndex) ?? [];
    if (pageAnns.length === 0) return;

    if (!annots) {
      annots = pdfDoc.context.obj([]);
      page.node.set(PDFName.of('Annots'), annots);
    }

    for (const ann of pageAnns) {
      const pdfRect = visualRectToPdfRect(ann, box);
      const { stream, usedBold, usedRegular, usedItalic, usedSymbol } =
        buildAppearanceStreamContent(
          ann,
          a4Scale,
          helvetica,
          helveticaBold,
          mathFonts
        );

      // Build Resources dict for the Form XObject
      const fontEntries: Record<string, PDFRef> = {};
      if (usedRegular) fontEntries['F1'] = helvetica.ref;
      if (usedBold) fontEntries['F2'] = helveticaBold.ref;
      if (usedItalic) fontEntries['F3'] = helveticaOblique.ref;
      if (usedSymbol) fontEntries['F4'] = symbolFont.ref;

      const resourcesDict =
        Object.keys(fontEntries).length > 0
          ? pdfDoc.context.obj({
              Font: pdfDoc.context.obj(fontEntries),
            })
          : pdfDoc.context.obj({});

      const matrix = buildRotationMatrix(box.rotation, ann.width, ann.height);

      const apStream = pdfDoc.context.flateStream(stream, {
        Type: 'XObject',
        Subtype: 'Form',
        FormType: 1,
        BBox: [0, 0, ann.width, ann.height],
        Matrix: matrix,
        Resources: resourcesDict,
      });
      const apRef = pdfDoc.context.register(apStream);

      const payload: StoredPayload = {
        v: PAYLOAD_VERSION,
        id: ann.id,
        type: ann.type,
        pageIndex: ann.pageIndex,
        x: ann.x,
        y: ann.y,
        width: ann.width,
        height: ann.height,
        color: ann.color,
        ...(ann.text !== undefined ? { text: ann.text } : {}),
        ...(ann.fontSizeA4 !== undefined ? { fontSizeA4: ann.fontSizeA4 } : {}),
        ...(ann.reviewGrade !== undefined ? { reviewGrade: ann.reviewGrade } : {}),
      };

      const isHiddenPlaceholder =
        ann.type === 'review' && ann.reviewGrade === 'None';

      const contentsText =
        ann.type === 'text'
          ? ann.text ?? ''
          : ann.type === 'review'
            ? isHiddenPlaceholder
              ? ''
              : ann.reviewGrade ?? ''
            : ann.type === 'tick'
              ? 'Tick'
              : ann.type === 'half-tick'
                ? 'Half-tick'
                : 'Cross';

      const annotDict = pdfDoc.context.obj({
        Type: PDFName.of('Annot'),
        Subtype: PDFName.of(ann.type === 'text' ? 'FreeText' : 'Stamp'),
        Rect: (isHiddenPlaceholder ? [0, 0, 0, 0] : pdfRect).map((n) =>
          PDFNumber.of(n)
        ),
        // Flag 2 = Hidden (never displayed/printed); Flag 4 = Print
        F: PDFNumber.of(isHiddenPlaceholder ? 2 : 4),
        Contents: PDFHexString.fromText(contentsText),
        T: PDFHexString.fromText('MarkPDF'),
        AP: pdfDoc.context.obj({
          N: apRef,
        }),
        MarkPDF: PDFHexString.fromText(JSON.stringify(payload)),
      });

      if (ann.type === 'text') {
        const fontSizePt = (ann.fontSizeA4 ?? 14) * a4Scale;
        const [r, g, b] = hexToRgb01(ann.color);
        annotDict.set(
          PDFName.of('DA'),
          PDFString.of(`/Helv ${fmt(fontSizePt)} Tf ${fmt(r)} ${fmt(g)} ${fmt(b)} rg`)
        );
      }

      const annotRef = pdfDoc.context.register(annotDict);
      annots.push(annotRef);
    }
  });

  return pdfDoc.save();
}

/**
 * Lightweight helper to check whether a PDF has an overall review annotation
 * (including the hidden 'None' placeholder) without rendering pages.
 */
export async function readReviewGradeFromPdfBytes(
  pdfBytes: Uint8Array
): Promise<ReviewGrade | null> {
  try {
    const pdfDoc = await PDFDocument.load(preparePdfBytesForPdfLib(pdfBytes), {
      ignoreEncryption: true,
      updateMetadata: false,
    });
    for (const page of pdfDoc.getPages()) {
      const annots = getPageAnnotsArray(pdfDoc, page);
      if (!annots) continue;
      for (let i = 0; i < annots.size(); i++) {
        const entry = annots.get(i);
        const dict = pdfDoc.context.lookup(entry);
        if (dict instanceof PDFDict) {
          const payload = readPayloadFromAnnot(pdfDoc, dict);
          if (payload && payload.type === 'review' && payload.reviewGrade) {
            return payload.reviewGrade;
          }
        }
      }
    }
  } catch {
    return null;
  }
  return null;
}
