import { execFile } from 'child_process';
import { existsSync } from 'fs';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);
const AIRPORT_BIN_CURRENT = '/System/Library/PrivateFrameworks/Apple80211.framework/Versions/Current/Resources/airport';
const AIRPORT_BIN_A = '/System/Library/PrivateFrameworks/Apple80211.framework/Versions/A/Resources/airport';

export interface WifiNetwork {
  ssid: string;
  security: string;
  rssi: number | null;
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

interface WifiInterfaceInfo {
  device: string;
}

async function getWifiInterfaceMac(): Promise<WifiInterfaceInfo> {
  const { stdout } = await execFileAsync('networksetup', ['-listallhardwareports']);
  const blocks = stdout.split(/\n\n+/);

  for (const block of blocks) {
    const hardware = block.match(/Hardware Port:\s*(.+)/i)?.[1]?.trim() || '';
    const device = block.match(/Device:\s*(.+)/i)?.[1]?.trim() || '';
    if (hardware.toLowerCase() === 'wi-fi' && device) {
      return { device };
    }
  }

  throw new Error('WiFi interface not found');
}

function parseAirportScan(stdout: string): WifiNetwork[] {
  const lines = stdout.split('\n').slice(1).filter(Boolean);
  const parsed: WifiNetwork[] = [];

  for (const line of lines) {
    const match = line.match(/^(.*)\s+([0-9a-f]{2}(?::[0-9a-f]{2}){5})\s+(-?\d+)\s+([^\s]+)\s+[YN]\s+[A-Z]{2}\s+(.+)$/i);
    if (!match) continue;

    const ssid = match[1].trim();
    const rssi = Number.parseInt(match[3], 10);
    const security = match[5].trim();

    if (!ssid) continue;
    parsed.push({
      ssid,
      security,
      rssi: Number.isNaN(rssi) ? null : rssi,
    });
  }

  parsed.sort((a, b) => (b.rssi ?? -999) - (a.rssi ?? -999));

  // Some access points expose duplicate SSIDs. Keep the strongest instance.
  const deduped = new Map<string, WifiNetwork>();
  for (const network of parsed) {
    const existing = deduped.get(network.ssid);
    if (!existing || (network.rssi ?? -999) > (existing.rssi ?? -999)) {
      deduped.set(network.ssid, network);
    }
  }
  return Array.from(deduped.values());
}

function parseSecurityMode(raw: unknown): string {
  if (typeof raw !== 'string') return 'unknown';
  return raw
    .replace(/^spairport_security_mode_/i, '')
    .replace(/_/g, ' ')
    .trim();
}

function parseSignalNoise(raw: unknown): number | null {
  if (typeof raw !== 'string') return null;
  const match = raw.match(/(-?\d+)\s*dBm/i);
  if (!match) return null;
  const value = Number.parseInt(match[1], 10);
  return Number.isNaN(value) ? null : value;
}

function parseSystemProfilerScan(rawJson: string): WifiNetwork[] {
  const data = JSON.parse(rawJson);
  const interfaces = data?.SPAirPortDataType?.[0]?.spairport_airport_interfaces;
  if (!Array.isArray(interfaces)) return [];

  const seen = new Map<string, WifiNetwork>();

  for (const iface of interfaces) {
    const networks = iface?.spairport_airport_other_local_wireless_networks;
    if (!Array.isArray(networks)) continue;

    for (const network of networks) {
      const ssid = typeof network?._name === 'string' ? network._name.trim() : '';
      if (!ssid) continue;

      const parsed: WifiNetwork = {
        ssid,
        security: parseSecurityMode(network?.spairport_security_mode),
        rssi: parseSignalNoise(network?.spairport_signal_noise),
      };

      const existing = seen.get(ssid);
      if (!existing || (parsed.rssi ?? -999) > (existing.rssi ?? -999)) {
        seen.set(ssid, parsed);
      }
    }
  }

  return Array.from(seen.values()).sort((a, b) => (b.rssi ?? -999) - (a.rssi ?? -999));
}

async function listPreferredWifiNetworks(): Promise<WifiNetwork[]> {
  const { device } = await getWifiInterfaceMac();
  const { stdout } = await execFileAsync('networksetup', ['-listpreferredwirelessnetworks', device]);
  const lines = stdout
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean);

  // First line is usually the header.
  const ssids = lines
    .slice(1)
    .map(line => line.replace(/^\*\s*/, '').trim())
    .filter(Boolean);

  return ssids.map(ssid => ({ ssid, security: 'saved', rssi: null }));
}

export async function listWifiNetworks(): Promise<WifiNetwork[]> {
  if (process.platform !== 'darwin') {
    throw new Error(`WiFi scan is only implemented for macOS (current: ${process.platform})`);
  }

  const airportPath = existsSync(AIRPORT_BIN_CURRENT)
    ? AIRPORT_BIN_CURRENT
    : existsSync(AIRPORT_BIN_A)
      ? AIRPORT_BIN_A
      : null;

  if (airportPath) {
    const { stdout } = await execFileAsync(airportPath, ['-s']);
    return parseAirportScan(stdout);
  }

  const { stdout } = await execFileAsync('system_profiler', ['SPAirPortDataType', '-json']);
  const scanned = parseSystemProfilerScan(stdout);
  const preferred = await listPreferredWifiNetworks();

  if (scanned.length === 0) {
    return preferred;
  }

  const merged = new Map<string, WifiNetwork>();
  for (const network of scanned) {
    merged.set(network.ssid, network);
  }
  for (const network of preferred) {
    if (!merged.has(network.ssid)) {
      merged.set(network.ssid, network);
    }
  }
  return Array.from(merged.values());
}

export async function getCurrentWifiNetwork(): Promise<string | null> {
  if (process.platform !== 'darwin') {
    return null;
  }

  const { device } = await getWifiInterfaceMac();
  const { stdout } = await execFileAsync('networksetup', ['-getairportnetwork', device]);
  const match = stdout.match(/Current Wi-Fi Network:\s*(.+)$/i);
  return match?.[1]?.trim() || null;
}

export async function connectToWifiNetwork(ssid: string, password?: string): Promise<void> {
  if (process.platform !== 'darwin') {
    throw new Error(`WiFi switching is only implemented for macOS (current: ${process.platform})`);
  }
  if (!ssid?.trim()) {
    throw new Error('SSID is required');
  }

  const { device } = await getWifiInterfaceMac();
  const args = ['-setairportnetwork', device, ssid.trim()];
  if (password && password.trim()) {
    args.push(password.trim());
  }

  const { stdout, stderr } = await execFileAsync('networksetup', args);
  const output = `${stdout || ''}\n${stderr || ''}`.trim();
  if (/failed to join network|couldn.?t be completed|error:/i.test(output)) {
    throw new Error(output.replace(/^Error:\s*/i, '').trim());
  }

  // macOS may take several seconds to transition while reassociating.
  for (let attempt = 0; attempt < 20; attempt++) {
    const current = await getCurrentWifiNetwork();
    if (current === ssid.trim()) {
      return;
    }
    await delay(750);
  }

  // Final settle checks before declaring failure.
  await delay(1500);
  const settledCurrent = await getCurrentWifiNetwork();
  if (settledCurrent === ssid.trim()) {
    return;
  }

  const current = await getCurrentWifiNetwork();
  throw new Error(current
    ? `macOS stayed on ${current} instead of switching to ${ssid.trim()}`
    : `macOS did not connect to ${ssid.trim()}`);
}