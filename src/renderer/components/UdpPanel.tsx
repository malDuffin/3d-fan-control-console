import React, { useState, useEffect } from 'react';
import { useIpc } from '../hooks/useIpc';

interface ProbeResult {
  name: string;
  port: number;
  sent: string;
  response: string | null;
  responded: boolean;
  elapsed: number;
  parsed?: Record<string, unknown>;
}

interface UdpMsg {
  id: number;
  timestamp: string;
  direction: 'sent' | 'received';
  remoteAddress: string;
  remotePort: number;
  hex: string;
  text: string;
  size: number;
  parsed?: Record<string, unknown>;
}

interface SpinDiscoveryDevice {
  ip: string;
  port: number;
  mac?: string;
  deviceName?: string;
  firmware?: string;
  rawText: string;
  rawHex: string;
  parsed?: Record<string, unknown>;
}

interface Props {
  settings: { deviceIp: string; endianness: 'BE' | 'LE'; deviceProtocol: 'orbyt' | 'spindisplay'; [key: string]: any };
  addToast: (type: 'success' | 'error' | 'info', msg: string) => void;
  onApplyDiscoveredIp: (ip: string) => Promise<void> | void;
  onApplyAndConnectDiscoveredIp: (ip: string) => Promise<void> | void;
}

export function UdpPanel({ settings, addToast, onApplyDiscoveredIp, onApplyAndConnectDiscoveredIp }: Props) {
  const ipc = useIpc();

  // Probe state
  const [probing, setProbing] = useState(false);
  const [probeResults, setProbeResults] = useState<ProbeResult[]>([]);
  const [discoveringSpin, setDiscoveringSpin] = useState(false);
  const [spinDevices, setSpinDevices] = useState<SpinDiscoveryDevice[]>([]);

  // Raw send state
  const [rawHost, setRawHost] = useState(settings.deviceIp);
  const [rawPort, setRawPort] = useState(settings.deviceProtocol === 'spindisplay' ? 50001 : 9910);
  const [rawHex, setRawHex] = useState('');
  const [rawTimeout, setRawTimeout] = useState(3000);
  const [rawResponse, setRawResponse] = useState<any>(null);
  const [rawSending, setRawSending] = useState(false);

  // Listen state
  const [listenPort, setListenPort] = useState(settings.deviceProtocol === 'spindisplay' ? 50001 : 9910);
  const [listenDuration, setListenDuration] = useState(10);
  const [listening, setListening] = useState(false);
  const [listenMessages, setListenMessages] = useState<UdpMsg[]>([]);

  // Keep rawHost in sync with settings
  useEffect(() => {
    setRawHost(settings.deviceIp);
    if (settings.deviceProtocol === 'spindisplay') {
      setRawPort(50001);
      setListenPort(50001);
    } else {
      setRawPort(9910);
      setListenPort(9910);
    }
  }, [settings.deviceIp, settings.deviceProtocol]);

  // Subscribe to streaming probe results and listen messages
  useEffect(() => {
    if (!ipc) return;
    const unsubs: (() => void)[] = [];

    unsubs.push(ipc.on('udp:probe-result', (result: ProbeResult) => {
      setProbeResults(prev => [...prev, result]);
    }));

    unsubs.push(ipc.on('udp:message', (msg: UdpMsg) => {
      setListenMessages(prev => [...prev, msg]);
    }));

    return () => unsubs.forEach(u => u());
  }, [ipc]);

  // ── Probe ──
  const handleProbe = async () => {
    if (!ipc) return;
    setProbing(true);
    setProbeResults([]);
    try {
      const res = await ipc.invoke('udp:probe', settings.deviceIp, settings.endianness, settings.deviceProtocol);
      if (res.ok) {
        const responded = res.results.filter((r: ProbeResult) => r.responded).length;
        addToast(responded > 0 ? 'success' : 'info', `Probe complete: ${responded}/${res.results.length} responded`);
      } else {
        addToast('error', res.message);
      }
    } finally {
      setProbing(false);
    }
  };

  const handleSpinBroadcastDiscovery = async () => {
    if (!ipc) return;
    setDiscoveringSpin(true);
    setSpinDevices([]);
    try {
      const res = await ipc.invoke('udp:spin-discover', 3000);
      if (res?.ok) {
        setSpinDevices(res.devices || []);
        const count = (res.devices || []).length;
        addToast(count > 0 ? 'success' : 'info', `Spin broadcast discovery complete: ${count} device${count === 1 ? '' : 's'}`);
      } else {
        addToast('error', res?.message || 'Spin broadcast discovery failed');
      }
    } finally {
      setDiscoveringSpin(false);
    }
  };

  // ── Raw send ──
  const handleRawSend = async () => {
    if (!ipc || !rawHex.trim()) return;
    setRawSending(true);
    setRawResponse(null);
    try {
      const res = await ipc.invoke('udp:send-raw', rawHost, rawPort, rawHex, rawTimeout);
      if (res.ok) {
        setRawResponse(res.response);
        addToast(res.response ? 'success' : 'info', res.response ? `Got ${res.response.size} byte response` : 'No response (timeout)');
      } else {
        addToast('error', res.message);
      }
    } finally {
      setRawSending(false);
    }
  };

  // ── Listen ──
  const handleStartListen = async () => {
    if (!ipc) return;
    setListenMessages([]);
    setListening(true);
    const res = await ipc.invoke('udp:listen', listenPort, listenDuration * 1000);
    if (!res.ok) {
      addToast('error', res.message);
      setListening(false);
      return;
    }
    addToast('info', `Listening on UDP port ${listenPort} for ${listenDuration}s...`);
    // Auto-stop after duration
    setTimeout(() => setListening(false), listenDuration * 1000 + 500);
  };

  const handleStopListen = async () => {
    if (!ipc) return;
    await ipc.invoke('udp:listen-stop');
    setListening(false);
    addToast('info', 'Stopped listening');
  };

  return (
    <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>

      {/* ── Probe Panel ── */}
      <div className="panel" style={{ flex: '1 1 100%' }}>
        <div className="panel-header">UDP Command Probe</div>
        <div className="panel-body">
          <p className="text-muted text-sm mb-2">
            Sends a suite of known UDP probes to <strong>{settings.deviceIp}</strong> for the
            active profile: <strong>{settings.deviceProtocol}</strong>. Uses endianness:
            <strong> {settings.endianness}</strong>.
          </p>

          <button
            className="btn btn-primary"
            disabled={probing}
            onClick={handleProbe}
          >
            {probing ? 'Probing...' : 'Run UDP Probe'}
          </button>

          {settings.deviceProtocol === 'spindisplay' && (
            <button
              className="btn btn-secondary"
              disabled={discoveringSpin}
              onClick={handleSpinBroadcastDiscovery}
              style={{ marginLeft: 8 }}
            >
              {discoveringSpin ? 'Discovering...' : 'Broadcast Discover (255.255.255.255:50001)'}
            </button>
          )}

          {settings.deviceProtocol === 'spindisplay' && spinDevices.length > 0 && (
            <div style={{ marginTop: 10 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--accent)', marginBottom: 4 }}>
                DISCOVERED SPIN DEVICES ({spinDevices.length})
              </div>
              <div className="text-muted" style={{ fontSize: 10, marginBottom: 6 }}>
                Active target IP: <strong>{settings.deviceIp}</strong>
              </div>
              <div style={{ maxHeight: 260, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 4 }}>
                {spinDevices.map((d, i) => (
                  <div key={`${d.ip}:${d.port}:${i}`} style={{ padding: '6px 8px', borderBottom: '1px solid var(--border)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <strong style={{ fontSize: 12 }}>{d.deviceName || 'SpinDisplay'}</strong>
                      {d.ip === settings.deviceIp && (
                        <span
                          style={{
                            fontSize: 9,
                            fontWeight: 700,
                            padding: '1px 5px',
                            borderRadius: 10,
                            color: '#fff',
                            background: 'var(--success)',
                          }}
                        >
                          ACTIVE
                        </span>
                      )}
                      <span className="text-muted" style={{ fontSize: 10, marginLeft: 'auto' }}>{d.ip}:{d.port}</span>
                    </div>
                    <div className="text-muted" style={{ fontSize: 10, marginTop: 2 }}>
                      {d.mac ? `MAC: ${d.mac}` : 'MAC: (unknown)'}
                      {d.firmware ? ` • FW: ${d.firmware}` : ''}
                    </div>
                    <div className="text-muted" style={{ fontSize: 10, marginTop: 2, fontFamily: 'monospace' }}>
                      {d.rawText}
                    </div>
                    <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                      <button className="btn btn-secondary btn-sm" disabled={d.ip === settings.deviceIp} onClick={() => onApplyDiscoveredIp(d.ip)}>
                        {d.ip === settings.deviceIp ? 'In Use' : 'Use This IP'}
                      </button>
                      <button className="btn btn-primary btn-sm" onClick={() => onApplyAndConnectDiscoveredIp(d.ip)}>
                        Use + Connect
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {probeResults.length > 0 && (
            <div style={{ marginTop: 10 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--accent)', marginBottom: 4 }}>
                RESULTS ({probeResults.filter(r => r.responded).length} responded / {probeResults.length} total)
              </div>
              <div style={{ maxHeight: 400, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 4 }}>
                {probeResults.map((r, i) => (
                  <div
                    key={i}
                    style={{
                      padding: '6px 8px',
                      borderBottom: '1px solid var(--border)',
                      background: r.responded ? 'rgba(0,200,80,0.06)' : undefined,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span style={{
                        display: 'inline-block',
                        width: 8, height: 8,
                        borderRadius: '50%',
                        background: r.responded ? '#0c0' : '#666',
                        flexShrink: 0,
                      }} />
                      <strong style={{ fontSize: 12 }}>{r.name}</strong>
                      <span className="text-muted" style={{ fontSize: 10, marginLeft: 'auto' }}>
                        :{r.port} · {r.elapsed}ms
                      </span>
                    </div>
                    <div className="text-muted" style={{ fontSize: 10, marginTop: 2 }}>
                      Sent: <code style={{ fontSize: 10 }}>{r.sent}</code>
                    </div>
                    {r.responded && r.response && (
                      <div style={{ fontSize: 10, marginTop: 2, color: '#0c0' }}>
                        Response: <code style={{ fontSize: 10 }}>{r.response}</code>
                      </div>
                    )}
                    {r.responded && r.parsed && (
                      <div style={{ fontSize: 10, marginTop: 2, color: 'var(--accent)' }}>
                        Parsed: <code style={{ fontSize: 10 }}>{JSON.stringify(r.parsed)}</code>
                      </div>
                    )}
                    {!r.responded && (
                      <div className="text-muted" style={{ fontSize: 10, marginTop: 2 }}>No response</div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── Raw UDP Send ── */}
      <div className="panel" style={{ flex: '1 1 400px' }}>
        <div className="panel-header">Send Raw UDP</div>
        <div className="panel-body">
          <p className="text-muted text-sm mb-2">
            Send arbitrary hex data over UDP and display any response.
          </p>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
            <div className="form-group" style={{ flex: '1 1 140px' }}>
              <label>Host</label>
              <input value={rawHost} onChange={e => setRawHost(e.target.value)} />
            </div>
            <div className="form-group" style={{ flex: '0 0 80px' }}>
              <label>Port</label>
              <input type="number" value={rawPort} onChange={e => setRawPort(parseInt(e.target.value) || 0)} />
            </div>
            <div className="form-group" style={{ flex: '0 0 80px' }}>
              <label>Timeout (ms)</label>
              <input type="number" value={rawTimeout} onChange={e => setRawTimeout(parseInt(e.target.value) || 3000)} />
            </div>
          </div>

          <div className="form-group">
            <label>Hex Data</label>
            <input
              value={rawHex}
              onChange={e => setRawHex(e.target.value)}
              placeholder="7e 00 00 00 00 07 7f"
              style={{ fontFamily: 'monospace', fontSize: 12 }}
            />
          </div>

          {/* Quick-fill buttons */}
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 8 }}>
            <button className="btn btn-secondary btn-sm" onClick={() => setRawHex('7e 00 00 00 00 01 7f')}>
              DeviceInfo (0x01)
            </button>
            <button className="btn btn-secondary btn-sm" onClick={() => setRawHex('7e 00 00 00 00 07 7f')}>
              Sync (0x07)
            </button>
            <button className="btn btn-secondary btn-sm" onClick={() => setRawHex('a5 00 00 00')}>
              Live 0xA5
            </button>
            <button className="btn btn-secondary btn-sm" onClick={() => setRawHex('5a 00 00 00')}>
              Live 0x5A
            </button>
            <button className="btn btn-secondary btn-sm" onClick={() => setRawHex('53 45 41 52 43 48 5f 44 45 56 49 43 45')}>
              SEARCH_DEVICE
            </button>
            <button className="btn btn-secondary btn-sm" onClick={() => setRawHex('5b 01 00 5a')}>
              Spin Power On
            </button>
            <button className="btn btn-secondary btn-sm" onClick={() => {
              // Build a LE sync packet with timestamp
              const ts = new Date().toISOString();
              const payload = `ServerDateTime=${ts}`;
              const len = payload.length;
              const hex = ['7e',
                (len & 0xff).toString(16).padStart(2, '0'),
                ((len >> 8) & 0xff).toString(16).padStart(2, '0'),
                ((len >> 16) & 0xff).toString(16).padStart(2, '0'),
                ((len >> 24) & 0xff).toString(16).padStart(2, '0'),
                '07',
                ...Array.from(Buffer.from(payload, 'utf-8')).map(b => b.toString(16).padStart(2, '0')),
                '7f',
              ].join(' ');
              setRawHex(hex);
            }}>
              Sync+Time (LE)
            </button>
          </div>

          <button
            className="btn btn-primary"
            disabled={rawSending || !rawHex.trim()}
            onClick={handleRawSend}
          >
            {rawSending ? 'Sending...' : 'Send'}
          </button>

          {rawResponse !== null && (
            <div style={{ marginTop: 10, padding: '6px 8px', background: 'var(--bg-secondary)', borderRadius: 4, fontSize: 12 }}>
              {rawResponse ? (
                <>
                  <div><strong>From:</strong> {rawResponse.remoteAddress}:{rawResponse.remotePort}</div>
                  <div><strong>Size:</strong> {rawResponse.size} bytes</div>
                  <div style={{ fontFamily: 'monospace', fontSize: 10, marginTop: 4 }}>
                    <div><strong>Hex:</strong> {rawResponse.hex}</div>
                    <div><strong>Text:</strong> {rawResponse.text}</div>
                  </div>
                  {rawResponse.parsed && (
                    <div style={{ marginTop: 4, color: 'var(--accent)', fontSize: 10 }}>
                      <strong>Parsed:</strong> <code>{JSON.stringify(rawResponse.parsed, null, 2)}</code>
                    </div>
                  )}
                </>
              ) : (
                <span className="text-muted">No response (timeout after {rawTimeout}ms)</span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ── Listen for Broadcasts ── */}
      <div className="panel" style={{ flex: '1 1 400px' }}>
        <div className="panel-header">Listen for UDP Broadcasts</div>
        <div className="panel-body">
          <p className="text-muted text-sm mb-2">
            Listen on a UDP port for device heartbeats or broadcast packets.
            Many POV fans broadcast a discovery/heartbeat packet every few seconds.
          </p>

          <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
            <div className="form-group" style={{ flex: '0 0 80px' }}>
              <label>Port</label>
              <input type="number" value={listenPort} onChange={e => setListenPort(parseInt(e.target.value) || 9910)} />
            </div>
            <div className="form-group" style={{ flex: '0 0 100px' }}>
              <label>Duration (s)</label>
              <input type="number" value={listenDuration} onChange={e => setListenDuration(parseInt(e.target.value) || 10)} />
            </div>
          </div>

          <div className="btn-group">
            <button
              className="btn btn-primary"
              disabled={listening}
              onClick={handleStartListen}
            >
              {listening ? 'Listening...' : 'Start Listening'}
            </button>
            <button
              className="btn btn-secondary"
              disabled={!listening}
              onClick={handleStopListen}
            >
              Stop
            </button>
            {listenMessages.length > 0 && (
              <button className="btn btn-secondary" onClick={() => setListenMessages([])}>
                Clear
              </button>
            )}
          </div>

          {listenMessages.length > 0 && (
            <div style={{ marginTop: 10 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--accent)', marginBottom: 4 }}>
                RECEIVED ({listenMessages.length})
              </div>
              <div style={{ maxHeight: 300, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 4 }}>
                {listenMessages.map((m, i) => (
                  <div key={i} style={{ padding: '5px 8px', borderBottom: '1px solid var(--border)', fontSize: 11 }}>
                    <div>
                      <strong>{m.remoteAddress}:{m.remotePort}</strong>
                      <span className="text-muted" style={{ marginLeft: 8 }}>{m.size} bytes · {new Date(m.timestamp).toLocaleTimeString()}</span>
                    </div>
                    <div style={{ fontFamily: 'monospace', fontSize: 10, marginTop: 2 }}>
                      {m.hex}
                    </div>
                    <div className="text-muted" style={{ fontFamily: 'monospace', fontSize: 10 }}>
                      {m.text}
                    </div>
                    {m.parsed && (
                      <div style={{ fontSize: 10, color: 'var(--accent)', marginTop: 2 }}>
                        Parsed: {JSON.stringify(m.parsed)}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {listening && listenMessages.length === 0 && (
            <p className="text-muted text-sm mt-2">Waiting for incoming packets...</p>
          )}
        </div>
      </div>

      {/* ── Reference Info ── */}
      <div className="panel" style={{ flex: '1 1 100%' }}>
        <div className="panel-header">UDP Protocol Reference</div>
        <div className="panel-body" style={{ fontSize: 12 }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
            <thead>
              <tr style={{ borderBottom: '2px solid var(--border)', textAlign: 'left' }}>
                <th style={{ padding: '4px 8px' }}>Category</th>
                <th style={{ padding: '4px 8px' }}>Command / Magic</th>
                <th style={{ padding: '4px 8px' }}>Ports</th>
                <th style={{ padding: '4px 8px' }}>Description</th>
              </tr>
            </thead>
            <tbody>
              <tr style={{ borderBottom: '1px solid var(--border)' }}>
                <td style={{ padding: '4px 8px' }}>Sync Playback</td>
                <td style={{ padding: '4px 8px', fontFamily: 'monospace' }}>0x07 (SyncDisplay)</td>
                <td style={{ padding: '4px 8px' }}>8000, 9910, 10000</td>
                <td style={{ padding: '4px 8px' }}>Broadcast sync with ServerDateTime + filename to synchronize multi-fan playback</td>
              </tr>
              <tr style={{ borderBottom: '1px solid var(--border)' }}>
                <td style={{ padding: '4px 8px' }}>Live/Direct Mode</td>
                <td style={{ padding: '4px 8px', fontFamily: 'monospace' }}>0xA5 / 0x5A</td>
                <td style={{ padding: '4px 8px' }}>8000, 9910</td>
                <td style={{ padding: '4px 8px' }}>Raw pixel streaming: [Magic][FrameIdx][SliceID][BGR pixel data]</td>
              </tr>
              <tr style={{ borderBottom: '1px solid var(--border)' }}>
                <td style={{ padding: '4px 8px' }}>Discovery</td>
                <td style={{ padding: '4px 8px', fontFamily: 'monospace' }}>Heartbeat broadcast</td>
                <td style={{ padding: '4px 8px' }}>9910, 10000</td>
                <td style={{ padding: '4px 8px' }}>Device broadcasts: DeviceId=...&DeviceName=Z2&IP=... for auto-discovery</td>
              </tr>
              <tr>
                <td style={{ padding: '4px 8px' }}>Playlist (reserved)</td>
                <td style={{ padding: '4px 8px', fontFamily: 'monospace' }}>0x1D (PlaylistGetSet)</td>
                <td style={{ padding: '4px 8px' }}>9910</td>
                <td style={{ padding: '4px 8px' }}>Reserved in protocol v1.8 — may respond over UDP on some firmware</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
