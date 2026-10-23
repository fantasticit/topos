/**
 * **Wire**：后台进程那一节真的接到了屏幕上，不是一个只有单测认识的孤儿组件
 * （`control/rules/tdd-workflow.md`「Wire 阶段」；本仓真出现过「有实现、有用例、有导出，
 * 全仓零调用者」）。
 *
 * 这一份钉的是整条链：`App` → `AppWorkspace` 的 `useBackgroundProcesses` →
 * `ConversationWorkspace` → `ActiveDock` → `BackgroundProcessList`，中间任何一段
 * 断掉这里都红。
 *
 * **两种形态各钉一条**：通用面板与团队面板挂的是同一个组件，但「挂上去了没有」
 * 是两回事——本仓的教训正是其中一处被改好了而另一处没有。
 */
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';

import { createFakeHost } from '../fake-host.js';

afterEach(cleanup);

const COMMAND = 'pnpm --filter @topos/app dev --host 127.0.0.1 --port 5173';

/** jsdom 缺省视口（1024）窄于面板的折叠断点，那时面板收成一枚徽章、一行都不渲染。 */
function widenViewport(): void {
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1600 });
}

function hostWithProcesses(
  processes: readonly Record<string, unknown>[],
): ReturnType<typeof createFakeHost> {
  const host = createFakeHost();
  const original = host.call.bind(host);
  host.call = async (method, params) => {
    /*
     * **先让原件跑一遍**：记账（`host.calls`）住在它里面，跳过它的话
     * 「这条方法有没有被调过」就问不出来——而那正是 Wire 要钉的东西。
     */
    const base = await original(method, params);
    if (method === 'workspace.list') {
      return [{ id: 'main', name: 'main' }];
    }
    if (method === 'model.list') {
      return { currentId: 'p1', profiles: [{ id: 'p1', displayName: '主模型' }] };
    }
    if (method === 'desktop.settings') {
      return { nameSkipped: true, workspaceId: 'main' };
    }
    if (method === 'session.background.list') {
      return { processes };
    }
    return base;
  };
  return host;
}

/** 轮询等一个条件成立。**tick 是轮询节拍，不是"睡 N 毫秒再断言"**。 */
async function waitUntil(predicate: () => boolean): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > 5_000) {
      throw new Error('等待条件超时');
    }
    await act(async () => {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 10);
      });
    });
  }
}

async function openInspector(): Promise<void> {
  await waitUntil(() => document.querySelector('[data-inspector-toggle]') !== null);
  fireEvent.click(document.querySelector('[data-inspector-toggle]') as HTMLElement);
}

describe('后台进程那一节接进对话页', () => {
  it('这条会话上有后台进程时，命令原样出现在 App 渲染出的 DOM 里', async () => {
    widenViewport();
    const host = hostWithProcesses([
      { id: 'bg_1', command: COMMAND, status: 'running', startedAt: Date.now() - 60_000 },
    ]);

    render(
      <App
        initial={{ ...initialState(), route: 'transcript', currentSessionId: 'a' }}
        bridge={host}
      />,
    );

    await openInspector();
    await waitUntil(() => document.querySelector('[data-background-command]') !== null);
    expect(document.querySelector('[data-background-command]')?.textContent).toBe(COMMAND);
    // 这一节自己就足以让面板立起来——活跃条目一条都没有。
    expect(document.querySelector('[data-active-dock]')).not.toBeNull();
    expect(document.querySelector('[data-dock-row]')).toBeNull();
  });

  it('停止那颗按钮点下去，请求真的送到了宿主，且点名了会话与进程', async () => {
    widenViewport();
    const host = hostWithProcesses([
      { id: 'bg_1', command: COMMAND, status: 'running', startedAt: Date.now() - 60_000 },
    ]);

    render(
      <App
        initial={{ ...initialState(), route: 'transcript', currentSessionId: 'a' }}
        bridge={host}
      />,
    );
    await openInspector();
    await waitUntil(() => document.querySelector('[data-background-stop]') !== null);
    await act(async () => {
      (document.querySelector('[data-background-stop]') as HTMLElement).click();
    });
    await act(async () => {
      (document.querySelector('[data-background-confirm-stop]') as HTMLElement).click();
    });

    await waitUntil(() => host.calls.some((one) => one.method === 'session.background.kill'));
    const killed = host.calls.find((one) => one.method === 'session.background.kill');
    expect(killed?.params).toEqual({ sessionId: 'a', processId: 'bg_1' });
  });

  it('这条会话上一条后台进程都没有时，这一节一个节点都不渲染', async () => {
    widenViewport();
    const host = hostWithProcesses([]);

    render(
      <App
        initial={{ ...initialState(), route: 'transcript', currentSessionId: 'a' }}
        bridge={host}
      />,
    );

    await waitUntil(() => host.calls.some((one) => one.method === 'session.background.list'));
    expect(document.querySelector('[data-background-section]')).toBeNull();
  });

  it('列举点名的是当前那条会话，不让宿主去猜', async () => {
    widenViewport();
    const host = hostWithProcesses([]);

    render(
      <App
        initial={{ ...initialState(), route: 'transcript', currentSessionId: 'a' }}
        bridge={host}
      />,
    );

    await waitUntil(() => host.calls.some((one) => one.method === 'session.background.list'));
    expect(host.calls.find((one) => one.method === 'session.background.list')?.params).toEqual({
      sessionId: 'a',
    });
  });
});
