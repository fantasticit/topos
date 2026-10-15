import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import {
  connectSurface,
  restoreMessageChannel,
  useTestMessageChannel,
  type TestPort,
} from '../fixtures/surface-port.js';
import { createFakeHost } from '../fake-host.js';

afterEach(() => {
  cleanup();
  restoreMessageChannel();
});

const SLOT = {
  key: 'fixture.model',
  label: '夹具模型',
  requirements: {
    anyOf: [{ purpose: 'chat', inputModalities: ['text'], outputModalities: ['text'] }],
  },
  profileId: null,
};

function pluginRow(
  id: string,
  title: string,
  surfaces: readonly Record<string, unknown>[],
  enablement: Record<string, unknown> = {},
) {
  return {
    id,
    version: '0.0.1',
    digest: `sha256:${id}`,
    source: 'bundled',
    state: 'active',
    capability: { key: id, title, description: '夹具。' },
    enablement: { enabled: true, selfEnabled: true, ...enablement },
    surfaces,
  };
}

const CATALOG = [
  pluginRow('@fixture/owner', '夹具插件', [
    {
      id: 'owner-config',
      title: '夹具配置',
      icon: 'gear',
      slot: 'settings',
      layout: 'page',
      lifecycle: 'runtime',
      settingsPlacement: 'plugin',
      execution: 'isolated',
    },
  ]),
  pluginRow('@fixture/modelled', '模型夹具', [], { models: [SLOT] }),
  pluginRow('@fixture/plain', '无配置夹具', []),
  pluginRow('@fixture/caller', '调用方', [
    {
      id: 'caller-page',
      title: '调用页',
      icon: 'calendar',
      slot: 'route',
      layout: 'page',
      lifecycle: 'runtime',
      execution: 'isolated',
    },
  ]),
];

function hostOf() {
  const bridge = createFakeHost();
  Object.defineProperty(bridge, 'previewOrigin', { value: 'http://127.0.0.1:43110' });
  const inner = bridge.call.bind(bridge);
  bridge.call = async (method, params) => {
    if (method === 'plugin.list') {
      return CATALOG;
    }
    if (method === 'plugin.surface.open') {
      const surfaceId = (params as { surfaceId?: string } | undefined)?.surfaceId ?? 'x';
      return {
        path: `/plugin-surface/opaque/dist/${surfaceId}.html`,
        nonce: `${surfaceId}-nonce`,
        sessionToken: `${surfaceId}-session`,
        generation: 1,
      };
    }
    return inner(method, params);
  };
  return bridge;
}

const OWNER = '@fixture/owner';

function openedConfig() {
  return { ...initialState(), route: 'plugins', pluginConfig: { pluginId: OWNER } };
}

describe('插件配置二级页：下钻与返回', () => {
  it('二级页替换列表、不弹窗；工作栏给出返回与面包屑', async () => {
    render(<App bridge={hostOf()} initial={openedConfig()} />);
    await waitFor(() =>
      expect(document.querySelector(`[data-plugin-config-page="${OWNER}"]`)).not.toBeNull(),
    );
    expect(document.querySelector('[data-capability-group]')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelector('[data-workbar-crumb-current]')?.textContent).toBe('夹具插件');
    expect(document.querySelector('iframe[data-plugin-surface="owner-config"]')).not.toBeNull();
  });

  it.each([
    ['工作栏返回按钮', '[data-workbar-back]'],
    ['面包屑「插件」', '[data-workbar-crumb-parent]'],
    ['侧栏「插件」', '[data-nav="catalog"]'],
  ])('%s 回到列表', async (_name, selector) => {
    render(<App bridge={hostOf()} initial={openedConfig()} />);
    await waitFor(() => expect(document.querySelector('[data-plugin-config-page]')).not.toBeNull());

    fireEvent.click(document.querySelector(selector) as Element);

    await waitFor(() => expect(document.querySelector('[data-plugin-config-page]')).toBeNull());
    await waitFor(() => expect(document.querySelector('[data-view="plugins"]')).not.toBeNull());
    expect(document.querySelector('[data-workbar-back]')).toBeNull();
  });

  it('Esc 不返回（场景 3.3）', async () => {
    render(<App bridge={hostOf()} initial={openedConfig()} />);
    await waitFor(() => expect(document.querySelector('[data-plugin-config-page]')).not.toBeNull());

    fireEvent.keyDown(document.querySelector('[data-plugin-config-page]') as Element, {
      key: 'Escape',
    });
    fireEvent.keyDown(document.body, { key: 'Escape' });

    expect(document.querySelector('[data-plugin-config-page]')).not.toBeNull();
  });
});

async function request(port: TestPort, requestId: string, capability: string, input: object) {
  const answer = new Promise<{ ok?: boolean; value?: unknown }>((resolve) => {
    const previous = port.onmessage;
    port.onmessage = (event) => {
      const data = event.data as {
        requestId?: string;
        outcome?: { ok?: boolean; value?: unknown };
      };
      if (data.requestId === requestId) {
        resolve(data.outcome ?? {});
      }
      previous?.(event);
    };
  });
  await act(async () => {
    port.postMessage({ kind: 'topos.surface.request', requestId, capability, input });
  });
  return answer;
}

describe('插件配置二级页：程序直达（navigation）', () => {
  it('targets 只含声明了配置能力的插件；open 句柄直达二级页，未声明的句柄不存在', async () => {
    useTestMessageChannel();
    render(<App bridge={hostOf()} initial={{ ...initialState(), route: 'caller-page' }} />);
    const port = await connectSurface('caller-page', { nonce: 'caller-page-nonce', generation: 1 });

    const targets = (await request(port, 't1', 'navigation.targets', {})).value as {
      targets: Record<string, string>;
    };
    const handles = Object.values(targets.targets);
    expect(handles).toContain('platform-route:plugin-config:@fixture/owner');
    expect(handles).toContain('platform-route:plugin-config:@fixture/modelled');
    expect(handles.some((one) => one.includes('@fixture/plain'))).toBe(false);

    const rejected = await request(port, 't2', 'navigation.open', {
      handle: 'platform-route:plugin-config:@fixture/plain',
    });
    expect(rejected.ok).toBe(false);
    expect(document.querySelector('[data-plugin-config-page]')).toBeNull();

    const accepted = await request(port, 't3', 'navigation.open', {
      handle: 'platform-route:plugin-config:@fixture/modelled',
    });
    expect(accepted.ok).toBe(true);
    await waitFor(() =>
      expect(
        document.querySelector('[data-plugin-config-page="@fixture/modelled"]'),
      ).not.toBeNull(),
    );
    expect(document.querySelector('[data-plugin-config-model-section]')).not.toBeNull();
  });
});
