import * as net from 'net';
import { EventEmitter } from 'events';
import { PacketParser, bufferToHex, extractSpinPackets } from '../protocol/packet';
import { CommandBuilder } from '../protocol/commands';
import { parseResponse } from '../protocol/parser';
import { createLogEntry } from '../logging/logger';
import { Endianness, ParsedPacket, LogEntry, ConnectionSettings, COMMAND_REPLY_MAP, DeviceProtocol } from '../../types';

interface PendingRequest {
  resolve: (pkt: ParsedPacket) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class DeviceService extends EventEmitter {
  private socket: net.Socket | null = null;
  private parser: PacketParser;
  private spinBuffer: Buffer = Buffer.alloc(0);
  private commands: CommandBuilder;
  private connected = false;
  private pendingRequests: Map<number, PendingRequest> = new Map();
  private protocol: DeviceProtocol;

  constructor(private settings: ConnectionSettings) {
    super();
    this.parser = new PacketParser(settings.endianness);
    this.protocol = settings.deviceProtocol;
    this.commands = new CommandBuilder(settings.endianness, this.protocol);
  }

  updateSettings(settings: ConnectionSettings) {
    this.settings = settings;
    this.protocol = settings.deviceProtocol;
    this.parser.setEndianness(settings.endianness);
    this.commands.setEndianness(settings.endianness);
    this.commands.setProtocol(this.protocol);
  }

  isConnected(): boolean {
    return this.connected;
  }

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.connected) {
        resolve();
        return;
      }

      this.socket = new net.Socket();
      this.parser.reset();
      this.spinBuffer = Buffer.alloc(0);

      const timeout = setTimeout(() => {
        this.socket?.destroy();
        reject(new Error(`Connection timed out after ${this.settings.connectionTimeout}ms`));
      }, this.settings.connectionTimeout);

      this.socket.connect(this.settings.tcpPort, this.settings.deviceIp, () => {
        clearTimeout(timeout);
        this.connected = true;
        this.emitLog('info', { message: `TCP connected to ${this.settings.deviceIp}:${this.settings.tcpPort}` });
        this.emit('connected');
        resolve();
      });

      this.socket.on('data', (data: Buffer) => {
        this.handleData(data);
      });

      this.socket.on('error', (err) => {
        clearTimeout(timeout);
        this.emitLog('error', { message: `TCP error: ${err.message}` });
        this.emit('error', err);
        if (!this.connected) {
          reject(err);
        }
      });

