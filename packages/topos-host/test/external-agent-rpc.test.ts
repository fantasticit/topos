import { mkdir } from 'node:fs/promises';
import path from 'node:path';
/**
 * **外部 Agent 那条链的 RPC 边界。**
 *
 * 这一层自己不执行任何东西：它只做四件事——把方法名路由到对应的操作、把参数校验出来、
 * 把作用域（用户 / 工作区 / 会话）钉住、在「任务还在跑」时先把审阅动作拦下来。四件事
 * 一件都不产生可见的产物，于是**坏了的形态全都是"用户看到一句莫名其妙的报错"**：
 * 该拒的没拒（拿到别人工作区的任务）、该拦的没拦（在跑着的工作树上算差异）、
 * 该说清的说不清（缺参数崩在一个 `undefined` 上）。
 *
 * 判据统一取**结构**不取文案：拒绝要是一次说得出的拒绝（`Error`），不是一次
 * `TypeError`——后者意味着那道判定根本没跑，而两者在界面上都只是"失败了"。
 */
import { expect, it, vi } from 'vitest';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';
import {
  ExternalManager,
  type AgentProfile,
  type ExternalAgentConfig,
} from '@topos/plugin-external-agent';
import { ToposHost } from '@test/test-host.js';
import { dispatchControl } from '@/control.js';
import { externalSelectionOf, handleExternalAgent } from '@/external-agent-rpc.js';
import { externalRuntimeFor } from '@/external-agent-runtime.js';
import { mixedSupervisor } from '@test/external-conversation-fixture.js';
import { pollExternal } from '@test/external-poll.js';
import { disposeTestHost, tempHome } from '@test/support.js';

/**
 * 这一次失败**是怎么失败的**。
 *
 * 只断言 `rejects.toThrow()` 的话，「判定拒绝了它」与「判定没跑、崩在下一行」是同一个
 * 绿——而这一整个文件要守的恰恰就是那些判定跑没跑。返回拿到的那个错误对象，让每条用例
 * 自己去问它是不是一次**有意**的拒绝。
 */
async function failureOf(action: Promise<unknown>): Promise<unknown> {
  return action.then(
    () => undefined,
    (error: unknown) => error,
  );
}

/** 一次说得出理由的拒绝：是 `Error`，且不是"判定没跑"留下的 `TypeError`。 */
function expectDeliberate(failure: unknown): void {
  expect(failure).toBeInstanceOf(Error);
  expect(failure).not.toBeInstanceOf(TypeError);
}

interface LogRow {
  readonly seq: number;
}

it('执行引擎选择只认「不给」与 topos 两种不选，其余形状一律当调用方出错', () => {
  expect(externalSelectionOf(undefined)).toBeUndefined();
  expect(externalSelectionOf('topos')).toBeUndefined();
  expect(externalSelectionOf({ agent: 'codex', project: 'project-dir' })).toEqual({
    agent: 'codex',
    project: 'project-dir',
  });
  // 'codex' 这类裸字符串从前会被当成"不选"静默放过，而用户选的正是那一位。
  expect(() => externalSelectionOf('codex')).toThrow();
  expect(() => externalSelectionOf([{ agent: 'codex', project: 'project-dir' }])).toThrow();
  expect(() => externalSelectionOf(null)).toThrow();
  // 两项缺一不可：只有 agent 没有目录，起来之后不知道在哪儿跑。
  expect(() => externalSelectionOf({ agent: 'codex' })).toThrow();
  expect(() => externalSelectionOf({ project: 'project-dir' })).toThrow();
});

it('新增与删除的 Agent 档案落在同一份用户级配置上，列出读的是同一个真相源', async () => {
  const home = await tempHome();
  const host = new ToposHost({ home, homedir: home });
  try {
    const profile: AgentProfile = {
      id: 'local-cli',
      name: '本机命令行',
      provider: 'codex',
      command: 'local-cli',
      enabled: true,
    };
    const upserted = (await handleExternalAgent(host, 'external-agent.upsert', {
      profile,
    })) as ExternalAgentConfig;
    expect(upserted.profiles.map((one) => one.id)).toContain('local-cli');

    const listed = (await handleExternalAgent(host, 'external-agent.list', {})) as {
      readonly profiles: readonly AgentProfile[];
    };
    expect(listed.profiles.find((one) => one.id === 'local-cli')).toMatchObject({
      command: 'local-cli',
      name: '本机命令行',
    });

    const removed = (await handleExternalAgent(host, 'external-agent.remove', {
      id: 'local-cli',
    })) as ExternalAgentConfig;
    expect(removed.profiles.map((one) => one.id)).not.toContain('local-cli');
    expect(
      ((await handleExternalAgent(host, 'external-agent.list', {})) as ExternalAgentConfig).profiles
        .map((one) => one.id)
        .includes('local-cli'),
    ).toBe(false);

    // 删哪一个是必须说清的：少了 id 只能拒收，不能把"删除"理解成"删掉一个空标识"。
    expectDeliberate(await failureOf(handleExternalAgent(host, 'external-agent.remove', {})));
  } finally {
    await disposeTestHost(host, home);
  }
});

