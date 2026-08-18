/**
 * 插件卡片要说清**这是什么、它要什么、它给你什么**。
 *
 * 之前卡片上只有一个包名（`@topos/plugin-vision`）加一个启用按钮——用户据此判断不了
 * 要不要点那个按钮，而那一点等于一次授权。清单里这三样宿主早就传上来了
 * （`plugin.list` 回的 `name` / `capabilities` / `tools`），是界面丢掉了它们。
 *
 * 判据是结构标志，不断言文案。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { PluginPane } from '@/PluginPane.js';
import { pluginRowsOf } from '@/plugin-commands.js';

afterEach(() => {
  cleanup();
});

/** 宿主真回的形状（`plugin.list`），逐字段抄自 `control.ts`。 */
const WIRE = [
  {
    id: '@topos/plugin-vision',
    enabled: false,
    bundled: true,
    name: '视觉识别',
    description: '把工作区里的图片交给你自己配置的视觉模型。',
    capabilities: ['workspace-read', 'network'],
    tools: ['image_describe'],
  },
];

describe('插件卡片', () => {
  it('宿主传的名字、能力、工具都解析得出来——此前全被丢掉', () => {
    const [row] = pluginRowsOf(WIRE);

    expect([row?.name, row?.bundled]).toEqual(['视觉识别', true]);
    expect(row?.capabilities).toEqual(['workspace-read', 'network']);
    expect(row?.tools).toEqual(['image_describe']);
  });

  it('卡片上摆得出名字与它要的权限', () => {
    render(<PluginPane plugins={pluginRowsOf(WIRE)} />);

    const card = document.querySelector('[data-plugin="@topos/plugin-vision"]');
    expect(card?.querySelector('[data-plugin-name]')).not.toBeNull();
    expect(
      card?.querySelector('[data-plugin-capabilities]')?.getAttribute('data-plugin-capabilities'),
    ).toBe('workspace-read,network');
  });

  it('它会带来哪些工具也要摆出来——那是用户点下去真正得到的东西', () => {
    render(<PluginPane plugins={pluginRowsOf(WIRE)} />);

    expect(document.querySelector('[data-plugin-tools]')?.getAttribute('data-plugin-tools')).toBe(
      'image_describe',
    );
  });

  it('自带的那份标出来——它不是用户装的，来路要说清', () => {
    render(<PluginPane plugins={pluginRowsOf(WIRE)} />);

    expect(
      document
        .querySelector('[data-plugin="@topos/plugin-vision"]')
        ?.getAttribute('data-plugin-bundled'),
    ).toBe('true');
  });

  it('老宿主不回这些字段时照旧能画——只是少了几行', () => {
    const rows = pluginRowsOf([{ id: '@me/old', enabled: true }]);
    render(<PluginPane plugins={rows} />);

    expect(document.querySelector('[data-plugin="@me/old"]')).not.toBeNull();
    expect(document.querySelector('[data-plugin-capabilities]')).toBeNull();
  });
});

describe('接线：宿主回的插件真的画到页面上', () => {
  it('连上之后，自带插件出现在插件页', async () => {
    const { App } = await import('@/App.js');
    const { initialState } = await import('@/app-state.js');
    const { createFakeHost } = await import('./fake-host.js');
    const { waitFor } = await import('@testing-library/react');

    const host = createFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      host.calls.push({ method, ...(params === undefined ? {} : { params }) });
      if (method === 'workspace.list') {
        return [{ id: 'main', name: 'main' }];
      }
      if (method === 'plugin.list') {
        return WIRE;
      }
      return original(method, params);
    };

    render(<App bridge={host} initial={{ ...initialState(), route: 'connectors' }} />);

    await waitFor(() => {
      expect(document.querySelector('[data-tab="plugins"]')).not.toBeNull();
    });
    fireEvent.click(document.querySelector('[data-tab="plugins"]') as Element);

    await waitFor(() => {
      expect(document.querySelector('[data-plugin="@topos/plugin-vision"]')).not.toBeNull();
    });
    expect(document.querySelector('[data-plugin-tools]')).not.toBeNull();
  });
});
