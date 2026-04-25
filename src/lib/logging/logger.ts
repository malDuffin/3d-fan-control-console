import { LogEntry, LogDirection } from '../../types';

let logIdCounter = 0;

export function createLogEntry(
  direction: LogDirection,
  opts: {
    commandId?: number;
    payloadText?: string;
    payloadHex?: string;
    packetHex?: string;
    message?: string;
    parsed?: Record<string, unknown>;
  }
): LogEntry {
  return {
    id: `log-${Date.now()}-${++logIdCounter}`,
    timestamp: new Date(),
    direction,
    ...opts,
  };
}

export function formatLogEntry(entry: LogEntry): string {
  const ts = entry.timestamp.toISOString();
  const dir = entry.direction.toUpperCase().padEnd(8);
  const cmd = entry.commandId != null ? `CMD:0x${entry.commandId.toString(16).padStart(2, '0')}` : '';
  const msg = entry.message || entry.payloadText || '';
  return `[${ts}] ${dir} ${cmd} ${msg}`;
}

export function exportLogs(entries: LogEntry[]): string {
  const lines = entries.map(e => {
    const ts = e.timestamp.toISOString();
    const dir = e.direction.toUpperCase().padEnd(8);
    const cmd = e.commandId != null ? `CMD:0x${e.commandId.toString(16).padStart(2, '0')}` : '        ';
    const parts = [
      `[${ts}] ${dir} ${cmd}`,
      e.message ? `MSG: ${e.message}` : '',
      e.payloadText ? `TXT: ${e.payloadText}` : '',
      e.payloadHex ? `HEX: ${e.payloadHex}` : '',
      e.packetHex ? `PKT: ${e.packetHex}` : '',
      e.parsed ? `PARSED: ${JSON.stringify(e.parsed)}` : '',
    ].filter(Boolean);
    return parts.join('\n  ');
  });
  return lines.join('\n\n');
}
