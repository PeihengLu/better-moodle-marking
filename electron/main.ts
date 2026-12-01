import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, shell } from 'electron';
import * as fs from 'fs/promises';
import * as path from 'path';
import {
  buildOrganizedSubmissionPath,
  getAssignmentStudents,
  getAttendanceSession,
  listAttendanceActivities,
  listAttendanceSessions,
  listCourseGroups,
  listMoodleAssignments,
  listMoodleCourses,
  loadMoodleConfig,
  MoodleConfig,
  pullAssignmentSubmissions,
  saveMoodleConfig,
  submitMoodleGrade,
  syncAttendanceFromObsidian,
  testMoodleConnection,
  updateAttendanceStatus,
} from './moodle';

let mainWindow: BrowserWindow | null = null;
let pendingOpenFilePath: string | null = null;

interface FolderPdfEntry {
  path: string;
  name: string;
  relativePath: string;
}

async function scanFolderForPdfs(
  rootDir: string,
  currentDir: string = rootDir
): Promise<FolderPdfEntry[]> {
  let entries;
  try {
    entries = await fs.readdir(currentDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const results: FolderPdfEntry[] = [];

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      const nested = await scanFolderForPdfs(rootDir, fullPath);
      results.push(...nested);
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.pdf')) {
      results.push({
        path: fullPath,
        name: entry.name,
        relativePath: path.relative(rootDir, fullPath),
      });
    }
  }

  return results.sort((a, b) =>
    a.relativePath.localeCompare(b.relativePath, undefined, {
      numeric: true,
      sensitivity: 'base',
    })
  );
}

function sendMenuAction(action: string): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('menu:action', action);
  }
}

