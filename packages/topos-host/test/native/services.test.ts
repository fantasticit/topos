import { describe, expect, it } from 'vitest';
import { dispatchControl } from '@/control.js';
import { withPreferenceHost } from '@test/preferences-fixture.js';

async function rpc(host: Parameters<typeof dispatchControl>[0], method: string, params = {}) {
  const result = await dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params });
  if ('error' in result) {
    throw new Error(JSON.stringify(result.error));
  }
  return result.result as Record<string, unknown>;
}
describe('原生能力控制面', () => {
  it('原生位置入口可持久化并按当前显示器恢复', async () => {
    await withPreferenceHost(async (host) => {
      const screen = { x: 0, y: 24, width: 1920, height: 1056, scale: 1, displayRef: 'display' };
      const placement = {
        x: 1500,
        y: 800,
        width: 1000,
        height: 720,
        scale: 1,
        displayRef: 'display',
        screen,
      };
      await rpc(host, 'desktop.placement.save', {
        surfaceRef: 'surface',
        expectedRevision: 0,
        placement,
      });
      expect(
        (await rpc(host, 'desktop.placement.read', { surfaceRef: 'surface' })).placement,
      ).toEqual(placement);
      expect(
        (
          await rpc(host, 'desktop.placement.restore', {
            surfaceRef: 'surface',
            displays: [screen],
          })
        ).placement,
      ).toEqual({ x: 920, y: 360, width: 1000, height: 720 });
    });
  });
  it('真实控制入口只向目标窗口提供待接工作面', async () => {
    await withPreferenceHost(async (host) => {
      const source = await rpc(host, 'desktop.windows.register', { kind: 'main' });
      const target = await rpc(host, 'desktop.windows.register', { kind: 'content' });
      const privacy = await rpc(host, 'desktop.privacy.read');
      for (const windowId of [source.windowId, target.windowId]) {
        await rpc(host, 'desktop.windows.checkpoint', {
          windowId,
          revision: 0,
          dirty: false,
          composing: false,
          pendingWrites: 0,
        });
        await rpc(host, 'desktop.windows.ready', {
          windowId,
          privacyGeneration: privacy.generation,
          covered: privacy.phase === 'covered',
          themeReady: true,
        });
      }
      const lease = await rpc(host, 'desktop.surfaces.register', {
        windowId: source.windowId,
        surfaceRef: 'native-resource-monitor',
      });
      const transfer = await rpc(host, 'desktop.surfaces.transfer', {
        surfaceRef: lease.surfaceRef,
        sourceWindowId: source.windowId,
        targetWindowId: target.windowId,
        generation: lease.generation,
      });
      expect(await rpc(host, 'desktop.surfaces.pending', { windowId: source.windowId })).toEqual(
        [],
      );
      expect(await rpc(host, 'desktop.surfaces.pending', { windowId: target.windowId })).toEqual([
        { token: transfer.token, surfaceRef: lease.surfaceRef },
      ]);
      expect((await rpc(host, 'desktop.surfaces.accept', { token: transfer.token })).windowId).toBe(
        target.windowId,
      );
    });
  });
  it('布局持久化使用修订并可撤销，非法分屏不写盘', async () => {
    await withPreferenceHost(async (host) => {
      const root = { kind: 'pane', surfaceRef: 'content-a' };
      const saved = await rpc(host, 'desktop.layout.save', { expectedRevision: 0, root });
      expect(saved.revision).toBe(1);
      await expect(
        rpc(host, 'desktop.layout.save', {
          expectedRevision: 0,
          root,
        }),
      ).rejects.toThrow();
      await expect(
        rpc(host, 'desktop.layout.save', {
          expectedRevision: 1,
          root: { kind: 'split', axis: 'x', ratios: [1], children: [root, root] },
        }),
      ).rejects.toThrow();
      await rpc(host, 'desktop.layout.reset', { expectedRevision: 1 });
      expect((await rpc(host, 'desktop.layout.undo', { expectedRevision: 2 })).root).toEqual(root);
    });
  });
  it('资源策略预设原子落盘，非法输入不变成无限制', async () => {
    await withPreferenceHost(async (host) => {
      await expect(
        rpc(host, 'desktop.resources.save', {
          expectedRevision: 0,
          patch: { maxConcurrentCommands: '' },
        }),
      ).rejects.toThrow();
      expect((await rpc(host, 'desktop.resources.read')).revision).toBe(0);
      const isWindows = process.platform === 'win32';
      if (isWindows) {
        await expect(
          rpc(host, 'desktop.resources.preset', { expectedRevision: 0, preset: 'background' }),
        ).rejects.toThrow('RESOURCE_PRIORITY_UNAVAILABLE');
        expect((await rpc(host, 'desktop.resources.read')).revision).toBe(0);
      }
      const result = await rpc(host, 'desktop.resources.preset', {
        expectedRevision: 0,
        preset: isWindows ? 'full' : 'background',
      });
      expect(result).toMatchObject({
        revision: 1,
        maxConcurrentCommands: isWindows ? null : 2,
        priority: isWindows ? 'normal' : 'lowest',
        capToolchainThreads: !isWindows,
      });
      expect(await rpc(host, 'desktop.resources.read')).toEqual(result);
    });
  });
  it('摘要不伪造余额和用量，监视器缺适配器明确降级', async () => {
    await withPreferenceHost(async (host) => {
      const summary = await rpc(host, 'desktop.summary.read', { timeZone: 'UTC' });
      expect(summary.external).toBe('disconnected');
      expect(summary.usage).toMatchObject({ state: 'empty', tokens: null });
      expect(await rpc(host, 'desktop.processes.read')).toMatchObject({
        state: 'unavailable',
        entries: [],
      });
      await expect(rpc(host, 'desktop.processes.terminate', { pid: 1 })).rejects.toThrow();
    });
  });
});
