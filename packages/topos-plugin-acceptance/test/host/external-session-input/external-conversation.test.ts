import { EXTERNAL_RESULT_EVENT } from '@topos/plugin-external-agent';
import { mixedSupervisor, promptBody } from '../../fixtures/external-conversation-fixture.js';
import { externalProjectNote } from '../../fixtures/external-project-note.js';
import { mkdtemp, rm, mkdir, realpath, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { expect, it } from 'vitest';
import { readExternalBinding } from '@topos/plugin-external-agent';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';
import { ToposHost } from '../../fixtures/external-test-host.js';
import { dispatchControl } from '@/control.js';
import {
  createEngineSession,
  externalTaskLog,
  externalTasks,
  sessionOf,
  workOf,
} from '../../fixtures/external-owner.js';
import { replayHistoryInto } from '@/history-replay.js';
import { REPLAY_NOTICE_CODES, type ServerFrame } from '@topos/core/protocol';
import type { AgentEnvelope } from '@/types.js';
import { parseUnattendedPreapproval } from '@topos/core';

it('外部失败在当前对话发送具体原因与失败终态，父工作项不留在待办', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-conversation-failure-'));
  const fixture = mixedSupervisor(
    createNodeProcessSupervisor(),
    false,
    undefined,
    'CODEX_TEST_ERROR',
  );
  const host = new ToposHost({ home, homedir: home, processSupervisor: fixture.supervisor });
  try {
    await host.createWorkspace('workspace', '工作空间');
    host.selectWorkspace('workspace');
    await host.createSession('parent', 'workspace');
    const envelopes: AgentEnvelope[] = [];
    host.onEnvelope((envelope) => envelopes.push(envelope));
    await host.submit('parent', '@agent{codex} 执行检查', 'read-only');
    await pollExternal(async () => (await externalTasks(host, 'parent'))[0]?.status, {
      timeout: 10000,
    }).toBe('failed');
    const frames = host.sessions.framesAfter('parent', 0) as readonly ServerFrame[];
    const userFrame = frames.find(
      (frame) =>
        frame.kind === 'event' &&
        frame.event.type === 'notice' &&
        frame.event.code === REPLAY_NOTICE_CODES.user,
    );
    expect(userFrame?.runId).toEqual(expect.any(String));
    await pollExternal(() => envelopes).toContainEqual(
      expect.objectContaining({
        type: 'status',
        phase: 'idle',
        failedUserFrameId: userFrame?.runId,
      }),
    );
    const events = frames.flatMap((frame) => (frame.kind === 'event' ? [frame.event] : []));
    expect(JSON.stringify(events)).toContain('CODEX_TEST_ERROR');
    expect(events).toContainEqual(
      expect.objectContaining({
        type: '$unknown',
        payload: expect.objectContaining({
          speech: expect.objectContaining({ status: 'failed', done: true }),
        }),
      }),
    );
    expect(host.requests.list('parent')).toEqual([]);
    const task = (await externalTasks(host, 'parent'))[0]!;
    expect(
      (await (await workOf(host, task)).load()).every((item) => item.status === 'failed'),
    ).toBe(true);
  } finally {
    await host.closePluginDataScopes();
    await host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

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

it('原生队列放行使用提交时的文件副本，公开快照只携带执行目录', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-conversation-snapshot-'));
  const fixture = mixedSupervisor(createNodeProcessSupervisor());
  const host = new ToposHost({ home, homedir: home, processSupervisor: fixture.supervisor });
  try {
    await host.createWorkspace('workspace', '工作空间');
    host.selectWorkspace('workspace');
    await host.createSession('parent', 'workspace');
    const workspace = await host.workspaceOf('workspace');
    const source = path.join(workspace.scope.root, 'uploads', 'input.txt');
    await mkdir(path.dirname(source), { recursive: true });
    await writeFile(source, 'SUBMITTED_BYTES');
    const envelopes: AgentEnvelope[] = [];
    const listener = (event: AgentEnvelope) => {
      envelopes.push(event);
    };
    host.onEnvelope(listener);
    host.attach(listener, 'parent');
    host.sessions.setPhase('parent', 'running');
    const note = externalProjectNote(await realpath(workspace.scope.root));
    await host.submit(
      'parent',
      '@agent{codex} 检查 @file{uploads/input.txt|input.txt}',
      'read-only',
      undefined,
      undefined,
      undefined,
      undefined,
      note,
    );
    const queued = host.sessions.queueOf('parent')[0]!;
    const visible = envelopes.filter((event) => event.type === 'queue').at(-1);
    // 公开快照只回显客户端自己交的附注；认领者排队时留的文件副本快照不出宿主。
    expect(visible?.type === 'queue' ? visible.items : undefined).toEqual([
      { id: queued.id, at: queued.at, text: queued.text, annotations: note },
    ]);
    expect(JSON.stringify(visible)).not.toContain('SUBMITTED_BYTES');
    expect(JSON.stringify(visible)).not.toContain('deliveredText');
    await rm(source);
    host.sessions.clearQueue('parent');
    host.sessions.setPhase('parent', 'idle');
    await host.resumeQueued('parent', queued);
    expect(host.requests.list('parent')).toEqual([]);
    await pollExternal(() => fixture.prompts.length).toBe(1);
    const match = /"path":("(?:[^"\\]|\\.)*")/u.exec(fixture.prompts[0]!);
    expect(match).not.toBeNull();
    expect(await readFile(JSON.parse(match![1]!) as string, 'utf8')).toBe('SUBMITTED_BYTES');
  } finally {
    await host.closePluginDataScopes();
    await host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

it('停止后保留会话占用，直到 Provider 真实退出并完成结算', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-conversation-exit-'));
  const project = path.join(home, 'project');
  await mkdir(project);
  let release!: () => void;
  const exitGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const fixture = mixedSupervisor(createNodeProcessSupervisor(), true, exitGate);
  const host = new ToposHost({ home, homedir: home, processSupervisor: fixture.supervisor });
  try {
    await host.createWorkspace('workspace', '工作空间');
    host.selectWorkspace('workspace');
    await host.createSession('parent', 'workspace');
    await host.submit(
      'parent',
      '@agent{codex} 等待停止',
      'read-only',
      undefined,
      undefined,
      undefined,
      undefined,
      externalProjectNote(project),
    );
    expect(host.requests.list('parent')).toEqual([]);
    await pollExternal(() => fixture.starts.length).toBe(1);
    host.interruptSession('parent');
    await pollExternal(async () => (await externalTasks(host, 'parent'))[0]?.status).toBe(
      'cancelled',
    );
    expect(host.sessions.require('parent').phase).not.toBe('idle');
    release();
    await pollExternal(() => host.sessions.require('parent').phase).toBe('idle');
  } finally {
    release();
    await host.closePluginDataScopes();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

it.each([false, true])('未另选目录时直接使用工作区文件根（自定义根：%s）', async (custom) => {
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
    await host.submit('parent', '@agent{codex} 使用默认目录', 'read-only');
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

it('非法目录在提交应答前拒绝，保留客户端原请求用于修正重试', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-conversation-invalid-'));
  const fixture = mixedSupervisor(createNodeProcessSupervisor());
  const host = new ToposHost({ home, homedir: home, processSupervisor: fixture.supervisor });
  try {
    await host.createWorkspace('workspace', '工作空间');
    host.selectWorkspace('workspace');
    await host.createSession('parent', 'workspace');
    const response = await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 'invalid',
      method: 'session.submit',
      params: {
        sessionId: 'parent',
        text: '@agent{codex} 不应丢失的正文',
        annotations: externalProjectNote(path.join(home, 'missing')),
        sandboxMode: 'read-only',
      },
    });
    expect(response).toHaveProperty('error');
    expect(fixture.starts).toEqual([]);
    expect(host.requests.list('parent')).toEqual([]);
  } finally {
    await host.closePluginDataScopes();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

it('停止当前对话会取消外部追加队列，立即继续只执行新指令', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-conversation-stop-'));
  const project = path.join(home, 'project');
  await mkdir(project);
  const fixture = mixedSupervisor(createNodeProcessSupervisor(), true);
  const host = new ToposHost({ home, homedir: home, processSupervisor: fixture.supervisor });
  try {
    await host.createWorkspace('workspace', '工作空间');
    host.selectWorkspace('workspace');
    await host.createSession('parent', 'workspace');
    const submit = (text: string) =>
      dispatchControl(host, {
        jsonrpc: '2.0',
        id: text,
        method: 'session.submit',
        params: {
          sessionId: 'parent',
          text: `@agent{codex} ${text}`,
          annotations: externalProjectNote(project),
          sandboxMode: 'read-only',
        },
      });
    await submit('首次执行');
    expect(host.requests.list('parent')).toEqual([]);
    await pollExternal(() => fixture.starts.length).toBe(1);
    await submit('取消前追加');
    await pollExternal(async () => (await externalTasks(host, 'parent'))[0]?.queue.length).toBe(1);
    host.interruptSession('parent');
    await submit('停止后继续');
    await pollExternal(() => fixture.starts.length).toBe(2);
    await pollExternal(async () => (await externalTasks(host, 'parent'))[0]?.status).toBe(
      'completed',
    );
    expect(fixture.prompts).toHaveLength(2);
    // 独立目录和协作说明追加在空行后，此处核对业务指令及公开历史数据包。
    expect(promptBody(fixture.prompts[0]!).split('\n\n')[0]).toBe('首次执行');
    const body = promptBody(fixture.prompts[1]!).split('\n\n')[0]!;
    const packet = JSON.parse(body.split('\n').slice(1).join('\n'));
    expect(packet.instruction).toBe('停止后继续');
    expect(packet.messages.at(-1).status).toBe('cancelled');
    expect(fixture.prompts[1]).not.toContain('取消前追加');
    expect((await externalTasks(host, 'parent'))[0]?.queue).toEqual([]);
    await pollExternal(() => host.sessions.require('parent').phase).toBe('idle');
  } finally {
    await host.closePluginDataScopes();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

it('原生运行中收到 @ 指令只入原队列，不覆盖原生停止处理器', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-conversation-native-'));
  const fixture = mixedSupervisor(createNodeProcessSupervisor());
  const host = new ToposHost({ home, homedir: home, processSupervisor: fixture.supervisor });
  let stopped = false;
  try {
    await host.createWorkspace('workspace', '工作空间');
    host.selectWorkspace('workspace');
    await host.createSession('parent', 'workspace');
    host.sessions.setPhase('parent', 'running');
    host.sessions.bindAbort('parent', () => {
      stopped = true;
    });
    await host.submit('parent', '@agent{codex} 稍后执行', 'read-only');
    expect(host.sessions.queueOf('parent')).toHaveLength(1);
    expect(host.requests.list('parent')).toEqual([]);
    expect(fixture.starts).toEqual([]);
    host.interruptSession('parent');
    expect(stopped).toBe(true);
    expect(host.sessions.queueOf('parent')).toEqual([]);
  } finally {
    await host.closePluginDataScopes();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

it('无主模型的同一对话可直接 @、授权、切换执行者并重放各自回复', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-conversation-'));
  const project = path.join(home, 'project');
  await mkdir(project);
  const fixture = mixedSupervisor(createNodeProcessSupervisor());
  const host = new ToposHost({ home, homedir: home, processSupervisor: fixture.supervisor });
  try {
    await host.createWorkspace('workspace', '工作空间');
    host.selectWorkspace('workspace');
    await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 'create',
      method: 'session.create',
      params: { sessionId: 'parent' },
    });
    await host.createWorkspace('other', '另一个工作空间');
    const otherOwner = await sessionOf(host, 'workspace', 'other');
    const otherWorkspace = await sessionOf(host, 'other', 'parent');
    for (const isolated of [otherOwner, otherWorkspace]) {
      await isolated.log.append([{ type: 'user.message', text: 'ISOLATED_HISTORY', at: 1 }]);
    }
    await (
      await sessionOf(host, 'workspace', 'parent')
    ).log.append([
      { type: 'user.message', text: 'NATIVE_CONTEXT', at: 1 },
      { type: 'assistant.message', text: 'NATIVE_REPLY', reasoning: 'PRIVATE_REASONING', at: 2 },
    ]);
    for (const [index, agent] of ['codex', 'claude', 'codex'].entries()) {
      const response = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: index,
        method: 'session.submit',
        params: {
          sessionId: 'parent',
          text: `@agent{${agent}} 指令 ${index}`,
          annotations: externalProjectNote(project),
          sandboxMode: 'read-only',
        },
      });
      expect(response).not.toHaveProperty('error');
      expect(host.requests.list('parent')).toEqual([]);
      await pollExternal(() => fixture.starts.length).toBe(index + 1);
      await pollExternal(async () =>
        (await externalTasks(host, 'parent')).every((task) => task.status === 'completed'),
      ).toBe(true);
      await pollExternal(() => host.sessions.require('parent').phase).toBe('idle');
    }
    const tasks = await externalTasks(host, 'parent');
    expect(tasks).toHaveLength(2);
    expect((await host.listSessions('workspace')).map((session) => session.sessionId)).not.toEqual(
      expect.arrayContaining(tasks.map((task) => task.sessionId)),
    );
    expect(
      tasks.every((task) => task.sessionId !== 'parent' && task.delivery === 'conversation'),
    ).toBe(true);
    expect(
      await readExternalBinding(host.process.docs, 'parent', {
        userId: host.userId,
        workspaceId: 'workspace',
      }),
    ).toBeUndefined();
    expect(fixture.prompts.slice(0, 2).every((prompt) => prompt.includes('NATIVE_CONTEXT'))).toBe(
      true,
    );
    expect(fixture.prompts.slice(0, 2).every((prompt) => prompt.includes('NATIVE_REPLY'))).toBe(
      true,
    );
    expect(fixture.prompts[2]).not.toContain('NATIVE_CONTEXT');
    expect(fixture.prompts[2]).not.toContain('NATIVE_REPLY');
    expect(fixture.prompts[2]).toContain('CLAUDE_REPLY');
    expect(fixture.prompts.join('')).not.toMatch(/ISOLATED_HISTORY|PRIVATE_REASONING/u);
    expect(fixture.prompts[1]).toContain('CODEX_REPLY');
    expect(fixture.prompts[2]).toContain('CLAUDE_REPLY');
    expect(fixture.prompts[2]).toContain('指令 0');
    expect(fixture.prompts[2]).toContain('指令 1');
    const delivered = await Promise.all(tasks.map((task) => externalTaskLog(host, task)));
    expect(
      delivered
        .flat()
        .filter((row) => row.event.kind === 'input')
        .map((row) => row.event.text),
    ).toEqual(expect.arrayContaining(fixture.prompts));
    await expect(
      host.submit(
        'parent',
        '@agent{codex} 自动提交',
        'read-only',
        undefined,
        parseUnattendedPreapproval({ approvedMode: 'workspace-write', allowedViolations: [] }),
      ),
    ).rejects.toThrow();
    expect(fixture.prompts).toHaveLength(3);
    const logs = await externalTaskLog(host, tasks[0]!);
    expect(
      logs.some(
        (row) =>
          row.event.kind === 'authorization' &&
          (row.event.data as { source?: string } | undefined)?.source === 'direct-user-mention',
      ),
    ).toBe(true);
    const requestFrames = (host.sessions.framesAfter('parent', 0) as readonly ServerFrame[]).filter(
      (frame) => frame.kind === 'request',
    );
    expect(requestFrames).toEqual([]);
    const nativeFrame = host
      .journalOf('parent', 'native-after-external')
      .event({ type: 'notice', level: 'info', message: 'native' });
    expect(nativeFrame.runId).toBe('native-after-external');
    const owner = await sessionOf(host, 'workspace', 'parent');
    const records = await owner.log.records();
    expect(records.filter((record) => record.value.type === 'user.message')).toHaveLength(4);
    expect(
      records.filter(
        (record) =>
          record.value.type === 'extension' && record.value.extType === EXTERNAL_RESULT_EVENT,
      ),
    ).toHaveLength(3);
    const envelopes: unknown[] = [];
    await replayHistoryInto({
      workspace: await host.workspaceOf('workspace'),
      sessionId: 'parent',
      emit: (event) => {
        envelopes.push(event);
        return true;
      },
    });
    expect(JSON.stringify(envelopes)).toContain('CODEX_REPLY');
    expect(JSON.stringify(envelopes)).toContain('CLAUDE_REPLY');
  } finally {
    await host.closePluginDataScopes();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
import { pollExternal } from '../../fixtures/external-poll.js';
