import * as dgram from 'dgram';
import { EventEmitter } from 'events';
import { PACKET_HEAD, PACKET_TAIL, Endianness } from '../../types';

export interface UdpMessage {
  id: number;
  timestamp: Date;
  direction: 'sent' | 'received';
  remoteAddress: string;
  remotePort: number;
  hex: string;
  text: string;
  size: number;
  parsed?: Record<string, unknown>;
}

export interface UdpProbeResult {
  name: string;
  port: number;
  sent: string;
  response: string | null;
  responded: boolean;
  elapsed: number;
  parsed?: Record<string, unknown>;
}

export interface SpinDiscoveryDevice {
  ip: string;
  port: number;
  mac?: string;
  deviceName?: string;
  firmware?: string;
  rawText: string;
  rawHex: string;
  parsed?: Record<string, unknown>;
}

function bufToHex(buf: Buffer): string {
  return Array.from(buf).map(b => b.toString(16).padStart(2, '0')).join(' ');
}

function tryParseKeyValue(text: string): Record<string, string> | null {
  const result: Record<string, string> = {};
  for (const delim of ['&', '\n', ';']) {
    const parts = text.split(delim);
    let matched = 0;
    for (const part of parts) {
      const eq = part.indexOf('=');
      if (eq > 0) {
        result[part.substring(0, eq).trim()] = part.substring(eq + 1).trim();
        matched++;
      }
    }
    if (matched >= 1) return result;
  }
  return null;
}

function tryParseFramedPacket(buf: Buffer, endianness: Endianness): Record<string, unknown> | null {
  if (buf.length < 7 || buf[0] !== PACKET_HEAD || buf[buf.length - 1] !== PACKET_TAIL) return null;
  const payloadLen = endianness === 'BE' ? buf.readUInt32BE(1) : buf.readUInt32LE(1);
  if (1 + 4 + 1 + payloadLen + 1 !== buf.length) return null;
  const commandId = buf[5];
  const payload = buf.subarray(6, 6 + payloadLen);
  const payloadText = payload.toString('utf-8');
  return {
    framed: true,
    commandId,
    commandIdHex: '0x' + commandId.toString(16).padStart(2, '0'),
    payloadText,
    payloadHex: bufToHex(payload),
    parsed: tryParseKeyValue(payloadText),
  };
}

function tryParseSpinPacket(buf: Buffer): Record<string, unknown> | null {
  if (buf.length < 4 || buf[0] !== 0x5b) return null;
  const payloadLen = buf[2];
  const expectedLength = 1 + 1 + 1 + payloadLen + 1;
  if (buf.length !== expectedLength) return null;

  let checksum = 0;
  for (let i = 0; i < buf.length - 1; i++) checksum ^= buf[i];
  const payload = buf.subarray(3, 3 + payloadLen);

  return {
    framed: true,
    protocol: 'spindisplay',
    commandId: buf[1],
    commandIdHex: '0x' + buf[1].toString(16).padStart(2, '0'),
    payloadText: payload.toString('utf-8'),
    payloadHex: bufToHex(payload),
    checksumValid: checksum === buf[buf.length - 1],
  };
}

function normalizeField(parsed: Record<string, unknown> | undefined, candidates: string[]): string | undefined {
  if (!parsed) return undefined;
  for (const key of candidates) {
    const val = parsed[key];
    if (val != null) {
      const s = String(val).trim();
      if (s.length > 0) return s;
    }
  }
  return undefined;
}

/**
 * Build a framed packet identical to the TCP protocol format for UDP probing.
 */
function buildUdpPacket(commandId: number, payload: string, endianness: Endianness): Buffer {
  const payloadBuf = Buffer.from(payload, 'utf-8');
  const totalLen = 1 + 4 + 1 + payloadBuf.length + 1;
  const buf = Buffer.alloc(totalLen);
  let offset = 0;
  buf.writeUInt8(PACKET_HEAD, offset++);
  if (endianness === 'BE') {
    buf.writeUInt32BE(payloadBuf.length, offset);
  } else {
    buf.writeUInt32LE(payloadBuf.length, offset);
  }
  offset += 4;
  buf.writeUInt8(commandId, offset++);
  payloadBuf.copy(buf, offset);
  offset += payloadBuf.length;
  buf.writeUInt8(PACKET_TAIL, offset);
  return buf;
}

