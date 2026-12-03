import { expect, it } from 'vitest';
import { audioInput } from '@/surface/audio-input.js';

it('macOS WebView 提供的 WAV 类型别名可进入现有转写契约且保留音频字节', async () => {
  const result = await audioInput(
    new Blob([new Uint8Array([82, 73, 70, 70])], { type: 'audio/x-wav' }),
  );
  expect(result.mediaType).toBe('audio/wav');
  expect(Uint8Array.from(atob(result.audioBase64), (char) => char.charCodeAt(0))).toEqual(
    new Uint8Array([82, 73, 70, 70]),
  );
});

it('不把未支持的二进制类型伪装成可转写音频', async () => {
  await expect(
    audioInput(new Blob(['invalid'], { type: 'application/octet-stream' })),
  ).rejects.toThrow();
});
