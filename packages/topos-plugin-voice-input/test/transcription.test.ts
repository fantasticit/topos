import { expect, it, vi } from 'vitest';
import { transcribeAudio, VoiceServiceError } from '@/transcription.js';
import type { PluginResolvedModelBinding } from '@topos/plugin-node-api';

const binding = {
  profile: {
    baseUrl: 'http://127.0.0.1/v1',
    remoteModelId: 'asr',
    inputModalities: ['audio'],
    outputModalities: ['text'],
    auth: 'bearer',
  },
  apiKey: 'private-key',
} as unknown as PluginResolvedModelBinding;
it('将真实音频字节和语言发到文件转写端点，返回文本而不发送任务', async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValue(new Response(JSON.stringify({ text: 'result' })));
  const text = await transcribeAudio(
    binding,
    { audio: new Uint8Array([82, 73, 70, 70]), mediaType: 'audio/wav', language: 'en' },
    undefined,
    send,
  );
  expect(text).toBe('result');
  const [url, init] = send.mock.calls[0]!;
  expect(url).toBe('http://127.0.0.1/v1/audio/transcriptions');
  const form = init!.body as FormData;
  expect(Array.from(new Uint8Array(await (form.get('file') as Blob).arrayBuffer()))).toEqual([
    82, 73, 70, 70,
  ]);
  expect(form.get('language')).toBe('en');
  expect(init!.headers).toEqual({ Authorization: 'Bearer private-key' });
});
it('HTTP 错误保留对方原文作证据，但抹掉回显的凭据', async () => {
  const failure = await transcribeAudio(
    binding,
    { audio: new Uint8Array([1]), mediaType: 'audio/wav', language: 'auto' },
    undefined,
    async () => new Response('{"error":"bad key private-key"}', { status: 401 }),
  ).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(VoiceServiceError);
  expect((failure as VoiceServiceError).message).toBe('VOICE_HTTP_401');
  expect((failure as VoiceServiceError).detail).toContain('bad key');
  expect((failure as VoiceServiceError).detail).not.toContain('private-key');
});
it('取消后迟到响应不返回文字，空结果不算成功，HTTP 错误码不含响应正文', async () => {
  const abort = new AbortController();
  const send = vi.fn<typeof fetch>().mockImplementation(async () => {
    abort.abort();
    return new Response('{"text":"late"}');
  });
  await expect(
    transcribeAudio(
      binding,
      { audio: new Uint8Array([1]), mediaType: 'audio/wav', language: 'auto' },
      abort.signal,
      send,
    ),
  ).rejects.toThrow();
  await expect(
    transcribeAudio(
      binding,
      { audio: new Uint8Array([1]), mediaType: 'audio/wav', language: 'auto' },
      undefined,
      async () => new Response('{"text":""}'),
    ),
  ).rejects.toThrow('VOICE_NO_OUTPUT');
  await expect(
    transcribeAudio(
      binding,
      { audio: new Uint8Array([1]), mediaType: 'audio/wav', language: 'auto' },
      undefined,
      async () => new Response('private-key', { status: 401 }),
    ),
  ).rejects.toThrow('VOICE_HTTP_401');
});
