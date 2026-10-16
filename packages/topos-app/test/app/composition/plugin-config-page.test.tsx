import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PluginConfigPage } from '@/app/composition/PluginConfigPage.js';
import type { PluginCatalogSurface } from '@/features/capabilities/data/index.js';
import type { PluginConfigEntry } from '@/features/capabilities/data/index.js';
import type { ListedModel } from '@/platform/host/contracts/model-listings.js';
import {
  connectSurface,
  restoreMessageChannel,
  useTestMessageChannel,
} from '@/../test/fixtures/surface-port';

afterEach(() => {
  cleanup();
  restoreMessageChannel();
});

const PLUGIN_ID = '@fixture/config-owner';

function settingsSurface(extra: Partial<PluginCatalogSurface> = {}): PluginCatalogSurface {
  return {
    pluginId: PLUGIN_ID,
    pluginState: 'active',
    id: 'fixture-config',
    title: '夹具配置',
    icon: 'gear',
    slot: 'settings',
    layout: 'page',
    lifecycle: 'runtime',
    settingsPlacement: 'plugin',
    execution: 'embedded',
    ...extra,
  };
}

const SLOT = {
  key: 'fixture.model',
  label: '夹具模型',
  requirements: {
    anyOf: [{ purpose: 'chat', inputModalities: ['text'], outputModalities: ['text'] }],
  },
  profileId: null,
} as const;

const MODEL: ListedModel = {
  id: 'p1',
  channelId: 'c1',
  channelDisplayName: '渠道',
  displayName: '甲端点',
  remoteModelId: 'm',
  purpose: 'chat',
  inputModalities: ['text'],
  outputModalities: ['text'],
  defaults: { purpose: 'chat' },
  references: [],
} as unknown as ListedModel;

function entryOf(extra: Partial<PluginConfigEntry> = {}): PluginConfigEntry {
  return {
    pluginId: PLUGIN_ID,
    title: '夹具插件',
    settings: settingsSurface(),
    models: [],
    capability: null,
    active: true,
    ...extra,
  };
}

const SESSIONS = {
  embedded: {
    path: '/plugin-surface/opaque/dist/surface.js',
    nonce: 'n',
    sessionToken: 's',
    generation: 1,
    execution: 'embedded',
    exportName: 'mountPluginSurface',
  },
  isolated: {
    path: '/plugin-surface/opaque/dist/settings.html',
    nonce: 'iso-nonce',
    sessionToken: 'iso-session',
    generation: 1,
  },
} as const;

function bridgeOf(execution: 'embedded' | 'isolated') {
  const call = vi.fn(async (method: string) =>
    method === 'plugin.surface.open' ? SESSIONS[execution] : {},
  );
  return {
    call,
    bridge: {
      previewOrigin: 'http://127.0.0.1:43110',
      call,
      attach() {},
      subscribe: () => () => {},
      close() {},
      closed: new Promise<void>(() => undefined),
    },
  };
}

function appearancePort() {
  return {
    tokens: vi.fn(() => ({ ok: true })),
    installThemePack: vi.fn(),
    applyTheme: vi.fn(),
    previewThemePack: vi.fn(),
    clearPreview: vi.fn(),
  };
}

