import * as ftp from 'basic-ftp';
import * as fs from 'fs';
import * as path from 'path';

export interface FtpConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  timeout: number;
}

export class FtpService {
  private config: FtpConfig;

  constructor(config: FtpConfig) {
    this.config = config;
  }

  updateConfig(config: Partial<FtpConfig>) {
    Object.assign(this.config, config);
  }

  async testConnection(): Promise<{ ok: boolean; message: string }> {
    const client = new ftp.Client();
    client.ftp.verbose = false;
    try {
      await client.access({
        host: this.config.host,
        port: this.config.port,
        user: this.config.user,
        password: this.config.password,
        secure: false,
      });
      const list = await client.list();
      return { ok: true, message: `Connected. ${list.length} items in root directory.` };
    } catch (err: any) {
      return { ok: false, message: err.message || String(err) };
    } finally {
      client.close();
    }
  }

  async listDirectory(remotePath: string = '/'): Promise<ftp.FileInfo[]> {
    const client = new ftp.Client();
    client.ftp.verbose = false;
    try {
      await client.access({
        host: this.config.host,
        port: this.config.port,
        user: this.config.user,
        password: this.config.password,
        secure: false,
      });
      return await client.list(remotePath);
    } finally {
      client.close();
    }
  }

  async upload(
    localPath: string,
    remotePath: string,
    filename: string,
    onProgress?: (bytes: number, total: number) => void
  ): Promise<{ ok: boolean; message: string }> {
    const client = new ftp.Client();
    client.ftp.verbose = false;
    try {
      await client.access({
        host: this.config.host,
        port: this.config.port,
        user: this.config.user,
        password: this.config.password,
        secure: false,
      });

      // Ensure binary mode (critical for .jpg and .bin files)
      // ASCII mode would corrupt binary data
      await client.sendIgnoringError('TYPE I');

      // Track progress
      const stat = fs.statSync(localPath);
      const totalSize = stat.size;
      client.trackProgress(info => {
        if (onProgress) {
          onProgress(info.bytes, totalSize);
        }
      });

      const remoteFilePath = remotePath.endsWith('/')
        ? `${remotePath}${filename}`
        : `${remotePath}/${filename}`;

      await client.uploadFrom(localPath, remoteFilePath);
      client.trackProgress(); // stop tracking

      return { ok: true, message: `Uploaded ${filename} (${totalSize} bytes)` };
    } catch (err: any) {
      return { ok: false, message: err.message || String(err) };
    } finally {
      client.close();
    }
  }

  private async withClient<T>(fn: (client: ftp.Client) => Promise<T>): Promise<T> {
    const client = new ftp.Client();
    client.ftp.verbose = false;
    try {
      await client.access({
        host: this.config.host,
        port: this.config.port,
        user: this.config.user,
        password: this.config.password,
        secure: false,
      });
      return await fn(client);
    } finally {
      client.close();
    }
  }

  async download(remotePath: string, localPath: string): Promise<{ ok: boolean; message: string }> {
    try {
      await this.withClient(async (client) => {
        await client.downloadTo(localPath, remotePath);
      });
      return { ok: true, message: `Downloaded to ${localPath}` };
    } catch (err: any) {
      return { ok: false, message: err.message || String(err) };
    }
  }

  async deleteFile(remotePath: string): Promise<{ ok: boolean; message: string }> {
    try {
      await this.withClient(async (client) => {
        await client.remove(remotePath);
      });
      return { ok: true, message: `Deleted ${remotePath}` };
    } catch (err: any) {
      return { ok: false, message: err.message || String(err) };
    }
  }

  async deleteDirectory(remotePath: string): Promise<{ ok: boolean; message: string }> {
    try {
      await this.withClient(async (client) => {
        await client.removeDir(remotePath);
      });
      return { ok: true, message: `Removed directory ${remotePath}` };
    } catch (err: any) {
      return { ok: false, message: err.message || String(err) };
    }
  }

  async rename(oldPath: string, newPath: string): Promise<{ ok: boolean; message: string }> {
    try {
      await this.withClient(async (client) => {
        await client.rename(oldPath, newPath);
      });
      return { ok: true, message: `Renamed ${oldPath} -> ${newPath}` };
    } catch (err: any) {
      return { ok: false, message: err.message || String(err) };
    }
  }

  async createDirectory(remotePath: string): Promise<{ ok: boolean; message: string }> {
    try {
      await this.withClient(async (client) => {
        await client.ensureDir(remotePath);
      });
      return { ok: true, message: `Created directory ${remotePath}` };
    } catch (err: any) {
      return { ok: false, message: err.message || String(err) };
    }
  }

  async getSize(remotePath: string): Promise<{ ok: boolean; size?: number; message: string }> {
    try {
      const size = await this.withClient(async (client) => {
        return await client.size(remotePath);
      });
      return { ok: true, size, message: `Size: ${size} bytes` };
    } catch (err: any) {
      return { ok: false, message: err.message || String(err) };
    }
  }
}
