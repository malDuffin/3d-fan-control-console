import React, { useRef, useEffect } from 'react';

interface LogEntry {
  id: string;
  timestamp: string;
  direction: string;
  commandId?: number;
  payloadText?: string;
  payloadHex?: string;
  packetHex?: string;
  message?: string;
  parsed?: Record<string, unknown>;
}

interface Props {
  logs: LogEntry[];
  onClear: () => void;
  onExport: () => void;
  onSelectEntry: (entry: any) => void;
}

export function LogConsole({ logs, onClear, onExport, onSelectEntry }: Props) {
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [logs]);

  const formatTime = (ts: string) => {
    try {
      return new Date(ts).toLocaleTimeString('en-GB', { hour12: false });
    } catch {
      return ts;
    }
  };

  const copyToClipboard = () => {
    const text = logs.map(l => {
      const ts = formatTime(l.timestamp);
      const cmd = l.commandId != null ? `0x${l.commandId.toString(16).padStart(2, '0')}` : '';
      return `[${ts}] ${l.direction} ${cmd} ${l.message || l.payloadText || ''}`;
    }).join('\n');
    navigator.clipboard.writeText(text);
  };

  return (
    <>
      <div className="log-toolbar">
        <span style={{ fontSize: 11, color: 'var(--accent)', fontWeight: 600 }}>LOGS</span>
        <span className="text-muted text-sm" style={{ marginLeft: 8 }}>{logs.length} entries</span>
        <div style={{ flex: 1 }} />
        <button className="btn btn-secondary" style={{ padding: '2px 8px', fontSize: 10 }} onClick={copyToClipboard}>Copy</button>
        <button className="btn btn-secondary" style={{ padding: '2px 8px', fontSize: 10 }} onClick={onExport}>Export</button>
        <button className="btn btn-secondary" style={{ padding: '2px 8px', fontSize: 10 }} onClick={onClear}>Clear</button>
      </div>
      <div className="log-list" ref={listRef}>
        {logs.length === 0 && (
          <div className="text-muted text-sm" style={{ padding: 8 }}>No log entries yet. Connect and send commands to see activity.</div>
        )}
        {logs.map(entry => (
          <div
            key={entry.id}
            className="log-entry"
            onClick={() => onSelectEntry({
              commandId: entry.commandId,
              payloadText: entry.payloadText,
              payloadHex: entry.payloadHex,
              packetHex: entry.packetHex,
              parsed: entry.parsed,
            })}
          >
            <span className="log-time">{formatTime(entry.timestamp)}</span>
            <span className={`log-dir ${entry.direction}`}>{entry.direction}</span>
            <span className="log-cmd">
              {entry.commandId != null ? `0x${entry.commandId.toString(16).padStart(2, '0')}` : ''}
            </span>
            <span className="log-msg">{entry.message || entry.payloadText || ''}</span>
          </div>
        ))}
      </div>
    </>
  );
}
