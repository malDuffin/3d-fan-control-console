// ─── Protocol types ───

export type Endianness = 'BE' | 'LE';
export type DeviceProtocol = 'orbyt' | 'spindisplay';

export const PACKET_HEAD = 0x7e;
export const PACKET_TAIL = 0x7f;

export interface RawPacket {
  commandId: number;
  payload: Buffer;
  raw: Buffer;
}

export interface ParsedPacket {
  commandId: number;
  payloadText: string;
  payloadHex: string;
  packetHex: string;
  raw: Buffer;
  parsed?: Record<string, unknown>;
}

// ─── Command IDs ───

export enum CommandId {
  GetDeviceInfo       = 0x01,
  DeviceInfoReply     = 0x02,
  PrepareUpload       = 0x03,
  PrepareUploadReply  = 0x04,
  UploadComplete      = 0x05,
  UploadCompleteReply = 0x06,
  SyncDisplay         = 0x07, // reserved
  SyncDisplayReply    = 0x08, // reserved
  BindDevice          = 0x09,
  BindDeviceReply     = 0x0a,
  StopRouter          = 0x0b,
  StopRouterReply     = 0x0c,
  PowerControl        = 0x0d,
  PowerControlReply   = 0x0e,
  Brightness          = 0x0f,
  BrightnessReply     = 0x10,
  Angle               = 0x11,
  AngleReply          = 0x12,
  PlaybackMode        = 0x17, // decimal 23
  PlaybackModeReply   = 0x18, // decimal 24
  PlaylistGetSet      = 0x1d, // decimal 29
  PlaylistReply       = 0x1e, // decimal 30
  PlayingFile         = 0x1b, // decimal 27
  PlayingFileReply    = 0x1c, // decimal 28
  BluetoothVolume     = 0x1f, // decimal 31
  ConnectWifi         = 0x64, // decimal 100
  ConnectWifiReply    = 0x65, // decimal 101
  ClearWifi           = 0x6b, // decimal 107
  ClearWifiReply      = 0x6c, // decimal 108
  ClearSdCard         = 0x6d, // decimal 109
  ClearSdCardReply    = 0x6e, // decimal 110
  FirmwareRequest     = 0x6f, // decimal 111
  FirmwareRequestReply= 0x70, // decimal 112
  FirmwareStart       = 0x71, // decimal 113
  FirmwareStartReply  = 0x72, // decimal 114
  SetWifiApName       = 0x73, // decimal 115
  SetWifiApNameReply  = 0x74, // decimal 116
  SetWifiPassword     = 0x75, // decimal 117
  SetWifiPasswordReply= 0x76, // decimal 118
}

// Maps command IDs to their expected reply IDs where known
export const COMMAND_REPLY_MAP: Partial<Record<number, number>> = {
  [CommandId.GetDeviceInfo]:    CommandId.DeviceInfoReply,
  [CommandId.PrepareUpload]:    CommandId.PrepareUploadReply,
  [CommandId.UploadComplete]:   CommandId.UploadCompleteReply,
  [CommandId.BindDevice]:       CommandId.BindDeviceReply,
  [CommandId.StopRouter]:       CommandId.StopRouterReply,
  [CommandId.PowerControl]:     CommandId.PowerControlReply,
  [CommandId.Brightness]:       CommandId.BrightnessReply,
  [CommandId.Angle]:            CommandId.AngleReply,
  [CommandId.PlaybackMode]:     CommandId.PlaybackModeReply,  [CommandId.PlaylistGetSet]:    CommandId.PlaylistReply,  [CommandId.PlayingFile]:      CommandId.PlayingFileReply,
  [CommandId.ConnectWifi]:      CommandId.ConnectWifiReply,
  [CommandId.ClearWifi]:        CommandId.ClearWifiReply,
  [CommandId.ClearSdCard]:      CommandId.ClearSdCardReply,
  [CommandId.FirmwareRequest]:  CommandId.FirmwareRequestReply,
  [CommandId.FirmwareStart]:    CommandId.FirmwareStartReply,
  [CommandId.SetWifiApName]:    CommandId.SetWifiApNameReply,
  [CommandId.SetWifiPassword]:  CommandId.SetWifiPasswordReply,
};

// ─── Device Info ───

export interface DeviceInfo {
  DeviceId?: string;
  DisplayImageId?: string;
  Second?: number;
  StatusCode?: number;
  Version?: number;
  HardVersion?: number;
  DeviceMacAdd?: string;
  AdvertisersCode?: string;
  Power?: number;
  sdcard?: number;
  DeviceName?: string;
  raw?: string;
}

// ─── Model presets ───

export interface ModelPreset {
  name: string;
  width: number;
  height: number;
}

export const MODEL_PRESETS: ModelPreset[] = [
  { name: 'Z3',  width: 368, height: 368 },
  { name: 'Z6',  width: 304, height: 304 },
  { name: 'Z7',  width: 288, height: 288 },
  { name: 'Z3H', width: 480, height: 480 },
  { name: 'Z5H', width: 480, height: 480 },
  { name: 'Z8',  width: 480, height: 480 },
  { name: 'Z6H', width: 320, height: 320 },
  { name: 'Z7H', width: 288, height: 288 },
  { name: 'Z5S', width: 720, height: 720 },
  { name: 'Z2',  width: 384, height: 384 },
];

