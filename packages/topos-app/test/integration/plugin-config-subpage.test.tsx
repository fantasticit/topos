import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

const MODEL_PROFILE = {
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
};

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
    if (method === 'workspace.list') {
      return [{ id: 'main', name: 'main' }];
    }
    if (method === 'desktop.settings') {
      return { nameSkipped: true, workspaceId: 'main' };
    }
    if (method === 'model.list') {
      return { currentId: null, channels: [], profiles: [MODEL_PROFILE] };
    }
    if (method === 'plugin.set-model') {
      bridge.calls.push({ method, params });
      return CATALOG;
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
    await waitFor(() =>
      expect(document.querySelector('iframe[data-plugin-surface="owner-config"]')).not.toBeNull(),
    );
  });

  it.each([
    ['工作栏返回按钮', '[data-workbar-back]'],
    ['面包屑「插件」', '[data-workbar-crumb-parent]'],
    ['侧栏「插件」', '[data-nav="catalog"]'],
  ])('%s 回到列表', async (_name, selector) => {
    render(<App bridge={hostOf()} initial={openedConfig()} />);
    await waitFor(() => expect(document.querySelector('[data-plugin-config-page]')).not.toBeNull());

    fireEvent.click(document.querySelector(selector) as Element);

    // 配置页离开后隐藏保留（不再卸载），列表回到前台。
    await waitFor(() => expect(visibleConfigPage()).toBeNull());
    await waitFor(() => expect(document.querySelector('[data-view="plugins"]')).not.toBeNull());
    expect(document.querySelector('[data-workbar-back]')).toBeNull();
  });

  it('返回列表再进入同一配置页：仍是同一个 iframe，不再打开会话', async () => {
    const bridge = hostOf();
    const opens: string[] = [];
    const call = bridge.call;
    bridge.call = async (method, params) => {
      if (method === 'plugin.surface.open') {
        opens.push(String((params as { surfaceId?: unknown } | undefined)?.surfaceId));
      }
      return call(method, params);
    };
    render(<App bridge={bridge} initial={{ ...openedConfig(), workspaceId: 'main' }} />);
    const frame = await waitFor(() => {
      const found = document.querySelector('iframe[data-plugin-surface="owner-config"]');
      expect(found).not.toBeNull();
      return found as Element;
    });
    fireEvent.click(document.querySelector('[data-workbar-back]') as Element);
    await waitFor(() => expect(visibleConfigPage()).toBeNull());
    expect(frame.isConnected).toBe(true);

    fireEvent.click(await waitFor(() => document.querySelector(opener(OWNER)) as Element));
    await waitFor(() => expect(visibleConfigPage()).not.toBeNull());
    expect(document.querySelector('iframe[data-plugin-surface="owner-config"]')).toBe(frame);
    expect(opens.filter((id) => id === 'owner-config')).toHaveLength(1);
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

const opener = (pluginId: string) => `[data-plugin-config-open="${pluginId}"]` as const;

describe('插件配置二级页：卡片入口', () => {
  it('点卡片上的「配置」进入二级页，无弹窗；返回后焦点回到那颗按钮', async () => {
    render(<App bridge={hostOf()} initial={{ ...initialState(), route: 'plugins' }} />);
    const button = await waitFor(() => {
      const node = document.querySelector<HTMLElement>(opener(OWNER));
      expect(node).not.toBeNull();
      return node as HTMLElement;
    });

    fireEvent.click(button);

    await waitFor(() =>
      expect(document.querySelector(`[data-plugin-config-page="${OWNER}"]`)).not.toBeNull(),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(document.querySelector('[data-workbar-back]') as Element);
    await waitFor(() => expect(document.activeElement).toBe(document.querySelector(opener(OWNER))));
  });

  it('没有配置能力的插件照常占一行，不摆「配置」；同一插件至多一个入口', async () => {
    render(<App bridge={hostOf()} initial={{ ...initialState(), route: 'plugins' }} />);
    await waitFor(() => expect(document.querySelector(opener(OWNER))).not.toBeNull());

    expect(document.querySelector('[data-capability-package="@fixture/plain"]')).not.toBeNull();
    expect(document.querySelector(opener('@fixture/plain'))).toBeNull();
    const ids = [...document.querySelectorAll('[data-plugin-config-open]')].map((node) =>
      node.getAttribute('data-plugin-config-open'),
    );
    expect(new Set(ids).size).toBe(ids.length);
    expect(document.querySelector('[data-capability-model-config]')).toBeNull();
  });

  it('只有模型槽的插件：二级页的「模型」一节里选择并保存，真的报给宿主', async () => {
    const bridge = hostOf();
    render(<App bridge={bridge} initial={{ ...initialState(), route: 'plugins' }} />);
    fireEvent.click(
      await waitFor(() => {
        const node = document.querySelector(opener('@fixture/modelled'));
        expect(node).not.toBeNull();
        return node as Element;
      }),
    );
    await waitFor(() =>
      expect(document.querySelector('[data-plugin-config-model-section]')).not.toBeNull(),
    );

    /* 可写的前提是宿主动作已就绪：此前选择器停用、也没有保存按钮。 */
    await waitFor(() =>
      expect(document.querySelector('[data-plugin-config-model-save]')).not.toBeNull(),
    );
    await userEvent.click(
      document.querySelector('[data-capability-model-select] [role="combobox"]') as Element,
    );
    await userEvent.click(
      await screen.findByText('甲端点', { selector: '.ant-select-item-option-content' }),
    );
    await userEvent.click(document.querySelector('[data-plugin-config-model-save]') as Element);

    await waitFor(() => {
      const call = bridge.calls.find((one) => one.method === 'plugin.set-model');
      expect(call?.params).toMatchObject({
        pluginId: '@fixture/modelled',
        key: 'fixture.model',
        profileId: 'p1',
      });
    });
  });
});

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
    expect(visibleConfigPage()).toBeNull();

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

/** 此刻显示着的配置二级页；保留层里隐藏的那些不算。 */
function visibleConfigPage(): Element | null {
  return (
    [...document.querySelectorAll('[data-plugin-config-page]')].find(
      (page) => page.closest('[hidden]') === null,
    ) ?? null
  );
}
