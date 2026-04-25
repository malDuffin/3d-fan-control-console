import React, { useState, useEffect } from 'react';
import { useIpc } from '../hooks/useIpc';

interface ModelInfo {
  name: string;
  resolution: number;
  ledCount: number;
  steps: number;
}

interface Props {
  settings: { selectedModel: string; [key: string]: any };
  addToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

export function ImageConverter({ settings, addToast }: Props) {
  const ipc = useIpc();
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [selectedModel, setSelectedModel] = useState(settings.selectedModel || 'Z2');
  const [inputFile, setInputFile] = useState<{ filePath: string; filename: string; size: number } | null>(null);
  const [converting, setConverting] = useState(false);
  const [result, setResult] = useState<{
    outputPath: string;
    resolution: number;
    ledCount: number;
    steps: number;
    fileSize: number;
  } | null>(null);

  useEffect(() => {
    if (!ipc) return;
    ipc.invoke('convert:models').then((m: ModelInfo[]) => {
      if (m) setModels(m);
    });
  }, [ipc]);

  const selectedInfo = models.find(m => m.name === selectedModel);

  const handlePickFile = async () => {
    if (!ipc) return;
    const file = await ipc.invoke('convert:pick');
    if (file) {
      setInputFile(file);
      setResult(null);
    }
  };

  const handleConvert = async () => {
    if (!ipc || !inputFile) return;
    setConverting(true);
    setResult(null);
    try {
      const res = await ipc.invoke('convert:image', {
        inputPath: inputFile.filePath,
        model: selectedModel,
      });
      if (res.ok) {
        setResult({
          outputPath: res.outputPath,
          resolution: res.resolution,
          ledCount: res.ledCount,
          steps: res.steps,
          fileSize: res.fileSize,
        });
        addToast('success', res.message);
      } else {
        addToast('error', res.message);
      }
    } catch (err: any) {
      addToast('error', `Conversion error: ${err.message}`);
    } finally {
      setConverting(false);
    }
  };

  const formatSize = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
      {/* Model Selection */}
      <div className="panel" style={{ flex: '1 1 300px' }}>
        <div className="panel-header">Device Model</div>
        <div className="panel-body">
          <p className="text-muted text-sm mb-2">
            Select the target device model. The LED count and resolution are derived from the model preset.
          </p>
          <div className="form-group">
            <label>Model</label>
            <select
              value={selectedModel}
              onChange={e => { setSelectedModel(e.target.value); setResult(null); }}
            >
              {models.map(m => (
                <option key={m.name} value={m.name}>{m.name}</option>
              ))}
            </select>
          </div>
          {selectedInfo && (
            <div style={{ marginTop: 8, fontSize: 12 }}>
              <div><strong>Resolution:</strong> {selectedInfo.resolution} × {selectedInfo.resolution} px</div>
              <div><strong>LED Count (radius):</strong> {selectedInfo.ledCount}</div>
              <div><strong>Steps (slices):</strong> {selectedInfo.steps}</div>
            </div>
          )}
        </div>
      </div>

      {/* Convert */}
      <div className="panel" style={{ flex: '2 1 400px' }}>
        <div className="panel-header">Convert Image to .bin</div>
        <div className="panel-body">
          <p className="text-muted text-sm mb-2">
            Select a source image (PNG, JPG, BMP, etc.). Sharp will resize it to the model resolution, then polar-remap it into .bin format for the holographic fan.
          </p>

          <button className="btn btn-secondary" onClick={handlePickFile}>
            Select Image...
          </button>

          {inputFile && (
            <div style={{ marginTop: 8, padding: '6px 8px', background: 'var(--bg-secondary)', borderRadius: 4, fontSize: 12 }}>
              <div><strong>File:</strong> {inputFile.filename}</div>
              <div className="text-muted">{formatSize(inputFile.size)}</div>
            </div>
          )}

          <button
            className="btn btn-primary mt-1"
            disabled={!inputFile || converting}
            onClick={handleConvert}
            style={{ marginTop: 8 }}
          >
            {converting ? 'Converting...' : `Convert for ${selectedModel}`}
          </button>

          {result && (
            <div style={{
              marginTop: 10,
              padding: '8px 10px',
              background: 'var(--bg-secondary)',
              borderRadius: 4,
              border: '1px solid var(--accent)',
              fontSize: 12,
            }}>
              <div style={{ fontWeight: 600, marginBottom: 4, color: 'var(--accent)' }}>Conversion Complete</div>
              <div><strong>Output:</strong> {result.outputPath}</div>
              <div><strong>Size:</strong> {formatSize(result.fileSize)}</div>
              <div><strong>Resolution:</strong> {result.resolution}px, {result.ledCount} LEDs × {result.steps} steps</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
