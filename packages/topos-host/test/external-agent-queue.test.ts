/**
 * **绑了外部执行引擎的会话，待发队列不在宿主手里。**
 *
 * 同一个 `session.queue.*`，两条会话会落到两个完全不同的账本上：普通会话改的是宿主
 * 自己那张队列表（`run-queue.ts`），而绑了外部 Agent 的会话，那几句话排在**外部任务
 * 自己的队**里——它跨进程、跨重启存在，宿主那张表里根本没有它们。分岔就在
 * `externalQueueControl`：认领了就自己答，没认领才落回宿主。
 *
 * 认领错的两种形态都不报错，只会让用户"点了没反应"：该认领的没认领（改到了一张空表
 * 上，外部那一句照发）、不该认领的认领了（普通会话的队列操作被一句 not-found 顶回去）。
 * 所以这里的断言一律落在**账本上**——外部任务的队变没变、宿主那张表动没动。
 */
import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';
import { ToposHost } from '@test/test-host.js';
import { dispatchControl } from '@/control.js';
import { externalRuntimeFor } from '@/external-agent-runtime.js';
import type { JsonRpcResponse } from '@/types.js';
import { mixedSupervisor } from '@test/external-conversation-fixture.js';
import { pollExternal } from '@test/external-poll.js';
import {
  disposeTestHost,
  provisionModel,
  queueSink,
  queuedTextsOf,
  tempHome,
} from '@test/support.js';

function resultOf(response: JsonRpcResponse): unknown {
  if (!('result' in response)) {
    throw new Error(`调用失败：${JSON.stringify(response)}`);
  }
  return response.result;
}

