import { ipcMain, dialog, BrowserWindow } from 'electron';
import { DeviceService } from '../lib/device/deviceService';
import { FtpService } from '../lib/ftp/ftpService';
import { loadSettings, saveSettings } from '../lib/settings/settingsStore';
import { scanSubnet, parseSubnet } from '../lib/scanner/networkScanner';
import { connectToWifiNetwork, getCurrentWifiNetwork, listWifiNetworks } from '../lib/scanner/wifiService';
import { validateMediaFile, detectMediaType, transcodeVideo, checkFfmpegInstalled, generateDisplayImageId, getModelResolution, getBinFileResolution, processImageForUpload, processVideoForUpload, processPreviewImage } from '../lib/media/mediaService';
import { convertImageToBin, getModelConvertInfo } from '../lib/media/convertService';
import { UdpService } from '../lib/udp/udpService';
import { exportLogs } from '../lib/logging/logger';
import { ConnectionSettings, IPC, LogEntry, ParsedPacket } from '../types';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';

let device: DeviceService | null = null;
let ftpService: FtpService | null = null;
let udpService: UdpService = new UdpService();
let udpListener: { stop: () => void } | null = null;
let logs: LogEntry[] = [];

function getMainWindow(): BrowserWindow | null {
  const windows = BrowserWindow.getAllWindows();
  return windows[0] || null;
}

function sendToRenderer(channel: string, ...args: any[]) {
  const win = getMainWindow();
  if (win && !win.isDestroyed()) {
    win.webContents.send(channel, ...args);
  }
}

function initServices(settings: ConnectionSettings) {
  device = new DeviceService(settings);
  ftpService = new FtpService({
    host: settings.deviceIp,
    port: settings.ftpPort,
    user: settings.ftpUsername,
    password: settings.ftpPassword,
    timeout: settings.connectionTimeout,
  });

  device.on('log', (entry: LogEntry) => {
    logs.push(entry);
    sendToRenderer(IPC.LOG_ENTRY, entry);
  });

  device.on('error', (err: Error) => {
    sendToRenderer(IPC.LOG_ENTRY, { level: 'error', message: `Device error: ${err.message}`, timestamp: new Date().toISOString() });
  });

  device.on('connected', () => {
    sendToRenderer(IPC.TCP_STATUS, true);
  });

  device.on('disconnected', () => {
    sendToRenderer(IPC.TCP_STATUS, false);
  });

  device.on('lastResponse', (time: Date) => {
    sendToRenderer('tcp:lastResponse', time.toISOString());
  });

  device.on('packet', (pkt: ParsedPacket) => {
    sendToRenderer(IPC.COMMAND_RESPONSE, pkt);
  });
}

