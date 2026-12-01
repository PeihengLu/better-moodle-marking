import React, { useEffect, useMemo, useState } from 'react';
import type {
  MoodleAssignment,
  MoodleCourse,
  MoodleStudentGradeInfo,
} from '../types/electron';

const OXFORD_CS_SCALE: { value: number; label: string }[] = [
  { value: 10, label: 'A+' },
  { value: 9, label: 'A' },
  { value: 8, label: 'A-' },
  { value: 7, label: 'B+' },
  { value: 6, label: 'B' },
  { value: 5, label: 'B-' },
  { value: 4, label: 'C+' },
  { value: 3, label: 'C' },
  { value: 2, label: 'D' },
  { value: 1, label: 'N' },
];

function normalizeName(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[łŁ]/g, 'l')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function extractStudentHintFromPath(filePath: string | null): string | null {
  if (!filePath) return null;
  const parts = filePath.split(/[/\\]/);
  for (let i = parts.length - 2; i >= 0; i--) {
    const m = parts[i].match(/^(.+?)_\d+_assignsubmission_(?:file|onlinetext)$/);
    if (m) return m[1];
  }
  return null;
}

function formatGradeDisplay(
  rawGrade: string | null,
  assignmentGradeMax: number | undefined
): string {
  if (rawGrade === null) return 'Not graded';
  const num = Number(rawGrade);
  if (!Number.isFinite(num)) return rawGrade;
  if (assignmentGradeMax !== undefined && assignmentGradeMax < 0) {
    const rounded = Math.round(num);
    const match = OXFORD_CS_SCALE.find((s) => s.value === rounded);
    return match ? match.label : String(rounded);
  }
  return String(Number(num.toFixed(2)));
}

interface StudentGradePanelProps {
  isOpen: boolean;
  currentFilePath: string | null;
  /** All PDF paths belonging to the currently open student's submission folder */
  studentFilePaths: string[];
  isDirty: boolean;
  hasNextStudent: boolean;
  isConfigured: boolean;
  courses: MoodleCourse[];
  selectedCourseId: number;
  assignments: MoodleAssignment[];
  selectedAssignmentId: number;
  students: MoodleStudentGradeInfo[];
  loadingStudents: boolean;
  onSelectCourse: (courseId: number) => void;
  onSelectAssignment: (assignmentId: number) => void;
  onStudentGradeUpdated: (userid: number, grade: string) => void;
  onSaveBeforeUpload: () => Promise<boolean>;
  onFilesUploaded?: (filePaths: string[]) => void;
  onNextStudent: () => void;
  onOpenSetup: () => void;
  onClose: () => void;
  onToast: (msg: string) => void;
}

