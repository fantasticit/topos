import { mkdtemp, writeFile, rm, access } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { expect, it } from 'vitest';
import { ToposHost } from '@test/test-host.js';
import { externalRuntimeFor } from '@/external-agent-runtime.js';
import { upsertExternalProfile } from '@topos/plugin-external-agent';
import { externalWireFixture } from '@test/external-wire-fixture.js';

it('主 Agent 委派后确实启动进程，主轮次结束不取消，下一轮读取持久收件箱', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-delegate-wire-'));
  const fixture = await externalWireFixture(home);
  const host = new ToposHost({
    home,
    homedir: home,
    transport: fixture.transport,
    externalSupervisor: fixture.supervisor(),
    env: { ...process.env, TOPOS_API_KEY: 'TOPOS_SECRET_SENTINEL' },
  });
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
    await expect.poll(() => host.sessions.require('owner').phase, { timeout: 10000 }).toBe('idle');
    const runtime = externalRuntimeFor(host);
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
    const task = (await runtime.manager.repository.list('owner'))[0]!;
    expect(task.status).toBe('running');
    await writeFile(path.join(fixture.project, 'release'), '');
    expect((await runtime.manager.wait(task.id, 'owner')).status).toBe('completed');
    expect((await runtime.manager.inbox('owner', 'workspace')).length).toBe(1);
    await host.submit('owner', '读取结果', 'danger-full-access');
    await expect.poll(() => host.sessions.require('owner').phase, { timeout: 10000 }).toBe('idle');
    expect(JSON.stringify(fixture.requests.at(-1)?.messages)).toContain('EXTERNAL_RESULT_PROOF');
    expect(JSON.stringify(await runtime.manager.options.journal.read(task))).not.toContain(
      'TOPOS_SECRET_SENTINEL',
    );
  } finally {
    await host.closeExternalAgents();
    await host.releaseSessionLocks();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
}, 40000);