it('会话绑定：没绑过回的是 null，绑过之后回的是这条会话自己那一份', async () => {
  const home = await tempHome();
  const host = new ToposHost({ home, homedir: home });
  try {
    await host.createWorkspace('workspace', '工作区');
    host.selectWorkspace('workspace');
    await host.createSession('plain', 'workspace');
    /*
     * **null 不是可有可无的形状。** RPC 回 `undefined` 在信封里就是"没有 result"，
     * 界面区分不出"这条会话没绑执行引擎"与"这次查询没答上来"。
     */
    expect(await handleExternalAgent(host, 'external-agent.binding', { sessionId: 'plain' })).toBe(
      null,
    );

    await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 1,
      method: 'session.create',
      params: { sessionId: 'engine', engine: { agent: 'codex', project: home } },
    });
    expect(
      await handleExternalAgent(host, 'external-agent.binding', { sessionId: 'engine' }),
    ).toMatchObject({ engine: 'external', sessionId: 'engine', agent: 'codex' });
    // 绑定是按会话存的，另一条会话不该读到它。
    expect(await handleExternalAgent(host, 'external-agent.binding', { sessionId: 'plain' })).toBe(
      null,
    );
  } finally {
    await disposeTestHost(host, home);
  }
});

it('没有工作区可推导时，任务类操作是一次说得出的拒绝，不是崩在空作用域上', async () => {
  const home = await tempHome();
  const host = new ToposHost({ home, homedir: home });
  try {
    // 建了工作区但没选，会话也不存在：`externalScopeFor` 推不出任何工作区。
    await host.createWorkspace('workspace', '工作区');
    expectDeliberate(
      await failureOf(handleExternalAgent(host, 'external-agent.tasks', { sessionId: 'nobody' })),
    );
    // 显式给了工作区就不该被这道闸拦住——它拦的是"推不出来"，不是"没选中"。
    expect(
      await handleExternalAgent(host, 'external-agent.tasks', {
        sessionId: 'nobody',
        workspaceId: 'workspace',
      }),
    ).toEqual([]);
  } finally {
    await disposeTestHost(host, home);
  }
});

it('落定的任务：按会话与工作区筛选、日志游标、未记录的轮次与不支持的操作', async () => {
  const home = await tempHome();
  const project = path.join(home, 'project');
  await mkdir(project);
  const fixture = mixedSupervisor(createNodeProcessSupervisor());
  const host = new ToposHost({ home, homedir: home, processSupervisor: fixture.supervisor });
  try {
    await host.createWorkspace('workspace', '工作区');
    host.selectWorkspace('workspace');
    await host.createSession('parent', 'workspace');
    await host.submit(
      'parent',
      '@agent{codex} 第一次',
      'read-only',
      undefined,
      undefined,
      undefined,
      undefined,
      project,
    );
    const runtime = externalRuntimeFor(host);
    await pollExternal(async () => (await runtime.listTasks('parent'))[0]?.status).toBe(
      'completed',
    );
    const scope = { sessionId: 'parent', workspaceId: 'workspace' };
    const tasks = (await handleExternalAgent(host, 'external-agent.tasks', scope)) as readonly {
      readonly id: string;
    }[];
    expect(tasks).toHaveLength(1);
    const taskId = tasks[0]!.id;

    // 任务是按派发它的那条会话记账的，别人问不出来。
    expect(
      await handleExternalAgent(host, 'external-agent.tasks', {
        sessionId: 'someone-else',
        workspaceId: 'workspace',
      }),
    ).toEqual([]);

    expect(
      await handleExternalAgent(host, 'external-agent.inspect', { ...scope, taskId }),
    ).toMatchObject({
      id: taskId,
      status: 'completed',
      ownerSessionId: 'parent',
      workspaceId: 'workspace',
    });

    /*
     * **`after` 是游标，不是装饰。** 界面靠它增量拉执行过程；被忽略的话每次轮询都把
     * 整段日志重发一遍，而屏幕上看不出任何异常。
     */
    const all = (await handleExternalAgent(host, 'external-agent.logs', {
      ...scope,
      taskId,
    })) as readonly LogRow[];
    expect(all.length).toBeGreaterThan(1);
    const after = (await handleExternalAgent(host, 'external-agent.logs', {
      ...scope,
      taskId,
      after: all[0]!.seq,
    })) as readonly LogRow[];
    expect(after.map((row) => row.seq)).toEqual(all.slice(1).map((row) => row.seq));
    // 非数字的游标当没给，而不是拿它去比较——比较的结果会是一段空日志。
    expect(
      (
        (await handleExternalAgent(host, 'external-agent.logs', {
          ...scope,
          taskId,
          after: String(all[0]!.seq),
        })) as readonly LogRow[]
      ).map((row) => row.seq),
    ).toEqual(all.map((row) => row.seq));

    // 没有这一轮就直说，不能拿别的轮次的交付内容顶上。
    expectDeliberate(
      await failureOf(
        handleExternalAgent(host, 'external-agent.input', {
          ...scope,
          taskId,
          instructionId: 'turn-that-never-existed',
        }),
      ),
    );

    // 认不出的动作必须是拒绝：回 undefined 在界面上是"成功但没有数据"。
    expectDeliberate(
      await failureOf(handleExternalAgent(host, 'external-agent.rename', { ...scope, taskId })),
    );

    /*
     * Host 只传任务身份，锁内的 revision/status 二次校验由 manager 统一负责。
     * 这条 Wire 与插件包的锁闩交错用例成对：少了这里，Host 可再次绕回裸 workspace.diff。
     */
    const preview = {
      fingerprint: 'review',
      cleanTarget: true,
      files: [],
      patch: '',
      truncated: false,
    };
    const diff = vi.spyOn(ExternalManager.prototype, 'diff').mockResolvedValueOnce(preview);
    await expect(
      handleExternalAgent(host, 'external-agent.diff', {
        ...scope,
        taskId,
        targetBranch: 'main',
      }),
    ).resolves.toBe(preview);
    expect(diff).toHaveBeenCalledWith(taskId, 'parent', 'main', 'workspace');
    diff.mockRestore();

    /*
     * 差异与合入交给工作树那一层去答。这个项目目录不是 Git 仓库，于是它给出的是
     * 一次明确的拒绝——**关键是这一次拒绝来自工作树那一层**，见下一条用例：
     * 任务还在跑时，同样两个调用根本走不到这里。
     */
    expectDeliberate(
      await failureOf(handleExternalAgent(host, 'external-agent.diff', { ...scope, taskId })),
    );
    expectDeliberate(
      await failureOf(
        handleExternalAgent(host, 'external-agent.merge', {
          ...scope,
          taskId,
          fingerprint: 'whatever',
        }),
      ),
    );
  } finally {
    await host.closeExternalAgents();
    await disposeTestHost(host, home);
  }
}, 30_000);

