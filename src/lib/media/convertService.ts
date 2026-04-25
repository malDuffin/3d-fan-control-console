import sharp = require('sharp');
import * as fs from 'fs';
import * as path from 'path';
import { MODEL_PRESETS } from '../../types';

export interface ConvertOptions {
  inputPath: string;
  outputPath?: string;
  model: string;
  ledCount?: number;
  steps?: number;
}

export interface ConvertResult {
  ok: boolean;
  outputPath?: string;
  message: string;
  resolution?: number;
  ledCount?: number;
  steps?: number;
  fileSize?: number;
}

/**
 * Get the resolution (diameter in pixels) for a given model.
 * The LED count is half the resolution (radius).
 */
function getModelParams(model: string): { resolution: number; ledCount: number; steps: number } {
  const preset = MODEL_PRESETS.find(m => m.name.toLowerCase() === model.toLowerCase());
  const resolution = preset ? preset.width : 384;
  const ledCount = Math.floor(resolution / 2);
  const steps = resolution;
  return { resolution, ledCount, steps };
}

/**
 * Convert an image to .bin format suitable for holographic fan devices.
 * Uses polar remapping: for each angular step and each radial LED,
 * samples the corresponding pixel from the source image.
 */
export async function convertImageToBin(options: ConvertOptions): Promise<ConvertResult> {
  const { inputPath } = options;

  if (!fs.existsSync(inputPath)) {
    return { ok: false, message: `File not found: ${inputPath}` };
  }

  const params = getModelParams(options.model);
  const resolution = params.resolution;
  const ledCount = options.ledCount ?? params.ledCount;
  const steps = options.steps ?? params.steps;

  const ext = path.extname(inputPath);
  const basename = path.basename(inputPath, ext);
  const outputPath = options.outputPath || path.join(
    path.dirname(inputPath),
    `${basename}_${options.model}.bin`
  );

  try {
    // Load and resize image to a square matching the resolution
    const { data, info } = await sharp(inputPath)
      .resize(resolution, resolution, { fit: 'cover' })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    // Header
    const header = Buffer.alloc(16);
    header.write('Z2-LED', 0);

    // Pixel data: 3 bytes per LED * ledCount * steps
    const pixelData = Buffer.alloc(steps * ledCount * 3);

    let offset = 0;
    const centerX = resolution / 2;
    const centerY = resolution / 2;

    for (let s = 0; s < steps; s++) {
      const theta = (s / steps) * 2 * Math.PI;

      for (let r = 0; r < ledCount; r++) {
        const x = Math.min(resolution - 1, Math.max(0, Math.floor(centerX + r * Math.cos(theta))));
        const y = Math.min(resolution - 1, Math.max(0, Math.floor(centerY + r * Math.sin(theta))));

        const pixelIndex = (y * resolution + x) * 4; // RGBA

        // BGR format
        pixelData[offset++] = data[pixelIndex + 2]; // Blue
        pixelData[offset++] = data[pixelIndex + 1]; // Green
        pixelData[offset++] = data[pixelIndex + 0]; // Red
      }
    }

    const finalBin = Buffer.concat([header, pixelData]);
    fs.writeFileSync(outputPath, finalBin);

    return {
      ok: true,
      outputPath,
      message: `Converted to ${path.basename(outputPath)}`,
      resolution,
      ledCount,
      steps,
      fileSize: finalBin.length,
    };
  } catch (err: any) {
    return { ok: false, message: `Conversion failed: ${err.message}` };
  }
}

/**
 * Return the list of supported models with their resolution / LED info.
 */
export function getModelConvertInfo(): Array<{ name: string; resolution: number; ledCount: number; steps: number }> {
  return MODEL_PRESETS.map(m => ({
    name: m.name,
    resolution: m.width,
    ledCount: Math.floor(m.width / 2),
    steps: m.width,
  }));
}
