import React, { useMemo, useState } from 'react';
import { FolderPdfEntry, ReviewGrade } from '../types/annotations';
import type {
  MoodleAssignment,
  MoodleCourse,
  MoodleGroup,
} from '../types/electron';

type GradeFilter = 'all' | 'ungraded' | 'graded';

interface StudentSubmissionGroup {
  key: string;
  label: string;
  subtitle: string;
  files: FolderPdfEntry[];
  reviewGrade: ReviewGrade | null;
}

interface SidebarProps {
  folderPath: string | null;
  files: FolderPdfEntry[];
  currentFilePath: string | null;
  fileReviewGrades: Record<string, ReviewGrade | null>;
  unuploadedFiles?: Record<string, boolean>;
  currentFileDirty?: boolean;
  isScanningGrades: boolean;
  onSelectFile: (filePath: string) => void;
  onPrevFile: () => void;
  onNextFile: () => void;
  // Optional Moodle organized workspace selector
  courses?: MoodleCourse[];
  selectedCourseId?: number;
  assignments?: MoodleAssignment[];
  selectedAssignmentId?: number;
  groups?: MoodleGroup[];
  selectedGroupId?: number;
  onSelectCourse?: (courseId: number) => void;
  onSelectAssignment?: (assignmentId: number) => void;
  onSelectGroup?: (groupId: number) => void;
  onOpenPullMoodle?: () => void;
}

function getSubmissionGroupInfo(entry: FolderPdfEntry): {
  key: string;
  label: string;
  subtitle: string;
} {
  const rel = entry.relativePath;
  const lastSlash = rel.lastIndexOf('/');
  if (lastSlash < 0) {
    // Standalone PDF directly in root folder
    return { key: entry.path, label: entry.name, subtitle: '' };
  }
  const dirRel = rel.slice(0, lastSlash);
  const segments = dirRel.split('/');
  const leafDir = segments[segments.length - 1];
  const moodleMatch = leafDir.match(
    /^(.+?)_\d+_assignsubmission_(?:file|onlinetext)$/
  );
  if (moodleMatch) {
    return {
      key: dirRel,
      label: moodleMatch[1],
      subtitle: segments.length > 1 ? segments.slice(0, -1).join('/') : '',
    };
  }
  return { key: dirRel, label: leafDir, subtitle: dirRel };
}

