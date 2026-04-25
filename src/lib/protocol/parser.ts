import { DeviceInfo, ParsedPacket, CommandId } from '../../types';
import { bufferToHex } from './packet';

function parseSingleByteResult(payload: Buffer): Record<string, unknown> {
  // Device may send raw byte value (0x01) or ASCII character ('1'/0x31)
  if (payload.length === 1) {
    const byteVal = payload[0];
    return { success: byteVal === 1 || byteVal === 2 || byteVal === 0x31 || byteVal === 0x32, value: byteVal };
  }
  const text = payload.toString('utf-8').trim();
  return { success: text === '1' || text === '2', value: text };
}

function parseClearSdCardResult(payload: Buffer): Record<string, unknown> {
  const text = payload.toString('utf-8').trim();
  const code = parseInt(text, 10);
  return {
    success: code === 1,
    code,
    message: code === 1 ? 'SD card cleared' : code === 2 ? 'Device error' : code === 3 ? 'SD card not found' : `Unknown code: ${code}`,
  };
}

/**
 * Parse a raw reply packet into a structured ParsedPacket.
 * The parser is extensible per-command.
 */
export function parseResponse(commandId: number, payload: Buffer, raw: Buffer): ParsedPacket {
  const payloadText = payload.toString('utf-8');
  const payloadHex = bufferToHex(payload);
  const packetHex = bufferToHex(raw);

  const result: ParsedPacket = {
    commandId,
    payloadText,
    payloadHex,
    packetHex,
    raw,
  };

  // Attempt structured parsing for known reply types
  switch (commandId) {
    case CommandId.DeviceInfoReply:
      result.parsed = parseDeviceInfoPayload(payloadText, payload) as unknown as Record<string, unknown>;
      break;
    case CommandId.PrepareUploadReply:
    case CommandId.UploadCompleteReply:
    case CommandId.BindDeviceReply:
    case CommandId.StopRouterReply:
    case CommandId.ConnectWifiReply:
    case CommandId.ClearWifiReply:
    case CommandId.FirmwareRequestReply:
    case CommandId.FirmwareStartReply:
      result.parsed = parseSingleByteResult(payload);
      break;
    case CommandId.ClearSdCardReply:
      result.parsed = parseClearSdCardResult(payload);
      break;
    case CommandId.PowerControlReply:
    case CommandId.BrightnessReply:
    case CommandId.AngleReply:
    case CommandId.PlaybackModeReply:
      result.parsed = attemptKeyValueParse(payloadText) ?? undefined;
      break;
    case CommandId.PlayingFileReply:
    case CommandId.PlaylistReply: {
      const stripped = payloadText.startsWith('playback=') ? payloadText.slice('playback='.length) : payloadText;
      result.parsed = { files: stripped.split('&').filter((f: string) => f.length > 0) };
      break;
    }
    default:
      result.parsed = attemptKeyValueParse(payloadText) ?? undefined;
      break;
  }

  return result;
}

/**
 * Attempt to parse device info response (command 0x02).
 * The format is undocumented, so we try multiple strategies.
 */
function parseDeviceInfoPayload(text: string, raw: Buffer): DeviceInfo & { _strategies: Record<string, unknown> } {
  const info: DeviceInfo = { raw: text };
  const strategies: Record<string, unknown> = {};

  // Strategy 1: key=value pairs separated by commas or semicolons or newlines
  const kvResult = attemptKeyValueParse(text);
  if (kvResult && Object.keys(kvResult).length > 1) {
    strategies['keyValue'] = kvResult;
    Object.assign(info, mapKvToDeviceInfo(kvResult));
  }

  // Strategy 2: CSV-like (comma-separated values in a known order)
  const csvParts = text.split(',');
  if (csvParts.length >= 5) {
    strategies['csv'] = csvParts;
    // Attempt positional mapping based on doc field order
    info.DeviceId = info.DeviceId || csvParts[0]?.trim();
    info.DisplayImageId = info.DisplayImageId || csvParts[1]?.trim();
  }

  // Strategy 3: JSON (unlikely but check)
  try {
    const jsonParsed = JSON.parse(text);
    strategies['json'] = jsonParsed;
    if (typeof jsonParsed === 'object') {
      Object.assign(info, mapKvToDeviceInfo(jsonParsed));
    }
  } catch {
    // not JSON
  }

  // Strategy 4: raw hex patterns (look for MAC-like sequences, version numbers)
  strategies['hexDump'] = bufferToHex(raw);
  strategies['length'] = raw.length;
  strategies['printable'] = text.replace(/[^\x20-\x7e]/g, '.');

  return { ...info, _strategies: strategies };
}

function attemptKeyValueParse(text: string): Record<string, string> | null {
  const result: Record<string, string> = {};
  // Try different delimiters
  for (const lineDelim of ['\n', ';', '&']) {
    const parts = text.split(lineDelim);
    let matched = 0;
    for (const part of parts) {
      const eqIdx = part.indexOf('=');
      if (eqIdx > 0) {
        const key = part.substring(0, eqIdx).trim();
        const val = part.substring(eqIdx + 1).trim();
        if (key.length > 0 && key.length < 50) {
          result[key] = val;
          matched++;
        }
      }
    }
    if (matched >= 2) return result;
  }

  // Single key=value
  const eqIdx = text.indexOf('=');
  if (eqIdx > 0) {
    const key = text.substring(0, eqIdx).trim();
    const val = text.substring(eqIdx + 1).trim();
    if (key.length > 0 && key.length < 50) {
      return { [key]: val };
    }
  }

  return Object.keys(result).length > 0 ? result : null;
}

function mapKvToDeviceInfo(kv: Record<string, unknown>): Partial<DeviceInfo> {
  const info: Partial<DeviceInfo> = {};
  const get = (key: string) => kv[key] != null ? String(kv[key]) : undefined;
  const getInt = (key: string) => {
    const v = kv[key];
    if (v == null) return undefined;
    const n = parseInt(String(v), 10);
    return isNaN(n) ? undefined : n;
  };

  info.DeviceId = get('DeviceId');
  info.DisplayImageId = get('DisplayImageId');
  info.Second = getInt('Second');
  info.StatusCode = getInt('StatusCode');
  info.Version = getInt('Version');
  info.HardVersion = getInt('HardVersion');
  info.DeviceMacAdd = get('DeviceMacAdd');
  info.AdvertisersCode = get('AdvertisersCode');
  info.Power = getInt('Power');
  info.sdcard = getInt('sdcard');
  info.DeviceName = get('DeviceName');

  return info;
}
