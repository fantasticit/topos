import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import type { PluginControlContext } from '@topos/plugin-node-api';
import { ImageEditor } from '@/surface/ImageEditor.js';
import { createImageEditControl } from '@/edit-control.js';
afterEach(cleanup);
it('选择图片与外发确认之后才调用独立模型，取消后不显示迟到结果', async () => {
  let complete!: (value: { bytes: Uint8Array; mediaType: string }) => void;
  const invoke = vi.fn(
    (..._args: unknown[]) =>
      new Promise<{ bytes: Uint8Array; mediaType: string }>((resolve) => {
        complete = resolve;
      }),
  );
  const context = {
    home: '/tmp',
    userId: 'u',
    workspaceId: 'w',
    models: { isBound: async () => true },
    modelCalls: { invoke },
  } as unknown as PluginControlContext;
  const control = createImageEditControl();
  const callControl = vi.fn((method: string, params: Record<string, unknown> = {}) =>
    control.handle(context, method, params),
  );
  const view = render(<ImageEditor client={{ callControl } as unknown as PluginSurfaceClient} />);
  const input = view.container.querySelector('input[type="file"]')!;
  fireEvent.change(input, {
    target: {
      files: [new File([new Uint8Array([137, 80, 78, 71])], '参考图.png', { type: 'image/png' })],
    },
  });
  await screen.findByRole('img', { name: '参考图' });
  fireEvent.change(screen.getByRole('textbox', { name: '修改要求' }), {
    target: { value: '调整标题' },
  });
  const generate = screen.getByRole('button', { name: '生成编辑结果' });
  expect(generate).toHaveProperty('disabled', true);
  expect(invoke).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox'));
  await waitFor(() => expect(generate).toHaveProperty('disabled', false));
  fireEvent.click(generate);
  await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
  expect(invoke.mock.calls[0]?.[0]).toBe('topos.image-edit');
  fireEvent.click(screen.getByRole('button', { name: /取\s*消/ }));
  await waitFor(() =>
    expect(callControl).toHaveBeenCalledWith('image-edit.cancel', {
      operationId: expect.any(String),
    }),
  );
  complete({ bytes: new Uint8Array([1]), mediaType: 'image/png' });
  await waitFor(() => expect(generate).toHaveProperty('disabled', false));
  expect(screen.queryByRole('img', { name: '编辑结果' })).toBeNull();
});
it('完成后展示服务返回的新图片，下载链接保留实际媒体类型与内容', async () => {
  const callControl = vi.fn(async (method: string) => {
    if (method === 'image-edit.readiness') {
      return { ready: true };
    }
    return { mediaType: 'image/webp', imageBase64: 'AQID' };
  });
  const view = render(<ImageEditor client={{ callControl } as unknown as PluginSurfaceClient} />);
  fireEvent.change(view.container.querySelector('input[type="file"]')!, {
    target: {
      files: [new File([new Uint8Array([137, 80, 78, 71])], '参考图.png', { type: 'image/png' })],
    },
  });
  await screen.findByRole('img', { name: '参考图' });
  fireEvent.change(screen.getByRole('textbox', { name: '修改要求' }), {
    target: { value: '调整标题' },
  });
  fireEvent.click(screen.getByRole('checkbox'));
  const generate = screen.getByRole('button', { name: '生成编辑结果' });
  await waitFor(() => expect(generate).toHaveProperty('disabled', false));
  fireEvent.click(generate);
  const result = await screen.findByRole('img', { name: '编辑结果' });
  expect(result.getAttribute('src')).toBe('data:image/webp;base64,AQID');
  expect(screen.getByRole('link', { name: '下载图片' }).getAttribute('href')).toBe(
    'data:image/webp;base64,AQID',
  );
  expect(callControl).toHaveBeenCalledWith('image-edit.start', {
    operationId: expect.any(String),
    allowUpload: true,
    referenceBase64: 'iVBORw==',
    mediaType: 'image/png',
    prompt: '调整标题',
  });
});
