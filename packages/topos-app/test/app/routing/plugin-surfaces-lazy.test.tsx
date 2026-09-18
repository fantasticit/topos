/**
 * **插件页的页面组件按需加载；元数据同步可读，且与插件自己的定义一致。**
 *
 * 三个插件页从前全部静态进首屏主包（实测 165 KB，未压缩；知识库还顺带把 shiki 核心
 * 拖了进来）。侧栏与布局要同步读的只是元数据（名字、图标、布局），页面本身在用户点开
 * 之前用不上。这里钉三件事：元数据与各插件入口里的定义逐项一致（两处漂移时红在这里）；
 * 没点开时不加载页面模块；点开后加载并画出来，之后切走也不卸载（切回来不必重新加载）。
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SurfaceContext, SurfaceDefinition } from '@topos/ui/surface.js';

const loaded = vi.hoisted(() => ({ wiki: 0 }));

vi.mock('@topos/plugin-wiki/surface/entry.js', async (importOriginal) => {
  loaded.wiki += 1;
  const actual = await importOriginal<typeof import('@topos/plugin-wiki/surface/entry.js')>();
  return {
    ...actual,
    wikiSurface: {
      ...actual.wikiSurface,
      Component: (props: { active: boolean }) => (
        <div data-probe-wiki={String(props.active)}>知识库页面</div>
      ),
    },
  };
});

const { PLUGIN_SURFACES } = await import('@/app/routing/plugin-surfaces.js');

afterEach(cleanup);

const CONTEXT = {} as SurfaceContext;

function metadataOf(surface: SurfaceDefinition): Record<string, unknown> {
  return Object.fromEntries(Object.entries(surface).filter(([key]) => key !== 'Component'));
}

describe('插件页', () => {
  it('元数据与各插件入口里的定义逐项一致', async () => {
    const entries = await Promise.all([
      vi.importActual<typeof import('@topos/plugin-team/surface/entry.js')>(
        '@topos/plugin-team/surface/entry.js',
      ),
      vi.importActual<typeof import('@topos/plugin-wiki/surface/entry.js')>(
        '@topos/plugin-wiki/surface/entry.js',
      ),
      vi.importActual<typeof import('@topos/plugin-automation/surface/entry.js')>(
        '@topos/plugin-automation/surface/entry.js',
      ),
    ]);
    const expected = [
      entries[0].agentCollaborationSurface,
      entries[1].wikiSurface,
      entries[2].automationSurface,
    ];
    expect(PLUGIN_SURFACES.map((surface) => metadataOf(surface))).toEqual(
      expected.map((surface) => metadataOf(surface)),
    );
  });

  it('没点开时不加载页面模块；点开才加载，切走也不卸载', async () => {
    const wiki = PLUGIN_SURFACES.find((surface) => surface.id === 'wiki')!;
    // 注册表已经导入、侧栏已经读得到元数据，而页面模块一次都还没加载过。
    expect(loaded.wiki).toBe(0);
    const view = render(<wiki.Component active={false} context={CONTEXT} />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(loaded.wiki).toBe(0);
    view.rerender(<wiki.Component active context={CONTEXT} />);
    expect(await screen.findByText('知识库页面')).not.toBeNull();
    view.rerender(<wiki.Component active={false} context={CONTEXT} />);
    expect(document.querySelector('[data-probe-wiki="false"]')).not.toBeNull();
  });
});