function buildMenu(): void {
  const isMac = process.platform === 'darwin';
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' as const },
              { type: 'separator' as const },
              { role: 'services' as const },
              { type: 'separator' as const },
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const },
            ],
          },
        ]
      : []),
    {
      label: 'File',
      submenu: [
        {
          label: 'Open PDF…',
          accelerator: 'CmdOrCtrl+O',
          click: () => sendMenuAction('open-file'),
        },
        {
          label: 'Set Marking Folder…',
          accelerator: 'CmdOrCtrl+Shift+O',
          click: () => sendMenuAction('open-folder'),
        },
        { type: 'separator' },
        {
          label: 'Save',
          accelerator: 'CmdOrCtrl+S',
          click: () => sendMenuAction('save'),
        },
        {
          label: 'Save As…',
          accelerator: 'CmdOrCtrl+Shift+S',
          click: () => sendMenuAction('save-as'),
        },
        { type: 'separator' },
        {
          label: 'Previous PDF in Folder',
          accelerator: 'CmdOrCtrl+[',
          click: () => sendMenuAction('prev-file'),
        },
        {
          label: 'Next PDF in Folder',
          accelerator: 'CmdOrCtrl+]',
          click: () => sendMenuAction('next-file'),
        },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        {
          label: 'Undo',
          accelerator: 'CmdOrCtrl+Z',
          click: () => sendMenuAction('undo'),
        },
        {
          label: 'Redo',
          accelerator: 'CmdOrCtrl+Shift+Z',
          click: () => sendMenuAction('redo'),
        },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        {
          label: 'Zoom In',
          accelerator: 'CmdOrCtrl+=',
          click: () => sendMenuAction('zoom-in'),
        },
        {
          label: 'Zoom Out',
          accelerator: 'CmdOrCtrl+-',
          click: () => sendMenuAction('zoom-out'),
        },
        {
          label: 'Reset Zoom (100%)',
          accelerator: 'CmdOrCtrl+0',
          click: () => sendMenuAction('zoom-reset'),
        },
        { type: 'separator' },
        {
          label: 'Toggle Folder Sidebar',
          accelerator: 'CmdOrCtrl+\\',
          click: () => sendMenuAction('toggle-sidebar'),
        },
        {
          label: 'Toggle Dark Mode',
          accelerator: 'CmdOrCtrl+Shift+D',
          click: () => sendMenuAction('toggle-theme'),
        },
        { type: 'separator' },
        { role: 'toggleDevTools' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        ...(isMac
          ? [{ type: 'separator' as const }, { role: 'front' as const }]
          : []),
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 920,
    minWidth: 900,
    minHeight: 620,
    title: 'Better Moodle Marking',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 14, y: 14 },
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#18181b' : '#f3f4f6',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: true,
    },
  });

  mainWindow.webContents.on('context-menu', (_event, params) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (!params.isEditable && !params.misspelledWord && !params.selectionText) {
      return;
    }

    const menuItems: Electron.MenuItemConstructorOptions[] = [];

    if (params.misspelledWord) {
      if (params.dictionarySuggestions.length > 0) {
        for (const suggestion of params.dictionarySuggestions) {
          menuItems.push({
            label: suggestion,
            click: () => mainWindow?.webContents.replaceMisspelling(suggestion),
          });
        }
      } else {
        menuItems.push({ label: 'No Guesses Found', enabled: false });
      }
      menuItems.push({ type: 'separator' });
      menuItems.push({
        label: `Add "${params.misspelledWord}" to Dictionary`,
        click: () =>
          mainWindow?.webContents.session.addWordToSpellCheckerDictionary(
            params.misspelledWord
          ),
      });
      menuItems.push({ type: 'separator' });
    }

    if (params.isEditable) {
      menuItems.push(
        { role: 'cut', enabled: params.editFlags.canCut },
        { role: 'copy', enabled: params.editFlags.canCopy },
        { role: 'paste', enabled: params.editFlags.canPaste },
        { type: 'separator' },
        { role: 'selectAll', enabled: params.editFlags.canSelectAll }
      );
    } else if (params.selectionText) {
      menuItems.push({ role: 'copy' });
    }

    if (menuItems.length > 0) {
      Menu.buildFromTemplate(menuItems).popup({ window: mainWindow });
    }
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173';
  const isDev = !app.isPackaged && process.env.NODE_ENV !== 'production';

  const loadApp = async () => {
    if (isDev) {
      try {
        await mainWindow!.loadURL(devUrl);
        return;
      } catch {
        // Fallback to built dist/index.html if dev server isn't running
      }
    }
    await mainWindow!.loadFile(path.join(__dirname, '../dist/index.html'));
  };

  loadApp();

  mainWindow.webContents.on('did-finish-load', () => {
    if (pendingOpenFilePath) {
      mainWindow?.webContents.send('app:open-file-path', pendingOpenFilePath);
      pendingOpenFilePath = null;
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// macOS Finder "Open With" support
app.on('open-file', (event, filePath) => {
  event.preventDefault();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('app:open-file-path', filePath);
    mainWindow.focus();
  } else {
    pendingOpenFilePath = filePath;
  }
});

// IPC Handlers
ipcMain.handle('dialog:openFile', async () => {
  const result = await dialog.showOpenDialog({
    properties: ['openFile'],
    filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0];
});

ipcMain.handle('dialog:openFolder', async () => {
  const result = await dialog.showOpenDialog({
    properties: ['openDirectory'],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  const folderPath = result.filePaths[0];
  const files = await scanFolderForPdfs(folderPath);
  return { folderPath, files };
});

ipcMain.handle('fs:scanFolder', async (_event, folderPath: string) => {
  const files = await scanFolderForPdfs(folderPath);
  return { folderPath, files };
});

ipcMain.handle('fs:readFile', async (_event, filePath: string) => {
  const buf = await fs.readFile(filePath);
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
});

ipcMain.handle(
  'fs:writeFile',
  async (_event, filePath: string, data: Uint8Array) => {
    const dir = path.dirname(filePath);
    const tmpPath = path.join(
      dir,
      `.markpdf-tmp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.pdf`
    );
    try {
      await fs.writeFile(tmpPath, Buffer.from(data));
      await fs.rename(tmpPath, filePath);
    } catch {
      // Fallback to direct write if atomic rename fails across volumes/permissions
      try {
        await fs.unlink(tmpPath);
      } catch {
        // ignore cleanup error
      }
      await fs.writeFile(filePath, Buffer.from(data));
    }
    return true;
  }
);

ipcMain.handle(
  'dialog:saveAs',
  async (_event, defaultPath: string, data: Uint8Array) => {
    const result = await dialog.showSaveDialog({
      defaultPath,
      filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
    });
    if (result.canceled || !result.filePath) return null;
    await fs.writeFile(result.filePath, Buffer.from(data));
    return result.filePath;
  }
);

ipcMain.handle('shell:revealInFinder', async (_event, filePath: string) => {
  shell.showItemInFolder(filePath);
});

ipcMain.handle('window:setTitle', (_event, title: string) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setTitle(title);
  }
});

ipcMain.handle(
  'theme:setSource',
  (_event, source: 'system' | 'light' | 'dark') => {
    nativeTheme.themeSource = source;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setBackgroundColor(
        nativeTheme.shouldUseDarkColors ? '#18181b' : '#f3f4f6'
      );
    }
  }
);

// Moodle Web Services IPC Handlers
ipcMain.handle('moodle:loadConfig', () => loadMoodleConfig());
ipcMain.handle('moodle:saveConfig', (_event, patch: Partial<MoodleConfig>) =>
  saveMoodleConfig(patch)
);
ipcMain.handle(
  'moodle:testConnection',
  (_event, override?: Partial<MoodleConfig>) => testMoodleConnection(override)
);
ipcMain.handle('moodle:listCourses', () => listMoodleCourses());
ipcMain.handle('moodle:listCourseGroups', (_event, courseId: number) =>
  listCourseGroups(courseId)
);
ipcMain.handle('moodle:listAssignments', (_event, courseId: number) =>
  listMoodleAssignments(courseId)
);
ipcMain.handle('dialog:chooseFolder', async () => {
  const result = await dialog.showOpenDialog({
    properties: ['openDirectory', 'createDirectory'],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0];
});
ipcMain.handle(
  'moodle:pullSubmissions',
  (
    _event,
    args: {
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
    }
  ) => pullAssignmentSubmissions(args)
);
ipcMain.handle(
  'moodle:getSubmissionFolderPath',
  (
    _event,
    args: {
      rootDir: string;
      courseShortname: string;
      assignmentName: string;
      groupName?: string;
    }
  ) => buildOrganizedSubmissionPath(args)
);
ipcMain.handle(
  'moodle:getAssignmentStudents',
  (_event, courseId: number, assignmentId: number) =>
    getAssignmentStudents(courseId, assignmentId)
);
ipcMain.handle(
  'moodle:submitGrade',
  (
    _event,
    args: {
      assignmentId: number;
      userid: number;
      grade: number;
      feedbackComment?: string;
      pdfFilePaths?: string[];
      workflowState?: string;
    }
  ) => submitMoodleGrade(args)
);
ipcMain.handle('moodle:listAttendanceActivities', (_event, courseId: number) =>
  listAttendanceActivities(courseId)
);
ipcMain.handle(
  'moodle:listAttendanceSessions',
  (_event, attendanceId: number) => listAttendanceSessions(attendanceId)
);
ipcMain.handle('moodle:getAttendanceSession', (_event, sessionId: number) =>
  getAttendanceSession(sessionId)
);
ipcMain.handle(
  'moodle:updateAttendanceStatus',
  (
    _event,
    args: {
      sessionId: number;
      studentId: number;
      takenById: number;
      statusId: number;
      statusSet: number;
    }
  ) => updateAttendanceStatus(args)
);
ipcMain.handle('moodle:pickMarkdownFile', async (_event, defaultDir?: string) => {
  const opts: Electron.OpenDialogOptions = {
    title: 'Select Obsidian Attendance Markdown File',
    properties: ['openFile'],
    filters: [{ name: 'Markdown Files', extensions: ['md'] }],
  };
  if (defaultDir) {
    try {
      await fs.access(defaultDir);
      opts.defaultPath = defaultDir;
    } catch {
      // ignore missing default dir
    }
  }
  const result = mainWindow
    ? await dialog.showOpenDialog(mainWindow, opts)
    : await dialog.showOpenDialog(opts);
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0];
});
ipcMain.handle(
  'moodle:syncAttendanceFromObsidian',
  (_event, args: { filePath: string; takenById: number }) =>
    syncAttendanceFromObsidian(args)
);

app.whenReady().then(() => {
  // Check CLI arg for PDF path (e.g., `electron . /path/to/file.pdf`)
  const argPdf = process.argv.find(
    (arg) => arg.toLowerCase().endsWith('.pdf') && !arg.startsWith('-')
  );
  if (argPdf && !pendingOpenFilePath) {
    pendingOpenFilePath = path.resolve(argPdf);
  }

  buildMenu();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
