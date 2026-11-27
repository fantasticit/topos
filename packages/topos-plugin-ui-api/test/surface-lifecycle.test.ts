import { describe, expect, it } from 'vitest';
import { SurfaceLifecycleRegistry, connectWindowLifecycle } from '@/surface-lifecycle.js';

describe('内容离开与窗口桥', () => {
  it('迟到保存回执不能放行更新后的输入，部分失败不重复保存已完成项', async () => {
    const registry = new SurfaceLifecycleRegistry();
    let revision = 1;
    let dirty = true;
    registry.register('content-a', {
      read: () => ({ revision, dirty, composing: false, pendingWrites: 0 }),
      save: async () => {
        revision++;
        return { revision: 1 };
      },
      freeze: async () => () => {},
    });
    expect(await registry.leave('save')).toBe(false);
    expect(registry.checkpoint().dirty).toBe(true);
    dirty = false;
    expect(await registry.leave('stay')).toBe(false);
  });
  it('冻结失败逆序释放，窗口桥发送实际屏障与版本', async () => {
    const calls: { method: string; params: unknown }[] = [];
    const port = {
      async call(method: string, params?: Record<string, unknown>) {
        calls.push({ method, params });
        return method.endsWith('register') ? { windowId: 'window-a' } : { barrierId: 'barrier-a' };
      },
    };
    const client = await connectWindowLifecycle(port, 'main');
    await client.publish();
    await client.synchronize();
    expect(calls.at(-1)).toMatchObject({
      method: 'desktop.windows.checkpoint',
      params: { windowId: 'window-a', barrierId: 'barrier-a', dirty: false },
    });
    let released = 0;
    const registry = new SurfaceLifecycleRegistry();
    registry.register('content-a', {
      read: () => ({ revision: 1, dirty: true, composing: false, pendingWrites: 0 }),
      freeze: async () => () => {
        released++;
      },
    });
    await expect(registry.freeze()).rejects.toThrow();
    expect(released).toBe(1);
  });
});

it('在途写入和组合输入不能通过卸载贡献绕过离开守卫', () => {
  const registry = new SurfaceLifecycleRegistry();
  let pendingWrites = 1;
  const unregister = registry.register('content-a', {
    read: () => ({ revision: 1, dirty: false, composing: false, pendingWrites }),
    freeze: async () => () => {},
  });
  expect(() => unregister()).toThrow();
  pendingWrites = 0;
  unregister();
  expect(registry.checkpoint().pendingWrites).toBe(0);
});
