import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useIpc } from './hooks/useIpc';
import { ConnectionPanel } from './components/ConnectionPanel';
import { DeviceControls } from './components/DeviceControls';
import { MediaUpload } from './components/MediaUpload';
import { LogConsole } from './components/LogConsole';
import { ResponseInspector } from './components/ResponseInspector';
import { NetworkScanner } from './components/NetworkScanner';
import { DirectCalls } from './components/DirectCalls';
import { DeviceFiles } from './components/DeviceFiles';
import { PacketConsole } from './components/PacketConsole';
import { ImageConverter } from './components/ImageConverter';
import { FtpManager } from './components/FtpManager';
import { UdpPanel } from './components/UdpPanel';
import { StatusBar } from './components/StatusBar';

interface Toast {
  id: number;
  type: 'success' | 'error' | 'info';
  message: string;
}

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

const DEFAULT_SETTINGS: Settings = {
  deviceProtocol: 'orbyt',
  deviceIp: '192.168.10.123',
  tcpPort: 9910,
  ftpPort: 21,
  ftpUsername: 'molink',
  ftpPassword: 'molinkadmin',
  endianness: 'LE',
  connectionTimeout: 5000,
  ftpRemotePath: '/',
  selectedModel: 'Z2',
  customResolution: null,
  saveWifiCredentials: false,
  recentFiles: [],
  wifiFavoriteSsids: [],
  wifiDeviceIps: {},
  wifiRecentUsage: {},
};

type MainTab = 'controls' | 'upload' | 'files' | 'scanner' | 'direct' | 'packet' | 'inspector' | 'convert' | 'ftp' | 'udp';

