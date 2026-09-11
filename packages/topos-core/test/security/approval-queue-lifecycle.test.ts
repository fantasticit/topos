import { expect, it, vi } from 'vitest';
import { createApprovalGate } from '@/security/approval';
import { approvalCommandDigest } from '@/security/approval-policy-gate';
import type { ApprovalOutcome, ApprovalSubject } from '@/security/types';
import type { ApprovalRule } from '@/security/approval-policy';

function subject(command = 'Get-Content a'): ApprovalSubject {
  return {
    callId: command,
    toolName: 'PowerShell',
    input: { command },
    effect: 'process',
    target: {
      kind: 'command',
      shell: 'powershell',
      cwd: 'C:/project',
      sandboxMode: 'workspace-write',
      commandHash: approvalCommandDigest(command),
    },
  };
}

it('策略准备期间已有另一项发布授权，即使入队时队列为空仍重新裁决', async () => {
  let entered!: () => void;
  let release!: () => void;
  const validating = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const resume = new Promise<void>((resolve) => {
    release = resolve;
  });
  const rules: ApprovalRule[] = [];
  let ids = 0;
  let prompts = 0;
  const gate = createApprovalGate({
    ids: () => `approval-${++ids}`,
    policy: {
      load: async () => ({ mode: 'strict', modeSource: 'user-default', rules: [...rules] }),
      validateSelection: async (candidate) => {
        if (candidate.id.startsWith('approval-2:')) {
          entered();
          await resume;
        }
      },
      prepareSelection: async (candidate) => ({
        ruleId: 'shared',
        publish: async () => {
          rules.push({
            id: 'shared',
            scope: 'workspace',
            effect: 'allow',
            enabled: true,
            createdAt: '2026-09-10T00:00:00Z',
            matcher: candidate.matcher!,
          });
        },
      }),
    },
    permission: async (request) => {
      prompts += 1;
      await validating;
      return {
        type: 'permission',
        decision: 'allowed-once',
        candidateId: request.candidates!.find(
          (candidate) =>
            candidate.action === 'allow' &&
            candidate.scope === 'workspace' &&
            candidate.matcher?.kind === 'command-pattern',
        )!.id,
      };
    },
  });
  const first = gate.authorize(subject('Get-Content a'));
  const second = gate.authorize(subject('Get-Content b'));
  await first;
  release();
  expect(await second).toMatchObject({ decisionSource: 'allow-rule', approvalId: 'approval-2' });
  expect(prompts).toBe(1);
});

it('已取消的敏感审批仍记录请求和裁决，并保留策略与目标', async () => {
  const signal = AbortSignal.abort();
  const audited: ApprovalOutcome[] = [];
  let requests = 0;
  let prompts = 0;
  const gate = createApprovalGate({
    signal,
    policy: {
      load: async () => ({ mode: 'strict', modeSource: 'user-default', rules: [] }),
      audit: {
        requested: async () => {
          requests += 1;
          return 'audit';
        },
        resolved: async (outcome) => {
          audited.push(outcome);
        },
      },
    },
    permission: async () => {
      prompts += 1;
      return { type: 'permission', decision: 'allowed-once' };
    },
  });
  const outcome = await gate.authorize(subject());
  expect(outcome).toMatchObject({
    decision: 'cancelled',
    cause: 'aborted',
    mode: 'strict',
    modeSource: 'user-default',
    decisionSource: 'mode-policy',
    evaluatedTarget: subject().target,
  });
  expect(requests).toBe(1);
  expect(audited).toEqual([outcome]);
  expect(prompts).toBe(0);
});

it('已取消但不需要审批的读取仍保留原有无需审批结论', async () => {
  const gate = createApprovalGate({ signal: AbortSignal.abort() });
  expect(
    await gate.authorize({ callId: 'read', toolName: 'Read', input: {}, effect: 'read' }),
  ).toMatchObject({ decision: 'allowed-once', cause: 'not-required' });
});

it('显式关闭超时仍可通过取消运行结束排队审批', async () => {
  const controller = new AbortController();
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const gate = createApprovalGate({
    timeoutMs: 0,
    signal: controller.signal,
    timer: () => {
      throw new Error('不应启动计时器');
    },
    policy: { load: async () => ({ mode: 'strict', modeSource: 'user-default', rules: [] }) },
    permission: async () => {
      entered();
      return new Promise(() => {});
    },
  });
  const outcomes = Promise.all([
    gate.authorize(subject('Get-Content a')),
    gate.authorize(subject('Get-Content b')),
  ]);
  await started;
  controller.abort();
  expect((await outcomes).map((outcome) => outcome.cause)).toEqual(['aborted', 'aborted']);
});

it('无需排队的审批只读取策略和分配编号一次', async () => {
  let loads = 0;
  let ids = 0;
  const gate = createApprovalGate({
    ids: () => `approval-${++ids}`,
    policy: {
      load: async () => {
        loads += 1;
        return { mode: 'strict', modeSource: 'user-default', rules: [] };
      },
    },
    permission: async () => ({ type: 'permission', decision: 'allowed-once' }),
  });
  const outcomes = [
    await gate.authorize(subject('Get-Content a')),
    await gate.authorize(subject('Get-Content b')),
  ];
  expect(outcomes.map((outcome) => outcome.approvalId)).toEqual(['approval-1', 'approval-2']);
  expect(loads).toBe(2);
});

it('并发审批从入队计时，无人应答时不会按队列长度倍增超时', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const controller = new AbortController();
  let complete = false;
  let prompts = 0;
  const gate = createApprovalGate({
    timeoutMs: 100,
    signal: controller.signal,
    policy: { load: async () => ({ mode: 'strict', modeSource: 'user-default', rules: [] }) },
    permission: async () => {
      prompts += 1;
      return new Promise(() => {});
    },
  });
  const pending = Promise.all(
    ['a', 'b', 'c'].map((name) => gate.authorize(subject(`Get-Content ${name}`))),
  ).then((outcomes) => {
    complete = true;
    return outcomes;
  });
  try {
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(100);
    expect(complete).toBe(true);
    expect((await pending).map((outcome) => outcome.cause)).toEqual([
      'timeout',
      'timeout',
      'timeout',
    ]);
    expect(prompts).toBe(1);
  } finally {
    controller.abort();
    await pending;
    vi.useRealTimers();
  }
});

it('前一项耗时从后一项的剩余人工等待预算中扣除', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const controller = new AbortController();
  let answer!: (value: import('@/security/types').PermissionAnswer) => void;
  let prompts = 0;
  let complete = false;
  const firstAnswer = new Promise<import('@/security/types').PermissionAnswer>((resolve) => {
    answer = resolve;
  });
  const gate = createApprovalGate({
    timeoutMs: 100,
    signal: controller.signal,
    policy: { load: async () => ({ mode: 'strict', modeSource: 'user-default', rules: [] }) },
    permission: async () => {
      prompts += 1;
      return prompts === 1 ? firstAnswer : new Promise(() => {});
    },
  });
  const pending = Promise.all([
    gate.authorize(subject('Get-Content a')),
    gate.authorize(subject('Get-Content b')),
  ]).then((outcomes) => {
    complete = true;
    return outcomes;
  });
  try {
    await vi.advanceTimersByTimeAsync(60);
    answer({ type: 'permission', decision: 'allowed-once' });
    await vi.advanceTimersByTimeAsync(40);
    expect(complete).toBe(true);
    expect((await pending).map((outcome) => outcome.cause)).toEqual(['answered', 'timeout']);
    expect(prompts).toBe(2);
  } finally {
    controller.abort();
    await pending;
    vi.useRealTimers();
  }
});
