import React from 'react';
import {
  DEFAULT_COLORS,
  FONT_SIZE_PRESETS,
  MarkType,
  REVIEW_GRADES,
  ReviewGrade,
} from '../types/annotations';

interface ToolbarProps {
  fileName: string | null;
  markingRootDir?: string;
  hasFolder: boolean;
  sidebarOpen: boolean;
  isDirty: boolean;
  isSaving: boolean;
  activeColor: string;
  fontSizeA4: number;
  activeReviewGrade: ReviewGrade | null;
  assignedGradeLabel?: string | null;
  hasAnnotations?: boolean;
  zoom: number;
  canUndo: boolean;
  canRedo: boolean;
  hasDoc: boolean;
  themeMode: 'system' | 'light' | 'dark';
  resolvedTheme: 'light' | 'dark';
  gradePanelOpen: boolean;
  hasUpdateAvailable?: boolean;
  onToggleSidebar: () => void;
  onCycleTheme: () => void;
  onToggleGradePanel: () => void;
  onOpenMoodleHub: () => void;
  onOpenSettings: () => void;
  onOpenFile: () => void;
  onOpenFolder: () => void;
  onAddMark: (type: MarkType) => void;
  onAddComment: () => void;
  onSetReview: (grade: ReviewGrade) => void;
  onChangeColor: (color: string) => void;
  onChangeFontSize: (sizeA4: number) => void;
  onZoomChange: (nextZoom: number) => void;
  onFitWidth: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
}

