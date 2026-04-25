import * as path from 'path';
import * as fs from 'fs';
import { execFile, ChildProcess } from 'child_process';
import sharp from 'sharp';
import { MODEL_PRESETS } from '../../types';

const IMAGE_EXTENSIONS = ['.jpg', '.jpeg'];
const VIDEO_EXTENSIONS = ['.mp4'];
const BINARY_EXTENSIONS = ['.bin'];

export type MediaType = 'image' | 'video' | 'binary' | 'unknown';

export function detectMediaType(filePath: string): MediaType {
  const ext = path.extname(filePath).toLowerCase();
  if (IMAGE_EXTENSIONS.includes(ext)) return 'image';
  if (VIDEO_EXTENSIONS.includes(ext)) return 'video';
  if (BINARY_EXTENSIONS.includes(ext)) return 'binary';
  return 'unknown';
}

export function getModelResolution(modelName: string): { width: number; height: number } | null {
  const preset = MODEL_PRESETS.find(m => m.name.toLowerCase() === modelName.toLowerCase());
  return preset ? { width: preset.width, height: preset.height } : null;
}

export function checkFfmpegInstalled(): Promise<boolean> {
  return new Promise(resolve => {
    execFile('ffmpeg', ['-version'], (err) => {
      resolve(!err);
    });
  });
}

export interface TranscodeOptions {
  inputPath: string;
  outputPath?: string;
  width: number;
  height: number;
  bitrate?: string;
  framerate?: number;
}

export interface MediaCropRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ProcessMediaOptions {
  inputPath: string;
  outputPath?: string;
  width: number;
  height: number;
  crop?: MediaCropRect;
}

export interface ProcessMediaResult {
  ok: boolean;
  outputPath?: string;
  filename?: string;
  message: string;
  resolution?: { width: number; height: number };
}

export interface VideoMetadata {
  resolution?: { width: number; height: number };
  durationSeconds?: number;
  frameRate?: number;
}

function buildProcessedOutputPath(inputPath: string, width: number, height: number, outputPath?: string): string {
  if (outputPath) return outputPath;

  const ext = path.extname(inputPath);
  const basename = path.basename(inputPath, ext);
  return path.join(
    path.dirname(inputPath),
    `${basename}_rescaled_${width}x${height}${ext}`
  );
}

function sanitizeCropRect(crop: MediaCropRect | undefined, sourceWidth: number, sourceHeight: number): MediaCropRect {
  if (!crop) {
    return {
      left: 0,
      top: 0,
      width: sourceWidth,
      height: sourceHeight,
    };
  }

  const width = Math.min(sourceWidth, Math.max(1, Math.round(crop.width)));
  const height = Math.min(sourceHeight, Math.max(1, Math.round(crop.height)));
  const left = Math.min(sourceWidth - width, Math.max(0, Math.round(crop.left)));
  const top = Math.min(sourceHeight - height, Math.max(0, Math.round(crop.top)));

  return { left, top, width, height };
}

export async function processImageForUpload(options: ProcessMediaOptions): Promise<ProcessMediaResult> {
  const { inputPath, width, height } = options;

  if (!fs.existsSync(inputPath)) {
    return { ok: false, message: `File not found: ${inputPath}` };
  }

  const outputPath = buildProcessedOutputPath(inputPath, width, height, options.outputPath);

  try {
    const image = sharp(inputPath);
    const metadata = await image.metadata();
    if (!metadata.width || !metadata.height) {
      return { ok: false, message: 'Could not read image dimensions' };
    }

    const crop = sanitizeCropRect(options.crop, metadata.width, metadata.height);

    await image
      .extract(crop)
      .resize(width, height, { fit: 'fill' })
      .jpeg({ quality: 92 })
      .toFile(outputPath);

    return {
      ok: true,
      outputPath,
      filename: path.basename(outputPath),
      message: `Created ${path.basename(outputPath)}`,
      resolution: { width, height },
    };
  } catch (err: any) {
    return { ok: false, message: `Image processing failed: ${err.message}` };
  }
}

