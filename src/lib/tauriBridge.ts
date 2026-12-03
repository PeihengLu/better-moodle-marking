import { getVersion } from '@tauri-apps/api/app';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import { relaunch } from '@tauri-apps/plugin-process';
import { check as checkUpdater, type Update } from '@tauri-apps/plugin-updater';
import type { FolderPdfEntry } from '../types/annotations';
import type { MarkPdfApi, UpdateCheckResult } from '../types/electron';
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
  pullAssignmentSubmissions,
  saveMoodleConfig,
  submitMoodleGrade,
  syncAttendanceFromObsidian,
  testMoodleConnection,
  updateAttendanceStatus,
} from './moodleTauri';

let cachedUpdate: Update | null = null;

function encodeHexUtf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

async function writeRawFileBytes(filePath: string, data: Uint8Array): Promise<boolean> {
  return invoke<boolean>('write_file_bytes', data, {
    headers: { 'x-file-path': encodeHexUtf8(filePath) },
  });
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function installTauriBridge(): void {
  if (!isTauriRuntime() || window.markpdf) return;

  const api: MarkPdfApi = {
    openFileDialog: async () => {
      const selected = await openDialog({
        multiple: false,
        directory: false,
        filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
      });
      return typeof selected === 'string' ? selected : null;
    },

    openFolderDialog: async () => {
      const selected = await openDialog({
        multiple: false,
        directory: true,
      });
      if (typeof selected !== 'string') return null;
      return invoke<{ folderPath: string; files: FolderPdfEntry[] }>('scan_folder', {
        folderPath: selected,
      });
    },

    scanFolder: async (folderPath: string) => {
      return invoke<{ folderPath: string; files: FolderPdfEntry[] }>('scan_folder', {
        folderPath,
      });
    },

    readFile: async (filePath: string) => {
      const buf = await invoke<ArrayBuffer>('read_file_bytes', { filePath });
      return new Uint8Array(buf);
    },

    writeFile: async (filePath: string, data: Uint8Array) => {
      return writeRawFileBytes(filePath, data);
    },

    saveAsDialog: async (defaultPath: string, data: Uint8Array) => {
      const dest = await saveDialog({
        defaultPath,
        filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
      });
      if (!dest) return null;
      await writeRawFileBytes(dest, data);
      return dest;
    },

    revealInFinder: async (filePath: string) => {
      await invoke('reveal_in_file_manager', { filePath });
    },

    setWindowTitle: async (title: string) => {
      await getCurrentWindow().setTitle(title);
    },

    setThemeSource: async (source: 'system' | 'light' | 'dark') => {
      await invoke('set_theme_source', { source });
    },

    getPathForFile: (file: File) => {
      const maybePath = (file as File & { path?: string }).path;
      return typeof maybePath === 'string' ? maybePath : '';
    },

    onMenuAction: (callback: (action: string) => void) => {
      let unlisten: (() => void) | null = null;
      let disposed = false;
      listen<string>('menu:action', (event) => {
        callback(event.payload);
      }).then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      });
      return () => {
        disposed = true;
        if (unlisten) unlisten();
      };
    },

    onOpenFilePath: (callback: (filePath: string) => void) => {
      let unlistenOpen: (() => void) | null = null;
      let unlistenDrop: (() => void) | null = null;
      let disposed = false;

      invoke<string | null>('get_initial_open_file')
        .then((initial) => {
          if (!disposed && initial) callback(initial);
        })
        .catch(() => {});

      listen<string>('app:open-file-path', (event) => {
        if (event.payload) callback(event.payload);
      }).then((fn) => {
        if (disposed) fn();
        else unlistenOpen = fn;
      });

      getCurrentWindow()
        .onDragDropEvent((event) => {
          if (event.payload.type === 'drop') {
            const pdf = event.payload.paths.find((p) =>
              p.toLowerCase().endsWith('.pdf')
            );
            if (pdf) callback(pdf);
          }
        })
        .then((fn) => {
          if (disposed) fn();
          else unlistenDrop = fn;
        })
        .catch(() => {});

      return () => {
        disposed = true;
        if (unlistenOpen) unlistenOpen();
        if (unlistenDrop) unlistenDrop();
      };
    },

    getAppVersion: async () => {
      try {
        return await getVersion();
      } catch {
        return '0.2.0';
      }
    },

    checkForUpdates: async (): Promise<UpdateCheckResult> => {
      const currentVersion = await getVersion().catch(() => '0.2.0');
      const update = await checkUpdater();
      if (!update) {
        cachedUpdate = null;
        return { available: false, currentVersion };
      }
      cachedUpdate = update;
      return {
        available: true,
        currentVersion,
        version: update.version,
        notes: update.body ?? '',
        date: update.date ?? undefined,
      };
    },

    installUpdate: async (
      onProgress?: (downloadedBytes: number, totalBytes: number | null) => void
    ) => {
      const update = cachedUpdate ?? (await checkUpdater());
      if (!update) {
        throw new Error('No update is currently available.');
      }
      let downloaded = 0;
      let total: number | null = null;
      await update.downloadAndInstall((event) => {
        if (event.event === 'Started') {
          total = event.data.contentLength ?? null;
          onProgress?.(0, total);
        } else if (event.event === 'Progress') {
          downloaded += event.data.chunkLength;
          onProgress?.(downloaded, total);
        } else if (event.event === 'Finished') {
          onProgress?.(total ?? downloaded, total);
        }
      });
      await relaunch();
    },

    moodle: {
      loadConfig: () => loadMoodleConfig(),
      saveConfig: (patch) => saveMoodleConfig(patch),
      testConnection: (override) => testMoodleConnection(override),
      listCourses: () => listMoodleCourses(),
      listCourseGroups: (courseId) => listCourseGroups(courseId),
      listAssignments: (courseId) => listMoodleAssignments(courseId),
      chooseFolder: async () => {
        const selected = await openDialog({
          multiple: false,
          directory: true,
        });
        return typeof selected === 'string' ? selected : null;
      },
      pullSubmissions: (args) => pullAssignmentSubmissions(args),
      getSubmissionFolderPath: async (args) => buildOrganizedSubmissionPath(args),
      getAssignmentStudents: (courseId, assignmentId) =>
        getAssignmentStudents(courseId, assignmentId),
      submitGrade: (args) => submitMoodleGrade(args),
      listAttendanceActivities: (courseId) => listAttendanceActivities(courseId),
      listAttendanceSessions: (attendanceId) =>
        listAttendanceSessions(attendanceId),
      getAttendanceSession: (sessionId) => getAttendanceSession(sessionId),
      updateAttendanceStatus: (args) => updateAttendanceStatus(args),
      pickMarkdownFile: async (defaultDir?: string) => {
        const selected = await openDialog({
          multiple: false,
          directory: false,
          defaultPath: defaultDir,
          filters: [{ name: 'Markdown Notes', extensions: ['md', 'markdown'] }],
        });
        return typeof selected === 'string' ? selected : null;
      },
      syncAttendanceFromObsidian: (args) => syncAttendanceFromObsidian(args),
    },
  };

  window.markpdf = api;
}
