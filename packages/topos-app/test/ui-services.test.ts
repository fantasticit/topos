import { describe, expect, it, vi } from 'vitest';

import { createUiServices } from '@/ui-services.js';
import { appUiExtensions } from '@/ui-extensions.js';

describe('插件 UI 的能力代理', () => {
  it('按 owner 打开已注册管理页，未知 owner 不导航', async () => {
    const off = await appUiExtensions.activate('@fixture/navigation', (registrar) => {
      registrar.register('panes.tab', {
        id: '@fixture/navigation:settings',
        label: 'fixture',
        scope: 'root',
        mount: () => undefined,
      });
    });
    const dispatch = vi.fn();
    const navigation = createUiServices(undefined, dispatch)('fixture').navigation!;
    navigation.openOwner?.('@fixture/navigation');
    expect(dispatch).toHaveBeenCalledWith({
      type: 'route',
      route: 'connectors',
      input: { tab: '@fixture/navigation:settings' },
    });
    off();
    expect(() => navigation.openOwner?.('@fixture/navigation')).toThrow();
    expect(dispatch).toHaveBeenCalledTimes(1);
  });
  it('导航只预填输入，不触发发送', () => {
    const dispatch = vi.fn();
    const services = createUiServices(undefined, dispatch)('fixture');
    services.navigation?.compose({ text: '开发一个新能力' });
    expect(dispatch.mock.calls).toEqual([[{ type: 'compose-prompt', text: '开发一个新能力' }]]);
  });

  it('只读目录使用固定 RPC，不接收任意方法名', async () => {
    const call = vi.fn(async () => []);
    const services = createUiServices({ call } as never, () => undefined)('fixture');
    await services.catalog?.workspaces();
    await services.catalog?.models();
    await services.catalog?.query('fixture-resources', { workspaceId: 'w2' });
    expect(call.mock.calls).toEqual([
      ['workspace.list'],
      ['model.list'],
      ['plugin.catalog', { group: 'fixture-resources', params: { workspaceId: 'w2' } }],
    ]);
  });

  it('通用目录保留 provider 归属，不解析插件私有 payload', async () => {
    const items = [{ id: 'resource', nested: { kind: 'fixture' } }];
    const call = vi.fn(async () => [{ owner: '@fixture/provider', items }]);
    const services = createUiServices({ call } as never, () => undefined)('fixture');
    expect(await services.catalog?.query('fixture')).toEqual([
      { owner: '@fixture/provider', items },
    ]);
    expect(call).toHaveBeenCalledWith('plugin.catalog', { group: 'fixture', params: {} });
  });

  it('无有效 provider 归属的目录回话明确失败，不能伪装空目录', async () => {
    const services = createUiServices(
      { call: async () => [{ items: [] }] } as never,
      () => undefined,
    )('fixture');
    await expect(services.catalog?.query('fixture')).rejects.toThrow();
  });

  it('控制代理拒绝跨 owner RPC，且被拒请求不交给 bridge', async () => {
    const call = vi.fn(async () => ({}));
    const services = createUiServices({ call } as never, () => undefined)('@fixture/plugin');
    await services.control?.call('@fixture/plugin.list');
    await expect(services.control?.call('workspace.create')).rejects.toThrow(/owner/);
    await expect(services.control?.call('@other/plugin.write')).rejects.toThrow(/owner/);
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('模型目录只交付摘要，不泄露配置与密钥字段', async () => {
    const call = vi.fn(async () => ({
      profiles: [
        {
          id: 'p1',
          displayName: '模型',
          apiKey: 'secret',
          baseUrl: 'http://127.0.0.1:8000',
        },
      ],
    }));
    const services = createUiServices({ call } as never, () => undefined)('fixture');
    expect(await services.catalog?.models()).toEqual([{ id: 'p1', displayName: '模型' }]);
  });
});
