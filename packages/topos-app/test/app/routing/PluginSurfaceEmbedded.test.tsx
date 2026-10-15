import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PluginSurfaceEmbedded } from '@/app/routing/PluginSurfaceEmbedded.js';
import type { PluginCatalogSurface } from '@/features/capabilities/data/plugin-catalog.js';

afterEach(cleanup);

const surface: PluginCatalogSurface = {
  pluginId: '@fixture/embedded',
  pluginState: 'active',
  id: 'fixture-route',
  title: '夹具页面',
  icon: 'puzzle',
  slot: 'route',
  layout: 'workspace',
  lifecycle: 'runtime',
  execution: 'embedded',
};

function renderBranch(src: string | null, exportName: string | undefined) {
  const loadModule = vi.fn(async () => ({ [exportName ?? 'none']: () => undefined }));
  const onReady = vi.fn();
  render(
    <PluginSurfaceEmbedded
      exportName={exportName}
      fallback={<div data-testid="fallback" />}
      loadModule={loadModule}
      onFailure={vi.fn()}
      onReady={onReady}
      perform={vi.fn()}
      source={{}}
      src={src}
      surface={surface}
    />,
  );
  return { loadModule, onReady };
}

describe('PluginSurfaceEmbedded', () => {
  it.each([
    ['地址无效', null, 'mountPluginSurface'],
    ['会话没带导出名', 'topos-plugin://localhost/a.js', undefined],
  ])('%s 时只画降级态，不加载任何模块', (_label, src, exportName) => {
    const { loadModule } = renderBranch(src, exportName);

    expect(screen.getByTestId('fallback')).toBeTruthy();
    expect(document.querySelector('[data-plugin-surface]')).toBeNull();
    expect(loadModule).not.toHaveBeenCalled();
  });

  it('地址与导出名齐全时交给通用嵌入容器装载', async () => {
    const { loadModule, onReady } = renderBranch(
      'topos-plugin://localhost/a.js',
      'mountPluginSurface',
    );

    await waitFor(() => expect(onReady).toHaveBeenCalledTimes(1));
    expect(loadModule).toHaveBeenCalledWith('topos-plugin://localhost/a.js');
    expect(screen.queryByTestId('fallback')).toBeNull();
    expect(document.querySelector('[data-plugin-surface="fixture-route"]')).not.toBeNull();
  });
});