export const Toolbar: React.FC<ToolbarProps> = ({
  fileName,
  markingRootDir,
  hasFolder,
  sidebarOpen,
  isDirty,
  isSaving,
  activeColor,
  fontSizeA4,
  activeReviewGrade,
  assignedGradeLabel = null,
  hasAnnotations = false,
  zoom,
  canUndo,
  canRedo,
  hasDoc,
  themeMode,
  resolvedTheme,
  gradePanelOpen,
  hasUpdateAvailable = false,
  onToggleSidebar,
  onCycleTheme,
  onToggleGradePanel,
  onOpenMoodleHub,
  onOpenSettings,
  onOpenFile,
  onOpenFolder,
  onAddMark,
  onAddComment,
  onSetReview,
  onChangeColor,
  onChangeFontSize,
  onZoomChange,
  onFitWidth,
  onUndo,
  onRedo,
  onSave,
}) => {
  return (
    <header className="toolbar">
      <div className="toolbar-row toolbar-row-top">
        <div className="toolbar-group toolbar-left">
          {hasFolder && (
            <button
              type="button"
              className={`tb-btn icon-btn ${sidebarOpen ? 'active' : ''}`}
              onClick={onToggleSidebar}
              title="Toggle Folder Sidebar (⌘\)"
            >
              ☰
            </button>
          )}
          <button
            type="button"
            className="tb-btn"
            onClick={onOpenFile}
            title="Open PDF (⌘O)"
          >
            Open PDF
          </button>
          <button
            type="button"
            className="tb-btn"
            onClick={onOpenFolder}
            title={
              markingRootDir
                ? `Set Marking Folder (⇧⌘O) — ${markingRootDir}`
                : 'Set Marking Folder (⇧⌘O)'
            }
          >
            Marking Folder
          </button>
        </div>

        <div className="toolbar-title" title={fileName ?? 'Better Moodle Marking'}>
          {fileName ? (
            <>
              <span className="toolbar-filename">{fileName}</span>
              {isDirty && <span className="dirty-dot" title="Unsaved changes" />}
              <span
                className={`grade-status-pill ${
                  assignedGradeLabel
                    ? 'graded'
                    : activeReviewGrade || hasAnnotations
                      ? 'in-progress'
                      : 'ungraded'
                }`}
                title={
                  assignedGradeLabel
                    ? activeReviewGrade && activeReviewGrade !== 'None'
                      ? `Graded: ${assignedGradeLabel} · Review: ${activeReviewGrade}`
                      : `Graded: ${assignedGradeLabel}`
                    : activeReviewGrade || hasAnnotations
                      ? activeReviewGrade && activeReviewGrade !== 'None'
                        ? `In progress (review: ${activeReviewGrade}) — assign a grade in the Grade panel`
                        : 'In progress — assign a grade in the Grade panel'
                      : 'Not started yet'
                }
              >
                {assignedGradeLabel
                  ? `Graded: ${assignedGradeLabel}`
                  : activeReviewGrade || hasAnnotations
                    ? 'In Progress'
                    : 'Ungraded'}
              </span>
            </>
          ) : (
            <span className="toolbar-filename muted">Better Moodle Marking</span>
          )}
        </div>

        <div className="toolbar-group toolbar-right">
          <button
            type="button"
            className="tb-btn icon-btn"
            disabled={!canUndo}
            onClick={onUndo}
            title="Undo (⌘Z)"
          >
            ↶
          </button>
          <button
            type="button"
            className="tb-btn icon-btn"
            disabled={!canRedo}
            onClick={onRedo}
            title="Redo (⇧⌘Z)"
          >
            ↷
          </button>

          <div className="tb-divider" />

          <div className="zoom-group">
            <button
              type="button"
              className="tb-btn icon-btn"
              disabled={!hasDoc}
              onClick={() => onZoomChange(Math.max(0.4, Number((zoom - 0.1).toFixed(2))))}
              title="Zoom Out (⌘-)"
            >
              −
            </button>
            <button
              type="button"
              className="tb-btn zoom-label"
              disabled={!hasDoc}
              onClick={() => onZoomChange(1)}
              title="Reset Zoom (⌘0)"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              className="tb-btn icon-btn"
              disabled={!hasDoc}
              onClick={() => onZoomChange(Math.min(2.5, Number((zoom + 0.1).toFixed(2))))}
              title="Zoom In (⌘+)"
            >
              +
            </button>
            <button
              type="button"
              className="tb-btn"
              disabled={!hasDoc}
              onClick={onFitWidth}
              title="Fit page to viewport width"
            >
              Fit
            </button>
          </div>

          <div className="tb-divider" />

          <button
            type="button"
            className="tb-btn"
            onClick={onOpenMoodleHub}
            title="Moodle: Pull Submissions & Attendance"
          >
            Moodle
          </button>

          <button
            type="button"
            className={`tb-btn ${gradePanelOpen ? 'active' : ''}`}
            disabled={!hasDoc}
            onClick={onToggleGradePanel}
            title="Toggle Student Grading Side Panel"
          >
            Grade
          </button>

          <button
            type="button"
            className="tb-btn settings-tb-btn"
            onClick={onOpenSettings}
            title={
              hasUpdateAvailable
                ? 'Settings (Update available!)'
                : 'Settings: Marking Folder, Moodle & Updates (⌘,)'
            }
          >
            ⚙ Settings
            {hasUpdateAvailable && <span className="settings-update-dot" />}
          </button>

          <button
            type="button"
            className="tb-btn icon-btn"
            onClick={onCycleTheme}
            title={`Theme: ${themeMode === 'system' ? `Auto (${resolvedTheme})` : themeMode} — click to switch (⇧⌘D)`}
          >
            {themeMode === 'system'
              ? resolvedTheme === 'dark'
                ? '☾ Auto'
                : '☀ Auto'
              : themeMode === 'dark'
                ? '☾'
                : '☀'}
          </button>

          <button
            type="button"
            className={`tb-btn save-btn ${isDirty ? 'primary' : ''}`}
            disabled={!hasDoc || isSaving}
            onClick={onSave}
            title="Save annotations to PDF (⌘S)"
          >
            {isSaving ? 'Saving…' : isDirty ? 'Save ●' : 'Save'}
          </button>
        </div>
      </div>

      {/* Second row: Marking tools, Review grades, Color, A4 Font Size */}
      <div className="toolbar-row toolbar-row-tools">
        <div className="toolbar-group">
          <button
            type="button"
            className="tb-btn mark-btn"
            disabled={!hasDoc}
            onClick={() => onAddMark('tick')}
            title="Add Tick at clicked/hovered position (T)"
          >
            <span className="mark-glyph" style={{ color: activeColor }}>
              ✓
            </span>
            <span>Tick</span>
            <kbd>T</kbd>
          </button>
          <button
            type="button"
            className="tb-btn mark-btn"
            disabled={!hasDoc}
            onClick={() => onAddMark('half-tick')}
            title="Add Half-tick at clicked/hovered position (H)"
          >
            <span className="mark-glyph" style={{ color: activeColor }}>
              ✓̸
            </span>
            <span>Half</span>
            <kbd>H</kbd>
          </button>
          <button
            type="button"
            className="tb-btn mark-btn"
            disabled={!hasDoc}
            onClick={() => onAddMark('cross')}
            title="Add Cross at clicked/hovered position (X)"
          >
            <span className="mark-glyph" style={{ color: activeColor }}>
              ✗
            </span>
            <span>Cross</span>
            <kbd>X</kbd>
          </button>
          <button
            type="button"
            className="tb-btn mark-btn"
            disabled={!hasDoc}
            onClick={onAddComment}
            title="Add Text Comment at clicked/hovered position (C)"
          >
            <span className="mark-glyph" style={{ color: activeColor }}>
              T
            </span>
            <span>Comment</span>
            <kbd>C</kbd>
          </button>
        </div>

        <div className="tb-divider" />

        <div className="toolbar-group review-group">
          <span className="tb-label">Review:</span>
          {REVIEW_GRADES.map((grade, idx) => (
            <button
              key={grade}
              type="button"
              className={`tb-btn review-btn ${
                activeReviewGrade === grade ? 'active' : ''
              }`}
              disabled={!hasDoc}
              onClick={() => onSetReview(grade)}
              title={`Set overall review "${grade}" at top-right of Page 1 (⇧${idx + 1}). Click again to clear.`}
            >
              <span>{grade}</span>
              <kbd>⇧{idx + 1}</kbd>
            </button>
          ))}
          <button
            type="button"
            className={`tb-btn review-btn placeholder-btn ${
              activeReviewGrade === 'None' ? 'active' : ''
            }`}
            disabled={!hasDoc}
            onClick={() => onSetReview('None')}
            title="Mark as graded without placing a visible stamp (for below A) (⇧5). Click again to clear."
          >
            <span>No Stamp</span>
            <kbd>⇧5</kbd>
          </button>
        </div>

        <div className="tb-divider" />

        <div className="toolbar-group color-group" title="Annotation color">
          {DEFAULT_COLORS.map((c) => (
            <button
              key={c.value}
              type="button"
              className={`color-swatch ${activeColor === c.value ? 'active' : ''}`}
              style={{ backgroundColor: c.value }}
              title={c.name}
              onClick={() => onChangeColor(c.value)}
            />
          ))}
        </div>

        <div className="tb-divider" />

        <div
          className="toolbar-group font-size-group"
          title="Font size (normalized to A4 paper; also updates selected comment/review)"
        >
          <span className="tb-label">A4 Font:</span>
          <button
            type="button"
            className="tb-btn icon-btn"
            onClick={() => onChangeFontSize(Math.max(8, fontSizeA4 - 2))}
            title="Decrease font size"
          >
            A−
          </button>
          <select
            className="font-select"
            value={fontSizeA4}
            onChange={(e) => onChangeFontSize(Number(e.target.value))}
          >
            {!FONT_SIZE_PRESETS.includes(
              fontSizeA4 as (typeof FONT_SIZE_PRESETS)[number]
            ) && <option value={fontSizeA4}>{fontSizeA4} pt</option>}
            {FONT_SIZE_PRESETS.map((sz) => (
              <option key={sz} value={sz}>
                {sz} pt
              </option>
            ))}
          </select>
          <button
            type="button"
            className="tb-btn icon-btn"
            onClick={() => onChangeFontSize(Math.min(48, fontSizeA4 + 2))}
            title="Increase font size"
          >
            A+
          </button>
        </div>
      </div>
    </header>
  );
};