it('任务还在跑时，审阅差异与合入先被拦下，取消则真的把这一轮和追加队列都收掉', async () => {
  const home = await tempHome();
  const project = path.join(home, 'project');
  await mkdir(project);
  const fixture = mixedSupervisor(createNodeProcessSupervisor(), true);
  const host = new ToposHost({ home, homedir: home, processSupervisor: fixture.supervisor });
  try {
    await host.createWorkspace('workspace', '工作区');
    host.selectWorkspace('workspace');
    await host.createSession('parent', 'workspace');
    const submit = (text: string) =>
      host.submit(
        'parent',
        `@agent{codex} ${text}`,
        'read-only',
        undefined,
        undefined,
        undefined,
        undefined,
        project,
      );
    await submit('第一次');
    const runtime = externalRuntimeFor(host);
    await pollExternal(() => fixture.starts.length).toBe(1);
    await submit('追加一句');
    await pollExternal(async () => (await runtime.listTasks('parent'))[0]?.queue.length).toBe(1);
    const scope = { sessionId: 'parent', workspaceId: 'workspace' };
    const running = (await runtime.listTasks('parent'))[0]!;
    expect(running.status).toBe('running');

    /*
     * **这道闸的判据是"走到哪一层才失败"。**
     *
     * `external-agent.merge` 少了 `fingerprint` 这个必填参数——闸放行的话，拒绝会来自
     * 参数校验（一个带 `INVALID_PARAMS` 的 `ControlError`）。闸真的拦住时，它在参数
     * 校验之前就抛了，于是这里拿到的是一个**不带那个码**的普通错误。
     */
    const merging = await failureOf(
      handleExternalAgent(host, 'external-agent.merge', { ...scope, taskId: running.id }),
    );
    expectDeliberate(merging);
    expect((merging as { code?: string }).code).toBeUndefined();
    expectDeliberate(
      await failureOf(
        handleExternalAgent(host, 'external-agent.diff', { ...scope, taskId: running.id }),
      ),
    );

    const cancelled = (await handleExternalAgent(host, 'external-agent.cancel', {
      ...scope,
      taskId: running.id,
    })) as { readonly status: string; readonly queue: readonly unknown[] };
    expect(cancelled.status).toBe('cancelled');
    // 取消的是整条任务：还没轮到的那一句不许留在队里等下一次唤醒。
    expect(cancelled.queue).toEqual([]);
    expect((await runtime.getTask(running.id, 'parent')).status).toBe('cancelled');
  } finally {
    await host.closeExternalAgents();
    await disposeTestHost(host, home);
  }
}, 30_000);
