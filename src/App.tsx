import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  A4_SHORT_SIDE_PT,
  FolderPdfEntry,
  MarkAnnotation,
  MarkType,
  PageMetrics,
  PinPosition,
  REVIEW_GRADES,
  ReviewGrade,
  createAnnotationId,
} from './types/annotations';
import {
  loadPdfAndAnnotations,
  readReviewGradeFromPdfBytes,
  saveAnnotationsToPdf,
} from './lib/pdfCodec';
import {
  BASE_A4_DISPLAY_WIDTH_PX,
  PdfPageView,
} from './components/PdfPageView';
import { Toolbar } from './components/Toolbar';
import { Sidebar } from './components/Sidebar';
import { MoodleHubModal, MoodleHubTab } from './components/MoodleHubModal';
import { SettingsModal, SettingsTab } from './components/SettingsModal';
import { StudentGradePanel } from './components/StudentGradePanel';
import type {
  MoodleAssignment,
  MoodleCourse,
  MoodleGroup,
  MoodleStudentGradeInfo,
  UpdateCheckResult,
} from './types/electron';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const DEFAULT_MARK_SIZE_A4 = 30; // pt on A4
const DEFAULT_COMMENT_WIDTH_A4 = 180; // pt on A4
const DEFAULT_COMMENT_FONT_A4 = 14; // pt on A4
const DEFAULT_REVIEW_FONT_A4 = 20; // pt on A4
const MAX_HISTORY = 80;

function estimateReviewBox(
  grade: ReviewGrade,
  fontSizeA4: number,
  a4Scale: number
): { width: number; height: number } {
  const fontPt = fontSizeA4 * a4Scale;
  const approxTextWidth = grade.length * fontPt * 0.62;
  const padX = 20 * a4Scale;
  const padY = 12 * a4Scale;
  return {
    width: Math.max(95 * a4Scale, approxTextWidth + padX * 2),
    height: fontPt * 1.25 + padY * 2,
  };
}

const PDF_SIZES_STORAGE_KEY = 'markpdf-pdf-sizes-v1';
const UNUPLOADED_STORAGE_KEY = 'markpdf-unuploaded-v1';

