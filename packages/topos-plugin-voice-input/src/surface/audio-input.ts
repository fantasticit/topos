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
/** 录音没开成：权限被拒走系统设置指引；其余设备问题给出原因，并可改选音频文件。 */
export function recordingFailure(error: string): { permission: boolean; text: string } {
  if (error.includes('NotAllowedError') || error.includes('SecurityError')) {
    return { permission: true, text: '' };
  }
  if (error.includes('NotFoundError')) {
    return { permission: false, text: '没有找到麦克风。请连接录音设备，或选择音频文件。' };
  }
  if (error.includes('NotReadableError')) {
    return {
      permission: false,
      text: '麦克风暂时不可用。请检查设备是否被其他应用占用，然后重试。',
    };
  }
  if (error.includes('VOICE_AUDIO_TOO_LARGE')) {
    return { permission: false, text: '音频超过 16 MiB 上限。请缩短录音后重试。' };
  }
  if (error.includes('VOICE_AUDIO_EMPTY')) {
    return { permission: false, text: '未获得有效音频。请检查麦克风后重新录音。' };
  }
  return { permission: false, text: '录音未完成。请检查麦克风与系统权限，或选择音频文件。' };
}
