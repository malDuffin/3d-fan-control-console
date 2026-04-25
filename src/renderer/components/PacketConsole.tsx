import React, { useState } from 'react';
import { useIpc } from '../hooks/useIpc';

interface Props {
  connected: boolean;
  addToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

export function PacketConsole({ connected, addToast }: Props) {
  const ipc = useIpc();
  const [commandId, setCommandId] = useState('01');
  const [payload, setPayload] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSend = async () => {
    if (!ipc || !connected) {
      addToast('error', 'Not connected');
      return;
    }
    const cmdId = parseInt(commandId, 16);
    if (isNaN(cmdId) || cmdId < 0 || cmdId > 255) {
      addToast('error', 'Invalid command ID (must be hex 00-FF)');
      return;
    }
    setBusy(true);
    try {
      const res = await ipc.invoke('cmd:send-raw', cmdId, payload);
      if (res.ok) {
        addToast('success', `Sent 0x${cmdId.toString(16).padStart(2, '0')}, got response`);
      } else {
        addToast('error', res.message);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel">
      <div className="panel-header">Raw Packet Console</div>
      <div className="panel-body">
        <p className="text-muted text-sm mb-2">
          Send arbitrary commands for protocol testing. Command ID in hex, payload as UTF-8 text.
        </p>

        <div className="form-row">
          <div className="form-group" style={{ maxWidth: 100 }}>
            <label>Command ID (hex)</label>
            <input
              value={commandId}
              onChange={e => setCommandId(e.target.value)}
              placeholder="01"
              maxLength={2}
            />
          </div>
          <div className="form-group">
            <label>Payload (UTF-8 string)</label>
            <input
              value={payload}
              onChange={e => setPayload(e.target.value)}
              placeholder="e.g. Power=1"
            />
          </div>
        </div>

        <button
          className="btn btn-primary mt-1"
          disabled={!connected || busy}
          onClick={handleSend}
        >
          {busy ? 'Sending...' : 'Send Packet'}
        </button>

        <div className="mt-2">
          <h4 style={{ fontSize: 11, color: 'var(--accent)', marginBottom: 4 }}>QUICK REFERENCE</h4>
          <div className="hex-dump" style={{ fontSize: 10 }}>
{`0x01  Get device info          (empty payload)
0x03  Prepare upload            DisplayImageId=xxx
0x05  Upload complete           (empty)
0x0D  Power                     Power=1 or Power=0
0x0F  Brightness                Luminance=0-255
0x11  Angle                     Angle=0-360
0x17  Playback mode             PlayMode=0 or PlayMode=1
0x1F  Bluetooth volume          volume=0-100
0x64  Connect WiFi              ssid,password,encryption
0x6D  Clear SD card             (empty)`}
          </div>
        </div>
      </div>
    </div>
  );
}
