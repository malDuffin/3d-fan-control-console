import React, { useEffect, useMemo, useState } from 'react';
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
}

interface Props {
  settings: Settings;
  tcpConnected: boolean;
  ftpReachable: boolean | null;
  lastResponse: string | null;
  onSettingsChange: (s: Settings) => void;
  onSave: (s: Settings) => void;
  onConnect: (settingsOverride?: Settings) => Promise<void>;
  onDisconnect: () => void;
  onTestFtp: () => void;
}

interface ScanResult {
  ssid: string;
  security: string;
  rssi: number | null;
}

const RECENT_WIFI_USAGE_WINDOW_MS = 1000 * 60 * 60 * 24 * 30;

export function ConnectionPanel({
  settings, tcpConnected, ftpReachable, lastResponse,
  onSettingsChange, onSave, onConnect, onDisconnect, onTestFtp,
}: Props) {
  const ipc = useIpc();
  const [busy, setBusy] = useState(false);
  const [wifiScanning, setWifiScanning] = useState(false);
  const [wifiConnectingSsid, setWifiConnectingSsid] = useState<string | null>(null);
  const [wifiPassword, setWifiPassword] = useState('');
  const [currentWifiSsid, setCurrentWifiSsid] = useState<string | null>(null);
  const [wifiStatusMessage, setWifiStatusMessage] = useState<string | null>(null);
  const [wifiResults, setWifiResults] = useState<ScanResult[]>([]);
  const [selectedWifiSsid, setSelectedWifiSsid] = useState('');
  const [networkDeviceIpDraft, setNetworkDeviceIpDraft] = useState(settings.deviceIp);

  const getRecentUsageMs = (ssid: string) => {
    const raw = settings.wifiRecentUsage[ssid];
    if (!raw) return null;
    const timestamp = Date.parse(raw);
    return Number.isNaN(timestamp) ? null : timestamp;
  };

  const formatLastConnected = (ssid: string) => {
    const timestamp = getRecentUsageMs(ssid);
    if (timestamp === null) return 'never';

    const elapsedMs = Date.now() - timestamp;
    const minutes = Math.floor(elapsedMs / (1000 * 60));
    if (minutes < 1) return 'just now';
    if (minutes < 60) return `${minutes}m ago`;

    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;

    const days = Math.floor(hours / 24);
    return `${days}d ago`;
  };

  const isRecentlyUsed = (ssid: string) => {
    const timestamp = getRecentUsageMs(ssid);
    return timestamp !== null && Date.now() - timestamp <= RECENT_WIFI_USAGE_WINDOW_MS;
  };

  const orderedWifiResults = useMemo(() => {
    return [...wifiResults]
      .sort((a, b) => {
        const aNearby = a.rssi !== null ? 1 : 0;
        const bNearby = b.rssi !== null ? 1 : 0;
        if (aNearby !== bNearby) return bNearby - aNearby;

        const aRecent = getRecentUsageMs(a.ssid) ?? 0;
        const bRecent = getRecentUsageMs(b.ssid) ?? 0;
        if (aRecent !== bRecent) return bRecent - aRecent;

        const aCurrent = a.ssid === currentWifiSsid ? 1 : 0;
        const bCurrent = b.ssid === currentWifiSsid ? 1 : 0;
        if (aCurrent !== bCurrent) return bCurrent - aCurrent;

        const aSaved = a.security === 'saved' ? 1 : 0;
        const bSaved = b.security === 'saved' ? 1 : 0;
        if (aSaved !== bSaved) return bSaved - aSaved;

        const aRssi = a.rssi ?? -999;
        const bRssi = b.rssi ?? -999;
        if (aRssi !== bRssi) return bRssi - aRssi;

        return a.ssid.localeCompare(b.ssid);
      });
  }, [currentWifiSsid, settings.wifiRecentUsage, wifiResults]);

  const nearbyCount = wifiResults.filter(result => result.rssi !== null).length;
  const savedCount = wifiResults.filter(result => result.security === 'saved').length;
  const recentCount = wifiResults.filter(result => isRecentlyUsed(result.ssid)).length;
  const mappedDeviceIp = currentWifiSsid ? settings.wifiDeviceIps[currentWifiSsid] || '' : '';
  const selectedWifiNetwork = orderedWifiResults.find(result => result.ssid === selectedWifiSsid) || null;

  const update = (patch: Partial<Settings>) => {
    onSettingsChange({ ...settings, ...patch });
  };

  const applyProtocolDefaults = (protocol: 'orbyt' | 'spindisplay') => {
    if (protocol === 'spindisplay') {
      update({
        deviceProtocol: 'spindisplay',
        deviceIp: settings.deviceIp === '192.168.10.123' ? '10.10.10.1' : settings.deviceIp,
        tcpPort: 50200,
        endianness: 'LE',
      });
      return;
    }

    update({
      deviceProtocol: 'orbyt',
      deviceIp: settings.deviceIp === '10.10.10.1' ? '192.168.10.123' : settings.deviceIp,
      tcpPort: 9910,
      endianness: 'LE',
    });
  };

  const persistSettings = async (nextSettings: Settings) => {
    onSettingsChange(nextSettings);
    await Promise.resolve(onSave(nextSettings));
  };

  const buildSettingsWithWifiUsage = (ssid: string) => ({
      ...settings,
      wifiRecentUsage: {
        ...settings.wifiRecentUsage,
        [ssid]: new Date().toISOString(),
      },
    });

  const rememberWifiUsage = async (ssid: string) => {
    await persistSettings(buildSettingsWithWifiUsage(ssid));
  };

  useEffect(() => {
    setNetworkDeviceIpDraft(mappedDeviceIp || settings.deviceIp);
  }, [mappedDeviceIp, settings.deviceIp, currentWifiSsid]);

  useEffect(() => {
    if (currentWifiSsid && orderedWifiResults.some(result => result.ssid === currentWifiSsid)) {
      setSelectedWifiSsid(currentWifiSsid);
      return;
    }
    if (!selectedWifiSsid || !orderedWifiResults.some(result => result.ssid === selectedWifiSsid)) {
      setSelectedWifiSsid(orderedWifiResults[0]?.ssid || '');
    }
  }, [currentWifiSsid, orderedWifiResults, selectedWifiSsid]);

  const handleConnect = async () => {
    setBusy(true);
    try { await onConnect(); } finally { setBusy(false); }
  };

  const handleDisconnect = async () => {
    setBusy(true);
    try { await onDisconnect(); } finally { setBusy(false); }
  };

  const handleTestFtp = async () => {
    setBusy(true);
    try { await onTestFtp(); } finally { setBusy(false); }
  };

  const handleScanWifiDevices = async (silent: boolean = false) => {
    if (!ipc || wifiScanning) return;

    setWifiScanning(true);
    if (!silent) {
      setWifiResults([]);
      setWifiStatusMessage(null);
    }

    try {
      const res = await ipc.invoke('wifi:scan');
      if (!res?.ok) {
        if (!silent) {
          setWifiStatusMessage(res?.message || 'WiFi scan failed');
        }
        return;
      }
      setWifiResults(res.networks || []);
      setCurrentWifiSsid(res.currentSsid || null);
      if (res.currentSsid) {
        await rememberWifiUsage(res.currentSsid);
      }
    } catch (err: any) {
      if (!silent) {
        setWifiStatusMessage(err?.message || 'WiFi scan handler unavailable. Restart the Electron app.');
      }
    } finally {
      setWifiScanning(false);
    }
  };

  useEffect(() => {
    void handleScanWifiDevices();
  }, []);

  const handleConnectToWifiNetwork = async () => {
    const ssid = selectedWifiSsid.trim();
    if (!ipc || wifiConnectingSsid) return;
    if (!ssid) {
      setWifiStatusMessage('Choose a WiFi network first.');
      return;
    }

    setWifiConnectingSsid(ssid);
    setWifiStatusMessage(null);

    try {
      const res = await ipc.invoke('wifi:connect', ssid, wifiPassword || undefined);

      if (res?.ok) {
        const connectedSsid = res.currentSsid || ssid;
        setCurrentWifiSsid(connectedSsid);
        const mappedIpForSsid = settings.wifiDeviceIps[connectedSsid];
        const nextSettings = buildSettingsWithWifiUsage(connectedSsid);
        if (mappedIpForSsid) {
          nextSettings.deviceIp = mappedIpForSsid;
          setWifiStatusMessage(`Switched to ${connectedSsid}. Device IP set to ${mappedIpForSsid}.`);
        } else {
          setWifiStatusMessage(`Switched to ${connectedSsid}.`);
        }
        await persistSettings(nextSettings);
      } else {
        setWifiStatusMessage(res?.message || `Failed to switch to ${ssid}`);
      }
    } catch (err: any) {
      setWifiStatusMessage(err?.message || 'WiFi connect handler unavailable. Restart the Electron app.');
    }

    setWifiConnectingSsid(null);
  };

  const handleSaveCurrentNetworkDeviceIp = async () => {
    if (!currentWifiSsid) return;
    const nextIp = networkDeviceIpDraft.trim();
    if (!nextIp) {
      setWifiStatusMessage('Enter a device IP before saving a network mapping.');
      return;
    }

    const nextSettings = {
      ...settings,
      deviceIp: nextIp,
      wifiDeviceIps: {
        ...settings.wifiDeviceIps,
        [currentWifiSsid]: nextIp,
      },
    };
    await persistSettings(nextSettings);
    setWifiStatusMessage(`Saved ${nextIp} for ${currentWifiSsid}.`);
  };

  return (
    <>
      <div className="panel">
        <div className="panel-header">Connection</div>
        <div className="panel-body">
          <div className="wifi-discovery">
            <div className="form-group">
              <label>WiFi Networks</label>
              <div className="form-row">
                <div className="form-group flex-1">
                  <select
                    value={selectedWifiSsid}
                    onChange={e => setSelectedWifiSsid(e.target.value)}
                    disabled={wifiScanning || busy || !!wifiConnectingSsid || orderedWifiResults.length === 0}
                  >
                    {orderedWifiResults.length === 0 ? (
                      <option value="">No networks available</option>
                    ) : (
                      orderedWifiResults.map(result => (
                        <option key={result.ssid} value={result.ssid}>
                          {`${result.ssid} (${result.rssi !== null ? 'nearby' : 'saved'} • ${formatLastConnected(result.ssid)})`}
                        </option>
                      ))
                    )}
                  </select>
                </div>
              </div>

              <div className="form-row">
                <button
                  className="btn btn-primary"
                  disabled={busy || wifiScanning || !!wifiConnectingSsid || !selectedWifiSsid}
                  onClick={handleConnectToWifiNetwork}
                >
                  {wifiConnectingSsid ? 'Switching...' : 'Connect WiFi'}
                </button>
                <button
                  className="btn btn-secondary"
                  disabled={wifiScanning || busy}
                  onClick={() => void handleScanWifiDevices()}
                >
                  {wifiScanning ? 'Scanning...' : 'Refresh Networks'}
                </button>
              </div>
            </div>

            <div className="form-group">
              <label>WiFi Password (optional)</label>
              <input
                type="password"
                value={wifiPassword}
                onChange={e => setWifiPassword(e.target.value)}
                placeholder="Only needed for unsaved secured networks"
                disabled={wifiScanning || busy || !!wifiConnectingSsid}
              />
            </div>

            {wifiResults.length > 0 && (
              <div className="wifi-summary text-muted text-sm mb-1">
                {nearbyCount} nearby, {recentCount} recent, {savedCount} saved total
              </div>
            )}

            {selectedWifiNetwork && (
              <div className="text-muted text-sm mb-1">
                Selected: {selectedWifiNetwork.ssid}
                {' • '}
                {selectedWifiNetwork.rssi !== null ? 'Nearby' : 'Saved only'}
                {' • '}
                {selectedWifiNetwork.security}
                {selectedWifiNetwork.rssi !== null ? ` • ${selectedWifiNetwork.rssi} dBm` : ''}
                {' • '}
                Last connected: {formatLastConnected(selectedWifiNetwork.ssid)}
                {selectedWifiNetwork.ssid === currentWifiSsid ? ' • Connected' : ''}
              </div>
            )}

            {currentWifiSsid && (
              <div className="wifi-mapping-card mb-2">
                <div className="wifi-mapping-title">Current WiFi</div>
                <div className="wifi-mapping-name">{currentWifiSsid}</div>
                <div className="form-row mt-1">
                  <div className="form-group flex-1">
                    <label>Device IP For This Network</label>
                    <input
                      value={networkDeviceIpDraft}
                      onChange={e => setNetworkDeviceIpDraft(e.target.value)}
                      placeholder="192.168.x.x"
                      disabled={wifiScanning || !!wifiConnectingSsid}
                    />
                  </div>
                  <button
                    className="btn btn-secondary"
                    disabled={wifiScanning || !!wifiConnectingSsid}
                    onClick={handleSaveCurrentNetworkDeviceIp}
                  >
                    Save IP
                  </button>
                </div>
              </div>
            )}

            {orderedWifiResults.length === 0 && (
              <div className="text-muted text-sm">
                {wifiScanning ? 'Scanning nearby WiFi networks...' : 'Refresh to list available WiFi networks.'}
              </div>
            )}

            {wifiStatusMessage && (
              <div className="text-error text-sm mt-1">{wifiStatusMessage}</div>
            )}
          </div>

          {/* Status */}
          <div className="status-line">
            <span className={`status-dot ${tcpConnected ? 'connected' : 'disconnected'}`} />
            TCP: {tcpConnected ? 'Connected' : 'Disconnected'}
          </div>
          <div className="status-line">
            <span className={`status-dot ${ftpReachable === null ? 'unknown' : ftpReachable ? 'connected' : 'disconnected'}`} />
            FTP: {ftpReachable === null ? 'Not tested' : ftpReachable ? 'Reachable' : 'Unreachable'}
          </div>
          {lastResponse && (
            <div className="status-line text-muted text-sm">
              Last response: {new Date(lastResponse).toLocaleTimeString()}
            </div>
          )}

          <div className="form-group mt-2">
            <label>Protocol Profile</label>
            <select
              value={settings.deviceProtocol}
              onChange={e => applyProtocolDefaults(e.target.value as 'orbyt' | 'spindisplay')}
            >
              <option value="orbyt">Orbyt Framed Protocol (0x7E ... 0x7F)</option>
              <option value="spindisplay">SpinDisplay / SpinControl (0x5B)</option>
            </select>
            <div className="text-muted text-sm mt-1">
              SpinDisplay defaults: TCP 50200, AP IP 10.10.10.1, brightness range 1-100
            </div>
          </div>

          <div className="form-group">
            <label>Device IP</label>
            <input value={settings.deviceIp} onChange={e => update({ deviceIp: e.target.value })} />
          </div>

          <div className="form-row">
            <div className="form-group">
              <label>TCP Port</label>
              <input type="number" value={settings.tcpPort} onChange={e => update({ tcpPort: parseInt(e.target.value) || 9910 })} />
            </div>
            <div className="form-group">
              <label>FTP Port</label>
              <input type="number" value={settings.ftpPort} onChange={e => update({ ftpPort: parseInt(e.target.value) || 21 })} />
            </div>
          </div>

          <div className="form-group">
            <label>FTP Username</label>
            <input value={settings.ftpUsername} onChange={e => update({ ftpUsername: e.target.value })} />
          </div>

          <div className="form-group">
            <label>FTP Password</label>
            <input type="text" value={settings.ftpPassword} onChange={e => update({ ftpPassword: e.target.value })} />
          </div>

          <div className="form-row">
            <div className="form-group">
              <label>Endianness</label>
              <select value={settings.endianness} onChange={e => update({ endianness: e.target.value as 'BE' | 'LE' })}>
                <option value="BE">Big-Endian</option>
                <option value="LE">Little-Endian</option>
              </select>
            </div>
            <div className="form-group">
              <label>Timeout (ms)</label>
              <input type="number" value={settings.connectionTimeout} onChange={e => update({ connectionTimeout: parseInt(e.target.value) || 5000 })} />
            </div>
          </div>

          <div className="form-group">
            <label>FTP Remote Path</label>
            <input value={settings.ftpRemotePath} onChange={e => update({ ftpRemotePath: e.target.value })} placeholder="/" />
          </div>

          <div className="form-group">
            <label>Device Model</label>
            <select value={settings.selectedModel} onChange={e => update({ selectedModel: e.target.value })}>
              {['Z3','Z6','Z7','Z3H','Z5H','Z8','Z6H','Z7H','Z5S','Z2'].map(m =>
                <option key={m} value={m}>{m}</option>
              )}
            </select>
          </div>

          <div className="btn-group mt-2">
            {!tcpConnected ? (
              <button className="btn btn-primary" disabled={busy} onClick={handleConnect}>
                {busy ? 'Connecting...' : 'Connect TCP'}
              </button>
            ) : (
              <button className="btn btn-danger" disabled={busy} onClick={handleDisconnect}>Disconnect</button>
            )}
            <button className="btn btn-secondary" disabled={busy} onClick={handleTestFtp}>Test FTP</button>
          </div>

          <div className="btn-group mt-1">
            <button className="btn btn-secondary" onClick={() => onSave(settings)}>Save Settings</button>
          </div>
        </div>
      </div>
    </>
  );
}
