import { contextBridge, ipcRenderer, webUtils } from 'electron';

contextBridge.exposeInMainWorld('markpdf', {
  openFileDialog: (): Promise<string | null> =>
    ipcRenderer.invoke('dialog:openFile'),
  openFolderDialog: (): Promise<{
    folderPath: string;
    files: { path: string; name: string; relativePath: string }[];
  } | null> => ipcRenderer.invoke('dialog:openFolder'),
  scanFolder: (
    folderPath: string
  ): Promise<{
    folderPath: string;
    files: { path: string; name: string; relativePath: string }[];
  }> => ipcRenderer.invoke('fs:scanFolder', folderPath),
  readFile: (filePath: string): Promise<Uint8Array> =>
    ipcRenderer.invoke('fs:readFile', filePath),
  writeFile: (filePath: string, data: Uint8Array): Promise<boolean> =>
    ipcRenderer.invoke('fs:writeFile', filePath, data),
  saveAsDialog: (
    defaultPath: string,
    data: Uint8Array
  ): Promise<string | null> =>
    ipcRenderer.invoke('dialog:saveAs', defaultPath, data),
  revealInFinder: (filePath: string): Promise<void> =>
    ipcRenderer.invoke('shell:revealInFinder', filePath),
  setWindowTitle: (title: string): Promise<void> =>
    ipcRenderer.invoke('window:setTitle', title),
  setThemeSource: (source: 'system' | 'light' | 'dark'): Promise<void> =>
    ipcRenderer.invoke('theme:setSource', source),
  getPathForFile: (file: File): string => webUtils.getPathForFile(file),
  onMenuAction: (callback: (action: string) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, action: string) =>
      callback(action);
    ipcRenderer.on('menu:action', handler);
    return () => ipcRenderer.removeListener('menu:action', handler);
  },
  onOpenFilePath: (callback: (filePath: string) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, filePath: string) =>
      callback(filePath);
    ipcRenderer.on('app:open-file-path', handler);
    return () => ipcRenderer.removeListener('app:open-file-path', handler);
  },
  moodle: {
    loadConfig: () => ipcRenderer.invoke('moodle:loadConfig'),
    saveConfig: (patch: Record<string, unknown>) =>
      ipcRenderer.invoke('moodle:saveConfig', patch),
    testConnection: (override?: Record<string, unknown>) =>
      ipcRenderer.invoke('moodle:testConnection', override),
    listCourses: () => ipcRenderer.invoke('moodle:listCourses'),
    listCourseGroups: (courseId: number) =>
      ipcRenderer.invoke('moodle:listCourseGroups', courseId),
    listAssignments: (courseId: number) =>
      ipcRenderer.invoke('moodle:listAssignments', courseId),
    chooseFolder: () => ipcRenderer.invoke('dialog:chooseFolder'),
    pullSubmissions: (args: {
      courseId: number;
      assignmentId: number;
      groupIds: number[];
      destDir: string;
      courseShortname?: string;
      assignmentName?: string;
      statusFilter?:
        | 'requires_grading'
        | 'partially_marked'
        | 'submitted'
        | 'graded';
      preferFeedbackFiles?: boolean;
      overwriteExisting?: boolean;
    }) => ipcRenderer.invoke('moodle:pullSubmissions', args),
    getSubmissionFolderPath: (args: {
      rootDir: string;
      courseShortname: string;
      assignmentName: string;
      groupName?: string;
    }) => ipcRenderer.invoke('moodle:getSubmissionFolderPath', args),
    getAssignmentStudents: (courseId: number, assignmentId: number) =>
      ipcRenderer.invoke('moodle:getAssignmentStudents', courseId, assignmentId),
    submitGrade: (args: {
      assignmentId: number;
      userid: number;
      grade: number;
      feedbackComment?: string;
      pdfFilePaths?: string[];
      workflowState?: string;
    }) => ipcRenderer.invoke('moodle:submitGrade', args),
    listAttendanceActivities: (courseId: number) =>
      ipcRenderer.invoke('moodle:listAttendanceActivities', courseId),
    listAttendanceSessions: (attendanceId: number) =>
      ipcRenderer.invoke('moodle:listAttendanceSessions', attendanceId),
    getAttendanceSession: (sessionId: number) =>
      ipcRenderer.invoke('moodle:getAttendanceSession', sessionId),
    updateAttendanceStatus: (args: {
      sessionId: number;
      studentId: number;
      takenById: number;
      statusId: number;
      statusSet: number;
    }) => ipcRenderer.invoke('moodle:updateAttendanceStatus', args),
    pickMarkdownFile: (defaultDir?: string) =>
      ipcRenderer.invoke('moodle:pickMarkdownFile', defaultDir),
    syncAttendanceFromObsidian: (args: { filePath: string; takenById: number }) =>
      ipcRenderer.invoke('moodle:syncAttendanceFromObsidian', args),
  },
});
