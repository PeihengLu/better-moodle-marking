import { app } from 'electron';
import { execFile } from 'child_process';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

export interface MoodleConfig {
  baseUrl: string;
  mobileToken: string;
  attendanceToken: string;
  markingRootDir?: string;
  defaultCourseId?: number;
  defaultAssignmentId?: number;
  defaultAttendanceId?: number;
}

export interface MoodleSiteInfo {
  sitename: string;
  username: string;
  fullname: string;
  userid: number;
  assignFunctions: string[];
  attendanceFunctions: string[];
}

export interface MoodleCourse {
  id: number;
  shortname: string;
  fullname: string;
}

export interface MoodleGroup {
  id: number;
  name: string;
}

export type MoodlePullStatusFilter =
  | 'requires_grading'
  | 'partially_marked'
  | 'submitted'
  | 'graded';

export interface MoodlePullResult {
  destDir: string;
  downloadedStudents: number;
  downloadedPartialStudents: number;
  downloadedFiles: number;
  skippedExisting: number;
  totalMatchingSubmissions: number;
  errors: string[];
}

export interface MoodleAssignment {
  id: number;
  cmid: number;
  name: string;
  grade: number;
  duedate: number;
}

export interface MoodleStudentGradeInfo {
  userid: number;
  fullname: string;
  email: string;
  currentGrade: string | null;
  submitted: boolean;
}

export interface MoodleAttendanceActivity {
  id: number; // instance id (attendanceid)
  cmid: number;
  name: string;
}

export interface MoodleAttendanceStatus {
  id: number;
  acronym: string;
  description: string;
  grade: number;
}

export interface MoodleAttendanceSessionSummary {
  id: number;
  sessdate: number;
  duration: number;
  description: string;
  groupid: number;
  statusset: number;
}

export interface MoodleAttendanceSessionDetail {
  id: number;
  sessdate: number;
  duration: number;
  description: string;
  statusset: number;
  statuses: MoodleAttendanceStatus[];
  users: {
    id: number;
    fullname: string;
    email?: string;
    currentStatusId: number | null;
  }[];
}

function getConfigPath(): string {
  return path.join(app.getPath('userData'), 'moodle-config.json');
}

function getLegacyConfigPath(): string {
  return path.join(
    app.getPath('appData'),
    'MarkPDF',
    'moodle-config.json'
  );
}

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

export function getDefaultMarkingRootDir(): string {
  return path.join(os.homedir(), 'Documents', 'marking');
}

export async function loadMoodleConfig(): Promise<MoodleConfig> {
  try {
    let raw: string;
    try {
      raw = await fs.readFile(getConfigPath(), 'utf-8');
    } catch {
      raw = await fs.readFile(getLegacyConfigPath(), 'utf-8');
    }
    const parsed = JSON.parse(raw) as Partial<MoodleConfig>;
    return {
      baseUrl: parsed.baseUrl ?? '',
      mobileToken: parsed.mobileToken ?? '',
      attendanceToken: parsed.attendanceToken ?? '',
      markingRootDir: parsed.markingRootDir || getDefaultMarkingRootDir(),
      defaultCourseId: parsed.defaultCourseId,
      defaultAssignmentId: parsed.defaultAssignmentId,
      defaultAttendanceId: parsed.defaultAttendanceId,
    };
  } catch {
    return {
      baseUrl: '',
      mobileToken: '',
      attendanceToken: '',
      markingRootDir: getDefaultMarkingRootDir(),
    };
  }
}

