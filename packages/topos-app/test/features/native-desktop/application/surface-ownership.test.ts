import { describe, expect, it, vi } from 'vitest';
import {
  moveSurface,
  synchronizeMonitor,
} from '@/features/native-desktop/application/surface-ownership.js';

describe('原生工作面交接', () => {
  it('交接失败回收未承载内容的目标，不改变旧租约', async () => {
    const call = vi.fn(async (method: string) => {
      if (method === 'desktop.surfaces.transfer') {
        throw new Error('归属变化');
      }
      return { generation: 0, phase: 'visible' };
    });
    const port = {
      identity: async () => ({ windowId: 'source' }),
      create: vi.fn(async () => 'content-1'),
      target: vi.fn(async () => 'target'),
      discard: vi.fn(async () => undefined),
    };
    const lease = { surfaceRef: 'surface', windowId: 'source', generation: 'revision' };
    await expect(moveSurface(call, port, lease)).rejects.toThrow();
    expect(port.discard).toHaveBeenCalledWith('content-1');
    expect(lease).toEqual({ surfaceRef: 'surface', windowId: 'source', generation: 'revision' });
  });
  it('已有工作面的普通只读观察不要求清空草稿', async () => {
    const lease = {
      surfaceRef: 'native-resource-monitor',
      windowId: 'source',
      generation: 'revision',
    };
    const call = vi.fn(async () => ({ leases: [lease], moving: 0 }));
    const port = {
      identity: async () => ({ windowId: 'source' }),
      create: vi.fn(async () => 'content-1'),
      target: vi.fn(async () => 'target'),
    };
    expect((await synchronizeMonitor(call, port, false)).lease).toEqual(lease);
    expect(call).toHaveBeenCalledOnce();
    expect(call).toHaveBeenCalledWith('desktop.surfaces.read');
  });
  it('完成隐私确认后使用源窗口修订和原生目标，不复制正文', async () => {
    const call = vi.fn(async (method: string) =>
      method === 'desktop.privacy.read'
        ? { generation: 3, phase: 'covered' }
        : { token: 'transfer' },
    );
    const port = {
      identity: async () => ({ windowId: 'source' }),
      create: vi.fn(async () => 'content-1'),
      target: vi.fn(async () => 'target'),
    };
    await moveSurface(call, port, {
      surfaceRef: 'surface',
      windowId: 'source',
      generation: 'revision',
    });
    expect(call.mock.calls.map(([method]) => method)).toEqual([
      'desktop.privacy.read',
      'desktop.windows.ready',
      'desktop.surfaces.pending',
      'desktop.surfaces.transfer',
    ]);
    expect(call).toHaveBeenLastCalledWith('desktop.surfaces.transfer', {
      surfaceRef: 'surface',
      sourceWindowId: 'source',
      targetWindowId: 'target',
      generation: 'revision',
    });
    expect(port.target).toHaveBeenCalledWith('content-1');
  });
  it('旧租约或正在交接时不得创建第二个窗口', async () => {
    const call = vi.fn(async () => ({ generation: 0, phase: 'visible' }));
    const port = {
      identity: async () => ({ windowId: 'source' }),
      create: vi.fn(async () => 'content-1'),
      target: vi.fn(async () => 'target'),
    };
    await expect(
      moveSurface(call, port, { surfaceRef: 'surface', windowId: 'other', generation: 'revision' }),
    ).rejects.toThrow();
    await expect(
      moveSurface(call, port, {
        surfaceRef: 'surface',
        windowId: 'source',
        generation: 'revision',
        moving: 'pending',
      }),
    ).rejects.toThrow();
    expect(port.create).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalledWith('desktop.surfaces.transfer', expect.anything());
  });
});