async function queueControl(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<JsonRpcResponse> {
  return dispatchControl(host, { jsonrpc: '2.0', id: method, method, params });
}

it('外部会话的队列操作落在外部任务的账本上，宿主自己那张队列表始终没有它们', async () => {
  const home = await tempHome();
  const project = path.join(home, 'project');
  await mkdir(project);
  const fixture = mixedSupervisor(createNodeProcessSupervisor(), true);
  const host = new ToposHost({ home, homedir: home, processSupervisor: fixture.supervisor });
  try {
    await host.createWorkspace('workspace', '工作区');
    host.selectWorkspace('workspace');
    resultOf(
      await queueControl(host, 'session.create', {
        sessionId: 'external',
        engine: { agent: 'codex', project },
      }),
    );

    /*
     * **还没派出任务的绑定：认领了，但明确答"没有这一项"。**
     *
     * 探针用改序而不是撤项：宿主那张表的撤项对未知 id 同样答 `not-found`
     *（`run-queue.ts` 的 `removeQueued` 走 `locate`），两条路同形，分不开。
     * **改序才分得开**——宿主的改序压根没有"找不到"这一档（`control.ts` 上那段
     * 注释：认不出的身份一律忽略），它无条件答 `{ ok: true }`。所以这里收到
     * `not-found`，只可能是外部那条路自己认领并答的。
     */
    expect(
      resultOf(
        await queueControl(host, 'session.queue.reorder', {
          sessionId: 'external',
          ids: ['nothing-queued-yet'],
        }),
      ),
    ).toEqual({ ok: false, reason: 'not-found' });

    await host.submit('external', '第一句', 'danger-full-access');
    await pollExternal(() => host.requests.list('external').length).toBe(1);
    const approval = host.requests.list('external')[0]!;
    host.requests.answer('external', approval.id, {
      type: 'input',
      outcome: 'answered',
      choiceId: 'authorize-task',
    });
    await pollExternal(() => fixture.starts.length).toBe(1);

    const runtime = externalRuntimeFor(host);
    await host.submit('external', '第二句', 'danger-full-access');
    await host.submit('external', '第三句', 'danger-full-access');
    await pollExternal(async () => (await runtime.listTasks('external'))[0]?.queue.length).toBe(2);
    const queued = (await runtime.listTasks('external'))[0]!.queue;
    expect(queued.map((item) => item.text)).toEqual(['第二句', '第三句']);
    /*
     * 这三句一句都没进宿主那张表——外部会话的排队是外部任务自己在记账。
     */
    expect(host.sessions.queueOf('external')).toEqual([]);

    const owner = await externalRuntimeFor(host).openSession('workspace', 'external');
    const source = path.join(owner.workspace.scope.root, 'uploads', 'input.txt');
    await mkdir(path.dirname(source), { recursive: true });
    await writeFile(source, '队列编辑后的文件');
    const editedSource = '参考 @file{uploads/input.txt|input.txt} 完成检查';
    expect(
      resultOf(
        await queueControl(host, 'session.queue.edit.start', {
          sessionId: 'external',
          id: queued[0]!.id,
        }),
      ),
    ).toEqual({ ok: true });
    expect(
      resultOf(
        await queueControl(host, 'session.queue.update', {
          sessionId: 'external',
          id: queued[0]!.id,
          text: editedSource,
        }),
      ),
    ).toEqual({ ok: true });
    const edited = (await runtime.listTasks('external'))[0]!.queue[0]!;
    expect(edited.sourceText).toBe(editedSource);
    expect(edited.text).not.toContain('@file{');
    expect(edited.text).toContain('input.txt');

    /*
     * **重新连上来时界面看到的那一份队列，来自外部任务。**
     *
     * `attach` 会去刷新它（`host.ts` 的 `refreshExternalQueue`）；不刷的话，界面上是空的，
     * 而那两句话仍会依次发给外部 Agent——用户看不到自己排了什么。
     */
    const sink = queueSink(host, 'external');
    await pollExternal(() => queuedTextsOf(sink)).toEqual([editedSource, '第三句']);

    // 改序按 id 认领：用户按下按钮时看到的下标随时可能已经指向别人。
    expect(
      resultOf(
        await queueControl(host, 'session.queue.reorder', {
          sessionId: 'external',
          ids: [queued[1]!.id, queued[0]!.id],
        }),
      ),
    ).toEqual({ ok: true });
    await pollExternal(async () =>
      (await runtime.listTasks('external'))[0]?.queue.map((item) => item.text),
    ).toEqual(['第三句', edited.text]);

    // 撤掉一句，改的仍是外部那张队。
    expect(
      resultOf(
        await queueControl(host, 'session.queue.remove', {
          sessionId: 'external',
          id: queued[1]!.id,
        }),
      ),
    ).toEqual({ ok: true });
    await pollExternal(async () =>
      (await runtime.listTasks('external'))[0]?.queue.map((item) => item.text),
    ).toEqual([edited.text]);
    expect(host.sessions.queueOf('external')).toEqual([]);

    // 认不出的队列动作要当场拒绝，不能当成某个近似的动作去改队。
    expect(
      await queueControl(host, 'session.queue.discard', {
        sessionId: 'external',
        id: queued[0]!.id,
      }),
    ).toHaveProperty('error');
    const task = (await runtime.listTasks('external'))[0]!;
    expect(task.queue).toHaveLength(1);

    await host.closePluginDataScopes();
    const taskKey = (await host.process.docs.list()).find((key) =>
      key.endsWith(`/tasks/${task.id}.json`),
    );
    expect(taskKey).toBeTypeOf('string');
    const persisted = JSON.parse((await host.process.docs.read(taskKey!))!) as {
      readonly status: string;
      readonly queue: readonly unknown[];
    };
    expect(persisted).toMatchObject({ status: 'interrupted', queue: [] });
  } finally {
    await host.closePluginDataScopes();
    await host.releaseSessionLocks();
    await disposeTestHost(host, home);
  }
}, 30_000);

it('关闭外部运行时会中止运行中任务，并在会话资源释放前持久化终态', async () => {
  const home = await tempHome();
  const project = path.join(home, 'project');
  await mkdir(project);
  const fixture = mixedSupervisor(createNodeProcessSupervisor(), true);
  const host = new ToposHost({ home, homedir: home, processSupervisor: fixture.supervisor });
  try {
    await host.createWorkspace('workspace', '工作区');
    host.selectWorkspace('workspace');
    resultOf(
      await queueControl(host, 'session.create', {
        sessionId: 'external',
        engine: { agent: 'codex', project },
      }),
    );
    await host.submit('external', '保持运行', 'danger-full-access');
    await pollExternal(() => host.requests.list('external').length).toBe(1);
    const approval = host.requests.list('external')[0]!;
    host.requests.answer('external', approval.id, {
      type: 'input',
      outcome: 'answered',
      choiceId: 'authorize-task',
    });
    const runtime = externalRuntimeFor(host);
    await pollExternal(async () => (await runtime.listTasks('external'))[0]?.status).toBe(
      'running',
    );
    const task = (await runtime.listTasks('external'))[0]!;

    await host.closePluginDataScopes();

    const taskKey = (await host.process.docs.list()).find((key) =>
      key.endsWith(`/tasks/${task.id}.json`),
    );
    expect(taskKey).toBeTypeOf('string');
    const persisted = JSON.parse((await host.process.docs.read(taskKey!))!) as {
      readonly status: string;
    };
    expect(persisted.status).toBe('interrupted');
  } finally {
    await host.closePluginDataScopes();
    await host.releaseSessionLocks();
    await disposeTestHost(host, home);
  }
}, 30_000);

it('没有绑定外部执行引擎的会话，队列操作照旧落在宿主自己的队列表上', async () => {
  const home = await tempHome();
  const host = new ToposHost({ home, homedir: home });
  try {
    await host.createWorkspace('workspace', '工作区');
    host.selectWorkspace('workspace');
    await provisionModel(host);
    await host.createSession('plain', 'workspace');
    host.sessions.setPhase('plain', 'running');
    await host.submit('plain', '排队的一句', 'read-only');
    const queued = host.sessions.queueOf('plain');
    expect(queued.map((item) => item.text)).toEqual(['排队的一句']);

    expect(
      resultOf(
        await queueControl(host, 'session.queue.update', {
          sessionId: 'plain',
          id: queued[0]!.id,
          text: '改过的一句',
        }),
      ),
    ).toMatchObject({ ok: true });
    expect(host.sessions.queueOf('plain').map((item) => item.text)).toEqual(['改过的一句']);
  } finally {
    await disposeTestHost(host, home);
  }
});
