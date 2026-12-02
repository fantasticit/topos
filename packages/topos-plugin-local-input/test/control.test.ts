import { expect, it, vi } from 'vitest';
import { createLocalInputControl } from '@/control.js';
it('缺少 Q5 端口时明确不可用且不伪造采集，真实端口结果按作用域隔离', async () => {
  const context = { home: '/tmp', userId: 'u', workspaceId: 'w' };
  const absent = createLocalInputControl();
  expect(await absent.control.handle(context, 'local-input.readiness', {})).toMatchObject({
    ready: false,
  });
  await expect(absent.control.handle(context, 'local-input.capture.start', {})).rejects.toThrow(
    'LOCAL_INPUT_NATIVE_UNAVAILABLE',
  );
  const capture = vi.fn(async () => ({
    bytes: new Uint8Array([1]),
    mediaType: 'image/png',
    width: 1,
    height: 1,
  }));
  const runtime = createLocalInputControl({ capture, insert: vi.fn() });
  const result = (await runtime.control.handle(context, 'local-input.capture.start', {})) as {
    id: string;
    state: string;
  };
  expect(result.state).toBe('review');
  await expect(
    runtime.control.handle({ ...context, userId: 'other' }, 'local-input.capture.read', {
      id: result.id,
    }),
  ).rejects.toThrow('LOCAL_INPUT_CAPTURE_NOT_FOUND');
  expect(
    await runtime.control.handle(context, 'local-input.capture.cancel', { id: result.id }),
  ).toMatchObject({ state: 'cancelled' });
  expect(capture).toHaveBeenCalledTimes(1);
});
