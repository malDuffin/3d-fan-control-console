import React, { useState } from 'react';
import { useIpc } from '../hooks/useIpc';

interface FileEntry {
  name: string;
  type: number; // 1 = file, 2 = directory
  size: number;
  modifiedAt: string | null;
}

interface Props {
  addToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

export function FtpManager({ addToast }: Props) {
  const ipc = useIpc();
  const [currentPath, setCurrentPath] = useState('/');
  const [pathInput, setPathInput] = useState('/');
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  // Rename state
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameTo, setRenameTo] = useState('');

  // Mkdir state
  const [mkdirName, setMkdirName] = useState('');

  const refresh = async (dir?: string) => {
    if (!ipc) return;
    const target = dir ?? currentPath;
    setLoading(true);
    try {
      const res = await ipc.invoke('ftp:list', target);
      if (res.ok) {
        setFiles(res.files as FileEntry[]);
        setCurrentPath(target);
        setPathInput(target);
        setSelected(new Set());
        addToast('info', `${(res.files as FileEntry[]).length} item(s) in ${target}`);
      } else {
        addToast('error', `List failed: ${res.message}`);
      }
    } catch (err: any) {
      addToast('error', `FTP error: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  const navigateTo = (dir: string) => {
    let target: string;
    if (dir === '..') {
      const parts = currentPath.replace(/\/$/, '').split('/').filter(Boolean);
      parts.pop();
      target = '/' + parts.join('/');
      if (!target.endsWith('/')) target += '/';
    } else {
      target = currentPath.endsWith('/') ? currentPath + dir : currentPath + '/' + dir;
      if (!target.endsWith('/')) target += '/';
    }
    refresh(target);
  };

  const handleDownload = async (name: string) => {
    if (!ipc) return;
    const remotePath = (currentPath.endsWith('/') ? currentPath : currentPath + '/') + name;
    const res = await ipc.invoke('ftp:download', remotePath);
    if (res.ok) {
      addToast('success', res.message);
    } else {
      addToast('error', res.message);
    }
  };

  const handleDelete = async (name: string, isDir: boolean) => {
    if (!ipc) return;
    if (!window.confirm(`Delete ${isDir ? 'directory' : 'file'} "${name}"?`)) return;
    const remotePath = (currentPath.endsWith('/') ? currentPath : currentPath + '/') + name;
    const res = isDir
      ? await ipc.invoke('ftp:delete-dir', remotePath)
      : await ipc.invoke('ftp:delete', remotePath);
    if (res.ok) {
      addToast('success', res.message);
      refresh();
    } else {
      addToast('error', res.message);
    }
  };

  const handleRename = async (oldName: string) => {
    if (!ipc || !renameTo.trim()) return;
    const base = currentPath.endsWith('/') ? currentPath : currentPath + '/';
    const res = await ipc.invoke('ftp:rename', base + oldName, base + renameTo.trim());
    if (res.ok) {
      addToast('success', res.message);
      setRenaming(null);
      setRenameTo('');
      refresh();
    } else {
      addToast('error', res.message);
    }
  };

  const handleMkdir = async () => {
    if (!ipc || !mkdirName.trim()) return;
    const target = (currentPath.endsWith('/') ? currentPath : currentPath + '/') + mkdirName.trim();
    const res = await ipc.invoke('ftp:mkdir', target);
    if (res.ok) {
      addToast('success', res.message);
      setMkdirName('');
      refresh();
    } else {
      addToast('error', res.message);
    }
  };

  const handleUpload = async () => {
    if (!ipc) return;
    const res = await ipc.invoke('ftp:upload-file', currentPath);
    if (res.ok) {
      addToast('success', res.message);
      refresh();
    } else {
      if (res.message !== 'Cancelled') addToast('error', res.message);
    }
  };

  const handleBulkDelete = async () => {
    if (!ipc || selected.size === 0) return;
    if (!window.confirm(`Delete ${selected.size} selected item(s)?`)) return;
    const base = currentPath.endsWith('/') ? currentPath : currentPath + '/';
    let ok = 0;
    let fail = 0;
    for (const name of selected) {
      const entry = files.find(f => f.name === name);
      const isDir = entry?.type === 2;
      const remotePath = base + name;
      const res = isDir
        ? await ipc.invoke('ftp:delete-dir', remotePath)
        : await ipc.invoke('ftp:delete', remotePath);
      if (res.ok) ok++; else fail++;
    }
    addToast(fail === 0 ? 'success' : 'error', `Deleted ${ok}, failed ${fail}`);
    refresh();
  };

  const toggleSelect = (name: string) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name); else next.add(name);
      return next;
    });
  };

  const formatSize = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
      {/* Navigation & Actions */}
      <div className="panel" style={{ flex: '1 1 100%' }}>
        <div className="panel-header">FTP File Manager</div>
        <div className="panel-body">
          {/* Path bar */}
          <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
            <input
              value={pathInput}
              onChange={e => setPathInput(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') refresh(pathInput); }}
              style={{ flex: 1 }}
              placeholder="Remote path"
            />
            <button className="btn btn-primary" disabled={loading} onClick={() => refresh(pathInput)}>
              {loading ? 'Loading...' : 'Go'}
            </button>
            <button className="btn btn-secondary" disabled={loading} onClick={() => refresh()}>
              Refresh
            </button>
          </div>

          {/* Action bar */}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
            <button className="btn btn-secondary" onClick={() => navigateTo('..')} disabled={currentPath === '/'}>
              ↑ Parent
            </button>
            <button className="btn btn-primary" onClick={handleUpload}>
              Upload File...
            </button>
            {selected.size > 0 && (
              <button className="btn btn-danger" onClick={handleBulkDelete}>
                Delete Selected ({selected.size})
              </button>
            )}
          </div>

          {/* Mkdir */}
          <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
            <input
              value={mkdirName}
              onChange={e => setMkdirName(e.target.value)}
              placeholder="New folder name"
              onKeyDown={e => { if (e.key === 'Enter') handleMkdir(); }}
              style={{ width: 200 }}
            />
            <button className="btn btn-secondary" onClick={handleMkdir} disabled={!mkdirName.trim()}>
              Create Folder
            </button>
          </div>

          {/* File list */}
          <div style={{ fontSize: 11, color: 'var(--accent)', marginBottom: 4, fontWeight: 600 }}>
            {currentPath} ({files.length} items)
          </div>

          <div style={{ maxHeight: 500, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 4 }}>
            {files.length === 0 && !loading && (
              <div style={{ padding: 12, color: 'var(--text-muted)', textAlign: 'center', fontSize: 12 }}>
                No files. Press Go or Refresh to fetch.
              </div>
            )}
            {files.map(f => {
              const isDir = f.type === 2;
              return (
                <div
                  key={f.name}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    padding: '5px 8px',
                    borderBottom: '1px solid var(--border)',
                    gap: 6,
                    background: selected.has(f.name) ? 'rgba(0,170,255,0.08)' : undefined,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={selected.has(f.name)}
                    onChange={() => toggleSelect(f.name)}
                    style={{ margin: 0 }}
                  />
                  <div
                    style={{
                      flex: 1,
                      minWidth: 0,
                      cursor: isDir ? 'pointer' : 'default',
                    }}
                    onClick={isDir ? () => navigateTo(f.name) : undefined}
                  >
                    {renaming === f.name ? (
                      <div style={{ display: 'flex', gap: 4 }}>
                        <input
                          value={renameTo}
                          onChange={e => setRenameTo(e.target.value)}
                          onKeyDown={e => { if (e.key === 'Enter') handleRename(f.name); if (e.key === 'Escape') setRenaming(null); }}
                          autoFocus
                          style={{ flex: 1, fontSize: 12 }}
                        />
                        <button className="btn btn-primary btn-sm" onClick={() => handleRename(f.name)}>OK</button>
                        <button className="btn btn-secondary btn-sm" onClick={() => setRenaming(null)}>×</button>
                      </div>
                    ) : (
                      <>
                        <span style={{ fontWeight: 600, fontSize: 12, wordBreak: 'break-all' }}>
                          {isDir ? '📁 ' : '📄 '}{f.name}
                        </span>
                        <div className="text-muted" style={{ fontSize: 10 }}>
                          {isDir ? 'Directory' : formatSize(f.size)}
                          {f.modifiedAt && ` · ${new Date(f.modifiedAt).toLocaleString()}`}
                        </div>
                      </>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                    {!isDir && (
                      <button className="btn btn-secondary btn-sm" onClick={() => handleDownload(f.name)} title="Download">
                        ↓
                      </button>
                    )}
                    <button
                      className="btn btn-secondary btn-sm"
                      onClick={() => { setRenaming(f.name); setRenameTo(f.name); }}
                      title="Rename"
                    >
                      ✏
                    </button>
                    <button
                      className="btn btn-danger btn-sm"
                      onClick={() => handleDelete(f.name, isDir)}
                      title="Delete"
                    >
                      ✕
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
