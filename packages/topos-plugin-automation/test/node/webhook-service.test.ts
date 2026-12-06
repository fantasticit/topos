import { createHmac } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext, type ProcessContext } from '@topos/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AutomationTask } from '@/index.js';
import { automationStoreFor } from '@/node/host-state.js';
import { startWebhookService } from '@/node/webhook/service.js';
import { webhookStore } from '@/node/webhook/store.js';

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return port;
}

function task(taskId: string, overrides: Partial<AutomationTask> = {}): AutomationTask {
  return {
    taskId,
    name: '有新提交时检查',
    workspaceId: 'w',
    enabled: true,
    prompt: '检查最新提交。',
    approvedMode: 'read-only',
    networkRead: false,
    timeZone: 'UTC',
    graceSeconds: 300,
    effectiveRange: { fromDate: null, untilDate: null },
    trigger: { kind: 'webhook' },
    ...overrides,
  };
}

async function fixture(options: { lan?: boolean } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'topos-automation-webhook-'));
  const process: ProcessContext = createProcessContext({ home: dir, homedir: dir });
  cleanups.push(async () => {
    process.dispose();
    await rm(dir, { recursive: true, force: true });
  });
  const owner = { process, userId: 'local' };
  const tasks = automationStoreFor(owner);
  const hooks = webhookStore({ runtime: process, userId: 'local' });
  const port = await freePort();
  await hooks.saveSettings({ port, lan: options.lan ?? false });
  const run = vi.fn(async () => 'submitted');
  let now = 1_000;
  const start = () =>
    startWebhookService({
      readTask: (taskId) => tasks.readTask(taskId),
      hasWebhookTasks: async () =>
        (await tasks.listTasks()).some((one) => one.trigger.kind === 'webhook'),
      store: hooks,
      run,
      now: () => (now += 1),
      onError: () => undefined,
    }).then((service) => {
      cleanups.push(() => service.close());
      return service;
    });
  const post = (taskId: string, headers: Record<string, string> = {}, body = '{}') =>
    fetch(`http://127.0.0.1:${port}/hooks/${taskId}`, { method: 'POST', headers, body });
  return { tasks, hooks, port, run, start, post };
}

