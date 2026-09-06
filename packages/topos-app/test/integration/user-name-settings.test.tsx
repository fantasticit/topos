/**
 * **称呼要改得回来。**
 *
 * 引导页问过一次，但那是唯一一次：填错了、改主意了、或者当初点了「先跳过」，
 * 就再也没有第二个入口——而引导页在数据齐了之后**按定义不再出现**，所以它不是入口。
 *
 * 判据落在设置页里那一格上，以及它按下去走的那条 RPC：与引导页写的必须是同一份数据
 * （`desktop.remember-name`），另起一条的话两处会各记各的。
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { createFakeHost } from '../fake-host.js';

afterEach(cleanup);

interface Call {
  readonly method: string;
  readonly params: Record<string, unknown> | undefined;
}

const READY = {
  'workspace.list': [{ id: 'ws1', name: 'ws1' }],
  'model.list': {
    profiles: [{ id: 'm1', displayName: 'm1', baseUrl: 'x', model: 'y' }],
    currentId: 'm1',
  },
  'desktop.settings': { displayName: '老赵', workspaceId: 'ws1' },
};

/** 「个人」那一格的导航按钮。判据是 `data-settings-pane`，不是文案。 */
async function paneButton(): Promise<HTMLElement> {
  return waitFor(() => {
    const found = document.querySelector('[data-settings-pane="user"]');
    if (found === null) {
      throw new Error('设置里没有「个人」这一格');
    }
    return found as HTMLElement;
  });
}

/** 称呼输入框。antd 的 `Input` 把自定义属性放在真正的 `input` 上。 */
function nameInput(): HTMLInputElement {
  return document.querySelector('input[data-user-name-input]') as HTMLInputElement;
}

function renderApp(answers: Record<string, unknown>, calls: Call[]) {
  const host = createFakeHost();
  const inner = host.call.bind(host);
  const bridge = {
    ...host,
    async call(method: string, params?: Record<string, unknown>) {
      calls.push({ method, params });
      return method in answers ? answers[method] : inner(method, params);
    },
  } as unknown as HostBridge;
  render(<App initial={{ ...initialState(), overlay: 'settings' }} bridge={bridge} />);
}

describe('设置里的称呼', () => {
  it('摆得出这一格，且填的是已经存着的那个名字', async () => {
    renderApp(READY, []);

    await userEvent.click(await paneButton());

    expect(nameInput().value).toBe('老赵');
  });

  it('改完保存走的是引导页那条 RPC——两处不许各记各的', async () => {
    const calls: Call[] = [];
    renderApp(READY, calls);

    await userEvent.click(await paneButton());
    await userEvent.clear(nameInput());
    await userEvent.type(nameInput(), '老李');
    await userEvent.click(screen.getByText('保存'));

    await waitFor(() => {
      const saved = calls.filter((one) => one.method === 'desktop.remember-name').at(-1);
      expect(saved?.params).toEqual({ displayName: '老李' });
    });
  });

  it('名字**删得掉**：保存钮按"改没改"来禁用，不按"填没填"', async () => {
    const calls: Call[] = [];
    renderApp(READY, calls);

    await userEvent.click(await paneButton());
    await userEvent.clear(nameInput());
    await userEvent.click(screen.getByText('保存'));

    await waitFor(() => {
      const saved = calls.filter((one) => one.method === 'desktop.remember-name').at(-1);
      // 空串是合法答案（"不用称呼我"）。按"填没填"禁用的话，这一步的按钮是灰的。
      expect(saved?.params).toEqual({ displayName: '' });
    });
  });
});
