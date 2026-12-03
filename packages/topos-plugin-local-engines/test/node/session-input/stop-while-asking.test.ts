/**
 * 审批卡停着时按停止（P1-h × P3-D 的组合）。
 *
 * 两套语义要同时成立：卡停着时任务状态通知不把相位改回运行中（P3-D）；按停后任务一取消就落盘为
 * `cancelled`，但相位要等原生回合真正结束（`waitTask` 返回）才回空闲（P1-h）。停止会撤回审批卡，
 * 卡收起后相位回到运行中，直到回合结束才落空闲，且空闲之后不再被改回运行中。
 */
import { afterEach, expect, it, vi } from 'vitest';

import type {
  PluginPermissionAnswer,
  PluginSessionControl,
  PluginSessionInputContext,
} from '@topos/plugin-node-api';

import { engineProfile, externalEngineOf } from '@/engine/engines.js';
import type { ProviderPermissionRequest } from '@/ports.js';
import { bindExternalSession } from '@/session-binding.js';
import type { ExternalTask } from '@/task-types.js';
import type { ExternalHostFacade } from '@/node/host-runtime.js';
import { createExternalSessionInputs } from '@/node/session-input/index.js';

import { ownerSessionFixture } from '@test/node/owner-session-fixture.js';

const claude = externalEngineOf('claude-cli')!;

const REQUEST: ProviderPermissionRequest = {
  callId: '1:toolu-1',
  toolName: '执行命令',
  category: 'command',
  input: { command: 'ls' },
  violation: {
    kind: 'command.exact',
    command: 'ls',
    cwd: '/w',
    shell: 'bash',
    sandboxMode: 'workspace-write',
  },
};

function taskOf(overrides: Partial<ExternalTask> = {}): ExternalTask {
  return {
    id: 'task-1',
    sessionId: 'parent',
    ownerSessionId: 'parent',
    workspaceId: 'workspace',
    profile: engineProfile(claude, 'claude-opus-4-8'),
    access: { level: 'workspace-write' },
    revision: 1,
    status: 'running',
    queue: [],
    ...overrides,
  } as unknown as ExternalTask;
}

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

it('审批卡停着时按停止：卡被撤回，相位等回合结束才回空闲，之后不再改回运行中', async () => {
  const fixture = await ownerSessionFixture('stop-while-asking');
  cleanup = fixture.close;
  const phases: string[] = [];
  const stops = new Map<string, (reason: string) => void>();
  const owned = new Set<string>();
  const control = {
    adopt: (session) => void owned.add(session.sessionId),
    owns: (session) => owned.has(session.sessionId),
    setPhase: (_session, phase) => void phases.push(phase),
    ask: async () => ({ outcome: 'cancelled' }),
    askPermission: (_session, _request, options) =>
      new Promise<PluginPermissionAnswer>((resolve) => {
        options?.signal?.addEventListener('abort', () =>
          resolve({
            decision: 'cancelled',
            cause: 'withdrawn',
            modelText: '',
            input: REQUEST.input,
            recordExecution: async () => 'not-required',
          } as unknown as PluginPermissionAnswer),
        );
      }),
    tools: () => {
      throw new Error('本用例不取会话工具访问');
    },
    onStop(session, listener) {
      stops.set(session.sessionId, listener);
      return () => stops.delete(session.sessionId);
    },
    publishQueue: () => undefined,
    settled: async () => undefined,
  } as PluginSessionControl;

  // 原生回合：取消只打断本轮（撤回审批卡），回合何时结束由用例放行。
  const turn = new AbortController();
  let finishTurn!: () => void;
  const turnEnded = new Promise<void>((resolve) => {
    finishTurn = resolve;
  });
  const late: { inputs?: ReturnType<typeof createExternalSessionInputs> } = {};
  const runtime = {
    ready: Promise.resolve(),
    openSession: async () => fixture.owner,
    listTasks: async () => [],
    submit: vi.fn(async (...args: unknown[]) => {
      await (args[2] as () => Promise<unknown>)();
      return taskOf();
    }),
    cancelTask: vi.fn(async () => {
      turn.abort();
      // 取消当场落盘并通知：缺陷形态下相位此刻就会回空闲。
      late.inputs!.observe(taskOf({ status: 'cancelled', revision: 2 }));
      return taskOf({ status: 'cancelled', revision: 2 });
    }),
    waitTask: vi.fn(async () => {
      await turnEnded;
      return taskOf({ status: 'cancelled', revision: 3 });
    }),
  } as unknown as ExternalHostFacade;
  const inputs = createExternalSessionInputs({
    userId: 'local',
    docs: fixture.owner.workspace.process.docs,
    control,
    files: undefined,
    runtime: () => runtime,
  });
  late.inputs = inputs;
  await bindExternalSession(fixture.owner.workspace.process.docs, {
    engine: 'external',
    userId: 'local',
    workspaceId: 'workspace',
    sessionId: 'parent',
    agent: 'engine:claude-cli',
    project: fixture.root,
    taskId: 'task-1',
    engineModel: {
      engineId: 'claude-cli',
      ref: 'claude-cli:sonnet',
      model: 'sonnet',
      permission: 'ask-outside',
    },
  });

  const claimed = await inputs.claim({
    session: { sessionId: 'parent', workspaceId: 'workspace' },
    input: {
      id: 'i1',
      text: '执行检查',
      at: 1,
      preapproved: false,
      engine: { engineId: 'claude-cli', ref: 'claude-cli:sonnet', permission: 'ask-outside' },
    },
    fromQueue: false,
    phase: 'idle',
    backlog: false,
    turn: { runId: 'turn-1' },
    transformInput: async (value: string) => value,
  } satisfies PluginSessionInputContext);
  expect(claimed.kind).toBe('claimed');
  if (claimed.kind === 'claimed') {
    claimed.start();
  }
  await vi.waitFor(() => expect(runtime.submit).toHaveBeenCalledTimes(1));

  const pending = inputs.permissionFor(taskOf())!.ask(REQUEST, turn.signal);
  inputs.observe(taskOf());
  expect(phases).toEqual([]);

  stops.get('parent')?.('用户停止');
  expect((await pending).decision).toBe('cancelled');
  await vi.waitFor(() => expect(runtime.waitTask).toHaveBeenCalled());
  expect(phases).not.toContain('idle');

  finishTurn();
  await vi.waitFor(() => expect(phases.at(-1)).toBe('idle'));
  expect(phases.filter((phase) => phase === 'idle')).toHaveLength(1);
});
