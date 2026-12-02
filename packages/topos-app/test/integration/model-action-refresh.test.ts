import { describe, expect, it, vi } from 'vitest';

import { runModelAction } from '@/app/composition/app-flows.js';
import { emptyLive, reduceLive } from '@/app/composition/live-state.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

describe('模型管理动作', () => {
  it.each([
    'model.presentation.get',
    'model.group.history',
    'model.group.upsert',
    'model.exchange.preview',
    'model.local-import.scan',
    'model.managed.status',
  ])('%s 不读取全局模型目录或重置其他工作区状态', async (method) => {
    const result = { revision: 1 };
    const bridge = { call: vi.fn(async () => result) } as unknown as HostBridge;
    const dispatch = vi.fn();
    await expect(runModelAction(bridge, method, {}, dispatch)).resolves.toBe(result);
    expect(bridge.call).toHaveBeenCalledTimes(1);
    expect(dispatch).not.toHaveBeenCalled();
  });
  it('写入后刷新模型与能力状态，但不自行切换全局默认模型', async () => {
    const calls: string[] = [];
    const bridge = {
      call: vi.fn(async (method: string) => {
        calls.push(method);
        if (method === 'model.list') {
          return { currentId: 'p1', channels: [], profiles: [] };
        }
        if (method === 'plugin.list') {
          return [];
        }
        return {};
      }),
      attach: vi.fn(),
      detach: vi.fn(),
    } as never as HostBridge;

    await runModelAction(
      bridge,
      'model.profile.create-many',
      { profiles: [{ displayName: '示例模型档案' }] },
      () => undefined,
    );

    expect(calls).toEqual(['model.profile.create-many', 'model.list', 'plugin.list']);
    expect(calls).not.toContain('model.select');
  });

  it('本机目录探测只返回候选，不用读取前的快照覆盖模型选择', async () => {
    const catalog = { entries: [{ id: 'local-model' }] };
    const bridge = {
      call: vi.fn(async (method: string) =>
        method === 'model.catalog.probe'
          ? catalog
          : { currentId: 'old-model', channels: [], profiles: [] },
      ),
    } as unknown as HostBridge;
    const dispatch = vi.fn();

    await expect(
      runModelAction(bridge, 'model.catalog.probe', { protocol: 'local-client' }, dispatch),
    ).resolves.toBe(catalog);

    expect(bridge.call).toHaveBeenCalledTimes(1);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it.each([
    ['model.catalog.list', 'MODEL_CATALOG_UNAUTHORIZED'],
    ['model.profile.update', 'MODEL_REFERENCES_INCOMPATIBLE'],
  ])('由模型对话框处理的 %s 失败不写入全局错误', async (method, code) => {
    const said: string[] = [];
    const failure = Object.assign(new Error('由当前对话框处理'), { data: { code } });
    const bridge = {
      call: vi.fn(async () => Promise.reject(failure)),
      attach: vi.fn(),
      detach: vi.fn(),
    } as never as HostBridge;

    await expect(
      runModelAction(bridge, method, {}, (action) => said.push(action.type)),
    ).rejects.toBe(failure);

    expect(said).toEqual([]);
  });

  it('成功刷新模型状态时清除先前的全局模型错误', async () => {
    let live = reduceLive(emptyLive(), { type: 'error', message: '上次保存失败' });
    const bridge = {
      call: vi.fn(async (method: string) => {
        if (method === 'model.list') {
          return { currentId: null, channels: [], profiles: [] };
        }
        return method === 'plugin.list' ? [] : {};
      }),
      attach: vi.fn(),
      detach: vi.fn(),
    } as never as HostBridge;

    await runModelAction(bridge, 'model.channel.remove', { channelId: 'c1' }, (action) => {
      live = reduceLive(live, action);
    });

    expect(live.lastError).toBe('');
  });

  it('写入已经成功但刷新失败时不谎报保存失败，并给出全局刷新错误', async () => {
    const actions: string[] = [];
    const saved = { id: 'saved-profile' };
    const bridge = {
      call: vi.fn(async (method: string) => {
        if (method === 'model.profile.create-many') {
          return saved;
        }
        throw new Error('刷新暂时失败');
      }),
      attach: vi.fn(),
      detach: vi.fn(),
    } as never as HostBridge;

    await expect(
      runModelAction(bridge, 'model.profile.create-many', { profiles: [] }, (action) => {
        actions.push(action.type);
      }),
    ).resolves.toBe(saved);

    expect(bridge.call).toHaveBeenCalledTimes(2);
    expect(actions).toEqual(['error']);
  });
});
