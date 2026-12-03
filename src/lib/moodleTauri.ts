import { invoke } from '@tauri-apps/api/core';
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
  MoodleStudentGradeInfo,
} from '../types/electron';

interface HttpFetchResponse {
  status: number;
  ok: boolean;
  text: string;
}

interface DirEntryInfo {
  name: string;
  isDir: boolean;
}

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

function joinPath(...parts: string[]): string {
  const cleaned = parts.filter((p) => p.length > 0);
  if (cleaned.length === 0) return '';
  const isWindows = /^[a-zA-Z]:[\\/]/.test(cleaned[0]) || cleaned[0].includes('\\');
  const sep = isWindows ? '\\' : '/';
  return cleaned
    .map((p, i) => {
      let s = p.replace(/[\\/]+/g, sep);
      if (i > 0) s = s.replace(new RegExp(`^\\${sep}+`), '');
      if (i < cleaned.length - 1) s = s.replace(new RegExp(`\\${sep}+$`), '');
      return s;
    })
    .join(sep);
}

function baseName(filePath: string): string {
  const parts = filePath.split(/[/\\]/);
  return parts[parts.length - 1] || filePath;
}

function sanitizeFilename(name: string): string {
  return name.replace(/[/\\:*?"<>|]/g, '_').trim() || 'unnamed';
}

export function cleanGroupFolderName(name: string): string {
  const stripped = name.replace(/\s*\([^)]*\)\s*$/, '').trim();
  return sanitizeFilename(stripped || name);
}

export function buildOrganizedSubmissionPath(args: {
  rootDir: string;
  courseShortname: string;
  assignmentName: string;
  groupName?: string;
}): string {
  const parts = [
    args.rootDir,
    sanitizeFilename(args.courseShortname),
    sanitizeFilename(args.assignmentName),
  ];
  if (args.groupName) {
    parts.push(cleanGroupFolderName(args.groupName));
  }
  return joinPath(...parts);
}

export async function loadMoodleConfig(): Promise<MoodleConfig> {
  return invoke<MoodleConfig>('moodle_load_config');
}

export async function saveMoodleConfig(
  patch: Partial<MoodleConfig>
): Promise<MoodleConfig> {
  const normalized: Partial<MoodleConfig> = { ...patch };
  if (normalized.baseUrl !== undefined) {
    normalized.baseUrl = normalizeBaseUrl(normalized.baseUrl);
  }
  return invoke<MoodleConfig>('moodle_save_config', { patch: normalized });
}

async function callMoodleRest<T = unknown>(
  baseUrl: string,
  token: string,
  wsfunction: string,
  params: Record<string, string | number | boolean> = {}
): Promise<T> {
  const cleanUrl = normalizeBaseUrl(baseUrl);
  if (!cleanUrl) throw new Error('Moodle URL is not configured.');
  if (!token) throw new Error(`Missing Moodle token for ${wsfunction}.`);

  const url = `${cleanUrl}/webservice/rest/server.php`;
  const body = new URLSearchParams();
  body.set('wstoken', token);
  body.set('wsfunction', wsfunction);
  body.set('moodlewsrestformat', 'json');
  for (const [k, v] of Object.entries(params)) {
    body.set(k, String(v));
  }

  const res = await invoke<HttpFetchResponse>('http_fetch', {
    req: {
      url,
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    },
  });

  if (!res.ok) {
    throw new Error(`Moodle HTTP ${res.status}`);
  }

  const data = JSON.parse(res.text) as Record<string, unknown> & {
    exception?: string;
    message?: string;
    errorcode?: string;
  };

  if (data && typeof data === 'object' && 'exception' in data && data.exception) {
    throw new Error(
      `${data.message || data.exception}${
        data.errorcode ? ` (${data.errorcode})` : ''
      }`
    );
  }

  return data as T;
}

export async function testMoodleConnection(
  configOverride?: Partial<MoodleConfig>
): Promise<MoodleSiteInfo> {
  const cfg = configOverride
    ? { ...(await loadMoodleConfig()), ...configOverride }
    : await loadMoodleConfig();

  const mobileInfo = await callMoodleRest<{
    sitename: string;
    username: string;
    fullname: string;
    userid: number;
    functions?: { name: string }[];
  }>(cfg.baseUrl, cfg.mobileToken, 'core_webservice_get_site_info');

  const assignFunctions = (mobileInfo.functions ?? [])
    .map((f) => f.name)
    .filter((n) => n.startsWith('mod_assign'));

  let attendanceFunctions: string[] = [];
  if (cfg.attendanceToken) {
    try {
      const attInfo = await callMoodleRest<{
        functions?: { name: string }[];
      }>(cfg.baseUrl, cfg.attendanceToken, 'core_webservice_get_site_info');
      attendanceFunctions = (attInfo.functions ?? [])
        .map((f) => f.name)
        .filter((n) => n.startsWith('mod_attendance'));
    } catch {
      try {
        await callMoodleRest(
          cfg.baseUrl,
          cfg.attendanceToken,
          'mod_attendance_get_courses_with_today_sessions',
          { userid: mobileInfo.userid }
        );
        attendanceFunctions = [
          'mod_attendance_get_courses_with_today_sessions',
          'mod_attendance_get_sessions',
          'mod_attendance_get_session',
          'mod_attendance_update_user_status',
        ];
      } catch {
        // Attendance token does not have access
      }
    }
  }

  return {
    sitename: mobileInfo.sitename,
    username: mobileInfo.username,
    fullname: mobileInfo.fullname,
    userid: mobileInfo.userid,
    assignFunctions,
    attendanceFunctions,
  };
}

export async function listMoodleCourses(): Promise<{
  userid: number;
  courses: MoodleCourse[];
}> {
  const cfg = await loadMoodleConfig();
  const info = await callMoodleRest<{ userid: number }>(
    cfg.baseUrl,
    cfg.mobileToken,
    'core_webservice_get_site_info'
  );
  const rawCourses = await callMoodleRest<
    { id: number; shortname: string; fullname: string }[]
  >(cfg.baseUrl, cfg.mobileToken, 'core_enrol_get_users_courses', {
    userid: info.userid,
  });

  return {
    userid: info.userid,
    courses: (rawCourses ?? [])
      .map((c) => ({
        id: c.id,
        shortname: c.shortname,
        fullname: c.fullname,
      }))
      .sort((a, b) => b.id - a.id),
  };
}

export async function listMoodleAssignments(
  courseId: number
): Promise<MoodleAssignment[]> {
  const cfg = await loadMoodleConfig();
  const res = await callMoodleRest<{
    courses?: {
      id: number;
      assignments?: {
        id: number;
        cmid: number;
        name: string;
        grade: number;
        duedate: number;
      }[];
    }[];
  }>(cfg.baseUrl, cfg.mobileToken, 'mod_assign_get_assignments', {
    'courseids[0]': courseId,
  });

  const course = res.courses?.find((c) => c.id === courseId) ?? res.courses?.[0];
  return (course?.assignments ?? [])
    .map((a) => ({
      id: a.id,
      cmid: a.cmid,
      name: a.name,
      grade: a.grade,
      duedate: a.duedate,
    }))
    .sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true })
    );
}

