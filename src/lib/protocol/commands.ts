import { CommandId, DeviceProtocol, Endianness } from '../../types';
import { buildPacket, buildSpinPacket } from './packet';

/**
 * High-level command builder functions.
 * Each returns a Buffer ready to send on the TCP socket.
 */
export class CommandBuilder {
  constructor(private endianness: Endianness = 'BE', private protocol: DeviceProtocol = 'orbyt') {}

  setEndianness(e: Endianness) {
    this.endianness = e;
  }

  setProtocol(protocol: DeviceProtocol) {
    this.protocol = protocol;
  }

  getDeviceInfo(): Buffer {
    return buildPacket(CommandId.GetDeviceInfo, '', this.endianness);
  }

  prepareUpload(displayImageId: string): Buffer {
    return buildPacket(CommandId.PrepareUpload, `DisplayImageId=${displayImageId}`, this.endianness);
  }

  markUploadComplete(): Buffer {
    return buildPacket(CommandId.UploadComplete, '', this.endianness);
  }

  bindDevice(advertisersCode: string, deviceName: string, domain?: string): Buffer {
    let data = `AdvertisersCode=${advertisersCode}&DeviceName=${deviceName}`;
    if (domain) {
      data += `&Domain=${domain}`;
    }
    return buildPacket(CommandId.BindDevice, data, this.endianness);
  }

  stopRouter(): Buffer {
    return buildPacket(CommandId.StopRouter, '', this.endianness);
  }

  setPower(on: boolean): Buffer {
    if (this.protocol === 'spindisplay') {
      return buildSpinPacket(on ? 0x01 : 0x02);
    }
    return buildPacket(CommandId.PowerControl, `Power=${on ? 1 : 0}`, this.endianness);
  }

  setBrightness(value: number): Buffer {
    if (this.protocol === 'spindisplay') {
      const clamped = Math.max(1, Math.min(100, Math.round(value)));
      return buildSpinPacket(0x0f, Buffer.from([clamped]));
    }
    const clamped = Math.max(0, Math.min(255, Math.round(value)));
    return buildPacket(CommandId.Brightness, `Luminance=${clamped}`, this.endianness);
  }

  getBrightness(): Buffer {
    return buildPacket(CommandId.Brightness, '', this.endianness);
  }

  saveBrightness(): Buffer {
    return buildPacket(CommandId.Brightness, 'save', this.endianness);
  }

  setAngle(value: number): Buffer {
    const clamped = Math.max(0, Math.min(360, Math.round(value)));
    return buildPacket(CommandId.Angle, `Angle=${clamped}`, this.endianness);
  }

  getAngle(): Buffer {
    return buildPacket(CommandId.Angle, '', this.endianness);
  }

  saveAngle(): Buffer {
    return buildPacket(CommandId.Angle, 'save', this.endianness);
  }

  setPlaybackMode(mode: 0 | 1, classId: number = 0): Buffer {
    return buildPacket(CommandId.PlaybackMode, `PlayMode=${mode}&Class=${classId}`, this.endianness);
  }

  getPlaybackMode(): Buffer {
    return buildPacket(CommandId.PlaybackMode, '', this.endianness);
  }

  savePlaybackMode(): Buffer {
    return buildPacket(CommandId.PlaybackMode, 'save', this.endianness);
  }

  getPlaylist(): Buffer {
    return buildPacket(CommandId.PlaylistGetSet, '', this.endianness);
  }

  setPlaylist(files: string[]): Buffer {
    return buildPacket(CommandId.PlaylistGetSet, files.join('&'), this.endianness);
  }

  setPlayingFile(filename: string): Buffer {
    return buildPacket(CommandId.PlayingFile, `playing=${filename}`, this.endianness);
  }

  getPlayingFile(): Buffer {
    return buildPacket(CommandId.PlayingFile, '', this.endianness);
  }

  setBluetoothVolume(value: number): Buffer {
    const clamped = Math.max(0, Math.min(100, Math.round(value)));
    return buildPacket(CommandId.BluetoothVolume, `volume=${clamped}`, this.endianness);
  }

  getBluetoothVolume(): Buffer {
    return buildPacket(CommandId.BluetoothVolume, '', this.endianness);
  }

  saveBluetoothVolume(): Buffer {
    return buildPacket(CommandId.BluetoothVolume, 'save', this.endianness);
  }

  connectWifi(ssid: string, password: string, encryption: number): Buffer {
    return buildPacket(CommandId.ConnectWifi, `ssid=${ssid}&pass=${password}&encry=${encryption}`, this.endianness);
  }

  clearWifi(): Buffer {
    return buildPacket(CommandId.ClearWifi, '', this.endianness);
  }

  clearSdCard(): Buffer {
    return buildPacket(CommandId.ClearSdCard, '', this.endianness);
  }

  requestFirmwareUpdate(version: string): Buffer {
    return buildPacket(CommandId.FirmwareRequest, `Version=${version}`, this.endianness);
  }

  startFirmwareUpdate(): Buffer {
    return buildPacket(CommandId.FirmwareStart, '', this.endianness);
  }

  setWifiApName(name: string): Buffer {
    return buildPacket(CommandId.SetWifiApName, `wifiname=${name}`, this.endianness);
  }

  setWifiPassword(password: string): Buffer {
    return buildPacket(CommandId.SetWifiPassword, `wifipass=${password}`, this.endianness);
  }

  /** Build an arbitrary command packet for the raw packet console */
  raw(commandId: number, payload: string): Buffer {
    if (this.protocol === 'spindisplay') {
      return buildSpinPacket(commandId, payload);
    }
    return buildPacket(commandId, payload, this.endianness);
  }

  spinStopPlayback(): Buffer {
    return buildSpinPacket(0x03);
  }

  spinNextFile(): Buffer {
    return buildSpinPacket(0x05);
  }

  spinToggleLoop(): Buffer {
    return buildSpinPacket(0x06);
  }

  spinSetRotationSpeed(rpm: number): Buffer {
    const clamped = Math.max(0, Math.min(255, Math.round(rpm)));
    return buildSpinPacket(0x10, Buffer.from([clamped]));
  }

  spinCalibrateAngle(offset: number): Buffer {
    const clamped = Math.max(-128, Math.min(127, Math.round(offset)));
    const encoded = clamped < 0 ? 256 + clamped : clamped;
    return buildSpinPacket(0x12, Buffer.from([encoded]));
  }
}
