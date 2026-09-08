import { mkdtemp, rm, mkdir, realpath, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { expect, it } from 'vitest';
import { readExternalBinding, type ProcessSupervisor } from '@topos/plugin-external-agent';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';
import { ToposHost } from '@/host.js';
import { dispatchControl } from '@/control.js';
import { externalRuntimeFor } from '@/external-agent-runtime.js';
import { replayHistoryInto } from '@/history-replay.js';
import type { ServerFrame } from '@topos/core/protocol';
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
  const host = new ToposHost({ home, homedir: home, externalSupervisor: fixture.supervisor });
  try {
    await host.createWorkspace('workspace', '工作空间');
    host.selectWorkspace('workspace');
    await host.createSession('parent', 'workspace');
    await host.submit('parent', '@agent{codex} 执行检查', 'read-only');
    const runtime = externalRuntimeFor(host);
    await expect
      .poll(async () => (await runtime.manager.repository.list('parent'))[0]?.status, {
        timeout: 10000,
      })
      .toBe('failed');
    const frames = host.sessions.framesAfter('parent', 0) as readonly ServerFrame[];
    const events = frames.flatMap((frame) => (frame.kind === 'event' ? [frame.event] : []));
    expect(JSON.stringify(events)).toContain('CODEX_TEST_ERROR');
    expect(events).toContainEqual(
      expect.objectContaining({
        type: '$unknown',
        payload: expect.objectContaining({ status: 'failed', done: true }),
      }),
    );
    expect(host.requests.list('parent')).toEqual([]);
    const task = (await runtime.manager.repository.list('parent'))[0]!;
    expect(
      (await (await runtime.manager.options.work(task)).load()).every(
        (item) => item.status === 'failed',
      ),
    ).toBe(true);
  } finally {
    await host.closeExternalAgents();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

it('原生队列放行使用提交时的文件副本，公开快照只携带执行目录', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-conversation-snapshot-'));
  const fixture = mixedSupervisor(createNodeProcessSupervisor());
  const host = new ToposHost({ home, homedir: home, externalSupervisor: fixture.supervisor });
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
    await host.submit(
      'parent',
      '@agent{codex} 检查 @file{uploads/input.txt|input.txt}',
      'read-only',
    );
    const queued = host.sessions.queueOf('parent')[0]!;
    const visible = envelopes.filter((event) => event.type === 'queue').at(-1);
    expect(visible?.type === 'queue' ? visible.items : undefined).toEqual([
      {
        id: queued.id,
        at: queued.at,
        text: queued.text,
        externalProject: await realpath(workspace.scope.root),
      },
    ]);
    await rm(source);
    host.sessions.clearQueue('parent');
    host.sessions.setPhase('parent', 'idle');
    await host.resumeQueued('parent', queued);
    expect(host.requests.list('parent')).toEqual([]);
    await expect.poll(() => fixture.prompts.length).toBe(1);
    const match = /"path":("(?:[^"\\]|\\.)*")/u.exec(fixture.prompts[0]!);
    expect(match).not.toBeNull();
    expect(await readFile(JSON.parse(match![1]!) as string, 'utf8')).toBe('SUBMITTED_BYTES');
  } finally {
    await host.closeExternalAgents();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

it('停止后保留会话占用，直到 Provider 真实退出并完成结算', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-conversation-exit-'));
  let release!: () => void;
  const exitGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const fixture = mixedSupervisor(createNodeProcessSupervisor(), true, exitGate);
  const host = new ToposHost({ home, homedir: home, externalSupervisor: fixture.supervisor });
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
      home,
    );
    expect(host.requests.list('parent')).toEqual([]);
    await expect.poll(() => fixture.starts.length).toBe(1);
    host.interruptSession('parent');
    await expect
      .poll(
        async () => (await externalRuntimeFor(host).manager.repository.list('parent'))[0]?.status,
      )
      .toBe('cancelled');
    expect(host.sessions.require('parent').phase).not.toBe('idle');
    release();
    await expect.poll(() => host.sessions.require('parent').phase).toBe('idle');
  } finally {
    release();
    await host.closeExternalAgents();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

it.each([false, true])('未另选目录时直接使用工作区文件根（自定义根：%s）', async (custom) => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-conversation-root-'));
  const fixture = mixedSupervisor(createNodeProcessSupervisor());
  const host = new ToposHost({ home, homedir: home, externalSupervisor: fixture.supervisor });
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
    const manager = externalRuntimeFor(host).manager;
    await expect
      .poll(async () => (await manager.repository.list('parent'))[0]?.status)
      .toBe('completed');
    expect((await manager.repository.list('parent'))[0]?.directory.project).toBe(
      await realpath(workspace.scope.root),
    );
  } finally {
    await host.closeExternalAgents();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

it('非法目录在提交应答前拒绝，保留客户端原请求用于修正重试', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-conversation-invalid-'));
  const fixture = mixedSupervisor(createNodeProcessSupervisor());
  const host = new ToposHost({ home, homedir: home, externalSupervisor: fixture.supervisor });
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
        externalProject: path.join(home, 'missing'),
        sandboxMode: 'read-only',
      },
    });
    expect(response).toHaveProperty('error');
    expect(fixture.starts).toEqual([]);
    expect(host.requests.list('parent')).toEqual([]);
  } finally {
    await host.closeExternalAgents();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

it('停止当前对话会取消外部追加队列，立即继续只执行新指令', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-conversation-stop-'));
  const fixture = mixedSupervisor(createNodeProcessSupervisor(), true);
  const host = new ToposHost({ home, homedir: home, externalSupervisor: fixture.supervisor });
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
          externalProject: home,
          sandboxMode: 'read-only',
        },
      });
    await submit('首次执行');
    expect(host.requests.list('parent')).toEqual([]);
    await expect.poll(() => fixture.starts.length).toBe(1);
    await submit('取消前追加');
    const manager = externalRuntimeFor(host).manager;
    await expect
      .poll(async () => (await manager.repository.list('parent'))[0]?.queue.length)
      .toBe(1);
    host.interruptSession('parent');
    await submit('停止后继续');
    await expect.poll(() => fixture.starts.length).toBe(2);
    await expect
      .poll(async () => (await manager.repository.list('parent'))[0]?.status)
      .toBe('completed');
    expect(fixture.prompts).toHaveLength(2);
    expect(fixture.prompts[0]).toBe('首次执行');
    const packet = JSON.parse(fixture.prompts[1]!.split('\n').slice(1).join('\n'));
    expect(packet.instruction).toBe('停止后继续');
    expect(packet.messages.at(-1).status).toBe('cancelled');
    expect(fixture.prompts[1]).not.toContain('取消前追加');
    expect((await manager.repository.list('parent'))[0]?.queue).toEqual([]);
    await expect.poll(() => host.sessions.require('parent').phase).toBe('idle');
  } finally {
    await host.closeExternalAgents();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

it('原生运行中收到 @ 指令只入原队列，不覆盖原生停止处理器', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-conversation-native-'));
  const fixture = mixedSupervisor(createNodeProcessSupervisor());
  const host = new ToposHost({ home, homedir: home, externalSupervisor: fixture.supervisor });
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
    await host.closeExternalAgents();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

function mixedSupervisor(
  native: ProcessSupervisor,
  holdFirst = false,
  exitGate?: Promise<void>,
  failure?: string,
) {
  const starts: string[] = [];
  const prompts: string[] = [];
  const supervisor: ProcessSupervisor = {
    dispose: () => native.dispose(),
    async launch(options) {
      if (!['codex', 'claude'].includes(options.command)) {
        return native.launch(options);
      }
      starts.push(options.command);
      let finish!: (exit: { code: number }) => void;
      const output = (value: unknown) => options.stdout(Buffer.from(`${JSON.stringify(value)}\n`));
      return {
        exited: new Promise((resolve) => {
          finish = resolve;
        }),
        async write(text) {
          if (options.command === 'claude') {
            prompts.push(text);
            output({ type: 'system', subtype: 'init', session_id: 'claude-original' });
            output({
              type: 'assistant',
              message: { content: [{ type: 'text', text: 'CLAUDE_REPLY' }] },
            });
            output({ type: 'result', subtype: 'success', is_error: false });
            return;
          }
          const request = JSON.parse(text) as {
            id: number;
            method: string;
            params?: { input?: { text: string }[] };
          };
          if (request.method === 'initialize') {
            output({ id: request.id, result: {} });
          }
          if (request.method === 'turn/interrupt') {
            output({ id: request.id, result: {} });
          }
          if (request.method.startsWith('thread/')) {
            output({ id: request.id, result: { thread: { id: 'codex-original' } } });
          }
          if (request.method === 'turn/start') {
            prompts.push(request.params!.input![0]!.text);
            output({ id: request.id, result: { turn: { id: 'turn' } } });
            if (failure !== undefined) {
              output({
                method: 'error',
                params: { error: { message: failure }, willRetry: false },
              });
              return;
            }
            if (holdFirst && starts.length === 1) {
              return;
            }
            output({
              method: 'item/agentMessage/delta',
              params: { itemId: 'answer', delta: 'CODEX_REPLY' },
            });
            output({
              method: 'turn/completed',
              params: { turn: { id: 'turn', status: 'completed' } },
            });
          }
        },
        end() {
          finish({ code: 0 });
        },
        async stop() {
          if (starts.length === 1) {
            await exitGate;
          }
          finish({ code: 0 });
        },
      };
    },
  };
  return { supervisor, starts, prompts };
}

it('无主模型的同一对话可直接 @、授权、切换执行者并重放各自回复', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-conversation-'));
  const project = path.join(home, 'project');
  await mkdir(project);
  const fixture = mixedSupervisor(createNodeProcessSupervisor());
  const host = new ToposHost({ home, homedir: home, externalSupervisor: fixture.supervisor });
  try {
    await host.createWorkspace('workspace', '工作空间');
    host.selectWorkspace('workspace');
    await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 'create',
      method: 'session.create',
      params: { sessionId: 'parent' },
    });
    const runtime = externalRuntimeFor(host);
    await host.createWorkspace('other', '另一个工作空间');
    const otherOwner = await runtime.openSession('workspace', 'other');
    const otherWorkspace = await runtime.openSession('other', 'parent');
    for (const isolated of [otherOwner, otherWorkspace]) {
      await isolated.log.append([{ type: 'user.message', text: 'ISOLATED_HISTORY', at: 1 }]);
    }
    await (
      await runtime.openSession('workspace', 'parent')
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
          externalProject: project,
          sandboxMode: 'read-only',
        },
      });
      expect(response).not.toHaveProperty('error');
      expect(host.requests.list('parent')).toEqual([]);
      await expect.poll(() => fixture.starts.length).toBe(index + 1);
      await expect
        .poll(async () =>
          (await runtime.manager.repository.list('parent')).every(
            (task) => task.status === 'completed',
          ),
        )
        .toBe(true);
      await expect.poll(() => host.sessions.require('parent').phase).toBe('idle');
    }
    const tasks = await runtime.manager.repository.list('parent');
    expect(tasks).toHaveLength(2);
    expect(
      tasks.every((task) => task.sessionId !== 'parent' && task.delivery === 'conversation'),
    ).toBe(true);
    expect(
      await readExternalBinding(host.process.docs, 'parent', {
        userId: host.userId,
        workspaceId: 'workspace',
      }),
    ).toBeUndefined();
    expect(fixture.prompts.every((prompt) => prompt.includes('NATIVE_CONTEXT'))).toBe(true);
    expect(fixture.prompts.every((prompt) => prompt.includes('NATIVE_REPLY'))).toBe(true);
    expect(fixture.prompts.join('')).not.toMatch(/ISOLATED_HISTORY|PRIVATE_REASONING/u);
    expect(fixture.prompts[1]).toContain('CODEX_REPLY');
    expect(fixture.prompts[2]).toContain('CLAUDE_REPLY');
    expect(fixture.prompts[2]).toContain('指令 0');
    expect(fixture.prompts[2]).toContain('指令 1');
    const delivered = await Promise.all(
      tasks.map((task) => runtime.manager.options.journal.read(task)),
    );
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
    const logs = await runtime.manager.options.journal.read(tasks[0]!);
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
    const owner = await runtime.openSession('workspace', 'parent');
    const records = await owner.log.records();
    expect(records.filter((record) => record.value.type === 'user.message')).toHaveLength(4);
    expect(
      records.filter(
        (record) =>
          record.value.type === 'extension' &&
          record.value.extType === 'topos.external-agent.result',
      ),
    ).toHaveLength(3);
    const envelopes: unknown[] = [];
    await replayHistoryInto({
      workspace: await host.workspaceOf('workspace'),
      sessionId: 'parent',
      emit: (event) => envelopes.push(event),
    });
    expect(JSON.stringify(envelopes)).toContain('CODEX_REPLY');
    expect(JSON.stringify(envelopes)).toContain('CLAUDE_REPLY');
  } finally {
    await host.closeExternalAgents();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
