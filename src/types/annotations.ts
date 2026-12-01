export type MarkType = 'tick' | 'half-tick' | 'cross';
export type AnnotationType = MarkType | 'text' | 'review';

export type VisibleReviewGrade =
  | 'Perfect!'
  | 'Excellent!'
  | 'Very Good!'
  | 'Good!';

/** 'None' marks a PDF as graded (e.g. below A) without placing any visible stamp. */
export type ReviewGrade = VisibleReviewGrade | 'None';

export const REVIEW_GRADES: VisibleReviewGrade[] = [
  'Perfect!',
  'Excellent!',
  'Very Good!',
  'Good!',
];

export function isPlaceholderReview(grade?: ReviewGrade | null): boolean {
  return grade === 'None';
}

export const A4_SHORT_SIDE_PT = 595.28;
export const A4_LONG_SIDE_PT = 841.89;

export const DEFAULT_COLORS = [
  { name: 'Crimson', value: '#dc2626' },
  { name: 'Green', value: '#16a34a' },
  { name: 'Blue', value: '#2563eb' },
  { name: 'Purple', value: '#7c3aed' },
  { name: 'Charcoal', value: '#1f2937' },
] as const;

export const FONT_SIZE_PRESETS = [10, 12, 14, 16, 18, 20, 24, 28, 32] as const;

export interface MarkAnnotation {
  id: string;
  type: AnnotationType;
  /** 0-based page index */
  pageIndex: number;
  /** Left edge in visual PDF points (0 = left of CropBox) */
  x: number;
  /** Top edge in visual PDF points (0 = top of CropBox) */
  y: number;
  /** Width in visual PDF points */
  width: number;
  /** Height in visual PDF points */
  height: number;
  /** Hex color string, e.g. #dc2626 */
  color: string;
  /** Comment text (for type === 'text') */
  text?: string;
  /** A4-equivalent font size in pt (e.g. 14 for comments, 20 for review) */
  fontSizeA4?: number;
  /** Review grade label (for type === 'review') */
  reviewGrade?: ReviewGrade;
}

export interface PageMetrics {
  pageIndex: number;
  /** Visual width in PDF points (after rotation) */
  width: number;
  /** Visual height in PDF points (after rotation) */
  height: number;
  /** Page rotation in degrees (0, 90, 180, 270) */
  rotation: number;
  /** Scale factor relative to A4 short side (595.28 pt) */
  a4Scale: number;
}

export interface PinPosition {
  pageIndex: number;
  /** Visual PDF points from left */
  x: number;
  /** Visual PDF points from top */
  y: number;
}

export interface FolderPdfEntry {
  path: string;
  name: string;
  relativePath: string;
}

export function getA4Scale(width: number, height: number): number {
  const shortSide = Math.min(width, height);
  if (!shortSide || shortSide <= 0) return 1;
  return shortSide / A4_SHORT_SIDE_PT;
}

export function getEffectiveFontSizePt(
  fontSizeA4: number,
  pageMetrics: PageMetrics
): number {
  return fontSizeA4 * pageMetrics.a4Scale;
}

export function createAnnotationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `ann_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}
