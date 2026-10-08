/**
 * **Wire**：`ActiveDock` 真的接进了 `App` 的对话页，不是一个只有单测认识的孤儿组件
 * （`rules/tdd-workflow.md`「Wire 阶段」）。挂载点是 `Shell` 里 `.stage` 内、
 * `state.route === 'transcript'` 那个分支，见 `src/App.tsx`。
 */
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import type { ServerFrame } from '@topos/core/protocol';
import type { WorkItemView } from '@topos/plugin-work/wire';

import { createFakeHost } from '../fake-host.js';
import { WORK_DELTA_EVENT } from '@topos/plugin-work/wire';

afterEach(cleanup);

const runningTask: GuiRow = {
  id: 'task-1',
  kind: 'task',
  seq: 1,
  frozen: false,
  preview: '注册插件',
  status: 'in_progress',
};

function openInspector(): void {
  fireEvent.click(document.querySelector('[data-inspector-toggle]') as HTMLElement);
}

describe('活跃条目浮坞接进对话页', () => {
  it('转录页且有活跃条目时，面板挂在 App 渲染出的 DOM 里', () => {
    render(
      <App
        initial={{ ...initialState(), route: 'transcript', currentSessionId: 'a' }}
        transcript={{ lastSeq: 1, seen: new Set<string>(), rows: [runningTask] }}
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
          rows: [{ ...runningTask, status: 'completed' }],
        }}
      />,
    );
    openInspector();
    expect(document.querySelector('[data-active-dock], [data-active-dock-badge]')).toBeNull();
  });

  it('不在转录页时不出现面板，哪怕转录里有活跃条目', () => {
    render(
      <App
        initial={{ ...initialState(), route: 'library', currentSessionId: 'a' }}
        transcript={{ lastSeq: 1, seen: new Set<string>(), rows: [runningTask] }}
      />,
    );
    expect(document.querySelector('[data-active-dock], [data-active-dock-badge]')).toBeNull();
  });
});

/**
 * **半条 Wire 的另一半。** `work-tree.ts` + `LiveState.workTrees` 落地那一轮如实记着
 * 「写侧接线是真的，读侧还没有消费者」——这一条就是那个消费者，它走的是整条真通路：
 * 宿主发一帧 `work.delta` → `applyEnvelope` 折进 `workTrees` → `App` 取当前会话那棵
 * → `AppShell` → `ActiveDock`。
 *
 * 判据刻意落在**这条会话一行都没建过的那一项**上：`resetRows` 明写没见过的项不建行，
 * 所以它在 `TranscriptState.rows` 里一定没有。它出现在面板上，就证明面板吃的确实是
 * 工作项树，而不是渲染流——**对一个只接了 `rows` 的实现，这条当场红**。
 */
function baselineFrame(items: readonly WorkItemView[]): ServerFrame {
  return {
    v: 2,
    runId: 'r1',
    seq: 1,
    ts: 1,
    kind: 'event',
    event: { type: WORK_DELTA_EVENT, reset: true, added: items },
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

describe('活动面板接的是工作项树', () => {
  it('工作区基线不作为当前活动，当前会话实际推进后才显示', async () => {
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
    await act(async () => {
      host.emit({
        type: 'frame',
        sessionId: 'a',
        frame: baselineFrame([
          {
            id: 'w-9',
            title: '整理上一轮的结论',
            status: 'in_progress',
            scope: 'workspace',
            assignee: 'self',
          },
        ]),
      });
    });
    // 仅同步工作区基线，不代表这条对话参与了该任务。
    expect(document.querySelector('[data-dock-target="task-w-9"]')).toBeNull();
    expect(document.querySelector('[data-dock-row="task-w-9"]')).toBeNull();
    await act(async () => {
      host.emit({
        type: 'frame',
        sessionId: 'a',
        frame: {
          v: 2,
          runId: 'r1',
          seq: 2,
          ts: 2,
          kind: 'event',
          event: {
            type: WORK_DELTA_EVENT,
            changed: [
              {
                id: 'w-9',
                title: '整理上一轮的结论',
                status: 'blocked',
                scope: 'workspace',
                assignee: 'self',
              },
            ],
          },
        } as unknown as ServerFrame,
      });
    });
    expect(document.querySelector('[data-dock-row="task-w-9"]')).not.toBeNull();
  });
});
