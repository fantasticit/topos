/**
 * 外部 Agent 会话在真实宿主里的收场：固定引擎会话的失败恢复、引擎会话的执行目录。
 *
 * P1-g：`@` 派发入口已删（D01）。原先专测 `@` 对话派发的几条（@ 失败说话帧、@ 排队文件快照、
 * @ 目录附注拒收、@ 追加队列、原生运行中 @ 入队、无主模型 @ 切换执行者、@ 停止后等进程退出
 * 再结算）随入口一并删除；升级前留下的 @ 输入被拒收的验收在 `external-queue-release.test.ts`。
 * 工作区根执行改从模型优先引擎路径进入。
 */
import { mixedSupervisor } from '../../fixtures/external-conversation-fixture.js';
import { engineSubmit } from '../../fixtures/external-engine-submit.js';
import { mkdtemp, rm, mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { expect, it } from 'vitest';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';
import { ToposHost } from '../../fixtures/external-test-host.js';
import { dispatchControl } from '@/control.js';
import { createEngineSession, externalTasks } from '../../fixtures/external-owner.js';
import { REPLAY_NOTICE_CODES, type ServerFrame } from '@topos/core/protocol';
import type { AgentEnvelope } from '@/types.js';

it.each([false, true])(
  '固定引擎失败以原文恢复，只有改写过的队列需要另发正文（改写：%s）',
  async (edited) => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-bound-failure-'));
    let finishFirst!: () => void;
    const first = new Promise<void>((done) => {
      finishFirst = done;
    });
    const original = '排队时输入的正文';
    const revised = '修改后执行的正文';
    const fixture = mixedSupervisor(
      createNodeProcessSupervisor(),
      false,
      undefined,
      async (text) => {
        if (!edited || text.includes(revised)) {
          return 'CODEX_TEST_ERROR';
        }
        await first;
        return undefined;
      },
    );
    const host = new ToposHost({ home, homedir: home, processSupervisor: fixture.supervisor });
    try {
      await host.createWorkspace('workspace', '工作空间');
      host.selectWorkspace('workspace');
      const workspace = await host.workspaceOf('workspace');
      await createEngineSession(host, {
        workspaceId: 'workspace',
        sessionId: 'bound',
        agent: 'codex',
        project: await realpath(workspace.scope.root),
      });
      const envelopes: AgentEnvelope[] = [];
      const listener = (envelope: AgentEnvelope) => envelopes.push(envelope);
      const broadcast: AgentEnvelope[] = [];
      host.onEnvelope((envelope) => broadcast.push(envelope));
      host.onEnvelope(listener);
      await host.attach(listener, 'bound');
      await host.submit('bound', edited ? '执行检查' : original, 'danger-full-access');
      await pollExternal(() => host.requests.list('bound').length).toBe(1);
      host.requests.answer('bound', host.requests.list('bound')[0]!.id, {
        type: 'input',
        outcome: 'answered',
        choiceId: 'authorize-task',
      });
      if (edited) {
        await pollExternal(() => fixture.prompts.length).toBe(1);
        await host.submit('bound', original, 'danger-full-access');
        await pollExternal(async () => (await externalTasks(host, 'bound'))[0]?.queue.length).toBe(
          1,
        );
        const queued = (await externalTasks(host, 'bound'))[0]!.queue[0]!;
        const update = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 'edit',
          method: 'session.queue.update',
          params: { sessionId: 'bound', id: queued.id, text: revised },
        });
        expect(update).toHaveProperty('result.ok', true);
        finishFirst();
        await pollExternal(() => fixture.prompts).toContainEqual(expect.stringContaining(revised));
      }
      await pollExternal(
        () =>
          envelopes.some(
            (envelope) =>
              envelope.type === 'status' && envelope.phase === 'idle' && Boolean(envelope.reason),
          ),
        { timeout: 10000 },
      ).toBe(true);

      const userFrame = (host.sessions.framesAfter('bound', 0) as readonly ServerFrame[]).find(
        (frame) =>
          frame.kind === 'event' &&
          frame.event.type === 'notice' &&
          frame.event.code === REPLAY_NOTICE_CODES.user &&
          frame.event.message === original,
      );
      expect(userFrame?.runId).toEqual(expect.any(String));
      expect(envelopes).toContainEqual(
        expect.objectContaining({
          type: 'status',
          phase: 'idle',
          failedUserFrameId: userFrame?.runId,
        }),
      );
      expect(
        envelopes.filter((envelope) => envelope.type === 'status').at(-1)?.failedInputText,
      ).toBe(edited ? revised : undefined);
      expect(
        broadcast.some((envelope) => envelope.type === 'status' && envelope.failedInputText),
      ).toBe(false);
      const reconnected: AgentEnvelope[] = [];
      await host.attach((envelope) => reconnected.push(envelope), 'bound');
      expect(
        reconnected.filter((envelope) => envelope.type === 'status').at(-1)?.failedInputText,
      ).toBe(edited ? revised : undefined);
      expect(reconnected).toContainEqual(
        expect.objectContaining({
          type: 'status',
          failedUserFrameId: userFrame?.runId,
        }),
      );
    } finally {
      finishFirst();
      await host.closePluginDataScopes();
      await host.dispose();
      await rm(home, { recursive: true, force: true });
    }
  },
);

