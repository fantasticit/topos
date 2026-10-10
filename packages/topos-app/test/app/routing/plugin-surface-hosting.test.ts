/**
 * 承载类请求一律按调用方插件取它自己的那一份（design §23.15 v2 修订）：打开面板时平台交出去的是
 * 界面会话所属插件，界面自报的归属不认。
 */
import { describe, expect, it, vi } from 'vitest';

import { performHostingRequest } from '@/app/routing/plugin-surface-hosting.js';
import { ownRoutesOf, panelSurfaceOf } from '@/app/composition/PluginPanelLayer.js';

describe('承载类请求', () => {
  it('打开面板交出的是调用方插件；打不开即拒绝', async () => {
    const openPanel = vi.fn(() => true);
    await expect(
      performHostingRequest(
        '@fixture/a',
        { openPanel },
        {
          capability: 'surface.openPanel',
          input: { surface: 'details', input: { id: 't' } },
        },
      ),
    ).resolves.toEqual({ accepted: true });
    expect(openPanel).toHaveBeenCalledWith('@fixture/a', 'details', { id: 't' });
    await expect(
      performHostingRequest(
        '@fixture/a',
        { openPanel: () => false },
        {
          capability: 'surface.openPanel',
          input: { surface: 'details', input: {} },
        },
      ),
    ).rejects.toThrow();
  });

  it('面板读回参数；不在输入框里读不了草稿', async () => {
    await expect(
      performHostingRequest(
        '@fixture/a',
        { panelInput: { id: 't' } },
        {
          capability: 'surface.panel',
          input: {},
        },
      ),
    ).resolves.toEqual({ input: { id: 't' } });
    await expect(
      performHostingRequest('@fixture/a', {}, { capability: 'composer.draft', input: {} }),
    ).rejects.toThrow();
  });

  it('目录里只认调用方插件自己、只由界面打开、在运行的那块面板', () => {
    const row = (id: string, state: string, launch?: 'surface') => ({
      id,
      version: '1',
      digest: 'd',
      source: 'bundled' as const,
      state: state as never,
      capability: { title: id, description: '', icon: null },
      surfaces: [
        {
          pluginId: id,
          pluginState: state as never,
          id: 'details',
          title: '详情',
          icon: 'list',
          slot: 'conversation-overlay' as const,
          layout: 'panel' as const,
          lifecycle: 'runtime' as const,
          ...(launch === undefined ? {} : { launch }),
        },
      ],
    });
    const catalog = [row('@fixture/a', 'active', 'surface'), row('@fixture/b', 'active')];
    expect(panelSurfaceOf(catalog, '@fixture/a', 'details')?.pluginId).toBe('@fixture/a');
    expect(panelSurfaceOf(catalog, '@fixture/b', 'details')).toBeUndefined();
    expect(
      panelSurfaceOf([row('@fixture/a', 'disabled', 'surface')], '@fixture/a', 'details'),
    ).toBe(undefined);
  });

  it('会话页里的插件界面只拿得到自己插件的页面句柄；别家的或伪造的句柄打不开', () => {
    const route = (pluginId: string, id: string) => ({
      id: pluginId,
      version: '1',
      digest: 'd',
      source: 'bundled' as const,
      state: 'active' as never,
      capability: { title: pluginId, description: '', icon: null },
      surfaces: [
        {
          pluginId,
          pluginState: 'active' as never,
          id,
          title: id,
          icon: 'bot',
          slot: 'route' as const,
          layout: 'page' as const,
          lifecycle: 'runtime' as const,
        },
      ],
    });
    const opened = vi.fn();
    const own = ownRoutesOf(
      [route('@fixture/a', 'mine'), route('@fixture/b', 'theirs')],
      '@fixture/a',
      opened,
    );
    expect(own.targets).toEqual({ mine: 'plugin-route:@fixture/a:mine' });
    own.open('plugin-route:@fixture/b:theirs');
    expect(opened).not.toHaveBeenCalled();
    own.open(own.targets['mine']!);
    expect(opened).toHaveBeenCalledWith('mine');
  });
});
