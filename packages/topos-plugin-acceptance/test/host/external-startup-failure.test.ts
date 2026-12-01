import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { expect, it } from 'vitest';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';
import { ToposHost } from '../fixtures/external-test-host.js';
import { engineSubmit } from '../fixtures/external-engine-submit.js';
import { externalTasks, sessionOf } from '../fixtures/external-owner.js';
import { pollExternal } from '../fixtures/external-poll.js';
import type { AgentEnvelope } from '@/types.js';

/*
 * P1-g：`@` 派发入口已删，这里改从模型优先引擎路径进入（完全放行档）。没有引擎的两款程序
 * （Gemini、Antigravity）用户已无法直接发起，相应两行随入口删除。
 */
const ENGINE_OF = { claude: 'claude-cli', codex: 'codex' } as const;

it.each(['claude', 'codex'] as const)(
  '%s 真实子进程启动失败的原文进入引擎会话和会话日志',
  async (provider) => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-startup-failure-'));
    const program = path.join(home, 'cli.mjs');
    const diagnostic = `${provider}_STARTUP_REJECTED`;
    const command = provider;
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
      await host.createWorkspace('workspace', '工作空间');
      host.selectWorkspace('workspace');
      await host.createSession('parent', 'workspace');
      const envelopes: AgentEnvelope[] = [];
      host.onEnvelope((envelope) => envelopes.push(envelope));
      await engineSubmit(host, 'parent', '检查启动', ENGINE_OF[provider]);
      await pollExternal(async () => (await externalTasks(host, 'parent'))[0]?.status, {
        timeout: 10000,
      }).toBe('failed');
      const task = (await externalTasks(host, 'parent'))[0]!;
      expect(task.error).toContain(diagnostic);
      // 引擎会话的失败原因随会话相位交给在线客户端（旧 @ 对话另发说话帧，这里不再有）。
      await pollExternal(() =>
        envelopes.some(
          (envelope) =>
            envelope.type === 'status' &&
            envelope.sessionId === 'parent' &&
            JSON.stringify(envelope).includes(diagnostic),
        ),
      ).toBe(true);
      const owner = await sessionOf(host, 'workspace', 'parent');
      const records = await owner.log.records();
      // 会话日志里留着原文（插件的任务卡据它重画失败原因）；引擎会话的平台历史回放不另带这段话。
      expect(JSON.stringify(records)).toContain(diagnostic);
    } finally {
      await host.closePluginDataScopes();
      host.dispose();
      await rm(home, { recursive: true, force: true });
    }
  },
);

it('引擎会话不能绕过旧版能力检查，实际任务进程不得启动', async () => {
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
    await engineSubmit(host, 'parent', '检查兼容性', 'claude-cli');
    await pollExternal(async () => (await externalTasks(host, 'parent'))[0]?.status, {
      timeout: 10000,
    }).toBe('failed');
    const task = (await externalTasks(host, 'parent'))[0]!;
    expect(task.error).toContain('--permission-prompts');
    await expect(access(marker)).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await host.closePluginDataScopes();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