export class UdpService extends EventEmitter {
  private socket: dgram.Socket | null = null;
  private messageId = 0;
  private endianness: Endianness;

  constructor(endianness: Endianness = 'LE') {
    super();
    this.endianness = endianness;
  }

  setEndianness(e: Endianness) {
    this.endianness = e;
  }

  /**
   * Send a raw UDP datagram and listen for a response with a timeout.
   */
  sendAndListen(
    host: string,
    port: number,
    data: Buffer,
    timeoutMs: number = 3000
  ): Promise<{ response: Buffer | null; from: { address: string; port: number } | null; elapsed: number }> {
    return new Promise((resolve) => {
      const sock = dgram.createSocket('udp4');
      const start = Date.now();
      let resolved = false;

      const timer = setTimeout(() => {
        if (!resolved) {
          resolved = true;
          sock.close();
          resolve({ response: null, from: null, elapsed: Date.now() - start });
        }
      }, timeoutMs);

      sock.on('message', (msg, rinfo) => {
        if (!resolved) {
          resolved = true;
          clearTimeout(timer);
          sock.close();
          resolve({ response: msg, from: { address: rinfo.address, port: rinfo.port }, elapsed: Date.now() - start });
        }
      });

      sock.on('error', () => {
        if (!resolved) {
          resolved = true;
          clearTimeout(timer);
          sock.close();
          resolve({ response: null, from: null, elapsed: Date.now() - start });
        }
      });

      sock.send(data, port, host, (err) => {
        if (err && !resolved) {
          resolved = true;
          clearTimeout(timer);
          sock.close();
          resolve({ response: null, from: null, elapsed: Date.now() - start });
        }
      });
    });
  }

  /**
   * Send raw hex data over UDP.
   */
  async sendRaw(host: string, port: number, hexData: string, timeoutMs: number): Promise<UdpMessage | null> {
    const cleanHex = hexData.replace(/[\s,]/g, '');
    const data = Buffer.from(cleanHex, 'hex');

    const { response, from, elapsed } = await this.sendAndListen(host, port, data, timeoutMs);

    const sentMsg: UdpMessage = {
      id: ++this.messageId,
      timestamp: new Date(),
      direction: 'sent',
      remoteAddress: host,
      remotePort: port,
      hex: bufToHex(data),
      text: data.toString('utf-8').replace(/[^\x20-\x7e]/g, '.'),
      size: data.length,
    };
    this.emit('message', sentMsg);

    if (response && from) {
      const parsed = tryParseFramedPacket(response, this.endianness)
        ?? tryParseSpinPacket(response)
        ?? tryParseKeyValue(response.toString('utf-8'))
        ?? undefined;
      const recvMsg: UdpMessage = {
        id: ++this.messageId,
        timestamp: new Date(),
        direction: 'received',
        remoteAddress: from.address,
        remotePort: from.port,
        hex: bufToHex(response),
        text: response.toString('utf-8').replace(/[^\x20-\x7e]/g, '.'),
        size: response.length,
        parsed: parsed as Record<string, unknown> | undefined,
      };
      this.emit('message', recvMsg);
      return recvMsg;
    }
    return null;
  }

