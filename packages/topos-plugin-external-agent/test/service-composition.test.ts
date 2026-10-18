import { describe, expect, it } from 'vitest';
import {
  createAgentHomeLayout,
  type EventStore,
  type ProcessContext,
  type SessionContext,
  type SessionEvent,
  type StoredRecord,
} from '@topos/core';
import { workRootOf, type WorkStore } from '@topos/plugin-work';
import { createExternalService } from '@/service.js';
import type { ExternalTask, TaskEvent } from '@/task-types.js';
import { conversationContextInstruction } from '@/conversation-context.js';
import { updateIncrementalContext } from '@/config.js';
import { scopeKey, workspacePrefix } from '@/scope.js';
import { managerFixture } from '@test/manager-fixture.js';

function memoryEventStore<T>() {
  const streams = new Map<string, T[]>();
  return {
    async append(stream: string, records: readonly T[]) {
      const rows = streams.get(stream) ?? [];
      rows.push(...records);
      streams.set(stream, rows);
      return { from: rows.length - records.length + 1, to: rows.length };
    },
    async *read(stream: string, fromSeq = 0) {
      for (const [index, value] of (streams.get(stream) ?? []).entries()) {
        if (index + 1 > fromSeq) {
          yield { seq: index + 1, value };
        }
      }
    },
    async segments() {
      return [];
    },
    async lastSeq(stream: string) {
      return (streams.get(stream) ?? []).length;
    },
  } as unknown as EventStore<T>;
}

