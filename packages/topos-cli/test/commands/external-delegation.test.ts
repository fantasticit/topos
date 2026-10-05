import { mkdtemp, writeFile, mkdir, rm, access } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { expect, it } from 'vitest';
import { upsertExternalProfile } from '@topos/plugin-external-agent';
import { openProcess, openWorkspace, openSession } from '@/commands/runtime-scopes.js';
import { createTurnRunBody } from '@/commands/runtime-run-body.js';
import { cliExternalRuntime, closeCliExternalRuntime } from '@/commands/external-runtime.js';
import { externalWireFixture } from '@test/fixtures/external-wire.js';
import { externalAgentPluginContributions } from '@test/fixtures/plugin-contributions.js';

it('CLI 主运行经模型工具启动外部进程，释放运行层后任务继续并在下一轮投递结果', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-cli-delegate-'));
  const fixture = await externalWireFixture(home);
  const env = { ...process.env, TOPOS_HOME: home, TOPOS_API_KEY: 'TOPOS_SECRET_SENTINEL' };
  const context = openProcess({ home, homedir: home, env, modelTransport: fixture.transport });
  const workspace = await openWorkspace(context, {
    userId: 'local',
    workspaceId: 'default',
    createIfMissing: true,
  });
  await mkdir(workspace.scope.root, { recursive: true });
  const session = openSession(workspace, 'owner');
  const pluginContributions = await externalAgentPluginContributions();
  try {
    await upsertExternalProfile(context.docs, {
      id: 'codex',
      name: 'Codex',
      provider: 'codex',
      enabled: true,
      command: fixture.command,
    });
    const body = (runId: string) =>
      createTurnRunBody({
        session,
        runId,
        modelName: 'main',
        prompt: '处理任务',
        sandboxMode: 'danger-full-access',
        requiredEnforcement: 'full',
        env,
        pluginContributions,
      });
    const channel = {
      signal: new AbortController().signal,
      emit() {},
      ask: async () => ({
        type: 'input' as const,
        outcome: 'answered' as const,
        choiceId: 'authorize-task',
      }),
    };
    expect((await body('first')(channel)).status).toBe('ok');
    const runtime = cliExternalRuntime(context, 'local', env);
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
    expect((await body('second')(channel)).status).toBe('ok');
    expect(JSON.stringify(fixture.requests.at(-1)?.messages)).toContain('EXTERNAL_RESULT_PROOF');
    expect(JSON.stringify(await runtime.manager.options.journal.read(task))).not.toContain(
      'TOPOS_SECRET_SENTINEL',
    );
  } finally {
    await closeCliExternalRuntime(context);
    session.dispose();
    workspace.dispose();
    context.dispose();
    await rm(home, { recursive: true, force: true });
  }
}, 40000);
