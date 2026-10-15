/**
 * 输入框用量入口的判断那一半（从 App 迁入，design §23.11）：何时重算、数怎么留、上报什么。
 *
 * 这些性质此前由 App 的 `context-usage-popover` / `context-usage-wire` 用例守着；搬进 owner
 * 之后平台只画圆环，判断全在这里。
 */
import { describe, expect, it } from 'vitest';

import {
  createUsageController,
  revisionOf,
  usageOf,
  usageReport,
  type UsageState,
} from '@/surface/usage-model';

const USAGE = {
  estimatedTokens: 50,
  limitTokens: 200,
  limitSource: 'configured',
  unsizedBlobs: 0,
  parts: [{ kind: 'conversation', estimatedTokens: 50 }],
};

interface Pending {
  readonly params: { workspaceId: string; sessionId: string };
  resolve(value: unknown): void;
  reject(error: Error): void;
}

function fixture(workspace: { readonly id?: string } = { id: 'w1' }) {
  const workspaceId = workspace.id;
  const calls: Pending[] = [];
  const states: UsageState[] = [];
  const controller = createUsageController({
    workspaceId: () => workspaceId,
    read: (params) =>
      new Promise((resolve, reject) => {
        calls.push({ params, resolve, reject });
      }),
    onChange: (state) => states.push(state),
  });
  return { controller, calls, states };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('重算的时机', () => {
  it('打开一条会话就问一次——关着也要有数，环才不会恒为 0', () => {
    const { controller, calls } = fixture();
    controller.conversation({ sessionId: 's1', phase: 'idle' });

    expect(calls.map((call) => call.params)).toEqual([{ workspaceId: 'w1', sessionId: 's1' }]);
  });

  it('会话没变时，问多少次会话事实都不再重算', () => {
    const { controller, calls } = fixture();
    for (let index = 0; index < 5; index += 1) {
      controller.conversation({ sessionId: 's1', phase: 'idle' });
    }

    expect(calls).toHaveLength(1);
  });

  it('审批来回不触发重算，忙 / 停翻转才算——一轮固定两次', () => {
    const { controller, calls } = fixture();
    controller.conversation({ sessionId: 's1', phase: 'idle' });
    for (const phase of ['running', 'needs-input', 'running', 'needs-input', 'running', 'idle']) {
      controller.conversation({ sessionId: 's1', phase });
    }

    expect(calls).toHaveLength(3);
    expect(revisionOf('needs-input')).toBe(revisionOf('running'));
    expect(revisionOf('error')).toBe(revisionOf('idle'));
  });

  it('点开那一下重取，关上那一下不取', () => {
    const { controller, calls } = fixture();
    controller.conversation({ sessionId: 's1', phase: 'idle' });
    controller.visible(false);
    controller.visible(true);
    controller.visible(true);
    controller.visible(false);

    expect(calls).toHaveLength(2);
  });

  it('不知道工作区时不发问', () => {
    const { controller, calls } = fixture({});
    controller.conversation({ sessionId: 's1', phase: 'idle' });

    expect(calls).toEqual([]);
  });
});

describe('手上的数怎么留', () => {
  it('刷新时不清已有那份，新数到了再换——清了就又塌回加载态', async () => {
    const { controller, calls, states } = fixture();
    controller.conversation({ sessionId: 's1', phase: 'idle' });
    calls[0]?.resolve(USAGE);
    await settle();
    controller.visible(true);

    expect(controller.state().usage?.estimatedTokens).toBe(50);
    calls[1]?.resolve({ ...USAGE, estimatedTokens: 80 });
    await settle();
    expect(
      states.flatMap((state) => (state.usage === undefined ? [] : [state.usage.estimatedTokens])),
    ).toEqual([50, 80]);
    // 两次有数之间没有一帧退回「没数」。
    expect(states.slice(1).every((state) => state.usage !== undefined)).toBe(true);
  });

  it('换会话清掉旧值，旧会话晚到的回答也不能覆盖新会话', async () => {
    const { controller, calls } = fixture();
    controller.conversation({ sessionId: 's1', phase: 'idle' });
    controller.conversation({ sessionId: 's2', phase: 'idle' });
    calls[0]?.resolve(USAGE);
    await settle();

    expect(controller.state().usage).toBeUndefined();
    calls[1]?.resolve({ ...USAGE, estimatedTokens: 120 });
    await settle();
    expect(controller.state().usage?.estimatedTokens).toBe(120);
    expect(calls.map((call) => call.params.sessionId)).toEqual(['s1', 's2']);
  });

  it('上一条会话的数在换会话那一刻就作废，不等新会话的回答', async () => {
    const { controller, calls } = fixture();
    controller.conversation({ sessionId: 's1', phase: 'idle' });
    calls[0]?.resolve(USAGE);
    await settle();
    controller.conversation({ sessionId: 's2', phase: 'idle' });

    expect(controller.state().usage).toBeUndefined();
  });

  it('读取失败如实标出，再点开能重试', async () => {
    const { controller, calls } = fixture();
    controller.conversation({ sessionId: 's1', phase: 'idle' });
    calls[0]?.reject(new Error('端点不可用'));
    await settle();

    expect(controller.state().failed).toBe(true);
    controller.visible(true);
    calls[1]?.resolve(USAGE);
    await settle();
    expect(controller.state()).toEqual({ usage: usageOf(USAGE), failed: false });
  });
});

describe('上报给平台的两格', () => {
  it('进度是比例且封顶为 1；还没有数时只报读屏名', () => {
    expect(usageReport(usageOf(USAGE)).progress).toBe(0.25);
    expect(usageReport(usageOf({ ...USAGE, estimatedTokens: 999 })).progress).toBe(1);
    expect(usageReport(undefined).progress).toBeUndefined();
    expect(usageReport(undefined).label.length).toBeGreaterThan(0);
  });

  it('坏数据读回成可画的形状：上限非正按 1，认不出的分类丢弃', () => {
    const usage = usageOf({ limitTokens: 0, parts: [{ kind: 'x' }, { kind: 'tools' }] });

    expect(usage.limitTokens).toBe(1);
    expect(usage.parts).toEqual([{ kind: 'tools', estimatedTokens: 0 }]);
  });
});
