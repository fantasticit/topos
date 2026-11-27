import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { usePreferenceResource } from '@/features/preferences/application/use-preference-resource.js';

it('切换作用域立即隔离旧结果，迟到响应不能盖住新作用域', async () => {
  const pending = new Map<string, (value: unknown) => void>();
  const call = (_method: string, params?: Record<string, unknown>) =>
    new Promise((resolve) => {
      pending.set(String(params?.workspaceId), resolve);
    });
  const hook = renderHook(
    ({ workspaceId }) =>
      usePreferenceResource<{ workspaceId: string }>(call, 'read', { workspaceId }),
    { initialProps: { workspaceId: 'one' } },
  );
  hook.rerender({ workspaceId: 'two' });
  expect(hook.result.current.value).toBe(null);
  await act(async () => {
    pending.get('one')!({ workspaceId: 'one' });
  });
  expect(hook.result.current.value).toBe(null);
  await act(async () => {
    pending.get('two')!({ workspaceId: 'two' });
  });
  await waitFor(() => expect(hook.result.current.value?.workspaceId).toBe('two'));
});
