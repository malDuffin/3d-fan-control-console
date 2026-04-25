import React, { useEffect, useState, useRef } from 'react';
import { useIpc } from '../hooks/useIpc';

interface Settings {
  deviceProtocol: 'orbyt' | 'spindisplay';
  deviceIp: string;
  tcpPort: number;
  ftpPort: number;
  ftpUsername: string;
  ftpPassword: string;
  endianness: 'BE' | 'LE';
  connectionTimeout: number;
  ftpRemotePath: string;
  selectedModel: string;
  customResolution: { width: number; height: number } | null;
  saveWifiCredentials: boolean;
  recentFiles: string[];
  wifiFavoriteSsids: string[];
  wifiDeviceIps: Record<string, string>;
  wifiRecentUsage: Record<string, string>;
  [key: string]: any;
}

interface OutputEntry {
  id: number;
  timestamp: string;
  commandId: string;
  payload: string;
  ok: boolean;
  data?: any;
  message?: string;
}

const ORBYT_COMMANDS = [
  { label: 'Get Device Info',       cmdId: '0x01', decimal: 1,   payload: '' },
  { label: 'Prepare Upload',        cmdId: '0x03', decimal: 3,   payload: 'DisplayImageId=0' },
  { label: 'Mark Upload Complete',  cmdId: '0x05', decimal: 5,   payload: '' },
  { label: 'Bind Device',           cmdId: '0x09', decimal: 9,   payload: 'AdvertisersCode=&DeviceName=' },
  { label: 'Stop Router',           cmdId: '0x0B', decimal: 11,  payload: '' },
  { label: 'Set Power On',          cmdId: '0x0D', decimal: 13,  payload: 'Power=1' },
  { label: 'Set Power Off',         cmdId: '0x0D', decimal: 13,  payload: 'Power=0' },
  { label: 'Set Brightness',        cmdId: '0x0F', decimal: 15,  payload: 'Luminance=50' },
  { label: 'Get Brightness',        cmdId: '0x0F', decimal: 15,  payload: '' },
  { label: 'Save Brightness',       cmdId: '0x0F', decimal: 15,  payload: 'save' },
  { label: 'Set Angle',             cmdId: '0x11', decimal: 17,  payload: 'Angle=0' },
  { label: 'Get Angle',             cmdId: '0x11', decimal: 17,  payload: '' },
  { label: 'Save Angle',            cmdId: '0x11', decimal: 17,  payload: 'save' },
  { label: 'Set Playback Mode',     cmdId: '0x17', decimal: 23,  payload: 'PlayMode=0&Class=0' },
  { label: 'Get Playback Mode',     cmdId: '0x17', decimal: 23,  payload: '' },
  { label: 'Save Playback Mode',    cmdId: '0x17', decimal: 23,  payload: 'save' },
  { label: 'Get Playlist',          cmdId: '0x1D', decimal: 29,  payload: '' },
  { label: 'Set Playlist',          cmdId: '0x1D', decimal: 29,  payload: 'file1.mp4&file2.jpg' },
  { label: 'Playback Loop Status',  cmdId: '0x1E', decimal: 30,  payload: 'playback=3?0' },
  { label: 'Set Playing File',      cmdId: '0x1B', decimal: 27,  payload: 'playing=image.jpg' },
  { label: 'Get Playing File',      cmdId: '0x1B', decimal: 27,  payload: '' },
  { label: 'Set Bluetooth Volume',  cmdId: '0x1F', decimal: 31,  payload: 'volume=50' },
  { label: 'Get Bluetooth Volume',  cmdId: '0x1F', decimal: 31,  payload: '' },
  { label: 'Save Bluetooth Volume', cmdId: '0x1F', decimal: 31,  payload: 'save' },
  { label: 'Connect WiFi',          cmdId: '0x64', decimal: 100, payload: 'ssid=&pass=&encry=0' },
  { label: 'Clear WiFi',            cmdId: '0x6B', decimal: 107, payload: '' },
  { label: 'Clear SD Card',         cmdId: '0x6D', decimal: 109, payload: '' },
  { label: 'Request Firmware Update',cmdId: '0x6F', decimal: 111, payload: 'Version=1.0' },
  { label: 'Start Firmware Update',  cmdId: '0x71', decimal: 113, payload: '' },
  { label: 'Set WiFi AP Name',      cmdId: '0x73', decimal: 115, payload: 'wifiname=MyDevice' },
  { label: 'Set WiFi Password',     cmdId: '0x75', decimal: 117, payload: 'wifipass=pass123' },
];

