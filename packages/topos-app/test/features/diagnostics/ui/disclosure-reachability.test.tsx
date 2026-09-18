/**
 * 诊断页那两处折叠：**一组失败的各次记录**与**一次运行的条目**。
 *
 * 两处本来就是 `aria-expanded` 的受控结构，这一轮只是把正文补上高度过渡。补过渡有个
 * 硬前提：**那一段在收合两个状态里都得在场**——收起那一帧内容若先从 DOM 里消失，
 * `grid-template-rows` 没有中间态可插值，收回去那一下会直接蹦掉。于是这两处从
 * 条件渲染改成了「收起时挂 `inert`」（各次记录常驻；一次运行的条目懒挂载、点过就不卸）。
 *
 * 这份用例守的正是换法之后的可达性：**在场不等于可达**。收起时它必须对读屏与 Tab
 * 都不可达，否则就是一堆看不见却收得到焦点的按钮。**一个字的文案、一个色值都不断。**
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SessionReplayRun } from '@topos/core/observability';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { FailureGroup } from '@/features/diagnostics/model/failure-groups.js';
import type { RunRecord } from '@/features/diagnostics/model/run-ledger.js';
import { FailureGroupList } from '@/features/diagnostics/ui/FailureGroupList.js';
import { ReplayRunCard } from '@/features/diagnostics/ui/ReplayRunCard.js';

afterEach(cleanup);

const TODAY = Date.UTC(2026, 0, 2);

function runRecord(runId: string, finishedAt: number): RunRecord {
  return { sessionId: 's1', runId, status: 'error', errorCode: 'ECONNRESET', finishedAt };
}

/** 两次以上才会缺省收起——只有一次时摊开，为看一条记录多点一下只剩碍事。 */
function twoFailures(): FailureGroup {
  return {
    key: 'error/ECONNRESET',
    status: 'error',
    errorCode: 'ECONNRESET',
    runs: [runRecord('r2', 2_000), runRecord('r1', 1_000)],
    firstAt: 1_000,
    lastAt: 2_000,
  };
}

function replayRun(): SessionReplayRun {
  return {
    runId: 'r1',
    status: 'ok',
    turns: 1,
    warnings: [],
    entries: [{ seq: 1, kind: 'user', text: '往哪走？', attachments: 0 }],
  } as SessionReplayRun;
}

/** 触发器声称自己控着哪一块，那一块就得真的在文档里——悬空引用读屏软件读不出来。 */
function controlledBy(toggle: HTMLElement): HTMLElement {
  const id = toggle.getAttribute('aria-controls') ?? '';
  const found = document.getElementById(id);
  if (found === null) {
    throw new Error(`aria-controls 指向的容器不存在：${id}`);
  }
  return found;
}

function toggleOf(hook: string): HTMLElement {
  return document.querySelector(`[${hook}]`) as HTMLElement;
}

describe('一组失败的各次记录', () => {
  it('收起时记录在场但不可达，展开后可达', async () => {
    render(<FailureGroupList groups={[twoFailures()]} today={TODAY} onInspect={vi.fn()} />);
    const toggle = toggleOf('aria-expanded');
    const body = controlledBy(toggle);

    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    // 在场——高度过渡要它在；但整块挂着 `inert`，读屏与 Tab 都进不去。
    expect(body.querySelectorAll('[data-failed-run]')).toHaveLength(2);
    expect(body.hasAttribute('inert')).toBe(true);

    await userEvent.click(toggle);

    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(body.hasAttribute('inert')).toBe(false);
  });

  it('键盘也开得了：空格键翻转这一组', async () => {
    render(<FailureGroupList groups={[twoFailures()]} today={TODAY} onInspect={vi.fn()} />);
    const toggle = toggleOf('aria-expanded');
    toggle.focus();

    await userEvent.keyboard('[Space]');

    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(controlledBy(toggle).hasAttribute('inert')).toBe(false);
  });
});

describe('一次运行的条目', () => {
  /**
   * **没点开过的那几次一行都不渲染。** 一条聊了两小时的会话有几十次运行，一进场把
   * 每一次的条目都挂上去是几千行 DOM，而用户九成九只点开一两次。
   */
  it('缺省收起时条目不挂载，也不可达', () => {
    render(<ReplayRunCard run={replayRun()} index={0} defaultOpen={false} sandboxRemedy="" />);
    const toggle = toggleOf('data-replay-run-toggle');
    const body = controlledBy(toggle);

    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(body.querySelectorAll('[data-replay-entry]')).toHaveLength(0);
    expect(body.hasAttribute('inert')).toBe(true);
  });

  /** 点过一次就不再卸载：收回去那一下要有内容可插值，否则高度直接蹦掉。 */
  it('点开之后条目挂上，再收回去仍在场但不可达', async () => {
    render(<ReplayRunCard run={replayRun()} index={0} defaultOpen={false} sandboxRemedy="" />);
    const toggle = toggleOf('data-replay-run-toggle');
    const body = controlledBy(toggle);

    await userEvent.click(toggle);
    expect(body.querySelectorAll('[data-replay-entry]')).toHaveLength(1);
    expect(body.hasAttribute('inert')).toBe(false);

    await userEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(body.querySelectorAll('[data-replay-entry]')).toHaveLength(1);
    expect(body.hasAttribute('inert')).toBe(true);
  });
});
