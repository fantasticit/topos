/**
 * 设置弹窗里的插件那一格（U16，design §23.13 A-01 / A-03 / A-04）穿过真实的 `AppSettings`：
 * 目录里声明 `pane` 的合成插件出现在指定分组；界面打不开时右栏换成失败态并可重试；
 * 插件停用后整格撤下、回落到同组第一格并给出一次性提示，再点一格提示消失。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AppSettings } from '@/app/composition/AppSettings.js';
import { initialState } from '@/app/composition/app-state.js';
import { pluginCatalogRowsOf } from '@/features/capabilities/data/index.js';
import {
  connectSurface,
  requestDismiss,
  restoreMessageChannel,
  useTestMessageChannel,
} from '@/../test/fixtures/surface-port';

afterEach(() => {
  cleanup();
  restoreMessageChannel();
});

const KEY = 'plugin:fixture.alpha:alpha-settings';

function catalogIn(state: string) {
  return pluginCatalogRowsOf([
    {
      id: 'fixture.alpha',
      version: '0.0.1',
      digest: 'fixture:alpha',
      source: 'bundled',
      state,
      capability: { title: '甲', description: '夹具', icon: null },
      surfaces: [
        {
          id: 'alpha-settings',
          title: '甲能力',
          icon: 'gear',
          slot: 'settings',
          layout: 'panel',
          lifecycle: 'runtime',
          settingsPlacement: 'pane',
          settingsGroup: 'model',
          description: '甲能力的一行说明',
        },
      ],
    },
  ]);
}

function settingsWith(state: string, call: (method: string) => Promise<unknown>) {
  return (
    <AppSettings
      scheme={initialState().scheme}
      dispatch={() => undefined}
      models={[]}
      onSaveName={() => undefined}
      pluginCatalog={catalogIn(state)}
      pluginPlatform={{ bridge: { call } }}
    />
  );
}

const paneButton = (key: string) =>
  document.querySelector(`[data-settings-pane="${key}"]`) as HTMLElement | null;

describe('设置弹窗里的插件那一格', () => {
  it('进声明的平台分组，表头用界面自带的标题与说明', () => {
    render(settingsWith('active', async () => new Promise(() => undefined)));

    expect(paneButton(KEY)?.getAttribute('data-settings-pane-group')).toBe('model');
    fireEvent.click(paneButton(KEY) as HTMLElement);
    expect(document.querySelector('[data-settings-header]')?.textContent).toContain(
      '甲能力的一行说明',
    );
    expect(document.querySelector('[data-plugin-settings-pane="alpha-settings"]')).not.toBeNull();
  });

  it('界面打不开：右栏换成失败态，重试再开一次', async () => {
    const call = vi.fn(async () => {
      throw new Error('unavailable');
    });
    render(settingsWith('active', call));
    fireEvent.click(paneButton(KEY) as HTMLElement);

    await waitFor(() => {
      expect(document.querySelector('[data-plugin-settings-failed]')).not.toBeNull();
    });
    expect(document.querySelector('[data-settings-header]')?.textContent).toContain('甲能力');
    const opened = call.mock.calls.length;
    fireEvent.click(document.querySelector('[data-plugin-settings-retry]') as HTMLElement);
    await waitFor(() => {
      expect(call.mock.calls.length).toBeGreaterThan(opened);
    });
  });

  it('弹窗内切走后返回已就绪插件栏目，保留界面与会话且隐藏期间退出键盘导航', async () => {
    useTestMessageChannel();
    const call = vi.fn(async (method: string) =>
      method === 'plugin.surface.open'
        ? {
            path: '/plugin-surface/opaque/dist/settings.html',
            nonce: 'settings-nonce',
            sessionToken: 'settings-session',
            generation: 1,
          }
        : {},
    );
    render(
      <AppSettings
        dispatch={() => undefined}
        models={[]}
        onSaveName={() => undefined}
        pluginCatalog={catalogIn('active')}
        pluginPlatform={{ bridge: { previewOrigin: 'http://127.0.0.1:43110', call } }}
      />,
    );
    fireEvent.click(paneButton(KEY) as HTMLElement);
    await connectSurface('alpha-settings', { nonce: 'settings-nonce', generation: 1 });
    const frame = document.querySelector<HTMLIFrameElement>(
      'iframe[data-plugin-surface="alpha-settings"]',
    );
    expect(frame).not.toBeNull();
    fireEvent.load(frame as HTMLIFrameElement);
    await waitFor(() =>
      expect(frame?.closest('[data-surface-ready]')?.getAttribute('data-surface-ready')).toBe(
        'true',
      ),
    );
    fireEvent.click(paneButton('user') as HTMLElement);
    expect(frame?.closest('[hidden]')).not.toBeNull();
    expect(frame?.closest('[inert]')).not.toBeNull();
    fireEvent.click(paneButton(KEY) as HTMLElement);
    expect(document.querySelector('iframe[data-plugin-surface="alpha-settings"]')).toBe(frame);
    expect(frame?.closest('[data-surface-ready]')?.getAttribute('data-surface-ready')).toBe('true');
    expect(document.querySelector('[data-surface-state="loading"]')).toBeNull();
    expect(call.mock.calls.filter(([method]) => method === 'plugin.surface.open')).toHaveLength(1);
  });

  it('带指定栏目重开：落在这次指定的那一格，不沿用上次停留的插件栏目', () => {
    const bridge = { call: async () => new Promise(() => undefined) };
    const view = (open: boolean, initialPane?: 'model') => (
      <AppSettings
        open={open}
        {...(initialPane === undefined ? {} : { initialPane })}
        dispatch={() => undefined}
        models={[]}
        onSaveName={() => undefined}
        pluginCatalog={catalogIn('active')}
        pluginPlatform={{ bridge }}
      />
    );
    const { rerender } = render(view(true));
    fireEvent.click(paneButton(KEY) as HTMLElement);
    expect(paneButton(KEY)?.getAttribute('data-active')).toBe('true');

    rerender(view(false));
    rerender(view(true, 'model'));
    expect(paneButton('model')?.getAttribute('data-active')).toBe('true');
    expect(paneButton(KEY)?.getAttribute('data-active')).toBe('false');
  });

  it('插件停用：整格撤下，回落到同组第一格并给一次性提示；再点一格提示消失', async () => {
    const call = async () => new Promise(() => undefined);
    const view = render(settingsWith('active', call));
    fireEvent.click(paneButton(KEY) as HTMLElement);

    view.rerender(settingsWith('disabled', call));

    await waitFor(() => {
      expect(document.querySelector('[data-settings-notice]')?.textContent).toContain('甲能力');
    });
    expect(paneButton(KEY)).toBeNull();
    expect(paneButton('model')?.getAttribute('data-active')).toBe('true');
    expect(document.querySelector('[data-plugin-settings-pane]')).toBeNull();

    fireEvent.click(paneButton('user') as HTMLElement);
    expect(document.querySelector('[data-settings-notice]')).toBeNull();
  });

  it('焦点在插件界面里按 Esc（界面未认领）：与键盘 Esc 走同一条关闭通道', async () => {
    useTestMessageChannel();
    const dispatch = vi.fn();
    render(
      <AppSettings
        scheme={initialState().scheme}
        dispatch={dispatch}
        models={[]}
        onSaveName={() => undefined}
        pluginCatalog={catalogIn('active')}
        pluginPlatform={{
          bridge: {
            previewOrigin: 'http://127.0.0.1:43110',
            call: async (method: string) =>
              method === 'plugin.surface.open'
                ? {
                    path: '/plugin-surface/opaque/dist/settings.html',
                    nonce: 'settings-nonce',
                    sessionToken: 'settings-session',
                    generation: 1,
                  }
                : {},
          },
        }}
      />,
    );
    fireEvent.click(paneButton(KEY) as HTMLElement);
    const port = await connectSurface('alpha-settings', { nonce: 'settings-nonce', generation: 1 });
    await requestDismiss(port, 'r1');
    expect(dispatch.mock.calls).toEqual([[{ type: 'close-settings' }]]);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(dispatch.mock.calls[1]).toEqual(dispatch.mock.calls[0]);
  });
});

it('同owner配置声明提供直达动作并携带来源设置栏', () => {
  const dispatch = vi.fn();
  render(
    <AppSettings
      dispatch={dispatch}
      pluginCatalog={catalogIn('active')}
      pluginConfigs={[
        {
          pluginId: 'fixture.alpha',
          title: '甲',
          settings: null,
          models: [],
          capability: null,
          active: true,
        },
      ]}
      pluginPlatform={{ bridge: { call: async () => new Promise(() => undefined) } }}
    />,
  );
  fireEvent.click(paneButton(KEY) as HTMLElement);
  const action = document.querySelector('[data-settings-open-config]');
  expect(action).not.toBeNull();
  fireEvent.click(action as HTMLElement);
  expect(dispatch).toHaveBeenCalledWith({
    type: 'open-plugin-config',
    pluginId: 'fixture.alpha',
    returnSettings: { pane: KEY, title: '甲能力' },
  });
});
