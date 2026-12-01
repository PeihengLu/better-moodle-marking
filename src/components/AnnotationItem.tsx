import React, { useEffect, useRef, useState } from 'react';
import {
  MarkAnnotation,
  MarkType,
  PageMetrics,
} from '../types/annotations';
import { MathText } from './MathText';

interface AnnotationItemProps {
  annotation: MarkAnnotation;
  pageMetrics: PageMetrics;
  displayScale: number;
  isSelected: boolean;
  isEditing: boolean;
  onSelect: (id: string) => void;
  onStartEdit: (id: string) => void;
  onFinishEdit: (id: string, text: string) => void;
  onUpdateLive: (id: string, patch: Partial<MarkAnnotation>) => void;
  onCommitChange: (id: string, patch: Partial<MarkAnnotation>) => void;
  onDelete: (id: string) => void;
  onConvertMark: (id: string, newType: MarkType) => void;
}

export const AnnotationItem: React.FC<AnnotationItemProps> = ({
  annotation,
  pageMetrics,
  displayScale,
  isSelected,
  isEditing,
  onSelect,
  onStartEdit,
  onFinishEdit,
  onUpdateLive,
  onCommitChange,
  onDelete,
  onConvertMark,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [draftText, setDraftText] = useState(annotation.text ?? '');
  const dragStateRef = useRef<{
    mode: 'move' | 'resize';
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    origFontSizeA4?: number;
    latestPatch: Partial<MarkAnnotation> | null;
  } | null>(null);

  useEffect(() => {
    setDraftText(annotation.text ?? '');
  }, [annotation.text, isEditing]);

  useEffect(() => {
    if (isEditing && textareaRef.current) {
      textareaRef.current.focus();
      const len = textareaRef.current.value.length;
      textareaRef.current.setSelectionRange(len, len);
    }
  }, [isEditing]);

  const leftPx = annotation.x * displayScale;
  const topPx = annotation.y * displayScale;
  const widthPx = annotation.width * displayScale;
  const heightPx = annotation.height * displayScale;

  // Hidden placeholder review ('None') is stored in PDF metadata for graded status
  // but draws nothing on the page itself.
  if (annotation.type === 'review' && annotation.reviewGrade === 'None') {
    return null;
  }

  const startPointerDrag = (
    e: React.PointerEvent,
    mode: 'move' | 'resize'
  ) => {
    if (isEditing) return;
    e.stopPropagation();
    e.preventDefault();
    onSelect(annotation.id);

    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);

    dragStateRef.current = {
      mode,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: annotation.x,
      origY: annotation.y,
      origW: annotation.width,
      origH: annotation.height,
      origFontSizeA4: annotation.fontSizeA4,
      latestPatch: null,
    };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const state = dragStateRef.current;
    if (!state) return;
    e.stopPropagation();

    const dxPdf = (e.clientX - state.startClientX) / displayScale;
    const dyPdf = (e.clientY - state.startClientY) / displayScale;

    if (state.mode === 'move') {
      const nextX = Math.max(
        0,
        Math.min(pageMetrics.width - state.origW, state.origX + dxPdf)
      );
      const nextY = Math.max(
        0,
        Math.min(pageMetrics.height - state.origH, state.origY + dyPdf)
      );
      const patch: Partial<MarkAnnotation> = { x: nextX, y: nextY };
      state.latestPatch = patch;
      onUpdateLive(annotation.id, patch);
    } else {
      const minSize = 14 * pageMetrics.a4Scale;
      if (
        annotation.type === 'tick' ||
        annotation.type === 'half-tick' ||
        annotation.type === 'cross'
      ) {
        const delta = Math.max(dxPdf, dyPdf);
        const nextSize = Math.max(
          minSize,
          Math.min(
            pageMetrics.width - state.origX,
            pageMetrics.height - state.origY,
            state.origW + delta
          )
        );
        const patch: Partial<MarkAnnotation> = {
          width: nextSize,
          height: nextSize,
        };
        state.latestPatch = patch;
        onUpdateLive(annotation.id, patch);
      } else if (annotation.type === 'review') {
        const ratio = Math.max(
          0.55,
          Math.min(2.5, (state.origW + dxPdf) / state.origW)
        );
        const nextW = Math.min(
          pageMetrics.width - state.origX,
          state.origW * ratio
        );
        const nextH = Math.min(
          pageMetrics.height - state.origY,
          state.origH * ratio
        );
        const nextFontA4 = Math.max(
          10,
          Math.min(48, Math.round((state.origFontSizeA4 ?? 20) * ratio))
        );
        const patch: Partial<MarkAnnotation> = {
          width: nextW,
          height: nextH,
          fontSizeA4: nextFontA4,
        };
        state.latestPatch = patch;
        onUpdateLive(annotation.id, patch);
      } else {
        // text box free resize
        const nextW = Math.max(
          50 * pageMetrics.a4Scale,
          Math.min(pageMetrics.width - state.origX, state.origW + dxPdf)
        );
        const nextH = Math.max(
          22 * pageMetrics.a4Scale,
          Math.min(pageMetrics.height - state.origY, state.origH + dyPdf)
        );
        const patch: Partial<MarkAnnotation> = { width: nextW, height: nextH };
        state.latestPatch = patch;
        onUpdateLive(annotation.id, patch);
      }
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const state = dragStateRef.current;
    if (!state) return;
    e.stopPropagation();
    const target = e.currentTarget as HTMLElement;
    if (target.hasPointerCapture(e.pointerId)) {
      target.releasePointerCapture(e.pointerId);
    }
    if (state.latestPatch) {
      onCommitChange(annotation.id, state.latestPatch);
    }
    dragStateRef.current = null;
  };

  const fontSizePx =
    (annotation.fontSizeA4 ?? (annotation.type === 'review' ? 20 : 14)) *
    pageMetrics.a4Scale *
    displayScale;

  const isMark =
    annotation.type === 'tick' ||
    annotation.type === 'half-tick' ||
    annotation.type === 'cross';

  const handleTextareaChange = (val: string) => {
    setDraftText(val);
    // Auto-grow annotation height if text overflows
    if (textareaRef.current) {
      const scrollH = textareaRef.current.scrollHeight;
      const neededPdfH = (scrollH + 8) / displayScale;
      if (neededPdfH > annotation.height) {
        onUpdateLive(annotation.id, {
          height: Math.min(pageMetrics.height - annotation.y, neededPdfH),
        });
      }
    }
  };

  return (
    <div
      className={`ann-item ${isSelected ? 'selected' : ''} ${
        isEditing ? 'editing' : ''
      }`}
      style={{
        left: `${leftPx}px`,
        top: `${topPx}px`,
        width: `${widthPx}px`,
        height: `${heightPx}px`,
      }}
      onPointerDown={(e) => startPointerDrag(e, 'move')}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(annotation.id);
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (annotation.type === 'text') {
          onStartEdit(annotation.id);
        }
      }}
    >
      {/* Floating quick action bar when selected */}
      {isSelected && !isEditing && (
        <div
          className="ann-floating-bar"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          {isMark && (
            <>
              <button
                type="button"
                className={annotation.type === 'tick' ? 'active' : ''}
                title="Convert to Tick (T)"
                onClick={() => onConvertMark(annotation.id, 'tick')}
              >
                ✓
              </button>
              <button
                type="button"
                className={annotation.type === 'half-tick' ? 'active' : ''}
                title="Convert to Half-tick (H)"
                onClick={() => onConvertMark(annotation.id, 'half-tick')}
              >
                ✓̸
              </button>
              <button
                type="button"
                className={annotation.type === 'cross' ? 'active' : ''}
                title="Convert to Cross (X)"
                onClick={() => onConvertMark(annotation.id, 'cross')}
              >
                ✗
              </button>
            </>
          )}
          {annotation.type === 'text' && (
            <button
              type="button"
              title="Edit text (Enter)"
              onClick={() => onStartEdit(annotation.id)}
            >
              Edit
            </button>
          )}
          <button
            type="button"
            className="danger"
            title="Delete (Backspace)"
            onClick={() => onDelete(annotation.id)}
          >
            ×
          </button>
        </div>
      )}

      {/* Visual body */}
      {annotation.type === 'tick' && (
        <svg
          className="ann-svg"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
        >
          <path
            d="M 12 52 L 38 82 L 88 16"
            fill="none"
            stroke={annotation.color}
            strokeWidth="13"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}

      {annotation.type === 'half-tick' && (
        <svg
          className="ann-svg"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
        >
          <path
            d="M 12 52 L 38 82 L 88 16"
            fill="none"
            stroke={annotation.color}
            strokeWidth="12.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <line
            x1="47"
            y1="32"
            x2="82"
            y2="64"
            stroke={annotation.color}
            strokeWidth="12.5"
            strokeLinecap="round"
          />
        </svg>
      )}

      {annotation.type === 'cross' && (
        <svg
          className="ann-svg"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
        >
          <line
            x1="18"
            y1="18"
            x2="82"
            y2="82"
            stroke={annotation.color}
            strokeWidth="13"
            strokeLinecap="round"
          />
          <line
            x1="18"
            y1="82"
            x2="82"
            y2="18"
            stroke={annotation.color}
            strokeWidth="13"
            strokeLinecap="round"
          />
        </svg>
      )}

      {annotation.type === 'text' && (
        <div
          className="ann-text-box"
          style={{
            borderColor: `${annotation.color}55`,
            borderLeftColor: annotation.color,
            color: annotation.color,
            fontSize: `${fontSizePx}px`,
            lineHeight: 1.28,
            padding: `${4 * pageMetrics.a4Scale * displayScale}px ${
              5 * pageMetrics.a4Scale * displayScale
            }px`,
          }}
        >
          {isEditing ? (
            <textarea
              ref={textareaRef}
              className="ann-textarea"
              spellCheck={true}
              value={draftText}
              style={{
                color: annotation.color,
                fontSize: `${fontSizePx}px`,
                lineHeight: 1.28,
              }}
              placeholder="Type comment… ($x^2$ math supported, ⌘Enter)"
              onChange={(e) => handleTextareaChange(e.target.value)}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              onContextMenu={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Escape') {
                  e.preventDefault();
                  onFinishEdit(annotation.id, draftText);
                } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  onFinishEdit(annotation.id, draftText);
                }
              }}
              onBlur={() => onFinishEdit(annotation.id, draftText)}
            />
          ) : (
            <div className="ann-text-content">
              {annotation.text ? (
                <MathText text={annotation.text} />
              ) : (
                <span className="ann-text-placeholder">Double-click to edit</span>
              )}
            </div>
          )}
        </div>
      )}

      {annotation.type === 'review' && (
        <div
          className="ann-review-badge"
          style={{
            borderColor: annotation.color,
            color: annotation.color,
            backgroundColor: `${annotation.color}14`,
            fontSize: `${fontSizePx}px`,
            borderWidth: `${Math.max(
              1.5,
              2 * pageMetrics.a4Scale * displayScale
            )}px`,
          }}
        >
          {annotation.reviewGrade}
        </div>
      )}

      {/* Resize handle */}
      {isSelected && !isEditing && (
        <div
          className="ann-resize-handle"
          title="Drag to resize"
          onPointerDown={(e) => startPointerDrag(e, 'resize')}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
        />
      )}
    </div>
  );
};