export async function getAssignmentStudents(
  courseId: number,
  assignmentId: number
): Promise<MoodleStudentGradeInfo[]> {
  const cfg = await loadMoodleConfig();

  const [users, submissionsRes, gradesRes] = await Promise.all([
    callMoodleRest<
      {
        id: number;
        fullname: string;
        email?: string;
        roles?: { shortname: string }[];
      }[]
    >(cfg.baseUrl, cfg.mobileToken, 'core_enrol_get_enrolled_users', {
      courseid: courseId,
    }),
    callMoodleRest<{
      assignments?: {
        submissions?: { userid: number; status: string }[];
      }[];
    }>(cfg.baseUrl, cfg.mobileToken, 'mod_assign_get_submissions', {
      'assignmentids[0]': assignmentId,
    }).catch(() => ({ assignments: [] })),
    callMoodleRest<{
      assignments?: {
        grades?: { userid: number; grade: string }[];
      }[];
    }>(cfg.baseUrl, cfg.mobileToken, 'mod_assign_get_grades', {
      'assignmentids[0]': assignmentId,
    }).catch(() => ({ assignments: [] })),
  ]);

  const submittedIds = new Set<number>();
  for (const sub of submissionsRes.assignments?.[0]?.submissions ?? []) {
    if (sub.status === 'submitted') submittedIds.add(sub.userid);
  }

  const gradeByUser = new Map<number, string>();
  for (const g of gradesRes.assignments?.[0]?.grades ?? []) {
    if (g.grade !== undefined && g.grade !== null && g.grade !== '-1.00000') {
      gradeByUser.set(g.userid, g.grade);
    }
  }

  return (users ?? [])
    .map((u) => ({
      userid: u.id,
      fullname: u.fullname,
      email: u.email ?? '',
      currentGrade: gradeByUser.get(u.id) ?? null,
      submitted: submittedIds.has(u.id),
    }))
    .sort((a, b) => a.fullname.localeCompare(b.fullname));
}