export const StudentGradePanel: React.FC<StudentGradePanelProps> = ({
  isOpen,
  currentFilePath,
  studentFilePaths,
  isDirty,
  hasNextStudent,
  isConfigured,
  courses,
  selectedCourseId,
  assignments,
  selectedAssignmentId,
  students,
  loadingStudents,
  onSelectCourse,
  onSelectAssignment,
  onStudentGradeUpdated,
  onSaveBeforeUpload,
  onFilesUploaded,
  onNextStudent,
  onOpenSetup,
  onClose,
  onToast,
}) => {
  const [selectedStudentId, setSelectedStudentId] = useState<number>(0);
  const [showStudentPicker, setShowStudentPicker] = useState(false);
  const [showContextPicker, setShowContextPicker] = useState(false);
  const [studentQuery, setStudentQuery] = useState('');
  const [gradeInput, setGradeInput] = useState('');
  const [feedbackComment, setFeedbackComment] = useState('');
  const [attachPdf, setAttachPdf] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const folderStudentHint = useMemo(
    () => extractStudentHintFromPath(currentFilePath),
    [currentFilePath]
  );

  // Auto-match student whenever the opened PDF or student roster changes
  useEffect(() => {
    setStatusMsg(null);
    setErrorMsg(null);
    setFeedbackComment('');

    if (students.length === 0) {
      setSelectedStudentId(0);
      return;
    }

    if (folderStudentHint) {
      const normHint = normalizeName(folderStudentHint);
      const exact = students.find((s) => normalizeName(s.fullname) === normHint);
      const partial =
        exact ??
        students.find(
          (s) =>
            normalizeName(s.fullname).includes(normHint) ||
            normHint.includes(normalizeName(s.fullname))
        );
      if (partial) {
        setSelectedStudentId(partial.userid);
        setShowStudentPicker(false);
        return;
      }
      // Folder hint exists but didn't match any student in this assignment
      setShowStudentPicker(true);
    }

    if (!students.some((s) => s.userid === selectedStudentId)) {
      setSelectedStudentId(students[0].userid);
    }
  }, [currentFilePath, folderStudentHint, students]);

  const selectedCourse = useMemo(
    () => courses.find((c) => c.id === selectedCourseId) ?? null,
    [courses, selectedCourseId]
  );

  const selectedAssignment = useMemo(
    () => assignments.find((a) => a.id === selectedAssignmentId) ?? null,
    [assignments, selectedAssignmentId]
  );

  const selectedStudent = useMemo(
    () => students.find((s) => s.userid === selectedStudentId) ?? null,
    [students, selectedStudentId]
  );

  useEffect(() => {
    if (!selectedStudent) {
      setGradeInput('');
      return;
    }
    if (selectedStudent.currentGrade !== null) {
      const parsed = Number(selectedStudent.currentGrade);
      setGradeInput(
        Number.isFinite(parsed)
          ? String(Number(parsed.toFixed(2)))
          : selectedStudent.currentGrade
      );
    } else {
      setGradeInput('');
    }
  }, [selectedStudent]);

  const filteredStudents = useMemo(() => {
    const q = studentQuery.trim().toLowerCase();
    if (!q) return students;
    return students.filter(
      (s) =>
        s.fullname.toLowerCase().includes(q) ||
        s.email.toLowerCase().includes(q)
    );
  }, [students, studentQuery]);

  const handleSubmit = async (advanceNext: boolean) => {
    if (!window.markpdf?.moodle || !selectedAssignmentId || !selectedStudentId) {
      return;
    }
    const numericGrade = Number(gradeInput);
    if (gradeInput.trim() === '' || Number.isNaN(numericGrade)) {
      setErrorMsg('Please select a grade first.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      let pdfsToUpload: string[] = [];
      if (attachPdf && studentFilePaths.length > 0) {
        if (isDirty) {
          const ok = await onSaveBeforeUpload();
          if (!ok) {
            setErrorMsg('Could not save PDF before uploading.');
            setSubmitting(false);
            return;
          }
        }
        pdfsToUpload = studentFilePaths;
      }

      const res = await window.markpdf.moodle.submitGrade({
        assignmentId: selectedAssignmentId,
        userid: selectedStudentId,
        grade: numericGrade,
        feedbackComment,
        pdfFilePaths: pdfsToUpload,
      });

      onStudentGradeUpdated(selectedStudentId, String(numericGrade));
      if (pdfsToUpload.length > 0) {
        onFilesUploaded?.(pdfsToUpload);
      }
      const label = formatGradeDisplay(
        String(numericGrade),
        selectedAssignment?.grade
      );
      const msg =
        res.uploadedCount > 1
          ? `Submitted ${label} + ${res.uploadedCount} PDFs for ${selectedStudent?.fullname}`
          : res.uploadedCount === 1
            ? `Submitted ${label} + PDF for ${selectedStudent?.fullname}`
            : `Submitted ${label} for ${selectedStudent?.fullname}`;
      setStatusMsg(msg);
      onToast(msg);

      if (advanceNext && hasNextStudent) {
        onNextStudent();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleUploadPartial = async (advanceNext: boolean) => {
    if (!window.markpdf?.moodle || !selectedAssignmentId || !selectedStudentId) {
      return;
    }
    if (studentFilePaths.length === 0) {
      setErrorMsg('Open a PDF first to upload a partially marked file.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      if (isDirty) {
        const ok = await onSaveBeforeUpload();
        if (!ok) {
          setErrorMsg('Could not save PDF before uploading.');
          setSubmitting(false);
          return;
        }
      }

      const res = await window.markpdf.moodle.submitGrade({
        assignmentId: selectedAssignmentId,
        userid: selectedStudentId,
        grade: -1, // Moodle sentinel: no grade (partially marked)
        feedbackComment,
        pdfFilePaths: studentFilePaths,
      });

      onFilesUploaded?.(studentFilePaths);
      const msg =
        res.uploadedCount > 1
          ? `Uploaded ${res.uploadedCount} partially marked PDFs (no grade) for ${selectedStudent?.fullname}`
          : `Uploaded partially marked PDF (no grade) for ${selectedStudent?.fullname}`;
      setStatusMsg(msg);
      onToast(msg);

      if (advanceNext && hasNextStudent) {
        onNextStudent();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  const isScaleAssignment =
    selectedAssignment !== null && selectedAssignment.grade < 0;

  return (
    <aside className="moodle-drawer" onClick={(e) => e.stopPropagation()}>
      <div className="moodle-header">
        <div className="moodle-title">Student Grade</div>
        <button
          type="button"
          className="tb-btn icon-btn"
          onClick={onClose}
          title="Close grading panel"
        >
          ×
        </button>
      </div>

      <div className="moodle-body">
        {!isConfigured ? (
          <div className="moodle-section">
            <p className="moodle-hint">
              Connect your Moodle account to submit grades and marked PDFs
              directly for each student.
            </p>
            <button
              type="button"
              className="tb-btn primary moodle-full-btn"
              onClick={onOpenSetup}
            >
              Configure Moodle…
            </button>
          </div>
        ) : (
          <div className="moodle-section">
            {/* Compact assignment context header */}
            <div className="grade-context-bar">
              <div className="grade-context-text">
                <div className="grade-context-course">
                  {selectedCourse?.shortname ?? 'No course'}
                </div>
                <div
                  className="grade-context-assign"
                  title={selectedAssignment?.name ?? ''}
                >
                  {selectedAssignment?.name ?? 'Select assignment'}
                </div>
              </div>
              <button
                type="button"
                className="link-btn"
                onClick={() => setShowContextPicker((s) => !s)}
              >
                {showContextPicker ? 'Done' : 'Change'}
              </button>
            </div>

            {showContextPicker && (
              <div className="grade-context-picker">
                <label className="moodle-field">
                  <span>Course</span>
                  <select
                    value={selectedCourseId}
                    onChange={(e) => onSelectCourse(Number(e.target.value))}
                  >
                    {courses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.shortname} — {c.fullname}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="moodle-field">
                  <span>Assignment</span>
                  <select
                    value={selectedAssignmentId}
                    onChange={(e) => onSelectAssignment(Number(e.target.value))}
                  >
                    {assignments.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}

            {/* Focused Student Info Card */}
            {loadingStudents ? (
              <div className="moodle-hint">Loading student info…</div>
            ) : selectedStudent ? (
              <div className="student-card">
                <div className="student-card-top">
                  <div>
                    <div className="student-card-name">
                      {selectedStudent.fullname}
                    </div>
                    {selectedStudent.email && (
                      <div className="student-card-email">
                        {selectedStudent.email}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => setShowStudentPicker((s) => !s)}
                  >
                    {showStudentPicker ? 'Hide' : 'Switch'}
                  </button>
                </div>

                <div className="student-card-badges">
                  <span
                    className={`student-pill ${
                      selectedStudent.submitted ? 'ok' : 'muted'
                    }`}
                  >
                    {selectedStudent.submitted ? 'Submitted' : 'No submission'}
                  </span>
                  <span
                    className={`student-pill ${
                      selectedStudent.currentGrade !== null ? 'graded' : 'muted'
                    }`}
                  >
                    Moodle:{' '}
                    <strong>
                      {formatGradeDisplay(
                        selectedStudent.currentGrade,
                        selectedAssignment?.grade
                      )}
                    </strong>
                  </span>
                </div>
              </div>
            ) : (
              <div className="moodle-hint">No student selected.</div>
            )}

            {showStudentPicker && students.length > 0 && (
              <div className="grade-context-picker">
                <input
                  type="text"
                  className="sidebar-search"
                  placeholder="Search student…"
                  value={studentQuery}
                  onChange={(e) => setStudentQuery(e.target.value)}
                />
                <select
                  className="moodle-select-inline"
                  value={selectedStudentId}
                  onChange={(e) => {
                    setSelectedStudentId(Number(e.target.value));
                    setShowStudentPicker(false);
                  }}
                >
                  {filteredStudents.map((s) => (
                    <option key={s.userid} value={s.userid}>
                      {s.fullname}
                      {s.currentGrade !== null
                        ? ` [${formatGradeDisplay(
                            s.currentGrade,
                            selectedAssignment?.grade
                          )}]`
                        : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Grading Controls */}
            <div className="moodle-field">
              <span>
                Grade
                {selectedAssignment && selectedAssignment.grade > 0
                  ? ` (out of ${selectedAssignment.grade})`
                  : ''}
              </span>
              {isScaleAssignment ? (
                <div className="grade-grid">
                  {OXFORD_CS_SCALE.map((item) => {
                    const active =
                      gradeInput !== '' &&
                      Math.round(Number(gradeInput)) === item.value;
                    return (
                      <button
                        key={item.value}
                        type="button"
                        className={`grade-cell ${active ? 'active' : ''}`}
                        onClick={() => setGradeInput(String(item.value))}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <input
                  type="number"
                  step="0.5"
                  placeholder="Enter score"
                  value={gradeInput}
                  onChange={(e) => setGradeInput(e.target.value)}
                />
              )}
            </div>

            <label className="moodle-field">
              <span>Feedback comment (optional)</span>
              <textarea
                rows={3}
                spellCheck={true}
                placeholder="Optional note shown in Moodle…"
                value={feedbackComment}
                onChange={(e) => setFeedbackComment(e.target.value)}
              />
            </label>

            <label className="moodle-checkbox">
              <input
                type="checkbox"
                checked={attachPdf && studentFilePaths.length > 0}
                disabled={studentFilePaths.length === 0}
                onChange={(e) => setAttachPdf(e.target.checked)}
              />
              <span>
                {studentFilePaths.length > 1
                  ? `Attach all ${studentFilePaths.length} marked PDFs`
                  : studentFilePaths.length === 1
                    ? `Attach marked PDF (${studentFilePaths[0].split(/[/\\]/).pop()})`
                    : 'Attach marked PDF (no PDF open)'}
              </span>
            </label>

            {attachPdf && studentFilePaths.length > 1 && (
              <ul className="grade-attach-list">
                {studentFilePaths.map((p) => (
                  <li key={p} title={p}>
                    {p.split(/[/\\]/).pop()}
                  </li>
                ))}
              </ul>
            )}

            <div className="grade-submit-actions">
              <button
                type="button"
                className="tb-btn primary moodle-full-btn"
                disabled={
                  submitting || !selectedAssignmentId || !selectedStudentId
                }
                onClick={() => handleSubmit(false)}
              >
                {submitting ? 'Submitting…' : 'Submit to Moodle'}
              </button>
              {hasNextStudent && (
                <button
                  type="button"
                  className="tb-btn moodle-full-btn"
                  disabled={
                    submitting || !selectedAssignmentId || !selectedStudentId
                  }
                  onClick={() => handleSubmit(true)}
                >
                  Submit &amp; Next Student →
                </button>
              )}
              <button
                type="button"
                className="tb-btn moodle-full-btn"
                disabled={
                  submitting ||
                  !selectedAssignmentId ||
                  !selectedStudentId ||
                  studentFilePaths.length === 0
                }
                title="Upload marked PDF(s) as feedback without assigning a grade, so co-tutors can pull and finish marking"
                onClick={() => handleUploadPartial(false)}
              >
                {submitting
                  ? 'Uploading…'
                  : 'Upload Partial Mark Only (No Grade)'}
              </button>
            </div>

            {errorMsg && <div className="moodle-alert error">{errorMsg}</div>}
            {statusMsg && (
              <div className="moodle-alert success">{statusMsg}</div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
