import { promptBody } from '../../fixtures/external-conversation-fixture.js';
import { mkdtemp, writeFile, rm, access } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { expect, it } from 'vitest';
import { ToposHost } from '../../fixtures/external-test-host.js';
import {
  createEngineSession,
  externalTaskLog,
  externalTasks,
} from '../../fixtures/external-owner.js';
import { upsertExternalProfile } from '@topos/plugin-external-agent';
import { externalWireFixture } from '../../fixtures/external-wire-fixture.js';

it('外部会话停止后立即继续，等待旧进程收尾再恢复，后续指令不会滞留在取消状态', async () => {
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
    await upsertExternalProfile(host.process.docs, {
      id: 'codex',
      name: 'Codex',
      provider: 'codex',
      command: process.execPath,
      enabled: true,
    });
    await createEngineSession(host, {
      workspaceId: 'workspace',
      sessionId: 'external',
      agent: 'codex',
      project: fixture.project,
    });
    await host.submit('external', 'first', 'danger-full-access');
    await expect.poll(() => host.requests.list('external').length, { timeout: 10000 }).toBe(1);
    const pending = host.requests.list('external')[0]!;
    host.requests.answer('external', pending.id, {
      type: 'input',
      outcome: 'answered',
      choiceId: 'authorize-task',
    });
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
    await host.submit('external', 'continue', 'danger-full-access');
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
      expect.stringMatching(/^first(?:\n\n|$)/u),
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
