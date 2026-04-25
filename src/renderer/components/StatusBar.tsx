import React from 'react';

interface Props {
  tcpConnected: boolean;
  ftpReachable: boolean | null;
  lastResponse: string | null;
  settings: {
    deviceIp: string;
    tcpPort: number;
    endianness: string;
    selectedModel: string;
  };
}

export function StatusBar({ tcpConnected, ftpReachable, lastResponse, settings }: Props) {
  return (
    <div style={{
      height: 24,
      background: 'var(--bg-secondary)',
      borderTop: '1px solid var(--border)',
      display: 'flex',
      alignItems: 'center',
      padding: '0 12px',
      gap: 16,
      fontSize: 11,
      color: 'var(--text-muted)',
      flexShrink: 0,
    }}>
      <span>
        <span className={`status-dot ${tcpConnected ? 'connected' : 'disconnected'}`} />
        TCP {tcpConnected ? 'ON' : 'OFF'}
      </span>
      <span>
        <span className={`status-dot ${ftpReachable === null ? 'unknown' : ftpReachable ? 'connected' : 'disconnected'}`} />
        FTP {ftpReachable === null ? '?' : ftpReachable ? 'OK' : 'FAIL'}
      </span>
      <span>{settings.deviceIp}:{settings.tcpPort}</span>
      <span>Endian: {settings.endianness}</span>
      <span>Model: {settings.selectedModel}</span>
      {lastResponse && <span>Last: {new Date(lastResponse).toLocaleTimeString()}</span>}
      <div style={{ flex: 1 }} />
      <span>Orbyt Controller v1.0.0</span>
    </div>
  );
}
