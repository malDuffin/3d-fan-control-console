import { PACKET_HEAD, PACKET_TAIL, Endianness } from '../../types';

export interface SpinRawPacket {
  commandId: number;
  payload: Buffer;
  raw: Buffer;
  checksum: number;
  checksumValid: boolean;
}

/**
 * Builds a framed binary packet:
 * [0x7E][4-byte length][1-byte commandId][payload bytes][0x7F]
 *
 * The 4-byte length encodes the length of the payload only (not including head, length field, commandId, or tail).
 */
export function buildPacket(commandId: number, payload: string | Buffer, endianness: Endianness = 'BE'): Buffer {
  const payloadBuf = typeof payload === 'string' ? Buffer.from(payload, 'utf-8') : payload;
  const packetLength = 1 + 4 + 1 + payloadBuf.length + 1; // head + length + cmdId + payload + tail
  const buf = Buffer.alloc(packetLength);

  let offset = 0;
  buf.writeUInt8(PACKET_HEAD, offset++);

  // 4-byte payload length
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

/**
 * Streaming packet parser that handles:
 * - partial packets across TCP chunks
 * - multiple packets in one chunk
 * - malformed packet rejection
 */
export class PacketParser {
  private buffer: Buffer = Buffer.alloc(0);
  private endianness: Endianness;

  constructor(endianness: Endianness = 'BE') {
    this.endianness = endianness;
  }

  setEndianness(e: Endianness) {
    this.endianness = e;
  }

  /**
   * Feed incoming TCP data. Returns all complete packets found.
   */
  feed(data: Buffer): Array<{ commandId: number; payload: Buffer; raw: Buffer }> {
    this.buffer = Buffer.concat([this.buffer, data]);
    const packets: Array<{ commandId: number; payload: Buffer; raw: Buffer }> = [];

    while (true) {
      // Find the next head byte
      const headIdx = this.buffer.indexOf(PACKET_HEAD);
      if (headIdx === -1) {
        this.buffer = Buffer.alloc(0);
        break;
      }

      // Discard bytes before the head
      if (headIdx > 0) {
        this.buffer = this.buffer.subarray(headIdx);
      }

      // Need at least: head(1) + length(4) + commandId(1) = 6 bytes to read header
      if (this.buffer.length < 6) break;

      const payloadLength = this.endianness === 'BE'
        ? this.buffer.readUInt32BE(1)
        : this.buffer.readUInt32LE(1);

      // Sanity check: reject absurdly large payloads (>64KB)
      if (payloadLength > 65536) {
        // Skip this head byte and try the next one
        this.buffer = this.buffer.subarray(1);
        continue;
      }

      // Total packet size: head(1) + length(4) + commandId(1) + payload + tail(1)
      const totalLength = 1 + 4 + 1 + payloadLength + 1;

      if (this.buffer.length < totalLength) break; // need more data

      const tail = this.buffer[totalLength - 1];
      if (tail !== PACKET_TAIL) {
        // Malformed: skip this head and search for the next one
        this.buffer = this.buffer.subarray(1);
        continue;
      }

      const commandId = this.buffer[5];
      const payload = Buffer.from(this.buffer.subarray(6, 6 + payloadLength));
      const raw = Buffer.from(this.buffer.subarray(0, totalLength));

      packets.push({ commandId, payload, raw });
      this.buffer = this.buffer.subarray(totalLength);
    }

    return packets;
  }

  reset() {
    this.buffer = Buffer.alloc(0);
  }
}

export function bufferToHex(buf: Buffer): string {
  return Array.from(buf).map(b => b.toString(16).padStart(2, '0')).join(' ');
}

function computeSpinChecksum(data: Buffer): number {
  let checksum = 0;
  for (const b of data) {
    checksum ^= b;
  }
  return checksum & 0xff;
}

/**
 * SpinDisplay packet format:
 * [0x5B][commandId][payloadLength][payload...][checksum]
 *
 * Checksum is XOR of all previous bytes.
 */
export function buildSpinPacket(commandId: number, payload: string | Buffer = Buffer.alloc(0)): Buffer {
  const payloadBuf = typeof payload === 'string' ? Buffer.from(payload, 'utf-8') : payload;
  if (payloadBuf.length > 255) {
    throw new Error('SpinDisplay payload length must be <= 255 bytes');
  }

  const totalLength = 1 + 1 + 1 + payloadBuf.length + 1;
  const buf = Buffer.alloc(totalLength);
  let offset = 0;
  buf.writeUInt8(0x5b, offset++);
  buf.writeUInt8(commandId & 0xff, offset++);
  buf.writeUInt8(payloadBuf.length, offset++);
  payloadBuf.copy(buf, offset);
  offset += payloadBuf.length;

  const checksum = computeSpinChecksum(buf.subarray(0, offset));
  buf.writeUInt8(checksum, offset);
  return buf;
}

/**
 * Extract complete SpinDisplay packets from a stream buffer.
 */
export function extractSpinPackets(buffer: Buffer): { packets: SpinRawPacket[]; remaining: Buffer } {
  let cursor = 0;
  const packets: SpinRawPacket[] = [];

  while (cursor < buffer.length) {
    const headIdx = buffer.indexOf(0x5b, cursor);
    if (headIdx === -1) {
      return { packets, remaining: Buffer.alloc(0) };
    }

    if (buffer.length - headIdx < 4) {
      return { packets, remaining: buffer.subarray(headIdx) };
    }

    const commandId = buffer[headIdx + 1];
    const payloadLength = buffer[headIdx + 2];
    const totalLength = 1 + 1 + 1 + payloadLength + 1;

    if (buffer.length - headIdx < totalLength) {
      return { packets, remaining: buffer.subarray(headIdx) };
    }

    const packet = Buffer.from(buffer.subarray(headIdx, headIdx + totalLength));
    const payload = Buffer.from(packet.subarray(3, 3 + payloadLength));
    const checksum = packet[totalLength - 1];
    const expectedChecksum = computeSpinChecksum(packet.subarray(0, totalLength - 1));

    packets.push({
      commandId,
      payload,
      raw: packet,
      checksum,
      checksumValid: checksum === expectedChecksum,
    });

    cursor = headIdx + totalLength;
  }

  return { packets, remaining: Buffer.alloc(0) };
}
