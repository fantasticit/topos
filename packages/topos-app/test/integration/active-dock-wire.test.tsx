/**
 * **Wire**：`ActiveDock` 真的接进了 `App` 的对话页，不是一个只有单测认识的孤儿组件
 * （`rules/tdd-workflow.md`「Wire 阶段」）。挂载点是 `Shell` 里 `.stage` 内、
 * `state.route === 'transcript'` 那个分支，见 `src/App.tsx`。
 */
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import type { ServerFrame } from '@topos/core/protocol';
import { pluginEventType } from '@topos/plugin-contract';

import { createFakeHost } from '../fake-host.js';
import {
  activityDisplayOf,
  activityRows,
  FIXTURE_OWNER,
  fixtureAnchorOf,
} from '../fixtures/plugin-activity.js';

afterEach(cleanup);

const running = activityRows([{ key: 'item:a', status: 'running' }]);
const settled = activityRows([{ key: 'item:a', status: 'done' }]);

function openInspector(): void {
  fireEvent.click(document.querySelector('[data-inspector-toggle]') as HTMLElement);
}

describe('活跃条目浮坞接进对话页', () => {
  it('转录页且有活跃条目时，面板挂在 App 渲染出的 DOM 里', () => {
    render(
      <App
        initial={{ ...initialState(), route: 'transcript', currentSessionId: 'a' }}
        transcript={{ lastSeq: 1, seen: new Set<string>(), rows: running }}
      />,
    );
    openInspector();
    expect(document.querySelector('[data-active-dock], [data-active-dock-badge]')).not.toBeNull();
    expect(document.querySelector('[data-active-dock-badge]')).toBeNull();
    expect(document.querySelector('[data-team-activity-badge]')).toBeNull();
  });

  it('转录页没有活跃条目时不出现面板', () => {
    render(
      <App
        initial={{ ...initialState(), route: 'transcript', currentSessionId: 'a' }}
        transcript={{
          lastSeq: 1,
          seen: new Set<string>(),
          rows: settled,
        }}
      />,
    );
    openInspector();
    expect(document.querySelector('[data-active-dock], [data-active-dock-badge]')).toBeNull();
  });

  it('不在转录页时不出现面板，哪怕转录里有活跃条目', () => {
    render(
      <App
        initial={{ ...initialState(), route: 'files-page', currentSessionId: 'a' }}
        transcript={{ lastSeq: 1, seen: new Set<string>(), rows: running }}
      />,
    );
    expect(document.querySelector('[data-active-dock], [data-active-dock-badge]')).toBeNull();
  });
});

/**
 * **整条真通路**：宿主发一帧命名空间扩展帧（线上原形 `{ type, display }`）→ `applyEnvelope`
 * 折进当前会话的转录 → `App` → `AppShell` → `ActiveDock`。owner 由平台从事件类型解析；
 * 同 (owner, key) 后到的帧原位替换，最新描述符是终态时那一行离开面板。
 */
function activityFrame(seq: number, status: string): ServerFrame {
  const type = pluginEventType(FIXTURE_OWNER, 'activity');
  return {
    v: 2,
    runId: 'r1',
    seq,
    ts: seq,
    kind: 'event',
    event: { type, display: activityDisplayOf({ key: 'item:w-9', status }) },
  } as unknown as ServerFrame;
}

/**
 * 一台**已经配置好**的机器：有称呼、有工作区、有模型。三样齐了引导页才不出现
 * （`onboarding-steps.ts` 的 `missingSteps`），而引导页盖住整屏时对话页压根没渲染。
 */
function configuredHost(): ReturnType<typeof createFakeHost> {
  const host = createFakeHost();
  const original = host.call.bind(host);
  host.call = async (method, params) => {
    if (method === 'workspace.list') {
      return [{ id: 'main', name: 'main' }];
    }
    if (method === 'model.list') {
      return { currentId: 'p1', profiles: [{ id: 'p1', displayName: '主模型' }] };
    }
    if (method === 'desktop.settings') {
      return { nameSkipped: true, workspaceId: 'main' };
    }
    return original(method, params);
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

describe('活动面板接的是插件活动描述符', () => {
  it('宿主推来的活动帧进面板；后到的终态帧把它撤下', async () => {
    // jsdom 缺省视口（1024）窄于面板的折叠断点，那时面板收成一枚徽章、一行都不渲染。
    Object.defineProperty(window, 'innerWidth', {
      writable: true,
      configurable: true,
      value: 1600,
    });
    const host = configuredHost();
    render(
      <App
        initial={{ ...initialState(), route: 'transcript', currentSessionId: 'a' }}
        bridge={host}
      />,
    );
    await waitUntil(() => document.querySelector('[data-onboarding]') === null);
    openInspector();
    const row = `[data-dock-row="${fixtureAnchorOf('item:w-9')}"]`;
    expect(document.querySelector(row)).toBeNull();

    await act(async () => {
      host.emit({ type: 'frame', sessionId: 'a', frame: activityFrame(1, 'blocked') });
    });
    expect(document.querySelector(row)).not.toBeNull();

    await act(async () => {
      host.emit({ type: 'frame', sessionId: 'a', frame: activityFrame(2, 'done') });
    });
    expect(document.querySelector(row)).toBeNull();
  });
});
