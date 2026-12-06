/**
 * P3-D：引擎会话的执行方经平台会话控制端口申请权限（`PluginSessionControl.askPermission`）。
 *
 * 端口只发给本插件认领的模型优先会话（引擎会话）：请求方取引擎表里的显示名与品牌种子、沙箱档取
 * 任务档位，撤回信号原样交给平台；本插件收场时还在等的申请一并撤回。召唤与成员任务没有这一端口。
 */
import { describe, expect, it, vi } from 'vitest';

import type {
  PluginPermissionAnswer,
  PluginPermissionRequest,
  PluginSessionControl,
} from '@topos/plugin-node-api';

import { engineProfile, externalEngineOf } from '@/engine/engines.js';
import type { ProviderPermissionRequest } from '@/ports.js';
import type { ExternalTask } from '@/task-types.js';
import { createExternalSessionInputs } from '@/node/session-input/index.js';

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

function task(overrides: Partial<ExternalTask> = {}): ExternalTask {
  return {
    id: 'task-1',
    sessionId: 'engine-session',
    ownerSessionId: 'engine-session',
    workspaceId: 'workspace',
    profile: engineProfile(claude, 'claude-opus-4-8'),
    access: { level: 'workspace-write' },
    ...overrides,
  } as unknown as ExternalTask;
}

function rig(owned = true) {
  const calls: { request: PluginPermissionRequest; signal: AbortSignal | undefined }[] = [];
  const phases: string[] = [];
  let release!: (answer: PluginPermissionAnswer) => void;
  const control = {
    owns: vi.fn(() => owned),
    publishQueue: vi.fn(),
    setPhase: vi.fn((_session, phase: string) => void phases.push(phase)),
    askPermission: vi.fn((_session, request: PluginPermissionRequest, options) => {
      calls.push({ request, signal: options?.signal });
      return new Promise<PluginPermissionAnswer>((resolve) => {
        release = resolve;
      });
    }),
  } as unknown as PluginSessionControl;
  const inputs = createExternalSessionInputs({
    userId: 'local',
    docs: {} as never,
    control,
    files: undefined,
    runtime: () => {
      throw new Error('本用例不打开运行时');
    },
  });
  const answer = (decision: PluginPermissionAnswer['decision']) =>
    release({
      decision,
      cause: 'answered',
      modelText: '',
      input: REQUEST.input,
      recordExecution: async () => 'not-required',
    });
  return { inputs, control, calls, phases, answer };
}

describe('引擎会话的权限申请端口', () => {
  it('请求方取引擎身份、沙箱档取任务档位、撤回信号交给平台；答复后相位回到运行中', async () => {
    const { inputs, control, calls, phases, answer } = rig();
    const port = inputs.permissionFor(task())!;
    const withdraw = new AbortController();
    const pending = port.ask(REQUEST, withdraw.signal);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(control.askPermission).toHaveBeenCalledWith(
      { sessionId: 'engine-session', workspaceId: 'workspace' },
      expect.anything(),
      expect.anything(),
    );
    expect(calls[0]!.request).toMatchObject({
      ...REQUEST,
      sandboxMode: 'workspace-write',
      requester: { name: claude.title, product: claude.brandIcon },
    });
    withdraw.abort();
    expect(calls[0]!.signal?.aborted).toBe(true);
    answer('cancelled');
    expect((await pending).decision).toBe('cancelled');
    expect(phases).toEqual(['running']);
  });

  it('审批卡停着时任务状态通知不把相位改回运行中', async () => {
    const { inputs, calls, phases, answer } = rig();
    const port = inputs.permissionFor(task())!;
    const pending = port.ask(REQUEST, new AbortController().signal);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    inputs.observe(task({ status: 'running', queue: [] }));
    expect(phases).toEqual([]);
    answer('rejected');
    await pending;
    inputs.observe(task({ status: 'running', queue: [] }));
    expect(phases).toEqual(['running', 'running']);
  });

  it('归属以平台为准', () => {
    expect(rig(false).inputs.permissionFor(task())!.owned()).toBe(false);
    expect(rig(true).inputs.permissionFor(task())!.owned()).toBe(true);
  });

  it('本插件收场：还在等的申请撤回；收场之后的申请直接失败、不出卡', async () => {
    const { inputs, calls } = rig();
    const port = inputs.permissionFor(task())!;
    void port.ask(REQUEST, new AbortController().signal);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    await inputs.quiesce();
    expect(calls[0]!.signal?.aborted).toBe(true);
    await expect(port.ask(REQUEST, new AbortController().signal)).rejects.toThrow();
    expect(calls).toHaveLength(1);
  });

  it('提问（E5）：经平台提问通道、撤回信号交给平台，停着时计入提问、答复后相位回到运行中', async () => {
    const { inputs, control, phases } = rig();
    const asked: { signal: AbortSignal | undefined }[] = [];
    let reply!: (answer: { outcome: 'answered'; value: string }) => void;
    (control as unknown as { ask: unknown }).ask = vi.fn((_session, _request, options) => {
      asked.push({ signal: options?.signal });
      return new Promise((resolve) => {
        reply = resolve;
      });
    });
    const port = inputs.permissionFor(task())!;
    const withdraw = new AbortController();
    const question = { type: 'input' as const, prompt: '用哪种格式？' };
    const pending = port.question(question, withdraw.signal);
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    expect(control.ask).toHaveBeenCalledWith(
      { sessionId: 'engine-session', workspaceId: 'workspace' },
      question,
      expect.anything(),
    );
    inputs.observe(task({ status: 'running', queue: [] }));
    expect(phases).toEqual([]);
    withdraw.abort();
    expect(asked[0]!.signal?.aborted).toBe(true);
    reply({ outcome: 'answered', value: '甲' });
    await expect(pending).resolves.toEqual({ outcome: 'answered', value: '甲' });
    expect(phases).toEqual(['running']);

    await inputs.quiesce();
    await expect(port.question(question, new AbortController().signal)).resolves.toEqual({
      outcome: 'cancelled',
    });
    expect(asked).toHaveLength(1);
  });

  it('非引擎合成档案的任务没有这一端口', () => {
    const { inputs } = rig();
    expect(inputs.permissionFor(task({ profile: { ...task().profile, id: 'claude' } }))).toBe(
      undefined,
    );
  });
});
