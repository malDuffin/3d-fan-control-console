import * as net from 'net';
import { ScanResult } from '../../types';

const SCAN_TIMEOUT = 800; // ms per host

export function scanPort(ip: string, port: number, timeout: number = SCAN_TIMEOUT): Promise<boolean> {
  return new Promise(resolve => {
    const socket = new net.Socket();
    const timer = setTimeout(() => {
      socket.destroy();
      resolve(false);
    }, timeout);

    socket.connect(port, ip, () => {
      clearTimeout(timer);
      socket.destroy();
      resolve(true);
    });

    socket.on('error', () => {
      clearTimeout(timer);
      socket.destroy();
      resolve(false);
    });
  });
}

/**
 * Scan a subnet for devices with port 9910 open.
 * Yields results as they come in via callback.
 */
export async function scanSubnet(
  subnet: string, // e.g. "192.168.10"
  port: number,
  onResult: (result: ScanResult) => void,
  concurrency: number = 20
): Promise<void> {
  const ips: string[] = [];
  for (let i = 1; i <= 254; i++) {
    ips.push(`${subnet}.${i}`);
  }

  // Process in batches
  for (let i = 0; i < ips.length; i += concurrency) {
    const batch = ips.slice(i, i + concurrency);
    const results = await Promise.all(
      batch.map(async ip => {
        const open = await scanPort(ip, port);
        return { ip, port, open } as ScanResult;
      })
    );
    for (const result of results) {
      if (result.open) {
        onResult(result);
      }
    }
  }
}

/** Parse common subnets from a CIDR or just a prefix */
export function parseSubnet(input: string): string {
  // Accept "192.168.10" or "192.168.10.0/24" or "192.168.10.x"
  const parts = input.replace(/\.x$/i, '').replace(/\.0\/24$/, '').split('.');
  if (parts.length >= 3) {
    return parts.slice(0, 3).join('.');
  }
  return input;
}
