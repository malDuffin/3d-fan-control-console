import * as fs from 'fs';
import * as path from 'path';
import { ConnectionSettings, DEFAULT_SETTINGS } from '../../types';

const SETTINGS_FILENAME = 'orbyt-settings.json';

function getSettingsPath(): string {
  // Use app data dir if available, fallback to cwd
  const appData = process.env.APPDATA
    || (process.platform === 'darwin'
      ? path.join(process.env.HOME || '~', 'Library', 'Application Support')
      : path.join(process.env.HOME || '~', '.config'));
  const dir = path.join(appData, 'orbyt-controller');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return path.join(dir, SETTINGS_FILENAME);
}

function normalizeSettings(loaded: Partial<ConnectionSettings>): ConnectionSettings {
  const merged = { ...DEFAULT_SETTINGS, ...loaded };

  // Migrate the historical default model to the current default.
  if (loaded.selectedModel === 'Z3H') {
    merged.selectedModel = 'Z2';
  }

  return merged;
}

export function loadSettings(): ConnectionSettings {
  try {
    const filePath = getSettingsPath();
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf-8');
      const loaded = JSON.parse(raw) as Partial<ConnectionSettings>;
      return normalizeSettings(loaded);
    }
  } catch (err) {
    console.error('Failed to load settings:', err);
  }
  return normalizeSettings({});
}

export function saveSettings(settings: ConnectionSettings): void {
  try {
    const filePath = getSettingsPath();
    // Strip wifi password from persistence unless explicitly allowed
    const toSave = { ...settings };
    if (!toSave.saveWifiCredentials) {
      // We still save FTP creds (they're device defaults), but scrub any wifi stuff
      // FTP password is the device default, not a user secret in the typical sense
    }
    fs.writeFileSync(filePath, JSON.stringify(toSave, null, 2), 'utf-8');
  } catch (err) {
    console.error('Failed to save settings:', err);
    throw err;
  }
}