export async function saveMoodleConfig(
  patch: Partial<MoodleConfig>
): Promise<MoodleConfig> {
  const existing = await loadMoodleConfig();
  const next: MoodleConfig = {
    ...existing,
    ...patch,
    baseUrl:
      patch.baseUrl !== undefined
        ? normalizeBaseUrl(patch.baseUrl)
        : existing.baseUrl,
    markingRootDir:
      patch.markingRootDir !== undefined
        ? patch.markingRootDir.trim() || getDefaultMarkingRootDir()
        : existing.markingRootDir || getDefaultMarkingRootDir(),
  };
  const cfgPath = getConfigPath();
  await fs.mkdir(path.dirname(cfgPath), { recursive: true });
  await fs.writeFile(cfgPath, JSON.stringify(next, null, 2), {
    encoding: 'utf-8',
    mode: 0o600,
  });
  return next;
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

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  if (!res.ok) {
    throw new Error(`Moodle HTTP ${res.status}: ${res.statusText}`);
  }

  const data = (await res.json()) as Record<string, unknown> & {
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
      // Pre-built Attendance service often omits core_webservice_get_site_info;
      // probe mod_attendance_get_courses_with_today_sessions directly instead.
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
  const fileBuf = await fs.readFile(filePath);
  const fileName = path.basename(filePath);

  const form = new FormData();
  form.append('itemid', String(itemid));
  form.append('filearea', 'draft');
  form.append(
    'file_1',
    new Blob([fileBuf], { type: 'application/pdf' }),
    fileName
  );

  const uploadUrl = `${cleanUrl}/webservice/upload.php?token=${encodeURIComponent(
    token
  )}&moodlewsrestformat=json`;

  const res = await fetch(uploadUrl, {
    method: 'POST',
    body: form,
  });

  if (!res.ok) {
    throw new Error(`File upload HTTP ${res.status}: ${res.statusText}`);
  }

  const data = (await res.json()) as
    | { itemid: number }[]
    | { error?: string; exception?: string; message?: string };

  if (Array.isArray(data) && data[0]?.itemid) {
    return data[0].itemid;
  }

  const errObj = data as { error?: string; message?: string; exception?: string };
  throw new Error(
    errObj.error || errObj.message || errObj.exception || 'Upload did not return a draft itemid'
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
    // Fallback below if core_group_get_course_groups isn't enabled
  }

  // Fallback: collect unique groups from enrolled users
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

function sanitizeFilename(name: string): string {
  return name.replace(/[/\\:*?"<>|]/g, '_').trim() || 'unnamed';
}

async function uniquePath(dir: string, filename: string): Promise<string> {
  const parsed = path.parse(filename);
  let candidate = path.join(dir, filename);
  let idx = 2;
  while (true) {
    try {
      await fs.access(candidate);
      candidate = path.join(dir, `${parsed.name}_${idx}${parsed.ext}`);
      idx++;
    } catch {
      return candidate;
    }
  }
}

async function collectFilesFlat(
  rootDir: string,
  out: string[] = []
): Promise<string[]> {
  const entries = await fs.readdir(rootDir, { withFileTypes: true });
  for (const entry of entries) {
    if (
      entry.name === '__MACOSX' ||
      entry.name === '.DS_Store' ||
      entry.name.startsWith('._')
    ) {
      continue;
    }
    const full = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      await collectFilesFlat(full, out);
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

async function unzipAndFlatten(zipPath: string, destDir: string): Promise<number> {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'markpdf-unzip-'));
  let count = 0;
  try {
    await execFileAsync('unzip', ['-q', '-o', zipPath, '-d', tmpDir]);
    const extracted = await collectFilesFlat(tmpDir);
    for (const src of extracted) {
      const dst = await uniquePath(destDir, path.basename(src));
      await fs.copyFile(src, dst);
      count++;
    }
    await fs.unlink(zipPath);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
  return count;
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
  return path.join(...parts);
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

/**
 * Scan an assignment root directory (and immediate group subdirectories) for
 * already-downloaded student folders (`<Name>_<userid>_assignsubmission_file`)
 * that contain at least one non-hidden file.
 */
async function collectExistingStudentIds(rootDir: string): Promise<Set<number>> {
  const existingIds = new Set<number>();

  async function scanDir(dir: string, depth: number): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const fullPath = path.join(dir, entry.name);
      const match = /_(\d+)_assignsubmission_file$/i.exec(entry.name);
      if (match) {
        try {
          const children = await fs.readdir(fullPath);
          if (children.some((n) => !n.startsWith('.'))) {
            existingIds.add(Number(match[1]));
          }
        } catch {
          // ignore unreadable dir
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

  await fs.mkdir(assignmentRootDir, { recursive: true });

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

    // Early status filter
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

    // Fast skip: if this student already has a non-empty local submission folder
    // anywhere under this assignment folder (and overwriteExisting is off),
    // skip immediately without fetching feedback files or re-downloading.
    if (!overwriteExisting && existingStudentIds.has(student.id)) {
      if (submittedFiles.length > 0 || hasGradeRow) {
        totalMatchingSubmissions++;
        skippedExisting++;
      }
      continue;
    }

    // Check for tutor-uploaded feedback files when student has a grade row (e.g. partial mark)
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
        // Grade row exists (e.g. comment only) but no feedback file -> not partially marked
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
      targetParentDir = path.join(assignmentRootDir, groupFolder);
    }
    const studentDir = path.join(targetParentDir, folderName);

    // Skip if student folder already exists with files (unless overwriteExisting is enabled)
    try {
      const existing = await fs.readdir(studentDir);
      const nonHidden = existing.filter((n) => !n.startsWith('.'));
      if (nonHidden.length > 0) {
        if (!overwriteExisting) {
          skippedExisting++;
          continue;
        }
        for (const name of nonHidden) {
          await fs.rm(path.join(studentDir, name), {
            recursive: true,
            force: true,
          });
        }
      }
    } catch {
      // Folder doesn't exist yet -> proceed
    }

    await fs.mkdir(studentDir, { recursive: true });
    let studentFileCount = 0;

    for (const f of filesToDownload) {
      try {
        const sep = f.fileurl.includes('?') ? '&' : '?';
        const dlUrl = `${f.fileurl}${sep}token=${encodeURIComponent(
          cfg.mobileToken
        )}`;
        const resp = await fetch(dlUrl);
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status} for ${f.filename}`);
        }
        const buf = Buffer.from(await resp.arrayBuffer());
        const targetPath = await uniquePath(
          studentDir,
          sanitizeFilename(f.filename)
        );
        await fs.writeFile(targetPath, buf);

        if (targetPath.toLowerCase().endsWith('.zip')) {
          const unzipped = await unzipAndFlatten(targetPath, studentDir);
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
      ? path.join(assignmentRootDir, groupNameById.get(args.groupIds[0])!)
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

export interface ObsidianAttendanceSessionSyncResult {
  sessionId: number;
  heading: string;
  present: number;
  excused: number;
  absent: number;
  updated: number;
  unchanged: number;
  skippedEmpty: boolean;
}

export interface ObsidianAttendanceSyncResult {
  filePath: string;
  sessions: ObsidianAttendanceSessionSyncResult[];
  totalUpdated: number;
  totalUnchanged: number;
  totalSkippedEmpty: number;
}

function normalizeAttendanceCell(raw: string): 'P' | 'E' | 'A' | null {
  // Strip Obsidian Tasks trailing emoji dates (e.g. ✅ 2026-12-01, ❌ 2026-12-01)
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
}): Promise<ObsidianAttendanceSyncResult> {
  const text = await fs.readFile(args.filePath, 'utf-8');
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
  // Note: no trailing $ anchor so Obsidian Tasks appended `✅ 2026-12-01` is tolerated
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

    // Format 1: Master table per group `<!-- moodle-sessions: id1, id2, ... -->`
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

    // Format 2: Single-session checklist `<!-- moodle-session: ID -->`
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

  const results: ObsidianAttendanceSessionSyncResult[] = [];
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
