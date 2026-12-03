import { MAX_AUDIO_BYTES } from './audio-recorder.js';
const MEDIA_TYPES = ['audio/wav', 'audio/webm', 'audio/mpeg', 'audio/mp4', 'audio/ogg'];
export async function audioInput(blob: Blob) {
  const reportedType = blob.type.split(';')[0] ?? '';
  // macOS WebView 的文件选择器将 WAV 标为 audio/x-wav。
  const mediaType = reportedType === 'audio/x-wav' ? 'audio/wav' : reportedType;
  if (blob.size === 0 || blob.size > MAX_AUDIO_BYTES || !MEDIA_TYPES.includes(mediaType)) {
    throw new Error('VOICE_AUDIO_INVALID');
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    parts.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)));
  }
  return { audioBase64: btoa(parts.join('')), mediaType };
}
export function recordingError(error: string): string {
  if (error.includes('NotAllowedError') || error.includes('SecurityError')) {
    return '无法访问麦克风。请在系统或浏览器隐私设置中允许本应用使用麦克风，然后重试。';
  }
  if (error.includes('NotFoundError')) {
    return '没有找到麦克风。请连接录音设备，或选择音频文件。';
  }
  if (error.includes('NotReadableError')) {
    return '麦克风暂时不可用。请检查设备是否被其他应用占用，然后重试。';
  }
  if (error.includes('VOICE_AUDIO_TOO_LARGE')) {
    return '音频超过 16 MiB 上限。请缩短录音后重试。';
  }
  if (error.includes('VOICE_AUDIO_EMPTY')) {
    return '未获得有效音频。请检查麦克风后重新录音。';
  }
  return '录音未完成。请检查麦克风与系统权限，或选择音频文件。';
}
