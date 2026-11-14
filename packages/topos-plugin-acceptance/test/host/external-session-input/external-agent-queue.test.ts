/**
 * **绑了外部执行引擎的会话，待发队列不在宿主手里。**
 *
 * 同一个 `session.queue.*`，两条会话会落到两个完全不同的账本上：普通会话改的是宿主
 * 自己那张队列表（`run-queue.ts`），而绑了外部 Agent 的会话，那几句话排在**外部任务
 * 自己的队**里——它跨进程、跨重启存在，宿主那张表里根本没有它们。分岔就在
 * 宿主的通用转发（`session-input-claim.ts` 的 `forwardSessionQueue`）：这条会话的认领者
 * 发布着自己的队列快照就转给它，否则落回宿主。
 *
 * 认领错的两种形态都不报错，只会让用户"点了没反应"：该认领的没认领（改到了一张空表
 * 上，外部那一句照发）、不该认领的认领了（普通会话的队列操作被一句 not-found 顶回去）。
 * 所以这里的断言一律落在**账本上**——外部任务的队变没变、宿主那张表动没动。
 */
import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';
import { ToposHost } from '../../fixtures/external-test-host.js';
import { dispatchControl } from '@/control.js';
import { createEngineSession, externalTasks, sessionOf } from '../../fixtures/external-owner.js';
import type { JsonRpcResponse } from '@/types.js';
import { mixedSupervisor } from '../../fixtures/external-conversation-fixture.js';
import { pollExternal } from '../../fixtures/external-poll.js';
import {
  disposeTestHost,
  provisionModel,
  queueSink,
  queuedTextsOf,
  tempHome,
} from '@host-test/support.js';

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
    await createEngineSession(host, {
      workspaceId: 'workspace',
      sessionId: 'external',
      agent: 'codex',
      project,
    });

    /*
     * **还没有任何一句被认领：队列控制面落在平台自己那张表上。**
     *
     * 探针用改序：平台的改序没有"找不到"这一档（`control.ts` 上那段注释：认不出的身份
     * 一律忽略），无条件答 `{ ok: true }`。外部那条路要等这条会话的第一句被认领、
     * 并发布了自己的队列快照之后才接手。
     */
    expect(
      resultOf(
        await queueControl(host, 'session.queue.reorder', {
          sessionId: 'external',
          ids: ['nothing-queued-yet'],
        }),
      ),
    ).toEqual({ ok: true });

    await host.submit('external', '第一句', 'danger-full-access');
    await pollExternal(() => host.requests.list('external').length).toBe(1);
    /*
     * **认领之后、授权之前：队列控制面转给外部任务，由它明确拒绝。**
     *
     * 同一个改序，这一次答的是外部任务账本上的「待授权不能改队」——平台那张表的改序
     * 永远答 `{ ok: true }`，所以收到这一句只可能是认领者自己答的。
     */
    expect(
      resultOf(
        await queueControl(host, 'session.queue.reorder', {
          sessionId: 'external',
          ids: ['nothing-queued-yet'],
        }),
      ),
    ).toEqual({ ok: false, reason: 'preapproved' });
    const approval = host.requests.list('external')[0]!;
    host.requests.answer('external', approval.id, {
      type: 'input',
      outcome: 'answered',
      choiceId: 'authorize-task',
    });
    await pollExternal(() => fixture.starts.length).toBe(1);

    await host.submit('external', '第二句', 'danger-full-access');
    await host.submit('external', '第三句', 'danger-full-access');
    await pollExternal(async () => (await externalTasks(host, 'external'))[0]?.queue.length).toBe(
      2,
    );
    const queued = (await externalTasks(host, 'external'))[0]!.queue;
    expect(queued.map((item) => item.text)).toEqual(['第二句', '第三句']);
    /*
     * 这三句一句都没进宿主那张表——外部会话的排队是外部任务自己在记账。
     */
    expect(host.sessions.queueOf('external')).toEqual([]);

    const owner = await sessionOf(host, 'workspace', 'external');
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
    const edited = (await externalTasks(host, 'external'))[0]!.queue[0]!;
    expect(queued[0]!.inputId).toEqual(expect.any(String));
    expect(edited.inputId).toBe(queued[0]!.inputId);
    expect(edited.sourceText).toBe(editedSource);
    expect(edited.text).not.toContain('@file{');
    expect(edited.text).toContain('input.txt');

    /*
     * **重新连上来时界面看到的那一份队列，来自外部任务。**
     *
     * 认领者发布的队列快照就是平台推给客户端的那一份（`host.ts` 的 `emitQueue`）；
     * 不发布的话，界面上是空的，而那两句话仍会依次发给外部 Agent——用户看不到自己排了什么。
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
      (await externalTasks(host, 'external'))[0]?.queue.map((item) => item.text),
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
      (await externalTasks(host, 'external'))[0]?.queue.map((item) => item.text),
    ).toEqual([edited.text]);
    expect(host.sessions.queueOf('external')).toEqual([]);

    // 认不出的队列动作要当场拒绝，不能当成某个近似的动作去改队。
    expect(
      await queueControl(host, 'session.queue.discard', {
        sessionId: 'external',
        id: queued[0]!.id,
      }),
    ).toHaveProperty('error');
    const task = (await externalTasks(host, 'external'))[0]!;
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
    await createEngineSession(host, {
      workspaceId: 'workspace',
      sessionId: 'external',
      agent: 'codex',
      project,
    });
    await host.submit('external', '保持运行', 'danger-full-access');
    await pollExternal(() => host.requests.list('external').length).toBe(1);
    const approval = host.requests.list('external')[0]!;
    host.requests.answer('external', approval.id, {
      type: 'input',
      outcome: 'answered',
      choiceId: 'authorize-task',
    });
    await pollExternal(async () => (await externalTasks(host, 'external'))[0]?.status).toBe(
      'running',
    );
    const task = (await externalTasks(host, 'external'))[0]!;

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