async function uploadDraftFile(
  baseUrl: string,
  token: string,
  filePath: string,
  itemid = 0
): Promise<number> {
  const cleanUrl = normalizeBaseUrl(baseUrl);
  const uploadUrl = `${cleanUrl}/webservice/upload.php?token=${encodeURIComponent(
    token
  )}&moodlewsrestformat=json`;

  const res = await invoke<HttpFetchResponse>('http_fetch', {
    req: {
      url: uploadUrl,
      method: 'POST',
      multipartFields: {
        itemid: String(itemid),
        filearea: 'draft',
      },
      multipartFiles: [
        {
          field: 'file_1',
          filePath,
          filename: baseName(filePath),
        },
      ],
    },
  });

  if (!res.ok) {
    throw new Error(`File upload HTTP ${res.status}`);
  }

  const data = JSON.parse(res.text) as
    | { itemid: number }[]
    | { error?: string; exception?: string; message?: string };

  if (Array.isArray(data) && data[0]?.itemid) {
    return data[0].itemid;
  }

  const errObj = data as { error?: string; message?: string; exception?: string };
  throw new Error(
    errObj.error ||
      errObj.message ||
      errObj.exception ||
      'Upload did not return a draft itemid'
  );
}

export async function submitMoodleGrade(args: {
  assignmentId: number;
  userid: number;
  grade: number;
  feedbackComment?: string;
  pdfFilePaths?: string[];
  workflowState?: string;
}): Promise<{ uploadedCount: number }> {
  const cfg = await loadMoodleConfig();
  const params: Record<string, string | number | boolean> = {
    assignmentid: args.assignmentId,
    userid: args.userid,
    grade: args.grade,
    attemptnumber: -1,
    addattempt: 0,
    workflowstate: args.workflowState ?? '',
    applytoall: 0,
  };

  if (args.feedbackComment !== undefined && args.feedbackComment.trim() !== '') {
    params['plugindata[assignfeedbackcomments_editor][text]'] =
      args.feedbackComment;
    params['plugindata[assignfeedbackcomments_editor][format]'] = 1;
  }

  let uploadedCount = 0;
  const paths = args.pdfFilePaths ?? [];
  if (paths.length > 0) {
    let draftItemId = 0;
    for (const fp of paths) {
      draftItemId = await uploadDraftFile(
        cfg.baseUrl,
        cfg.mobileToken,
        fp,
        draftItemId
      );
      uploadedCount++;
    }
    params['plugindata[files_filemanager]'] = draftItemId;
  }

  await callMoodleRest(cfg.baseUrl, cfg.mobileToken, 'mod_assign_save_grade', params);
  return { uploadedCount };
}

export async function listAttendanceActivities(
  courseId: number
): Promise<MoodleAttendanceActivity[]> {
  const cfg = await loadMoodleConfig();
  const sections = await callMoodleRest<
    {
      modules?: {
        id: number;
        instance: number;
        modname: string;
        name: string;
      }[];
    }[]
  >(cfg.baseUrl, cfg.mobileToken, 'core_course_get_contents', {
    courseid: courseId,
  });

  const out: MoodleAttendanceActivity[] = [];
  for (const sec of sections ?? []) {
    for (const mod of sec.modules ?? []) {
      if (mod.modname === 'attendance') {
        out.push({
          id: mod.instance,
          cmid: mod.id,
          name: mod.name,
        });
      }
    }
  }
  return out;
}

export async function listAttendanceSessions(
  attendanceId: number
): Promise<MoodleAttendanceSessionSummary[]> {
  const cfg = await loadMoodleConfig();
  const token = cfg.attendanceToken || cfg.mobileToken;
  const sessions = await callMoodleRest<
    {
      id: number;
      sessdate: number;
      duration: number;
      description?: string;
      groupid?: number;
      statusset?: number;
    }[]
  >(cfg.baseUrl, token, 'mod_attendance_get_sessions', {
    attendanceid: attendanceId,
  });

  return (sessions ?? [])
    .map((s) => ({
      id: s.id,
      sessdate: s.sessdate,
      duration: s.duration ?? 0,
      description: (s.description ?? '').replace(/<[^>]+>/g, '').trim(),
      groupid: s.groupid ?? 0,
      statusset: s.statusset ?? 0,
    }))
    .sort((a, b) => b.sessdate - a.sessdate);
}

