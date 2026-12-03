import React, { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import {
  A4_SHORT_SIDE_PT,
  MarkAnnotation,
  MarkType,
  PageMetrics,
  PinPosition,
} from '../types/annotations';
import { AnnotationItem } from './AnnotationItem';

/** Base visual width in CSS pixels for an A4 portrait page at 100% zoom */
export const BASE_A4_DISPLAY_WIDTH_PX = 820;

interface PdfPageViewProps {
  pdfDoc: PDFDocumentProxy;
  pageMetrics: PageMetrics;
  zoom: number;
  annotations: MarkAnnotation[];
  pin: PinPosition | null;
  selectedId: string | null;
  editingId: string | null;
  onSetPin: (pageIndex: number, x: number, y: number) => void;
  onHoverPage: (pageIndex: number, x: number, y: number) => void;
  onSelectAnnotation: (id: string | null) => void;
  onStartEdit: (id: string) => void;
  onFinishEdit: (id: string, text: string) => void;
  onUpdateLive: (id: string, patch: Partial<MarkAnnotation>) => void;
  onCommitChange: (id: string, patch: Partial<MarkAnnotation>) => void;
  onDeleteAnnotation: (id: string) => void;
  onConvertMark: (id: string, newType: MarkType) => void;
}

export const PdfPageView: React.FC<PdfPageViewProps> = ({
  pdfDoc,
  pageMetrics,
  zoom,
  annotations,
  pin,
  selectedId,
  editingId,
  onSetPin,
  onHoverPage,
  onSelectAnnotation,
  onStartEdit,
  onFinishEdit,
  onUpdateLive,
  onCommitChange,
  onDeleteAnnotation,
  onConvertMark,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hasRenderedRef = useRef(false);
  const [isVisible, setIsVisible] = useState(pageMetrics.pageIndex < 3);

  // Normalize display scale so any A4 page (regardless of DPI/resolution) renders
  // at identical physical A4 proportions on screen.
  const displayScale =
    (BASE_A4_DISPLAY_WIDTH_PX / A4_SHORT_SIDE_PT / pageMetrics.a4Scale) * zoom;

  const displayWidthPx = Math.round(pageMetrics.width * displayScale);
  const displayHeightPx = Math.round(pageMetrics.height * displayScale);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setIsVisible(true);
        }
      },
      { rootMargin: '700px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!isVisible) return;
    let cancelled = false;
    let renderTask: RenderTask | null = null;
    let debounceTimer: number | null = null;

    const renderPage = async () => {
      try {
        const page = await pdfDoc.getPage(pageMetrics.pageIndex + 1);
        if (cancelled) return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
        const viewport = page.getViewport({ scale: displayScale * dpr });

        const targetWidth = Math.max(1, Math.floor(viewport.width));
        const targetHeight = Math.max(1, Math.floor(viewport.height));

        // Render onto an offscreen canvas and swap atomically so the visible
        // canvas never flashes blank white while zooming.
        const offscreen = document.createElement('canvas');
        offscreen.width = targetWidth;
        offscreen.height = targetHeight;
        const offCtx = offscreen.getContext('2d');
        if (!offCtx) return;

        renderTask = page.render({
          canvasContext: offCtx,
          viewport,
        });
        await renderTask.promise;
        if (cancelled) return;

        canvas.width = targetWidth;
        canvas.height = targetHeight;
        ctx.drawImage(offscreen, 0, 0);
        hasRenderedRef.current = true;
      } catch (err: unknown) {
        if (
          err &&
          typeof err === 'object' &&
          'name' in err &&
          (err as { name: string }).name === 'RenderingCancelledException'
        ) {
          return;
        }
        console.error('Failed to render PDF page', pageMetrics.pageIndex, err);
      }
    };

    if (hasRenderedRef.current) {
      // While zooming, CSS scales the existing bitmap smoothly at 60fps;
      // re-render sharp pixels once the pinch/zoom briefly settles.
      debounceTimer = window.setTimeout(renderPage, 80);
    } else {
      renderPage();
    }

    return () => {
      cancelled = true;
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, [
    pdfDoc,
    pageMetrics.pageIndex,
    displayScale,
    isVisible,
  ]);

  const toPdfCoords = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const xPx = e.clientX - rect.left;
    const yPx = e.clientY - rect.top;
    return {
      x: Math.max(0, Math.min(pageMetrics.width, xPx / displayScale)),
      y: Math.max(0, Math.min(pageMetrics.height, yPx / displayScale)),
    };
  };

  const isPinOnThisPage = pin && pin.pageIndex === pageMetrics.pageIndex;

  return (
    <div className="pdf-page-wrapper" ref={containerRef}>
      <div
        className="pdf-page-surface"
        data-page-index={pageMetrics.pageIndex}
        style={{
          width: `${displayWidthPx}px`,
          height: `${displayHeightPx}px`,
        }}
        onClick={(e) => {
          const { x, y } = toPdfCoords(e);
          onSelectAnnotation(null);
          onSetPin(pageMetrics.pageIndex, x, y);
        }}
        onMouseMove={(e) => {
          const { x, y } = toPdfCoords(e);
          onHoverPage(pageMetrics.pageIndex, x, y);
        }}
      >
        <canvas
          ref={canvasRef}
          className="pdf-page-canvas"
          style={{
            width: `${displayWidthPx}px`,
            height: `${displayHeightPx}px`,
          }}
        />

        {/* Active clicked position crosshair pin */}
        {isPinOnThisPage && (
          <div
            className="target-pin"
            style={{
              left: `${pin.x * displayScale}px`,
              top: `${pin.y * displayScale}px`,
            }}
            title="Clicked position — press T (Tick), H (Half-tick), X (Cross), or C (Comment)"
          >
            <span className="target-pin-ring" />
            <span className="target-pin-dot" />
          </div>
        )}

        {/* Interactive annotation overlay */}
        <div className="pdf-annotation-layer">
          {annotations.map((ann) => (
            <AnnotationItem
              key={ann.id}
              annotation={ann}
              pageMetrics={pageMetrics}
              displayScale={displayScale}
              isSelected={selectedId === ann.id}
              isEditing={editingId === ann.id}
              onSelect={onSelectAnnotation}
              onStartEdit={onStartEdit}
              onFinishEdit={onFinishEdit}
              onUpdateLive={onUpdateLive}
              onCommitChange={onCommitChange}
              onDelete={onDeleteAnnotation}
              onConvertMark={onConvertMark}
            />
          ))}
        </div>
      </div>

      <div className="pdf-page-footer">
        Page {pageMetrics.pageIndex + 1}
        {Math.abs(pageMetrics.a4Scale - 1) > 0.08 && (
          <span className="pdf-page-scale-badge">
            {Math.round(pageMetrics.width)}×{Math.round(pageMetrics.height)} pt
            (A4×{pageMetrics.a4Scale.toFixed(2)})
          </span>
        )}
      </div>
    </div>
  );
};
