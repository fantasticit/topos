import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { usePluginResource } from '@/features/capabilities/application/use-plugin-resource.js';

describe('插件管理读取代际', () => {
  it('新连接读取完成后不接纳旧连接的晚到应答', async () => {
    let resolve!: (value: number) => void;
    const old = () =>
      new Promise<number>((done) => {
        resolve = done;
      });
    const fresh = async () => 2;
    const { result, rerender } = renderHook(({ load }) => usePluginResource(load), {
      initialProps: { load: old },
    });
    rerender({ load: fresh });
    await waitFor(() => expect(result.current.value).toBe(2));
    await act(async () => resolve(1));
    expect(result.current.value).toBe(2);
  });

  it('手动回读失败保留草稿版本；换连接清除旧作用域结果', async () => {
    let fail = false;
    const load = async () => {
      if (fail) {
        throw new Error('failed');
      }
      return 1;
    };
    const { result, rerender } = renderHook(({ loader }) => usePluginResource(loader), {
      initialProps: { loader: load },
    });
    await waitFor(() => expect(result.current.value).toBe(1));
    fail = true;
    await act(async () => result.current.refresh());
    expect(result.current.status).toBe('error');
    expect(result.current.value).toBe(1);
    rerender({ loader: async () => new Promise<number>(() => undefined) });
    expect(result.current.value).toBeUndefined();
  });
});
