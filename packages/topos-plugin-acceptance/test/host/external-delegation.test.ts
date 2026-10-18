import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile, readFile, rm, access, realpath } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { ToposHost } from '@/host.js';
import { dispatchControl } from '@/control.js';
import {
  createEngineSession,
  externalTask,
  externalTaskLog,
  externalTasks,
  sessionOf,
  workOf,
} from '../fixtures/external-owner.js';
import { installPluginCatalog } from '@/plugin-catalog-rpc.js';
import { EXTERNAL_AGENT_PLUGIN_ID, upsertExternalProfile } from '@topos/plugin-external-agent';
import { externalWireFixture } from '../fixtures/external-wire-fixture.js';
import { sessionHolderOf, type TransportContext, type TransportRequest } from '@topos/core';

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

function taskIdsOf(response: unknown): readonly string[] {
  const result = (response as { readonly result?: readonly { readonly id: string }[] }).result;
  if (result === undefined) {
    throw new Error('外部任务查询未返回任务集合。');
  }
  return result.map((task) => task.id);
}

function resultOf<T>(response: unknown): T {
  if (typeof response !== 'object' || response === null || !('result' in response)) {
    throw new Error(`插件控制调用失败：${JSON.stringify(response)}`);
  }
  return (response as { readonly result: T }).result;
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
  const gitEnvironment = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^GIT_/u.test(key)),
  );
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, {
      cwd,
      env: gitEnvironment,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
      .toString()
      .trim();
  git(fixture.project, 'init', '-b', 'main');
  git(fixture.project, 'config', 'user.name', 'Topos');
  git(fixture.project, 'config', 'user.email', '***@***');
  git(fixture.project, 'add', '.');
  git(fixture.project, 'commit', '-m', '初始化验收仓库');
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
      // 第 0 步加载外部 Agent 这一组、第 1 步委派，委派之后的那一步才是要卡住的「第二次请求」。
      if (requestIndex++ === 2) {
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
    const task = (await externalTasks(host, 'owner'))[0]!;
    // 委派会话由 owner 自己的会话工厂新建：宿主登记了它，归属事实写给了本插件。
    expect(host.sessions.get(task.sessionId)?.workspaceId).toBe('workspace');
    expect(
      sessionHolderOf(await (await sessionOf(host, 'workspace', task.sessionId)).log.records()),
    ).toBe(EXTERNAL_AGENT_PLUGIN_ID);
    releaseSecondRequest.resolve();
    await expect.poll(() => host.sessions.require('owner').phase, { timeout: 10000 }).toBe('idle');
    await expect((await workOf(host, task)).load()).resolves.toEqual(expect.any(Array));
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
      .poll(async () => (await externalTasks(host, 'owner'))[0]?.status, { timeout: 10000 })
      .toBe('completed');
    const completed = (await externalTasks(host, 'owner'))[0]!;
    const owner = plugins.host.catalog.find((entry) =>
      entry.manifest.declares.controls.includes('external-agent.tasks'),
    );
    if (owner === undefined) {
      throw new Error('External Agent task control 未进入真实插件目录。');
    }
    const callTaskControl = (id: string, method: string, params: Record<string, unknown>) =>
      dispatchControl(host, {
        jsonrpc: '2.0',
        id,
        method: 'plugin.call',
        params: {
          pluginId: owner.manifest.id,
          method,
          params,
        },
      });
    await rm(path.join(fixture.project, 'started'), { force: true });
    await rm(path.join(fixture.project, 'release'), { force: true });
    await writeFile(path.join(completed.directory.cwd, 'owner-change.txt'), 'owner control\n');
    git(completed.directory.cwd, 'add', 'owner-change.txt');
    git(completed.directory.cwd, 'commit', '-m', '写入 owner 控制面验收变更');
    const preview = resultOf<{ readonly fingerprint: string; readonly patch: string }>(
      await callTaskControl('task-diff', 'external-agent.diff', {
        sessionId: 'owner',
        workspaceId: 'workspace',
        taskId: completed.id,
        targetBranch: 'main',
      }),
    );
    expect(preview.patch).toContain('owner-change.txt');
    expect(
      resultOf<{ readonly conflict: boolean }>(
        await callTaskControl('task-merge', 'external-agent.merge', {
          sessionId: 'owner',
          workspaceId: 'workspace',
          taskId: completed.id,
          fingerprint: preview.fingerprint,
          targetBranch: 'main',
        }),
      ),
    ).toEqual({ conflict: false });
    expect(await readFile(path.join(fixture.project, 'owner-change.txt'), 'utf8')).toBe(
      'owner control\n',
    );
    const listTasks = (id: string, sessionId: string, workspaceId: string) =>
      callTaskControl(id, 'external-agent.tasks', { sessionId, workspaceId });
    expect(taskIdsOf(await listTasks('owner-tasks', 'owner', 'workspace'))).toEqual([completed.id]);
    await host.createWorkspace('other-workspace', '其他工作空间');
    expect(
      resultOf<{ readonly id: string }>(
        await callTaskControl('inspect-task', 'external-agent.inspect', {
          sessionId: 'owner',
          workspaceId: 'workspace',
          taskId: completed.id,
        }),
      ).id,
    ).toBe(completed.id);
    const logs = resultOf<readonly { readonly seq: number }[]>(
      await callTaskControl('task-logs', 'external-agent.logs', {
        sessionId: 'owner',
        workspaceId: 'workspace',
        taskId: completed.id,
      }),
    );
    expect(logs.length).toBeGreaterThan(1);
    const after = resultOf<readonly { readonly seq: number }[]>(
      await callTaskControl('task-logs-after', 'external-agent.logs', {
        sessionId: 'owner',
        workspaceId: 'workspace',
        taskId: completed.id,
        after: logs[0]!.seq,
      }),
    );
    expect(after.map((row) => row.seq)).toEqual(logs.slice(1).map((row) => row.seq));
    const fromStart = resultOf<readonly { readonly seq: number }[]>(
      await callTaskControl('task-logs-invalid-after', 'external-agent.logs', {
        sessionId: 'owner',
        workspaceId: 'workspace',
        taskId: completed.id,
        after: String(logs[0]!.seq),
      }),
    );
    expect(fromStart.map((row) => row.seq)).toEqual(logs.map((row) => row.seq));
    const instructionId = completed.turns?.[0]?.id;
    if (instructionId === undefined) {
      throw new Error('真实外部任务未记录指令轮次。');
    }
    const input = resultOf<string>(
      await callTaskControl('task-input', 'external-agent.input', {
        sessionId: 'owner',
        workspaceId: 'workspace',
        taskId: completed.id,
        instructionId,
      }),
    );
    expect(input.length).toBeGreaterThan(0);
    const conversation = resultOf<{
      readonly messages: readonly { readonly id: string; readonly text: string }[];
    }>(
      await callTaskControl('read-conversation', 'external-agent.read-conversation', {
        sessionId: 'owner',
        workspaceId: 'workspace',
        taskId: completed.id,
      }),
    );
    const conversationMessage = conversation.messages.find((message) => message.text.length > 1);
    if (conversationMessage === undefined) {
      throw new Error('真实外部任务未留下可补读的对话消息。');
    }
    expect(
      resultOf<{ readonly messages: readonly { readonly id: string; readonly text: string }[] }>(
        await callTaskControl('read-conversation-offset', 'external-agent.read-conversation', {
          sessionId: 'owner',
          workspaceId: 'workspace',
          taskId: completed.id,
          messageId: conversationMessage.id,
          offset: 1,
        }),
      ).messages,
    ).toEqual([
      expect.objectContaining({
        id: conversationMessage.id,
        text: conversationMessage.text.slice(1),
      }),
    ]);
    for (const [method, field] of [
      ['external-agent.continuation-pause', 'continuationPaused'],
      ['external-agent.handoffs-pause', 'handoffsPaused'],
    ] as const) {
      expect(
        await callTaskControl(`invalid-${method}`, method, {
          sessionId: 'owner',
          workspaceId: 'workspace',
          taskId: completed.id,
          paused: 'true',
        }),
      ).toHaveProperty('error');
      resultOf(
        await callTaskControl(`pause-${method}`, method, {
          sessionId: 'owner',
          workspaceId: 'workspace',
          taskId: completed.id,
          paused: true,
        }),
      );
      expect(await externalTask(host, completed.id, 'owner', 'workspace')).toMatchObject({
        [field]: true,
      });
      resultOf(
        await callTaskControl(`resume-${method}`, method, {
          sessionId: 'owner',
          workspaceId: 'workspace',
          taskId: completed.id,
          paused: false,
        }),
      );
      expect(await externalTask(host, completed.id, 'owner', 'workspace')).toMatchObject({
        [field]: false,
      });
    }
    expect(
      await callTaskControl('resume-without-confirmation', 'external-agent.resume-pending', {
        sessionId: 'owner',
        workspaceId: 'workspace',
        taskId: completed.id,
        instructionId,
      }),
    ).toHaveProperty('error');
    expect(
      await callTaskControl('resume-completed', 'external-agent.resume-pending', {
        sessionId: 'owner',
        workspaceId: 'workspace',
        taskId: completed.id,
        instructionId,
        confirmed: true,
      }),
    ).toHaveProperty('error');
    expect(await externalTask(host, completed.id, 'owner', 'workspace')).toMatchObject({
      status: 'completed',
      queue: [],
    });
    for (const [id, params] of [
      [
        'wrong-session',
        { sessionId: 'other-owner', workspaceId: 'workspace', taskId: completed.id },
      ],
      [
        'wrong-workspace',
        { sessionId: 'owner', workspaceId: 'other-workspace', taskId: completed.id },
      ],
    ] as const) {
      expect(await callTaskControl(id, 'external-agent.inspect', params)).toHaveProperty('error');
    }
    expect(
      await callTaskControl('wrong-scope-diff', 'external-agent.diff', {
        sessionId: 'owner',
        workspaceId: 'other-workspace',
        taskId: completed.id,
      }),
    ).toHaveProperty('error');
    expect(
      await callTaskControl('wrong-instruction', 'external-agent.input', {
        sessionId: 'owner',
        workspaceId: 'workspace',
        taskId: completed.id,
        instructionId: 'missing-instruction',
      }),
    ).toHaveProperty('error');
    for (const method of [
      'external-agent.inspect',
      'external-agent.logs',
      'external-agent.input',
      'external-agent.cancel',
      'external-agent.diff',
      'external-agent.merge',
      'external-agent.read-conversation',
      'external-agent.resume-pending',
      'external-agent.handoffs-pause',
      'external-agent.continuation-pause',
    ]) {
      expect(
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: `legacy-${method}`,
          method,
          params: {
            sessionId: 'owner',
            workspaceId: 'workspace',
            taskId: completed.id,
            instructionId,
          },
        }),
      ).toMatchObject({ error: { code: -32601, data: { code: 'UNKNOWN_METHOD' } } });
    }
    const project = await realpath(fixture.project);
    const scopes = [
      { sessionId: 'scope-a', workspaceId: 'workspace', text: '目标任务' },
      { sessionId: 'scope-b', workspaceId: 'workspace', text: '同工作区干扰任务' },
    ] as const;
    // 两条固定引擎会话各提交一句、各自拒绝授权：任务各归各的会话。
    const isolated = [];
    for (const { sessionId, workspaceId, text } of scopes) {
      await createEngineSession(host, { workspaceId, sessionId, agent: 'codex', project });
      await host.submit(sessionId, text, 'danger-full-access');
      await expect.poll(() => host.requests.list(sessionId).length, { timeout: 10000 }).toBe(1);
      host.requests.answer(sessionId, host.requests.list(sessionId)[0]!.id, {
        type: 'input',
        outcome: 'cancelled',
      });
      await expect
        .poll(async () => (await externalTasks(host, sessionId, workspaceId))[0]?.status, {
          timeout: 10000,
        })
        .toBe('cancelled');
      isolated.push((await externalTasks(host, sessionId, workspaceId))[0]!);
    }
    expect(taskIdsOf(await listTasks('scope-a-workspace', 'scope-a', 'workspace'))).toEqual([
      isolated[0]!.id,
    ]);
    expect(taskIdsOf(await listTasks('scope-b-workspace', 'scope-b', 'workspace'))).toEqual([
      isolated[1]!.id,
    ]);
    expect(taskIdsOf(await listTasks('scope-a-other', 'scope-a', 'other-workspace'))).toEqual([]);
    expect(
      await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 'legacy-tasks',
        method: 'external-agent.tasks',
        params: { sessionId: 'owner', workspaceId: 'workspace' },
      }),
    ).toMatchObject({ error: { code: -32601, data: { code: 'UNKNOWN_METHOD' } } });
    await rm(path.join(fixture.project, 'release'), { force: true });
    await createEngineSession(host, {
      workspaceId: 'workspace',
      sessionId: 'cancel-owner',
      agent: 'codex',
      project,
    });
    await host.submit('cancel-owner', '第一条待取消指令', 'danger-full-access');
    await expect.poll(() => host.requests.list('cancel-owner').length, { timeout: 10000 }).toBe(1);
    host.requests.answer('cancel-owner', host.requests.list('cancel-owner')[0]!.id, {
      type: 'input',
      outcome: 'answered',
      choiceId: 'authorize-task',
    });
    await expect
      .poll(async () => (await externalTasks(host, 'cancel-owner', 'workspace'))[0]?.status, {
        timeout: 10000,
      })
      .toBe('running');
    const cancellable = (await externalTasks(host, 'cancel-owner', 'workspace'))[0]!;
    await host.submit('cancel-owner', '第二条排队指令', 'danger-full-access');
    await expect
      .poll(
        async () =>
          (await externalTask(host, cancellable.id, 'cancel-owner', 'workspace')).queue.length,
        { timeout: 10000 },
      )
      .toBe(1);
    const runningMerge = await callTaskControl('running-merge', 'external-agent.merge', {
      sessionId: 'cancel-owner',
      workspaceId: 'workspace',
      taskId: cancellable.id,
    });
    expect(runningMerge).toHaveProperty('error');
    expect(runningMerge).not.toMatchObject({ error: { data: { code: 'INVALID_PARAMS' } } });
    const cancelled = resultOf<{
      readonly status: string;
      readonly queue: readonly unknown[];
      readonly settlements?: readonly { readonly status: string }[];
    }>(
      await callTaskControl('cancel-task', 'external-agent.cancel', {
        sessionId: 'cancel-owner',
        workspaceId: 'workspace',
        taskId: cancellable.id,
      }),
    );
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.queue).toEqual([]);
    expect(cancelled.settlements?.map((entry) => entry.status)).toContain('cancelled');
    await expect
      .poll(async () => (await externalTask(host, task.id, 'owner', 'workspace')).status, {
        timeout: 10000,
      })
      .toBe('completed');
    await host.submit('owner', '读取结果', 'danger-full-access');
    await expect.poll(() => host.sessions.require('owner').phase, { timeout: 10000 }).toBe('idle');
    expect(JSON.stringify(fixture.requests.at(-1)?.messages)).toContain('EXTERNAL_RESULT_PROOF');
    expect(JSON.stringify(await externalTaskLog(host, task))).not.toContain(
      'TOPOS_SECRET_SENTINEL',
    );
  } finally {
    releaseSecondRequest.resolve();
    await host.closePluginDataScopes();
    await host.releaseSessionLocks();
    await host.dispose();
    await rm(home, { recursive: true, force: true });
  }
}, 40000);

it('真实发行目录经 plugin.set-enabled 停用并重新启用后，现存 scope 接入新 generation', async () => {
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
    // 宿主不持有本插件的运行时：经 owner 的任务控制面探它在不在、换没换代。
    await expect(externalTasks(host, 'owner', 'workspace')).resolves.toEqual([]);

    const disabled = await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 31,
      method: 'plugin.set-enabled',
      params: { pluginId: '@topos/plugin-external-agent', enabled: false },
    });
    expect(disabled).not.toHaveProperty('error');
    await expect(externalTasks(host, 'owner', 'workspace')).rejects.toThrow();

    const enabled = await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 32,
      method: 'plugin.set-enabled',
      params: { pluginId: '@topos/plugin-external-agent', enabled: true },
    });
    expect(enabled).not.toHaveProperty('error');
    await expect(externalTasks(host, 'owner', 'workspace')).resolves.toEqual([]);
  } finally {
    await host.closePluginDataScopes();
    await host.dispose();
    await rm(home, { recursive: true, force: true });
  }
}, 40000);