function loadUnuploadedFiles(): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(UNUPLOADED_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

function persistUnuploadedFiles(map: Record<string, boolean>): void {
  try {
    window.localStorage.setItem(UNUPLOADED_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

interface PerPdfSizePref {
  markSizeA4?: number;
  fontSizeA4?: number;
  zoom?: number;
  scrollTop?: number;
  scrollLeft?: number;
}

function loadPerPdfSizePref(filePath: string | null): PerPdfSizePref | null {
  if (!filePath) return null;
  try {
    const raw = window.localStorage.getItem(PDF_SIZES_STORAGE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, PerPdfSizePref>;
    return map[filePath] ?? null;
  } catch {
    return null;
  }
}

function savePerPdfSizePref(
  filePath: string | null,
  patch: PerPdfSizePref
): void {
  if (!filePath) return;
  try {
    const raw = window.localStorage.getItem(PDF_SIZES_STORAGE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, PerPdfSizePref>) : {};
    map[filePath] = { ...map[filePath], ...patch };
    // Keep storage bounded to last 500 PDFs
    const keys = Object.keys(map);
    if (keys.length > 500) {
      for (const k of keys.slice(0, keys.length - 500)) {
        delete map[k];
      }
    }
    window.localStorage.setItem(PDF_SIZES_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export const App: React.FC = () => {
  const [filePath, setFilePath] = useState<string | null>(null);
  const [folderPath, setFolderPath] = useState<string | null>(null);
  const [folderFiles, setFolderFiles] = useState<FolderPdfEntry[]>([]);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [gradePanelOpen, setGradePanelOpen] = useState(false);
  const [moodleHubOpen, setMoodleHubOpen] = useState(false);
  const [moodleHubTab, setMoodleHubTab] = useState<MoodleHubTab>('pull');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('general');
  const [availableUpdate, setAvailableUpdate] = useState<UpdateCheckResult | null>(null);

  // Shared Moodle state (loaded once, reused across PDF switches)
  const [moodleConfigured, setMoodleConfigured] = useState(false);
  const [markingRootDir, setMarkingRootDir] = useState('');
  const [moodleUserId, setMoodleUserId] = useState(0);
  const [moodleCourses, setMoodleCourses] = useState<MoodleCourse[]>([]);
  const [moodleCourseId, setMoodleCourseId] = useState(0);
  const [moodleAssignments, setMoodleAssignments] = useState<MoodleAssignment[]>(
    []
  );
  const [moodleAssignmentId, setMoodleAssignmentId] = useState(0);
  const [moodleGroups, setMoodleGroups] = useState<MoodleGroup[]>([]);
  const [moodleGroupId, setMoodleGroupId] = useState(0);
  const [moodleStudents, setMoodleStudents] = useState<MoodleStudentGradeInfo[]>(
    []
  );
  const [loadingMoodleCourses, setLoadingMoodleCourses] = useState(false);
  const [loadingMoodleStudents, setLoadingMoodleStudents] = useState(false);
  const defaultAssignIdRef = useRef<number | undefined>(undefined);
  const [fileReviewGrades, setFileReviewGrades] = useState<
    Record<string, ReviewGrade | null>
  >({});
  const [unuploadedFiles, setUnuploadedFiles] = useState<
    Record<string, boolean>
  >(() => loadUnuploadedFiles());
  const [isScanningGrades, setIsScanningGrades] = useState(false);

  const markFileUnuploaded = useCallback((targetPath: string) => {
    setUnuploadedFiles((prev) => {
      if (prev[targetPath]) return prev;
      const next = { ...prev, [targetPath]: true };
      persistUnuploadedFiles(next);
      return next;
    });
  }, []);

  const clearFilesUploaded = useCallback((paths: string[]) => {
    if (paths.length === 0) return;
    setUnuploadedFiles((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const p of paths) {
        if (next[p]) {
          delete next[p];
          changed = true;
        }
      }
      if (!changed) return prev;
      persistUnuploadedFiles(next);
      return next;
    });
  }, []);

  const originalBytesRef = useRef<Uint8Array | null>(null);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [isLoadingPdf, setIsLoadingPdf] = useState(false);
  const loadSeqRef = useRef(0);
  const [pageMetrics, setPageMetrics] = useState<PageMetrics[]>([]);

  const [annotations, setAnnotations] = useState<MarkAnnotation[]>([]);
  const [undoStack, setUndoStack] = useState<MarkAnnotation[][]>([]);
  const [redoStack, setRedoStack] = useState<MarkAnnotation[][]>([]);
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pin, setPin] = useState<PinPosition | null>(null);
  const hoverPosRef = useRef<PinPosition | null>(null);

  const [activeColor, setActiveColor] = useState('#dc2626');
  const [docMarkSizeA4, setDocMarkSizeA4] = useState(DEFAULT_MARK_SIZE_A4);
  const [defaultFontSizeA4, setDefaultFontSizeA4] = useState(
    DEFAULT_COMMENT_FONT_A4
  );
  const [zoom, setZoom] = useState(1);
  const [themeMode, setThemeMode] = useState<'system' | 'light' | 'dark'>(() => {
    const saved = window.localStorage.getItem('markpdf-theme');
    if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
    return 'system';
  });
  const [systemDark, setSystemDark] = useState<boolean>(() =>
    window.matchMedia('(prefers-color-scheme: dark)').matches
  );
  const [toast, setToast] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [spaceHeld, setSpaceHeld] = useState(false);

  const toastTimerRef = useRef<number | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const pendingZoomAnchorRef = useRef<{
    pageIndex: string;
    u: number;
    v: number;
    clientX: number;
    clientY: number;
  } | null>(null);
  const panStateRef = useRef<{
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
  } | null>(null);
  const annotationsRef = useRef<MarkAnnotation[]>(annotations);
  annotationsRef.current = annotations;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 2000);
  }, []);

  const resolvedTheme: 'light' | 'dark' =
    themeMode === 'system' ? (systemDark ? 'dark' : 'light') : themeMode;

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
    window.localStorage.setItem('markpdf-theme', themeMode);
    window.markpdf?.setThemeSource(themeMode);
  }, [resolvedTheme, themeMode]);

  const handleCycleTheme = useCallback(() => {
    setThemeMode((curr) => {
      if (curr === 'system') return systemDark ? 'light' : 'dark';
      if (curr === 'dark') return 'light';
      return 'system';
    });
  }, [systemDark]);

  const fileName = useMemo(() => {
    if (!filePath) return null;
    const parts = filePath.split(/[/\\]/);
    return parts[parts.length - 1] || filePath;
  }, [filePath]);

  const loadMoodleContext = useCallback(async () => {
    if (!window.markpdf?.moodle) return;
    const cfg = await window.markpdf.moodle.loadConfig();
    const configured = Boolean(cfg.baseUrl && cfg.mobileToken);
    setMoodleConfigured(configured);
    if (cfg.markingRootDir) {
      setMarkingRootDir(cfg.markingRootDir);
    }
    defaultAssignIdRef.current = cfg.defaultAssignmentId;
    if (!configured) return;

    setLoadingMoodleCourses(true);
    try {
      const res = await window.markpdf.moodle.listCourses();
      setMoodleUserId(res.userid);
      setMoodleCourses(res.courses);
      if (res.courses.length > 0) {
        setSidebarOpen(true);
        const match =
          cfg.defaultCourseId &&
          res.courses.find((c) => c.id === cfg.defaultCourseId);
        setMoodleCourseId(match ? match.id : res.courses[0].id);
      }
    } catch {
      // ignore initial background failure; Setup tab shows details
    } finally {
      setLoadingMoodleCourses(false);
    }
  }, []);

  useEffect(() => {
    loadMoodleContext();
  }, [loadMoodleContext]);

  // Automatic background update check on startup (if enabled in Settings)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!window.markpdf?.checkForUpdates || !window.markpdf?.moodle) return;
      try {
        const cfg = await window.markpdf.moodle.loadConfig();
        if (cancelled || cfg.autoCheckUpdates === false) return;
        const res = await window.markpdf.checkForUpdates();
        if (!cancelled && res.available) {
          setAvailableUpdate(res);
          showToast(
            `Update v${res.version} available — open Settings → Updates to install`
          );
        }
      } catch {
        // Silent failure on startup (e.g. offline)
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [showToast]);

  useEffect(() => {
    if (!moodleCourseId || !window.markpdf?.moodle) return;
    window.markpdf.moodle.saveConfig({ defaultCourseId: moodleCourseId });

    (async () => {
      const [assignsRes, groupsRes] = await Promise.allSettled([
        window.markpdf!.moodle.listAssignments(moodleCourseId),
        window.markpdf!.moodle.listCourseGroups(moodleCourseId),
      ]);

      setMoodleGroups(groupsRes.status === 'fulfilled' ? groupsRes.value : []);
      setMoodleGroupId(0);

      if (assignsRes.status === 'fulfilled') {
        const list = assignsRes.value;
        setMoodleAssignments(list);
        if (list.length > 0) {
          const pref =
            defaultAssignIdRef.current &&
            list.find((a) => a.id === defaultAssignIdRef.current);
          setMoodleAssignmentId(pref ? pref.id : list[0].id);
        } else {
          setMoodleAssignmentId(0);
          setMoodleStudents([]);
        }
      }
    })();
  }, [moodleCourseId]);

  useEffect(() => {
    if (!moodleCourseId || !moodleAssignmentId || !window.markpdf?.moodle) {
      return;
    }
    defaultAssignIdRef.current = moodleAssignmentId;
    window.markpdf.moodle.saveConfig({
      defaultAssignmentId: moodleAssignmentId,
    });
    setLoadingMoodleStudents(true);
    (async () => {
      try {
        const list = await window.markpdf!.moodle.getAssignmentStudents(
          moodleCourseId,
          moodleAssignmentId
        );
        setMoodleStudents(list);
      } catch {
        setMoodleStudents([]);
      } finally {
        setLoadingMoodleStudents(false);
      }
    })();
  }, [moodleCourseId, moodleAssignmentId]);

  useEffect(() => {
    const title = fileName
      ? `${fileName}${isDirty ? ' — Edited' : ''} — Better Moodle Marking`
      : 'Better Moodle Marking';
    document.title = title;
    window.markpdf?.setWindowTitle(title);
  }, [fileName, isDirty]);

  const activeReviewAnnotation = useMemo(
    () => annotations.find((a) => a.type === 'review') ?? null,
    [annotations]
  );

  // Keep sidebar grade status in sync with undo/redo/delete on the open file
  useEffect(() => {
    if (!filePath) return;
    const cur = activeReviewAnnotation?.reviewGrade ?? null;
    setFileReviewGrades((prev) =>
      prev[filePath] === cur ? prev : { ...prev, [filePath]: cur }
    );
  }, [activeReviewAnnotation, filePath]);

  const selectedAnnotation = useMemo(
    () => annotations.find((a) => a.id === selectedId) ?? null,
    [annotations, selectedId]
  );

  // Displayed font size in toolbar reflects selected text/review annotation if any
  const toolbarFontSizeA4 =
    selectedAnnotation &&
    (selectedAnnotation.type === 'text' || selectedAnnotation.type === 'review') &&
    selectedAnnotation.fontSizeA4
      ? selectedAnnotation.fontSizeA4
      : defaultFontSizeA4;

  const commitAnnotations = useCallback(
    (updater: (prev: MarkAnnotation[]) => MarkAnnotation[]) => {
      setAnnotations((prev) => {
        const next = updater(prev);
        setUndoStack((stack) => [...stack.slice(-(MAX_HISTORY - 1)), prev]);
        setRedoStack([]);
        setIsDirty(true);
        return next;
      });
    },
    []
  );

  const handleUndo = useCallback(() => {
    setUndoStack((stack) => {
      if (stack.length === 0) return stack;
      const previous = stack[stack.length - 1];
      setRedoStack((r) => [...r, annotationsRef.current]);
      setAnnotations(previous);
      setIsDirty(true);
      setEditingId(null);
      return stack.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setRedoStack((stack) => {
      if (stack.length === 0) return stack;
      const next = stack[stack.length - 1];
      setUndoStack((u) => [...u, annotationsRef.current]);
      setAnnotations(next);
      setIsDirty(true);
      setEditingId(null);
      return stack.slice(0, -1);
    });
  }, []);

  const computeFitWidthZoom = useCallback((metrics: PageMetrics[]): number | null => {
    const el = scrollContainerRef.current;
    if (!el || metrics.length === 0) return null;
    const maxBaseWidthPx = Math.max(
      ...metrics.map(
        (m) =>
          m.width * (BASE_A4_DISPLAY_WIDTH_PX / A4_SHORT_SIDE_PT / m.a4Scale)
      )
    );
    if (maxBaseWidthPx <= 0) return null;
    const availableWidth = Math.max(320, el.clientWidth - 48);
    return Math.max(
      0.4,
      Math.min(2.5, Number((availableWidth / maxBaseWidthPx).toFixed(3)))
    );
  }, []);

  const handleFitWidth = useCallback(() => {
    const fitZoom = computeFitWidthZoom(pageMetrics);
    if (fitZoom !== null) {
      setZoom(fitZoom);
      savePerPdfSizePref(filePathRef.current, { zoom: fitZoom, scrollLeft: 0 });
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollLeft = 0;
      }
    }
  }, [computeFitWidthZoom, pageMetrics]);

  const openPdfFromBytes = useCallback(
    async (bytes: Uint8Array, pathLabel: string | null) => {
      const seq = ++loadSeqRef.current;
      setIsLoadingPdf(true);
      try {
        const { annotations: loadedAnns, cleanDisplayBytes, pageMetrics: metrics } =
          await loadPdfAndAnnotations(bytes);
        if (seq !== loadSeqRef.current) return;

        // pdf.js transfers this buffer to the worker. Copy so a view into a
        // larger ArrayBuffer (pdf-lib's save() result) is not read from offset 0.
        const loadingTask = pdfjsLib.getDocument({
          data: new Uint8Array(cleanDisplayBytes),
        });
        const doc = await loadingTask.promise;
        if (seq !== loadSeqRef.current) {
          doc.destroy().catch(() => {});
          return;
        }

        originalBytesRef.current = new Uint8Array(bytes);

        setPdfDoc((prev) => {
          if (prev && prev !== doc) {
            // Destroy previous pdf.js doc after React swaps to the new one
            window.setTimeout(() => prev.destroy().catch(() => {}), 0);
          }
          return doc;
        });
        setPageMetrics(metrics);
        setAnnotations(loadedAnns);
        setUndoStack([]);
        setRedoStack([]);
        setSelectedId(null);
        setEditingId(null);
        setPin(null);
        hoverPosRef.current = null;
        setFilePath(pathLabel);
        setIsDirty(false);

        // Restore per-PDF mark & font sizes (or inherit from existing marks in this PDF, else default)
        const savedPref = loadPerPdfSizePref(pathLabel);
        let nextMarkA4 = savedPref?.markSizeA4;
        if (nextMarkA4 === undefined) {
          const lastMark = [...loadedAnns]
            .reverse()
            .find(
              (a) =>
                a.type === 'tick' ||
                a.type === 'half-tick' ||
                a.type === 'cross'
            );
          if (lastMark && metrics[lastMark.pageIndex]?.a4Scale) {
            nextMarkA4 = Math.max(
              12,
              Math.min(
                200,
                Math.round(lastMark.width / metrics[lastMark.pageIndex].a4Scale)
              )
            );
          }
        }
        setDocMarkSizeA4(nextMarkA4 ?? DEFAULT_MARK_SIZE_A4);
        setDefaultFontSizeA4(savedPref?.fontSizeA4 ?? DEFAULT_COMMENT_FONT_A4);

        if (moodleConfigured) {
          setGradePanelOpen(true);
        }

        if (pathLabel) {
          const loadedReview =
            loadedAnns.find((a) => a.type === 'review')?.reviewGrade ?? null;
          setFileReviewGrades((prev) =>
            prev[pathLabel] === loadedReview
              ? prev
              : { ...prev, [pathLabel]: loadedReview }
          );
        }

        // Restore saved zoom & scroll position if opened before; else default to fit-width at top
        if (savedPref?.zoom !== undefined) {
          setZoom(savedPref.zoom);
        } else if (metrics.length > 0) {
          const applyFitWidth = () => {
            const fitZoom = computeFitWidthZoom(metrics);
            if (fitZoom !== null) setZoom(fitZoom);
          };
          applyFitWidth();
          window.requestAnimationFrame(applyFitWidth);
        }

        const targetScrollTop = savedPref?.scrollTop ?? 0;
        const targetScrollLeft = savedPref?.scrollLeft ?? 0;
        const restoreScroll = () => {
          if (scrollContainerRef.current) {
            scrollContainerRef.current.scrollTop = targetScrollTop;
            scrollContainerRef.current.scrollLeft = targetScrollLeft;
          }
        };
        restoreScroll();
        window.requestAnimationFrame(() => {
          restoreScroll();
          window.requestAnimationFrame(restoreScroll);
        });

        if (loadedAnns.length > 0) {
          showToast(
            `Loaded ${loadedAnns.length} editable mark${loadedAnns.length === 1 ? '' : 's'}`
          );
        }
      } catch (err) {
        if (seq === loadSeqRef.current) {
          console.error('Failed to open PDF:', pathLabel, err);
          const name = pathLabel?.split(/[/\\]/).pop();
          showToast(name ? `Failed to open ${name}` : 'Failed to open PDF');
        }
      } finally {
        if (seq === loadSeqRef.current) {
          setIsLoadingPdf(false);
        }
      }
    },
    [computeFitWidthZoom, moodleConfigured, showToast]
  );

  const openPdfPath = useCallback(
    async (targetPath: string, force = false) => {
      if (!window.markpdf) return;
      // Save current scroll position & zoom before switching away
      if (filePath && filePath !== targetPath && scrollContainerRef.current) {
        savePerPdfSizePref(filePath, {
          zoom,
          scrollTop: scrollContainerRef.current.scrollTop,
          scrollLeft: scrollContainerRef.current.scrollLeft,
        });
      }
      setIsLoadingPdf(true);
      if (
        !force &&
        isDirty &&
        filePath &&
        filePath !== targetPath &&
        originalBytesRef.current
      ) {
        // Flush any pending autosave cleanly before switching PDFs
        try {
          const outBytes = await saveAnnotationsToPdf(
            originalBytesRef.current,
            annotationsRef.current
          );
          await window.markpdf.writeFile(filePath, outBytes);
          markFileUnuploaded(filePath);
          const savedReview =
            annotationsRef.current.find((a) => a.type === 'review')
              ?.reviewGrade ?? null;
          setFileReviewGrades((prev) => ({
            ...prev,
            [filePath]: savedReview,
          }));
          setIsDirty(false);
        } catch (err) {
          console.error('Failed to autosave before switching:', err);
        }
      }

      try {
        const raw = await window.markpdf.readFile(targetPath);
        const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
        await openPdfFromBytes(bytes, targetPath);
      } catch (err) {
        console.error('Failed to read PDF:', targetPath, err);
        const name = targetPath.split(/[/\\]/).pop();
        showToast(name ? `Failed to open ${name}` : 'Failed to open PDF');
        setIsLoadingPdf(false);
      }
    },
    [filePath, isDirty, markFileUnuploaded, openPdfFromBytes, showToast, zoom]
  );

  const handleOpenFileDialog = useCallback(async () => {
    if (!window.markpdf) return;
    const chosen = await window.markpdf.openFileDialog();
    if (chosen) {
      await openPdfPath(chosen);
    }
  }, [openPdfPath]);

  const scanFolderReviewGrades = useCallback(async (files: FolderPdfEntry[]) => {
    if (!window.markpdf) return;
    setIsScanningGrades(true);
    const nextMap: Record<string, ReviewGrade | null> = {};
    // Scan in small batches so the UI stays responsive
    const batchSize = 6;
    for (let i = 0; i < files.length; i += batchSize) {
      const batch = files.slice(i, i + batchSize);
      await Promise.all(
        batch.map(async (f) => {
          try {
            const raw = await window.markpdf!.readFile(f.path);
            const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
            nextMap[f.path] = await readReviewGradeFromPdfBytes(bytes);
          } catch {
            nextMap[f.path] = null;
          }
        })
      );
      setFileReviewGrades((prev) => ({ ...prev, ...nextMap }));
    }
    setIsScanningGrades(false);
  }, []);

  const handleOpenFolderPath = useCallback(
    async (targetFolderPath: string, pulledGroupId?: number) => {
      if (!window.markpdf) return;
      if (pulledGroupId !== undefined) {
        setMoodleGroupId(pulledGroupId);
      }
      const res = await window.markpdf.scanFolder(targetFolderPath);
      setFolderPath(res.folderPath);
      setFolderFiles(res.files);
      setFileReviewGrades({});
      setSidebarOpen(true);
      if (res.files.length > 0) {
        scanFolderReviewGrades(res.files);
        await openPdfPath(res.files[0].path);
      } else {
        showToast('No PDF files found in folder');
      }
    },
    [openPdfPath, scanFolderReviewGrades, showToast]
  );

  // Sync sidebar folder automatically ONLY when Course / Assignment / Group / Root changes
  const filePathRef = useRef<string | null>(null);
  filePathRef.current = filePath;
  const openPdfPathRef = useRef(openPdfPath);
  openPdfPathRef.current = openPdfPath;

  useEffect(() => {
    if (
      !window.markpdf?.moodle ||
      !markingRootDir ||
      !moodleCourseId ||
      !moodleAssignmentId
    ) {
      return;
    }
    const course = moodleCourses.find((c) => c.id === moodleCourseId);
    const assignment = moodleAssignments.find((a) => a.id === moodleAssignmentId);
    if (!course || !assignment) return;

    const group = moodleGroupId
      ? moodleGroups.find((g) => g.id === moodleGroupId)
      : undefined;

    let cancelled = false;
    (async () => {
      const targetPath =
        await window.markpdf!.moodle.getSubmissionFolderPath({
          rootDir: markingRootDir,
          courseShortname: course.shortname,
          assignmentName: assignment.name,
          groupName: group?.name,
        });
      if (cancelled) return;
      const res = await window.markpdf!.scanFolder(targetPath);
      if (cancelled) return;
      setFolderPath(res.folderPath);
      setFolderFiles(res.files);
      setFileReviewGrades({});
      if (res.files.length > 0) {
        scanFolderReviewGrades(res.files);
        const cur = filePathRef.current;
        if (!cur || !res.files.some((f) => f.path === cur)) {
          await openPdfPathRef.current(res.files[0].path);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    markingRootDir,
    moodleCourseId,
    moodleAssignmentId,
    moodleGroupId,
    moodleCourses,
    moodleAssignments,
    moodleGroups,
    scanFolderReviewGrades,
  ]);

  const handleOpenFolderDialog = useCallback(async () => {
    if (!window.markpdf?.moodle) return;
    const chosen = await window.markpdf.moodle.chooseFolder();
    if (!chosen) return;
    await window.markpdf.moodle.saveConfig({ markingRootDir: chosen });
    setMarkingRootDir(chosen);
    showToast(`Marking folder set to ${chosen.split('/').pop() || chosen}`);
    // If Moodle isn't configured yet, scan the chosen folder directly
    if (!moodleConfigured) {
      const res = await window.markpdf.scanFolder(chosen);
      setFolderPath(res.folderPath);
      setFolderFiles(res.files);
      setFileReviewGrades({});
      setSidebarOpen(true);
      if (res.files.length > 0) {
        scanFolderReviewGrades(res.files);
        await openPdfPath(res.files[0].path);
      }
    }
  }, [moodleConfigured, openPdfPath, scanFolderReviewGrades, showToast]);

  const isSavingRef = useRef(false);

  const handleSave = useCallback(
    async (silent = false): Promise<boolean> => {
      const targetFile = filePathRef.current;
      if (!originalBytesRef.current || !targetFile || !window.markpdf) {
        return false;
      }
      if (isSavingRef.current) return false;
      isSavingRef.current = true;
      setIsSaving(true);
      const savedSnapshot = annotationsRef.current;
      try {
        const updatedBytes = await saveAnnotationsToPdf(
          originalBytesRef.current,
          savedSnapshot
        );
        await window.markpdf.writeFile(targetFile, updatedBytes);
        markFileUnuploaded(targetFile);
        if (filePathRef.current === targetFile) {
          originalBytesRef.current = updatedBytes;
          if (annotationsRef.current === savedSnapshot) {
            setIsDirty(false);
          }
        }
        const savedReview =
          savedSnapshot.find((a) => a.type === 'review')?.reviewGrade ?? null;
        setFileReviewGrades((prev) => ({ ...prev, [targetFile]: savedReview }));
        if (!silent) {
          showToast('Saved to PDF');
        }
        return true;
      } catch (err) {
        console.error('Failed to save PDF:', err);
        showToast('Error saving PDF');
        return false;
      } finally {
        isSavingRef.current = false;
        setIsSaving(false);
      }
    },
    [showToast]
  );

  // Autosave after every committed change; wait until text editing finishes
  useEffect(() => {
    if (!isDirty || !filePath || editingId !== null || isSaving) return;
    const timer = window.setTimeout(() => {
      handleSave(true);
    }, 600);
    return () => window.clearTimeout(timer);
  }, [isDirty, filePath, editingId, isSaving, annotations, handleSave]);

  const handleSaveAs = useCallback(async () => {
    if (!originalBytesRef.current || !window.markpdf) return;
    setIsSaving(true);
    try {
      const updatedBytes = await saveAnnotationsToPdf(
        originalBytesRef.current,
        annotationsRef.current
      );
      const savedPath = await window.markpdf.saveAsDialog(
        filePath ?? 'marked.pdf',
        updatedBytes
      );
      if (savedPath) {
        originalBytesRef.current = updatedBytes;
        setFilePath(savedPath);
        setIsDirty(false);
        const savedReview =
          annotationsRef.current.find((a) => a.type === 'review')
            ?.reviewGrade ?? null;
        setFileReviewGrades((prev) => ({ ...prev, [savedPath]: savedReview }));
        showToast('Saved copy');
      }
    } catch (err) {
      console.error('Save As failed:', err);
      showToast('Error saving copy');
    } finally {
      setIsSaving(false);
    }
  }, [filePath, showToast]);

  const currentStudentFilePaths = useMemo(() => {
    if (!filePath) return [];
    const currentEntry = folderFiles.find((f) => f.path === filePath);
    if (!currentEntry) return [filePath];
    const lastSlash = currentEntry.relativePath.lastIndexOf('/');
    if (lastSlash < 0) return [filePath];
    const parentDir = currentEntry.relativePath.slice(0, lastSlash);
    const siblings = folderFiles
      .filter((f) => {
        const idx = f.relativePath.lastIndexOf('/');
        return idx >= 0 && f.relativePath.slice(0, idx) === parentDir;
      })
      .map((f) => f.path);
    return siblings.length > 0 ? siblings : [filePath];
  }, [filePath, folderFiles]);

  const nextStudentFirstFilePath = useMemo(() => {
    if (!filePath || folderFiles.length === 0) return null;
    const currentSet = new Set(currentStudentFilePaths);
    const curIdx = folderFiles.findIndex((f) => f.path === filePath);
    if (curIdx < 0) return null;
    for (let i = curIdx + 1; i < folderFiles.length; i++) {
      if (!currentSet.has(folderFiles[i].path)) {
        return folderFiles[i].path;
      }
    }
    return null;
  }, [currentStudentFilePaths, filePath, folderFiles]);

  const handleStepFile = useCallback(
    async (delta: number) => {
      if (folderFiles.length === 0 || !filePath) return;
      const idx = folderFiles.findIndex((f) => f.path === filePath);
      if (idx < 0) return;
      const nextIdx = idx + delta;
      if (nextIdx >= 0 && nextIdx < folderFiles.length) {
        await openPdfPath(folderFiles[nextIdx].path);
      }
    },
    [filePath, folderFiles, openPdfPath]
  );

  // Resolve target position (prefer clicked pin; fallback to last hovered position; fallback to page 1 center)
  const resolveTargetPosition = useCallback((): PinPosition | null => {
    if (pageMetrics.length === 0) return null;
    if (pin && pageMetrics[pin.pageIndex]) return pin;
    if (hoverPosRef.current && pageMetrics[hoverPosRef.current.pageIndex]) {
      return hoverPosRef.current;
    }
    const p0 = pageMetrics[0];
    return { pageIndex: 0, x: p0.width * 0.5, y: p0.height * 0.25 };
  }, [pageMetrics, pin]);

  const addMarkAtTarget = useCallback(
    (type: MarkType) => {
      if (pageMetrics.length === 0) return;

      // If no active pin and a mark is selected, convert it in place
      if (
        !pin &&
        selectedAnnotation &&
        (selectedAnnotation.type === 'tick' ||
          selectedAnnotation.type === 'half-tick' ||
          selectedAnnotation.type === 'cross')
      ) {
        commitAnnotations((prev) =>
          prev.map((a) => (a.id === selectedAnnotation.id ? { ...a, type } : a))
        );
        return;
      }

      const target = resolveTargetPosition();
      if (!target) return;
      const metrics = pageMetrics[target.pageIndex];
      const size = docMarkSizeA4 * metrics.a4Scale;
      const x = Math.max(0, Math.min(metrics.width - size, target.x - size / 2));
      const y = Math.max(0, Math.min(metrics.height - size, target.y - size / 2));

      const newAnn: MarkAnnotation = {
        id: createAnnotationId(),
        type,
        pageIndex: target.pageIndex,
        x,
        y,
        width: size,
        height: size,
        color: activeColor,
      };

      commitAnnotations((prev) => [...prev, newAnn]);
      setSelectedId(newAnn.id);
      setEditingId(null);
      setPin(null);
    },
    [
      activeColor,
      commitAnnotations,
      docMarkSizeA4,
      pageMetrics,
      pin,
      resolveTargetPosition,
      selectedAnnotation,
    ]
  );

  const addCommentAtTarget = useCallback(() => {
    const target = resolveTargetPosition();
    if (!target) return;
    const metrics = pageMetrics[target.pageIndex];
    const width = Math.min(
      metrics.width * 0.65,
      DEFAULT_COMMENT_WIDTH_A4 * metrics.a4Scale
    );
    const height = Math.max(
      28 * metrics.a4Scale,
      defaultFontSizeA4 * 1.9 * metrics.a4Scale
    );
    const x = Math.max(0, Math.min(metrics.width - width, target.x));
    const y = Math.max(0, Math.min(metrics.height - height, target.y - height * 0.3));

    const newAnn: MarkAnnotation = {
      id: createAnnotationId(),
      type: 'text',
      pageIndex: target.pageIndex,
      x,
      y,
      width,
      height,
      color: activeColor,
      text: '',
      fontSizeA4: defaultFontSizeA4,
    };

    commitAnnotations((prev) => [...prev, newAnn]);
    setSelectedId(newAnn.id);
    setEditingId(newAnn.id);
    setPin(null);
  }, [
    activeColor,
    commitAnnotations,
    defaultFontSizeA4,
    pageMetrics,
    resolveTargetPosition,
  ]);

  const setOverallReview = useCallback(
    (grade: ReviewGrade) => {
      if (pageMetrics.length === 0) return;
      const existing = annotationsRef.current.find((a) => a.type === 'review');

      // Clicking the already-active review toggles it off (marks back to Ungraded)
      if (existing && existing.reviewGrade === grade) {
        commitAnnotations((prev) => prev.filter((a) => a.id !== existing.id));
        if (selectedId === existing.id) setSelectedId(null);
        if (filePath) {
          setFileReviewGrades((prev) => ({ ...prev, [filePath]: null }));
        }
        return;
      }

      if (grade === 'None') {
        // Hidden placeholder for below-A graded submissions (no visible stamp)
        if (existing) {
          commitAnnotations((prev) =>
            prev.map((a) =>
              a.id === existing.id
                ? { ...a, reviewGrade: 'None' }
                : a
            )
          );
        } else {
          const newAnn: MarkAnnotation = {
            id: createAnnotationId(),
            type: 'review',
            pageIndex: 0,
            x: 0,
            y: 0,
            width: 0,
            height: 0,
            color: activeColor,
            reviewGrade: 'None',
          };
          commitAnnotations((prev) => [...prev, newAnn]);
        }
        setSelectedId(null);
        setEditingId(null);
        if (filePath) {
          setFileReviewGrades((prev) => ({ ...prev, [filePath]: 'None' }));
        }
        return;
      }

      if (existing) {
        const metrics = pageMetrics[existing.pageIndex] ?? pageMetrics[0];
        const fontA4 = existing.fontSizeA4 ?? DEFAULT_REVIEW_FONT_A4;
        const { width, height } = estimateReviewBox(grade, fontA4, metrics.a4Scale);
        // If upgrading from a hidden placeholder ('None'), place at top-right of Page 1
        const wasPlaceholder = existing.reviewGrade === 'None' || existing.width <= 0;
        const margin = 22 * metrics.a4Scale;
        const nextX = wasPlaceholder
          ? Math.max(0, metrics.width - width - margin)
          : Math.max(
              0,
              Math.min(metrics.width - width, existing.x + existing.width - width)
            );
        const nextY = wasPlaceholder
          ? Math.min(metrics.height - height, margin)
          : existing.y;

        commitAnnotations((prev) =>
          prev.map((a) =>
            a.id === existing.id
              ? {
                  ...a,
                  reviewGrade: grade,
                  color: activeColor,
                  x: nextX,
                  y: nextY,
                  width,
                  height,
                  fontSizeA4: fontA4,
                }
              : a
          )
        );
        setSelectedId(existing.id);
        setEditingId(null);
        if (filePath) {
          setFileReviewGrades((prev) => ({ ...prev, [filePath]: grade }));
        }
        return;
      }

      // Auto-place at top-right of Page 1
      const p0 = pageMetrics[0];
      const fontA4 = DEFAULT_REVIEW_FONT_A4;
      const { width, height } = estimateReviewBox(grade, fontA4, p0.a4Scale);
      const margin = 22 * p0.a4Scale;
      const x = Math.max(0, p0.width - width - margin);
      const y = Math.min(p0.height - height, margin);

      const newAnn: MarkAnnotation = {
        id: createAnnotationId(),
        type: 'review',
        pageIndex: 0,
        x,
        y,
        width,
        height,
        color: activeColor,
        fontSizeA4: fontA4,
        reviewGrade: grade,
      };

      commitAnnotations((prev) => [...prev, newAnn]);
      setSelectedId(newAnn.id);
      setEditingId(null);
      if (filePath) {
        setFileReviewGrades((prev) => ({ ...prev, [filePath]: grade }));
      }
    },
    [activeColor, commitAnnotations, filePath, pageMetrics, selectedId]
  );

  const handleChangeColor = useCallback(
    (color: string) => {
      setActiveColor(color);
      if (selectedId) {
        commitAnnotations((prev) =>
          prev.map((a) => (a.id === selectedId ? { ...a, color } : a))
        );
      }
    },
    [commitAnnotations, selectedId]
  );

  const handleChangeFontSize = useCallback(
    (sizeA4: number) => {
      const clamped = Math.max(8, Math.min(48, Math.round(sizeA4)));
      setDefaultFontSizeA4(clamped);
      savePerPdfSizePref(filePathRef.current, { fontSizeA4: clamped });

      if (selectedAnnotation) {
        const metrics = pageMetrics[selectedAnnotation.pageIndex];
        if (!metrics) return;
        if (selectedAnnotation.type === 'text') {
          const minH = clamped * 1.85 * metrics.a4Scale;
          commitAnnotations((prev) =>
            prev.map((a) =>
              a.id === selectedAnnotation.id
                ? {
                    ...a,
                    fontSizeA4: clamped,
                    height: Math.max(a.height, minH),
                  }
                : a
            )
          );
        } else if (selectedAnnotation.type === 'review' && selectedAnnotation.reviewGrade) {
          const { width, height } = estimateReviewBox(
            selectedAnnotation.reviewGrade,
            clamped,
            metrics.a4Scale
          );
          const rightEdge = selectedAnnotation.x + selectedAnnotation.width;
          const nextX = Math.max(
            0,
            Math.min(metrics.width - width, rightEdge - width)
          );
          commitAnnotations((prev) =>
            prev.map((a) =>
              a.id === selectedAnnotation.id
                ? { ...a, fontSizeA4: clamped, x: nextX, width, height }
                : a
            )
          );
        }
      }
    },
    [commitAnnotations, pageMetrics, selectedAnnotation]
  );

  const handleDeleteAnnotation = useCallback(
    (id: string) => {
      commitAnnotations((prev) => prev.filter((a) => a.id !== id));
      setSelectedId((curr) => (curr === id ? null : curr));
      setEditingId((curr) => (curr === id ? null : curr));
    },
    [commitAnnotations]
  );

  const handleConvertMark = useCallback(
    (id: string, newType: MarkType) => {
      commitAnnotations((prev) =>
        prev.map((a) => (a.id === id ? { ...a, type: newType } : a))
      );
    },
    [commitAnnotations]
  );

  const handleUpdateLive = useCallback(
    (id: string, patch: Partial<MarkAnnotation>) => {
      setAnnotations((prev) =>
        prev.map((a) => (a.id === id ? { ...a, ...patch } : a))
      );
    },
    []
  );

  // Snapshot before drag/resize starts isn't needed separately because we push previous committed state
  const preDragSnapshotRef = useRef<MarkAnnotation[] | null>(null);
  const handleUpdateLiveWithSnapshot = useCallback(
    (id: string, patch: Partial<MarkAnnotation>) => {
      if (!preDragSnapshotRef.current) {
        preDragSnapshotRef.current = annotationsRef.current;
      }
      handleUpdateLive(id, patch);
    },
    [handleUpdateLive]
  );

  const handleCommitChange = useCallback(
    (id: string, patch: Partial<MarkAnnotation>) => {
      const snapshot = preDragSnapshotRef.current ?? annotationsRef.current;
      preDragSnapshotRef.current = null;
      const target = annotationsRef.current.find((a) => a.id === id);
      if (
        target &&
        (target.type === 'tick' ||
          target.type === 'half-tick' ||
          target.type === 'cross') &&
        (patch.width !== undefined || patch.height !== undefined)
      ) {
        const metrics = pageMetrics[target.pageIndex];
        const newW = patch.width ?? target.width;
        if (metrics?.a4Scale && Math.abs(newW - (snapshot.find((a) => a.id === id)?.width ?? newW)) > 0.5) {
          const nextMarkA4 = Math.max(
            12,
            Math.min(200, Math.round(newW / metrics.a4Scale))
          );
          setDocMarkSizeA4(nextMarkA4);
          savePerPdfSizePref(filePathRef.current, { markSizeA4: nextMarkA4 });
        }
      }
      setAnnotations((prev) => {
        const next = prev.map((a) => (a.id === id ? { ...a, ...patch } : a));
        setUndoStack((stack) => [...stack.slice(-(MAX_HISTORY - 1)), snapshot]);
        setRedoStack([]);
        setIsDirty(true);
        return next;
      });
    },
    [pageMetrics]
  );

  const handleFinishEdit = useCallback(
    (id: string, text: string) => {
      setEditingId(null);
      const trimmed = text.trim();
      if (trimmed.length === 0) {
        // Remove empty comment cleanly (and mark dirty so deleting an existing comment autosaves)
        setAnnotations((prev) => {
          const hadText = prev.some((a) => a.id === id && a.text && a.text.trim().length > 0);
          if (hadText) setIsDirty(true);
          return prev.filter((a) => a.id !== id);
        });
        setSelectedId((curr) => (curr === id ? null : curr));
        return;
      }
      commitAnnotations((prev) =>
        prev.map((a) => (a.id === id ? { ...a, text } : a))
      );
    },
    [commitAnnotations]
  );

  const captureZoomAnchor = useCallback((clientX: number, clientY: number) => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const surfaces = el.querySelectorAll<HTMLElement>('.pdf-page-surface[data-page-index]');
    if (surfaces.length === 0) return;

    let best: HTMLElement | null = null;
    let bestDist = Infinity;
    for (const surface of surfaces) {
      const rect = surface.getBoundingClientRect();
      const dy =
        clientY < rect.top ? rect.top - clientY : clientY > rect.bottom ? clientY - rect.bottom : 0;
      const dx =
        clientX < rect.left ? rect.left - clientX : clientX > rect.right ? clientX - rect.right : 0;
      const dist = dy * dy + dx * dx;
      if (dist < bestDist) {
        bestDist = dist;
        best = surface;
        if (dist === 0) break;
      }
    }
    if (!best) return;
    const rect = best.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const pageIndex = best.dataset.pageIndex;
    if (pageIndex === undefined) return;

    pendingZoomAnchorRef.current = {
      pageIndex,
      u: (clientX - rect.left) / rect.width,
      v: (clientY - rect.top) / rect.height,
      clientX,
      clientY,
    };
  }, []);

  const captureViewportCenterZoomAnchor = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    captureZoomAnchor(rect.left + rect.width / 2, rect.top + rect.height / 2);
  }, [captureZoomAnchor]);

  // Listen for Electron menu actions and Finder open-file events
  useEffect(() => {
    if (!window.markpdf) return;
    const unsubMenu = window.markpdf.onMenuAction((action) => {
      switch (action) {
        case 'open-file':
          handleOpenFileDialog();
          break;
        case 'open-folder':
          handleOpenFolderDialog();
          break;
        case 'save':
          handleSave();
          break;
        case 'save-as':
          handleSaveAs();
          break;
        case 'prev-file':
          handleStepFile(-1);
          break;
        case 'next-file':
          handleStepFile(1);
          break;
        case 'undo':
          handleUndo();
          break;
        case 'redo':
          handleRedo();
          break;
        case 'zoom-in':
          captureViewportCenterZoomAnchor();
          setZoom((z) => {
            const next = Math.min(2.5, Number((z + 0.1).toFixed(2)));
            savePerPdfSizePref(filePathRef.current, { zoom: next });
            return next;
          });
          break;
        case 'zoom-out':
          captureViewportCenterZoomAnchor();
          setZoom((z) => {
            const next = Math.max(0.4, Number((z - 0.1).toFixed(2)));
            savePerPdfSizePref(filePathRef.current, { zoom: next });
            return next;
          });
          break;
        case 'zoom-reset':
          captureViewportCenterZoomAnchor();
          setZoom(1);
          savePerPdfSizePref(filePathRef.current, { zoom: 1 });
          break;
        case 'toggle-sidebar':
          setSidebarOpen((s) => !s);
          break;
        case 'toggle-theme':
          handleCycleTheme();
          break;
        case 'open-settings':
          setSettingsTab('general');
          setSettingsOpen(true);
          break;
        case 'check-updates':
          setSettingsTab('updates');
          setSettingsOpen(true);
          break;
      }
    });

    const unsubOpen = window.markpdf.onOpenFilePath((openedPath) => {
      openPdfPath(openedPath);
    });

    return () => {
      unsubMenu();
      unsubOpen();
    };
  }, [
    handleCycleTheme,
    handleOpenFileDialog,
    handleOpenFolderDialog,
    handleRedo,
    handleSave,
    handleSaveAs,
    handleStepFile,
    handleUndo,
    openPdfPath,
  ]);

  // Global keyboard shortcuts for fast marking
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInputFocused =
        editingId !== null ||
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;

      if (isInputFocused) return;

      // Cmd/Ctrl shortcuts fallback (Electron menu also handles these)
      if (e.metaKey || e.ctrlKey) {
        if (e.key.toLowerCase() === 's' && !e.shiftKey) {
          e.preventDefault();
          handleSave();
          return;
        }
        return;
      }

      // Overall review shortcuts: Shift+1..4 (visible stamps) and Shift+5 (No Stamp placeholder)
      if (e.shiftKey && !e.altKey) {
        const gradeMap: Record<string, ReviewGrade> = {
          Digit1: REVIEW_GRADES[0],
          Digit2: REVIEW_GRADES[1],
          Digit3: REVIEW_GRADES[2],
          Digit4: REVIEW_GRADES[3],
          Digit5: 'None',
        };
        if (gradeMap[e.code]) {
          e.preventDefault();
          setOverallReview(gradeMap[e.code]);
          return;
        }
      }

      if (e.altKey) return;

      const lower = e.key.toLowerCase();
      if (lower === 't' || lower === '1') {
        e.preventDefault();
        addMarkAtTarget('tick');
      } else if (lower === 'h' || lower === '2') {
        e.preventDefault();
        addMarkAtTarget('half-tick');
      } else if (lower === 'x' || lower === '3') {
        e.preventDefault();
        addMarkAtTarget('cross');
      } else if (lower === 'c' || lower === '4') {
        e.preventDefault();
        addCommentAtTarget();
      } else if (e.key === 'Backspace' || e.key === 'Delete') {
        if (selectedId) {
          e.preventDefault();
          handleDeleteAnnotation(selectedId);
        }
      } else if (e.key === 'Enter') {
        if (selectedAnnotation?.type === 'text') {
          e.preventDefault();
          setEditingId(selectedAnnotation.id);
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setSelectedId(null);
        setPin(null);
      } else if (e.key === '=' || e.key === '+') {
        if (selectedAnnotation) {
          e.preventDefault();
          if (
            selectedAnnotation.type === 'text' ||
            selectedAnnotation.type === 'review'
          ) {
            handleChangeFontSize(
              (selectedAnnotation.fontSizeA4 ?? defaultFontSizeA4) + 2
            );
          } else {
            const nextW = selectedAnnotation.width * 1.15;
            const nextH = selectedAnnotation.height * 1.15;
            const metrics = pageMetrics[selectedAnnotation.pageIndex];
            if (metrics?.a4Scale) {
              const nextMarkA4 = Math.max(
                12,
                Math.min(200, Math.round(nextW / metrics.a4Scale))
              );
              setDocMarkSizeA4(nextMarkA4);
              savePerPdfSizePref(filePathRef.current, { markSizeA4: nextMarkA4 });
            }
            commitAnnotations((prev) =>
              prev.map((a) =>
                a.id === selectedAnnotation.id
                  ? { ...a, width: nextW, height: nextH }
                  : a
              )
            );
          }
        }
      } else if (e.key === '-') {
        if (selectedAnnotation) {
          e.preventDefault();
          if (
            selectedAnnotation.type === 'text' ||
            selectedAnnotation.type === 'review'
          ) {
            handleChangeFontSize(
              (selectedAnnotation.fontSizeA4 ?? defaultFontSizeA4) - 2
            );
          } else {
            const metrics = pageMetrics[selectedAnnotation.pageIndex];
            const minSize = 14 * (metrics?.a4Scale ?? 1);
            const nextW = Math.max(minSize, selectedAnnotation.width / 1.15);
            const nextH = Math.max(minSize, selectedAnnotation.height / 1.15);
            if (metrics?.a4Scale) {
              const nextMarkA4 = Math.max(
                12,
                Math.min(200, Math.round(nextW / metrics.a4Scale))
              );
              setDocMarkSizeA4(nextMarkA4);
              savePerPdfSizePref(filePathRef.current, { markSizeA4: nextMarkA4 });
            }
            commitAnnotations((prev) =>
              prev.map((a) =>
                a.id === selectedAnnotation.id
                  ? { ...a, width: nextW, height: nextH }
                  : a
              )
            );
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    addCommentAtTarget,
    addMarkAtTarget,
    commitAnnotations,
    defaultFontSizeA4,
    editingId,
    handleChangeFontSize,
    handleDeleteAnnotation,
    handleSave,
    pageMetrics,
    selectedAnnotation,
    selectedId,
    setOverallReview,
  ]);

  // Synchronously adjust scroll position after zoom changes so the anchored
  // point under the cursor (or viewport center) stays stationary before paint.
  useLayoutEffect(() => {
    const anchor = pendingZoomAnchorRef.current;
    if (!anchor) return;
    pendingZoomAnchorRef.current = null;

    const el = scrollContainerRef.current;
    if (!el) return;
    const surface = el.querySelector<HTMLElement>(
      `.pdf-page-surface[data-page-index="${anchor.pageIndex}"]`
    );
    if (!surface) return;
    const rect = surface.getBoundingClientRect();
    const newX = rect.left + anchor.u * rect.width;
    const newY = rect.top + anchor.v * rect.height;
    el.scrollLeft += newX - anchor.clientX;
    el.scrollTop += newY - anchor.clientY;
  }, [zoom]);

  // Trackpad pinch-to-zoom support + persist scroll position per PDF
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    let scrollTimer: number | null = null;
    const onScroll = () => {
      const cur = filePathRef.current;
      if (!cur) return;
      if (scrollTimer !== null) window.clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(() => {
        if (filePathRef.current === cur && scrollContainerRef.current) {
          savePerPdfSizePref(cur, {
            scrollTop: scrollContainerRef.current.scrollTop,
            scrollLeft: scrollContainerRef.current.scrollLeft,
          });
        }
      }, 200);
    };
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) {
        e.preventDefault();
        captureZoomAnchor(e.clientX, e.clientY);
        const rawDelta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
        const clampedDelta = Math.max(-20, Math.min(20, rawDelta));
        const factor = Math.exp(-clampedDelta * 0.01);
        setZoom((z) => {
          const next = Math.max(0.4, Math.min(2.5, Number((z * factor).toFixed(4))));
          savePerPdfSizePref(filePathRef.current, { zoom: next });
          return next;
        });
      }
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      if (scrollTimer !== null) window.clearTimeout(scrollTimer);
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('wheel', onWheel);
    };
  }, [captureZoomAnchor]);

  useEffect(() => {
    const isTypingTarget = (target: EventTarget | null) => {
      const el = target as HTMLElement | null;
      return Boolean(
        el &&
          (el.tagName === 'TEXTAREA' ||
            el.tagName === 'INPUT' ||
            el.tagName === 'SELECT' ||
            el.isContentEditable)
      );
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat) return;
      if (editingId !== null || isTypingTarget(e.target) || !pdfDoc) return;
      e.preventDefault();
      setSpaceHeld(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpaceHeld(false);
    };
    const onMouseMove = (e: MouseEvent) => {
      const pan = panStateRef.current;
      const el = scrollContainerRef.current;
      if (!pan || !el) return;
      el.scrollLeft = pan.scrollLeft - (e.clientX - pan.startX);
      el.scrollTop = pan.scrollTop - (e.clientY - pan.startY);
    };
    const stopPan = () => {
      if (panStateRef.current) {
        panStateRef.current = null;
        setIsPanning(false);
      }
    };
    const onBlur = () => {
      stopPan();
      setSpaceHeld(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', stopPan);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', stopPan);
      window.removeEventListener('blur', onBlur);
    };
  }, [editingId, pdfDoc]);

  const handleViewportMouseDownCapture = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      const isMiddle = e.button === 1;
      const isSpaceDrag = e.button === 0 && spaceHeld;
      if (!isMiddle && !isSpaceDrag) return;
      const el = scrollContainerRef.current;
      if (!el) return;
      e.preventDefault();
      e.stopPropagation();
      panStateRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        scrollLeft: el.scrollLeft,
        scrollTop: el.scrollTop,
      };
      setIsPanning(true);
    },
    [spaceHeld]
  );

  // Drag-and-drop PDF onto window
  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.pdf')) {
      showToast('Please drop a .pdf file');
      return;
    }
    if (window.markpdf) {
      const droppedPath = window.markpdf.getPathForFile(file);
      if (droppedPath) {
        await openPdfPath(droppedPath);
        return;
      }
    }
    const buf = await file.arrayBuffer();
    await openPdfFromBytes(new Uint8Array(buf), file.name);
  };

  const selectedAssignmentGradeMax = useMemo(() => {
    return moodleAssignments.find((a) => a.id === moodleAssignmentId)?.grade;
  }, [moodleAssignments, moodleAssignmentId]);

  const currentAssignedGradeLabel = useMemo(() => {
    if (!filePath || moodleStudents.length === 0) return null;
    const parts = filePath.split(/[/\\]/);
    let uid: number | null = null;
    let folderNameHint: string | null = null;
    for (let i = parts.length - 2; i >= 0; i--) {
      const m = parts[i].match(
        /^(.+?)_(\d+)_assignsubmission_(?:file|onlinetext)$/
      );
      if (m) {
        folderNameHint = m[1];
        uid = Number(m[2]);
        break;
      }
    }
    const student =
      uid !== null
        ? moodleStudents.find((s) => s.userid === uid)
        : folderNameHint
          ? moodleStudents.find(
              (s) =>
                s.fullname.toLowerCase() === folderNameHint!.toLowerCase()
            )
          : undefined;
    const raw = student?.currentGrade;
    if (!raw || raw === '-1.00000') return null;
    const num = Number(raw);
    if (Number.isFinite(num)) {
      if (num <= 0) return null;
      if (
        selectedAssignmentGradeMax !== undefined &&
        selectedAssignmentGradeMax < 0
      ) {
        const scaleLabels: Record<number, string> = {
          10: 'A+',
          9: 'A',
          8: 'A-',
          7: 'B+',
          6: 'B',
          5: 'B-',
          4: 'C+',
          3: 'C',
          2: 'D',
          1: 'N',
        };
        const rounded = Math.round(num);
        return scaleLabels[rounded] ?? String(rounded);
      }
      return String(Number(num.toFixed(2)));
    }
    return raw;
  }, [filePath, moodleStudents, selectedAssignmentGradeMax]);

  return (
    <div
      className={`app-shell ${isDraggingFile ? 'drag-over' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingFile(true);
      }}
      onDragLeave={() => setIsDraggingFile(false)}
      onDrop={handleDrop}
    >
      <Toolbar
        fileName={fileName}
        markingRootDir={markingRootDir}
        hasFolder={
          folderFiles.length > 0 || (moodleConfigured && moodleCourses.length > 0)
        }
        sidebarOpen={sidebarOpen}
        isDirty={isDirty}
        isSaving={isSaving}
        activeColor={activeColor}
        fontSizeA4={toolbarFontSizeA4}
        activeReviewGrade={activeReviewAnnotation?.reviewGrade ?? null}
        assignedGradeLabel={currentAssignedGradeLabel}
        hasAnnotations={annotations.length > 0}
        zoom={zoom}
        canUndo={undoStack.length > 0}
        canRedo={redoStack.length > 0}
        hasDoc={pdfDoc !== null}
        themeMode={themeMode}
        resolvedTheme={resolvedTheme}
        gradePanelOpen={gradePanelOpen}
        hasUpdateAvailable={Boolean(availableUpdate?.available)}
        onToggleSidebar={() => setSidebarOpen((s) => !s)}
        onCycleTheme={handleCycleTheme}
        onToggleGradePanel={() => setGradePanelOpen((g) => !g)}
        onOpenMoodleHub={() => {
          if (!moodleConfigured) {
            setSettingsTab('moodle');
            setSettingsOpen(true);
          } else {
            setMoodleHubTab('pull');
            setMoodleHubOpen(true);
          }
        }}
        onOpenSettings={() => {
          setSettingsTab(availableUpdate?.available ? 'updates' : 'general');
          setSettingsOpen(true);
        }}
        onOpenFile={handleOpenFileDialog}
        onOpenFolder={handleOpenFolderDialog}
        onAddMark={addMarkAtTarget}
        onAddComment={addCommentAtTarget}
        onSetReview={setOverallReview}
        onChangeColor={handleChangeColor}
        onChangeFontSize={handleChangeFontSize}
        onZoomChange={(nextZoom) => {
          captureViewportCenterZoomAnchor();
          setZoom(nextZoom);
          savePerPdfSizePref(filePathRef.current, { zoom: nextZoom });
        }}
        onFitWidth={handleFitWidth}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onSave={() => handleSave(false)}
      />

      <div className="app-body">
        {sidebarOpen &&
          (folderFiles.length > 0 ||
            (moodleConfigured && moodleCourses.length > 0)) && (
            <Sidebar
              folderPath={folderPath}
              files={folderFiles}
              currentFilePath={filePath}
              fileReviewGrades={fileReviewGrades}
              unuploadedFiles={unuploadedFiles}
              currentFileDirty={isDirty}
              isScanningGrades={isScanningGrades}
              students={moodleStudents}
              assignmentGradeMax={selectedAssignmentGradeMax}
              onSelectFile={(p) => openPdfPath(p)}
              onPrevFile={() => handleStepFile(-1)}
              onNextFile={() => handleStepFile(1)}
              courses={moodleCourses}
              selectedCourseId={moodleCourseId}
              assignments={moodleAssignments}
              selectedAssignmentId={moodleAssignmentId}
              groups={moodleGroups}
              selectedGroupId={moodleGroupId}
              onSelectCourse={setMoodleCourseId}
              onSelectAssignment={setMoodleAssignmentId}
              onSelectGroup={setMoodleGroupId}
              onOpenPullMoodle={() => {
                setMoodleHubTab('pull');
                setMoodleHubOpen(true);
              }}
            />
          )}

        <main
          className={`pdf-viewport ${isPanning ? 'is-panning' : spaceHeld ? 'pan-ready' : ''}`}
          ref={scrollContainerRef}
          onMouseDownCapture={handleViewportMouseDownCapture}
          onAuxClick={(e) => {
            if (e.button === 1) e.preventDefault();
          }}
          onClick={() => {
            setSelectedId(null);
          }}
        >
          {isLoadingPdf && pdfDoc && (
            <div className="pdf-loading-overlay" aria-label="Loading PDF">
              <div className="pdf-loading-spinner" />
            </div>
          )}
          {!pdfDoc ? (
            <div className="empty-state">
              <div className="empty-card">
                <h1>Better Moodle Marking</h1>
                <p className="empty-subtitle">
                  Fast PDF marking for macOS — annotations save directly into the
                  PDF and remain fully editable when reopened.
                </p>

                <div className="empty-actions">
                  <button
                    type="button"
                    className="empty-btn primary"
                    onClick={handleOpenFileDialog}
                  >
                    Open PDF <kbd>⌘O</kbd>
                  </button>
                  <button
                    type="button"
                    className="empty-btn"
                    onClick={handleOpenFolderDialog}
                    title={markingRootDir || 'Choose persistent marking folder'}
                  >
                    Set Marking Folder <kbd>⇧⌘O</kbd>
                  </button>
                </div>
                {markingRootDir && (
                  <p className="empty-subtitle" style={{ marginTop: -8, fontSize: 12 }}>
                    Marking folder: <code>{markingRootDir}</code>
                  </p>
                )}

                <div className="shortcut-grid">
                  <div>
                    <kbd>Click</kbd> + <kbd>T</kbd> Tick ✓
                  </div>
                  <div>
                    <kbd>Click</kbd> + <kbd>H</kbd> Half-tick ✓̸
                  </div>
                  <div>
                    <kbd>Click</kbd> + <kbd>X</kbd> Cross ✗
                  </div>
                  <div>
                    <kbd>Click</kbd> + <kbd>C</kbd> Text Comment
                  </div>
                  <div>
                    <kbd>⇧1</kbd>–<kbd>⇧4</kbd> Perfect! → Good!
                  </div>
                  <div>
                    <kbd>⌘S</kbd> Save to PDF
                  </div>
                </div>
                <p className="empty-hint">
                  Or drag &amp; drop any PDF anywhere in this window.
                </p>
              </div>
            </div>
          ) : (
            <div className="pdf-pages-stack">
              {pageMetrics.map((metrics) => (
                <PdfPageView
                  key={`${filePath}-${metrics.pageIndex}`}
                  pdfDoc={pdfDoc}
                  pageMetrics={metrics}
                  zoom={zoom}
                  annotations={annotations.filter(
                    (a) => a.pageIndex === metrics.pageIndex
                  )}
                  pin={pin}
                  selectedId={selectedId}
                  editingId={editingId}
                  onSetPin={(pageIndex, x, y) => setPin({ pageIndex, x, y })}
                  onHoverPage={(pageIndex, x, y) => {
                    hoverPosRef.current = { pageIndex, x, y };
                  }}
                  onSelectAnnotation={(id) => {
                    setSelectedId(id);
                    if (id !== null) setPin(null);
                  }}
                  onStartEdit={(id) => setEditingId(id)}
                  onFinishEdit={handleFinishEdit}
                  onUpdateLive={handleUpdateLiveWithSnapshot}
                  onCommitChange={handleCommitChange}
                  onDeleteAnnotation={handleDeleteAnnotation}
                  onConvertMark={handleConvertMark}
                />
              ))}
            </div>
          )}
        </main>

        <StudentGradePanel
          isOpen={gradePanelOpen && pdfDoc !== null}
          currentFilePath={filePath}
          studentFilePaths={currentStudentFilePaths}
          isDirty={isDirty}
          hasNextStudent={nextStudentFirstFilePath !== null}
          isConfigured={moodleConfigured}
          courses={moodleCourses}
          selectedCourseId={moodleCourseId}
          assignments={moodleAssignments}
          selectedAssignmentId={moodleAssignmentId}
          students={moodleStudents}
          loadingStudents={loadingMoodleStudents}
          onSelectCourse={setMoodleCourseId}
          onSelectAssignment={setMoodleAssignmentId}
          onStudentGradeUpdated={(uid, grade) =>
            setMoodleStudents((prev) =>
              prev.map((s) =>
                s.userid === uid ? { ...s, currentGrade: grade } : s
              )
            )
          }
          onSaveBeforeUpload={() => handleSave(true)}
          onFilesUploaded={clearFilesUploaded}
          onNextStudent={() => {
            if (nextStudentFirstFilePath) {
              openPdfPath(nextStudentFirstFilePath);
            }
          }}
          onOpenSetup={() => {
            setSettingsTab('moodle');
            setSettingsOpen(true);
          }}
          onClose={() => setGradePanelOpen(false)}
          onToast={showToast}
        />
      </div>

      <MoodleHubModal
        isOpen={moodleHubOpen}
        initialTab={moodleHubTab}
        courses={moodleCourses}
        selectedCourseId={moodleCourseId}
        assignments={moodleAssignments}
        selectedAssignmentId={moodleAssignmentId}
        courseGroups={moodleGroups}
        myUserId={moodleUserId}
        loadingCourses={loadingMoodleCourses}
        onSelectCourse={setMoodleCourseId}
        onSelectAssignment={setMoodleAssignmentId}
        onOpenPulledFolder={handleOpenFolderPath}
        onOpenSettings={(t = 'general') => {
          setSettingsTab(t);
          setSettingsOpen(true);
        }}
        onClose={() => setMoodleHubOpen(false)}
        onToast={showToast}
      />

      <SettingsModal
        isOpen={settingsOpen}
        initialTab={settingsTab}
        availableUpdate={availableUpdate}
        onUpdateFound={setAvailableUpdate}
        onClose={() => setSettingsOpen(false)}
        onMarkingRootDirChanged={(newDir) => {
          setMarkingRootDir(newDir);
          loadMoodleContext();
        }}
        onConfigSaved={() => {
          loadMoodleContext();
        }}
        onToast={showToast}
      />

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
};