  /**
   * Run a suite of predefined UDP probes against the device to discover
   * which commands/ports respond.
   */
  async probeDevice(
    host: string,
    endianness: Endianness,
    protocol: 'orbyt' | 'spindisplay',
    onResult: (result: UdpProbeResult) => void
  ): Promise<UdpProbeResult[]> {
    this.endianness = endianness;
    const results: UdpProbeResult[] = [];
    const timeoutMs = 2000;

    const probes: Array<{ name: string; port: number; data: Buffer; description: string }> = protocol === 'spindisplay'
      ? [
      {
        name: 'SpinDisplay discovery string on UDP 50001',
        port: 50001,
        data: Buffer.from('SEARCH_DEVICE', 'utf-8'),
        description: 'Discovery payload used by SpinControl apps',
      },
      {
        name: 'SpinDisplay discovery string + newline on UDP 50001',
        port: 50001,
        data: Buffer.from('SEARCH_DEVICE\n', 'utf-8'),
        description: 'Compatibility variant with line ending',
      },
      {
        name: 'SpinDisplay power-on probe (0x01) on UDP 50001',
        port: 50001,
        data: Buffer.from([0x5b, 0x01, 0x00, 0x5a]),
        description: 'Spin packet frame [0x5B, CMD, LEN, XOR]',
      },
      {
        name: 'SpinDisplay stop probe (0x03) on UDP 50001',
        port: 50001,
        data: Buffer.from([0x5b, 0x03, 0x00, 0x58]),
        description: 'Stop playback command frame',
      },
    ]
      : [
      // --- Sync Display (Command 0x07) on common ports ---
      {
        name: 'Sync Display (0x07) on TCP port 9910',
        port: 9910,
        data: buildUdpPacket(0x07, '', endianness),
        description: 'Reserved sync command on the standard TCP port',
      },
      {
        name: 'Sync Display (0x07) on port 8000',
        port: 8000,
        data: buildUdpPacket(0x07, '', endianness),
        description: 'Sync command on common alt port',
      },
      {
        name: 'Sync Display (0x07) on port 10000',
        port: 10000,
        data: buildUdpPacket(0x07, '', endianness),
        description: 'Sync command on common alt port',
      },

      // --- Device Info (0x01) over UDP ---
      {
        name: 'Device Info (0x01) via UDP on 9910',
        port: 9910,
        data: buildUdpPacket(0x01, '', endianness),
        description: 'GetDeviceInfo over UDP on primary port',
      },

      // --- Discovery / Heartbeat ---
      {
        name: 'Discovery heartbeat on port 9910',
        port: 9910,
        data: Buffer.from('DeviceId=?\n', 'utf-8'),
        description: 'Key-value discovery query',
      },
      {
        name: 'Discovery heartbeat on port 8000',
        port: 8000,
        data: Buffer.from('DeviceId=?\n', 'utf-8'),
        description: 'Key-value discovery query on alt port',
      },
      {
        name: 'Discovery heartbeat on port 10000',
        port: 10000,
        data: Buffer.from('DeviceId=?\n', 'utf-8'),
        description: 'Key-value discovery query on alt port',
      },

      // --- Live/Direct Mode magic bytes ---
      {
        name: 'Live Mode probe (0xA5) on port 9910',
        port: 9910,
        data: Buffer.from([0xa5, 0x00, 0x00, 0x00]),
        description: 'Direct mode magic byte 0xA5 - frame index 0, slice 0',
      },
      {
        name: 'Live Mode probe (0x5A) on port 9910',
        port: 9910,
        data: Buffer.from([0x5a, 0x00, 0x00, 0x00]),
        description: 'Direct mode magic byte 0x5A - frame index 0, slice 0',
      },
      {
        name: 'Live Mode probe (0xA5) on port 8000',
        port: 8000,
        data: Buffer.from([0xa5, 0x00, 0x00, 0x00]),
        description: 'Direct mode magic byte on alt port',
      },

      // --- Broadcast discovery (send to device IP, not broadcast for safety) ---
      {
        name: 'Broadcast-style discovery on port 9910',
        port: 9910,
        data: Buffer.from('DISCOVER\n', 'utf-8'),
        description: 'Simple ASCII discovery',
      },

      // --- Sync Display with payload (0x07) ---
      {
        name: 'Sync Display with timestamp (0x07) on 9910',
        port: 9910,
        data: buildUdpPacket(0x07, 'ServerDateTime=' + new Date().toISOString(), endianness),
        description: 'Sync command with ServerDateTime payload',
      },

      // --- Playlist command (0x1D) ---
      {
        name: 'Playlist Get (0x1D) via UDP on 9910',
        port: 9910,
        data: buildUdpPacket(0x1d, '', endianness),
        description: 'Playlist command over UDP',
      },
    ];

    for (const probe of probes) {
      const { response, from, elapsed } = await this.sendAndListen(host, probe.port, probe.data, timeoutMs);

      let parsed: Record<string, unknown> | undefined;
      let responseText: string | null = null;

      if (response) {
        responseText = bufToHex(response) + ' | ' + response.toString('utf-8').replace(/[^\x20-\x7e]/g, '.');
        parsed = (tryParseFramedPacket(response, endianness)
          ?? tryParseSpinPacket(response)
          ?? tryParseKeyValue(response.toString('utf-8'))
          ?? undefined) as Record<string, unknown> | undefined;
      }

      const result: UdpProbeResult = {
        name: probe.name,
        port: probe.port,
        sent: bufToHex(probe.data),
        response: responseText,
        responded: !!response,
        elapsed,
        parsed,
      };

      results.push(result);
      onResult(result);
    }

    return results;
  }

