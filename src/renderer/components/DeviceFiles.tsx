import React, { useState } from 'react';
import { useIpc } from '../hooks/useIpc';

interface FileEntry {
  name: string;
  type: number;
  size: number;
  modifiedAt: string | null;
}

interface Props {
  connected: boolean;
  settings: { ftpRemotePath: string; [key: string]: any };
  addToast: (type: 'success' | 'error' | 'info', msg: string) => void;
  sendCommand: (command: string, args?: any) => Promise<any>;
}

export function DeviceFiles({ connected, settings, addToast, sendCommand }: Props) {
  const ipc = useIpc();
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [playlistFiles, setPlaylistFiles] = useState<string[]>([]);
  const [playlistPlaybackValues, setPlaylistPlaybackValues] = useState<Record<number, number>>({});
  const [loading, setLoading] = useState(false);
  const [activating, setActivating] = useState<string | null>(null);
  const [settingPlayback, setSettingPlayback] = useState<number | null>(null);
  const [bulkSettingPlayback, setBulkSettingPlayback] = useState(false);
  const [currentPath, setCurrentPath] = useState(settings.ftpRemotePath || '/');
  const [mode, setMode] = useState<'ftp' | 'tcp'>('tcp');

  const formatPlaylistIndex = (playlistIndex: number): string => String(playlistIndex).padStart(4, '0');

  const handleRefresh = async (dir?: string) => {
    if (mode === 'tcp') {
      return handleTcpPlaylist();
    }
    if (!ipc) return;
    const target = dir ?? currentPath;
    setLoading(true);
    try {
      const res = await ipc.invoke('ftp:list', target);
      if (res.ok) {
        setFiles(res.files as FileEntry[]);
        setCurrentPath(target);
        addToast('info', `Found ${(res.files as FileEntry[]).length} item(s) in ${target}`);
      } else {
        addToast('error', `Failed to list files: ${res.message}`);
      }
    } catch (err: any) {
      addToast('error', `FTP error: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleTcpPlaylist = async () => {
    if (!connected) {
      addToast('error', 'TCP not connected');
      return;
    }
    setLoading(true);
    try {
      const res = await sendCommand('getPlaylist');
      if (res.ok && res.data?.parsed?.files) {
        const fileList = res.data.parsed.files as string[];
        setPlaylistFiles(fileList);
        setPlaylistPlaybackValues(prev => {
          const next: Record<number, number> = {};
          for (let i = 0; i < fileList.length; i++) {
            const match = fileList[i].match(/\?(\d{1,2})$/);
            const parsed = match ? parseInt(match[1], 10) : NaN;
            const parsedValue = Number.isNaN(parsed) ? undefined : Math.max(0, Math.min(60, parsed));
            next[i] = parsedValue ?? prev[i] ?? 0;
          }
          return next;
        });
        addToast('info', `Playlist: ${fileList.length} file(s)`);
      } else {
        addToast('error', `Failed to get playlist: ${res.message || 'no files in response'}`);
      }
    } catch (err: any) {
      addToast('error', `Playlist error: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  const navigateUp = () => {
    const parts = currentPath.replace(/\/$/, '').split('/').filter(Boolean);
    parts.pop();
    const parent = '/' + parts.join('/');
    handleRefresh(parent.endsWith('/') ? parent : parent + '/');
  };

  const navigateInto = (dirName: string) => {
    const target = (currentPath.endsWith('/') ? currentPath : currentPath + '/') + dirName + '/';
    handleRefresh(target);
  };

  const stripPlaylistSuffix = (filename: string): string => filename.replace(/\?\d+$/, '');

  const handleSetPlaying = async (filename: string) => {
    if (!connected) {
      addToast('error', 'TCP not connected');
      return;
    }
    setActivating(filename);
    try {
      const playing = stripPlaylistSuffix(filename);
      const res = await sendCommand('setPlayingFile', { filename: playing });
      if (res.ok) {
        addToast('success', `Now playing: ${playing}`);
      }
    } finally {
      setActivating(null);
    }
  };

  const handleSetPlayingByIndex = async (filename: string, playlistIndex: number) => {
    if (!connected) {
      addToast('error', 'TCP not connected');
      return;
    }
    setActivating(filename);
    try {
      const playing = String(playlistIndex).padStart(4, '0');
      const res = await sendCommand('setPlayingFile', { filename: playing });
      if (res.ok) {
        addToast('success', `Now playing index: ${playing}`);
      }
    } finally {
      setActivating(null);
    }
  };

  const handleAdjustPlaybackValue = async (playlistIndex: number, delta: number) => {
    if (!connected) {
      addToast('error', 'TCP not connected');
      return;
    }
    if (!ipc) return;

    const current = playlistPlaybackValues[playlistIndex] ?? 0;
    const next = Math.max(0, Math.min(60, current + delta));
    if (next === current) return;

    setSettingPlayback(playlistIndex);
    try {
      const payload = `playback=${formatPlaylistIndex(playlistIndex)}?${next}`;
      const res = await ipc.invoke('cmd:send-raw', 0x1d, payload);
      if (res.ok) {
        setPlaylistPlaybackValues(prev => ({ ...prev, [playlistIndex]: next }));
        addToast('success', `Set playback=${formatPlaylistIndex(playlistIndex)}?${next}`);
      } else {
        addToast('error', `Failed to set playback: ${res.message || 'unknown error'}`);
      }
    } catch (err: any) {
      addToast('error', `Playback update error: ${err.message}`);
    } finally {
      setSettingPlayback(null);
    }
  };

  const handleSetAllPlayback = async (targetValue: 0 | 1) => {
    if (!connected) {
      addToast('error', 'TCP not connected');
      return;
    }
    if (!ipc) return;
    if (playlistFiles.length === 0) {
      addToast('info', 'No playlist files loaded');
      return;
    }

    setBulkSettingPlayback(true);
    try {
      let failed = 0;
      for (let i = 0; i < playlistFiles.length; i++) {
        const payload = `playback=${formatPlaylistIndex(i)}?${targetValue}`;
        const res = await ipc.invoke('cmd:send-raw', 0x1d, payload);
        if (!res.ok) {
          failed++;
        }
      }

      if (failed === 0) {
        setPlaylistPlaybackValues(prev => {
          const next = { ...prev };
          for (let i = 0; i < playlistFiles.length; i++) {
            next[i] = targetValue;
          }
          return next;
        });
        addToast('success', targetValue === 0
          ? `Disabled all ${playlistFiles.length} playlist file(s)`
          : `Enabled all ${playlistFiles.length} playlist file(s) once`);
      } else {
        addToast('error', `Bulk update completed with ${failed} failure(s)`);
      }
    } catch (err: any) {
      addToast('error', `Bulk playback update error: ${err.message}`);
    } finally {
      setBulkSettingPlayback(false);
    }
  };

  const formatSize = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <div className="panel">
      <div className="panel-header">Device Files</div>
      <div className="panel-body">
        <p className="text-muted text-sm mb-2">
          List files on the device via FTP and select one to play.
        </p>

        <div style={{ display: 'flex', gap: 6, marginBottom: 8, alignItems: 'center' }}>
          <select
            value={mode}
            onChange={e => setMode(e.target.value as 'ftp' | 'tcp')}
            style={{ fontSize: 11, padding: '4px 6px' }}
          >
            <option value="tcp">TCP Playlist (0x1D)</option>
            <option value="ftp">FTP Browse</option>
          </select>
          {mode === 'ftp' && (
            <button className="btn btn-secondary" onClick={navigateUp} disabled={loading || currentPath === '/'}>
              ↑ Parent
            </button>
          )}
          <button
            className="btn btn-primary"
            disabled={loading}
            onClick={() => handleRefresh()}
          >
            {loading ? 'Loading...' : 'Refresh'}
          </button>
          {mode === 'ftp' && (
            <span className="text-muted" style={{ fontSize: 11 }}>{currentPath}</span>
          )}
        </div>

        {/* TCP Playlist mode */}
        {mode === 'tcp' && playlistFiles.length > 0 && (
          <div style={{ marginTop: 10 }}>
            <h4 style={{ fontSize: 11, color: 'var(--accent)', marginBottom: 6 }}>
              Playlist ({playlistFiles.length} files)
            </h4>
            <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
              <button
                className="btn btn-secondary btn-sm"
                disabled={!connected || bulkSettingPlayback || settingPlayback !== null}
                onClick={() => handleSetAllPlayback(0)}
              >
                {bulkSettingPlayback ? 'Applying...' : 'Disable All Files'}
              </button>
              <button
                className="btn btn-secondary btn-sm"
                disabled={!connected || bulkSettingPlayback || settingPlayback !== null}
                onClick={() => handleSetAllPlayback(1)}
              >
                {bulkSettingPlayback ? 'Applying...' : 'Enable All Files Once'}
              </button>
            </div>
            <div style={{ maxHeight: 400, overflowY: 'auto' }}>
              {playlistFiles.map((name, idx) => (
                <div
                  key={name}
                  className="file-info"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '6px 8px',
                    borderBottom: '1px solid var(--border)',
                    gap: 8,
                  }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 12, wordBreak: 'break-all' }}>
                      📄 {name}
                    </div>
                  </div>
                  <button
                    className="btn btn-primary btn-sm"
                    disabled={!connected || activating === name}
                    onClick={() => handleSetPlaying(name)}
                    style={{ flexShrink: 0 }}
                  >
                    {activating === name ? '...' : 'Play Filename'}
                  </button>
                  <button
                    className="btn btn-secondary btn-sm"
                    disabled={!connected || activating === name}
                    onClick={() => handleSetPlayingByIndex(name, idx)}
                    style={{ flexShrink: 0 }}
                  >
                    {activating === name ? '...' : 'Play Position'}
                  </button>
                  <button
                    className="btn btn-secondary btn-sm"
                    disabled={!connected || settingPlayback === idx || (playlistPlaybackValues[idx] ?? 0) <= 0}
                    onClick={() => handleAdjustPlaybackValue(idx, -1)}
                    style={{ flexShrink: 0, minWidth: 28 }}
                    title="Decrease playback value"
                  >
                    -
                  </button>
                  <span
                    className="text-muted"
                    style={{ minWidth: 24, textAlign: 'center', fontSize: 11, fontFamily: 'monospace' }}
                  >
                    {playlistPlaybackValues[idx] ?? 0}
                  </span>
                  <button
                    className="btn btn-secondary btn-sm"
                    disabled={!connected || settingPlayback === idx || (playlistPlaybackValues[idx] ?? 0) >= 60}
                    onClick={() => handleAdjustPlaybackValue(idx, 1)}
                    style={{ flexShrink: 0, minWidth: 28 }}
                    title="Increase playback value"
                  >
                    +
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {mode === 'tcp' && !loading && playlistFiles.length === 0 && (
          <p className="text-muted text-sm mt-2">No playlist loaded. Press Refresh to fetch via TCP.</p>
        )}

        {/* FTP Browse mode */}
        {mode === 'ftp' && files.length > 0 && (
          <div style={{ marginTop: 10 }}>
            <h4 style={{ fontSize: 11, color: 'var(--accent)', marginBottom: 6 }}>
              {currentPath} ({files.length} items)
            </h4>
            <div style={{ maxHeight: 400, overflowY: 'auto' }}>
              {files.map(f => {
                const isDir = f.type === 2;
                return (
                  <div
                    key={f.name}
                    className="file-info"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '6px 8px',
                      borderBottom: '1px solid var(--border)',
                      gap: 8,
                    }}
                  >
                    <div
                      style={{ flex: 1, minWidth: 0, cursor: isDir ? 'pointer' : 'default' }}
                      onClick={isDir ? () => navigateInto(f.name) : undefined}
                    >
                      <div style={{ fontWeight: 600, fontSize: 12, wordBreak: 'break-all' }}>
                        {isDir ? '📁 ' : '📄 '}{f.name}
                      </div>
                      <div className="text-muted" style={{ fontSize: 10 }}>
                        {isDir ? 'Directory' : formatSize(f.size)}
                        {f.modifiedAt && ` · ${new Date(f.modifiedAt).toLocaleString()}`}
                      </div>
                    </div>
                    {!isDir && (
                      <button
                        className="btn btn-primary btn-sm"
                        disabled={!connected || activating === f.name}
                        onClick={() => handleSetPlaying(f.name)}
                        style={{ flexShrink: 0 }}
                      >
                        {activating === f.name ? '...' : 'Play'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {mode === 'ftp' && !loading && files.length === 0 && (
          <p className="text-muted text-sm mt-2">No files loaded. Press Refresh to fetch.</p>
        )}
      </div>
    </div>
  );
}
