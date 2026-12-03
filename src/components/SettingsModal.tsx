import React, { useEffect, useState } from 'react';
import type { MoodleSiteInfo, UpdateCheckResult } from '../types/electron';

export type SettingsTab = 'general' | 'moodle' | 'updates';

interface SettingsModalProps {
  isOpen: boolean;
  initialTab?: SettingsTab;
  availableUpdate: UpdateCheckResult | null;
  onUpdateFound: (update: UpdateCheckResult | null) => void;
  onClose: () => void;
  onMarkingRootDirChanged: (newDir: string) => void;
  onConfigSaved: () => void;
  onToast: (msg: string) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  initialTab = 'general',
  availableUpdate,
  onUpdateFound,
  onClose,
  onMarkingRootDirChanged,
  onConfigSaved,
  onToast,
}) => {
  const [tab, setTab] = useState<SettingsTab>(initialTab);

  // General / Marking folder
  const [markingRootDir, setMarkingRootDir] = useState('');
  const [autoCheckUpdates, setAutoCheckUpdates] = useState(true);

  // Moodle connection
  const [baseUrl, setBaseUrl] = useState('');
  const [mobileToken, setMobileToken] = useState('');
  const [attendanceToken, setAttendanceToken] = useState('');
  const [testingConn, setTestingConn] = useState(false);
  const [siteInfo, setSiteInfo] = useState<MoodleSiteInfo | null>(null);
  const [connError, setConnError] = useState<string | null>(null);

  // Updates
  const [appVersion, setAppVersion] = useState('0.2.0');
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateCheckedUpToDate, setUpdateCheckedUpToDate] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<{
    downloaded: number;
    total: number | null;
  } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setTab(initialTab);
    setConnError(null);
    setUpdateError(null);
    setUpdateCheckedUpToDate(false);

    window.markpdf?.getAppVersion?.().then((v) => setAppVersion(v)).catch(() => {});

    window.markpdf?.moodle
      .loadConfig()
      .then((cfg) => {
        setMarkingRootDir(cfg.markingRootDir ?? '');
        setAutoCheckUpdates(cfg.autoCheckUpdates !== false);
        setBaseUrl(cfg.baseUrl ?? '');
        setMobileToken(cfg.mobileToken ?? '');
        setAttendanceToken(cfg.attendanceToken ?? '');
      })
      .catch(() => {});
  }, [isOpen, initialTab]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleChooseMarkingRoot = async () => {
    if (!window.markpdf?.moodle) return;
    const chosen = await window.markpdf.moodle.chooseFolder();
    if (!chosen) return;
    setMarkingRootDir(chosen);
    await window.markpdf.moodle.saveConfig({ markingRootDir: chosen });
    onMarkingRootDirChanged(chosen);
    onToast(`Marking folder set to ${chosen}`);
  };

  const handleToggleAutoCheck = async (checked: boolean) => {
    setAutoCheckUpdates(checked);
    await window.markpdf?.moodle.saveConfig({ autoCheckUpdates: checked });
  };

  const handleSaveAndTestMoodle = async () => {
    if (!window.markpdf?.moodle) return;
    setTestingConn(true);
    setConnError(null);
    setSiteInfo(null);
    try {
      const saved = await window.markpdf.moodle.saveConfig({
        baseUrl,
        mobileToken,
        attendanceToken,
      });
      setBaseUrl(saved.baseUrl);
      const info = await window.markpdf.moodle.testConnection(saved);
      setSiteInfo(info);
      onConfigSaved();
      onToast(`Connected to ${info.sitename} as ${info.fullname}`);
    } catch (err) {
      setConnError(err instanceof Error ? err.message : String(err));
    } finally {
      setTestingConn(false);
    }
  };

  const handleCheckForUpdates = async () => {
    if (!window.markpdf?.checkForUpdates) {
      setUpdateError('In-app updater is only available in packaged Tauri builds.');
      return;
    }
    setCheckingUpdate(true);
    setUpdateError(null);
    setUpdateCheckedUpToDate(false);
    try {
      const res = await window.markpdf.checkForUpdates();
      setAppVersion(res.currentVersion);
      if (res.available) {
        onUpdateFound(res);
      } else {
        onUpdateFound(null);
        setUpdateCheckedUpToDate(true);
      }
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : String(err));
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleInstallUpdate = async () => {
    if (!window.markpdf?.installUpdate) return;
    setInstallingUpdate(true);
    setUpdateError(null);
    setDownloadProgress({ downloaded: 0, total: null });
    try {
      await window.markpdf.installUpdate((downloaded, total) => {
        setDownloadProgress({ downloaded, total });
      });
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : String(err));
      setInstallingUpdate(false);
    }
  };

  const pct =
    downloadProgress && downloadProgress.total && downloadProgress.total > 0
      ? Math.min(
          100,
          Math.round((downloadProgress.downloaded / downloadProgress.total) * 100)
        )
      : null;

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card settings-modal" role="dialog" aria-label="Settings">
        <div className="moodle-header">
          <div className="moodle-title">Settings</div>
          <button
            type="button"
            className="tb-btn icon-btn"
            onClick={onClose}
            title="Close (Esc)"
          >
            ×
          </button>
        </div>

        <div className="moodle-tabs">
          <button
            type="button"
            className={`moodle-tab ${tab === 'general' ? 'active' : ''}`}
            onClick={() => setTab('general')}
          >
            Marking Folder
          </button>
          <button
            type="button"
            className={`moodle-tab ${tab === 'moodle' ? 'active' : ''}`}
            onClick={() => setTab('moodle')}
          >
            Moodle
          </button>
          <button
            type="button"
            className={`moodle-tab ${tab === 'updates' ? 'active' : ''}`}
            onClick={() => setTab('updates')}
          >
            Updates
            {availableUpdate?.available && (
              <span className="settings-update-dot" title="Update available" />
            )}
          </button>
        </div>

        <div className="moodle-body modal-body">
          {tab === 'general' && (
            <div className="moodle-section">
              <div className="moodle-field">
                <span>Destination / Marking Root Folder</span>
                <div className="moodle-path-row">
                  <input
                    type="text"
                    readOnly
                    placeholder="Choose marking root folder…"
                    value={markingRootDir}
                  />
                  <button
                    type="button"
                    className="tb-btn"
                    onClick={handleChooseMarkingRoot}
                  >
                    Choose…
                  </button>
                </div>
                <div className="moodle-hint">
                  Pulled Moodle submissions are automatically organised into{' '}
                  <code>&lt;root&gt;/&lt;course&gt;/&lt;assignment&gt;/&lt;group&gt;/</code>.
                  This folder is remembered across restarts.
                </div>
              </div>
            </div>
          )}

          {tab === 'moodle' && (
            <div className="moodle-section">
              <label className="moodle-field">
                <span>Moodle Site URL</span>
                <input
                  type="url"
                  placeholder="https://moodle.your-university.edu"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                />
              </label>

              <label className="moodle-field">
                <span>Moodle Mobile Web Service Token (Assignments &amp; Grading)</span>
                <input
                  type="password"
                  placeholder="32-character token from Moodle → Preferences → Security keys"
                  value={mobileToken}
                  onChange={(e) => setMobileToken(e.target.value)}
                />
              </label>

              <label className="moodle-field">
                <span>Attendance Service Token (Optional — for Attendance)</span>
                <input
                  type="password"
                  placeholder="Attendance security key (if separate from mobile token)"
                  value={attendanceToken}
                  onChange={(e) => setAttendanceToken(e.target.value)}
                />
              </label>

              <div className="moodle-hint">
                Find your security keys in Moodle under{' '}
                <strong>Profile → Preferences → Security keys</strong>. Tokens
                are stored locally on your machine only.
              </div>

              <div className="moodle-actions-row">
                <button
                  type="button"
                  className="tb-btn primary"
                  disabled={testingConn || !baseUrl || !mobileToken}
                  onClick={handleSaveAndTestMoodle}
                >
                  {testingConn ? 'Testing…' : 'Save & Test Connection'}
                </button>
              </div>

              {connError && <div className="moodle-alert error">{connError}</div>}
              {siteInfo && (
                <div className="moodle-alert success">
                  <div>
                    <strong>Connected to {siteInfo.sitename}</strong>
                  </div>
                  <div>
                    Logged in as {siteInfo.fullname} ({siteInfo.username})
                  </div>
                  <div>
                    Assignment API:{' '}
                    {siteInfo.assignFunctions.length > 0
                      ? `✓ (${siteInfo.assignFunctions.length} functions)`
                      : '✗ Not available'}
                    {' · '}
                    Attendance API:{' '}
                    {siteInfo.attendanceFunctions.length > 0
                      ? `✓ (${siteInfo.attendanceFunctions.length} functions)`
                      : 'Not configured'}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'updates' && (
            <div className="moodle-section">
              <div className="settings-version-row">
                <div>
                  <div className="settings-version-title">
                    Better Moodle Marking
                  </div>
                  <div className="moodle-hint">
                    Installed version: <code>v{appVersion}</code> · Updates
                    fetched from GitHub Releases
                  </div>
                </div>
                <button
                  type="button"
                  className="tb-btn primary"
                  disabled={checkingUpdate || installingUpdate}
                  onClick={handleCheckForUpdates}
                >
                  {checkingUpdate ? 'Checking…' : 'Check for Updates'}
                </button>
              </div>

              <label className="moodle-checkbox">
                <input
                  type="checkbox"
                  checked={autoCheckUpdates}
                  onChange={(e) => handleToggleAutoCheck(e.target.checked)}
                />
                <span>Automatically check for updates when the app starts</span>
              </label>

              {updateError && <div className="moodle-alert error">{updateError}</div>}

              {updateCheckedUpToDate && !availableUpdate?.available && (
                <div className="moodle-alert success">
                  You&apos;re up to date — <strong>v{appVersion}</strong> is the
                  latest version.
                </div>
              )}

              {availableUpdate?.available && (
                <div className="settings-update-card">
                  <div className="settings-update-card-header">
                    <strong>
                      New version available: v{availableUpdate.version}
                    </strong>
                    <button
                      type="button"
                      className="tb-btn primary"
                      disabled={installingUpdate}
                      onClick={handleInstallUpdate}
                    >
                      {installingUpdate
                        ? pct !== null
                          ? `Installing (${pct}%)…`
                          : 'Downloading…'
                        : 'Download & Install'}
                    </button>
                  </div>
                  {availableUpdate.notes && (
                    <pre className="settings-update-notes">
                      {availableUpdate.notes}
                    </pre>
                  )}
                  {installingUpdate && (
                    <div className="settings-progress-track">
                      <div
                        className="settings-progress-bar"
                        style={{ width: `${pct ?? 35}%` }}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