export async function getAttendanceSession(
  sessionId: number
): Promise<MoodleAttendanceSessionDetail> {
  const cfg = await loadMoodleConfig();
  const token = cfg.attendanceToken || cfg.mobileToken;
  const raw = await callMoodleRest<{
    id: number;
    sessdate: number;
    duration: number;
    description?: string;
    statusset?: number;
    statuses?: {
      id: number;
      acronym: string;
      description: string;
      grade: number;
    }[];
    users?: {
      id: number;
      firstname?: string;
      lastname?: string;
      fullname?: string;
      email?: string;
    }[];
    attendance_log?: {
      studentid: number;
      statusid: number;
    }[];
  }>(cfg.baseUrl, token, 'mod_attendance_get_session', {
    sessionid: sessionId,
  });

  const logByStudent = new Map<number, number>();
  for (const entry of raw.attendance_log ?? []) {
    logByStudent.set(Number(entry.studentid), Number(entry.statusid));
  }

  return {
    id: raw.id,
    sessdate: raw.sessdate,
    duration: raw.duration ?? 0,
    description: (raw.description ?? '').replace(/<[^>]+>/g, '').trim(),
    statusset: raw.statusset ?? 0,
    statuses: (raw.statuses ?? []).map((st) => ({
      id: Number(st.id),
      acronym: st.acronym,
      description: st.description,
      grade: Number(st.grade ?? 0),
    })),
    users: (raw.users ?? [])
      .map((u) => ({
        id: Number(u.id),
        fullname:
          u.fullname ||
          [u.firstname, u.lastname].filter(Boolean).join(' ') ||
          `User ${u.id}`,
        email: u.email,
        currentStatusId: logByStudent.get(Number(u.id)) ?? null,
      }))
      .sort((a, b) => a.fullname.localeCompare(b.fullname)),
  };
}

export async function updateAttendanceStatus(args: {
  sessionId: number;
  studentId: number;
  takenById: number;
  statusId: number;
  statusSet: number;
}): Promise<boolean> {
  const cfg = await loadMoodleConfig();
  const token = cfg.attendanceToken || cfg.mobileToken;
  await callMoodleRest(
    cfg.baseUrl,
    token,
    'mod_attendance_update_user_status',
    {
      sessionid: args.sessionId,
      studentid: args.studentId,
      takenbyid: args.takenById,
      statusid: args.statusId,
      statusset: args.statusSet,
    }
  );
  return true;
}

