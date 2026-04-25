import React, { useState } from 'react';
import { useIpc } from '../hooks/useIpc';

interface Settings {
  deviceIp: string;
  tcpPort: number;
  ftpPort: number;
  [key: string]: any;
}

interface ScanResult {
  ip: string;
  port: number;
  open: boolean;
}

interface Props {
  settings: Settings;
  addToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

export function NetworkScanner({ settings, addToast }: Props) {
  const ipc = useIpc();
  const [subnet, setSubnet] = useState('192.168.10');
  const [port, setPort] = useState(settings.tcpPort);
  const [scanning, setScanning] = useState(false);
  const [results, setResults] = useState<ScanResult[]>([]);

  const handleScan = async () => {
    if (!ipc) return;
    setScanning(true);
    setResults([]);

    // Listen for incremental results
    const unsub = ipc.on('scan:result', (result: ScanResult) => {
      setResults(prev => [...prev, result]);
    });

    try {
      await ipc.invoke('scan:start', subnet, port);
      addToast('info', 'Scan complete');
    } catch (err: any) {
      addToast('error', `Scan failed: ${err.message}`);
    } finally {
      setScanning(false);
      unsub();
    }
  };

  return (
    <div className="panel">
      <div className="panel-header">Network Scanner</div>
      <div className="panel-body">
        <p className="text-muted text-sm mb-2">
          Scan a local subnet for devices with port {port} open. 
          This checks addresses x.x.x.1 through x.x.x.254.
        </p>

        <div className="form-row">
          <div className="form-group">
            <label>Subnet (first 3 octets)</label>
            <input
              value={subnet}
              onChange={e => setSubnet(e.target.value)}
              placeholder="192.168.10"
            />
          </div>
          <div className="form-group" style={{ maxWidth: 100 }}>
            <label>Port</label>
            <input
              type="number"
              value={port}
              onChange={e => setPort(parseInt(e.target.value) || 9910)}
            />
          </div>
        </div>

        <button
          className="btn btn-primary mt-1"
          disabled={scanning}
          onClick={handleScan}
        >
          {scanning ? 'Scanning...' : 'Scan Subnet'}
        </button>

        {scanning && (
          <div className="progress-bar mt-1">
            <div className="progress-bar-fill" style={{ width: '100%', animation: 'pulse 1.5s infinite' }} />
          </div>
        )}

        {results.length > 0 && (
          <div className="mt-2">
            <h4 style={{ fontSize: 11, color: 'var(--success)', marginBottom: 4 }}>FOUND ({results.length})</h4>
            {results.map(r => (
              <div key={r.ip} className="file-info">
                <strong>{r.ip}</strong>:{r.port} — Port open
              </div>
            ))}
          </div>
        )}

        {!scanning && results.length === 0 && (
          <p className="text-muted text-sm mt-2">No scan results yet.</p>
        )}
      </div>
    </div>
  );
}