export async function processVideoForUpload(
  options: ProcessMediaOptions,
  onProgress?: (percent: number) => void
): Promise<ProcessMediaResult> {
  const { inputPath, width, height } = options;

  if (!fs.existsSync(inputPath)) {
    return { ok: false, message: `File not found: ${inputPath}` };
  }

  const outputPath = buildProcessedOutputPath(inputPath, width, height, options.outputPath);

  const crop = options.crop;
  const filters = crop
    ? `crop=${Math.round(crop.width)}:${Math.round(crop.height)}:${Math.round(crop.left)}:${Math.round(crop.top)},scale=${width}:${height}`
    : `scale=${width}:${height}`;

  return new Promise<ProcessMediaResult>((resolve) => {
    const args = [
      '-i', inputPath,
      '-vf', filters,
      '-pix_fmt', 'yuv420p',
      '-vcodec', 'libx264',
      '-profile:v', 'baseline',
      '-level', '3.1',
      '-movflags', '+faststart',
      '-y',
      outputPath,
    ];

    const childProcess = execFile('ffmpeg', args, (err) => {
      if (err) {
        resolve({ ok: false, message: `Video processing failed: ${err.message}` });
      } else {
        resolve({
          ok: true,
          outputPath,
          filename: path.basename(outputPath),
          message: `Created ${path.basename(outputPath)}`,
          resolution: { width, height },
        });
      }
    });

    if (!childProcess.stderr) return;

    let durationSeconds = 0;
    childProcess.stderr.on('data', (data: Buffer) => {
      const text = data.toString();
      const durMatch = text.match(/Duration:\s*(\d+):(\d+):(\d+)\.(\d+)/);
      if (durMatch) {
        durationSeconds = parseInt(durMatch[1]) * 3600 + parseInt(durMatch[2]) * 60 + parseInt(durMatch[3]);
      }

      const timeMatch = text.match(/time=(\d+):(\d+):(\d+)\.(\d+)/);
      if (timeMatch && durationSeconds > 0 && onProgress) {
        const currentSeconds = parseInt(timeMatch[1]) * 3600 + parseInt(timeMatch[2]) * 60 + parseInt(timeMatch[3]);
        onProgress(Math.min(99, Math.round((currentSeconds / durationSeconds) * 100)));
      }
    });
  });
}

export async function processPreviewImage(options: ProcessMediaOptions & { type: 'image' | 'video'; timeSeconds?: number }): Promise<ProcessMediaResult> {
  if (options.type === 'image') {
    return processImageForUpload(options);
  }

  const { inputPath, width, height } = options;

  if (!fs.existsSync(inputPath)) {
    return { ok: false, message: `File not found: ${inputPath}` };
  }

  const outputPath = options.outputPath || path.join(path.dirname(inputPath), `preview_${width}x${height}.jpg`);
  const crop = options.crop;
  const filters = crop
    ? `crop=${Math.round(crop.width)}:${Math.round(crop.height)}:${Math.round(crop.left)}:${Math.round(crop.top)},scale=${width}:${height}`
    : `scale=${width}:${height}`;

  return new Promise<ProcessMediaResult>((resolve) => {
    const args = [
      '-ss', String(Math.max(0, options.timeSeconds || 0)),
      '-i', inputPath,
      '-vf', filters,
      '-frames:v', '1',
      '-q:v', '2',
      '-y',
      outputPath,
    ];

    execFile('ffmpeg', args, (err) => {
      if (err) {
        resolve({ ok: false, message: `Preview image generation failed: ${err.message}` });
      } else {
        resolve({
          ok: true,
          outputPath,
          filename: path.basename(outputPath),
          message: `Created ${path.basename(outputPath)}`,
          resolution: { width, height },
        });
      }
    });
  });
}

export function transcodeVideo(
  options: TranscodeOptions,
  onProgress?: (percent: number) => void
): { promise: Promise<string>; cancel: () => void } {
  const {
    inputPath,
    width,
    height,
    bitrate = '128K',
    framerate = 25,
  } = options;

  const ext = path.extname(inputPath);
  const basename = path.basename(inputPath, ext);
  const outputPath = options.outputPath || path.join(
    path.dirname(inputPath),
    `${basename}_${width}x${height}${ext}`
  );

  let childProcess: ChildProcess | null = null;

  const promise = new Promise<string>((resolve, reject) => {
    const args = [
      '-i', inputPath,
      '-vf', `scale=${width}:${height}`,
      '-vcodec', 'libx264',
      '-profile:v', 'baseline',
      '-level', '3.1',
      '-b:v', bitrate,
      '-r', String(framerate),
      '-y', // overwrite output
      outputPath,
    ];

    childProcess = execFile('ffmpeg', args, (err) => {
      if (err) {
        reject(new Error(`ffmpeg failed: ${err.message}`));
      } else {
        resolve(outputPath);
      }
    });

    // Parse ffmpeg stderr for progress (very basic)
    if (childProcess.stderr) {
      let durationSeconds = 0;
      childProcess.stderr.on('data', (data: Buffer) => {
        const text = data.toString();
        // Try to find total duration
        const durMatch = text.match(/Duration:\s*(\d+):(\d+):(\d+)\.(\d+)/);
        if (durMatch) {
          durationSeconds = parseInt(durMatch[1]) * 3600 + parseInt(durMatch[2]) * 60 + parseInt(durMatch[3]);
        }
        // Try to find current time
        const timeMatch = text.match(/time=(\d+):(\d+):(\d+)\.(\d+)/);
        if (timeMatch && durationSeconds > 0 && onProgress) {
          const currentSeconds = parseInt(timeMatch[1]) * 3600 + parseInt(timeMatch[2]) * 60 + parseInt(timeMatch[3]);
          onProgress(Math.min(99, Math.round((currentSeconds / durationSeconds) * 100)));
        }
      });
    }
  });

  return {
    promise,
    cancel: () => {
      if (childProcess && !childProcess.killed) {
        childProcess.kill('SIGTERM');
      }
    },
  };
}

