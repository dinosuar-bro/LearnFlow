import { describe, expect, it } from 'vitest';
import {
  detectAudioFamily,
  familyForExtension,
  familyForMimeType,
  getAudioExtension,
  isAllowedAudioMimeType,
  sanitizeOriginalFilename,
} from '../file-type.js';

describe('音频文件类型识别', () => {
  it('识别 mp3 的 ID3 与 MPEG 帧同步', () => {
    expect(detectAudioFamily(Buffer.from('ID3\u0004\u0000\u0000\u0000\u0000\u0000\u0000'))).toBe('mp3');
    expect(detectAudioFamily(Buffer.from([0xff, 0xfb, 0x90, 0x00, 0x00, 0x00]))).toBe('mp3');
  });

  it('识别 m4a、wav、webm', () => {
    expect(detectAudioFamily(Buffer.from('\u0000\u0000\u0000\u0018ftypM4A \u0000\u0000\u0000\u0000'))).toBe(
      'mp4',
    );
    expect(detectAudioFamily(Buffer.from('RIFF\u0000\u0000\u0000\u0000WAVEfmt '))).toBe('wav');
    expect(detectAudioFamily(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x00]))).toBe('webm');
  });

  it('拒绝伪造文件头', () => {
    expect(detectAudioFamily(Buffer.from('MZ\u0090\u0000', 'binary'))).toBeNull();
    expect(detectAudioFamily(Buffer.alloc(0))).toBeNull();
  });

  it('扩展名、MIME 与容器族一致', () => {
    expect(getAudioExtension('lecture.MP3')).toBe('mp3');
    expect(getAudioExtension('lecture.exe')).toBeNull();
    expect(familyForExtension('m4a')).toBe('mp4');
    expect(familyForMimeType('audio/x-m4a')).toBe('mp4');
    expect(familyForMimeType('audio/webm')).toBe('webm');
    expect(isAllowedAudioMimeType('audio/mpeg')).toBe(true);
    expect(isAllowedAudioMimeType('application/octet-stream')).toBe(false);
  });

  it('清洗文件名中的路径和控制字符', () => {
    expect(sanitizeOriginalFilename('C:\\Users\\me\\课堂录音.mp3')).toBe('课堂录音.mp3');
    expect(sanitizeOriginalFilename('bad\u0000name.mp3')).toBe('badname.mp3');
  });
});