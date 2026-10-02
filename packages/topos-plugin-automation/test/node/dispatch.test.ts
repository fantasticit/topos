import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext, type ProcessContext } from '@topos/core';
import type { PluginAgentAccess } from '@topos/plugin-node-api';
import { afterEach, expect, it, vi } from 'vitest';

import type { AutomationTask } from '@/index.js';
import { createAutomationDispatch } from '@/node/dispatch.js';

const T0 = Date.UTC(2026, 5, 1, 12);
const WINDOW = { startEpochMs: T0, idempotencyKey: `sched.v1:daily:${T0}` };
const opened: Array<{ ctx: ProcessContext; dir: string }> = [];

afterEach(async () => {
  for (const entry of opened.splice(0)) {
    entry.ctx.dispose();
    await rm(entry.dir, { recursive: true, force: true });
  }
});

function taskOf(overrides: Partial<AutomationTask> = {}): AutomationTask {
  return {
    taskId: 'daily',
    name: '每日汇总',
    enabled: true,
    workspaceId: 'workspace',
    prompt: '汇总昨天的进展',
    approvedMode: 'read-only',
    timeZone: 'UTC',
    graceSeconds: 300,
    effectiveRange: { fromDate: null, untilDate: null },
    trigger: { kind: 'interval', every: 5, unit: 'minutes', anchorEpochMs: T0 },
    ...overrides,
  };
}

async function processContext(): Promise<ProcessContext> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'topos-automation-dispatch-'));
  const ctx = createProcessContext({ home: dir, homedir: dir });
  opened.push({ ctx, dir });
  return ctx;
}

function agentAccess() {
  const createSession = vi.fn(async () => undefined);
  const submit = vi.fn(async () => undefined);
  const selectSummon = vi.fn(async () => undefined);
  const agent: PluginAgentAccess = {
    session: () => undefined,
    createSession,
    submit,
    selectSummon,
    readInputOutcome: async () => {
      throw new Error('本用例不读取输入结果');
    },
    listPending: () => [],
    pending: () => undefined,
    answer: () => false,
    cancel: () => undefined,
    subscribe: () => () => undefined,
  };
  return { agent, createSession, submit, selectSummon };
}

it('只经标准 agent 端口创建会话、选择专家并提交运行', async () => {
  const runtime = await processContext();
  const ports = agentAccess();
  const summon = { kind: 'expert' as const, id: 'reviewer' };

  await createAutomationDispatch({ runtime, userId: 'local', agent: ports.agent })(
    taskOf({ summon, modelProfileId: 'reasoning' }),
    WINDOW,
  );

  const sessionId = `auto-daily-${T0}`;
  expect(ports.createSession).toHaveBeenCalledWith(sessionId, 'workspace');
  expect(ports.selectSummon).toHaveBeenCalledWith('workspace', sessionId, summon);
  expect(ports.submit).toHaveBeenCalledWith({
    sessionId,
    text: '汇总昨天的进展',
    sandboxMode: 'read-only',
    modelProfileId: 'reasoning',
    preapproval: { approvedMode: 'read-only', allowedViolations: [] },
  });
});

it('缺少标准 agent 端口时在创建派发器阶段明确拒绝', () => {
  expect(() => createAutomationDispatch({})).toThrowError(
    expect.objectContaining({ code: 'AUTOMATION_AGENT_UNAVAILABLE' }),
  );
});
