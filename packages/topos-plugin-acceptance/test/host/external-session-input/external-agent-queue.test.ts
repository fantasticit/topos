/**
 * **引擎会话按轮执行：排队的话在平台队列里，不在外部任务自己的队里。**
 *
 * 引擎这一轮在跑时再点引擎的几句，插件一律交平台排队（认领结果 `queued`），平台在这一轮收场后
 * 逐句放行、再问一次认领。插件不再用外部任务自己的队接后来的话——两套队列混用时，用户在界面上
 * 改的是一份，真正发出去的是另一份。所以这里的断言一律落在**账本上**：平台那张表有没有这几句、
 * 外部任务的队是不是空的、平台队列的改动有没有生效。
 */
import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { createNodeProcessSupervisor } from '@topos/plugin-local-engines/node';
import { ToposHost } from '../../fixtures/external-test-host.js';
import { dispatchControl } from '@/control.js';
import { engineSubmit } from '../../fixtures/external-engine-submit.js';
import type { JsonRpcResponse } from '@/types.js';
import { mixedSupervisor } from '../../fixtures/external-conversation-fixture.js';
import { pollExternal } from '../../fixtures/external-poll.js';
import { disposeTestHost, provisionModel, tempHome } from '@host-test/support.js';

function resultOf(response: JsonRpcResponse): unknown {
  if (!('result' in response)) {
    throw new Error(`调用失败：${JSON.stringify(response)}`);
  }
  return response.result;
}

/** 插件落盘的任务记录（读任务的控制方法已删；与下面「关闭运行时」一条同样直接读落盘结果）。 */
async function persistedTasks(
  host: ToposHost,
): Promise<readonly { readonly status: string; readonly queue: readonly unknown[] }[]> {
  const keys = (await host.process.docs.list()).filter((key) => /\/tasks\/[^/]+\.json$/u.test(key));
  return Promise.all(keys.map(async (key) => JSON.parse((await host.process.docs.read(key))!)));
}

async function queueControl(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<JsonRpcResponse> {
  return dispatchControl(host, { jsonrpc: '2.0', id: method, method, params });
}

it('引擎这一轮在跑时再点引擎的几句排进平台队列，外部任务自己的队始终为空', async () => {
  const home = await tempHome();
  const project = path.join(home, 'project');
  await mkdir(project);
  const fixture = mixedSupervisor(createNodeProcessSupervisor(), true);
  const host = new ToposHost({ home, homedir: home, processSupervisor: fixture.supervisor });
  try {
    await host.createWorkspace('workspace', '工作区');
    host.selectWorkspace('workspace');
    await host.createSession('external', 'workspace');

    // 引擎入口选「完全放行」：菜单里二次确认即授权，第一句直接开跑（夹具按住第一轮）。
    await engineSubmit(host, 'external', '第一句');
    await pollExternal(() => fixture.starts.length).toBe(1);

    await engineSubmit(host, 'external', '第二句');
    await engineSubmit(host, 'external', '第三句');
    expect(host.sessions.queueOf('external').map((item) => item.text)).toEqual([
      '第二句',
      '第三句',
    ]);
    expect((await persistedTasks(host)).map((task) => task.queue)).toEqual([[]]);

    // 平台队列的改动照常生效：撤掉一句，平台那张表随之变化，外部任务的队仍是空的。
    const queued = host.sessions.queueOf('external');
    expect(
      resultOf(
        await queueControl(host, 'session.queue.remove', {
          sessionId: 'external',
          id: queued[1]!.id,
        }),
      ),
    ).toMatchObject({ ok: true });
    expect(host.sessions.queueOf('external').map((item) => item.text)).toEqual(['第二句']);
    expect((await persistedTasks(host)).map((task) => task.queue)).toEqual([[]]);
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
    await host.createSession('external', 'workspace');
    await engineSubmit(host, 'external', '保持运行');
    await pollExternal(async () => (await persistedTasks(host)).map((task) => task.status)).toEqual(
      ['running'],
    );

    await host.closePluginDataScopes();

    expect((await persistedTasks(host)).map((task) => task.status)).toEqual(['interrupted']);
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
