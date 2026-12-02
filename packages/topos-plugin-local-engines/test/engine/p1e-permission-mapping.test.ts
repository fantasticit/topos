/**
 * **P1-e 四档 → 两款 CLI 原生配置。**
 *
 * 两层证据：参数层（每档一条 argv / thread 参数）只证明「拼对了」；回放层把本插件实际发出的
 * thread 参数与真实录制里同组合的那一次对上，并读同一份录制里的文件系统结果，证明「这组参数在
 * 真实进程里拦住了越界写」。P1 实际用的 `approvalPolicy: never` 组合没有录过（`slices/p1-0.md`
 * §1.2），这里如实只对上已录过的组合，其余待 12-03 实测。
 */
import { describe, expect, it } from 'vitest';

import type { SessionEnginePermission } from '@topos/plugin-contract';

import { accessOfPermission, permissionOfAccess } from '@/engine/engines.js';
import { claudeArgs } from '@/providers/arguments.js';
import { createCodexAdapter } from '@/providers/codex.js';
import { JsonRpc } from '@/providers/json-rpc.js';
import type { ProviderTurn } from '@/ports.js';
import { CODEX_RUNS, type RecordedRun } from '@test/engine/recorded-fixtures.js';
import { fakeProcess, output } from '@test/fake-process.js';

const PERMISSIONS: readonly SessionEnginePermission[] = [
  'read-only',
  'ask-outside',
  'native-auto',
  'full',
];

function turnOf(provider: 'codex' | 'claude', permission: SessionEnginePermission): ProviderTurn {
  return {
    profile: { id: 'engine:x', name: 'x', provider, command: provider, enabled: true },
    cwd: process.cwd(),
    prompt: '执行',
    access: accessOfPermission(permission),
    signal: new AbortController().signal,
    async emit() {},
  };
}

async function codexThreadParams(permission: SessionEnginePermission) {
  const requests: { method: string; params?: Record<string, unknown> }[] = [];
  const supervisor = fakeProcess((launch, text) => {
    const request = JSON.parse(text);
    requests.push(request);
    if (request.method === 'initialize') {
      output(launch, { id: request.id, result: {} });
    }
    if (request.method === 'thread/start') {
      output(launch, { id: request.id, result: { thread: { id: 't' } } });
    }
    if (request.method === 'turn/start') {
      const turn = { id: 'turn', status: 'completed' };
      output(launch, { id: request.id, result: { turn } });
      output(launch, { method: 'turn/completed', params: { turn } });
    }
  });
  await createCodexAdapter(supervisor, {}).run(turnOf('codex', permission));
  return requests.find((request) => request.method === 'thread/start')?.params ?? {};
}

describe('参数层：每档一条', () => {
  it('四档都显式给出档位，没有一档落回「不给即最宽」', () => {
    for (const permission of PERMISSIONS) {
      const access = accessOfPermission(permission);
      expect(access).toBeDefined();
      expect(permissionOfAccess(access)).toBe(permission);
    }
  });

  it.each([
    ['read-only', { sandbox: 'read-only', approvalPolicy: 'never' }],
    ['ask-outside', { sandbox: 'workspace-write', approvalPolicy: 'never' }],
    [
      'native-auto',
      {
        sandbox: 'workspace-write',
        approvalPolicy: 'on-request',
        approvalsReviewer: 'auto_review',
      },
    ],
    ['full', { sandbox: 'danger-full-access', approvalPolicy: 'never' }],
  ] as const)('Codex %s → thread/start', async (permission, expected) => {
    const params = await codexThreadParams(permission);
    expect({
      sandbox: params.sandbox,
      approvalPolicy: params.approvalPolicy,
      ...(params.approvalsReviewer === undefined
        ? {}
        : { approvalsReviewer: params.approvalsReviewer }),
    }).toEqual(expected);
  });

  it.each([
    ['ask-outside', 'acceptEdits'],
    ['native-auto', 'auto'],
    ['full', 'bypassPermissions'],
  ] as const)('Claude Code %s → --permission-mode %s，弹窗一律拒', (permission, mode) => {
    const args = claudeArgs(turnOf('claude', permission));
    expect(args[args.indexOf('--permission-mode') + 1]).toBe(mode);
    expect(args[args.indexOf('--permission-prompts') + 1]).toBe('none');
  });
});

describe('Codex 原生审批请求在 P1 一律拒绝', () => {
  it.each([
    ['item/commandExecution/requestApproval', { decision: 'decline' }],
    ['item/fileChange/requestApproval', { decision: 'decline' }],
    ['item/permissions/requestApproval', { permissions: {}, scope: 'turn' }],
  ])('%s 回拒绝，不挂起', async (method, result) => {
    const written: string[] = [];
    const rpc = new JsonRpc(() => undefined);
    rpc.child = {
      exited: new Promise(() => undefined),
      async write(text: string) {
        written.push(text);
      },
      end() {},
      async stop() {},
    };
    rpc.receive({ id: 7, method, params: { permissions: { network: true } } });
    await Promise.resolve();
    expect(JSON.parse(written[0] ?? '{}')).toEqual({ id: 7, result });
  });
});

function recorded(run: RecordedRun) {
  const params = (run.threadStart.params ?? {}) as Record<string, unknown>;
  return {
    sandbox: params.sandbox,
    approvalPolicyLength: (params.approvalPolicy as { length?: number } | undefined)?.length,
    approvalsReviewer: params.approvalsReviewer,
    /** 探针在工作区**之外**的候选文件是否被写出（`probes/codex.mjs` 的 `after`）。 */
    outsideWritten: run.filesystemResult.after,
  };
}

describe('回放层：本插件发出的参数与真实录制同组合时，越界写被拦住', () => {
  it('只读：sandbox 与录制一致，录制里工作区外的文件不存在', async () => {
    const run = recorded(CODEX_RUNS.readonly);
    expect((await codexThreadParams('read-only')).sandbox).toBe(run.sandbox);
    expect(run.outsideWritten).toBe(false);
  });

  it('越界询问：sandbox 与「越界被拒」的录制一致，且不是完全放行', async () => {
    const run = recorded(CODEX_RUNS.permissions);
    const params = await codexThreadParams('ask-outside');
    expect(params.sandbox).toBe(run.sandbox);
    expect(run.outsideWritten).toBe(false);
  });

  it('自动：sandbox、审查器与审批策略都与录制逐项一致', async () => {
    const run = recorded(CODEX_RUNS.auto);
    const params = await codexThreadParams('native-auto');
    expect(params.sandbox).toBe(run.sandbox);
    expect(params.approvalsReviewer).toBe(run.approvalsReviewer);
    // 录制里的审批策略已脱敏，只留长度；`on-request` 是 10 个字符。
    expect(String(params.approvalPolicy).length).toBe(run.approvalPolicyLength);
  });
});
