import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { expect, it } from 'vitest';
import { upsertExternalProfile } from '@topos/plugin-external-agent';
import { ToposHost } from '../../fixtures/external-test-host.js';
import { externalProjectNote } from '../../fixtures/external-project-note.js';
import { externalRuntimeFor } from '@/external-agent-runtime.js';
import { externalWireFixture } from '../../fixtures/external-wire-fixture.js';
import type { ServerFrame } from '@topos/core/protocol';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';

it('启动端口抛出异常时也在当前对话发送原因及终态，不遗留空白运行消息', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-missing-'));
  const command = path.join(home, 'missing-external-cli.exe');
  const native = createNodeProcessSupervisor();
  const host = new ToposHost({
    home,
    homedir: home,
    processSupervisor: {
      dispose: () => native.dispose(),
      async launch(options) {
        if (options.command === command) {
          throw new Error('LAUNCH_FAILED');
        }
        return native.launch(options);
      },
    },
  });
  try {
    await host.createWorkspace('workspace', '工作空间');
    await host.createSession('parent', 'workspace');
    await upsertExternalProfile(host.process.docs, {
      id: 'codex',
      name: 'Codex',
      provider: 'codex',
      enabled: true,
      command,
    });
    await host.submit('parent', '@agent{codex} 检查', 'read-only');
    const runtime = externalRuntimeFor(host);
    await pollExternal(async () => (await runtime.listTasks('parent'))[0]?.status, {
      timeout: 10000,
    }).toBe('failed');
    const task = (await runtime.listTasks('parent'))[0]!;
    expect(task.error).toEqual(expect.any(String));
    const frames = host.sessions.framesAfter('parent', 0) as readonly ServerFrame[];
    const events = frames.flatMap((frame) => (frame.kind === 'event' ? [frame.event] : []));
    expect(events).toContainEqual(
      expect.objectContaining({
        type: '$unknown',
        payload: expect.objectContaining({
          speech: expect.objectContaining({ done: true, status: 'failed' }),
        }),
      }),
    );
    expect(events).toContainEqual(
      expect.objectContaining({
        type: '$unknown',
        payload: expect.objectContaining({
          speech: expect.objectContaining({ text: expect.stringContaining(task.error!) }),
        }),
      }),
    );
  } finally {
    await host.closePluginDataScopes();
    await host.releaseSessionLocks();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

it('重启修复未载入会话的旧父项后，新会话仍能直接执行', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-recovery-'));
  const fixture = await externalWireFixture(home);
  await writeFile(path.join(fixture.project, 'release'), '');
  let host = new ToposHost({ home, homedir: home, processSupervisor: fixture.supervisor() });
  try {
    await host.createWorkspace('workspace', '工作空间');
    await host.createSession('old', 'workspace');
    await upsertExternalProfile(host.process.docs, {
      id: 'codex',
      name: 'Codex',
      provider: 'codex',
      command: process.execPath,
      enabled: true,
    });
    await host.submit(
      'old',
      '@agent{codex} 首次任务',
      'read-only',
      undefined,
      undefined,
      undefined,
      undefined,
      externalProjectNote(fixture.project),
    );
    const runtime = externalRuntimeFor(host);
    await pollExternal(async () => (await runtime.listTasks('old'))[0]?.status, {
      timeout: 10000,
    }).toBe('completed');
    const task = (await runtime.listTasks('old'))[0]!;
    await (
      await runtime.workForTask(task)
    ).apply([{ kind: 'reopen', id: `external-agents-${task.id}` }]);
    await host.closePluginDataScopes();
    await host.releaseSessionLocks();
    host.dispose();
    host = new ToposHost({ home, homedir: home, processSupervisor: fixture.supervisor() });
    await host.createSession('new', 'workspace');
    expect(host.sessions.get('old')).toBeUndefined();
    await expect(externalRuntimeFor(host).ready).resolves.toBeUndefined();
    await host.submit(
      'new',
      '@agent{codex} 新的任务',
      'read-only',
      undefined,
      undefined,
      undefined,
      undefined,
      externalProjectNote(fixture.project),
    );
    await pollExternal(async () => (await externalRuntimeFor(host).listTasks('new'))[0]?.status, {
      timeout: 10000,
    }).toBe('completed');
  } finally {
    await host.closePluginDataScopes();
    await host.releaseSessionLocks();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
}, 30000);
import { pollExternal } from '../../fixtures/external-poll.js';
