import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PluginComposerAddons } from '@/app/composition/PluginComposerAddons.js';
import type { PluginCatalogRow } from '@/features/capabilities/data/index.js';

afterEach(cleanup);

function catalogOf(
  state: PluginCatalogRow['state'],
  composerPlacement?: 'top' | 'bottom',
): readonly PluginCatalogRow[] {
  return [
    {
      id: '@fixture/composer-addon',
      version: '1.0.0',
      digest: 'sha256:fixture',
      source: 'bundled',
      state,
      capability: { title: '输入区扩展', description: '测试夹具', icon: null },
      surfaces: [
        {
          pluginId: '@fixture/composer-addon',
          pluginState: state,
          id: 'composer-companion',
          title: '输入区伴随界面',
          icon: 'sparkle',
          slot: 'composer-addon',
          layout: 'inline',
          lifecycle: 'runtime',
          ...(composerPlacement === undefined ? {} : { composerPlacement }),
        },
      ],
    },
  ];
}

describe('目录声明的输入区扩展面', () => {
  it('框内扩展在首个高度上报前保留加载位，失败时展开错误态', async () => {
    let rejectOpen!: (error: Error) => void;
    const call = vi.fn(
      () =>
        new Promise<unknown>((_resolve, reject) => {
          rejectOpen = reject;
        }),
    );
    const { container } = render(
      <PluginComposerAddons
        bridge={{ previewOrigin: 'http://127.0.0.1:43110', call }}
        catalog={catalogOf('active', 'top')}
        placement="top"
      />,
    );

    const band = container.querySelector<HTMLElement>('[data-plugin-composer-addon]');
    expect(band?.style.height).toBe('64px');
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    rejectOpen(new Error('界面会话不可用'));
    await waitFor(() => expect(container.querySelector('[role="alert"]')).not.toBeNull());
    expect(band?.style.height).toBe('auto');
  });

  it('只按目录挂载已激活插件，并把当前会话作为通用上下文交给隔离界面', async () => {
    const call = vi.fn(async () => ({
      path: '/plugin-surface/opaque/dist/composer.html',
      nonce: 'surface-nonce',
      sessionToken: 'surface-session',
      generation: 1,
    }));
    const { container, rerender } = render(
      <PluginComposerAddons
        bridge={{ previewOrigin: 'http://127.0.0.1:43110', call }}
        catalog={catalogOf('disabled')}
        conversation={{ sessionId: 'session-1', title: '第一问', pulse: 7, phase: 'running' }}
      />,
    );

    expect(call).not.toHaveBeenCalled();
    rerender(
      <PluginComposerAddons
        bridge={{ previewOrigin: 'http://127.0.0.1:43110', call }}
        catalog={catalogOf('active')}
        conversation={{ sessionId: 'session-1', title: '第一问', pulse: 7, phase: 'running' }}
      />,
    );

    await waitFor(() =>
      expect(call).toHaveBeenCalledWith('plugin.surface.open', {
        pluginId: '@fixture/composer-addon',
        surfaceId: 'composer-companion',
      }),
    );
    expect(container.querySelector('[data-plugin-composer-addons]')).not.toBeNull();
    expect(
      container.querySelector('iframe[data-plugin-surface="composer-companion"]'),
    ).not.toBeNull();
  });
});
