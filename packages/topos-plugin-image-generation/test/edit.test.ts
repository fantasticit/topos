import { expect, it, vi } from 'vitest';
import { createImageEditor } from '@/edit-adapter.js';
import { createEditTool } from '@/edit.js';
import { makeWorkspace, pngBytes } from '@test/support/context.js';
import type { PluginResolvedModelBinding } from '@topos/plugin-node-api';

const binding = {
  profile: {
    baseUrl: 'http://127.0.0.1/v1',
    remoteModelId: 'edit-model',
    auth: 'bearer',
    inputModalities: ['text', 'image'],
    outputModalities: ['image'],
  },
  apiKey: 'key',
} as unknown as PluginResolvedModelBinding;
it('编辑端点上传原图字节，并按结果字节认格式', async () => {
  const bytes = pngBytes();
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValue(
      new Response(JSON.stringify({ data: [{ b64_json: Buffer.from(bytes).toString('base64') }] })),
    );
  const edit = createImageEditor(binding, { fetchImpl: send });
  await expect(
    edit({ prompt: 'change', reference: { bytes, mediaType: 'image/png' } }),
  ).resolves.toEqual({ bytes, mediaType: 'image/png' });
  expect(send.mock.calls[0]?.[0]).toBe('http://127.0.0.1/v1/images/edits');
  const form = send.mock.calls[0]?.[1]?.body as FormData;
  expect(new Uint8Array(await (form.get('image') as Blob).arrayBuffer())).toEqual(bytes);
});
it('真实工具拒绝越界参考图与覆盖源图，成功写入独立结果', async () => {
  const workspace = makeWorkspace();
  const bytes = pngBytes();
  workspace.put('source.png', bytes);
  const edit = vi.fn(async () => ({ bytes, mediaType: 'image/png' }));
  const tool = createEditTool(edit);
  try {
    expect(
      await tool.execute(
        {
          operationId: crypto.randomUUID(),
          prompt: 'change',
          referencePath: 'source.png',
          path: 'result.png',
        },
        workspace.context,
      ),
    ).toMatchObject({ ok: true });
    expect(workspace.read('source.png')).toEqual(bytes);
    expect(workspace.read('result.png')).toEqual(bytes);
    expect(
      await tool.execute(
        {
          operationId: crypto.randomUUID(),
          prompt: 'change',
          referencePath: 'source.png',
          path: 'source.png',
        },
        workspace.context,
      ),
    ).toMatchObject({ ok: false });
    expect(
      await tool.execute(
        {
          operationId: crypto.randomUUID(),
          prompt: 'change',
          referencePath: workspace.outside('other.png', bytes),
          path: 'next.png',
        },
        workspace.context,
      ),
    ).toMatchObject({ ok: false });
    expect(edit).toHaveBeenCalledTimes(1);
  } finally {
    workspace.cleanup();
  }
});
it('取消后的供应商结果不成为编辑结果', async () => {
  const abort = new AbortController();
  const bytes = pngBytes();
  const edit = createImageEditor(binding, {
    signal: abort.signal,
    fetchImpl: async () => {
      abort.abort();
      return new Response(
        JSON.stringify({ data: [{ b64_json: Buffer.from(bytes).toString('base64') }] }),
      );
    },
  });
  await expect(
    edit({ prompt: 'change', reference: { bytes, mediaType: 'image/png' } }),
  ).rejects.toThrow();
});
