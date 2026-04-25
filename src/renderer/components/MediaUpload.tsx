import React, { useEffect, useMemo, useRef, useState } from 'react';
import { IPC, MODEL_PRESETS } from '../../types';
import { useIpc } from '../hooks/useIpc';

interface Settings {
  deviceIp: string;
  tcpPort: number;
  ftpPort: number;
  ftpUsername: string;
  ftpPassword: string;
  endianness: 'BE' | 'LE';
  connectionTimeout: number;
  ftpRemotePath: string;
  selectedModel: string;
  customResolution: { width: number; height: number } | null;
  saveWifiCredentials: boolean;
  recentFiles: string[];
}

interface Props {
  connected: boolean;
  settings: Settings;
  addToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

type UploadStep = 'idle' | 'prepare' | 'ftp' | 'complete' | 'done' | 'error';
type FileType = 'image' | 'video' | 'binary' | 'unknown';

interface FileInfo {
  filePath: string;
  valid: boolean;
  type: FileType;
  message: string;
  displayImageId: string;
  filename: string;
  size: number;
  previewSource?: string;
  resolution?: { width: number; height: number };
  durationSeconds?: number;
  frameRate?: number;
}

interface MediaDimensions {
  width: number;
  height: number;
}

interface CropState {
  enabled: boolean;
  zoom: number;
  offsetX: number;
  offsetY: number;
}

interface CropMetrics {
  baseWidth: number;
  baseHeight: number;
  maxOffsetX: number;
  maxOffsetY: number;
  offsetX: number;
  offsetY: number;
  cropRect: {
    left: number;
    top: number;
    width: number;
    height: number;
  };
}

interface PreparedUpload {
  localPath: string;
  filename: string;
}

const FIXED_FTP_DESTINATION = '/sd_card';
const CROP_FRAME_SIZE = 280;
const PREVIEW_CANVAS_SIZE = 320;
const PREVIEW_DISPLAY_IMAGE_ID = 'preview.jpg';
const PREVIEW_ENABLED_SECONDS = 999;
const PREVIEW_DISABLED_SECONDS = 0;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function getTargetResolution(settings: Settings) {
  if (settings.customResolution) return settings.customResolution;
  return MODEL_PRESETS.find(model => model.name === settings.selectedModel) || { width: 384, height: 384 };
}

function buildRescaledFilename(filename: string, width: number, height: number) {
  const dotIndex = filename.lastIndexOf('.');
  const basename = dotIndex >= 0 ? filename.slice(0, dotIndex) : filename;
  const extension = dotIndex >= 0 ? filename.slice(dotIndex) : '';
  return `${basename}_rescaled_${width}x${height}${extension}`;
}

function getFilePreviewUrl(filePath: string) {
  return `orbyt-file://local${encodeURI(filePath)}`;
}

function formatVideoTime(seconds: number): string {
  if (!isFinite(seconds)) return '0:00';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function formatFrameRate(frameRate: number): string {
  return Number.isInteger(frameRate) ? `${frameRate} fps` : `${frameRate.toFixed(2)} fps`;
}

function getFullCropRect(mediaDimensions: MediaDimensions | null) {
  if (!mediaDimensions) return null;
  return {
    left: 0,
    top: 0,
    width: mediaDimensions.width,
    height: mediaDimensions.height,
  };
}

export function MediaUpload({ connected, settings, addToast }: Props) {
  const ipc = useIpc();
  const imagePreviewRef = useRef<HTMLImageElement | null>(null);
  const videoPreviewRef = useRef<HTMLVideoElement | null>(null);
  const ledPreviewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [file, setFile] = useState<FileInfo | null>(null);
  const [displayImageId, setDisplayImageId] = useState('');
  const [uploadStep, setUploadStep] = useState<UploadStep>('idle');
  const [uploadPercent, setUploadPercent] = useState(0);
  const [processing, setProcessing] = useState(false);
  const [processingPercent, setProcessingPercent] = useState(0);
  const [cropState, setCropState] = useState<CropState>({ enabled: false, zoom: 1, offsetX: 0, offsetY: 0 });
  const [mediaDimensions, setMediaDimensions] = useState<MediaDimensions | null>(null);
  const [dragging, setDragging] = useState(false);
  const [fadeTimeMs, setFadeTimeMs] = useState(900);
  const [rotationSpeedRps, setRotationSpeedRps] = useState(0.8);
  const [mediaPanelsOpen, setMediaPanelsOpen] = useState(true);
  const [videoPaused, setVideoPaused] = useState(false);
  const [videoDuration, setVideoDuration] = useState(0);
  const [videoCurrentTime, setVideoCurrentTime] = useState(0);
  const [previewModeEnabled, setPreviewModeEnabled] = useState(false);
  const [previewSyncing, setPreviewSyncing] = useState(false);
  const dragState = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const previewSyncQueuedRef = useRef(false);

  const targetResolution = useMemo(() => getTargetResolution(settings), [settings]);
  const ledCount = Math.max(1, Math.floor(targetResolution.width / 2));
  const previewUrl = file ? getFilePreviewUrl(file.filePath) : '';
  const previewSource = file?.previewSource || previewUrl;
  const supportsCrop = file?.type === 'image' || file?.type === 'video';
  const shouldProcess = Boolean(file && supportsCrop && cropState.enabled);
  const processedFilename = useMemo(() => {
    if (!file) return '';
    return buildRescaledFilename(file.filename, targetResolution.width, targetResolution.height);
  }, [file, targetResolution.height, targetResolution.width]);
  const effectiveDisplayImageId = shouldProcess ? processedFilename : displayImageId;

  const cropMetrics = useMemo<CropMetrics | null>(() => {
    if (!supportsCrop || !cropState.enabled || !mediaDimensions) return null;

    const baseScale = Math.max(CROP_FRAME_SIZE / mediaDimensions.width, CROP_FRAME_SIZE / mediaDimensions.height);
    const baseWidth = mediaDimensions.width * baseScale;
    const baseHeight = mediaDimensions.height * baseScale;
    const scaledWidth = baseWidth * cropState.zoom;
    const scaledHeight = baseHeight * cropState.zoom;
    const maxOffsetX = Math.max(0, (scaledWidth - CROP_FRAME_SIZE) / 2);
    const maxOffsetY = Math.max(0, (scaledHeight - CROP_FRAME_SIZE) / 2);
    const offsetX = clamp(cropState.offsetX, -maxOffsetX, maxOffsetX);
    const offsetY = clamp(cropState.offsetY, -maxOffsetY, maxOffsetY);
    const pixelsPerSourcePixel = baseScale * cropState.zoom;
    const cropWidth = CROP_FRAME_SIZE / pixelsPerSourcePixel;
    const cropHeight = CROP_FRAME_SIZE / pixelsPerSourcePixel;
    const left = clamp((mediaDimensions.width - cropWidth) / 2 - offsetX / pixelsPerSourcePixel, 0, mediaDimensions.width - cropWidth);
    const top = clamp((mediaDimensions.height - cropHeight) / 2 - offsetY / pixelsPerSourcePixel, 0, mediaDimensions.height - cropHeight);

    return {
      baseWidth,
      baseHeight,
      maxOffsetX,
      maxOffsetY,
      offsetX,
      offsetY,
      cropRect: {
        left,
        top,
        width: cropWidth,
        height: cropHeight,
      },
    };
  }, [cropState.enabled, cropState.offsetX, cropState.offsetY, cropState.zoom, mediaDimensions, supportsCrop]);
  const activeCropRect = cropMetrics?.cropRect || getFullCropRect(mediaDimensions);

  useEffect(() => {
    if (!ipc) return;

    const unsubs: (() => void)[] = [];
    unsubs.push(ipc.on(IPC.UPLOAD_PROGRESS, (data: { step: string; percent: number }) => {
      setUploadStep(data.step as UploadStep);
      setUploadPercent(data.percent);
    }));
    unsubs.push(ipc.on(IPC.TRANSCODE_PROGRESS, (pct: number) => {
      setProcessingPercent(pct);
    }));

    return () => unsubs.forEach(unsub => unsub());
  }, [ipc]);

  useEffect(() => {
    if (!file) return;

    const enableCrop = file.type === 'image' || file.type === 'video';
    setCropState({ enabled: enableCrop, zoom: 1, offsetX: 0, offsetY: 0 });
    setMediaPanelsOpen(true);
    setMediaDimensions(file.type === 'image' ? file.resolution || null : null);
    setUploadStep('idle');
    setUploadPercent(0);
    setProcessing(false);
    setProcessingPercent(0);
    setVideoPaused(false);
    setVideoDuration(file.durationSeconds || 0);
    setVideoCurrentTime(0);
    setPreviewModeEnabled(false);
    setPreviewSyncing(false);
    previewSyncQueuedRef.current = false;
  }, [file]);

  useEffect(() => {
    if (file?.type !== 'video') return;

    const video = videoPreviewRef.current;
    if (!video) return;

    video.currentTime = 0;
    const playPromise = video.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        setVideoPaused(video.paused);
      });
    }
  }, [file?.filePath, file?.type, previewSource]);

  useEffect(() => {
    if (!cropMetrics) return;
    if (cropMetrics.offsetX === cropState.offsetX && cropMetrics.offsetY === cropState.offsetY) return;
    setCropState(prev => ({ ...prev, offsetX: cropMetrics.offsetX, offsetY: cropMetrics.offsetY }));
  }, [cropMetrics, cropState.offsetX, cropState.offsetY]);

  useEffect(() => {
    const canvas = ledPreviewCanvasRef.current;
    if (!canvas || !file || !mediaDimensions || !activeCropRect) return;

    const sourceElement = file.type === 'video' ? videoPreviewRef.current : imagePreviewRef.current;
    if (!sourceElement) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const processingCanvas = document.createElement('canvas');
    processingCanvas.width = targetResolution.width;
    processingCanvas.height = targetResolution.height;
    const processingCtx = processingCanvas.getContext('2d', { willReadFrequently: true });
    if (!processingCtx) return;

    const scale = PREVIEW_CANVAS_SIZE / targetResolution.width;
    const center = PREVIEW_CANVAS_SIZE / 2;
    let animationFrameId = 0;
    let lastTime = 0;
    let angle = 0;

    ctx.clearRect(0, 0, PREVIEW_CANVAS_SIZE, PREVIEW_CANVAS_SIZE);

    const render = (timestamp: number) => {
      const deltaMs = lastTime === 0 ? 16 : Math.min(60, timestamp - lastTime);
      lastTime = timestamp;
      const fadeAlpha = Math.min(1, deltaMs / fadeTimeMs);

      ctx.fillStyle = `rgba(4, 6, 12, ${fadeAlpha})`;
      ctx.fillRect(0, 0, PREVIEW_CANVAS_SIZE, PREVIEW_CANVAS_SIZE);

      processingCtx.clearRect(0, 0, targetResolution.width, targetResolution.height);
      processingCtx.drawImage(
        sourceElement,
        activeCropRect.left,
        activeCropRect.top,
        activeCropRect.width,
        activeCropRect.height,
        0,
        0,
        targetResolution.width,
        targetResolution.height,
      );

      const frame = processingCtx.getImageData(0, 0, targetResolution.width, targetResolution.height).data;
      const radians = angle;

      for (let ledIndex = 0; ledIndex < ledCount; ledIndex += 1) {
        const sampleRadius = ledIndex;
        const sampleX = Math.max(0, Math.min(targetResolution.width - 1, Math.round(targetResolution.width / 2 + sampleRadius * Math.cos(radians))));
        const sampleY = Math.max(0, Math.min(targetResolution.height - 1, Math.round(targetResolution.height / 2 + sampleRadius * Math.sin(radians))));
        const pixelIndex = (sampleY * targetResolution.width + sampleX) * 4;
        const red = frame[pixelIndex];
        const green = frame[pixelIndex + 1];
        const blue = frame[pixelIndex + 2];
        const alphaValue = frame[pixelIndex + 3] / 255;

        if (alphaValue <= 0) continue;

        const previewX = center + sampleRadius * scale * Math.cos(radians);
        const previewY = center + sampleRadius * scale * Math.sin(radians);
        const ledRadius = Math.max(1.2, scale * 0.65);

        ctx.beginPath();
        ctx.arc(previewX, previewY, ledRadius, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${red}, ${green}, ${blue}, ${alphaValue})`;
        ctx.shadowColor = `rgba(${red}, ${green}, ${blue}, 0.35)`;
        ctx.shadowBlur = ledRadius * 3;
        ctx.fill();
      }

      ctx.shadowBlur = 0;
      ctx.beginPath();
      ctx.moveTo(center, center);
      ctx.lineTo(center + (ledCount - 1) * scale * Math.cos(radians), center + (ledCount - 1) * scale * Math.sin(radians));
      ctx.strokeStyle = 'rgba(255,255,255,0.28)';
      ctx.lineWidth = 1;
      ctx.stroke();

      angle = (angle + (deltaMs / 1000) * Math.PI * 2 * rotationSpeedRps) % (Math.PI * 2);
      animationFrameId = window.requestAnimationFrame(render);
    };

    animationFrameId = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(animationFrameId);
  }, [activeCropRect, fadeTimeMs, file, ledCount, mediaDimensions, rotationSpeedRps, targetResolution.height, targetResolution.width]);

  const handlePickFile = async () => {
    if (!ipc) return;
    const result = await ipc.invoke(IPC.PICK_FILE);
    if (!result) return;
    setFile(result);
    setDisplayImageId(result.displayImageId);
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!cropMetrics || !cropState.enabled) return;
    dragState.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    setDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragState.current || dragState.current.pointerId !== event.pointerId || !cropMetrics) return;

    const dx = event.clientX - dragState.current.x;
    const dy = event.clientY - dragState.current.y;
    dragState.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };

    setCropState(prev => ({
      ...prev,
      offsetX: clamp(prev.offsetX + dx, -cropMetrics.maxOffsetX, cropMetrics.maxOffsetX),
      offsetY: clamp(prev.offsetY + dy, -cropMetrics.maxOffsetY, cropMetrics.maxOffsetY),
    }));
  };

  const handlePointerEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    if (dragState.current?.pointerId !== event.pointerId) return;
    dragState.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const prepareFileForUpload = async (): Promise<PreparedUpload | null> => {
    if (!ipc || !file) return null;

    if (!shouldProcess) {
      return {
        localPath: file.filePath,
        filename: effectiveDisplayImageId,
      };
    }

    if (!cropMetrics) {
      addToast('error', 'Crop data is not ready yet.');
      return null;
    }

    setProcessing(true);
    setProcessingPercent(file.type === 'video' ? 0 : 100);

    try {
      const res = await ipc.invoke(IPC.PROCESS_FILE, {
        inputPath: file.filePath,
        type: file.type,
        width: targetResolution.width,
        height: targetResolution.height,
        crop: cropMetrics.cropRect,
      });

      if (!res?.ok) {
        addToast('error', res?.message || 'Processing failed');
        return null;
      }

      addToast('success', res.message || 'Prepared upload media');
      return {
        localPath: res.outputPath,
        filename: res.filename || effectiveDisplayImageId,
      };
    } finally {
      setProcessing(false);
    }
  };

  const runPrepareUpload = async (filename: string) => {
    if (!ipc) return false;

    setUploadStep('prepare');
    const res = await ipc.invoke(IPC.SEND_COMMAND, 'prepareUpload', { displayImageId: filename });
    if (!res?.ok) {
      setUploadStep('error');
      addToast('error', `Prepare upload failed: ${res?.message || 'Unknown error'}`);
      return false;
    }

    addToast('success', 'Prepare upload sent');
    return true;
  };

  const runFtpUpload = async (prepared: PreparedUpload) => {
    if (!ipc) return false;

    setUploadStep('ftp');
    setUploadPercent(0);
    const res = await ipc.invoke(IPC.UPLOAD_START, {
      localPath: prepared.localPath,
      displayImageId: prepared.filename,
      remotePath: FIXED_FTP_DESTINATION,
      selectedModel: settings.selectedModel,
    });

    if (!res?.ok) {
      setUploadStep('error');
      addToast('error', res?.message || 'FTP upload failed');
      return false;
    }

    addToast('success', res.message || 'FTP upload completed');
    return true;
  };

  const runMarkComplete = async () => {
    if (!ipc) return false;

    setUploadStep('complete');
    const res = await ipc.invoke(IPC.SEND_COMMAND, 'markUploadComplete', {});
    if (!res?.ok) {
      setUploadStep('error');
      addToast('error', `Mark complete failed: ${res?.message || 'Unknown error'}`);
      return false;
    }

    setUploadStep('done');
    addToast('success', 'Mark complete sent');
    return true;
  };

  const handlePrepareUpload = async () => {
    await runPrepareUpload(effectiveDisplayImageId);
  };

  const handleUpload = async () => {
    const prepared = await prepareFileForUpload();
    if (!prepared) return;
    await runFtpUpload(prepared);
  };

  const handleQuickLoad = async () => {
    const prepared = await prepareFileForUpload();
    if (!prepared) return;
    if (!(await runPrepareUpload(prepared.filename))) return;
    if (!(await runFtpUpload(prepared))) return;
    await runMarkComplete();
  };

  const handleMarkComplete = async () => {
    await runMarkComplete();
  };

  const handleSetPlaying = async () => {
    if (!ipc) return;
    const res = await ipc.invoke(IPC.SEND_COMMAND, 'setPlayingFile', { filename: effectiveDisplayImageId });
    if (res?.ok) {
      addToast('success', `Set playing sent: ${effectiveDisplayImageId}`);
    } else {
      addToast('error', `Set playing failed: ${res?.message || 'Unknown error'}`);
    }
  };

  const uploadPreviewImage = async (options: { setPlayingSeconds?: number; silent?: boolean } = {}) => {
    if (!ipc || !file || !file.valid || !connected) {
      if (!options.silent) addToast('error', 'Connect to a device and choose a valid media file first.');
      return false;
    }

    if (!activeCropRect) {
      if (!options.silent) addToast('error', 'Preview crop data is not ready yet.');
      return false;
    }

    if (previewSyncing) {
      previewSyncQueuedRef.current = true;
      return false;
    }

    setPreviewSyncing(true);

    try {
      const processed = await ipc.invoke(IPC.PROCESS_PREVIEW, {
        inputPath: file.filePath,
        type: file.type,
        width: targetResolution.width,
        height: targetResolution.height,
        crop: activeCropRect,
        timeSeconds: videoCurrentTime,
      });

      if (!processed?.ok || !processed.outputPath) {
        if (!options.silent) addToast('error', processed?.message || 'Preview processing failed.');
        return false;
      }

      const prepared = await ipc.invoke(IPC.SEND_COMMAND, 'prepareUpload', { displayImageId: PREVIEW_DISPLAY_IMAGE_ID });
      if (!prepared?.ok) {
        if (!options.silent) addToast('error', `Preview prepare failed: ${prepared?.message || 'Unknown error'}`);
        return false;
      }

      const uploaded = await ipc.invoke(IPC.UPLOAD_START, {
        localPath: processed.outputPath,
        displayImageId: PREVIEW_DISPLAY_IMAGE_ID,
        remotePath: FIXED_FTP_DESTINATION,
        selectedModel: settings.selectedModel,
      });
      if (!uploaded?.ok) {
        if (!options.silent) addToast('error', uploaded?.message || 'Preview upload failed.');
        return false;
      }

      const completed = await ipc.invoke(IPC.SEND_COMMAND, 'markUploadComplete', {});
      if (!completed?.ok) {
        if (!options.silent) addToast('error', `Preview complete failed: ${completed?.message || 'Unknown error'}`);
        return false;
      }

      if (typeof options.setPlayingSeconds === 'number') {
        const setPlayingRes = await ipc.invoke(IPC.SEND_COMMAND, 'setPlayingFile', {
          filename: `${PREVIEW_DISPLAY_IMAGE_ID}?${options.setPlayingSeconds}`,
        });
        if (!setPlayingRes?.ok) {
          if (!options.silent) addToast('error', `Preview set-playing failed: ${setPlayingRes?.message || 'Unknown error'}`);
          return false;
        }
      }

      if (!options.silent) addToast('success', `Preview synced as ${PREVIEW_DISPLAY_IMAGE_ID}`);
      return true;
    } finally {
      setPreviewSyncing(false);

      if (previewSyncQueuedRef.current && previewModeEnabled && connected) {
        previewSyncQueuedRef.current = false;
        void uploadPreviewImage({ setPlayingSeconds: PREVIEW_ENABLED_SECONDS, silent: true });
      }
    }
  };

  const handleForcePreviewUpload = async () => {
    setPreviewModeEnabled(true);
    await uploadPreviewImage({ setPlayingSeconds: PREVIEW_ENABLED_SECONDS });
  };

  const handleDisablePreview = async () => {
    if (!ipc || !connected) {
      addToast('error', 'Device must be connected to disable preview mode.');
      return;
    }

    setPreviewModeEnabled(false);
    previewSyncQueuedRef.current = false;

    const res = await ipc.invoke(IPC.SEND_COMMAND, 'setPlayingFile', {
      filename: `${PREVIEW_DISPLAY_IMAGE_ID}?${PREVIEW_DISABLED_SECONDS}`,
    });

    if (res?.ok) {
      addToast('success', 'Preview disabled (set to 0 seconds).');
    } else {
      addToast('error', `Disable preview failed: ${res?.message || 'Unknown error'}`);
    }
  };

  useEffect(() => {
    if (!previewModeEnabled || !connected || !file || !file.valid || !supportsCrop || !activeCropRect) return;

    const timer = window.setTimeout(() => {
      void uploadPreviewImage({ setPlayingSeconds: PREVIEW_ENABLED_SECONDS, silent: true });
    }, 600);

    return () => window.clearTimeout(timer);
  }, [
    activeCropRect,
    connected,
    cropState.enabled,
    cropState.offsetX,
    cropState.offsetY,
    cropState.zoom,
    file,
    previewModeEnabled,
    supportsCrop,
    targetResolution.height,
    targetResolution.width,
  ]);

  const stepStatus = (target: Exclude<UploadStep, 'idle' | 'error' | 'done'>) => {
    if (uploadStep === 'error') return 'failed';

    const order: Array<Exclude<UploadStep, 'idle' | 'error' | 'done'>> = ['prepare', 'ftp', 'complete'];
    if (uploadStep === 'done') return 'done';
    if (uploadStep === 'ftp' && uploadPercent >= 100 && target === 'ftp') return 'done';

    const currentIndex = order.indexOf(uploadStep as Exclude<UploadStep, 'idle' | 'error' | 'done'>);
    const targetIndex = order.indexOf(target);

    if (currentIndex === -1) return 'pending';
    if (currentIndex > targetIndex) return 'done';
    if (currentIndex === targetIndex) return 'active';
    return 'pending';
  };

  const formatBytes = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <div className="panel">
      <div className="panel-header">Media Upload</div>
      <div className="panel-body media-upload-body">
        <div className="btn-group">
          <button className="btn btn-primary" onClick={handlePickFile}>
            Select File
          </button>
        </div>

        {file && (
          <div className="file-info">
            <div><strong>File:</strong> {file.filename}</div>
            <div><strong>Path:</strong> {file.filePath}</div>
            <div><strong>Type:</strong> {file.type} - {file.message}</div>
            <div><strong>Size:</strong> {formatBytes(file.size)}</div>
            {file.resolution && <div><strong>Source:</strong> {file.resolution.width} x {file.resolution.height}</div>}
            {file.type === 'video' && typeof file.frameRate === 'number' && <div><strong>Frame rate:</strong> {formatFrameRate(file.frameRate)}</div>}
            {file.type === 'video' && typeof file.durationSeconds === 'number' && <div><strong>Duration:</strong> {formatVideoTime(file.durationSeconds)}</div>}
            <div><strong>Target:</strong> {targetResolution.width} x {targetResolution.height}</div>
            {!file.valid && <div className="text-error mt-1">Upload blocked until you pick a supported media file.</div>}
          </div>
        )}

        {file && supportsCrop && (
          <>
          <div className="media-section-header mt-2">
            <div className="media-section-title-group">
              <strong>Preview Panels</strong>
              <span className="text-muted text-sm">Scale and Crop + Rotating LED Preview</span>
            </div>
            <button
              className="btn btn-secondary media-section-toggle"
              type="button"
              onClick={() => setMediaPanelsOpen(open => !open)}
            >
              {mediaPanelsOpen ? 'Minimise' : 'Expand'}
            </button>
          </div>

          {mediaPanelsOpen && (
          <div className="media-panels-row">
          <div className="media-crop-card">
            <div className="media-section-header">
              <div className="media-section-title-group">
                <strong>Scale and Crop</strong>
                <span className="text-muted text-sm">Adjust the visible area before upload.</span>
              </div>
            </div>

            <>
                <div className="media-crop-toolbar">
                  <label className="media-crop-toggle">
                    <input
                      type="checkbox"
                      checked={cropState.enabled}
                      onChange={event => setCropState(prev => ({
                        ...prev,
                        enabled: event.target.checked,
                        zoom: event.target.checked ? prev.zoom : 1,
                        offsetX: event.target.checked ? prev.offsetX : 0,
                        offsetY: event.target.checked ? prev.offsetY : 0,
                      }))}
                    />
                    <span>Scale and crop to {targetResolution.width} x {targetResolution.height}</span>
                  </label>
                  {cropState.enabled && (
                    <button
                      className="btn btn-secondary"
                      type="button"
                      onClick={() => setCropState(prev => ({ ...prev, zoom: 1, offsetX: 0, offsetY: 0 }))}
                    >
                      Recenter
                    </button>
                  )}
                </div>

                {cropState.enabled && (
                  <>
                <div
                  className="media-crop-stage"
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerEnd}
                  onPointerCancel={handlePointerEnd}
                  style={{ cursor: dragging ? 'grabbing' : 'grab' }}
                >
                  {file.type === 'image' ? (
                    <img
                      ref={imagePreviewRef}
                      className="media-crop-asset"
                      src={previewSource}
                      alt={file.filename}
                      draggable={false}
                      onLoad={event => {
                        const target = event.currentTarget;
                        setMediaDimensions({ width: target.naturalWidth, height: target.naturalHeight });
                      }}
                      style={cropMetrics ? {
                        width: cropMetrics.baseWidth,
                        height: cropMetrics.baseHeight,
                        transform: `translate(${cropMetrics.offsetX}px, ${cropMetrics.offsetY}px) scale(${cropState.zoom})`,
                      } : undefined}
                    />
                  ) : (
                    <video
                      ref={videoPreviewRef}
                      className="media-crop-asset"
                      src={previewSource}
                      muted
                      autoPlay
                      loop
                      preload="auto"
                      playsInline
                      onLoadedMetadata={event => {
                        const target = event.currentTarget;
                        setMediaDimensions({ width: target.videoWidth, height: target.videoHeight });
                        setVideoDuration(target.duration);
                        setVideoPaused(target.paused);
                      }}
                      onCanPlay={event => {
                        void event.currentTarget.play().catch(() => undefined);
                      }}
                      onPlay={() => setVideoPaused(false)}
                      onPause={() => setVideoPaused(true)}
                      onDurationChange={event => setVideoDuration(event.currentTarget.duration)}
                      onTimeUpdate={event => setVideoCurrentTime(event.currentTarget.currentTime)}
                      style={cropMetrics ? {
                        width: cropMetrics.baseWidth,
                        height: cropMetrics.baseHeight,
                        transform: `translate(${cropMetrics.offsetX}px, ${cropMetrics.offsetY}px) scale(${cropState.zoom})`,
                      } : undefined}
                    />
                  )}
                  <div className="media-crop-overlay" />
                </div>

                {file.type === 'video' && (
                  <div className="media-video-controls">
                    <button
                      className="btn btn-secondary media-video-play-btn"
                      type="button"
                      onClick={() => {
                        const v = videoPreviewRef.current;
                        if (!v) return;
                        videoPaused ? v.play() : v.pause();
                      }}
                    >
                      {videoPaused ? '▶' : '⏸'}
                    </button>
                    <input
                      type="range"
                      className="media-video-scrub"
                      min="0"
                      max={videoDuration || 0}
                      step="0.01"
                      value={videoCurrentTime}
                      onChange={event => {
                        const t = Number(event.target.value);
                        setVideoCurrentTime(t);
                        if (videoPreviewRef.current) videoPreviewRef.current.currentTime = t;
                      }}
                    />
                    <span className="media-video-time">
                      {formatVideoTime(videoCurrentTime)} / {formatVideoTime(videoDuration)}
                    </span>
                  </div>
                )}

                <div className="form-group mt-2">
                  <label>Zoom</label>
                  <div className="media-crop-zoom-row">
                    <input
                      type="range"
                      min="1"
                      max="4"
                      step="0.01"
                      value={cropState.zoom}
                      onChange={event => setCropState(prev => ({ ...prev, zoom: Number(event.target.value) }))}
                    />
                    <span className="slider-value">{cropState.zoom.toFixed(2)}x</span>
                  </div>
                </div>

                <div className="text-muted text-sm">
                  Drag the {file.type} inside the circular mask. The processed upload will be saved as {processedFilename} and sent to {FIXED_FTP_DESTINATION}.
                </div>
                  </>
                )}
              </>
          </div>
          <div className="media-led-preview-card">
            <div className="media-section-header">
              <div className="media-section-title-group">
                <strong>Rotating LED Preview</strong>
                <span className="text-muted text-sm">Simulates a {ledCount}-LED arm drawing the circular display.</span>
              </div>
            </div>
            <>
                <div className="media-led-preview-header">
                  <div className="media-led-preview-meta">
                    <span>{targetResolution.width} x {targetResolution.height}</span>
                    <span>{ledCount} LEDs</span>
                  </div>
                </div>
                {activeCropRect ? (
                  <div className="media-led-preview-shell">
                    <canvas
                      ref={ledPreviewCanvasRef}
                      className="media-led-preview-canvas"
                      width={PREVIEW_CANVAS_SIZE}
                      height={PREVIEW_CANVAS_SIZE}
                    />
                  </div>
                ) : (
                  <div className="text-muted text-sm">Loading media metadata for preview...</div>
                )}
                <div className="form-group mt-2">
                  <label>Fade Trail Time</label>
                  <div className="media-crop-zoom-row">
                    <input
                      type="range"
                      min="80"
                      max="3000"
                      step="10"
                      value={fadeTimeMs}
                      onChange={event => setFadeTimeMs(Number(event.target.value))}
                    />
                    <span className="slider-value">{fadeTimeMs}ms</span>
                  </div>
                </div>
                <div className="form-group mt-2">
                  <label>Arm Rotation Speed</label>
                  <div className="media-crop-zoom-row">
                    <input
                      type="range"
                      min="0.2"
                      max="99"
                      step="0.05"
                      value={rotationSpeedRps}
                      onChange={event => setRotationSpeedRps(Number(event.target.value))}
                    />
                    <span className="slider-value">{rotationSpeedRps.toFixed(2)}r/s</span>
                  </div>
                </div>
              </>
          </div>
          </div>
          )}
          </>
        )}

        <div className="form-group mt-2">
          <label>Display Image ID (filename on device)</label>
          <input
            value={effectiveDisplayImageId}
            onChange={event => setDisplayImageId(event.target.value)}
            placeholder="auto-generated or custom"
            disabled={shouldProcess}
          />
        </div>

        <div className="form-group mt-2">
          <label>FTP Destination</label>
          <input value={FIXED_FTP_DESTINATION} disabled readOnly />
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
          <button
            className="btn btn-secondary"
            disabled={!connected || !effectiveDisplayImageId || processing}
            onClick={handlePrepareUpload}
            title="Send Prepare Upload (TCP 0x03)"
          >
            Prepare Upload
          </button>
          <button
            className="btn btn-success"
            disabled={!file || !file.valid || !effectiveDisplayImageId || processing || uploadStep === 'ftp'}
            onClick={handleUpload}
          >
            {processing ? 'Processing...' : uploadStep === 'ftp' ? 'Uploading...' : 'Start Upload via FTP'}
          </button>
          <button
            className="btn btn-primary"
            disabled={!connected || !file || !file.valid || !effectiveDisplayImageId || processing || uploadStep === 'ftp'}
            onClick={handleQuickLoad}
          >
            Quick Load
          </button>
          <button
            className="btn btn-primary"
            disabled={!connected || !file || !file.valid || processing || previewSyncing}
            onClick={handleForcePreviewUpload}
            title="Upload preview.jpg, set it as playing for 999 seconds, and keep syncing while enabled"
          >
            {previewSyncing ? 'Syncing Preview...' : 'Force Preview'}
          </button>
          <button
            className="btn btn-secondary"
            disabled={!connected || previewSyncing}
            onClick={handleDisablePreview}
            title="Set preview.jpg to 0 seconds so it no longer appears in playback"
          >
            Turn Off Preview
          </button>
          <button
            className="btn btn-secondary"
            disabled={!connected || processing}
            onClick={handleMarkComplete}
            title="Send Mark Upload Complete (TCP 0x05)"
          >
            Mark Complete
          </button>
          <button
            className="btn btn-secondary"
            disabled={!connected || !effectiveDisplayImageId || processing}
            onClick={handleSetPlaying}
            title="Send Set Playing File (TCP 0x1B)"
          >
            Set Playing
          </button>
        </div>

        {file && file.valid && (
          <div style={{ marginTop: 8, padding: '6px 8px', background: 'var(--bg-secondary)', borderRadius: 4, fontSize: 11, color: 'var(--text-muted)' }}>
            FTP transfer uses Binary mode and always uploads to {FIXED_FTP_DESTINATION}.
            {previewModeEnabled ? ` Live preview is enabled: ${PREVIEW_DISPLAY_IMAGE_ID}?${PREVIEW_ENABLED_SECONDS}` : ''}
          </div>
        )}

        {processing && (
          <div className="upload-steps">
            <div className="upload-step">
              <span className="step-status active" />
              <span>Processing media</span>
              {file?.type === 'video' && <span className="text-muted text-sm">{processingPercent}%</span>}
            </div>
            {file?.type === 'video' && (
              <div className="progress-bar mt-1">
                <div className="progress-bar-fill" style={{ width: `${processingPercent}%` }} />
              </div>
            )}
          </div>
        )}

        {uploadStep !== 'idle' && (
          <div className="upload-steps">
            <div className="upload-step">
              <span className={`step-status ${stepStatus('prepare')}`} />
              <span>Prepare upload</span>
            </div>
            <div className="upload-step">
              <span className={`step-status ${stepStatus('ftp')}`} />
              <span>FTP upload</span>
              {uploadStep === 'ftp' && (
                <>
                  <span className="text-muted text-sm">{uploadPercent}%</span>
                  <div className="progress-bar" style={{ width: 100, marginLeft: 8 }}>
                    <div className="progress-bar-fill" style={{ width: `${uploadPercent}%` }} />
                  </div>
                </>
              )}
            </div>
            <div className="upload-step">
              <span className={`step-status ${stepStatus('complete')}`} />
              <span>Mark complete</span>
            </div>
            {uploadStep === 'done' && <div className="text-success mt-1">Upload flow complete.</div>}
            {uploadStep === 'error' && <div className="text-error mt-1">Upload flow failed. Check the toast and logs for details.</div>}
          </div>
        )}
      </div>
    </div>
  );
}