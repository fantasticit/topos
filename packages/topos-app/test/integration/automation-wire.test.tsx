/**
 * 「定时任务」这一屏与宿主之间那条线**真的接上了没有**。
 *
 * 前一份用例（`automation-pane.test.tsx`）喂的是现成的替身，它证明得了组件会画，
 * 证明不了数据来得到——本仓有过实证：`orphanJobsOf` 有实现、有用例、有导出，
 * 全仓零调用者。这一份因此从 `App` 打起，走真的 `automation.*` 方法名。
 *
 * 另有一条同等要紧的**反向**断言：**没打开这一页时一次都不问**。它不只是省一次
 * 往返——`automation.list` 会在任务文档被手工改坏时抛错，而那时用户可能正在对话页，
 * 一个与他此刻做的事毫无关系的失败会跳到他脸上。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';

import { createFakeHost } from '../fake-host.js';

afterEach(cleanup);

const SEP1_0900Z = Date.UTC(2026, 8, 1, 9, 0);

const TASK = {
  taskId: 'daily-report',
  name: '每日晨报',
  enabled: true,
  workspaceId: 'ws-1',
  prompt: '汇总昨天的进展。',
  approvedMode: 'workspace-write',
  timeZone: 'Asia/Shanghai',
  graceSeconds: 300,
  effectiveRange: { fromDate: null, untilDate: null },
  trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
};

/** 宿主今天的诚实答案：没有任何东西会执行这些任务。 */
const NO_SERVICE = {
  state: 'unavailable',
  detail: '当前版本尚未提供执行定时任务的后台服务。',
};

function hostWithAutomation(
  answers: Readonly<Record<string, unknown>>,
): ReturnType<typeof createFakeHost> {
  const host = createFakeHost();
  const inner = host.call.bind(host);
  host.call = async (method, params) => {
    const fallback = await inner(method, params);
    return method in answers ? answers[method] : fallback;
  };
  return host;
}

describe('取数走的是宿主真有的那几条方法', () => {
  it('打开这一页就把任务与它的运行记录取回来画上', async () => {
    const host = hostWithAutomation({
      'automation.list': {
        tasks: [{ task: TASK, nextRun: { state: 'scheduled', atEpochMs: SEP1_0900Z } }],
        scheduler: NO_SERVICE,
      },
      'automation.runs': {
        taskId: TASK.taskId,
        runs: [
          {
            taskId: TASK.taskId,
            windowKey: 'daily-report@1',
            at: SEP1_0900Z,
            status: 'skipped',
            detail: '后台服务当时未运行，本次触发已跳过。',
            task: TASK,
          },
        ],
        scheduler: NO_SERVICE,
      },
    });

    render(<App bridge={host} initial={{ ...initialState(), route: 'automation' }} />);

    await waitFor(() => {
      expect(document.querySelector('[data-automation-task="daily-report"]')).not.toBeNull();
    });
    /*
     * **指一条任务的那一格叫 `taskId`，不叫 `id`。** 宿主 `automation-rpc.ts` 上逐字
     * 写着这条；发错键得到的是一条"指向你明明填了的字段"的参数错，而那种错最难查。
     */
    expect(host.calls.filter((one) => one.method === 'automation.runs')).toEqual([
      { method: 'automation.runs', params: { taskId: 'daily-report' } },
    ]);
  });

  /** 宿主说没有后台服务，这一屏就得把它说出来——这条线断了，谎言正是从这里进来的。 */
  it('宿主报的"后台服务在不在"一路走到屏幕上', async () => {
    const host = hostWithAutomation({
      'automation.list': { tasks: [], scheduler: NO_SERVICE },
    });

    render(<App bridge={host} initial={{ ...initialState(), route: 'automation' }} />);

    await waitFor(() => {
      expect(
        document
          .querySelector('[data-automation-service]')
          ?.getAttribute('data-automation-service'),
      ).toBe('unavailable');
    });
  });

  it('取数失败时屏幕上是失败，不是一片"还没有定时任务"', async () => {
    const host = createFakeHost();
    const inner = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'automation.list') {
        throw new Error('任务文档解析失败。');
      }
      return inner(method, params);
    };

    render(<App bridge={host} initial={{ ...initialState(), route: 'automation' }} />);

    await waitFor(() => {
      expect(document.querySelector('[data-automation-error]')).not.toBeNull();
    });
    expect(document.querySelector('[data-automation-empty="tasks"]')).toBeNull();
  });
});

describe('没打开这一页就一次都不问', () => {
  it('停在起始页时不发 automation.* 的任何一条', async () => {
    const host = hostWithAutomation({ 'automation.list': { tasks: [], scheduler: NO_SERVICE } });

    render(<App bridge={host} />);

    await waitFor(() => {
      expect(host.calls.some((one) => one.method === 'workspace.list')).toBe(true);
    });
    expect(host.calls.filter((one) => one.method.startsWith('automation.'))).toEqual([]);
  });
});