export function generateDisplayImageId(filePath: string): string {
  const ext = path.extname(filePath);
  const basename = path.basename(filePath, ext);
  // Use basename + timestamp to generate a unique-ish ID
  const ts = Date.now().toString(36);
  return `${basename}_${ts}${ext}`;
}

/**
 * Read the resolution from a .bin file header.
 * Returns null if the file doesn't have the expected header or is too small.
 */
export function getBinFileResolution(filePath: string): { width: number; height: number } | null {
  try {
    const stat = fs.statSync(filePath);
    if (stat.size < 16) return null;
    
    const buffer = Buffer.alloc(16);
    const fd = fs.openSync(filePath, 'r');
    fs.readSync(fd, buffer, 0, 16, 0);
    fs.closeSync(fd);
    
    const header = buffer.toString('ascii', 0, 6);
    if (!header.startsWith('Z2-LED')) return null;
    
    // Derive resolution from file size
    // Format: 16-byte header + (steps * ledCount * 3) bytes of pixel data
    // For square images: steps = resolution, ledCount = resolution/2
    // So: pixelData = resolution * (resolution/2) * 3 bytes
    const pixelDataSize = stat.size - 16;
    const resolution = Math.sqrt((pixelDataSize * 2) / 3);
    
    // Check if it's a valid square resolution
    if (Number.isInteger(resolution)) {
      return { width: resolution, height: resolution };
    }
    return null;
  } catch (err) {
    return null;
  }
}

export async function getImageFileResolution(filePath: string): Promise<{ width: number; height: number } | null> {
  try {
    const metadata = await sharp(filePath).metadata();
    if (!metadata.width || !metadata.height) {
      return null;
    }
    return { width: metadata.width, height: metadata.height };
  } catch (err) {
    return null;
  }
}

export async function getVideoFileMetadata(filePath: string): Promise<VideoMetadata | null> {
  return new Promise(resolve => {
    execFile(
      'ffprobe',
      [
        '-v', 'error',
        '-select_streams', 'v:0',
        '-show_entries', 'stream=width,height,avg_frame_rate,r_frame_rate:format=duration',
        '-of', 'json',
        filePath,
      ],
      (err, stdout) => {
        if (err) {
          resolve(null);
          return;
        }

        try {
          const parsed = JSON.parse(stdout) as {
            streams?: Array<{ width?: number; height?: number; avg_frame_rate?: string; r_frame_rate?: string }>;
            format?: { duration?: string };
          };
          const stream = parsed.streams?.[0];
          const resolution = stream?.width && stream?.height
            ? { width: stream.width, height: stream.height }
            : undefined;
          const rawFrameRate = stream?.avg_frame_rate || stream?.r_frame_rate;
          let frameRate: number | undefined;

          if (rawFrameRate && rawFrameRate !== '0/0') {
            const [numeratorText, denominatorText] = rawFrameRate.split('/');
            const numerator = Number(numeratorText);
            const denominator = Number(denominatorText || '1');
            if (Number.isFinite(numerator) && Number.isFinite(denominator) && denominator !== 0) {
              frameRate = numerator / denominator;
            }
          }

          const durationValue = parsed.format?.duration ? Number(parsed.format.duration) : undefined;
          const durationSeconds = durationValue !== undefined && Number.isFinite(durationValue)
            ? durationValue
            : undefined;

          resolve({ resolution, durationSeconds, frameRate });
        } catch {
          resolve(null);
        }
      }
    );
  });
}

export async function validateMediaFile(filePath: string): Promise<{ valid: boolean; type: MediaType; message: string; resolution?: { width: number; height: number }; durationSeconds?: number; frameRate?: number }> {
  if (!fs.existsSync(filePath)) {
    return { valid: false, type: 'unknown', message: 'File does not exist' };
  }
  const type = detectMediaType(filePath);
  if (type === 'unknown') {
    const ext = path.extname(filePath);
    return { valid: false, type, message: `Unsupported file type: ${ext}. Supported: JPG, MP4, BIN` };
  }
  
  // For .bin files, try to read resolution
  if (type === 'binary') {
    const resolution = getBinFileResolution(filePath);
    if (resolution) {
      return { 
        valid: true, 
        type, 
        message: `Valid binary file (${resolution.width}×${resolution.height})`,
        resolution 
      };
    } else {
      return { 
        valid: false, 
        type, 
        message: 'Invalid .bin file format or unrecognized resolution' 
      };
    }
  }

  if (type === 'image') {
    const resolution = await getImageFileResolution(filePath);
    if (resolution) {
      return {
        valid: true,
        type,
        message: `Valid image file (${resolution.width}×${resolution.height})`,
        resolution,
      };
    }
  }

  if (type === 'video') {
    const metadata = await getVideoFileMetadata(filePath);
    return {
      valid: true,
      type,
      message: metadata?.resolution
        ? `Valid video file (${metadata.resolution.width}×${metadata.resolution.height})`
        : 'Valid video file',
      resolution: metadata?.resolution,
      durationSeconds: metadata?.durationSeconds,
      frameRate: metadata?.frameRate,
    };
  }
  
  return { valid: true, type, message: `Valid ${type} file` };
}
