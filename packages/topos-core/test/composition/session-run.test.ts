import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  CompositionError,
  type ProcessContext,
  type WorkspaceContext,
  beginRun,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
} from '@/composition';
import { SESSION_EVENT_APPENDED, type SessionAppended } from '@/session';

import { dropHome, makeHome } from './support';

/**
 * 组合根的会话层与运行层。
 *
 * 会话层持有日志与流 id；运行层持有中止信号与遥测上下文。分界不是审美问题：
 * 一次会话里有成千上万次运行，运行层的东西挂到会话上，长程任务就会越跑越胖。
 */
let home = '';
let runtime: ProcessContext;
let workspace: WorkspaceContext;

beforeEach(async () => {
  home = await makeHome('composition-session');
  runtime = createProcessContext({ home });
  workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
});

afterEach(async () => {
  runtime.dispose();
  await dropHome(home);
});

describe('组合根/会话层', () => {
  it('会话日志落在 <workspace>/sessions/<sid>/ 下，重新打开能读回同一段历史', async () => {
    const session = openSessionContext(workspace, { sessionId: 's1' });

    await session.log.append([{ type: 'user.message', text: '你好' }]);

    const segment = workspace.scope.paths.sessions;
    const file = path.join(segment, 's1', 'events-00000.jsonl');
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ seq: 1 });

    const reopened = openSessionContext(workspace, { sessionId: 's1' });
    expect(await reopened.log.lastSeq()).toBe(1);
  });

  it('新会话在落盘边界补齐发生时刻，并保留生产者给出的真实时刻', async () => {
    const session = openSessionContext(workspace, {
      sessionId: 's1',
      now: () => 1_700_000_000_123,
    });

    await session.log.append([
      { type: 'user.message', text: '新记录' },
      { type: 'session.notice', level: 'info', message: '已有时刻', at: 42 },
    ]);

    const records = await session.log.records();
    expect(records.map((record) => record.value.at)).toEqual([1_700_000_000_123, 42]);
  });

  it('会话 cwd 缺省是工作区根，且一经确定不可变', () => {
    const session = openSessionContext(workspace, { sessionId: 's1' });

    expect(session.scope.cwd).toBe(workspace.scope.root);
    expect(Object.isFrozen(session.scope)).toBe(true);
  });

  it('cwd 只能落在工作区边界之内，越界的 cwd 在开会话时就被拒', () => {
    expect(() => openSessionContext(workspace, { sessionId: 's1', cwd: '../sessions' })).toThrow();
  });

  it('追加的事实会派发到进程级事件总线：会话向上用服务，不自建一份', async () => {
    const seen: SessionAppended[] = [];
    const off = runtime.registry.events.on(SESSION_EVENT_APPENDED, (payload) => {
      seen.push(payload);
    });
    const session = openSessionContext(workspace, { sessionId: 's1' });

    await session.log.append([{ type: 'user.message', text: 'x' }]);

    expect(seen.map((entry) => entry.sessionId)).toEqual(['s1']);
    expect(seen[0]?.records.map((record) => record.seq)).toEqual([1]);
    off();
  });

  it('会话 id 是流 id 的缺省映射，但可显式覆盖以满足部署侧的分片前缀', () => {
    const session = openSessionContext(workspace, { sessionId: 's1', streamId: 'tenant-a.s1' });

    expect(session.streamId).toBe('tenant-a.s1');
    expect(session.log.streamId).toBe('tenant-a.s1');
  });

  it('工作区已 dispose 时开不了会话', async () => {
    workspace.dispose();

    expect(() => openSessionContext(workspace, { sessionId: 's1' })).toThrow(CompositionError);
  });
});

describe('组合根/运行层', () => {
  it('遥测上下文带齐四层标识，span 不必自己拼', () => {
    const session = openSessionContext(workspace, { sessionId: 's1' });

    const run = beginRun(session, { runId: 'r1', now: () => 1_700_000_000_000 });

    expect(run.telemetry).toEqual({
      runId: 'r1',
      sessionId: 's1',
      workspaceId: 'w1',
      userId: 'u1',
    });
    expect(run.startedAt).toBe(1_700_000_000_000);
  });

  it('abort 把原因原样传给信号，等待方能分辨是取消还是失败', () => {
    const session = openSessionContext(workspace, { sessionId: 's1' });
    const run = beginRun(session, { runId: 'r1' });
    const reason = new Error('用户中断');

    run.abort(reason);

    expect(run.signal.aborted).toBe(true);
    expect(run.signal.reason).toBe(reason);
  });

  it('dispose 一定中止信号：忘记 abort 的清理路径不该留下永远等待的 awaiter', () => {
    const session = openSessionContext(workspace, { sessionId: 's1' });
    const run = beginRun(session, { runId: 'r1' });

    run.dispose();

    expect(run.signal.aborted).toBe(true);
    expect(run.disposed).toBe(true);
  });

  it('已中止的运行再 dispose 不覆盖原因', () => {
    const session = openSessionContext(workspace, { sessionId: 's1' });
    const run = beginRun(session, { runId: 'r1' });
    const reason = new Error('先来的原因');

    run.abort(reason);
    run.dispose();

    expect(run.signal.reason).toBe(reason);
  });

  it('可挂上外部信号：宿主的取消（HTTP 断连）能直接驱动这一层', () => {
    const outer = new AbortController();
    const session = openSessionContext(workspace, { sessionId: 's1' });
    const run = beginRun(session, { runId: 'r1', signal: outer.signal });

    outer.abort('宿主取消');

    expect(run.signal.aborted).toBe(true);
    expect(run.signal.reason).toBe('宿主取消');
  });

  it('外部信号已经中止时，运行一开始就是中止态，不会白跑一轮', () => {
    const outer = new AbortController();
    outer.abort('先于开跑就取消了');
    const session = openSessionContext(workspace, { sessionId: 's1' });

    const run = beginRun(session, { runId: 'r1', signal: outer.signal });

    expect(run.signal.aborted).toBe(true);
    expect(run.signal.reason).toBe('先于开跑就取消了');
  });

  it.each([
    ['空串', ''],
    ['纯空白', '  '],
  ])('runId 为%s时拒绝开跑', (_label, runId) => {
    const session = openSessionContext(workspace, { sessionId: 's1' });

    expect(() => beginRun(session, { runId })).toThrow(CompositionError);
  });

  it('会话已 dispose 时开不了运行', () => {
    const session = openSessionContext(workspace, { sessionId: 's1' });
    session.dispose();

    expect(() => beginRun(session, { runId: 'r1' })).toThrow(CompositionError);
  });
});
