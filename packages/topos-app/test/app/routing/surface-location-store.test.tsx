import { createEmbeddedSurfaceClient } from '@/app/routing/plugin-surface-embedded-client';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { usePageLocation } from '@topos/ui/shared/ui/use-page-location.js';
import { performRequest } from '@/app/routing/plugin-surface-request';
import {
  surfaceLocations,
  surfaceLocationPort,
  pageLocationPort,
} from '@/app/routing/surface-location-store';

afterEach(() => {
  cleanup();
  surfaceLocations.restore({});
});
it('位置请求绑定当前界面，拒绝跨所有者输入，恢复不执行业务调用', async () => {
  const bridge = { call: vi.fn() };
  const surface = { lifecycle: 'runtime', id: 'page', pluginId: '@fixture/owner' } as Parameters<
    typeof performRequest
  >[1];
  const location = surfaceLocationPort('owner:page');
  const topics = {
    subscribe: vi.fn(),
    unsubscribe: vi.fn(),
    suspend: vi.fn(),
    resume: vi.fn(),
    refresh: vi.fn(),
    dispose: vi.fn(),
  };
  const call = (input: Record<string, unknown>) =>
    performRequest(
      bridge,
      surface,
      'session',
      { location },
      { capability: 'navigation.location', input },
      { topics },
    );
  await call({ value: '{"id":"a"}' });
  expect(await call({})).toBe('{"id":"a"}');
  await expect(call({ value: '{}', owner: 'other' })).rejects.toThrow();
  expect(surfaceLocationPort('other').read()).toBeNull();
  const changed = vi.fn();
  const stop = surfaceLocationPort('other').subscribe(changed);
  await call({ value: '{"id":"b"}' });
  expect(changed).not.toHaveBeenCalled();
  expect(bridge.call).not.toHaveBeenCalled();
  stop();
});
it('页面选择经共享入口进入位置流，历史恢复只更新选择', async () => {
  const port = pageLocationPort('own:page');
  const { result } = renderHook(() => usePageLocation<string | undefined>(port, undefined));
  act(() => result.current[1]('a'));
  await waitFor(() => expect(port.call('navigation.location')).resolves.toBe('"a"'));
  const previous = surfaceLocations.snapshot();
  act(() => result.current[1]('b'));
  expect(result.current[0]).toBe('b');
  act(() => surfaceLocations.restore(previous));
  expect(result.current[0]).toBe('a');
});

it('嵌入界面关闭时释放位置订阅，后续恢复不再推送给已关闭连接', () => {
  const location = surfaceLocationPort('own:embedded');
  const listener = vi.fn();
  const topics = {
    subscribe: vi.fn(async () => ({ accepted: true as const })),
    unsubscribe: vi.fn(() => ({ accepted: true as const })),
    suspend: vi.fn(),
    resume: vi.fn(),
    refresh: vi.fn(),
    dispose: vi.fn(),
  };
  const { client } = createEmbeddedSurfaceClient({ location, topics, perform: vi.fn() });
  client.onLocation!(listener);
  location.write('a');
  expect(listener).toHaveBeenCalledWith('a');
  client.close();
  listener.mockClear();
  location.write('b');
  expect(listener).not.toHaveBeenCalled();
  expect(topics.dispose).toHaveBeenCalledOnce();
});
