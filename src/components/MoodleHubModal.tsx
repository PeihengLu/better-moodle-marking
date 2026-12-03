import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  MoodleAssignment,
  MoodleAttendanceActivity,
  MoodleAttendanceSessionDetail,
  MoodleAttendanceSessionSummary,
  MoodleConfig,
  MoodleCourse,
  MoodleGroup,
  MoodlePullResult,
  MoodlePullStatusFilter,
  MoodleSiteInfo,
} from '../types/electron';

export type MoodleHubTab = 'pull' | 'attendance' | 'settings';

interface MoodleHubModalProps {
  isOpen: boolean;
  initialTab?: MoodleHubTab;
  courses: MoodleCourse[];
  selectedCourseId: number;
  assignments: MoodleAssignment[];
  selectedAssignmentId: number;
  courseGroups: MoodleGroup[];
  myUserId: number;
  loadingCourses: boolean;
  onSelectCourse: (courseId: number) => void;
  onSelectAssignment: (assignmentId: number) => void;
  onConfigSaved: () => Promise<void>;
  onOpenPulledFolder: (folderPath: string, pulledGroupId?: number) => Promise<void>;
  onClose: () => void;
  onToast: (msg: string) => void;
}

function formatDateTime(unixSec: number): string {
  if (!unixSec) return '';
  return new Date(unixSec * 1000).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const MoodleHubModal: React.FC<MoodleHubModalProps> = ({
  isOpen,
  initialTab = 'pull',
  courses,
  selectedCourseId,
  assignments,
  selectedAssignmentId,
  courseGroups,
  myUserId,
  loadingCourses,
  onSelectCourse,
  onSelectAssignment,
  onConfigSaved,
  onOpenPulledFolder,
  onClose,
  onToast,
}) => {
  const [tab, setTab] = useState<MoodleHubTab>(initialTab);
  const [config, setConfig] = useState<MoodleConfig>({
    baseUrl: '',
    mobileToken: '',
    attendanceToken: '',
  });

  // Settings tab
  const [testingConn, setTestingConn] = useState(false);
  const [siteInfo, setSiteInfo] = useState<MoodleSiteInfo | null>(null);
  const [connError, setConnError] = useState<string | null>(null);

  // Pull tab
  const [selectedGroupIds, setSelectedGroupIds] = useState<number[]>([]);
  const [pullStatusFilter, setPullStatusFilter] =
    useState<MoodlePullStatusFilter>('requires_grading');
  const [preferFeedbackFiles, setPreferFeedbackFiles] = useState(true);
  const [overwriteExisting, setOverwriteExisting] = useState(false);
  const [pullDestDir, setPullDestDir] = useState('');
  const [pulling, setPulling] = useState(false);
  const [pullResult, setPullResult] = useState<MoodlePullResult | null>(null);
  const [pullError, setPullError] = useState<string | null>(null);

  // Attendance tab
  const [attActivities, setAttActivities] = useState<MoodleAttendanceActivity[]>(
    []
  );
  const [selectedAttId, setSelectedAttId] = useState(0);
  const [attSessions, setAttSessions] = useState<
    MoodleAttendanceSessionSummary[]
  >([]);
  const [selectedSessionId, setSelectedSessionId] = useState(0);
  const [sessionDetail, setSessionDetail] =
    useState<MoodleAttendanceSessionDetail | null>(null);
  const [attQuery, setAttQuery] = useState('');
  const [loadingAtt, setLoadingAtt] = useState(false);
  const [updatingStudentId, setUpdatingStudentId] = useState<number | null>(
    null
  );
  const [attError, setAttError] = useState<string | null>(null);
  const [syncingObsidian, setSyncingObsidian] = useState(false);
  const [obsidianSyncMsg, setObsidianSyncMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !window.markpdf?.moodle) return;
    (async () => {
      const cfg = await window.markpdf!.moodle.loadConfig();
      setConfig(cfg);
      if (cfg.markingRootDir) {
        setPullDestDir(cfg.markingRootDir);
      }
      if (!cfg.baseUrl || !cfg.mobileToken) {
        setTab('settings');
      } else {
        setTab(initialTab);
      }
    })();
  }, [isOpen, initialTab]);

  // Reset selected groups when course changes
  useEffect(() => {
    setSelectedGroupIds([]);
  }, [selectedCourseId]);

  // Load attendance activities when course changes or Attend tab opens
  const loadAttendanceActivities = useCallback(async () => {
    if (!selectedCourseId || !window.markpdf?.moodle) return;
    setAttError(null);
    try {
      const atts =
        await window.markpdf.moodle.listAttendanceActivities(selectedCourseId);
      setAttActivities(atts);
      if (atts.length > 0) {
        const pref =
          config.defaultAttendanceId &&
          atts.find((a) => a.id === config.defaultAttendanceId);
        setSelectedAttId(pref ? pref.id : atts[0].id);
      } else {
        setSelectedAttId(0);
        setAttSessions([]);
        setSessionDetail(null);
      }
    } catch (err) {
      setAttError(err instanceof Error ? err.message : String(err));
    }
  }, [selectedCourseId, config.defaultAttendanceId]);

  useEffect(() => {
    if (!isOpen || tab !== 'attendance') return;
    loadAttendanceActivities();
  }, [isOpen, tab, loadAttendanceActivities]);

  useEffect(() => {
    if (!isOpen || tab !== 'attendance' || !selectedAttId || !window.markpdf?.moodle)
      return;
    window.markpdf.moodle.saveConfig({ defaultAttendanceId: selectedAttId });
    setLoadingAtt(true);
    setAttError(null);
    (async () => {
      try {
        const sessions =
          await window.markpdf!.moodle.listAttendanceSessions(selectedAttId);
        setAttSessions(sessions);
        if (sessions.length > 0) {
          setSelectedSessionId(sessions[0].id);
        } else {
          setSelectedSessionId(0);
          setSessionDetail(null);
        }
      } catch (err) {
        setAttError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoadingAtt(false);
      }
    })();
  }, [isOpen, tab, selectedAttId]);

  useEffect(() => {
    if (
      !isOpen ||
      tab !== 'attendance' ||
      !selectedSessionId ||
      !window.markpdf?.moodle
    ) {
      return;
    }
    setLoadingAtt(true);
    setAttError(null);
    (async () => {
      try {
        const detail =
          await window.markpdf!.moodle.getAttendanceSession(selectedSessionId);
        setSessionDetail(detail);
      } catch (err) {
        setAttError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoadingAtt(false);
      }
    })();
  }, [isOpen, tab, selectedSessionId]);

  const handleSaveAndTest = async () => {
    if (!window.markpdf?.moodle) return;
    setTestingConn(true);
    setConnError(null);
    setSiteInfo(null);
    try {
      const saved = await window.markpdf.moodle.saveConfig(config);
      setConfig(saved);
      const info = await window.markpdf.moodle.testConnection(saved);
      setSiteInfo(info);
      onToast(`Connected as ${info.fullname}`);
      await onConfigSaved();
    } catch (err) {
      setConnError(err instanceof Error ? err.message : String(err));
    } finally {
      setTestingConn(false);
    }
  };

  const handleChoosePullFolder = async () => {
    if (!window.markpdf?.moodle) return;
    const chosen = await window.markpdf.moodle.chooseFolder();
    if (chosen) {
      setPullDestDir(chosen);
      const saved = await window.markpdf.moodle.saveConfig({
        markingRootDir: chosen,
      });
      setConfig(saved);
      await onConfigSaved();
    }
  };

  const toggleGroupId = (gid: number) => {
    setSelectedGroupIds((prev) =>
      prev.includes(gid) ? prev.filter((id) => id !== gid) : [...prev, gid]
    );
  };

  const handlePullSubmissions = async () => {
    if (!window.markpdf?.moodle || !selectedCourseId || !selectedAssignmentId) {
      return;
    }
    let dest = pullDestDir || config.markingRootDir || '';
    if (!dest) {
      const chosen = await window.markpdf.moodle.chooseFolder();
      if (!chosen) return;
      dest = chosen;
      setPullDestDir(chosen);
      await window.markpdf.moodle.saveConfig({ markingRootDir: chosen });
    }

    const courseObj = courses.find((c) => c.id === selectedCourseId);
    const assignObj = assignments.find((a) => a.id === selectedAssignmentId);

    setPulling(true);
    setPullError(null);
    setPullResult(null);
    try {
      const res = await window.markpdf.moodle.pullSubmissions({
        courseId: selectedCourseId,
        assignmentId: selectedAssignmentId,
        groupIds: selectedGroupIds,
        destDir: dest,
        courseShortname: courseObj?.shortname,
        assignmentName: assignObj?.name,
        statusFilter: pullStatusFilter,
        preferFeedbackFiles,
        overwriteExisting,
      });
      setPullResult(res);
      const partialNote =
        res.downloadedPartialStudents > 0
          ? `, ${res.downloadedPartialStudents} partially marked`
          : '';
      if (res.downloadedStudents === 0 && res.skippedExisting > 0) {
        onToast(
          `No new submissions (${res.skippedExisting} already downloaded)`
        );
      } else {
        onToast(
          `Pulled ${res.downloadedStudents} new${partialNote} (${res.skippedExisting} skipped)`
        );
      }
      const pulledGroupId =
        selectedGroupIds.length === 1 ? selectedGroupIds[0] : 0;
      await onOpenPulledFolder(res.destDir, pulledGroupId);
      onClose();
    } catch (err) {
      setPullError(err instanceof Error ? err.message : String(err));
    } finally {
      setPulling(false);
    }
  };

  const handleMarkAttendance = async (studentId: number, statusId: number) => {
    if (!window.markpdf?.moodle || !sessionDetail || !myUserId) return;
    setUpdatingStudentId(studentId);
    setAttError(null);
    try {
      await window.markpdf.moodle.updateAttendanceStatus({
        sessionId: sessionDetail.id,
        studentId,
        takenById: myUserId,
        statusId,
        statusSet: sessionDetail.statusset,
      });
      setSessionDetail((prev) =>
        prev
          ? {
              ...prev,
              users: prev.users.map((u) =>
                u.id === studentId ? { ...u, currentStatusId: statusId } : u
              ),
            }
          : prev
      );
    } catch (err) {
      setAttError(err instanceof Error ? err.message : String(err));
    } finally {
      setUpdatingStudentId(null);
    }
  };

  const handleSyncFromObsidian = async () => {
    if (!window.markpdf?.moodle || !myUserId) return;
    setAttError(null);
    setObsidianSyncMsg(null);
    const filePath = await window.markpdf.moodle.pickMarkdownFile();
    if (!filePath) return;
    setSyncingObsidian(true);
    try {
      const res = await window.markpdf.moodle.syncAttendanceFromObsidian({
        filePath,
        takenById: myUserId,
      });
      const summary = [
        `Pushed ${res.totalUpdated} update(s)`,
        res.totalUnchanged ? `${res.totalUnchanged} unchanged` : null,
        res.totalSkippedEmpty
          ? `${res.totalSkippedEmpty} empty session(s) skipped`
          : null,
      ]
        .filter(Boolean)
        .join(' · ');
      setObsidianSyncMsg(summary);
      if (selectedSessionId) {
        const refreshed =
          await window.markpdf.moodle.getAttendanceSession(selectedSessionId);
        setSessionDetail(refreshed);
      }
    } catch (err) {
      setAttError(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncingObsidian(false);
    }
  };

  const filteredAttUsers = useMemo(() => {
    if (!sessionDetail) return [];
    const q = attQuery.trim().toLowerCase();
    if (!q) return sessionDetail.users;
    return sessionDetail.users.filter((u) =>
      u.fullname.toLowerCase().includes(q)
    );
  }, [sessionDetail, attQuery]);

  if (!isOpen) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="moodle-header">
          <div className="moodle-title">Moodle Workspace</div>
          <button
            type="button"
            className="tb-btn icon-btn"
            onClick={onClose}
            title="Close"
          >
            ×
          </button>
        </div>

        <div className="moodle-tabs">
          <button
            type="button"
            className={`moodle-tab ${tab === 'pull' ? 'active' : ''}`}
            onClick={() => setTab('pull')}
          >
            Pull Submissions
          </button>
          <button
            type="button"
            className={`moodle-tab ${tab === 'attendance' ? 'active' : ''}`}
            onClick={() => setTab('attendance')}
          >
            Attendance
          </button>
          <button
            type="button"
            className={`moodle-tab ${tab === 'settings' ? 'active' : ''}`}
            onClick={() => setTab('settings')}
          >
            Setup
          </button>
        </div>

        <div className="moodle-body modal-body">
          {tab === 'pull' && (
            <div className="moodle-section">
              <label className="moodle-field">
                <span>Course</span>
                <select
                  value={selectedCourseId}
                  disabled={loadingCourses}
                  onChange={(e) => onSelectCourse(Number(e.target.value))}
                >
                  {courses.length === 0 && (
                    <option value={0}>
                      {loadingCourses
                        ? 'Loading courses…'
                        : 'Configure Setup first'}
                    </option>
                  )}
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
                  disabled={assignments.length === 0}
                  onChange={(e) => onSelectAssignment(Number(e.target.value))}
                >
                  {assignments.length === 0 && (
                    <option value={0}>No assignments found</option>
                  )}
                  {assignments.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>

              <div className="moodle-field">
                <span>
                  Classes / Groups{' '}
                  <em className="moodle-hint-inline">
                    (
                    {selectedGroupIds.length === 0
                      ? 'all students'
                      : `${selectedGroupIds.length} selected`}
                    )
                  </em>
                </span>
                {courseGroups.length === 0 ? (
                  <div className="moodle-hint">
                    No groups found in this course (will pull all submissions).
                  </div>
                ) : (
                  <div className="moodle-group-chips">
                    {courseGroups.map((g) => {
                      const active = selectedGroupIds.includes(g.id);
                      return (
                        <button
                          key={g.id}
                          type="button"
                          className={`group-chip ${active ? 'active' : ''}`}
                          onClick={() => toggleGroupId(g.id)}
                        >
                          {g.name}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <label className="moodle-field">
                <span>Submission Filter</span>
                <select
                  value={pullStatusFilter}
                  onChange={(e) =>
                    setPullStatusFilter(e.target.value as MoodlePullStatusFilter)
                  }
                >
                  <option value="requires_grading">
                    Requires grading (ungraded + partially marked)
                  </option>
                  <option value="partially_marked">
                    Partially marked only (feedback file, no grade)
                  </option>
                  <option value="submitted">All submitted</option>
                  <option value="graded">Already graded</option>
                </select>
              </label>

              <label className="moodle-checkbox">
                <input
                  type="checkbox"
                  checked={preferFeedbackFiles}
                  onChange={(e) => setPreferFeedbackFiles(e.target.checked)}
                />
                <span>
                  Pull partially marked feedback PDFs when available (for
                  collaboration)
                </span>
              </label>

              <label className="moodle-checkbox">
                <input
                  type="checkbox"
                  checked={overwriteExisting}
                  onChange={(e) => setOverwriteExisting(e.target.checked)}
                />
                <span>
                  Re-download and overwrite existing local student folders
                  (off by default — only new/late submissions are downloaded)
                </span>
              </label>

              <div className="moodle-field">
                <span>Marking Root Folder</span>
                <div className="moodle-path-row">
                  <input
                    type="text"
                    readOnly
                    placeholder="Choose marking root folder…"
                    value={pullDestDir}
                  />
                  <button
                    type="button"
                    className="tb-btn"
                    onClick={handleChoosePullFolder}
                  >
                    Choose…
                  </button>
                </div>
                <div className="moodle-hint">
                  Organised into{' '}
                  <code>
                    &lt;root&gt;/
                    {courses.find((c) => c.id === selectedCourseId)?.shortname ||
                      'course'}
                    /
                    {assignments.find((a) => a.id === selectedAssignmentId)
                      ?.name || 'assignment'}
                    /&lt;group&gt;/
                  </code>
                </div>
              </div>

              <button
                type="button"
                className="tb-btn primary moodle-full-btn"
                disabled={pulling || !selectedCourseId || !selectedAssignmentId}
                onClick={handlePullSubmissions}
              >
                {pulling ? 'Pulling submissions…' : 'Pull Submissions & Open'}
              </button>

              <p className="moodle-hint">
                Auto-unzips &amp; flattens nested zips. Skips already-downloaded
                student folders so marked PDFs are never overwritten.
              </p>

              {pullError && <div className="moodle-alert error">{pullError}</div>}
              {pullResult && (
                <div className="moodle-alert success">
                  <div>
                    <strong>Pull complete</strong> (
                    {pullResult.totalMatchingSubmissions} matching)
                  </div>
                  <div>
                    Downloaded: {pullResult.downloadedStudents} student(s) (
                    {pullResult.downloadedFiles} file(s)) · Skipped:{' '}
                    {pullResult.skippedExisting}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'attendance' && (
            <div className="moodle-section">
              <div className="modal-row-2">
                <label className="moodle-field">
                  <span>Course</span>
                  <select
                    value={selectedCourseId}
                    disabled={loadingCourses}
                    onChange={(e) => onSelectCourse(Number(e.target.value))}
                  >
                    {courses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.shortname}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="moodle-field">
                  <span>Attendance Activity</span>
                  <select
                    value={selectedAttId}
                    disabled={attActivities.length === 0}
                    onChange={(e) => setSelectedAttId(Number(e.target.value))}
                  >
                    {attActivities.length === 0 && (
                      <option value={0}>No attendance activity</option>
                    )}
                    {attActivities.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="moodle-field">
                <span>Session</span>
                <select
                  value={selectedSessionId}
                  disabled={attSessions.length === 0}
                  onChange={(e) => setSelectedSessionId(Number(e.target.value))}
                >
                  {attSessions.length === 0 && (
                    <option value={0}>No sessions</option>
                  )}
                  {attSessions.map((s) => {
                    const groupName = courseGroups
                      .find((g) => g.id === s.groupid)
                      ?.name.replace(/\s*\(.*\)$/, '');
                    return (
                      <option key={s.id} value={s.id}>
                        {formatDateTime(s.sessdate)}
                        {groupName ? ` — ${groupName}` : ''}
                        {s.description ? ` (${s.description})` : ''}
                      </option>
                    );
                  })}
                </select>
              </label>

              <div className="moodle-path-row">
                <button
                  type="button"
                  className="tb-btn primary moodle-full-btn"
                  disabled={syncingObsidian || !myUserId}
                  onClick={handleSyncFromObsidian}
                  title="Pick an Obsidian Attendance - Class N.md file and push checked students to Moodle"
                >
                  {syncingObsidian
                    ? 'Syncing Obsidian → Moodle…'
                    : 'Sync from Obsidian (.md)…'}
                </button>
              </div>

              {obsidianSyncMsg && (
                <div className="moodle-alert success">{obsidianSyncMsg}</div>
              )}
              {attError && <div className="moodle-alert error">{attError}</div>}
              {loadingAtt && <div className="moodle-hint">Loading session…</div>}

              {sessionDetail && (
                <>
                  <input
                    type="text"
                    className="sidebar-search"
                    placeholder="Filter students…"
                    value={attQuery}
                    onChange={(e) => setAttQuery(e.target.value)}
                  />
                  <div className="att-student-list modal-att-list">
                    {filteredAttUsers.map((u) => (
                      <div key={u.id} className="att-student-row">
                        <span className="att-student-name" title={u.fullname}>
                          {u.fullname}
                        </span>
                        <div className="att-status-btns">
                          {sessionDetail.statuses.map((st) => {
                            const active = u.currentStatusId === st.id;
                            return (
                              <button
                                key={st.id}
                                type="button"
                                disabled={updatingStudentId === u.id}
                                className={`att-status-btn ${
                                  active ? 'active' : ''
                                }`}
                                title={st.description}
                                onClick={() => handleMarkAttendance(u.id, st.id)}
                              >
                                {st.acronym}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {tab === 'settings' && (
            <div className="moodle-section">
              <label className="moodle-field">
                <span>Moodle URL</span>
                <input
                  type="url"
                  placeholder="https://moodle.example.edu"
                  value={config.baseUrl}
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, baseUrl: e.target.value }))
                  }
                />
              </label>
              <label className="moodle-field">
                <span>Moodle mobile web service token</span>
                <input
                  type="password"
                  placeholder="Paste mobile web service token"
                  value={config.mobileToken}
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, mobileToken: e.target.value }))
                  }
                />
              </label>
              <label className="moodle-field">
                <span>Attendance service token</span>
                <input
                  type="password"
                  placeholder="Paste Attendance token"
                  value={config.attendanceToken}
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, attendanceToken: e.target.value }))
                  }
                />
              </label>
              <div className="moodle-field">
                <span>Marking Root Folder</span>
                <div className="moodle-path-row">
                  <input
                    type="text"
                    placeholder="~/Documents/marking"
                    value={config.markingRootDir ?? ''}
                    onChange={(e) =>
                      setConfig((c) => ({
                        ...c,
                        markingRootDir: e.target.value,
                      }))
                    }
                  />
                  <button
                    type="button"
                    className="tb-btn"
                    onClick={handleChoosePullFolder}
                  >
                    Choose…
                  </button>
                </div>
              </div>

              <button
                type="button"
                className="tb-btn primary moodle-full-btn"
                disabled={testingConn || !config.baseUrl || !config.mobileToken}
                onClick={handleSaveAndTest}
              >
                {testingConn ? 'Testing connection…' : 'Save & Test Connection'}
              </button>

              <p className="moodle-hint">
                Stored locally in Application Support (chmod 600), never in git.
              </p>

              {connError && <div className="moodle-alert error">{connError}</div>}
              {siteInfo && (
                <div className="moodle-alert success">
                  <div>
                    <strong>{siteInfo.sitename}</strong>
                  </div>
                  <div>
                    Signed in as {siteInfo.fullname} ({siteInfo.username}, id{' '}
                    {siteInfo.userid})
                  </div>
                  <div>
                    Assign APIs: {siteInfo.assignFunctions.length} · Attendance
                    APIs: {siteInfo.attendanceFunctions.length}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
