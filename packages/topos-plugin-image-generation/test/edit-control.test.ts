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
it('取消同一用户与工作区的编辑，迟到的供应方结果不会作为成功返回', async () => {
  let complete!: (value: { bytes: Uint8Array; mediaType: string }) => void;
  const invoke = vi.fn(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  const context = {
    home: '/tmp',
    userId: 'u',
    workspaceId: 'w',
    modelCalls: { invoke },
  } as unknown as PluginControlContext;
  const control = createImageEditControl();
  const pending = control.handle(context, 'image-edit.start', {
    operationId: 'cancel-edit',
    allowUpload: true,
    referenceBase64: 'AQ==',
    mediaType: 'image/png',
    prompt: '编辑',
  });
  const rejected = expect(pending).rejects.toThrow();
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
  expect(
    await control.handle({ ...context, userId: 'other' }, 'image-edit.cancel', {
      operationId: 'cancel-edit',
    }),
  ).toEqual({ cancelled: false });
  expect(
    await control.handle(context, 'image-edit.cancel', { operationId: 'cancel-edit' }),
  ).toEqual({ cancelled: true });
  complete({ bytes: new Uint8Array([1]), mediaType: 'image/png' });
  await rejected;
});
