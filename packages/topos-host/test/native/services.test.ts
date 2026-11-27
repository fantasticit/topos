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
      const result = await rpc(host, 'desktop.resources.preset', {
        expectedRevision: 0,
        preset: 'background',
      });
      expect(result).toMatchObject({
        revision: 1,
        maxConcurrentCommands: 2,
        priority: 'lowest',
        capToolchainThreads: true,
      });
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