// ─── Connection settings ───

export interface ConnectionSettings {
  deviceProtocol: DeviceProtocol;
  deviceIp: string;
  tcpPort: number;
  ftpPort: number;
  ftpUsername: string;
  ftpPassword: string;
  endianness: Endianness;
  connectionTimeout: number;
  ftpRemotePath: string;
  selectedModel: string;
  customResolution: { width: number; height: number } | null;
  saveWifiCredentials: boolean;
  recentFiles: string[];
  wifiFavoriteSsids: string[];
  wifiDeviceIps: Record<string, string>;
  wifiRecentUsage: Record<string, string>;
}

export const DEFAULT_SETTINGS: ConnectionSettings = {
  deviceProtocol: 'orbyt',
  deviceIp: '192.168.10.123',
  tcpPort: 9910,
  ftpPort: 21,
  ftpUsername: 'molink',
  ftpPassword: 'molinkadmin',
  endianness: 'LE',
  connectionTimeout: 5000,
  ftpRemotePath: '/',
  selectedModel: 'Z2',
  customResolution: null,
  saveWifiCredentials: false,
  recentFiles: [],
  wifiFavoriteSsids: [],
  wifiDeviceIps: {},
  wifiRecentUsage: {},
};

// ─── Log entry ───

export type LogDirection = 'sent' | 'received' | 'info' | 'error';

export interface LogEntry {
  id: string;
  timestamp: Date;
  direction: LogDirection;
  commandId?: number;
  payloadText?: string;
  payloadHex?: string;
  packetHex?: string;
  message?: string;
  parsed?: Record<string, unknown>;
}

// ─── Connection state ───

export interface AppState {
  tcpConnected: boolean;
  ftpReachable: boolean;
  lastResponseTime: Date | null;
  deviceInfo: DeviceInfo | null;
  logs: LogEntry[];
  settings: ConnectionSettings;
  uploadProgress: number | null;
  isUploading: boolean;
  isTranscoding: boolean;
}

// ─── IPC channel names ───

export const IPC = {
  // Connection
  TCP_CONNECT:      'tcp:connect',
  TCP_DISCONNECT:   'tcp:disconnect',
  TCP_STATUS:       'tcp:status',
  FTP_TEST:         'ftp:test',
  FTP_STATUS:       'ftp:status',

  // Commands
  SEND_COMMAND:     'cmd:send',
  COMMAND_RESPONSE: 'cmd:response',

  // Upload
  UPLOAD_START:     'upload:start',
  UPLOAD_PROGRESS:  'upload:progress',
  UPLOAD_COMPLETE:  'upload:complete',
  UPLOAD_ERROR:     'upload:error',

  // Media
  PICK_FILE:        'media:pick-file',
  PROCESS_FILE:     'media:process-file',
  PROCESS_PREVIEW:  'media:process-preview',
  TRANSCODE:        'media:transcode',
  TRANSCODE_PROGRESS:'media:transcode-progress',

  // Settings
  SETTINGS_LOAD:    'settings:load',
  SETTINGS_SAVE:    'settings:save',
  SETTINGS_DATA:    'settings:data',

  // Scanner
  SCAN_START:       'scan:start',
  SCAN_RESULT:      'scan:result',
  SCAN_DONE:        'scan:done',
  WIFI_SCAN:        'wifi:scan',
  WIFI_CONNECT:     'wifi:connect',

  // Logs
  LOG_ENTRY:        'log:entry',
  LOG_EXPORT:       'log:export',

  // Raw packet send
  SEND_RAW:         'cmd:send-raw',
  SEND_RAW_HEX:     'cmd:send-raw-hex',

  // FTP file listing
  FTP_LIST:         'ftp:list',
  FTP_DOWNLOAD:     'ftp:download',
  FTP_DELETE:       'ftp:delete',
  FTP_DELETE_DIR:   'ftp:delete-dir',
  FTP_RENAME:       'ftp:rename',
  FTP_MKDIR:        'ftp:mkdir',
  FTP_UPLOAD_FILE:  'ftp:upload-file',

  // Image conversion
  CONVERT_IMAGE:    'convert:image',
  CONVERT_PICK:     'convert:pick',
  CONVERT_MODELS:   'convert:models',

  // UDP
  UDP_PROBE:        'udp:probe',
  UDP_PROBE_RESULT: 'udp:probe-result',
  UDP_SPIN_DISCOVER:'udp:spin-discover',
  UDP_SEND_RAW:     'udp:send-raw',
  UDP_LISTEN:       'udp:listen',
  UDP_LISTEN_STOP:  'udp:listen-stop',
  UDP_MESSAGE:      'udp:message',
} as const;

// ─── FTP types ───

export interface FtpUploadOptions {
  localPath: string;
  remotePath: string;
  filename: string;
}

// ─── Scanner types ───

export interface ScanResult {
  ip: string;
  port: number;
  open: boolean;
  deviceInfo?: DeviceInfo;
}