      this.socket.on('close', () => {
        this.connected = false;
        this.parser.reset();
        this.spinBuffer = Buffer.alloc(0);
        this.rejectAllPending('Connection closed');
        this.emitLog('info', { message: 'TCP disconnected' });
        this.emit('disconnected');
      });
    });
  }

  disconnect() {
    if (this.socket) {
      this.socket.destroy();
      this.socket = null;
    }
    this.connected = false;
    this.parser.reset();
    this.spinBuffer = Buffer.alloc(0);
    this.rejectAllPending('Disconnected by user');
  }

  private handleData(data: Buffer) {
    this.emitLog('info', {
      message: `TCP rx ${data.length} bytes: ${bufferToHex(data)}`,
    });

    if (this.protocol === 'spindisplay') {
      this.handleSpinData(data);
      return;
    }

    const packets = this.parser.feed(data);

    if (packets.length === 0 && data.length > 0) {
      // Fallback: if the data has valid framing (starts 7e, ends 7f), strip it manually
      if (data[0] === 0x7e && data[data.length - 1] === 0x7f && data.length > 6) {
        const commandId = data[5];
        const payload = Buffer.from(data.subarray(6, data.length - 1));
        const raw = Buffer.from(data);

        this.emitLog('info', {
          message: `Fallback parse: stripped framing, commandId=0x${commandId.toString(16)}, payload ${payload.length} bytes`,
        });

        const parsed = parseResponse(commandId, payload, raw);

        this.emitLog('received', {
          commandId: parsed.commandId,
          payloadText: parsed.payloadText,
          payloadHex: parsed.payloadHex,
          packetHex: parsed.packetHex,
          parsed: parsed.parsed,
        });

        this.emit('packet', parsed);
        this.emit('lastResponse', new Date());

        const pending = this.pendingRequests.get(commandId);
        if (pending) {
          clearTimeout(pending.timer);
          this.pendingRequests.delete(commandId);
          pending.resolve(parsed);
        }
      } else {
        this.emitLog('error', {
          message: `Parser extracted 0 packets from ${data.length} bytes – check endianness or packet format`,
        });
      }
    }

    for (const pkt of packets) {
      const parsed = parseResponse(pkt.commandId, pkt.payload, pkt.raw);

      this.emitLog('received', {
        commandId: pkt.commandId,
        payloadText: parsed.payloadText,
        payloadHex: parsed.payloadHex,
        packetHex: parsed.packetHex,
        parsed: parsed.parsed,
      });

      this.emit('packet', parsed);
      this.emit('lastResponse', new Date());

      // Resolve pending request if any matches this reply
      const pending = this.pendingRequests.get(pkt.commandId);
      if (pending) {
        clearTimeout(pending.timer);
        this.pendingRequests.delete(pkt.commandId);
        pending.resolve(parsed);
      }
    }
  }

  private handleSpinData(data: Buffer) {
    this.spinBuffer = Buffer.concat([this.spinBuffer, data]);
    const { packets, remaining } = extractSpinPackets(this.spinBuffer);
    this.spinBuffer = remaining;

    if (packets.length === 0) {
      this.emitLog('info', {
        message: 'No complete SpinDisplay packet found yet (waiting for more data)',
      });
      return;
    }

    for (const pkt of packets) {
      const parsed = parseResponse(pkt.commandId, pkt.payload, pkt.raw);
      parsed.parsed = {
        ...(parsed.parsed ?? {}),
        protocol: 'spindisplay',
        checksumValid: pkt.checksumValid,
        checksum: pkt.checksum,
      };

      this.emitLog('received', {
        commandId: pkt.commandId,
        payloadText: parsed.payloadText,
        payloadHex: parsed.payloadHex,
        packetHex: parsed.packetHex,
        parsed: parsed.parsed,
      });

      this.emit('packet', parsed);
      this.emit('lastResponse', new Date());

      const pending = this.pendingRequests.get(pkt.commandId);
      if (pending) {
        clearTimeout(pending.timer);
        this.pendingRequests.delete(pkt.commandId);
        pending.resolve(parsed);
      }
    }
  }

  private sendRaw(buf: Buffer, commandId: number, payloadText: string): void {
    if (!this.socket || !this.connected) {
      throw new Error('Not connected');
    }

    this.emitLog('sent', {
      commandId,
      payloadText,
      payloadHex: bufferToHex(buf.subarray(6, buf.length - 1)),
      packetHex: bufferToHex(buf),
    });

    this.socket.write(buf);
  }

  private sendAndWait(buf: Buffer, commandId: number, payloadText: string, expectedReplyId?: number, timeout = 10000): Promise<ParsedPacket> {
    this.sendRaw(buf, commandId, payloadText);

    const replyId = expectedReplyId ?? COMMAND_REPLY_MAP[commandId] ?? commandId;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRequests.delete(replyId);
        reject(new Error(`Timeout waiting for reply to command 0x${commandId.toString(16)}`));
      }, timeout);

      this.pendingRequests.set(replyId, { resolve, reject, timer });
    });
  }

  private sendSpinCommand(
    buf: Buffer,
    commandId: number,
    payloadText: string,
    expectedReplyId?: number,
    timeout = 800
  ): Promise<ParsedPacket> {
    this.sendRaw(buf, commandId, payloadText);
    const replyId = expectedReplyId ?? commandId;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRequests.delete(replyId);
        resolve({
          commandId,
          payloadText: '',
          payloadHex: '',
          packetHex: bufferToHex(buf),
          raw: Buffer.alloc(0),
          parsed: {
            protocol: 'spindisplay',
            sent: true,
            note: 'No response observed; command sent as fire-and-forget',
          },
        });
      }, timeout);

      this.pendingRequests.set(replyId, { resolve, reject, timer });
    });
  }

  // ─── Command methods ───

  async getDeviceInfo(): Promise<ParsedPacket> {
    if (this.protocol === 'spindisplay') {
      throw new Error('SpinDisplay does not expose getDeviceInfo over this TCP command set. Use UDP discovery instead.');
    }
    const buf = this.commands.getDeviceInfo();
    return this.sendAndWait(buf, 0x01, '');
  }

  async setPower(on: boolean): Promise<ParsedPacket> {
    const buf = this.commands.setPower(on);
    if (this.protocol === 'spindisplay') {
      const cmd = on ? 0x01 : 0x02;
      return this.sendSpinCommand(buf, cmd, on ? 'PowerOn' : 'PowerOff');
    }
    return this.sendAndWait(buf, 0x0d, `Power=${on ? 1 : 0}`);
  }

  async setBrightness(value: number): Promise<ParsedPacket> {
    const buf = this.commands.setBrightness(value);
    if (this.protocol === 'spindisplay') {
      const clamped = Math.max(1, Math.min(100, Math.round(value)));
      return this.sendSpinCommand(buf, 0x0f, `Brightness=${clamped}`);
    }
    return this.sendAndWait(buf, 0x0f, `Luminance=${value}`);
  }

  async setAngle(value: number): Promise<ParsedPacket> {
    if (this.protocol === 'spindisplay') {
      return this.spinCalibrateAngle(value);
    }
    const buf = this.commands.setAngle(value);
    return this.sendAndWait(buf, 0x11, `Angle=${value}`);
  }

  async setPlaybackMode(mode: 0 | 1, classId: number = 0): Promise<ParsedPacket> {
    const buf = this.commands.setPlaybackMode(mode, classId);
    return this.sendAndWait(buf, 0x17, `PlayMode=${mode}&Class=${classId}`);
  }

  async setBluetoothVolume(value: number): Promise<ParsedPacket> {
    const buf = this.commands.setBluetoothVolume(value);
    return this.sendAndWait(buf, 0x1f, `volume=${value}`);
  }

  async prepareUpload(displayImageId: string): Promise<ParsedPacket> {
    const buf = this.commands.prepareUpload(displayImageId);
    return this.sendAndWait(buf, 0x03, `DisplayImageId=${displayImageId}`);
  }

  async markUploadComplete(): Promise<ParsedPacket> {
    const buf = this.commands.markUploadComplete();
    return this.sendAndWait(buf, 0x05, '');
  }

  async connectWifi(ssid: string, password: string, encryption: number): Promise<ParsedPacket> {
    const buf = this.commands.connectWifi(ssid, password, encryption);
    // Mask password in logs
    return this.sendAndWait(buf, 0x64, `ssid=${ssid}&pass=***&encry=${encryption}`);
  }

  async clearSdCard(): Promise<ParsedPacket> {
    const buf = this.commands.clearSdCard();
    return this.sendAndWait(buf, 0x6d, '');
  }

  async bindDevice(advertisersCode: string, deviceName: string, domain?: string): Promise<ParsedPacket> {
    const buf = this.commands.bindDevice(advertisersCode, deviceName, domain);
    return this.sendAndWait(buf, 0x09, `AdvertisersCode=${advertisersCode}&DeviceName=${deviceName}`);
  }

  async stopRouter(): Promise<ParsedPacket> {
    const buf = this.commands.stopRouter();
    return this.sendAndWait(buf, 0x0b, '');
  }

  async getBrightness(): Promise<ParsedPacket> {
    if (this.protocol === 'spindisplay') {
      throw new Error('SpinDisplay brightness query is not available on this command profile');
    }
    const buf = this.commands.getBrightness();
    return this.sendAndWait(buf, 0x0f, '');
  }

  async saveBrightness(): Promise<ParsedPacket> {
    if (this.protocol === 'spindisplay') {
      throw new Error('SpinDisplay does not support saveBrightness in this profile');
    }
    const buf = this.commands.saveBrightness();
    return this.sendAndWait(buf, 0x0f, 'save');
  }

  async getAngle(): Promise<ParsedPacket> {
    if (this.protocol === 'spindisplay') {
      throw new Error('SpinDisplay angle query is not available on this command profile');
    }
    const buf = this.commands.getAngle();
    return this.sendAndWait(buf, 0x11, '');
  }

  async saveAngle(): Promise<ParsedPacket> {
    if (this.protocol === 'spindisplay') {
      throw new Error('SpinDisplay does not support saveAngle in this profile');
    }
    const buf = this.commands.saveAngle();
    return this.sendAndWait(buf, 0x11, 'save');
  }

  async getPlaybackMode(): Promise<ParsedPacket> {
    const buf = this.commands.getPlaybackMode();
    return this.sendAndWait(buf, 0x17, '');
  }

  async savePlaybackMode(): Promise<ParsedPacket> {
    const buf = this.commands.savePlaybackMode();
    return this.sendAndWait(buf, 0x17, 'save');
  }

  async getPlaylist(): Promise<ParsedPacket> {
    const buf = this.commands.getPlaylist();
    return this.sendAndWait(buf, 0x1d, '');
  }

  async setPlaylist(files: string[]): Promise<ParsedPacket> {
    const buf = this.commands.setPlaylist(files);
    return this.sendAndWait(buf, 0x1d, files.join('&'));
  }

  async setPlayingFile(filename: string): Promise<ParsedPacket> {
    const buf = this.commands.setPlayingFile(filename);
    return this.sendAndWait(buf, 0x1b, `playing=${filename}`);
  }

  async getPlayingFile(): Promise<ParsedPacket> {
    const buf = this.commands.getPlayingFile();
    return this.sendAndWait(buf, 0x1b, '');
  }

  async getBluetoothVolume(): Promise<ParsedPacket> {
    const buf = this.commands.getBluetoothVolume();
    return this.sendAndWait(buf, 0x1f, '');
  }

  async saveBluetoothVolume(): Promise<ParsedPacket> {
    const buf = this.commands.saveBluetoothVolume();
    return this.sendAndWait(buf, 0x1f, 'save');
  }

  async clearWifi(): Promise<ParsedPacket> {
    const buf = this.commands.clearWifi();
    return this.sendAndWait(buf, 0x6b, '');
  }

  async requestFirmwareUpdate(version: string): Promise<ParsedPacket> {
    const buf = this.commands.requestFirmwareUpdate(version);
    return this.sendAndWait(buf, 0x6f, `Version=${version}`);
  }

  async startFirmwareUpdate(): Promise<ParsedPacket> {
    const buf = this.commands.startFirmwareUpdate();
    return this.sendAndWait(buf, 0x71, '');
  }

  async setWifiApName(name: string): Promise<ParsedPacket> {
    const buf = this.commands.setWifiApName(name);
    return this.sendAndWait(buf, 0x73, `wifiname=${name}`);
  }

  async setWifiPassword(password: string): Promise<ParsedPacket> {
    const buf = this.commands.setWifiPassword(password);
    return this.sendAndWait(buf, 0x75, 'wifipass=***');
  }

  async sendRawCommand(commandId: number, payload: string): Promise<ParsedPacket> {
    const buf = this.commands.raw(commandId, payload);
    if (this.protocol === 'spindisplay') {
      return this.sendSpinCommand(buf, commandId, payload);
    }
    return this.sendAndWait(buf, commandId, payload);
  }

  /**
   * Send pre-built hex bytes directly to the TCP socket (no framing added).
   * Extracts the command ID from byte[5] for reply matching.
   */
  async sendRawHex(hex: string): Promise<ParsedPacket> {
    const clean = hex.replace(/\s+/g, '');
    if (!/^[0-9a-fA-F]*$/.test(clean) || clean.length === 0 || clean.length % 2 !== 0) {
      throw new Error('Invalid hex string');
    }
    const buf = Buffer.from(clean, 'hex');
    const commandId = this.protocol === 'spindisplay'
      ? (buf.length > 1 ? buf[1] : 0)
      : (buf.length > 5 ? buf[5] : 0);
    const payloadText = `(raw hex: ${hex.trim()})`;

    this.emitLog('sent', {
      commandId,
      payloadText,
      payloadHex: bufferToHex(buf),
      packetHex: bufferToHex(buf),
    });

    if (!this.socket || !this.connected) {
      throw new Error('Not connected');
    }
    this.socket.write(buf);

    if (this.protocol === 'spindisplay') {
      return this.sendSpinCommand(buf, commandId, payloadText);
    }

    const replyId = COMMAND_REPLY_MAP[commandId] ?? commandId;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRequests.delete(replyId);
        reject(new Error(`Timeout waiting for reply to raw hex packet (command 0x${commandId.toString(16)})`));
      }, 10000);

      this.pendingRequests.set(replyId, { resolve, reject, timer });
    });
  }

  async spinStopPlayback(): Promise<ParsedPacket> {
    const buf = this.commands.spinStopPlayback();
    return this.sendSpinCommand(buf, 0x03, 'StopPlayback');
  }

  async spinNextFile(): Promise<ParsedPacket> {
    const buf = this.commands.spinNextFile();
    return this.sendSpinCommand(buf, 0x05, 'NextFile');
  }

  async spinToggleLoop(): Promise<ParsedPacket> {
    const buf = this.commands.spinToggleLoop();
    return this.sendSpinCommand(buf, 0x06, 'ToggleLoop');
  }

  async spinSetRotationSpeed(rpm: number): Promise<ParsedPacket> {
    const buf = this.commands.spinSetRotationSpeed(rpm);
    const clamped = Math.max(0, Math.min(255, Math.round(rpm)));
    return this.sendSpinCommand(buf, 0x10, `RotationSpeed=${clamped}`);
  }

  async spinCalibrateAngle(offset: number): Promise<ParsedPacket> {
    const buf = this.commands.spinCalibrateAngle(offset);
    const clamped = Math.max(-128, Math.min(127, Math.round(offset)));
    return this.sendSpinCommand(buf, 0x12, `CalibrateAngle=${clamped}`);
  }

  private rejectAllPending(reason: string) {
    for (const [id, pending] of this.pendingRequests) {
      clearTimeout(pending.timer);
      pending.reject(new Error(reason));
    }
    this.pendingRequests.clear();
  }

  private emitLog(direction: 'sent' | 'received' | 'info' | 'error', data: Partial<LogEntry>) {
    const entry = createLogEntry(direction, data);
    this.emit('log', entry);
  }
}
