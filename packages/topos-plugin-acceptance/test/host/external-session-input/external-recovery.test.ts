import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { expect, it } from 'vitest';
import { ToposHost } from '../../fixtures/external-test-host.js';
import { engineSubmit } from '../../fixtures/external-engine-submit.js';
import { externalTasks, workOf } from '../../fixtures/external-owner.js';
import { externalWireFixture } from '../../fixtures/external-wire-fixture.js';
import type { ServerFrame } from '@topos/core/protocol';
import type { ProcessLaunch, ProcessSupervisor } from '@topos/plugin-external-agent';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';

/*
 * P1-g：`@` 派发入口已删，这两条改从模型优先引擎路径进入（Codex 引擎、完全放行档）。
 * 引擎的命令名固定是 `codex`，夹具里的进程替身按这个命令名接管。
 */

it('启动端口抛出异常时也在当前对话发送原因及终态，不遗留空白运行消息', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-missing-'));
  const native = createNodeProcessSupervisor();
  const host = new ToposHost({
    home,
    homedir: home,
    processSupervisor: {
      dispose: () => native.dispose(),
      async launch(options) {
        if (options.command === 'codex') {
          throw new Error('LAUNCH_FAILED');
        }
        return native.launch(options);
      },
    },
  });
  try {
    await host.createWorkspace('workspace', '工作空间');
    await host.createSession('parent', 'workspace');
    await engineSubmit(host, 'parent', '检查');
    await pollExternal(async () => (await externalTasks(host, 'parent'))[0]?.status, {
      timeout: 10000,
    }).toBe('failed');
    const task = (await externalTasks(host, 'parent'))[0]!;
    expect(task.error).toEqual(expect.any(String));
    /*
     * 引擎会话的终态经工作项与会话相位交回（不再像旧 @ 对话那样另发一条说话帧）：
     * 这一轮的工作项落到失败，会话离开运行中，不遗留一条转着圈的空白运行。
     */
    const frames = host.sessions.framesAfter('parent', 0) as readonly ServerFrame[];
    const events = frames.flatMap((frame) => (frame.kind === 'event' ? [frame.event] : []));
    expect(events).toContainEqual(
      expect.objectContaining({
        type: '$unknown',
        payload: expect.objectContaining({
          changed: expect.arrayContaining([
            expect.objectContaining({ assignee: 'self', status: 'failed' }),
          ]),
        }),
      }),
    );
    await pollExternal(() => host.sessions.get('parent')?.phase).not.toBe('running');
  } finally {
    await host.closePluginDataScopes();
    await host.releaseSessionLocks();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

/** 把引擎命令名 `codex` 交给夹具里那份用 Node 跑的 app-server 脚本。 */
function codexAsScript(base: ProcessSupervisor): ProcessSupervisor {
  return {
    dispose: () => base.dispose(),
    launch: (options: ProcessLaunch) =>
      base.launch(
        options.command === 'codex' ? { ...options, command: process.execPath } : options,
      ),
  };
}

it('重启修复未载入会话的旧父项后，新会话仍能直接执行', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-recovery-'));
  const fixture = await externalWireFixture(home);
  await writeFile(path.join(fixture.project, 'release'), '');
  let host = new ToposHost({
    home,
    homedir: home,
    processSupervisor: codexAsScript(fixture.supervisor()),
  });
  try {
    await host.createWorkspace('workspace', '工作空间');
    await host.createSession('old', 'workspace');
    await engineSubmit(host, 'old', '首次任务');
    await pollExternal(async () => (await externalTasks(host, 'old'))[0]?.status, {
      timeout: 10000,
    }).toBe('completed');
    const task = (await externalTasks(host, 'old'))[0]!;
    await (await workOf(host, task)).apply([{ kind: 'reopen', id: `external-agents-${task.id}` }]);
    await host.closePluginDataScopes();
    await host.releaseSessionLocks();
    host.dispose();
    host = new ToposHost({
      home,
      homedir: home,
      processSupervisor: codexAsScript(fixture.supervisor()),
    });
    await host.createSession('new', 'workspace');
    expect(host.sessions.get('old')).toBeUndefined();
    // 重启后运行时先恢复完再答：任务控制面这一问即等恢复。
    await expect(externalTasks(host, 'new', 'workspace')).resolves.toEqual([]);
    await engineSubmit(host, 'new', '新的任务');
    await pollExternal(async () => (await externalTasks(host, 'new'))[0]?.status, {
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
