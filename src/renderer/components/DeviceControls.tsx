import React, { useState, useEffect, useRef } from 'react';

interface Props {
  connected: boolean;
  protocol: 'orbyt' | 'spindisplay';
  sendCommand: (cmd: string, args?: any) => Promise<any>;
  addToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

export function DeviceControls({ connected, protocol, sendCommand, addToast }: Props) {
  const [brightness, setBrightness] = useState(128);
  const [angle, setAngle] = useState(0);
  const [volume, setVolume] = useState(50);
  const [spinRpm, setSpinRpm] = useState(60);
  const [spinOffset, setSpinOffset] = useState(0);
  const [playMode, setPlayMode] = useState<0 | 1>(0);
  const [playModeClass, setPlayModeClass] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);

  const prevConnected = useRef(false);

  // Fetch current values when device connects
  useEffect(() => {
    if (connected && !prevConnected.current) {
      const fetchInitial = async () => {
        if (protocol === 'spindisplay') {
          setBrightness(prev => Math.max(1, Math.min(100, prev || 50)));
          return;
        }

        const [brightnessRes, angleRes, volumeRes] = await Promise.all([
          sendCommand('getBrightness'),
          sendCommand('getAngle'),
          sendCommand('getBluetoothVolume'),
        ]);
        if (brightnessRes?.ok && brightnessRes.data?.parsed?.Luminance != null) {
          setBrightness(parseInt(brightnessRes.data.parsed.Luminance));
        }
        if (angleRes?.ok && angleRes.data?.parsed?.Angle != null) {
          setAngle(parseInt(angleRes.data.parsed.Angle));
        }
        if (volumeRes?.ok && volumeRes.data?.parsed?.volume != null) {
          setVolume(parseInt(volumeRes.data.parsed.volume));
        }
      };
      fetchInitial();
    }
    prevConnected.current = connected;
  }, [connected, protocol]);

  // Wi-Fi connect form
  const [wifiSsid, setWifiSsid] = useState('');
  const [wifiPass, setWifiPass] = useState('');
  const [wifiEncry, setWifiEncry] = useState(2); // 0=open, 1=WEP, 2=WPA

  const exec = async (name: string, cmd: string, args?: any) => {
    if (!connected) { addToast('error', 'Not connected'); return; }
    setBusy(name);
    try {
      const res = await sendCommand(cmd, args);
      if (res.ok) {
        addToast('success', `${name}: OK`);
      }
    } finally {
      setBusy(null);
    }
  };

