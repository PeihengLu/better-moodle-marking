import { FolderPdfEntry } from './annotations';

export interface MoodleConfig {
  baseUrl: string;
  mobileToken: string;
  attendanceToken: string;
  markingRootDir?: string;
  autoCheckUpdates?: boolean;
  defaultCourseId?: number;
  defaultAssignmentId?: number;
  defaultAttendanceId?: number;
}

export interface UpdateCheckResult {
  available: boolean;
  currentVersion: string;
  version?: string;
  notes?: string;
  date?: string;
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
  id: number;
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

export interface MarkPdfApi {
  openFileDialog: () => Promise<string | null>;
  openFolderDialog: () => Promise<{
    folderPath: string;
    files: FolderPdfEntry[];
  } | null>;
  scanFolder: (
    folderPath: string
  ) => Promise<{ folderPath: string; files: FolderPdfEntry[] }>;
  readFile: (filePath: string) => Promise<Uint8Array>;
  writeFile: (filePath: string, data: Uint8Array) => Promise<boolean>;
  saveAsDialog: (
    defaultPath: string,
    data: Uint8Array
  ) => Promise<string | null>;
  revealInFinder: (filePath: string) => Promise<void>;
  setWindowTitle: (title: string) => Promise<void>;
  setThemeSource: (source: 'system' | 'light' | 'dark') => Promise<void>;
  getPathForFile: (file: File) => string;
  onMenuAction: (callback: (action: string) => void) => () => void;
  onOpenFilePath: (callback: (filePath: string) => void) => () => void;
  getAppVersion?: () => Promise<string>;
  checkForUpdates?: () => Promise<UpdateCheckResult>;
  installUpdate?: (
    onProgress?: (downloadedBytes: number, totalBytes: number | null) => void
  ) => Promise<void>;
  moodle: {
    loadConfig: () => Promise<MoodleConfig>;
    saveConfig: (patch: Partial<MoodleConfig>) => Promise<MoodleConfig>;
    testConnection: (override?: Partial<MoodleConfig>) => Promise<MoodleSiteInfo>;
    listCourses: () => Promise<{ userid: number; courses: MoodleCourse[] }>;
    listCourseGroups: (courseId: number) => Promise<MoodleGroup[]>;
    listAssignments: (courseId: number) => Promise<MoodleAssignment[]>;
    chooseFolder: () => Promise<string | null>;
    pullSubmissions: (args: {
      courseId: number;
      assignmentId: number;
      groupIds: number[];
      destDir: string;
      courseShortname?: string;
      assignmentName?: string;
      statusFilter?: MoodlePullStatusFilter;
      preferFeedbackFiles?: boolean;
      overwriteExisting?: boolean;
    }) => Promise<MoodlePullResult>;
    getSubmissionFolderPath: (args: {
      rootDir: string;
      courseShortname: string;
      assignmentName: string;
      groupName?: string;
    }) => Promise<string>;
    getAssignmentStudents: (
      courseId: number,
      assignmentId: number
    ) => Promise<MoodleStudentGradeInfo[]>;
    submitGrade: (args: {
      assignmentId: number;
      userid: number;
      grade: number;
      feedbackComment?: string;
      pdfFilePaths?: string[];
      workflowState?: string;
    }) => Promise<{ uploadedCount: number }>;
    listAttendanceActivities: (
      courseId: number
    ) => Promise<MoodleAttendanceActivity[]>;
    listAttendanceSessions: (
      attendanceId: number
    ) => Promise<MoodleAttendanceSessionSummary[]>;
    getAttendanceSession: (
      sessionId: number
    ) => Promise<MoodleAttendanceSessionDetail>;
    updateAttendanceStatus: (args: {
      sessionId: number;
      studentId: number;
      takenById: number;
      statusId: number;
      statusSet: number;
    }) => Promise<boolean>;
    pickMarkdownFile: (defaultDir?: string) => Promise<string | null>;
    syncAttendanceFromObsidian: (args: {
      filePath: string;
      takenById: number;
    }) => Promise<{
      filePath: string;
      sessions: {
        sessionId: number;
        heading: string;
        present: number;
        excused: number;
        absent: number;
        updated: number;
        unchanged: number;
        skippedEmpty: boolean;
      }[];
      totalUpdated: number;
      totalUnchanged: number;
      totalSkippedEmpty: number;
    }>;
  };
}

declare global {
  interface Window {
    markpdf?: MarkPdfApi;
  }
}
