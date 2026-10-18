import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { useProcessGrantPrompt } from '@/app/routing/plugin-surface-process-grants.js';

afterEach(cleanup);

it('预览尚未返回时第二次授权立即失败，第一份请求仍能完成', async () => {
  let resolvePreview!: (value: unknown) => void;
  const pending = new Promise<unknown>((resolve) => {
    resolvePreview = resolve;
  });
  const call = vi.fn(async () => pending);
  const { result } = renderHook(() => useProcessGrantPrompt({ call }, 'fixture.process', true));
  const requests = [{ requestId: 'check', executableId: 'worker', command: 'worker' }];
  let first!: Promise<boolean>;
  act(() => {
    first = result.current.authorize(requests);
  });
  await expect(result.current.authorize(requests)).rejects.toThrow();
  expect(call).toHaveBeenCalledTimes(1);
  resolvePreview({
    token: '',
    offers: [
      {
        path: '/usr/local/bin/worker',
        sha256: `sha256:${'a'.repeat(64)}`,
        cwdKinds: ['user-home'],
        network: false,
        alreadyGranted: true,
      },
    ],
  });
  await expect(first).resolves.toBe(true);
});