describe('插件配置二级页：内容组成', () => {
  it('只有插件自己的配置界面：不弹窗，没有「模型」一节，焦点落进页面', async () => {
    const { bridge } = bridgeOf('embedded');
    const mount = vi.fn(async (element: HTMLElement) => {
      element.textContent = '插件内容';
      return () => undefined;
    });
    render(
      <PluginConfigPage
        entry={entryOf()}
        models={[]}
        host={{ bridge, loadModule: vi.fn(async () => ({ mountPluginSurface: mount })) }}
      />,
    );

    await waitFor(() =>
      expect(document.querySelector('[data-plugin-surface]')?.textContent).toContain('插件内容'),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelector('[data-plugin-config-model-section]')).toBeNull();
    const page = document.querySelector('[data-plugin-config-page]');
    expect(page?.getAttribute('data-plugin-config-page')).toBe(PLUGIN_ID);
    expect(document.activeElement).toBe(page);
  });

  it('模型与插件界面都有：「模型」一节在前（场景 3.7）', async () => {
    const { bridge } = bridgeOf('embedded');
    render(
      <PluginConfigPage
        entry={entryOf({ models: [SLOT] })}
        models={[MODEL]}
        host={{
          bridge,
          loadModule: vi.fn(async () => ({
            mountPluginSurface: async (element: HTMLElement) => {
              element.textContent = '插件内容';
              return () => undefined;
            },
          })),
        }}
      />,
    );

    await waitFor(() => expect(document.querySelector('[data-plugin-surface]')).not.toBeNull());
    const model = document.querySelector('[data-plugin-config-model-section]') as Element;
    const surface = document.querySelector('[data-plugin-surface]') as Element;
    expect(model.compareDocumentPosition(surface) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('只有模型槽：只出「模型」一节，不加载任何插件界面', () => {
    const { bridge, call } = bridgeOf('embedded');
    render(
      <PluginConfigPage
        entry={entryOf({ settings: null, models: [SLOT] })}
        models={[MODEL]}
        host={{ bridge }}
      />,
    );

    expect(document.querySelector('[data-plugin-config-model-section]')).not.toBeNull();
    expect(call).not.toHaveBeenCalledWith('plugin.surface.open', expect.anything());
  });

  it('模型选择保存时报出「哪个插件、哪一格、指到哪」', async () => {
    const onSetModel = vi.fn(() => true);
    render(
      <PluginConfigPage
        entry={entryOf({ settings: null, models: [SLOT] })}
        models={[MODEL]}
        onSetModel={onSetModel}
        host={{}}
      />,
    );

    await userEvent.click(
      document.querySelector('[data-capability-model-select] [role="combobox"]') as Element,
    );
    await userEvent.click(
      [...document.querySelectorAll('.ant-select-item-option')].find(
        (one) => one.textContent === '甲端点',
      ) as Element,
    );
    expect(onSetModel).not.toHaveBeenCalled();
    await userEvent.click(document.querySelector('[data-plugin-config-model-save]') as Element);
    expect(onSetModel).toHaveBeenCalledWith(PLUGIN_ID, 'fixture.model', 'p1');
  });

  it('只读（没给写入口）：不出保存，选择器禁用', () => {
    render(
      <PluginConfigPage
        entry={entryOf({ settings: null, models: [SLOT] })}
        models={[MODEL]}
        host={{}}
      />,
    );

    expect(document.querySelector('[data-plugin-config-model-save]')).toBeNull();
    expect(
      document
        .querySelector('[data-capability-model-select]')
        ?.classList.contains('ant-select-disabled'),
    ).toBe(true);
  });

  it('插件未启用：不挂载插件界面，原因对辅助技术可读', () => {
    const { bridge, call } = bridgeOf('embedded');
    render(<PluginConfigPage entry={entryOf({ active: false })} models={[]} host={{ bridge }} />);

    expect(call).not.toHaveBeenCalledWith('plugin.surface.open', expect.anything());
    expect(screen.getByRole('status').textContent?.length).toBeGreaterThan(0);
  });
});

describe('插件配置二级页：embedded 与 isolated 一视同仁', () => {
  it('embedded：收到外观端口；界面请求收起（Esc）被明确拒绝，不借机返回列表', async () => {
    const { bridge } = bridgeOf('embedded');
    const appearance = appearancePort();
    let dismissed: unknown;
    render(
      <PluginConfigPage
        entry={entryOf()}
        models={[]}
        host={{
          bridge,
          appearance,
          loadModule: vi.fn(async () => ({
            mountPluginSurface: async (
              _element: HTMLElement,
              client: { call(method: string, input?: object): Promise<unknown> },
            ) => {
              await client.call('appearance.tokens');
              dismissed = await client.call('surface.dismiss').catch(() => 'rejected');
              return () => undefined;
            },
          })),
        }}
      />,
    );

    await waitFor(() => expect(appearance.tokens).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(dismissed).toBeDefined());
    expect(dismissed).toBe('rejected');
  });

  it('isolated：同样收到外观端口；界面请求收起同样被明确拒绝', async () => {
    useTestMessageChannel();
    const { bridge } = bridgeOf('isolated');
    const appearance = appearancePort();
    render(
      <PluginConfigPage
        entry={entryOf({ settings: settingsSurface({ execution: 'isolated' }) })}
        models={[]}
        host={{ bridge, appearance }}
      />,
    );

    const port = await connectSurface('fixture-config', { nonce: 'iso-nonce', generation: 1 });
    const outcomes: { requestId?: string | undefined; ok?: boolean | undefined }[] = [];
    port.onmessage = (event) => {
      const data = event.data as { requestId?: string; outcome?: { ok?: boolean } };
      outcomes.push({ requestId: data.requestId, ok: data.outcome?.ok });
    };
    await act(async () => {
      port.postMessage({
        kind: 'topos.surface.request',
        requestId: 'r-appearance',
        capability: 'appearance.tokens',
        input: {},
      });
      port.postMessage({
        kind: 'topos.surface.request',
        requestId: 'r-dismiss',
        capability: 'surface.dismiss',
        input: {},
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await waitFor(() => expect(appearance.tokens).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(outcomes.find((one) => one.requestId === 'r-dismiss')).toBeDefined(),
    );
    expect(outcomes.find((one) => one.requestId === 'r-dismiss')?.ok).toBe(false);
  });
});

describe('插件配置二级页：加载失败', () => {
  it('失败态在页内，给出重试；重试重新载入', async () => {
    const { bridge } = bridgeOf('embedded');
    const loadModule = vi.fn(async () => {
      throw new Error('载入失败');
    });
    render(<PluginConfigPage entry={entryOf()} models={[]} host={{ bridge, loadModule }} />);

    await waitFor(() =>
      expect(document.querySelector('[data-plugin-config-retry]')).not.toBeNull(),
    );
    expect(screen.getByRole('alert')).not.toBeNull();
    const before = loadModule.mock.calls.length;
    fireEvent.click(document.querySelector('[data-plugin-config-retry]') as Element);
    await waitFor(() => expect(loadModule.mock.calls.length).toBeGreaterThan(before));
  });
});