export function registerIpcHandlers() {
  // Load initial settings
  const settings = loadSettings();
  initServices(settings);

  // ─── Settings ───

  ipcMain.handle(IPC.SETTINGS_LOAD, () => {
    return loadSettings();
  });

  ipcMain.handle(IPC.SETTINGS_SAVE, (_e, newSettings: ConnectionSettings) => {
    saveSettings(newSettings);
    if (device) device.updateSettings(newSettings);
    if (ftpService) {
      ftpService.updateConfig({
        host: newSettings.deviceIp,
        port: newSettings.ftpPort,
        user: newSettings.ftpUsername,
        password: newSettings.ftpPassword,
        timeout: newSettings.connectionTimeout,
      });
    }
    return { ok: true };
  });

  // ─── TCP Connection ───

  ipcMain.handle(IPC.TCP_CONNECT, async (_e, settings?: ConnectionSettings) => {
    try {
      if (settings) {
        initServices(settings);
      }
      if (!device) throw new Error('Device service not initialized');
      await device.connect();
      return { ok: true };
    } catch (err: any) {
      return { ok: false, message: err.message };
    }
  });

  ipcMain.handle(IPC.TCP_DISCONNECT, () => {
    device?.disconnect();
    return { ok: true };
  });

  // ─── FTP ───

  ipcMain.handle(IPC.FTP_TEST, async () => {
    if (!ftpService) return { ok: false, message: 'FTP not configured' };
    return ftpService.testConnection();
  });

  ipcMain.handle(IPC.FTP_LIST, async (_e, remotePath?: string) => {
    if (!ftpService) return { ok: false, message: 'FTP not configured' };
    try {
      const files = await ftpService.listDirectory(remotePath || '/');
      return {
        ok: true,
        files: files.map(f => ({
          name: f.name,
          type: f.type,
          size: f.size,
          modifiedAt: f.modifiedAt?.toISOString() ?? null,
        })),
      };
    } catch (err: any) {
      return { ok: false, message: err.message };
    }
  });

  // ─── Commands ───

  ipcMain.handle(IPC.SEND_COMMAND, async (_e, command: string, args?: any) => {
    if (!device || !device.isConnected()) {
      return { ok: false, message: 'Not connected' };
    }
    try {
      let result: ParsedPacket;
      switch (command) {
        case 'getDeviceInfo':
          result = await device.getDeviceInfo();
          break;
        case 'setPower':
          result = await device.setPower(args.on);
          break;
        case 'setBrightness':
          result = await device.setBrightness(args.value);
          break;
        case 'getBrightness':
          result = await device.getBrightness();
          break;
        case 'saveBrightness':
          result = await device.saveBrightness();
          break;
        case 'setAngle':
          result = await device.setAngle(args.value);
          break;
        case 'getAngle':
          result = await device.getAngle();
          break;
        case 'saveAngle':
          result = await device.saveAngle();
          break;
        case 'setPlaybackMode':
          result = await device.setPlaybackMode(args.mode, args.classId);
          break;
        case 'getPlaybackMode':
          result = await device.getPlaybackMode();
          break;
        case 'savePlaybackMode':
          result = await device.savePlaybackMode();
          break;
        case 'setPlayingFile':
          result = await device.setPlayingFile(args.filename);
          break;
        case 'getPlayingFile':
          result = await device.getPlayingFile();
          break;
        case 'getPlaylist':
          result = await device.getPlaylist();
          break;
        case 'setPlaylist':
          result = await device.setPlaylist(args.files);
          break;
        case 'setBluetoothVolume':
          result = await device.setBluetoothVolume(args.value);
          break;
        case 'getBluetoothVolume':
          result = await device.getBluetoothVolume();
          break;
        case 'saveBluetoothVolume':
          result = await device.saveBluetoothVolume();
          break;
        case 'prepareUpload':
          result = await device.prepareUpload(args.displayImageId);
          break;
        case 'markUploadComplete':
          result = await device.markUploadComplete();
          break;
        case 'connectWifi':
          result = await device.connectWifi(args.ssid, args.password, args.encryption);
          break;
        case 'bindDevice':
          result = await device.bindDevice(args.advertisersCode, args.deviceName, args.domain);
          break;
        case 'stopRouter':
          result = await device.stopRouter();
          break;
        case 'clearWifi':
          result = await device.clearWifi();
          break;
        case 'clearSdCard':
          result = await device.clearSdCard();
          break;
        case 'setWifiApName':
          result = await device.setWifiApName(args.name);
          break;
        case 'setWifiPassword':
          result = await device.setWifiPassword(args.password);
          break;
        case 'requestFirmwareUpdate':
          result = await device.requestFirmwareUpdate(args.version);
          break;
        case 'startFirmwareUpdate':
          result = await device.startFirmwareUpdate();
          break;
        case 'spinStopPlayback':
          result = await device.spinStopPlayback();
          break;
        case 'spinNextFile':
          result = await device.spinNextFile();
          break;
        case 'spinToggleLoop':
          result = await device.spinToggleLoop();
          break;
        case 'spinSetRotationSpeed':
          result = await device.spinSetRotationSpeed(args.rpm);
          break;
        case 'spinCalibrateAngle':
          result = await device.spinCalibrateAngle(args.offset);
          break;
        default:
          return { ok: false, message: `Unknown command: ${command}` };
      }
      return { ok: true, data: serializeParsedPacket(result) };
    } catch (err: any) {
      return { ok: false, message: err.message };
    }
  });

  ipcMain.handle(IPC.SEND_RAW, async (_e, commandId: number, payload: string) => {
    if (!device || !device.isConnected()) {
      return { ok: false, message: 'Not connected' };
    }
    try {
      const result = await device.sendRawCommand(commandId, payload);
      return { ok: true, data: serializeParsedPacket(result) };
    } catch (err: any) {
      return { ok: false, message: err.message };
    }
  });

  ipcMain.handle(IPC.SEND_RAW_HEX, async (_e, hex: string) => {
    if (!device || !device.isConnected()) {
      return { ok: false, message: 'Not connected' };
    }
    try {
      const result = await device.sendRawHex(hex);
      return { ok: true, data: serializeParsedPacket(result) };
    } catch (err: any) {
      return { ok: false, message: err.message };
    }
  });

  // ─── Upload flow ───

  ipcMain.handle(IPC.UPLOAD_START, async (_e, opts: { localPath: string; displayImageId: string; remotePath: string; selectedModel?: string }) => {
    if (!device || !device.isConnected()) {
      return { ok: false, message: 'TCP not connected' };
    }
    if (!ftpService) {
      return { ok: false, message: 'FTP not configured' };
    }

    try {
      // ─── Pre-flight checks ───
      
      // Check 1: Resolution validation for .bin files
      const ext = path.extname(opts.localPath).toLowerCase();
      if (ext === '.bin') {
        const binResolution = getBinFileResolution(opts.localPath);
        if (binResolution) {
          const selectedModel = opts.selectedModel || 'Z2';
          const modelRes = getModelResolution(selectedModel);
          if (modelRes && (binResolution.width !== modelRes.width || binResolution.height !== modelRes.height)) {
            const warning = `⚠ Resolution mismatch: .bin file is ${binResolution.width}×${binResolution.height}, but ${selectedModel} expects ${modelRes.width}×${modelRes.height}. The device may index it but refuse to display (black screen).`;
            sendToRenderer(IPC.LOG_ENTRY, { level: 'error', message: warning, timestamp: new Date().toISOString() });
            return { ok: false, message: warning };
          }
        }
      }
      
      // Check 2: FTP Binary Mode is implicitly validated in FtpService.upload() with TYPE I command
      const ftp2Check = 'FTP transfer will use Binary mode to preserve image data';
      
      // FTP upload
      sendToRenderer(IPC.UPLOAD_PROGRESS, { step: 'ftp', percent: 0 });
      const ftpResult = await ftpService.upload(
        opts.localPath,
        opts.remotePath,
        opts.displayImageId,
        (bytes, total) => {
          const pct = total > 0 ? Math.round((bytes / total) * 100) : 0;
          sendToRenderer(IPC.UPLOAD_PROGRESS, { step: 'ftp', percent: pct });
        }
      );
      if (!ftpResult.ok) {
        return { ok: false, message: `FTP upload failed: ${ftpResult.message}` };
      }

      return { ok: true, message: 'FTP upload completed (Binary mode)', ftpResult: ftpResult.message };
    } catch (err: any) {
      return { ok: false, message: err.message };
    }
  });

  // ─── Media ───

  ipcMain.handle(IPC.PICK_FILE, async () => {
    const win = getMainWindow();
    if (!win) return null;
    const result = await dialog.showOpenDialog(win, {
      properties: ['openFile'],
      filters: [
        { name: 'Media', extensions: ['jpg', 'jpeg', 'mp4', 'bin'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    const filePath = result.filePaths[0];
    const validation = await validateMediaFile(filePath);
    const displayImageId = generateDisplayImageId(filePath);
    const previewSource = validation.type === 'image'
      ? `data:image/jpeg;base64,${fs.readFileSync(filePath).toString('base64')}`
      : undefined;
    return {
      filePath,
      ...validation,
      displayImageId,
      previewSource,
      filename: path.basename(filePath),
      size: fs.statSync(filePath).size,
    };
  });

  ipcMain.handle(IPC.TRANSCODE, async (_e, opts: { inputPath: string; model?: string; width?: number; height?: number }) => {
    const hasFfmpeg = await checkFfmpegInstalled();
    if (!hasFfmpeg) {
      return { ok: false, message: 'ffmpeg is not installed. Install it via: brew install ffmpeg' };
    }

    let width = opts.width || 480;
    let height = opts.height || 480;

    if (opts.model) {
      const res = getModelResolution(opts.model);
      if (res) {
        width = res.width;
        height = res.height;
      }
    }

    const { promise, cancel } = transcodeVideo(
      { inputPath: opts.inputPath, width, height },
      (percent) => {
        sendToRenderer(IPC.TRANSCODE_PROGRESS, percent);
      }
    );

    try {
      const outputPath = await promise;
      return { ok: true, outputPath };
    } catch (err: any) {
      return { ok: false, message: err.message };
    }
  });

  ipcMain.handle(IPC.PROCESS_FILE, async (_e, opts: { inputPath: string; type: 'image' | 'video'; width: number; height: number; crop?: { left: number; top: number; width: number; height: number } }) => {
    if (opts.type === 'video') {
      const hasFfmpeg = await checkFfmpegInstalled();
      if (!hasFfmpeg) {
        return { ok: false, message: 'ffmpeg is not installed. Install it via: brew install ffmpeg' };
      }

      return processVideoForUpload(
        {
          inputPath: opts.inputPath,
          width: opts.width,
          height: opts.height,
          crop: opts.crop,
        },
        (percent) => {
          sendToRenderer(IPC.TRANSCODE_PROGRESS, percent);
        }
      );
    }

    return processImageForUpload({
      inputPath: opts.inputPath,
      width: opts.width,
      height: opts.height,
      crop: opts.crop,
    });
  });

  ipcMain.handle(IPC.PROCESS_PREVIEW, async (_e, opts: { inputPath: string; type: 'image' | 'video'; width: number; height: number; crop?: { left: number; top: number; width: number; height: number }; timeSeconds?: number }) => {
    if (opts.type === 'video') {
      const hasFfmpeg = await checkFfmpegInstalled();
      if (!hasFfmpeg) {
        return { ok: false, message: 'ffmpeg is not installed. Install it via: brew install ffmpeg' };
      }
    }

    return processPreviewImage({
      inputPath: opts.inputPath,
      type: opts.type,
      width: opts.width,
      height: opts.height,
      crop: opts.crop,
      timeSeconds: opts.timeSeconds,
      outputPath: path.join(os.tmpdir(), 'orbyt-preview.jpg'),
    });
  });

  // ─── Scanner ───

  ipcMain.handle(IPC.SCAN_START, async (_e, subnetInput: string, port: number) => {
    const subnet = parseSubnet(subnetInput);
    const results: any[] = [];
    await scanSubnet(subnet, port, (result) => {
      results.push(result);
      sendToRenderer(IPC.SCAN_RESULT, result);
    });
    sendToRenderer(IPC.SCAN_DONE, results);
    return results;
  });

  ipcMain.handle(IPC.WIFI_SCAN, async () => {
    try {
      const [networks, currentSsid] = await Promise.all([
        listWifiNetworks(),
        getCurrentWifiNetwork(),
      ]);
      return { ok: true, networks, currentSsid };
    } catch (err: any) {
      return { ok: false, message: err.message };
    }
  });

  ipcMain.handle(IPC.WIFI_CONNECT, async (_e, ssid: string, password?: string) => {
    try {
      await connectToWifiNetwork(ssid, password);
      const currentSsid = await getCurrentWifiNetwork();
      return { ok: true, currentSsid };
    } catch (err: any) {
      return { ok: false, message: err.message };
    }
  });

  // ─── Logs ───

  ipcMain.handle(IPC.LOG_EXPORT, async () => {
    const win = getMainWindow();
    if (!win) return { ok: false };
    const result = await dialog.showSaveDialog(win, {
      defaultPath: `orbyt-logs-${Date.now()}.txt`,
      filters: [{ name: 'Text', extensions: ['txt'] }],
    });
    if (result.canceled || !result.filePath) return { ok: false };
    const content = exportLogs(logs);
    fs.writeFileSync(result.filePath, content, 'utf-8');
    return { ok: true, path: result.filePath };
  });

  ipcMain.on('log:clear', () => {
    logs = [];
  });

  // ─── Image Conversion ───

  ipcMain.handle(IPC.CONVERT_MODELS, () => {
    return getModelConvertInfo();
  });

  ipcMain.handle(IPC.CONVERT_PICK, async () => {
    const win = getMainWindow();
    if (!win) return null;
    const result = await dialog.showOpenDialog(win, {
      properties: ['openFile'],
      filters: [
        { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'bmp', 'gif', 'webp', 'tiff'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    const filePath = result.filePaths[0];
    return {
      filePath,
      filename: path.basename(filePath),
      size: fs.statSync(filePath).size,
    };
  });

  ipcMain.handle(IPC.CONVERT_IMAGE, async (_e, opts: { inputPath: string; model: string; outputPath?: string }) => {
    try {
      return await convertImageToBin(opts);
    } catch (err: any) {
      return { ok: false, message: err.message };
    }
  });

  // ─── FTP Operations ───

  ipcMain.handle(IPC.FTP_DOWNLOAD, async (_e, remotePath: string) => {
    if (!ftpService) return { ok: false, message: 'FTP not configured' };
    const win = getMainWindow();
    if (!win) return { ok: false, message: 'No window' };
    const result = await dialog.showSaveDialog(win, {
      defaultPath: path.basename(remotePath),
    });
    if (result.canceled || !result.filePath) return { ok: false, message: 'Cancelled' };
    return ftpService.download(remotePath, result.filePath);
  });

  ipcMain.handle(IPC.FTP_DELETE, async (_e, remotePath: string) => {
    if (!ftpService) return { ok: false, message: 'FTP not configured' };
    return ftpService.deleteFile(remotePath);
  });

  ipcMain.handle(IPC.FTP_DELETE_DIR, async (_e, remotePath: string) => {
    if (!ftpService) return { ok: false, message: 'FTP not configured' };
    return ftpService.deleteDirectory(remotePath);
  });

  ipcMain.handle(IPC.FTP_RENAME, async (_e, oldPath: string, newPath: string) => {
    if (!ftpService) return { ok: false, message: 'FTP not configured' };
    return ftpService.rename(oldPath, newPath);
  });

  ipcMain.handle(IPC.FTP_MKDIR, async (_e, remotePath: string) => {
    if (!ftpService) return { ok: false, message: 'FTP not configured' };
    return ftpService.createDirectory(remotePath);
  });

  ipcMain.handle(IPC.FTP_UPLOAD_FILE, async (_e, remotePath: string) => {
    if (!ftpService) return { ok: false, message: 'FTP not configured' };
    const win = getMainWindow();
    if (!win) return { ok: false, message: 'No window' };
    const result = await dialog.showOpenDialog(win, {
      properties: ['openFile'],
      filters: [{ name: 'All Files', extensions: ['*'] }],
    });
    if (result.canceled || result.filePaths.length === 0) return { ok: false, message: 'Cancelled' };
    const localPath = result.filePaths[0];
    const filename = path.basename(localPath);
    return ftpService.upload(localPath, remotePath, filename);
  });

  // ─── UDP ───

  ipcMain.handle(IPC.UDP_PROBE, async (_e, host: string, endianness: 'BE' | 'LE', protocol: 'orbyt' | 'spindisplay' = 'orbyt') => {
    try {
      const results = await udpService.probeDevice(host, endianness, protocol, (result) => {
        sendToRenderer(IPC.UDP_PROBE_RESULT, result);
      });
      return { ok: true, results };
    } catch (err: any) {
      return { ok: false, message: err.message };
    }
  });

  ipcMain.handle(IPC.UDP_SPIN_DISCOVER, async (_e, timeoutMs: number = 2500) => {
    try {
      const devices = await udpService.discoverSpinDisplays(timeoutMs);
      return { ok: true, devices };
    } catch (err: any) {
      return { ok: false, message: err.message };
    }
  });

  ipcMain.handle(IPC.UDP_SEND_RAW, async (_e, host: string, port: number, hexData: string, timeoutMs: number) => {
    try {
      const response = await udpService.sendRaw(host, port, hexData, timeoutMs);
      return { ok: true, response: response ? {
        hex: response.hex,
        text: response.text,
        size: response.size,
        remoteAddress: response.remoteAddress,
        remotePort: response.remotePort,
        parsed: response.parsed,
      } : null };
    } catch (err: any) {
      return { ok: false, message: err.message };
    }
  });

  ipcMain.handle(IPC.UDP_LISTEN, async (_e, port: number, durationMs: number) => {
    if (udpListener) {
      udpListener.stop();
      udpListener = null;
    }
    try {
      udpListener = udpService.listenForBroadcasts(port, (msg) => {
        sendToRenderer(IPC.UDP_MESSAGE, {
          id: msg.id,
          timestamp: msg.timestamp.toISOString(),
          direction: msg.direction,
          remoteAddress: msg.remoteAddress,
          remotePort: msg.remotePort,
          hex: msg.hex,
          text: msg.text,
          size: msg.size,
          parsed: msg.parsed,
        });
      }, durationMs);
      return { ok: true };
    } catch (err: any) {
      return { ok: false, message: err.message };
    }
  });

  ipcMain.handle(IPC.UDP_LISTEN_STOP, () => {
    if (udpListener) {
      udpListener.stop();
      udpListener = null;
    }
    return { ok: true };
  });
}

function serializeParsedPacket(pkt: ParsedPacket): any {
  return {
    commandId: pkt.commandId,
    payloadText: pkt.payloadText,
    payloadHex: pkt.payloadHex,
    packetHex: pkt.packetHex,
    parsed: pkt.parsed,
  };
}