  return (
    <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
      {/* Device Info */}
      <div className="panel" style={{ flex: '1 1 300px' }}>
        <div className="panel-header">Device Info</div>
        <div className="panel-body">
          <button
            className="btn btn-primary"
            disabled={!connected || busy === 'info'}
            onClick={() => exec('Get Info', 'getDeviceInfo')}
          >
            {busy === 'info' ? 'Querying...' : 'Get Device Info'}
          </button>
          <p className="text-muted text-sm mt-1">Sends command 0x01, response visible in Inspector tab</p>
        </div>
      </div>

      {/* Power */}
      <div className="panel" style={{ flex: '1 1 300px' }}>
        <div className="panel-header">Power</div>
        <div className="panel-body">
          <div className="btn-group">
            <button className="btn btn-success" disabled={!connected || !!busy} onClick={() => exec('Power On', 'setPower', { on: true })}>
              Power ON
            </button>
            <button className="btn btn-danger" disabled={!connected || !!busy} onClick={() => exec('Power Off', 'setPower', { on: false })}>
              Power OFF
            </button>
          </div>
        </div>
      </div>

      {/* Brightness */}
      <div className="panel" style={{ flex: '1 1 300px' }}>
        <div className="panel-header">Brightness</div>
        <div className="panel-body">
          <div className="flex items-center gap-2">
            <input
              type="range" min={protocol === 'spindisplay' ? 1 : 0} max={protocol === 'spindisplay' ? 100 : 255} value={brightness}
              onChange={e => {
                const val = parseInt(e.target.value);
                if (val !== brightness) {
                  setBrightness(val);
                  if (connected) sendCommand('setBrightness', { value: val });
                }
              }}
              style={{ flex: 1 }}
            />
            <span className="slider-value">{brightness}</span>
          </div>
          <div className="btn-group mt-1">
            <button
              className="btn btn-primary"
              disabled={!connected || !!busy}
              onClick={() => exec('Brightness', 'setBrightness', { value: brightness })}
            >
              Set
            </button>
            {protocol !== 'spindisplay' && (
              <button
                className="btn btn-secondary"
                disabled={!connected || !!busy}
                onClick={() => exec('Get Brightness', 'getBrightness')}
              >
                Get
              </button>
            )}
            {protocol !== 'spindisplay' && (
              <button
                className="btn btn-secondary"
                disabled={!connected || !!busy}
                onClick={() => exec('Save Brightness', 'saveBrightness')}
              >
                Save
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Angle */}
      {protocol !== 'spindisplay' && (
      <div className="panel" style={{ flex: '1 1 300px' }}>
        <div className="panel-header">Angle</div>
        <div className="panel-body">
          <div className="flex items-center gap-2">
            <input
              type="range" min="0" max="360" value={angle}
              onChange={e => {
                const val = parseInt(e.target.value);
                if (val !== angle) {
                  setAngle(val);
                  if (connected) sendCommand('setAngle', { value: val });
                }
              }}
              style={{ flex: 1 }}
            />
            <span className="slider-value">{angle}°</span>
          </div>
          <div className="btn-group mt-1">
            <button
              className="btn btn-primary"
              disabled={!connected || !!busy}
              onClick={() => exec('Angle', 'setAngle', { value: angle })}
            >
              Set
            </button>
            <button
              className="btn btn-secondary"
              disabled={!connected || !!busy}
              onClick={() => exec('Get Angle', 'getAngle')}
            >
              Get
            </button>
            <button
              className="btn btn-secondary"
              disabled={!connected || !!busy}
              onClick={() => exec('Save Angle', 'saveAngle')}
            >
              Save
            </button>
          </div>
        </div>
      </div>
      )}

      {/* Playback mode */}
      {protocol !== 'spindisplay' && (
      <div className="panel" style={{ flex: '1 1 300px' }}>
        <div className="panel-header">Playback Mode</div>
        <div className="panel-body">
          <div className="btn-group">
            <button
              className={`btn ${playMode === 0 ? 'btn-primary' : 'btn-secondary'}`}
              disabled={!connected || !!busy}
              onClick={() => { setPlayMode(0); exec('PlayMode', 'setPlaybackMode', { mode: 0, classId: playModeClass }); }}
            >
              Standalone
            </button>
            <button
              className={`btn ${playMode === 1 ? 'btn-primary' : 'btn-secondary'}`}
              disabled={!connected || !!busy}
              onClick={() => { setPlayMode(1); exec('PlayMode', 'setPlaybackMode', { mode: 1, classId: playModeClass }); }}
            >
              Splicing
            </button>
          </div>
          <div className="form-group mt-1">
            <label>Class (sync group)</label>
            <input type="number" min="0" value={playModeClass} onChange={e => setPlayModeClass(parseInt(e.target.value) || 0)} style={{ width: 80 }} />
          </div>
          <div className="btn-group mt-1">
            <button
              className="btn btn-secondary"
              disabled={!connected || !!busy}
              onClick={() => exec('Get PlayMode', 'getPlaybackMode')}
            >
              Get
            </button>
            <button
              className="btn btn-secondary"
              disabled={!connected || !!busy}
              onClick={() => exec('Save PlayMode', 'savePlaybackMode')}
            >
              Save
            </button>
          </div>
        </div>
      </div>
      )}

      {/* Bluetooth Volume */}
      {protocol !== 'spindisplay' && (
      <div className="panel" style={{ flex: '1 1 300px' }}>
        <div className="panel-header">Bluetooth Volume</div>
        <div className="panel-body">
          <div className="flex items-center gap-2">
            <input
              type="range" min="0" max="100" value={volume}
              onChange={e => {
                const val = parseInt(e.target.value);
                if (val !== volume) {
                  setVolume(val);
                  if (connected) sendCommand('setBluetoothVolume', { value: val });
                }
              }}
              style={{ flex: 1 }}
            />
            <span className="slider-value">{volume}%</span>
          </div>
          <div className="btn-group mt-1">
            <button
              className="btn btn-primary"
              disabled={!connected || !!busy}
              onClick={() => exec('Volume', 'setBluetoothVolume', { value: volume })}
            >
              Set
            </button>
            <button
              className="btn btn-secondary"
              disabled={!connected || !!busy}
              onClick={() => exec('Get Volume', 'getBluetoothVolume')}
            >
              Get
            </button>
            <button
              className="btn btn-secondary"
              disabled={!connected || !!busy}
              onClick={() => exec('Save Volume', 'saveBluetoothVolume')}
            >
              Save
            </button>
          </div>
        </div>
      </div>
      )}

      {protocol === 'spindisplay' && (
      <div className="panel" style={{ flex: '1 1 300px' }}>
        <div className="panel-header">Spin Playback</div>
        <div className="panel-body">
          <div className="btn-group">
            <button className="btn btn-secondary" disabled={!connected || !!busy} onClick={() => exec('Stop Playback', 'spinStopPlayback')}>
              Stop
            </button>
            <button className="btn btn-primary" disabled={!connected || !!busy} onClick={() => exec('Next File', 'spinNextFile')}>
              Next File
            </button>
            <button className="btn btn-secondary" disabled={!connected || !!busy} onClick={() => exec('Toggle Loop', 'spinToggleLoop')}>
              Toggle Loop
            </button>
          </div>

          <div className="form-group mt-2">
            <label>Rotation Speed (0-255)</label>
            <input type="number" min="0" max="255" value={spinRpm} onChange={e => setSpinRpm(parseInt(e.target.value) || 0)} />
          </div>
          <button
            className="btn btn-primary mt-1"
            disabled={!connected || !!busy}
            onClick={() => exec('Set Rotation', 'spinSetRotationSpeed', { rpm: spinRpm })}
          >
            Set Rotation Speed
          </button>

          <div className="form-group mt-2">
            <label>Calibrate Angle Offset (-128 to 127)</label>
            <input type="number" min="-128" max="127" value={spinOffset} onChange={e => setSpinOffset(parseInt(e.target.value) || 0)} />
          </div>
          <button
            className="btn btn-secondary mt-1"
            disabled={!connected || !!busy}
            onClick={() => exec('Calibrate Angle', 'spinCalibrateAngle', { offset: spinOffset })}
          >
            Calibrate
          </button>
        </div>
      </div>
      )}

      {/* Clear SD Card */}
      <div className="panel" style={{ flex: '1 1 300px' }}>
        <div className="panel-header">SD Card</div>
        <div className="panel-body">
          <button
            className="btn btn-danger"
            disabled={!connected || !!busy}
            onClick={() => {
              if (window.confirm('Clear all files from SD card?')) {
                exec('Clear SD', 'clearSdCard');
              }
            }}
          >
            Clear SD Card
          </button>
          <p className="text-muted text-sm mt-1">Warning: removes all media from device</p>
        </div>
      </div>

      {/* Wi-Fi Connect */}
      <div className="panel" style={{ flex: '1 1 300px' }}>
        <div className="panel-header">Connect Device to Wi-Fi</div>
        <div className="panel-body">
          <div className="form-group">
            <label>SSID</label>
            <input value={wifiSsid} onChange={e => setWifiSsid(e.target.value)} placeholder="Network name" />
          </div>
          <div className="form-group">
            <label>Password</label>
            <input type="password" value={wifiPass} onChange={e => setWifiPass(e.target.value)} />
          </div>
          <div className="form-group">
            <label>Encryption</label>
            <select value={wifiEncry} onChange={e => setWifiEncry(parseInt(e.target.value))}>
              <option value={2}>WPA (default)</option>
              <option value={1}>WEP</option>
              <option value={0}>Open (no password)</option>
            </select>
          </div>
          <button
            className="btn btn-primary mt-1"
            disabled={!connected || !!busy || !wifiSsid}
            onClick={() => exec('WiFi', 'connectWifi', { ssid: wifiSsid, password: wifiPass, encryption: wifiEncry })}
          >
            Connect Device to Router
          </button>
          <p className="text-muted text-sm mt-1">Note: Bind device first (0x09) before connecting to router</p>
        </div>
      </div>

      {/* Clear Wi-Fi */}
      <div className="panel" style={{ flex: '1 1 300px' }}>
        <div className="panel-header">Wi-Fi Management</div>
        <div className="panel-body">
          <button
            className="btn btn-warning"
            disabled={!connected || !!busy}
            onClick={() => exec('Stop Router', 'stopRouter')}
          >
            Stop Router Connection
          </button>
          <button
            className="btn btn-danger mt-1"
            disabled={!connected || !!busy}
            onClick={() => {
              if (window.confirm('Clear saved WiFi credentials from device?')) {
                exec('Clear WiFi', 'clearWifi');
              }
            }}
          >
            Clear Saved WiFi
          </button>
          <p className="text-muted text-sm mt-1">WiFi disconnects on next reboot, or send Stop Router to disconnect now</p>
        </div>
      </div>
    </div>
  );
}