const SPIN_COMMANDS = [
  { label: 'Power On',              cmdId: '0x01', decimal: 1,  payload: '' },
  { label: 'Power Off',             cmdId: '0x02', decimal: 2,  payload: '' },
  { label: 'Stop Playback',         cmdId: '0x03', decimal: 3,  payload: '' },
  { label: 'Next File',             cmdId: '0x05', decimal: 5,  payload: '' },
  { label: 'Toggle Loop',           cmdId: '0x06', decimal: 6,  payload: '' },
  { label: 'Set Brightness (1-100)',cmdId: '0x0F', decimal: 15, payload: '64' },
  { label: 'Set Rotation Speed',    cmdId: '0x10', decimal: 16, payload: '3C' },
  { label: 'Calibrate Angle',       cmdId: '0x12', decimal: 18, payload: '00' },
];

interface Props {
  settings: Settings;
  connected: boolean;
  addToast: (type: 'success' | 'error' | 'info', msg: string) => void;
  onConnect: () => Promise<void>;
  onDisconnect: () => Promise<void>;
  onSaveSettings: (settings: Settings) => Promise<void>;
}

export function DirectCalls({ settings, connected, addToast, onConnect, onDisconnect, onSaveSettings }: Props) {
  const ipc = useIpc();
  const availableCommands = settings.deviceProtocol === 'spindisplay' ? SPIN_COMMANDS : ORBYT_COMMANDS;
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [commandIdInput, setCommandIdInput] = useState(availableCommands[0].cmdId);
  const [payloadInput, setPayloadInput] = useState(availableCommands[0].payload);
  const [rawHexInput, setRawHexInput] = useState('');
  const [output, setOutput] = useState<OutputEntry[]>([]);
  const [sending, setSending] = useState(false);
  const entryId = useRef(0);
  const outputRef = useRef<HTMLDivElement>(null);

  const buildPacketHex = (cmdDecimal: number, payload: string): string => {
    if (settings.deviceProtocol === 'spindisplay') {
      const cleanPayload = payload.replace(/\s+/g, '');
      const payloadBytes = cleanPayload.length > 0 && /^[0-9a-fA-F]+$/.test(cleanPayload) && cleanPayload.length % 2 === 0
        ? Array.from(Buffer.from(cleanPayload, 'hex'))
        : Array.from(new TextEncoder().encode(payload));
      const checksum = [0x5b, cmdDecimal & 0xff, payloadBytes.length & 0xff, ...payloadBytes]
        .reduce((acc, b) => acc ^ b, 0) & 0xff;
      const hex = (b: number) => b.toString(16).padStart(2, '0').toUpperCase();
      return ['5B', hex(cmdDecimal), hex(payloadBytes.length), ...payloadBytes.map(hex), hex(checksum)].join(' ');
    }

    const payloadBytes = new TextEncoder().encode(payload);
    const len = payloadBytes.length;
    const endian = settings.endianness || 'LE';
    const lb = new Uint8Array(4);
    if (endian === 'BE') {
      lb[0] = (len >> 24) & 0xff; lb[1] = (len >> 16) & 0xff;
      lb[2] = (len >> 8) & 0xff;  lb[3] = len & 0xff;
    } else {
      lb[0] = len & 0xff;          lb[1] = (len >> 8) & 0xff;
      lb[2] = (len >> 16) & 0xff;  lb[3] = (len >> 24) & 0xff;
    }
    const hex = (b: number) => b.toString(16).padStart(2, '0').toUpperCase();
    const parts = ['7E', ...Array.from(lb).map(hex), hex(cmdDecimal)];
    for (const b of payloadBytes) parts.push(hex(b));
    parts.push('7F');
    return parts.join(' ');
  };

  const parseCommandId = (input: string): number | null => {
    const trimmed = input.trim();
    if (trimmed.startsWith('0x') || trimmed.startsWith('0X')) {
      const val = parseInt(trimmed, 16);
      return isNaN(val) ? null : val;
    }
    const val = parseInt(trimmed, 10);
    return isNaN(val) ? null : val;
  };

  useEffect(() => {
    setSelectedIndex(0);
    setCommandIdInput(availableCommands[0].cmdId);
    setPayloadInput(availableCommands[0].payload);
    setRawHexInput(buildPacketHex(availableCommands[0].decimal, availableCommands[0].payload));
  }, [settings.deviceProtocol]);

  useEffect(() => {
    if (rawHexInput.trim()) return;
    const cmdId = parseCommandId(commandIdInput);
    if (cmdId !== null) {
      setRawHexInput(buildPacketHex(cmdId, payloadInput));
    }
  }, []);

  const handleSend = async () => {
    if (!ipc || !connected) return;

    const cmdId = parseCommandId(commandIdInput);
    if (cmdId === null) {
      addToast('error', 'Invalid command ID. Use hex (0x01) or decimal (1).');
      return;
    }

    setSending(true);

    try {
      const res = await ipc.invoke('cmd:send-raw', cmdId, payloadInput);
      const entry: OutputEntry = {
        id: ++entryId.current,
        timestamp: new Date().toLocaleTimeString(),
        commandId: commandIdInput,
        payload: payloadInput,
        ok: res.ok,
        data: res.data,
        message: res.message,
      };
      setOutput(prev => [...prev, entry]);
      setTimeout(() => outputRef.current?.scrollTo(0, outputRef.current.scrollHeight), 50);
    } catch (err: any) {
      const entry: OutputEntry = {
        id: ++entryId.current,
        timestamp: new Date().toLocaleTimeString(),
        commandId: commandIdInput,
        payload: payloadInput,
        ok: false,
        message: err.message,
      };
      setOutput(prev => [...prev, entry]);
    } finally {
      setSending(false);
    }
  };

  const handleClear = () => setOutput([]);

  const formatOutputForExport = () => {
    return output.map(entry => {
      const lines: string[] = [];
      lines.push(`[${entry.timestamp}] ${entry.commandId}${entry.payload ? ` ${entry.payload}` : ''}`);

      if (entry.ok) {
        if (entry.data?.packetHex) {
          lines.push(`Bytes: ${entry.data.packetHex}`);
        }
        if (entry.data?.payloadText !== undefined) {
          lines.push(`ASCII: ${entry.data.payloadText || '(empty)'}`);
        }
        if (entry.data?.parsed) {
          lines.push(`Parsed: ${JSON.stringify(entry.data.parsed, null, 2)}`);
        }
        if (!entry.data) {
          lines.push('OK (no data)');
        }
      } else {
        lines.push(`Error: ${entry.message || 'Unknown error'}`);
      }

      return lines.join('\n');
    }).join('\n\n');
  };

  const handleCopyOutput = async () => {
    if (output.length === 0) return;
    try {
      await navigator.clipboard.writeText(formatOutputForExport());
      addToast('success', 'Results copied to clipboard');
    } catch {
      addToast('error', 'Failed to copy results');
    }
  };

  const handleExportOutput = () => {
    if (output.length === 0) return;
    const content = formatOutputForExport();
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `direct-calls-${Date.now()}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    addToast('success', 'Results exported');
  };

  const parseRawHex = (hexStr: string) => {
    const clean = hexStr.trim().replace(/\s+/g, '');
    if (!/^[0-9a-fA-F]+$/.test(clean) || clean.length % 2 !== 0) return;
    const bytes: number[] = [];
    for (let i = 0; i < clean.length; i += 2) {
      bytes.push(parseInt(clean.slice(i, i + 2), 16));
    }
    if (settings.deviceProtocol === 'spindisplay') {
      if (bytes.length < 4 || bytes[0] !== 0x5b) return;
      const payloadLen = bytes[2];
      if (bytes.length !== 1 + 1 + 1 + payloadLen + 1) return;
      const cmdByte = bytes[1];
      const payloadBytes = bytes.slice(3, 3 + payloadLen);
      setCommandIdInput('0x' + cmdByte.toString(16).toUpperCase().padStart(2, '0'));
      setPayloadInput(payloadBytes.map(b => b.toString(16).padStart(2, '0')).join(' '));
      return;
    }

    // Must start with 7E and end with 7F, minimum 7 bytes (7E + 4 len + 1 cmd + 7F)
    if (bytes.length < 7 || bytes[0] !== 0x7E || bytes[bytes.length - 1] !== 0x7F) return;
    const cmdByte = bytes[5];
    const payloadBytes = bytes.slice(6, bytes.length - 1);
    let payloadText = '';
    try { payloadText = new TextDecoder().decode(new Uint8Array(payloadBytes)); } catch { return; }
    setCommandIdInput('0x' + cmdByte.toString(16).toUpperCase().padStart(2, '0'));
    setPayloadInput(payloadText);
  };

  const handleSendRawHex = async () => {
    if (!ipc || !connected) return;
    const trimmed = rawHexInput.trim();
    if (!trimmed) {
      addToast('error', 'Enter hex bytes to send (e.g. 7E 00 00 00 00 19 7F).');
      return;
    }
    const clean = trimmed.replace(/\s+/g, '');
    if (!/^[0-9a-fA-F]*$/.test(clean) || clean.length % 2 !== 0) {
      addToast('error', 'Invalid hex. Use pairs of hex digits, e.g. 7E 00 00 00 00 19 7F');
      return;
    }

    setSending(true);
    try {
      const res = await ipc.invoke('cmd:send-raw-hex', trimmed);
      const entry: OutputEntry = {
        id: ++entryId.current,
        timestamp: new Date().toLocaleTimeString(),
        commandId: `RAW HEX`,
        payload: trimmed,
        ok: res.ok,
        data: res.data,
        message: res.message,
      };
      setOutput(prev => [...prev, entry]);
      setTimeout(() => outputRef.current?.scrollTo(0, outputRef.current.scrollHeight), 50);
    } catch (err: any) {
      const entry: OutputEntry = {
        id: ++entryId.current,
        timestamp: new Date().toLocaleTimeString(),
        commandId: `RAW HEX`,
        payload: trimmed,
        ok: false,
        message: err.message,
      };
      setOutput(prev => [...prev, entry]);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="panel">
      <div className="panel-header">Direct Calls</div>
      <div className="panel-body">
        {/* Connection controls */}
        <div className="form-row" style={{ alignItems: 'center', marginBottom: 8 }}>
          <span
            className={`status-dot ${connected ? 'connected' : 'disconnected'}`}
            style={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              background: connected ? 'var(--success)' : 'var(--error)',
              display: 'inline-block',
              marginRight: 6,
              flexShrink: 0,
            }}
          />
          <span className="text-sm" style={{ marginRight: 'auto' }}>
            {connected ? `Connected to ${settings.deviceIp}` : 'Disconnected'}
          </span>
          {connected ? (
            <button className="btn btn-secondary btn-sm" onClick={onDisconnect}>
              Disconnect
            </button>
          ) : (
            <button className="btn btn-primary btn-sm" onClick={onConnect}>
              Connect
            </button>
          )}
        </div>

        <hr style={{ border: 'none', borderTop: '1px solid var(--border)', margin: '8px 0' }} />

        {/* Endianness selector */}
        <div className="form-group">
          <label>Endianness</label>
          <select
            value={settings.endianness || 'LE'}
            onChange={e => {
              const newSettings = { ...settings, endianness: e.target.value as 'BE' | 'LE' };
              onSaveSettings(newSettings);
            }}
          >
            <option value="LE">Little Endian (LE)</option>
            <option value="BE">Big Endian (BE)</option>
          </select>
        </div>

        {/* Command selection */}
        <div className="form-group">
          <label>Command Preset</label>
          <select
            value={selectedIndex}
            onChange={e => {
              const idx = parseInt(e.target.value);
              setSelectedIndex(idx);
              const cmd = availableCommands[idx];
              setCommandIdInput(cmd.cmdId);
              setPayloadInput(cmd.payload);
              setRawHexInput(buildPacketHex(cmd.decimal, cmd.payload));
            }}
          >
            {availableCommands.map((cmd, i) => (
              <option key={i} value={i}>{cmd.label} ({cmd.cmdId} / {cmd.decimal})</option>
            ))}
          </select>
        </div>

        {/* Editable command ID field */}
        <div className="form-group">
          <label>Command ID (hex or decimal)</label>
          <input
            value={commandIdInput}
            onChange={e => setCommandIdInput(e.target.value)}
            placeholder="e.g. 0x01 or 1"
            style={{ fontFamily: 'monospace' }}
            onKeyDown={e => { if (e.key === 'Enter' && connected && !sending) handleSend(); }}
          />
        </div>

        {/* Editable payload field */}
        <div className="form-group">
          <label>Payload</label>
          <input
            value={payloadInput}
            onChange={e => {
              const nextPayload = e.target.value;
              setPayloadInput(nextPayload);
              const cmdId = parseCommandId(commandIdInput);
              if (cmdId !== null) {
                setRawHexInput(buildPacketHex(cmdId, nextPayload));
              }
            }}
            placeholder="e.g. Luminance=50"
            style={{ fontFamily: 'monospace' }}
            onKeyDown={e => { if (e.key === 'Enter' && connected && !sending) handleSend(); }}
          />
        </div>

        <div className="form-row" style={{ gap: 6 }}>
          <button
            className="btn btn-primary"
            disabled={!connected || sending}
            onClick={handleSend}
          >
            {sending ? 'Sending...' : 'Send'}
          </button>
          <button
            className="btn btn-secondary"
            disabled={output.length === 0}
            onClick={handleClear}
          >
            Clear
          </button>
        </div>

        <hr style={{ border: 'none', borderTop: '1px solid var(--border)', margin: '12px 0' }} />

        {/* Raw hex packet sender */}
        <div className="form-group">
          <label>Send Raw Hex Packet</label>
          <input
            value={rawHexInput}
            onChange={e => {
              setRawHexInput(e.target.value);
              parseRawHex(e.target.value);
            }}
            placeholder="e.g. 7E 00 00 00 00 19 7F"
            style={{ fontFamily: 'monospace' }}
            onKeyDown={e => { if (e.key === 'Enter' && connected && !sending) handleSendRawHex(); }}
          />
          <span className="text-muted text-sm" style={{ marginTop: 2 }}>
            Sends exact bytes to the device — no framing added
          </span>
        </div>

        <div className="form-row" style={{ gap: 6 }}>
          <button
            className="btn btn-primary"
            disabled={!connected || sending || !rawHexInput.trim()}
            onClick={handleSendRawHex}
          >
            {sending ? 'Sending...' : 'Send Raw Hex'}
          </button>
        </div>

        <div className="form-row mt-1" style={{ gap: 6 }}>
          <button
            className="btn btn-secondary"
            disabled={output.length === 0}
            onClick={handleCopyOutput}
          >
            Copy Results
          </button>
          <button
            className="btn btn-secondary"
            disabled={output.length === 0}
            onClick={handleExportOutput}
          >
            Export Results
          </button>
          <button
            className="btn btn-secondary"
            disabled={output.length === 0}
            onClick={handleClear}
          >
            Clear Results
          </button>
        </div>

        {/* Output area */}
        <div
          ref={outputRef}
          style={{
            marginTop: 10,
            maxHeight: 320,
            overflowY: 'auto',
            background: 'var(--bg-darker, #111)',
            borderRadius: 4,
            padding: 8,
            fontSize: 11,
            fontFamily: 'monospace',
          }}
        >
          {output.length === 0 ? (
            <p className="text-muted text-sm">No results yet. Select a command and send it.</p>
          ) : (
            output.map(entry => (
              <div
                key={entry.id}
                style={{
                  marginBottom: 8,
                  borderBottom: '1px solid var(--border)',
                  paddingBottom: 6,
                }}
              >
                <div style={{ color: 'var(--text-muted)', marginBottom: 2 }}>
                  <span style={{ color: 'var(--accent)' }}>[{entry.timestamp}]</span>{' '}
                  <strong style={{ fontFamily: 'monospace' }}>{entry.commandId}</strong>
                  {entry.payload && <span style={{ color: 'var(--text-muted)', fontFamily: 'monospace' }}> {entry.payload}</span>}
                </div>
                {entry.ok ? (
                  <>
                    {entry.data?.packetHex && (
                      <div style={{ margin: '2px 0', color: 'var(--text-muted)' }}>
                        <span style={{ color: 'var(--accent)' }}>Bytes: </span>{entry.data.packetHex}
                      </div>
                    )}
                    {entry.data?.payloadText !== undefined && (
                      <div style={{ margin: '2px 0', color: 'var(--success)' }}>
                        <span style={{ color: 'var(--accent)' }}>ASCII: </span>{entry.data.payloadText || '(empty)'}
                      </div>
                    )}
                    {entry.data?.parsed && (
                      <pre style={{ margin: '2px 0', whiteSpace: 'pre-wrap', color: 'var(--text-muted)', fontSize: 10 }}>
                        {JSON.stringify(entry.data.parsed, null, 2)}
                      </pre>
                    )}
                    {!entry.data && (
                      <div style={{ color: 'var(--success)' }}>OK (no data)</div>
                    )}
                  </>
                ) : (
                  <pre style={{ margin: 0, whiteSpace: 'pre-wrap', color: 'var(--error)' }}>
                    Error: {entry.message}
                  </pre>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
