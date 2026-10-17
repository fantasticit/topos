import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext, type ProcessContext } from '@topos/core';
import type { PluginAgentAccess, PluginPeerAccess } from '@topos/plugin-node-api';
import { afterEach, expect, it, vi } from 'vitest';

import type { AutomationTask } from '@/index.js';
import {
  automationRefOfSessionId,
  automationSessionIdOfRun,
  createAutomationDispatch,
} from '@/node/dispatch.js';
import { manualWindowOf } from '@/node/manual-run.js';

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
    networkRead: false,
    timeZone: 'UTC',
    graceSeconds: 300,
    effectiveRange: { fromDate: null, untilDate: null },
    trigger: { kind: 'interval', every: 5, unit: 'minutes', anchorEpochMs: T0 },
    ...overrides,
  };
}

function peerAccess() {
  const call = vi.fn(async () => ({}));
  return { call, peers: { call } as unknown as PluginPeerAccess };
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
  const summon = { provider: 'expert-package', id: 'reviewer' };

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
    preapproval: {
      approvedMode: 'read-only',
      allowedViolations: [],
      networkAccess: 'none',
      label: '执行权限',
    },
  });
});

it('缺少标准 agent 端口时在创建派发器阶段明确拒绝', () => {
  expect(() => createAutomationDispatch({})).toThrowError(
    expect.objectContaining({ code: 'AUTOMATION_AGENT_UNAVAILABLE' }),
  );
});

it('没有工作区或执行权限无效时，在创建会话前明确拒绝', async () => {
  const runtime = await processContext();
  const ports = agentAccess();
  const dispatch = createAutomationDispatch({ runtime, userId: 'local', agent: ports.agent });

  await expect(dispatch(taskOf({ workspaceId: undefined }), WINDOW)).rejects.toMatchObject({
    code: 'AUTOMATION_TASK_NO_WORKSPACE',
  });
  await expect(
    dispatch(taskOf({ approvedMode: 'invalid' as AutomationTask['approvedMode'] }), WINDOW),
  ).rejects.toMatchObject({ code: 'AUTOMATION_TASK_BAD_PREAPPROVAL' });
  expect(ports.submit).not.toHaveBeenCalled();
});

it('消息通道交付在提交前登记，提交失败时撤销并停止结局盯梢', async () => {
  const runtime = await processContext();
  const ports = agentAccess();
  ports.submit.mockRejectedValueOnce(new Error('提交失败'));
  const outcomes = { expect: vi.fn(), forget: vi.fn() };
  const peer = peerAccess();
  const dispatch = createAutomationDispatch(
    { runtime, userId: 'local', agent: ports.agent, peers: peer.peers },
    outcomes,
  );

  await expect(dispatch(taskOf({ deliveryTarget: 'binding-1' }), WINDOW)).rejects.toThrow(
    '提交失败',
  );

  const sessionId = `auto-daily-${T0}`;
  const inputId = `automation:${sessionId}`;
  expect(outcomes.expect).toHaveBeenCalledWith(sessionId, expect.anything(), WINDOW.idempotencyKey);
  expect(outcomes.forget).toHaveBeenCalledWith(sessionId);
  expect(ports.submit).toHaveBeenCalledWith(expect.objectContaining({ sessionId, inputId }));
  const target = { sessionId, workspaceId: 'workspace', bindingId: 'binding-1', inputId };
  expect(peer.call.mock.calls).toEqual([
    ['@topos/plugin-assistant-channels', 'delivery.register', target],
    ['@topos/plugin-assistant-channels', 'delivery.cancel', { inputId }],
  ]);
});

it('带投递目标但没有可用的消息通道时，创建会话之前就明确失败', async () => {
  const runtime = await processContext();
  const ports = agentAccess();
  const failing = peerAccess();
  failing.call.mockRejectedValue(new Error('PLUGIN_PEER_UNAVAILABLE'));
  const task = taskOf({ deliveryTarget: 'binding-1' });

  await expect(
    createAutomationDispatch({ runtime, userId: 'local', agent: ports.agent })(task, WINDOW),
  ).rejects.toMatchObject({ code: 'AUTOMATION_DELIVERY_UNAVAILABLE' });
  await expect(
    createAutomationDispatch({
      runtime,
      userId: 'local',
      agent: ports.agent,
      peers: failing.peers,
    })(task, WINDOW),
  ).rejects.toMatchObject({ code: 'AUTOMATION_DELIVERY_UNAVAILABLE' });
  expect(ports.submit).not.toHaveBeenCalled();
});

it('消息通道交付成功时保留待交付记录，且不要求专家或指定模型', async () => {
  const runtime = await processContext();
  const ports = agentAccess();

  const peer = peerAccess();
  await createAutomationDispatch({
    runtime,
    userId: 'local',
    agent: ports.agent,
    peers: peer.peers,
  })(taskOf({ deliveryTarget: 'binding-1', summon: undefined, modelProfileId: undefined }), WINDOW);

  expect(ports.selectSummon).not.toHaveBeenCalled();
  expect(ports.submit).toHaveBeenCalledWith(
    expect.not.objectContaining({ modelProfileId: expect.anything() }),
  );
  expect(peer.call).toHaveBeenCalledTimes(1);
  expect(peer.call).toHaveBeenCalledWith(
    '@topos/plugin-assistant-channels',
    'delivery.register',
    expect.objectContaining({ bindingId: 'binding-1' }),
  );
});

it('计划与手工会话标识只接受完整、同任务的键', () => {
  const manual = manualWindowOf('task:with/slash', T0);
  const sessionId = automationSessionIdOfRun('task:with/slash', manual.idempotencyKey);

  expect(sessionId).toMatch(/^auto-manual-task:with\/slash-/u);
  expect(automationRefOfSessionId(sessionId!)).toMatchObject({
    taskId: 'task:with/slash',
    windowStartEpochMs: T0,
  });
  expect(automationSessionIdOfRun('other', manual.idempotencyKey)).toBeUndefined();
  expect(automationSessionIdOfRun('daily', 'not-a-window')).toBeUndefined();
  expect(automationRefOfSessionId('manual-session')).toBeUndefined();
  expect(automationRefOfSessionId('auto--1')).toBeUndefined();
  expect(automationRefOfSessionId('auto-task-not-a-number')).toBeUndefined();
});

it('开启「允许读取网页」的任务，到点运行的预批准带 networkAccess: read；关闭时为 none', async () => {
  const runtime = await processContext();
  const ports = agentAccess();
  const dispatch = createAutomationDispatch({ runtime, userId: 'local', agent: ports.agent });

  await dispatch(taskOf({ networkRead: true }), WINDOW);
  await dispatch(taskOf({ taskId: 'other', networkRead: false }), WINDOW);

  const accessOf = (call: number): unknown =>
    (ports.submit.mock.calls[call] as unknown as [{ preapproval: { networkAccess: unknown } }])[0]
      .preapproval.networkAccess;
  expect([accessOf(0), accessOf(1)]).toEqual(['read', 'none']);
});