it.each([false, true])('引擎会话直接在工作区文件根执行（自定义根：%s）', async (custom) => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-conversation-root-'));
  const fixture = mixedSupervisor(createNodeProcessSupervisor());
  const host = new ToposHost({ home, homedir: home, processSupervisor: fixture.supervisor });
  try {
    await host.createWorkspace(
      'workspace',
      '工作空间',
      custom ? path.join(home, 'custom') : undefined,
    );
    host.selectWorkspace('workspace');
    await host.createSession('parent', 'workspace');
    const workspace = await host.workspaceOf('workspace');
    await mkdir(path.join(workspace.scope.root, 'files'), { recursive: true });
    await engineSubmit(host, 'parent', '使用默认目录');
    expect(host.requests.list('parent')).toEqual([]);
    await pollExternal(async () => (await externalTasks(host, 'parent'))[0]?.status).toBe(
      'completed',
    );
    expect((await externalTasks(host, 'parent'))[0]?.directory.project).toBe(
      await realpath(workspace.scope.root),
    );
  } finally {
    await host.closePluginDataScopes();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

/*
 * 原 `@` 路径「停止后等进程退出再结算」迁到引擎会话（按推荐补充裁决）：任务一取消就回空闲会让
 * 下一句撞上还没结束的原生轮次。P2-6 起 Codex 引擎会话跑在常驻 app-server 上，停止只发
 * `turn/interrupt`、不停进程，所以「真正结束」改为**原生轮次交回终态**。判据挂在外部程序
 * **已被要求中断**这一时点——它在取消落盘之后，缺陷形态下相位此刻必然已回空闲；之后由闸门
 * 放行、程序交回 `interrupted` 终态，相位才可以回空闲。进程本身始终没被要求停止。
 */
it('引擎会话按停止后保持占用，直到原生轮次真正交回终态才回到空闲', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-engine-stop-exit-'));
  let release!: () => void;
  const exitGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const fixture = mixedSupervisor(createNodeProcessSupervisor(), true, exitGate);
  let interruptRequested = false;
  let stopRequested = false;
  const supervisor: typeof fixture.supervisor = {
    ...fixture.supervisor,
    async launch(options) {
      const child = await fixture.supervisor.launch(options);
      return {
        ...child,
        async write(text) {
          if ((JSON.parse(text) as { method?: string }).method === 'turn/interrupt') {
            interruptRequested = true;
          }
          await child.write(text);
        },
        async stop() {
          stopRequested = true;
          await child.stop();
        },
      };
    },
  };
  const host = new ToposHost({ home, homedir: home, processSupervisor: supervisor });
  try {
    await host.createWorkspace('workspace', '工作空间');
    host.selectWorkspace('workspace');
    await host.createSession('parent', 'workspace');
    await engineSubmit(host, 'parent', '等待停止');
    await pollExternal(() => fixture.prompts.length).toBe(1);
    expect(host.sessions.require('parent').phase).toBe('running');
    host.interruptSession('parent');
    await pollExternal(async () => (await externalTasks(host, 'parent'))[0]?.status).toBe(
      'cancelled',
    );
    await pollExternal(() => interruptRequested).toBe(true);
    expect(host.sessions.require('parent').phase).not.toBe('idle');
    release();
    await pollExternal(() => host.sessions.require('parent').phase).toBe('idle');
    expect(stopRequested).toBe(false);
  } finally {
    release();
    await host.closePluginDataScopes();
    host.dispose();
    // 断言失败时被放行的那一轮可能还在收尾写盘：重试删除，不让清理错误盖住真正的失败。
    await rm(home, { recursive: true, force: true, maxRetries: 5 });
  }
});
import { pollExternal } from '../../fixtures/external-poll.js';