function deferred() {
  let resolve = (): void => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function serviceFixture(options: { readonly beforeOpenSession?: () => Promise<void> } = {}) {
  const base = managerFixture();
  const opened: string[] = [];
  const sessionEvents = new Map<string, SessionEvent[]>();
  const workStorage = memoryEventStore<unknown>();
  const workStorageRoots: string[] = [];
  const openSession = async (workspaceId: string, sessionId: string) => {
    await options.beforeOpenSession?.();
    opened.push(`${workspaceId}/${sessionId}`);
    const rows = sessionEvents.get(sessionId) ?? [];
    sessionEvents.set(sessionId, rows);
    return {
      log: {
        sessionId,
        async append(events: readonly SessionEvent[]) {
          rows.push(...events);
          return { from: rows.length - events.length + 1, to: rows.length };
        },
        async records(): Promise<readonly StoredRecord<SessionEvent>[]> {
          return rows.map(
            (value, index) => ({ seq: index + 1, value }) as StoredRecord<SessionEvent>,
          );
        },
      },
      workspace: {
        scope: { dir: `/workspace/${workspaceId}` },
        process: {
          storage: {
            createEventStore(root: string) {
              workStorageRoots.push(root);
              return workStorage;
            },
          },
        },
      },
    } as unknown as SessionContext;
  };
  const readyCalls: string[] = [];
  const service = createExternalService({
    ...base.options,
    context: {
      home: process.cwd(),
      layout: createAgentHomeLayout(process.cwd()),
      docs: base.docs,
      blobs: {
        async put(bytes: Uint8Array) {
          return { locator: 'b', bytes: bytes.length };
        },
        async get() {
          return new Uint8Array();
        },
      },
      storage: { createEventStore: () => memoryEventStore<TaskEvent>() },
    } as unknown as ProcessContext,
    openSession,
    emitWork: () => () => undefined,
    async resultReady(task) {
      readyCalls.push(task.id);
    },
  });
  return { base, service, opened, sessionEvents, readyCalls, workStorageRoots };
}

const task = (overrides: Partial<ExternalTask> = {}): ExternalTask =>
  ({
    userId: 'local',
    id: 'task-1',
    ownerSessionId: 'owner',
    sessionId: 'external',
    workspaceId: 'workspace',
    profile: { id: 'codex', name: 'Codex', provider: 'codex', enabled: true, command: 'codex' },
    task: '创建文件',
    directory: { project: '/repo', cwd: '/repo' },
    permission: 'unrestricted-task',
    createdAt: 1,
    updatedAt: 1,
    revision: 1,
    status: 'running',
    queue: [],
    ...overrides,
  }) as ExternalTask;

/**
 * 这是本会话刚修过的那条缺陷的落点：**成员的结论被团长的收件箱吃掉**。
 * 结论投递这一步就在这里分流，改坏它屏幕上不会有任何提示——团队看板只会写
 * 「没有交回结论」。
 */
describe('对话结论的投递分流', () => {
  it('对话任务的结论投进派活方会话，随后才通知宿主', async () => {
    const fixture = serviceFixture();

    await fixture.service.manager.options.resultReady?.(task({ delivery: 'conversation' }));

    expect(fixture.opened).toContain('workspace/owner');
    expect(fixture.readyCalls).toEqual(['task-1']);
  });

  it('团队成员的结论不碰派活方的收件箱，但宿主照样收到通知', async () => {
    const fixture = serviceFixture();

    await fixture.service.manager.options.resultReady?.(
      task({ delivery: 'conversation', origin: 'member', member: '复核' }),
    );

    expect(fixture.opened).toEqual([]);
    expect(fixture.readyCalls).toEqual(['task-1']);
  });

  it('不是对话投递的任务本来就不走收件箱', async () => {
    const fixture = serviceFixture();

    await fixture.service.manager.options.resultReady?.(task());

    expect(fixture.opened).toEqual([]);
    expect(fixture.readyCalls).toEqual(['task-1']);
  });
});

describe('对话上下文快照', () => {
  it('关闭增量优化后重新发送已确认历史，保留消息审计标识', async () => {
    const fixture = serviceFixture();
    const packet = fixture.service.manager.options.contextPacket!;
    const running = task({
      delivery: 'conversation',
      providerSessionId: 'native',
      contextDelivery: {
        providerSessionId: 'native',
        generation: 1,
        delivered: ['1:0'],
        throughSeq: 1,
      },
    });
    await packet(running, '继续', 'resumed');
    fixture.sessionEvents.get('owner')!.push({ type: 'user.message', text: 'RECORDED', at: 1 });
    expect((await packet(running, '继续', 'resumed')).messageIds).toEqual([]);
    await updateIncrementalContext(fixture.base.docs, false);
    const snapshot = await packet(running, '继续', 'resumed');
    expect(snapshot.mode).toBe('rebuild');
    expect(snapshot.completeIds).toEqual(['1:0']);
    expect(snapshot.prompt).toContain('RECORDED');
  });
  it('每一轮读当前对话，而不是入队那一刻的旧快照', async () => {
    const fixture = serviceFixture();
    const prompt = fixture.service.manager.options.contextPacket!;
    const running = task({ delivery: 'conversation' });

    const first = await prompt(running, '继续', 'unknown');
    const owner = await fixture.sessionEvents.get('owner')!;
    owner.push({ type: 'user.message', text: '改成蓝色', at: 2 });
    const second = await prompt(running, '继续', 'unknown');

    expect(first.prompt).toBe('继续');
    expect(second.prompt).toContain(conversationContextInstruction('rebuild'));
    expect(second.prompt).toContain('改成蓝色');
  });
});

describe('工作项存储的装配与缓存', () => {
  it('工作项 owner 从工作区目录推导自己的存储根，不读取 Core 路径表', async () => {
    const fixture = serviceFixture();

    await fixture.service.manager.options.work(task());

    expect(fixture.workStorageRoots).toEqual([workRootOf('/workspace/workspace')]);
  });

  it('同一派活会话共用一份存储，换一条会话就换一份', async () => {
    const fixture = serviceFixture();
    const work = fixture.service.manager.options.work;

    const first = await work(task());
    const again = await work(task({ id: 'task-2' }));
    const other = await work(task({ ownerSessionId: 'owner-2' }));

    expect(again).toBe(first);
    expect(other).not.toBe(first);
  });

  it('清空缓存后重新装配，宿主换了会话上下文不会继续用旧的', async () => {
    const fixture = serviceFixture();
    const work = fixture.service.manager.options.work;
    const first = await work(task());

    fixture.service.clearCaches();

    expect(await work(task())).not.toBe(first);
  });

  it('宿主注入的存储优先于自建的那一份', async () => {
    const fixture = serviceFixture();
    const injected = {
      async load() {
        return [];
      },
      async apply() {
        return { ok: true, items: [] };
      },
    } as unknown as WorkStore;

    const release = fixture.service.useWorkStore('workspace', 'owner', injected);
    expect(await fixture.service.manager.options.work(task())).toBe(injected);

    release();
    expect(await fixture.service.manager.options.work(task())).not.toBe(injected);
  });

  it('过期的解绑不许把后来注入的那一份撤掉', async () => {
    const fixture = serviceFixture();
    const first = { load: async () => [] } as unknown as WorkStore;
    const second = { load: async () => [] } as unknown as WorkStore;

    const releaseFirst = fixture.service.useWorkStore('workspace', 'owner', first);
    fixture.service.useWorkStore('workspace', 'owner', second);
    releaseFirst();

    expect(await fixture.service.manager.options.work(task())).toBe(second);
  });

  it('后进入的租约释放后恢复仍存活的前一份，而不是提前退回自建存储', async () => {
    const fixture = serviceFixture();
    const fallback = await fixture.service.manager.options.work(task());
    const first = { load: async () => [] } as unknown as WorkStore;
    const second = { load: async () => [] } as unknown as WorkStore;

    const releaseFirst = fixture.service.useWorkStore('workspace', 'owner', first);
    const releaseSecond = fixture.service.useWorkStore('workspace', 'owner', second);
    expect(await fixture.service.manager.options.work(task())).toBe(second);

    releaseSecond();
    expect(await fixture.service.manager.options.work(task())).toBe(first);

    releaseFirst();
    expect(await fixture.service.manager.options.work(task())).toBe(fallback);
  });

  it('异步构造自建存储期间进入的租约优先，迟到的构造结果不得覆盖它', async () => {
    const entered = deferred();
    const resume = deferred();
    const fixture = serviceFixture({
      beforeOpenSession: async () => {
        entered.resolve();
        await resume.promise;
      },
    });
    const pending = fixture.service.manager.options.work(task());
    await entered.promise;
    const injected = { load: async () => [] } as unknown as WorkStore;

    fixture.service.useWorkStore('workspace', 'owner', injected);
    resume.resolve();

    await expect(pending).resolves.toBe(injected);
    expect(await fixture.service.manager.options.work(task())).toBe(injected);
  });

  it('自建存储构造失败不缓存拒绝结果，下一次访问可以干净重试', async () => {
    let attempts = 0;
    const fixture = serviceFixture({
      beforeOpenSession: async () => {
        attempts += 1;
        if (attempts === 1) {
          throw new Error('OPEN_SESSION_FAILED');
        }
      },
    });

    await expect(fixture.service.manager.options.work(task())).rejects.toThrow(
      'OPEN_SESSION_FAILED',
    );
    const recovered = await fixture.service.manager.options.work(task());
    await expect(recovered.load()).resolves.toEqual([]);
    expect(attempts).toBe(2);
  });

  it('异步自建存储失败前进入的租约接管当前访问，不受迟到失败牵连', async () => {
    const entered = deferred();
    const resume = deferred();
    const fixture = serviceFixture({
      beforeOpenSession: async () => {
        entered.resolve();
        await resume.promise;
        throw new Error('LATE_FALLBACK_FAILURE');
      },
    });
    const pending = fixture.service.manager.options.work(task());
    await entered.promise;
    const injected = { load: async () => [] } as unknown as WorkStore;

    fixture.service.useWorkStore('workspace', 'owner', injected);
    resume.resolve();

    await expect(pending).resolves.toBe(injected);
    expect(await fixture.service.manager.options.work(task())).toBe(injected);
  });

  it('显式释放后回到自建的那一份', async () => {
    const fixture = serviceFixture();
    const injected = { load: async () => [] } as unknown as WorkStore;
    fixture.service.useWorkStore('workspace', 'owner', injected);

    fixture.service.releaseWorkStore('workspace', 'owner');

    expect(await fixture.service.manager.options.work(task())).not.toBe(injected);
  });

  it('恢复阶段用的是不发布运行帧的裸账本，与执行期那一份不是同一个对象', async () => {
    const fixture = serviceFixture();
    const repair = await fixture.service.manager.options.repairWork!(task());

    expect(repair).not.toBe(await fixture.service.manager.options.work(task()));
    // 裸账本可读可写：恢复阶段要靠它把中断的工作项收尾。
    expect(await repair.load()).toEqual([]);
  });
});

describe('任务事件镜像到外部会话', () => {
  it('首个事件绑定会话，并把提交的原始输入按用户消息写进转录', async () => {
    const fixture = serviceFixture();
    const running = task();

    await fixture.service.manager.options.journal.append(running, {
      kind: 'submitted',
      at: 5,
      text: '创建文件',
      inputId: 'input-1',
    });

    const rows = fixture.sessionEvents.get('external')!;
    expect(rows).toEqual([
      {
        type: 'extension',
        extType: 'topos.external-agent.execution',
        at: 5,
        payload: {
          taskId: 'task-1',
          kind: 'submitted',
          at: 5,
          text: '创建文件',
          inputId: 'input-1',
        },
      },
      { type: 'user.message', text: '创建文件', at: 5, inputId: 'input-1' },
    ]);
    // 绑定文档只写一次；每个事件都重写一次会把会话选择反复覆盖。
    expect(
      await fixture.base.docs.list(
        `${workspacePrefix({ userId: 'local', workspaceId: 'workspace' })}/sessions/${scopeKey('external')}`,
      ),
    ).toHaveLength(1);
  });
});
