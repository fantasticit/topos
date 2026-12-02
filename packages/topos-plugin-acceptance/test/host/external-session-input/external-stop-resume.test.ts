import { promptBody } from '../../fixtures/external-conversation-fixture.js';
import { mkdtemp, writeFile, rm, access } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { expect, it } from 'vitest';
import { ToposHost } from '../../fixtures/external-test-host.js';
import { engineSubmit } from '../../fixtures/external-engine-submit.js';
import { externalTaskLog, externalTasks } from '../../fixtures/external-owner.js';
import { externalWireFixture } from '../../fixtures/external-wire-fixture.js';

it('引擎会话停止后立即继续，等待旧轮次收尾再恢复，后续指令不会滞留在取消状态', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-stop-resume-'));
  const fixture = await externalWireFixture(home);
  const host = new ToposHost({
    home,
    homedir: home,
    env: { ...process.env },
    processSupervisor: fixture.supervisor(),
  });
  try {
    await host.createWorkspace('workspace', '工作空间');
    await host.createSession('external', 'workspace');
    await engineSubmit(host, 'external', 'first');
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
    host.interruptSession('external');
    await engineSubmit(host, 'external', 'continue');
    await writeFile(path.join(fixture.project, 'release'), '');
    await expect
      .poll(
        async () => {
          const task = (await externalTasks(host, 'external'))[0];
          return { status: task?.status, error: task?.error };
        },
        {
          timeout: 10000,
        },
      )
      .toEqual({ status: 'completed', error: undefined });
    const task = (await externalTasks(host, 'external'))[0]!;
    const logs = await externalTaskLog(host, task);
    expect(
      logs
        .filter((row) => row.event.kind === 'input')
        .map((row) => promptBody(String(row.event.text))),
    ).toEqual([
      // 引擎会话的第一句随一份对话快照交出去，本轮指令在快照的 `instruction` 里。
      expect.stringContaining('"instruction":"first"'),
      expect.stringMatching(/^continue(?:\n\n|$)/u),
    ]);
    expect(task.providerSessionId).toBe('external-thread');
  } finally {
    await host.closePluginDataScopes();
    await host.releaseSessionLocks();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
}, 30000);