export async function listCourseGroups(courseId: number): Promise<MoodleGroup[]> {
  const cfg = await loadMoodleConfig();
  try {
    const groups = await callMoodleRest<{ id: number; name: string }[]>(
      cfg.baseUrl,
      cfg.mobileToken,
      'core_group_get_course_groups',
      { courseid: courseId }
    );
    if (Array.isArray(groups) && groups.length > 0) {
      return groups
        .map((g) => ({ id: Number(g.id), name: g.name }))
        .sort((a, b) =>
          a.name.localeCompare(b.name, undefined, { numeric: true })
        );
    }
  } catch {
    // Fallback below
  }

  const users = await callMoodleRest<
    { id: number; groups?: { id: number; name: string }[] }[]
  >(cfg.baseUrl, cfg.mobileToken, 'core_enrol_get_enrolled_users', {
    courseid: courseId,
  });
  const byId = new Map<number, string>();
  for (const u of users ?? []) {
    for (const g of u.groups ?? []) {
      byId.set(Number(g.id), g.name);
    }
  }
  return Array.from(byId.entries())
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

async function uniquePath(dir: string, filename: string): Promise<string> {
  const dotIdx = filename.lastIndexOf('.');
  const namePart = dotIdx > 0 ? filename.slice(0, dotIdx) : filename;
  const extPart = dotIdx > 0 ? filename.slice(dotIdx) : '';
  let candidate = joinPath(dir, filename);
  let idx = 2;
  while (await invoke<boolean>('path_exists', { targetPath: candidate })) {
    candidate = joinPath(dir, `${namePart}_${idx}${extPart}`);
    idx++;
  }
  return candidate;
}

async function fetchFeedbackFilesForStudent(
  cfg: MoodleConfig,
  assignmentId: number,
  userid: number
): Promise<{ filename: string; fileurl: string }[]> {
  try {
    const st = await callMoodleRest<{
      feedback?: {
        plugins?: {
          type: string;
          fileareas?: {
            area: string;
            files?: { filename: string; fileurl: string }[];
          }[];
        }[];
      };
    }>(cfg.baseUrl, cfg.mobileToken, 'mod_assign_get_submission_status', {
      assignid: assignmentId,
      userid,
    });
    const out: { filename: string; fileurl: string }[] = [];
    for (const plugin of st.feedback?.plugins ?? []) {
      if (plugin.type !== 'file') continue;
      for (const area of plugin.fileareas ?? []) {
        for (const f of area.files ?? []) {
          if (f.fileurl) out.push(f);
        }
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function collectExistingStudentIds(rootDir: string): Promise<Set<number>> {
  const existingIds = new Set<number>();

  async function scanDir(dir: string, depth: number): Promise<void> {
    let entries: DirEntryInfo[];
    try {
      entries = await invoke<DirEntryInfo[]>('list_dir_entries', { dirPath: dir });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDir || entry.name.startsWith('.')) continue;
      const fullPath = joinPath(dir, entry.name);
      const match = /_(\d+)_assignsubmission_file$/i.exec(entry.name);
      if (match) {
        try {
          const children = await invoke<DirEntryInfo[]>('list_dir_entries', {
            dirPath: fullPath,
          });
          if (children.some((c) => !c.name.startsWith('.'))) {
            existingIds.add(Number(match[1]));
          }
        } catch {
          // ignore
        }
      } else if (depth < 2) {
        await scanDir(fullPath, depth + 1);
      }
    }
  }

  await scanDir(rootDir, 0);
  return existingIds;
}

export async function pullAssignmentSubmissions(args: {
  courseId: number;
  assignmentId: number;
  groupIds: number[];
  destDir: string;
  courseShortname?: string;
  assignmentName?: string;
  statusFilter?: MoodlePullStatusFilter;
  preferFeedbackFiles?: boolean;
  overwriteExisting?: boolean;
}): Promise<MoodlePullResult> {
  const cfg = await loadMoodleConfig();
  const groupSet = new Set(args.groupIds);
  const statusFilter: MoodlePullStatusFilter =
    args.statusFilter ?? 'requires_grading';
  const preferFeedbackFiles = args.preferFeedbackFiles ?? true;
  const overwriteExisting = args.overwriteExisting ?? false;

  const [users, subsRes, gradesRes] = await Promise.all([
    callMoodleRest<
      {
        id: number;
        fullname: string;
        groups?: { id: number; name: string }[];
      }[]
    >(cfg.baseUrl, cfg.mobileToken, 'core_enrol_get_enrolled_users', {
      courseid: args.courseId,
    }),
    callMoodleRest<{
      assignments?: {
        submissions?: {
          userid: number;
          status: string;
          plugins?: {
            type: string;
            fileareas?: {
              area: string;
              files?: { filename: string; fileurl: string }[];
            }[];
          }[];
        }[];
      }[];
    }>(cfg.baseUrl, cfg.mobileToken, 'mod_assign_get_submissions', {
      'assignmentids[0]': args.assignmentId,
    }),
    callMoodleRest<{
      assignments?: {
        grades?: { userid: number; grade: string }[];
      }[];
    }>(cfg.baseUrl, cfg.mobileToken, 'mod_assign_get_grades', {
      'assignmentids[0]': args.assignmentId,
    }).catch(() => ({ assignments: [] })),
  ]);

  const gradeRowByUser = new Map<number, { isGraded: boolean }>();
  for (const g of gradesRes.assignments?.[0]?.grades ?? []) {
    const num = Number(g.grade);
    const isGraded =
      g.grade !== undefined &&
      g.grade !== null &&
      g.grade !== '-1.00000' &&
      !Number.isNaN(num) &&
      num > 0;
    gradeRowByUser.set(Number(g.userid), { isGraded });
  }

  const groupNameById = new Map<number, string>();
  const userById = new Map<
    number,
    { id: number; fullname: string; groupIds: number[] }
  >();
  for (const u of users ?? []) {
    const gids: number[] = [];
    for (const g of u.groups ?? []) {
      const gid = Number(g.id);
      gids.push(gid);
      if (!groupNameById.has(gid)) {
        groupNameById.set(gid, cleanGroupFolderName(g.name));
      }
    }
    userById.set(Number(u.id), {
      id: Number(u.id),
      fullname: u.fullname,
      groupIds: gids,
    });
  }

  const useHierarchy = Boolean(args.courseShortname && args.assignmentName);
  const assignmentRootDir = useHierarchy
    ? buildOrganizedSubmissionPath({
        rootDir: args.destDir,
        courseShortname: args.courseShortname!,
        assignmentName: args.assignmentName!,
      })
    : args.destDir;

  await invoke('mkdir_all', { dirPath: assignmentRootDir });

  const existingStudentIds = overwriteExisting
    ? new Set<number>()
    : await collectExistingStudentIds(assignmentRootDir);

  const submissions = subsRes.assignments?.[0]?.submissions ?? [];
  let downloadedStudents = 0;
  let downloadedPartialStudents = 0;
  let downloadedFiles = 0;
  let skippedExisting = 0;
  let totalMatchingSubmissions = 0;
  const errors: string[] = [];

  for (const sub of submissions) {
    if (sub.status !== 'submitted') continue;

    const student = userById.get(Number(sub.userid));
    if (!student) continue;

    let matchedGroupId: number | null = null;
    if (groupSet.size > 0) {
      for (const gid of student.groupIds) {
        if (groupSet.has(gid)) {
          matchedGroupId = gid;
          break;
        }
      }
      if (matchedGroupId === null) continue;
    } else if (student.groupIds.length > 0) {
      matchedGroupId = student.groupIds[0];
    }

    const gradeRow = gradeRowByUser.get(student.id);
    const isGraded = gradeRow?.isGraded ?? false;
    const hasGradeRow = gradeRow !== undefined;

    if (statusFilter === 'requires_grading' && isGraded) continue;
    if (statusFilter === 'graded' && !isGraded) continue;
    if (statusFilter === 'partially_marked' && (isGraded || !hasGradeRow)) {
      continue;
    }

    const submittedFiles: { filename: string; fileurl: string }[] = [];
    for (const plugin of sub.plugins ?? []) {
      if (plugin.type !== 'file') continue;
      for (const area of plugin.fileareas ?? []) {
        for (const f of area.files ?? []) {
          if (f.fileurl) submittedFiles.push(f);
        }
      }
    }

    if (!overwriteExisting && existingStudentIds.has(student.id)) {
      if (submittedFiles.length > 0 || hasGradeRow) {
        totalMatchingSubmissions++;
        skippedExisting++;
      }
      continue;
    }

    let filesToDownload = submittedFiles;
    let usingPartialFeedback = false;
    if (
      hasGradeRow &&
      (preferFeedbackFiles || statusFilter === 'partially_marked')
    ) {
      const fbFiles = await fetchFeedbackFilesForStudent(
        cfg,
        args.assignmentId,
        student.id
      );
      if (fbFiles.length > 0) {
        filesToDownload = fbFiles;
        usingPartialFeedback = !isGraded;
      } else if (statusFilter === 'partially_marked') {
        continue;
      }
    }

    if (filesToDownload.length === 0) continue;

    totalMatchingSubmissions++;
    const folderName = `${sanitizeFilename(student.fullname)}_${student.id}_assignsubmission_file`;
    let targetParentDir = assignmentRootDir;
    if (useHierarchy && groupNameById.size > 0) {
      const groupFolder =
        matchedGroupId !== null
          ? groupNameById.get(matchedGroupId) ?? `Group ${matchedGroupId}`
          : 'Ungrouped';
      targetParentDir = joinPath(assignmentRootDir, groupFolder);
    }
    const studentDir = joinPath(targetParentDir, folderName);

    try {
      const existing = await invoke<DirEntryInfo[]>('list_dir_entries', {
        dirPath: studentDir,
      });
      const nonHidden = existing.filter((e) => !e.name.startsWith('.'));
      if (nonHidden.length > 0) {
        if (!overwriteExisting) {
          skippedExisting++;
          continue;
        }
        for (const item of nonHidden) {
          await invoke('remove_path', {
            targetPath: joinPath(studentDir, item.name),
          });
        }
      }
    } catch {
      // Folder doesn't exist yet
    }

    await invoke('mkdir_all', { dirPath: studentDir });
    let studentFileCount = 0;

    for (const f of filesToDownload) {
      try {
        const sep = f.fileurl.includes('?') ? '&' : '?';
        const dlUrl = `${f.fileurl}${sep}token=${encodeURIComponent(
          cfg.mobileToken
        )}`;
        const targetPath = await uniquePath(
          studentDir,
          sanitizeFilename(f.filename)
        );
        const resp = await invoke<HttpFetchResponse>('http_fetch', {
          req: {
            url: dlUrl,
            method: 'GET',
            saveToPath: targetPath,
          },
        });
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status} for ${f.filename}`);
        }

        if (targetPath.toLowerCase().endsWith('.zip')) {
          const unzipped = await invoke<number>('unzip_and_flatten', {
            zipPath: targetPath,
            destDir: studentDir,
          });
          studentFileCount += unzipped;
        } else {
          studentFileCount++;
        }
      } catch (err) {
        errors.push(
          `${student.fullname} (${f.filename}): ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      }
    }

    if (studentFileCount > 0) {
      existingStudentIds.add(student.id);
      downloadedStudents++;
      if (usingPartialFeedback) downloadedPartialStudents++;
      downloadedFiles += studentFileCount;
    }
  }

  const resolvedDestDir =
    useHierarchy && args.groupIds.length === 1 && groupNameById.has(args.groupIds[0])
      ? joinPath(assignmentRootDir, groupNameById.get(args.groupIds[0])!)
      : assignmentRootDir;

  return {
    destDir: resolvedDestDir,
    downloadedStudents,
    downloadedPartialStudents,
    downloadedFiles,
    skippedExisting,
    totalMatchingSubmissions,
    errors,
  };
}

function normalizeAttendanceCell(raw: string): 'P' | 'E' | 'A' | null {
  const cleaned = raw
    .replace(/[✅❌➕📅⏳🛫]\s*\d{4}-\d{2}-\d{2}/g, '')
    .trim();
  if (!cleaned) return null;

  const boxMatch = /^(?:-\s*)?\[(.)\]/.exec(cleaned);
  if (boxMatch) {
    const ch = boxMatch[1].trim().toLowerCase();
    if (ch === 'x') return 'P';
    if (ch === '-' || ch === 'e') return 'E';
    return null;
  }

  const low = cleaned.toLowerCase();
  if (['p', 'present', 'x', '✓', '✔', '✅', '1', 'y', 'yes'].includes(low)) {
    return 'P';
  }
  if (['e', 'excused', '-'].includes(low)) {
    return 'E';
  }
  if (['a', 'absent', '✗', '✘', '0', 'n', 'no'].includes(low)) {
    return 'A';
  }
  return null;
}

export async function syncAttendanceFromObsidian(args: {
  filePath: string;
  takenById: number;
}) {
  const text = await invoke<string>('read_text_file', {
    filePath: args.filePath,
  });
  const parsed: {
    sessionId: number;
    heading: string;
    hasAnyMark: boolean;
    entries: { uid: number; name: string; acronym: 'P' | 'E' | 'A' }[];
  }[] = [];

  const lines = text.split(/\r?\n/);
  let currentChecklist: (typeof parsed)[number] | null = null;
  let lastHeading = '';
  const headingRe = /^##\s+(.+?)\s*$/;
  const multiSessionRe = /<!--\s*moodle-sessions:\s*([0-9,\s]+)\s*-->/;
  const singleSessionRe = /<!--\s*moodle-session:\s*(\d+)\s*-->/;
  const uidRe = /<!--\s*uid:(\d+)\s*-->/;
  const checklistRe = /^\s*-\s*\[(.)\]\s*(.+?)\s*<!--\s*uid:(\d+)\s*-->/;

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const hm = headingRe.exec(line);
    if (hm) {
      lastHeading = hm[1];
      currentChecklist = null;
      i++;
      continue;
    }

    const ms = multiSessionRe.exec(line);
    if (ms) {
      currentChecklist = null;
      const sessionIds = ms[1]
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n) && n > 0);
      const colLabels = sessionIds.map((_, idx) => `Class ${idx + 1}`);
      const colEntries: {
        uid: number;
        name: string;
        acronym: 'P' | 'E' | 'A' | null;
      }[][] = sessionIds.map(() => []);

      i++;
      while (i < lines.length && !lines[i].trim().startsWith('|')) {
        if (headingRe.test(lines[i])) break;
        i++;
      }

      if (i < lines.length && lines[i].trim().startsWith('|')) {
        const headerCells = lines[i]
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());
        for (let c = 0; c < sessionIds.length && c + 1 < headerCells.length; c++) {
          if (headerCells[c + 1]) colLabels[c] = headerCells[c + 1];
        }
        i++;
        if (i < lines.length && /^\s*\|[\s:\-|]+\|\s*$/.test(lines[i])) {
          i++;
        }
        while (i < lines.length && lines[i].trim().startsWith('|')) {
          const rowCells = lines[i]
            .trim()
            .replace(/^\|/, '')
            .replace(/\|$/, '')
            .split('|')
            .map((c) => c.trim());
          if (rowCells.length > 0) {
            const um = uidRe.exec(rowCells[0]);
            if (um) {
              const uid = Number(um[1]);
              const name = rowCells[0].replace(uidRe, '').trim();
              for (let c = 0; c < sessionIds.length; c++) {
                const rawVal = c + 1 < rowCells.length ? rowCells[c + 1] : '';
                colEntries[c].push({
                  uid,
                  name,
                  acronym: normalizeAttendanceCell(rawVal),
                });
              }
            }
          }
          i++;
        }
      }

      for (let c = 0; c < sessionIds.length; c++) {
        const entries = colEntries[c];
        const hasAnyMark = entries.some((e) => e.acronym !== null);
        parsed.push({
          sessionId: sessionIds[c],
          heading: lastHeading ? `${lastHeading} — ${colLabels[c]}` : colLabels[c],
          hasAnyMark,
          entries: entries.map((e) => ({
            uid: e.uid,
            name: e.name,
            acronym: e.acronym ?? 'A',
          })),
        });
      }
      continue;
    }

    const ss = singleSessionRe.exec(line);
    if (ss) {
      currentChecklist = {
        sessionId: Number(ss[1]),
        heading: lastHeading || `Session ${ss[1]}`,
        hasAnyMark: false,
        entries: [],
      };
      parsed.push(currentChecklist);
      i++;
      continue;
    }

    const cm = checklistRe.exec(line);
    if (cm && currentChecklist) {
      const mark = cm[1].trim().toLowerCase();
      const acronym: 'P' | 'E' | 'A' =
        mark === 'x' ? 'P' : mark === '-' || mark === 'e' ? 'E' : 'A';
      if (acronym === 'P' || acronym === 'E') {
        currentChecklist.hasAnyMark = true;
      }
      currentChecklist.entries.push({
        uid: Number(cm[3]),
        name: cm[2].trim(),
        acronym,
      });
    }
    i++;
  }

  if (parsed.length === 0) {
    throw new Error(
      'No <!-- moodle-sessions: ... --> or <!-- moodle-session: ... --> blocks found in this Markdown file.'
    );
  }

  const results: {
    sessionId: number;
    heading: string;
    present: number;
    excused: number;
    absent: number;
    updated: number;
    unchanged: number;
    skippedEmpty: boolean;
  }[] = [];
  let totalUpdated = 0;
  let totalUnchanged = 0;
  let totalSkippedEmpty = 0;

  for (const sess of parsed) {
    const present = sess.entries.filter((e) => e.acronym === 'P').length;
    const excused = sess.entries.filter((e) => e.acronym === 'E').length;
    const absent = sess.entries.filter((e) => e.acronym === 'A').length;

    if (!sess.hasAnyMark) {
      totalSkippedEmpty++;
      results.push({
        sessionId: sess.sessionId,
        heading: sess.heading,
        present,
        excused,
        absent,
        updated: 0,
        unchanged: 0,
        skippedEmpty: true,
      });
      continue;
    }

    const detail = await getAttendanceSession(sess.sessionId);
    const acroToStatusId = new Map<string, number>();
    for (const st of detail.statuses) {
      acroToStatusId.set(st.acronym, st.id);
    }
    const existingByUid = new Map<number, number | null>();
    for (const u of detail.users) {
      existingByUid.set(u.id, u.currentStatusId);
    }

    let updated = 0;
    let unchanged = 0;
    for (const e of sess.entries) {
      const targetStatusId = acroToStatusId.get(e.acronym);
      if (!targetStatusId) {
        throw new Error(
          `Status "${e.acronym}" not available in Moodle session ${sess.sessionId}.`
        );
      }
      if (existingByUid.get(e.uid) === targetStatusId) {
        unchanged++;
        continue;
      }
      await updateAttendanceStatus({
        sessionId: sess.sessionId,
        studentId: e.uid,
        takenById: args.takenById,
        statusId: targetStatusId,
        statusSet: detail.statusset,
      });
      updated++;
    }

    totalUpdated += updated;
    totalUnchanged += unchanged;
    results.push({
      sessionId: sess.sessionId,
      heading: sess.heading,
      present,
      excused,
      absent,
      updated,
      unchanged,
      skippedEmpty: false,
    });
  }

  return {
    filePath: args.filePath,
    sessions: results,
    totalUpdated,
    totalUnchanged,
    totalSkippedEmpty,
  };
}
