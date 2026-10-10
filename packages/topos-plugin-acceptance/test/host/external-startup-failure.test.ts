import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { expect, it } from 'vitest';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';
import { upsertExternalProfile } from '@topos/plugin-external-agent';
import { ToposHost } from '../fixtures/external-test-host.js';
import { externalRuntimeFor } from '@/external-agent-runtime.js';
import { replayHistoryInto } from '@/history-replay.js';
import { pollExternal } from '../fixtures/external-poll.js';

it.each(['claude', 'codex', 'gemini', 'antigravity'] as const)(
  '%s 真实子进程启动失败的原文进入 @ 对话和历史回放',
  async (provider) => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-startup-failure-'));
    const program = path.join(home, 'cli.mjs');
    const diagnostic = `${provider}_STARTUP_REJECTED`;
    const command = provider === 'antigravity' ? 'agy' : provider;
    await writeFile(
      program,
      `
    if (process.argv.includes('--help')) {
      process.stdout.write('--print --output-format --verbose --include-partial-messages --permission-mode --permission-prompts --resume --model --effort --add-dir --approval-mode --skip-trust --include-directories --input-format --conversation --dangerously-skip-permissions --mcp-config');
    } else {
      process.stderr.write(${JSON.stringify(diagnostic)}, () => process.exit(1));
    }
  `,
    );
    const native = createNodeProcessSupervisor();
    const host = new ToposHost({
      home,
      homedir: home,
      processSupervisor: {
        dispose: () => native.dispose(),
        launch: (options) =>
          native.launch(
            options.command === command
              ? { ...options, command: process.execPath, args: [program, ...options.args] }
              : options,
          ),
      },
    });
    try {
      await upsertExternalProfile(host.process.docs, {
        id: provider,
        name: provider,
        provider,
        command,
        enabled: true,
      });
      await host.createWorkspace('workspace', '工作空间');
      host.selectWorkspace('workspace');
      await host.createSession('parent', 'workspace');
      await host.submit('parent', `@agent{${provider}} 检查启动`, 'read-only');
      const runtime = externalRuntimeFor(host);
      await pollExternal(async () => (await runtime.listTasks('parent'))[0]?.status, {
        timeout: 10000,
      }).toBe('failed');
      const task = (await runtime.listTasks('parent'))[0]!;
      expect(task.error).toContain(diagnostic);
      expect(JSON.stringify(host.sessions.framesAfter('parent', 0))).toContain(diagnostic);
      const owner = await runtime.openSession('workspace', 'parent');
      const records = await owner.log.records();
      expect(JSON.stringify(records)).toContain(diagnostic);
      const replayed: unknown[] = [];
      await replayHistoryInto({
        workspace: await host.workspaceOf('workspace'),
        sessionId: 'parent',
        emit: (frame) => {
          replayed.push(frame);
          return true;
        },
      });
      expect(JSON.stringify(replayed)).toContain(diagnostic);
    } finally {
      await host.closePluginDataScopes();
      host.dispose();
      await rm(home, { recursive: true, force: true });
    }
  },
);

it('手工输入 @ 不能绕过旧版能力检查，实际任务进程不得启动', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-old-cli-'));
  const program = path.join(home, 'cli.mjs');
  const marker = path.join(home, 'executed');
  await writeFile(
    program,
    `
    import { writeFileSync } from 'node:fs';
    if (process.argv.includes('--help')) {
      process.stdout.write('--print --output-format --verbose --include-partial-messages --permission-mode --resume');
    } else {
      writeFileSync(${JSON.stringify(marker)}, 'executed');
      process.stdout.write('{"type":"result","subtype":"success","is_error":false}\\n');
    }
  `,
  );
  const native = createNodeProcessSupervisor();
  const host = new ToposHost({
    home,
    homedir: home,
    processSupervisor: {
      dispose: () => native.dispose(),
      launch: (options) =>
        native.launch(
          options.command === 'claude'
            ? { ...options, command: process.execPath, args: [program, ...options.args] }
            : options,
        ),
    },
  });
  try {
    await host.createWorkspace('workspace', '工作空间');
    host.selectWorkspace('workspace');
    await host.createSession('parent', 'workspace');
    await host.submit('parent', '@agent{claude} 检查兼容性', 'read-only');
    const runtime = externalRuntimeFor(host);
    await pollExternal(async () => (await runtime.listTasks('parent'))[0]?.status, {
      timeout: 10000,
    }).toBe('failed');
    const task = (await runtime.listTasks('parent'))[0]!;
    expect(task.error).toContain('--permission-prompts');
    expect(JSON.stringify(host.sessions.framesAfter('parent', 0))).toContain(
      '--permission-prompts',
    );
    await expect(access(marker)).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await host.closePluginDataScopes();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