describe('Webhook 触发', () => {
  it('带正确密钥的调用触发一次运行并记下最近调用时间', async () => {
    const fx = await fixture();
    await fx.tasks.writeTask(task('pr-check'));
    await fx.start();
    const secret = await fx.hooks.secret('pr-check', true);

    const response = await fx.post('pr-check', { authorization: `Bearer ${secret}` });

    expect(response.status).toBe(202);
    expect(fx.run).toHaveBeenCalledTimes(1);
    expect(fx.run).toHaveBeenCalledWith('pr-check');
    expect((await fx.hooks.activity('pr-check')).lastCalledAt).not.toBeNull();
  });

  it('GitHub 签名方式同样触发', async () => {
    const fx = await fixture();
    await fx.tasks.writeTask(task('pr-check'));
    await fx.start();
    const secret = (await fx.hooks.secret('pr-check', true))!;
    const body = '{"action":"opened"}';
    const signature = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

    const response = await fx.post('pr-check', { 'x-hub-signature-256': signature }, body);

    expect(response.status).toBe(202);
    expect(fx.run).toHaveBeenCalledTimes(1);
  });

  it('缺少或错误的密钥返回 401、不运行、按原因累计，且不算一次调用', async () => {
    const fx = await fixture();
    await fx.tasks.writeTask(task('pr-check'));
    await fx.start();
    await fx.hooks.secret('pr-check', true);

    const missing = await fx.post('pr-check');
    const wrong = await fx.post('pr-check', { authorization: 'Bearer guessed' });
    const wrongAgain = await fx.post('pr-check', { authorization: 'Bearer guessed-again' });

    expect([missing.status, wrong.status, wrongAgain.status]).toEqual([401, 401, 401]);
    expect(fx.run).not.toHaveBeenCalled();
    const activity = await fx.hooks.activity('pr-check');
    expect(activity.rejected).toEqual({ missing: 1, mismatch: 2 });
    expect(activity.lastCalledAt).toBeNull();
    expect(activity.recent.map((one) => one.remote)).toEqual(
      expect.arrayContaining([expect.stringContaining('127.0.0.1')]),
    );
  });

  it('重置密钥后旧密钥立即失效、新密钥可用', async () => {
    const fx = await fixture();
    await fx.tasks.writeTask(task('pr-check'));
    await fx.start();
    const old = await fx.hooks.secret('pr-check', true);

    await fx.hooks.resetSecret('pr-check');
    const fresh = await fx.hooks.secret('pr-check', false);

    expect(fresh).not.toBe(old);
    expect((await fx.post('pr-check', { authorization: `Bearer ${old}` })).status).toBe(401);
    expect((await fx.post('pr-check', { authorization: `Bearer ${fresh}` })).status).toBe(202);
    expect(fx.run).toHaveBeenCalledTimes(1);
  });

  it('任务停用时即使密钥正确也拒绝、不运行', async () => {
    const fx = await fixture();
    await fx.tasks.writeTask(task('pr-check', { enabled: false }));
    await fx.start();
    const secret = await fx.hooks.secret('pr-check', true);

    const response = await fx.post('pr-check', { authorization: `Bearer ${secret}` });

    expect(response.status).toBe(403);
    expect(fx.run).not.toHaveBeenCalled();
  });

  it('不是 Webhook 触发的任务与不存在的任务一律 404，不计入拒绝', async () => {
    const fx = await fixture();
    await fx.tasks.writeTask(task('pr-check'));
    await fx.tasks.writeTask(
      task('daily', { trigger: { kind: 'once', atEpochMs: 4_102_444_800_000 } }),
    );
    await fx.start();

    expect((await fx.post('daily', { authorization: 'Bearer x' })).status).toBe(404);
    expect((await fx.post('missing-task', { authorization: 'Bearer x' })).status).toBe(404);
    expect((await fx.hooks.activity('daily')).rejected).toEqual({ missing: 0, mismatch: 0 });
    expect(fx.run).not.toHaveBeenCalled();
  });
});

describe('监听范围与端口', () => {
  it('缺省只监听 127.0.0.1；打开局域网开关后监听所有地址', async () => {
    const local = await fixture();
    await local.tasks.writeTask(task('pr-check'));
    expect((await local.start()).state()).toMatchObject({ status: 'listening', host: '127.0.0.1' });

    const lan = await fixture({ lan: true });
    await lan.tasks.writeTask(task('pr-check'));
    expect((await lan.start()).state()).toMatchObject({ status: 'listening', host: '0.0.0.0' });
  });

  it('没有 Webhook 任务时不占端口；保存一条后重新配置即开始监听', async () => {
    const fx = await fixture();
    const service = await fx.start();
    expect(service.state()).toEqual({ status: 'stopped' });

    await fx.tasks.writeTask(task('pr-check'));
    expect(await service.reconfigure()).toMatchObject({ status: 'listening', port: fx.port });
  });

  it('端口被占用时报占用；改端口后重新配置即恢复', async () => {
    const fx = await fixture();
    await fx.tasks.writeTask(task('pr-check'));
    const blocker: Server = createServer();
    await new Promise<void>((resolve) => blocker.listen(fx.port, '127.0.0.1', resolve));
    cleanups.push(() => new Promise<void>((resolve) => blocker.close(() => resolve())));

    const service = await fx.start();
    expect(service.state()).toEqual({ status: 'port-in-use', port: fx.port });

    const next = await freePort();
    await fx.hooks.saveSettings({ port: next, lan: false });
    expect(await service.reconfigure()).toMatchObject({ status: 'listening', port: next });
  });
});
