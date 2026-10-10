/**
 * 真实 Host + 真实 External：主模型正跑着时 `@` 一句先进平台会话队列（外部进程一个都不起），
 * 这一轮收尾后平台泵放行，外部 Agent 带着排队时解析好的执行目录接手，收场后相位落回 idle。
 */
import { mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { expect, it } from 'vitest';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';

import { externalRuntimeFor } from '@/external-agent-runtime.js';
import { mixedSupervisor } from '../../fixtures/external-conversation-fixture.js';
import { pollExternal } from '../../fixtures/external-poll.js';
import { disposeTestHost, drainingDriver, provisionModel, tempHome } from '@host-test/support.js';
import { ToposHost } from '../../fixtures/external-test-host.js';
import { externalProjectNote } from '../../fixtures/external-project-note.js';

it('主模型运行中 @ 外部 Agent：先排平台队列，这一轮收尾后放行并带着原目录执行', async () => {
  const home = await tempHome();
  const project = path.join(home, 'project');
  await mkdir(project);
  const fixture = mixedSupervisor(createNodeProcessSupervisor());
  const model = drainingDriver();
  const host = new ToposHost({
    home,
    homedir: home,
    processSupervisor: fixture.supervisor,
    driver: model.driver,
  });
  try {
    await host.createWorkspace('workspace', '工作区');
    host.selectWorkspace('workspace');
    await provisionModel(host);
    await host.createSession('parent', 'workspace');
    // 替身 driver 把这一轮挂到 finish() 为止，提交本身也跟着挂着。
    const first = host.submit('parent', '主模型这一轮', 'read-only');
    await pollExternal(() => host.sessions.require('parent').phase).toBe('running');

    await host.submit(
      'parent',
      '@agent{codex} 排队后执行',
      'read-only',
      undefined,
      undefined,
      undefined,
      undefined,
      externalProjectNote(project),
    );
    expect(host.sessions.queueOf('parent').map((item) => item.text)).toEqual([
      '@agent{codex} 排队后执行',
    ]);
    expect(fixture.starts).toEqual([]);

    model.finish('parent');
    await first;
    await pollExternal(() => fixture.prompts.length).toBe(1);
    const runtime = externalRuntimeFor(host);
    await pollExternal(async () => (await runtime.listTasks('parent'))[0]?.status).toBe(
      'completed',
    );
    expect((await runtime.listTasks('parent'))[0]?.directory.project).toBe(await realpath(project));
    expect(model.started).toEqual(['主模型这一轮']);
    expect(host.sessions.queueOf('parent')).toEqual([]);
    await pollExternal(() => host.sessions.require('parent').phase).toBe('idle');
  } finally {
    await host.closePluginDataScopes();
    await host.releaseSessionLocks();
    await disposeTestHost(host, home);
  }
}, 30_000);