export const Sidebar: React.FC<SidebarProps> = ({
  folderPath,
  files,
  currentFilePath,
  fileReviewGrades,
  unuploadedFiles = {},
  currentFileDirty = false,
  isScanningGrades,
  onSelectFile,
  onPrevFile,
  onNextFile,
  courses = [],
  selectedCourseId = 0,
  assignments = [],
  selectedAssignmentId = 0,
  groups = [],
  selectedGroupId = 0,
  onSelectCourse,
  onSelectAssignment,
  onSelectGroup,
  onOpenPullMoodle,
}) => {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<GradeFilter>('all');

  const studentGroups = useMemo<StudentSubmissionGroup[]>(() => {
    const map = new Map<string, StudentSubmissionGroup>();
    for (const file of files) {
      const info = getSubmissionGroupInfo(file);
      let group = map.get(info.key);
      if (!group) {
        group = {
          key: info.key,
          label: info.label,
          subtitle: info.subtitle,
          files: [],
          reviewGrade: null,
        };
        map.set(info.key, group);
      }
      group.files.push(file);
      const fileGrade = fileReviewGrades[file.path] ?? null;
      // Prefer a visible grade over 'None' placeholder if multiple PDFs have reviews
      if (
        fileGrade &&
        (!group.reviewGrade ||
          (group.reviewGrade === 'None' && fileGrade !== 'None'))
      ) {
        group.reviewGrade = fileGrade;
      }
    }
    return Array.from(map.values());
  }, [files, fileReviewGrades]);

  const counts = useMemo(() => {
    let graded = 0;
    for (const g of studentGroups) {
      if (g.reviewGrade) graded++;
    }
    return {
      total: studentGroups.length,
      graded,
      ungraded: studentGroups.length - graded,
    };
  }, [studentGroups]);

  const filteredGroups = useMemo(() => {
    const q = query.trim().toLowerCase();
    return studentGroups.filter((g) => {
      if (filter === 'graded' && !g.reviewGrade) return false;
      if (filter === 'ungraded' && g.reviewGrade) return false;
      if (!q) return true;
      return (
        g.label.toLowerCase().includes(q) ||
        g.files.some(
          (f) =>
            f.name.toLowerCase().includes(q) ||
            f.relativePath.toLowerCase().includes(q)
        )
      );
    });
  }, [studentGroups, filter, query]);

  const currentIdx = files.findIndex((f) => f.path === currentFilePath);
  const folderName = folderPath ? folderPath.split('/').pop() : 'Marking';
  const showWorkspacePicker =
    courses.length > 0 &&
    Boolean(onSelectCourse && onSelectAssignment && onSelectGroup);

  return (
    <aside className="sidebar">
      {showWorkspacePicker && (
        <div className="sidebar-workspace">
          <select
            className="sidebar-select"
            aria-label="Course"
            title="Course"
            value={selectedCourseId}
            onChange={(e) => onSelectCourse?.(Number(e.target.value))}
          >
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.shortname}
              </option>
            ))}
          </select>
          <select
            className="sidebar-select"
            aria-label="Assignment"
            title="Assignment"
            value={selectedAssignmentId}
            disabled={assignments.length === 0}
            onChange={(e) => onSelectAssignment?.(Number(e.target.value))}
          >
            {assignments.length === 0 && (
              <option value={0}>No assignments</option>
            )}
            {assignments.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <select
            className="sidebar-select"
            aria-label="Group"
            title="Group"
            value={selectedGroupId}
            onChange={(e) => onSelectGroup?.(Number(e.target.value))}
          >
            <option value={0}>All Groups</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="sidebar-header">
        <div className="sidebar-folder-name" title={folderPath ?? ''}>
          {folderName}
        </div>
        <div className="sidebar-counter">
          {isScanningGrades
            ? 'Scanning…'
            : `${counts.graded}/${counts.total} graded`}
        </div>
      </div>

      <div className="sidebar-nav">
        <button
          type="button"
          className="tb-btn sidebar-nav-btn"
          disabled={currentIdx <= 0}
          onClick={onPrevFile}
          title="Previous PDF (⌘[)"
        >
          ← Prev
        </button>
        <button
          type="button"
          className="tb-btn sidebar-nav-btn"
          disabled={currentIdx < 0 || currentIdx >= files.length - 1}
          onClick={onNextFile}
          title="Next PDF (⌘])"
        >
          Next →
        </button>
      </div>

      <div className="sidebar-filters">
        <button
          type="button"
          className={`filter-pill ${filter === 'all' ? 'active' : ''}`}
          onClick={() => setFilter('all')}
        >
          All ({counts.total})
        </button>
        <button
          type="button"
          className={`filter-pill ${filter === 'ungraded' ? 'active' : ''}`}
          onClick={() => setFilter('ungraded')}
        >
          Ungraded ({counts.ungraded})
        </button>
        <button
          type="button"
          className={`filter-pill ${filter === 'graded' ? 'active' : ''}`}
          onClick={() => setFilter('graded')}
        >
          Graded ({counts.graded})
        </button>
      </div>

      <div className="sidebar-search-wrap">
        <input
          type="text"
          className="sidebar-search"
          placeholder="Filter students or files…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <div className="sidebar-list">
        {filteredGroups.map((group) => {
          const isSingle = group.files.length === 1;
          const isGroupActive = group.files.some(
            (f) => f.path === currentFilePath
          );
          const hasUnuploaded = group.files.some(
            (f) =>
              Boolean(unuploadedFiles[f.path]) ||
              (currentFileDirty && f.path === currentFilePath)
          );

          if (isSingle) {
            const file = group.files[0];
            return (
              <button
                key={group.key}
                type="button"
                className={`sidebar-item ${isGroupActive ? 'active' : ''} ${
                  hasUnuploaded ? 'has-unuploaded' : ''
                }`}
                onClick={() => onSelectFile(file.path)}
                title={file.relativePath}
              >
                <div className="sidebar-item-main">
                  <span className="sidebar-item-name">{group.label}</span>
                  <div className="sidebar-group-badges">
                    {hasUnuploaded && (
                      <span
                        className="sidebar-unuploaded-pill"
                        title="Local edits not yet uploaded to Moodle"
                      >
                        Unuploaded
                      </span>
                    )}
                    {group.reviewGrade ? (
                      <span
                        className="sidebar-grade-pill graded"
                        title={
                          group.reviewGrade === 'None'
                            ? 'Graded (no visible stamp)'
                            : `Graded: ${group.reviewGrade}`
                        }
                      >
                        {group.reviewGrade === 'None'
                          ? '✓'
                          : group.reviewGrade.replace('!', '')}
                      </span>
                    ) : (
                      <span className="sidebar-grade-dot" title="Ungraded" />
                    )}
                  </div>
                </div>
                {group.label !== file.name && (
                  <div className="sidebar-item-dir">{file.name}</div>
                )}
              </button>
            );
          }

          // Multi-PDF student submission group
          return (
            <div
              key={group.key}
              className={`sidebar-group ${isGroupActive ? 'active' : ''} ${
                hasUnuploaded ? 'has-unuploaded' : ''
              }`}
            >
              <div className="sidebar-group-header">
                <span className="sidebar-item-name" title={group.label}>
                  {group.label}
                </span>
                <div className="sidebar-group-badges">
                  {hasUnuploaded && (
                    <span
                      className="sidebar-unuploaded-pill"
                      title="Local edits not yet uploaded to Moodle"
                    >
                      Unuploaded
                    </span>
                  )}
                  <span className="sidebar-count-pill">
                    {group.files.length} PDFs
                  </span>
                  {group.reviewGrade ? (
                    <span
                      className="sidebar-grade-pill graded"
                      title={
                        group.reviewGrade === 'None'
                          ? 'Graded (no visible stamp)'
                          : `Graded: ${group.reviewGrade}`
                      }
                    >
                      {group.reviewGrade === 'None'
                        ? '✓'
                        : group.reviewGrade.replace('!', '')}
                    </span>
                  ) : (
                    <span className="sidebar-grade-dot" title="Ungraded" />
                  )}
                </div>
              </div>
              <div className="sidebar-group-files">
                {group.files.map((file) => {
                  const active = file.path === currentFilePath;
                  return (
                    <button
                      key={file.path}
                      type="button"
                      className={`sidebar-subitem ${active ? 'active' : ''}`}
                      onClick={() => onSelectFile(file.path)}
                      title={file.relativePath}
                    >
                      <span className="sidebar-subitem-name">{file.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
        {filteredGroups.length === 0 && (
          <div className="sidebar-empty">
            {files.length === 0 ? (
              <div className="sidebar-empty-pull">
                <div>No submissions downloaded yet</div>
                {onOpenPullMoodle && (
                  <button
                    type="button"
                    className="tb-btn primary"
                    onClick={onOpenPullMoodle}
                  >
                    Pull from Moodle…
                  </button>
                )}
              </div>
            ) : (
              'No matching submissions'
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
