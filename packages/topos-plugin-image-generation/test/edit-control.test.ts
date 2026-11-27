import { expect, it, vi } from 'vitest';
import { createImageEditControl } from '@/edit-control.js';
import type { PluginControlContext } from '@topos/plugin-node-api';
it('RPC 使用独立的编辑模型调用，外发确认缺失时零调用，结果不自动写入其他会话', async () => {
  const invoke = vi.fn(async (..._args: unknown[]) => ({
    bytes: new Uint8Array([1, 2]),
    mediaType: 'image/png',
  }));
  const context = {
    home: '/tmp',
    userId: 'u',
    workspaceId: 'w',
    models: { isBound: async () => true },
    modelCalls: { invoke },
  } as unknown as PluginControlContext;
  const control = createImageEditControl();
  const input = {
    operationId: 'operation',
    referenceBase64: 'AQ==',
    mediaType: 'image/png',
    prompt: 'change',
  };
  await expect(control.handle(context, 'image-edit.start', input)).rejects.toThrow(
    'IMAGE_EDIT_CONFIRMATION_REQUIRED',
  );
  expect(invoke).not.toHaveBeenCalled();
  expect(await control.handle(context, 'image-edit.readiness', {})).toEqual({ ready: true });
  expect(
    await control.handle(context, 'image-edit.start', { ...input, allowUpload: true }),
  ).toMatchObject({ operationId: 'operation', imageBase64: 'AQI=' });
  expect(invoke.mock.calls[0]?.[0]).toBe('topos.image-edit');
});
