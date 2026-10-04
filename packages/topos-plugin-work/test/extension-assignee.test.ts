/**
 * `WorkAssignee` 的开放形态（`topos-pluggable-core` D5）。
 *
 * 此前这个联合硬编码 `'job' | 'subagent' | 'member'`——**不开放它，team / subagent /
 * workflow 三块都搬不走**，因为它们各自往这个联合里塞了一支。
 *
 * 开放走的是**信封**（`{ kind: 'extension', extKind, params }`）而不是把 `kind` 放成
 * `string`：后者会让全仓每一处 `assignee.kind === 'member'` 的收窄当场失效，
 * 那不是把类型开放，那是把类型面拆掉。信封只加一支字面量判别支。
 *
 * 本文件钉住三件事：扩展执行者派得出去、漏注册照样报停摆、`self` / `user` 仍然
 * **不进停摆出口**（那是正常形态，不是事故——把两者合并正是这套机器当初要根治的 bug）。
 */
import { describe, expect, it } from 'vitest';

import {
  createWorkExecutorRegistry,
  decideWorkDispatch,
  dispatchKeyOf,
  type StalledWorkDispatch,
} from '@/executors';
import type { WorkAssignee, WorkItem } from '@/types';
import { buildWorkView } from '@/view';

const EXT_KIND = 'topos-workflow.stage';

function itemWith(assignee: WorkAssignee, id = 'w1'): WorkItem {
  return {
    id,
    title: '干一件活',
    status: 'in_progress',
    scope: 'session',
    assignee,
    origin: { kind: 'model' },
  };
}

function extensionAssignee(params: Record<string, unknown> = {}): WorkAssignee {
  return { kind: 'extension', extKind: EXT_KIND, params };
}

describe('扩展执行者', () => {
  it('派发键取 extKind，内置执行者仍然取 kind', () => {
    expect(dispatchKeyOf(extensionAssignee())).toBe(EXT_KIND);
    expect(dispatchKeyOf({ kind: 'job', command: 'ls' })).toBe('job');
    expect(dispatchKeyOf({ kind: 'self' })).toBe('self');
  });

  it('登记过执行体的扩展执行者真的被跑起来，且拿得到自己的 params', async () => {
    const seen: WorkItem[] = [];
    const registry = createWorkExecutorRegistry({
      onStalled: (stalled: StalledWorkDispatch) => {
        throw new Error(`这条用例不该停摆：${JSON.stringify(stalled)}`);
      },
    });
    registry.register(EXT_KIND, {
      start: (item) => {
        seen.push(item);
      },
    });
    const item = itemWith(extensionAssignee({ stage: '评审' }));

    const outcome = await registry.dispatch(item);

    expect(outcome).toEqual({ kind: 'started', workId: 'w1', assignee: EXT_KIND });
    expect(seen.map((one) => one.assignee)).toEqual([extensionAssignee({ stage: '评审' })]);
  });

  it('没登记执行体的扩展执行者报「漏注册」，并从停摆出口说出去——不许安静地停在进行中', async () => {
    const stalls: StalledWorkDispatch[] = [];
    const registry = createWorkExecutorRegistry({ onStalled: (one) => stalls.push(one) });

    const outcome = await registry.dispatch(itemWith(extensionAssignee()));

    expect(outcome).toMatchObject({
      kind: 'unregistered',
      workId: 'w1',
      assignee: EXT_KIND,
      item: { id: 'w1' },
    });
    expect(stalls).toEqual([outcome]);
  });

  it('两个扩展各注册各的，互不串台', async () => {
    const ran: string[] = [];
    const registry = createWorkExecutorRegistry({
      onStalled: () => {
        throw new Error('不该停摆');
      },
    });
    registry.register('a.one', {
      start: () => {
        ran.push('a');
      },
    });
    registry.register('b.two', {
      start: () => {
        ran.push('b');
      },
    });

    await registry.dispatch(itemWith({ kind: 'extension', extKind: 'b.two', params: {} }));

    expect(ran).toEqual(['b']);
    expect([...registry.registered()].sort()).toEqual(['a.one', 'b.two']);
  });

  it('`self` / `user` 照旧是「本来就没有执行体」，一条都不进停摆出口', async () => {
    const stalls: StalledWorkDispatch[] = [];
    const registry = createWorkExecutorRegistry({ onStalled: (one) => stalls.push(one) });

    const forSelf = await registry.dispatch(itemWith({ kind: 'self' }));
    const forUser = await registry.dispatch(itemWith({ kind: 'user' }, 'w2'));

    expect([forSelf, forUser]).toEqual([
      { kind: 'no-executor', workId: 'w1', assignee: 'self' },
      { kind: 'no-executor', workId: 'w2', assignee: 'user' },
    ]);
    expect(stalls).toEqual([]);
  });

  it('纯判定不碰任何执行体：同参两次结论逐字相同', () => {
    const assignee = extensionAssignee();

    expect(decideWorkDispatch(assignee, [EXT_KIND])).toEqual({
      kind: 'dispatch',
      assignee: EXT_KIND,
    });
    expect(decideWorkDispatch(assignee, [])).toEqual({ kind: 'unregistered', assignee: EXT_KIND });
  });
});

describe('扩展执行者进模型看得见的工作项视图', () => {
  it('视图里写明执行者是谁，取的是 extKind 而不是一句「未知」', () => {
    const view = buildWorkView([itemWith(extensionAssignee())]);

    // 判据是 extKind 出现在视图正文里：认不出执行者的项在模型眼里等于没有执行者，
    // 而它明明有一个——那正是 D5 之前 `workflow` 这类块搬不走的原因。
    expect(view.text).toContain(EXT_KIND);
  });
});
