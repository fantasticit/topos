/**
 * 实时卡实例的界面按 (owner, 界面) 找（design §23.21）：别家插件声明了同名界面也接不走这一组；
 * 停用插件的界面报「已停用」（要说标题），不在目录即「不在」。
 */
import { describe, expect, it } from 'vitest';

import { liveInstanceStateOf } from '@/app/composition/use-live-instance-port.js';
import type { PluginCatalogSurface } from '@/features/capabilities/data/index.js';

function surface(pluginId: string, pluginState: string, title: string): PluginCatalogSurface {
  return {
    pluginId,
    pluginState: pluginState as PluginCatalogSurface['pluginState'],
    id: 'cards',
    title,
    icon: 'list',
    slot: 'transcript-card',
    layout: 'inline',
    lifecycle: 'runtime',
  };
}

describe('实时卡实例的界面', () => {
  it('只认 owner 自己声明的那一个', () => {
    const surfaces = [surface('@fixture/other', 'active', '别家卡片')];

    expect(liveInstanceStateOf(surfaces, '@fixture/owner', 'cards')).toEqual({ kind: 'missing' });
    expect(
      liveInstanceStateOf(
        [...surfaces, surface('@fixture/owner', 'active', '自家卡片')],
        '@fixture/owner',
        'cards',
      ),
    ).toEqual({ kind: 'available', title: '自家卡片' });
  });

  it('所属插件不在运行即已停用', () => {
    expect(
      liveInstanceStateOf(
        [surface('@fixture/owner', 'disabled', '自家卡片')],
        '@fixture/owner',
        'cards',
      ),
    ).toEqual({ kind: 'disabled', title: '自家卡片' });
  });
});