  /**
   * Listen for incoming UDP broadcasts/heartbeats on a given port.
   * Returns a cleanup function.
   */
  listenForBroadcasts(
    port: number,
    onMessage: (msg: UdpMessage) => void,
    durationMs: number = 10000
  ): { stop: () => void } {
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });

    sock.on('message', (data, rinfo) => {
      const parsed = (tryParseFramedPacket(data, this.endianness)
        ?? tryParseSpinPacket(data)
        ?? tryParseKeyValue(data.toString('utf-8'))
        ?? undefined) as Record<string, unknown> | undefined;
      const msg: UdpMessage = {
        id: ++this.messageId,
        timestamp: new Date(),
        direction: 'received',
        remoteAddress: rinfo.address,
        remotePort: rinfo.port,
        hex: bufToHex(data),
        text: data.toString('utf-8').replace(/[^\x20-\x7e]/g, '.'),
        size: data.length,
        parsed,
      };
      onMessage(msg);
    });

    sock.bind(port, () => {
      try {
        sock.setBroadcast(true);
      } catch {
        // not critical
      }
    });

    const timer = setTimeout(() => {
      try { sock.close(); } catch { /* ignore */ }
    }, durationMs);

    return {
      stop: () => {
        clearTimeout(timer);
        try { sock.close(); } catch { /* ignore */ }
      },
    };
  }

  async discoverSpinDisplays(timeoutMs: number = 2500): Promise<SpinDiscoveryDevice[]> {
    return new Promise((resolve) => {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      const devices = new Map<string, SpinDiscoveryDevice>();
      const discoverPayloads = [
        Buffer.from('SEARCH_DEVICE', 'utf-8'),
        Buffer.from('SEARCH_DEVICE\n', 'utf-8'),
      ];

      const finish = () => {
        try { sock.close(); } catch { /* ignore */ }
        resolve(Array.from(devices.values()));
      };

      const timer = setTimeout(finish, timeoutMs);

      sock.on('message', (msg, rinfo) => {
        const text = msg.toString('utf-8').replace(/[^\x20-\x7e]/g, '.');
        const parsed = (tryParseSpinPacket(msg)
          ?? tryParseKeyValue(msg.toString('utf-8'))
          ?? undefined) as Record<string, unknown> | undefined;

        const device: SpinDiscoveryDevice = {
          ip: rinfo.address,
          port: rinfo.port,
          mac: normalizeField(parsed, ['MAC', 'Mac', 'mac', 'DeviceMacAdd']),
          deviceName: normalizeField(parsed, ['DeviceName', 'Name', 'deviceName']),
          firmware: normalizeField(parsed, ['Firmware', 'Version', 'version']),
          rawText: text,
          rawHex: bufToHex(msg),
          parsed,
        };

        devices.set(`${rinfo.address}:${rinfo.port}`, device);
      });

      sock.on('error', () => {
        clearTimeout(timer);
        finish();
      });

      sock.bind(0, () => {
        try {
          sock.setBroadcast(true);
        } catch {
          // ignore
        }

        for (const payload of discoverPayloads) {
          sock.send(payload, 50001, '255.255.255.255');
        }
      });
    });
  }
}