export default function App() {
  const ipc = useIpc();
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [tcpConnected, setTcpConnected] = useState(false);
  const [ftpReachable, setFtpReachable] = useState<boolean | null>(null);
  const [lastResponse, setLastResponse] = useState<string | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [activeTab, setActiveTab] = useState<MainTab>('controls');
  const [lastPacket, setLastPacket] = useState<any>(null);
  const toastId = useRef(0);

  const addToast = useCallback((type: Toast['type'], message: string) => {
    const id = ++toastId.current;
    setToasts(prev => [...prev, { id, type, message }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 4000);
  }, []);

  useEffect(() => {
    if (!ipc) return;
    // Load settings
    ipc.invoke('settings:load').then((s: Settings) => {
      if (s) setSettings(s);
    });

    // Subscribe to events
    const unsubs: (() => void)[] = [];

    unsubs.push(ipc.on('tcp:status', (connected: boolean) => {
      setTcpConnected(connected);
    }));

    unsubs.push(ipc.on('tcp:lastResponse', (time: string) => {
      setLastResponse(time);
    }));

    unsubs.push(ipc.on('log:entry', (entry: LogEntry) => {
      setLogs(prev => [...prev, entry]);
    }));

    unsubs.push(ipc.on('cmd:response', (pkt: any) => {
      setLastPacket(pkt);
    }));

    return () => unsubs.forEach(u => u());
  }, [ipc]);

  const handleSaveSettings = async (newSettings: Settings) => {
    setSettings(newSettings);
    if (ipc) {
      const res = await ipc.invoke('settings:save', newSettings);
      if (res.ok) addToast('success', 'Settings saved');
    }
  };

  const handleConnect = async (settingsOverride?: Settings) => {
    if (!ipc) return;
    const connectSettings = settingsOverride || settings;
    const res = await ipc.invoke('tcp:connect', connectSettings);
    if (res.ok) {
      addToast('success', 'TCP connected');
    } else {
      addToast('error', `Connection failed: ${res.message}`);
    }
  };

  const handleDisconnect = async () => {
    if (!ipc) return;
    await ipc.invoke('tcp:disconnect');
    addToast('info', 'Disconnected');
  };

  const handleTestFtp = async () => {
    if (!ipc) return;
    const res = await ipc.invoke('ftp:test');
    if (res.ok) {
      setFtpReachable(true);
      addToast('success', `FTP OK: ${res.message}`);
    } else {
      setFtpReachable(false);
      addToast('error', `FTP failed: ${res.message}`);
    }
  };

  const handleClearLogs = () => {
    setLogs([]);
    if (ipc) ipc.send('log:clear');
  };

  const handleExportLogs = async () => {
    if (!ipc) return;
    const res = await ipc.invoke('log:export');
    if (res.ok) addToast('success', `Logs exported to ${res.path}`);
  };

  const sendCommand = async (command: string, args?: any): Promise<any> => {
    if (!ipc) return { ok: false, message: 'IPC not available' };
    const res = await ipc.invoke('cmd:send', command, args);
    if (!res.ok) {
      addToast('error', res.message);
    }
    return res;
  };

  const applyDiscoveredDeviceIp = async (ip: string, autoConnect: boolean = false) => {
    const nextSettings: Settings = {
      ...settings,
      deviceIp: ip,
      tcpPort: settings.deviceProtocol === 'spindisplay' ? 50200 : settings.tcpPort,
    };

    setSettings(nextSettings);
    if (ipc) {
      await ipc.invoke('settings:save', nextSettings);
    }

    addToast('success', `Applied discovered device IP: ${ip}`);

    if (autoConnect) {
      await handleConnect(nextSettings);
    }
  };

  return (
    <>
      {/* Toasts */}
      <div className="toast-container">
        {toasts.map(t => (
          <div key={t.id} className={`toast ${t.type}`}>{t.message}</div>
        ))}
      </div>

      <div className="app-layout">
        {/* Left sidebar */}
        <div className="sidebar">
          <ConnectionPanel
            settings={settings}
            tcpConnected={tcpConnected}
            ftpReachable={ftpReachable}
            lastResponse={lastResponse}
            onSettingsChange={setSettings}
            onSave={handleSaveSettings}
            onConnect={handleConnect}
            onDisconnect={handleDisconnect}
            onTestFtp={handleTestFtp}
          />
        </div>

        {/* Main area */}
        <div className="main-area">
          <div className="tabs">
            <div className={`tab ${activeTab === 'controls' ? 'active' : ''}`} onClick={() => setActiveTab('controls')}>Controls</div>
            <div className={`tab ${activeTab === 'upload' ? 'active' : ''}`} onClick={() => setActiveTab('upload')}>Media Upload</div>
            <div className={`tab ${activeTab === 'convert' ? 'active' : ''}`} onClick={() => setActiveTab('convert')}>Convert</div>
            <div className={`tab ${activeTab === 'files' ? 'active' : ''}`} onClick={() => setActiveTab('files')}>Device Files</div>
            <div className={`tab ${activeTab === 'ftp' ? 'active' : ''}`} onClick={() => setActiveTab('ftp')}>FTP Manager</div>
            <div className={`tab ${activeTab === 'inspector' ? 'active' : ''}`} onClick={() => setActiveTab('inspector')}>Inspector</div>
            <div className={`tab ${activeTab === 'packet' ? 'active' : ''}`} onClick={() => setActiveTab('packet')}>Packet Console</div>
            <div className={`tab ${activeTab === 'scanner' ? 'active' : ''}`} onClick={() => setActiveTab('scanner')}>Network Scan</div>
            <div className={`tab ${activeTab === 'udp' ? 'active' : ''}`} onClick={() => setActiveTab('udp')}>UDP</div>
            <div className={`tab ${activeTab === 'direct' ? 'active' : ''}`} onClick={() => setActiveTab('direct')}>Direct Calls</div>
          </div>

          <div className="main-content">
            {activeTab === 'controls' && (
              <DeviceControls
                connected={tcpConnected}
                protocol={settings.deviceProtocol}
                sendCommand={sendCommand}
                addToast={addToast}
              />
            )}
            {activeTab === 'upload' && (
              <MediaUpload
                connected={tcpConnected}
                settings={settings}
                addToast={addToast}
              />
            )}
            {activeTab === 'convert' && (
              <ImageConverter
                settings={settings}
                addToast={addToast}
              />
            )}
            {activeTab === 'files' && (
              <DeviceFiles
                connected={tcpConnected}
                settings={settings}
                addToast={addToast}
                sendCommand={sendCommand}
              />
            )}
            {activeTab === 'ftp' && (
              <FtpManager
                addToast={addToast}
              />
            )}
            {activeTab === 'inspector' && (
              <ResponseInspector lastPacket={lastPacket} />
            )}
            {activeTab === 'packet' && (
              <PacketConsole connected={tcpConnected} addToast={addToast} />
            )}
            {activeTab === 'scanner' && (
              <NetworkScanner settings={settings} addToast={addToast} />
            )}
            {activeTab === 'udp' && (
              <UdpPanel
                settings={settings}
                addToast={addToast}
                onApplyDiscoveredIp={(ip) => applyDiscoveredDeviceIp(ip, false)}
                onApplyAndConnectDiscoveredIp={(ip) => applyDiscoveredDeviceIp(ip, true)}
              />
            )}
            {activeTab === 'direct' && (
              <DirectCalls
                settings={settings}
                connected={tcpConnected}
                addToast={addToast}
                onConnect={handleConnect}
                onDisconnect={handleDisconnect}
                onSaveSettings={handleSaveSettings}
              />
            )}
          </div>

          {/* Log console at bottom */}
          <div className="log-area">
            <LogConsole
              logs={logs}
              onClear={handleClearLogs}
              onExport={handleExportLogs}
              onSelectEntry={setLastPacket}
            />
          </div>
        </div>
      </div>

      <StatusBar
        tcpConnected={tcpConnected}
        ftpReachable={ftpReachable}
        lastResponse={lastResponse}
        settings={settings}
      />
    </>
  );
}
