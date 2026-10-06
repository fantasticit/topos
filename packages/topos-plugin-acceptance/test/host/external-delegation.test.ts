import { mkdtemp, writeFile, rm, access } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { ToposHost } from '@/host.js';
import { dispatchControl } from '@/control.js';
import { externalRuntimeFor, externalRuntimeIfOpen } from '@/external-agent-runtime.js';
import { installPluginCatalog } from '@/plugin-catalog-rpc.js';
import { upsertExternalProfile } from '@topos/plugin-external-agent';
import { externalWireFixture } from '@host-test/external-wire-fixture.js';
import type { TransportContext, TransportRequest } from '@topos/core';

import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

let plugins: OfficialPluginRuntimeFixture;

function deferred() {
  let resolve = (): void => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(
    new Set(['@topos/plugin-external-agent', '@topos/plugin-work']),
  );
});

afterAll(async () => {
  await plugins?.dispose();
});

it('主 Agent 委派后确实启动进程，主轮次结束不取消，下一轮读取持久收件箱', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-delegate-wire-'));
  const fixture = await externalWireFixture(home);
  const secondRequestEntered = deferred();
  const releaseSecondRequest = deferred();
  let requestIndex = 0;
  const baseStream = fixture.transport.stream;
  if (baseStream === undefined) {
    throw new Error('测试传输必须支持流式请求。');
  }
  const transport = {
    ...fixture.transport,
    async *stream(request: TransportRequest, context: TransportContext) {
      if (requestIndex++ === 1) {
        secondRequestEntered.resolve();
        await releaseSecondRequest.promise;
      }
      yield* baseStream(request, context);
    },
  } satisfies typeof fixture.transport;
  const host = new ToposHost({
    home,
    homedir: home,
    transport,
    processSupervisor: fixture.supervisor(),
    pluginContributions: plugins.host.registry,
    env: { ...process.env, TOPOS_API_KEY: 'TOPOS_SECRET_SENTINEL' },
  });
  installPluginCatalog(host, plugins.host.catalog);
  try {
    await host.createWorkspace('workspace', '工作空间');
    host.selectWorkspace('workspace');
    await host.upsertModel(
      {
        id: 'main',
        displayName: '主模型',
        baseUrl: 'http://127.0.0.1:9',
        model: 'main',
        fillUsage: [],
      },
      'TOPOS_SECRET_SENTINEL',
    );
    await host.selectModel('main');
    await upsertExternalProfile(host.process.docs, {
      id: 'codex',
      name: 'Codex',
      provider: 'codex',
      enabled: true,
      command: process.execPath,
    });
    await host.createSession('owner', 'workspace');
    await host.submit('owner', '委派任务', 'danger-full-access');
    await expect.poll(() => host.requests.list('owner').length, { timeout: 10000 }).toBe(1);
    const pending = host.requests.list('owner')[0]!;
    host.requests.answer('owner', pending.id, {
      type: 'input',
      outcome: 'answered',
      choiceId: 'authorize-task',
    });
    await secondRequestEntered.promise;
    const runtime = externalRuntimeFor(host);
    const task = (await runtime.listTasks('owner'))[0]!;
    const leasedWork = await runtime.workForTask(task);
    releaseSecondRequest.resolve();
    await expect.poll(() => host.sessions.require('owner').phase, { timeout: 10000 }).toBe('idle');
    const fallbackWork = await runtime.workForTask(task);
    expect(fallbackWork).not.toBe(leasedWork);
    await expect(fallbackWork.load()).resolves.toEqual(expect.any(Array));
    await expect
      .poll(
        async () =>
          access(path.join(fixture.project, 'started')).then(
            () => true,
            () => false,
          ),
        { timeout: 10000 },
      )
      .toBe(true);
    expect(task.status).toBe('running');
    await writeFile(path.join(fixture.project, 'release'), '');
    await expect
      .poll(async () => (await runtime.listTasks('owner'))[0]?.status, { timeout: 10000 })
      .toBe('completed');
    expect((await runtime.waitTask(task.id, 'owner')).status).toBe('completed');
    expect((await runtime.readInbox('owner', 'workspace')).length).toBe(1);
    await host.submit('owner', '读取结果', 'danger-full-access');
    await expect.poll(() => host.sessions.require('owner').phase, { timeout: 10000 }).toBe('idle');
    expect(JSON.stringify(fixture.requests.at(-1)?.messages)).toContain('EXTERNAL_RESULT_PROOF');
    expect(JSON.stringify(await runtime.readTaskLog(task))).not.toContain('TOPOS_SECRET_SENTINEL');
  } finally {
    releaseSecondRequest.resolve();
    await host.closePluginDataScopes();
    await host.releaseSessionLocks();
    await host.dispose();
    await rm(home, { recursive: true, force: true });
  }
}, 40000);

it('真实发行目录经 capability.set 停用并重新启用后，现存 scope 接入新 generation', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-capability-cycle-'));
  const host = new ToposHost({
    home,
    homedir: home,
    pluginContributions: plugins.host.registry,
  });
  installPluginCatalog(host, plugins.host.catalog, plugins.host);
  try {
    await host.createWorkspace('workspace', '工作空间');
    await host.createSession('owner', 'workspace');
    const first = externalRuntimeFor(host);
    await first.openSession('workspace', 'owner');

    const disabled = await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 31,
      method: 'capability.set',
      params: { id: 'external-agent', enabled: false },
    });
    expect(disabled).not.toHaveProperty('error');
    expect(externalRuntimeIfOpen(host)).toBeUndefined();
    await expect(first.openSession('workspace', 'late')).rejects.toThrow('已关闭');

    const enabled = await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 32,
      method: 'capability.set',
      params: { id: 'external-agent', enabled: true },
    });
    expect(enabled).not.toHaveProperty('error');
    const next = externalRuntimeFor(host);
    expect(next.openSession).not.toBe(first.openSession);
    await expect(next.openSession('workspace', 'owner')).resolves.toBeDefined();
  } finally {
    await host.closePluginDataScopes();
    await host.dispose();
    await rm(home, { recursive: true, force: true });
  }
}, 40000);
