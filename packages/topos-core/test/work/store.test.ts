/**
 * 工作项的持久化：**两条流，一个标识**（tasks 2.1 ~ 2.6）。
 *
 * 这里钉的六件事，每一件都是"少了它整套机制就退化成玩具"的性质：
 *  1. 会话作用域的项落会话流、工作区作用域的项落 `<ws>/work/*.jsonl`（design §2 布局）；
 *  2. 作用域提升**不重建**——标识与历史照旧，且换一个会话上下文仍能看见它；
 *  3. 重启后逐条相同（纯粹从落盘记录重建，与 `session/derive.ts` 同一条规矩）；
 *  4. 两条流互相渗透必须**显式报错**——静默跳过会让一次串流事故表现为"工作项莫名少了几条"；
 *  5. 状态不受压缩影响（`topos-work-tree/proposal.md` 的裁决：压缩遮蔽的是消息，不是状态）；
 *  6. 只追加，没有原地改写。
 *
 * **不变量不在这里测**：本模块吃一个注入的"应用一次操作"的函数（`work/tree.ts` 的形状），
 * 用例里用替身。持久化不该认识业务不变量，这条边界是刻意的。
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { compactSession } from '@/context/compact';
import { deriveMessages } from '@/session/derive';
import { openSessionLog, type SessionLog } from '@/session/log';
import type { SessionEvent } from '@/session/types';
import { createLocalEventStore } from '@/store/local/event-store';
import type { EventStore } from '@/store/types';
import {
  DEFAULT_WORK_STREAM_ID,
  WORK_RECORD_TYPE,
  createWorkStore,
  type WorkRecord,
} from '@/work/store';
import { WorkError, type WorkApplyResult, type WorkItem, type WorkOperation } from '@/work/types';

import { createFakeModelClient } from '../context/compaction-support.js';

// ── 替身：一次操作的应用 ──────────────────────────────────────────────────
//
// 第 1 节的不变量（同层单一进行中、非法跳变、成环）由 `work/tree.ts` 负责，这里
// **刻意只实现最少的东西**：够本模块把"折叠"这件事做出来即可。替身越笨，越能证明
// 持久化没有偷偷依赖不变量。

function replace(items: readonly WorkItem[], next: WorkItem): readonly WorkItem[] {
  return items.map((current) => (current.id === next.id ? next : current));
}

function fakeApply(items: readonly WorkItem[], operation: WorkOperation): WorkApplyResult {
  if (operation.kind === 'create') {
    if (items.some((current) => current.id === operation.item.id)) {
      return { ok: false, code: 'duplicate-id', message: `已存在 ${operation.item.id}` };
    }
    return { ok: true, items: [...items, operation.item], changed: [operation.item.id] };
  }
  const found = items.find((current) => current.id === operation.id);
  if (found === undefined) {
    return { ok: false, code: 'not-found', message: `没有 ${operation.id}` };
  }
  if (operation.kind === 'rescope') {
    return {
      ok: true,
      items: replace(items, { ...found, scope: operation.scope }),
      changed: [operation.id],
    };
  }
  if (operation.kind === 'reopen') {
    return {
      ok: true,
      items: replace(items, { ...found, status: 'pending' }),
      changed: [operation.id],
    };
  }
  if (operation.kind === 'waive') {
    // 替身仍然只做最少的事：追加一条豁免记录，不判任何约束。
    return {
      ok: true,
      items: replace(items, {
        ...found,
        waivers: [
          ...(found.waivers ?? []),
          { constraint: operation.constraint, reason: operation.reason },
        ],
      }),
      changed: [operation.id],
    };
  }
  const next: WorkItem = {
    ...found,
    ...(operation.title === undefined ? {} : { title: operation.title }),
    ...(operation.status === undefined ? {} : { status: operation.status }),
    ...(operation.detail === undefined ? {} : { detail: operation.detail }),
  };
  return { ok: true, items: replace(items, next), changed: [operation.id] };
}

/** 永远拒绝的替身：用来证明"被拒的一批一个字都不落盘"。 */
function alwaysReject(): WorkApplyResult {
  return { ok: false, code: 'layer-busy', message: '同层已有进行中的项' };
}

// ── 临时工作区 ────────────────────────────────────────────────────────────

const SESSION_A = 'sess-a';
const SESSION_B = 'sess-b';

/**
 * 一个真的临时 AGENT_HOME 工作区目录。
 *
 * 布局照 design §2 摆：
 * ```
 * <ws>/work/events-00000.jsonl          ← 工作区流（store 根取 <ws>，流名 work）
 * <ws>/sessions/<sid>/events-00000.jsonl ← 会话流
 * ```
 * **不用内存假货**：序号发放与跨批次读取本身就是被测行为。
 */
interface Workspace {
  readonly root: string;
  /** 每次都造新的 store 与新的会话日志——不共享任何进程内状态。 */
  open(sessionId: string, apply?: typeof fakeApply): ReturnType<typeof createWorkStore>;
  sessionLog(sessionId: string): SessionLog;
  /** 会话作用域工作项的流。**与会话日志分开**，理由见「不进会话日志」那条用例。 */
  sessionWorkStream(sessionId: string): {
    sessionId: string;
    streamId: string;
    store: EventStore<unknown>;
  };
  workspaceStore(): EventStore<unknown>;
  workFile(): string;
  sessionFile(sessionId: string): string;
  sessionWorkFile(sessionId: string): string;
  cleanup(): Promise<void>;
}

async function openWorkspace(): Promise<Workspace> {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-work-'));
  const sessionLog = (sessionId: string): SessionLog =>
    openSessionLog({
      store: createLocalEventStore<SessionEvent>({ root: path.join(root, 'sessions') }),
      sessionId,
    });
  const workspaceStore = (): EventStore<unknown> => createLocalEventStore({ root });
  // 会话级工作项的落点：`<ws>/session-work/<sid>/events-*.jsonl`。与会话日志同级但分流，
  // 于是会话日志那个封闭联合不必为工作项破例。
  const sessionWorkStream = (sessionId: string) => ({
    sessionId,
    streamId: sessionId,
    store: createLocalEventStore({ root: path.join(root, 'session-work') }) as EventStore<unknown>,
  });
  return {
    root,
    sessionLog,
    sessionWorkStream,
    workspaceStore,
    open: (sessionId, apply = fakeApply) =>
      createWorkStore({
        session: sessionWorkStream(sessionId),
        workspaceStore: workspaceStore(),
        applyOperation: apply,
      }),
    workFile: () => path.join(root, DEFAULT_WORK_STREAM_ID, 'events-00000.jsonl'),
    sessionFile: (sessionId: string) =>
      path.join(root, 'sessions', sessionId, 'events-00000.jsonl'),
    sessionWorkFile: (sessionId: string) =>
      path.join(root, 'session-work', sessionId, 'events-00000.jsonl'),
    async cleanup() {
      await rm(root, { recursive: true, force: true });
    },
  };
}

/** 读一个分片里的全部行（不解码），用来直接看"盘上到底有什么"。 */
async function lines(file: string): Promise<string[]> {
  const text = await readFile(file, 'utf8').catch(() => '');
  return text.split('\n').filter((line) => line.trim() !== '');
}

/** 分片里的工作项记录（跳过会话事件）。 */
async function workRecords(file: string): Promise<WorkRecord[]> {
  const out: WorkRecord[] = [];
  for (const line of await lines(file)) {
    const value = (JSON.parse(line) as { value?: unknown }).value;
    if (
      typeof value === 'object' &&
      value !== null &&
      (value as WorkRecord).type === WORK_RECORD_TYPE
    ) {
      out.push(value as WorkRecord);
    }
  }
  return out;
}

function idOf(record: WorkRecord): string {
  if ('carryOver' in record) {
    return record.carryOver.id;
  }
  return record.op.kind === 'create' ? record.op.item.id : record.op.id;
}

function idsOf(records: readonly WorkRecord[]): string[] {
  return records.map(idOf);
}

function sessionItem(id: string, title: string): WorkItem {
  return {
    id,
    title,
    status: 'pending',
    scope: 'session',
    assignee: { kind: 'self' },
    origin: { kind: 'model' },
  };
}

function workspaceItem(id: string, title: string): WorkItem {
  return { ...sessionItem(id, title), scope: 'workspace' };
}

let workspace: Workspace | undefined;

afterEach(async () => {
  await workspace?.cleanup();
  workspace = undefined;
});

async function fresh(): Promise<Workspace> {
  workspace = await openWorkspace();
  return workspace;
}

describe('工作项持久化：两条流', () => {
  it('会话作用域的项落会话流，工作区作用域的项落 <ws>/work/*.jsonl', async () => {
    const ws = await fresh();
    const store = ws.open(SESSION_A);

    const result = await store.apply([
      { kind: 'create', item: sessionItem('w-todo', '本轮的一步') },
      { kind: 'create', item: workspaceItem('w-task', '跨会话的一件事') },
    ]);

    expect(result.ok).toBe(true);
    expect(idsOf(await workRecords(ws.sessionWorkFile(SESSION_A)))).toEqual(['w-todo']);
    expect(idsOf(await workRecords(ws.workFile()))).toEqual(['w-task']);
    expect((await store.load()).map((current) => current.id).sort()).toEqual(['w-task', 'w-todo']);
  });

  it('工作项记录**不进会话日志**：会话流仍然只装会话事件', async () => {
    const ws = await fresh();
    const log = ws.sessionLog(SESSION_A);
    await log.append([{ type: 'user.message', text: '先做第一步' }]);

    const store = createWorkStore({
      session: ws.sessionWorkStream(SESSION_A),
      workspaceStore: ws.workspaceStore(),
      applyOperation: fakeApply,
    });
    await store.apply([{ kind: 'create', item: sessionItem('w-1', '第一步') }]);
    await log.append([{ type: 'assistant.message', text: '好' }]);

    // 会话日志是**封闭联合**：`SessionLog.records()` 的返回类型写着 `SessionEvent`，
    // 往里塞一条不属于那个联合的记录，那句类型就成了谎话——而没有任何东西会报错。
    // 工作项记录因此走自己的流，两边各自发号、互不干扰。
    expect((await lines(ws.sessionFile(SESSION_A))).length).toBe(2);
    expect((await log.records()).map((entry) => entry.value.type)).toEqual([
      'user.message',
      'assistant.message',
    ]);
    expect((await store.load()).map((current) => current.id)).toEqual(['w-1']);
  });

  it('一批里有任何一步被拒，整批一个字都不落盘', async () => {
    const ws = await fresh();
    const store = ws.open(SESSION_A, (items, operation) =>
      operation.kind === 'create' && operation.item.id === 'w-bad'
        ? alwaysReject()
        : fakeApply(items, operation),
    );

    const result = await store.apply([
      { kind: 'create', item: sessionItem('w-ok', '能过的一步') },
      { kind: 'create', item: sessionItem('w-bad', '过不去的一步') },
    ]);

    expect(result).toEqual({ ok: false, code: 'layer-busy', message: '同层已有进行中的项' });
    expect(await workRecords(ws.sessionWorkFile(SESSION_A))).toEqual([]);
    expect(await store.load()).toEqual([]);
  });
});

describe('作用域提升不重建', () => {
  it('提升之后标识与历史不变，且换一个会话上下文仍能看见它', async () => {
    const ws = await fresh();
    const inA = ws.open(SESSION_A);
    await inA.apply([{ kind: 'create', item: sessionItem('w-1', '原标题') }]);
    await inA.apply([{ kind: 'update', id: 'w-1', title: '改过的标题', status: 'in_progress' }]);
    await inA.apply([{ kind: 'rescope', id: 'w-1', scope: 'workspace' }]);

    // 同一个会话里：还是那一项，没有被复制成两条。
    expect(await inA.load()).toEqual([
      { ...sessionItem('w-1', '改过的标题'), status: 'in_progress', scope: 'workspace' },
    ]);

    // 换一个会话上下文（另一条会话流，同一条工作区流）：它在。
    const inB = ws.open(SESSION_B);
    expect(await inB.load()).toEqual([
      { ...sessionItem('w-1', '改过的标题'), status: 'in_progress', scope: 'workspace' },
    ]);

    // 历史留在原处：会话流里那三条记录一条没动，标识全程是同一个。
    expect(idsOf(await workRecords(ws.sessionWorkFile(SESSION_A)))).toEqual(['w-1', 'w-1', 'w-1']);
  });

  it('提升之后的更新对两个会话都可见——路由跟着项走，不跟着建它的会话走', async () => {
    const ws = await fresh();
    const inA = ws.open(SESSION_A);
    await inA.apply([{ kind: 'create', item: sessionItem('w-1', '原标题') }]);
    await inA.apply([{ kind: 'rescope', id: 'w-1', scope: 'workspace' }]);
    await inA.apply([{ kind: 'update', id: 'w-1', status: 'done' }]);

    const inB = ws.open(SESSION_B);
    expect((await inB.load()).map((current) => current.status)).toEqual(['done']);
  });

  it('未提升的会话项对别的会话不可见', async () => {
    const ws = await fresh();
    await ws.open(SESSION_A).apply([{ kind: 'create', item: sessionItem('w-1', '只属于 A') }]);

    expect(await ws.open(SESSION_B).load()).toEqual([]);
  });
});

describe('重启后逐条相同', () => {
  it('换一个 store 实例重新读盘，结论逐条相同', async () => {
    const ws = await fresh();
    const first = ws.open(SESSION_A);
    await first.apply([
      { kind: 'create', item: sessionItem('w-1', '一') },
      { kind: 'create', item: workspaceItem('w-2', '二') },
    ]);
    await first.apply([{ kind: 'update', id: 'w-1', status: 'in_progress' }]);
    await first.apply([{ kind: 'update', id: 'w-2', status: 'done' }]);
    await first.apply([{ kind: 'reopen', id: 'w-2' }]);
    const before = await first.load();

    // 全新的 EventStore + 全新的 WorkStore：进程内一个字节都没带过来。
    expect(await ws.open(SESSION_A).load()).toEqual(before);
    expect(before).toEqual([
      { ...sessionItem('w-1', '一'), status: 'in_progress' },
      { ...workspaceItem('w-2', '二'), status: 'pending' },
    ]);
  });

  it('apply 的返回值与随后 load 的结果一致', async () => {
    const ws = await fresh();
    const store = ws.open(SESSION_A);
    const result = await store.apply([
      { kind: 'create', item: sessionItem('w-1', '一') },
      { kind: 'create', item: workspaceItem('w-2', '二') },
    ]);

    expect(result.ok && result.items).toEqual(await store.load());
    expect(result.ok && result.changed).toEqual(['w-1', 'w-2']);
  });
});

describe('两条流不许互相渗透', () => {
  it('工作区流里出现会话流的记录：显式报错，不静默跳过', async () => {
    const ws = await fresh();
    const store = ws.open(SESSION_A);
    await store.apply([{ kind: 'create', item: workspaceItem('w-1', '正常的一项') }]);

    // 模拟一次串流事故：把一条标着"会话流"的记录写进工作区流。
    const raw = createLocalEventStore<WorkRecord>({ root: ws.root });
    await raw.append(DEFAULT_WORK_STREAM_ID, [
      {
        type: WORK_RECORD_TYPE,
        stream: 'session',
        order: 99,
        at: 0,
        op: { kind: 'create', item: sessionItem('w-2', '串进来的') },
      },
    ]);

    const error = await ws
      .open(SESSION_A)
      .load()
      .then(
        () => undefined,
        (caught: unknown) => caught,
      );
    expect(error).toBeInstanceOf(WorkError);
    expect((error as WorkError).code).toBe('stream-mismatch');
  });

  it('会话流里出现工作区流的记录：同样显式报错', async () => {
    const ws = await fresh();
    const raw = createLocalEventStore<WorkRecord>({
      root: path.join(ws.root, 'session-work'),
    });
    await raw.append(SESSION_A, [
      {
        type: WORK_RECORD_TYPE,
        stream: 'workspace',
        order: 1,
        at: 0,
        op: { kind: 'create', item: workspaceItem('w-1', '串进来的') },
      },
    ]);

    const error = await ws
      .open(SESSION_A)
      .load()
      .then(
        () => undefined,
        (caught: unknown) => caught,
      );
    expect(error).toBeInstanceOf(WorkError);
    expect((error as WorkError).code).toBe('stream-mismatch');
  });

  it('工作区流里出现非工作项记录：报错而不是当没看见', async () => {
    const ws = await fresh();
    const raw = createLocalEventStore<SessionEvent>({ root: ws.root });
    await raw.append(DEFAULT_WORK_STREAM_ID, [{ type: 'user.message', text: '不该在这里' }]);

    const error = await ws
      .open(SESSION_A)
      .load()
      .then(
        () => undefined,
        (caught: unknown) => caught,
      );
    expect(error).toBeInstanceOf(WorkError);
    expect((error as WorkError).code).toBe('stream-mismatch');
  });

  it('重放时被拒的记录同样报错——状态对不上不许悄悄少一项', async () => {
    const ws = await fresh();
    const raw = createLocalEventStore<WorkRecord>({ root: ws.root });
    await raw.append(DEFAULT_WORK_STREAM_ID, [
      {
        type: WORK_RECORD_TYPE,
        stream: 'workspace',
        order: 1,
        at: 0,
        op: { kind: 'update', id: 'w-nobody', status: 'done' },
      },
    ]);

    const error = await ws
      .open(SESSION_A)
      .load()
      .then(
        () => undefined,
        (caught: unknown) => caught,
      );
    expect(error).toBeInstanceOf(WorkError);
    expect((error as WorkError).code).toBe('not-found');
  });
});

describe('状态不受压缩影响', () => {
  it('压缩遮蔽掉包含工作项更新的历史区间之后，树仍然完整', async () => {
    const ws = await fresh();
    const log = ws.sessionLog(SESSION_A);
    const store = createWorkStore({
      session: ws.sessionWorkStream(SESSION_A),
      workspaceStore: ws.workspaceStore(),
      applyOperation: fakeApply,
    });

    await log.append([
      { type: 'system.prompt', text: '你是 Topos。' },
      { type: 'user.message', text: '分三步做完' },
    ]);
    await store.apply([
      { kind: 'create', item: sessionItem('w-1', '第一步') },
      { kind: 'create', item: sessionItem('w-2', '第二步') },
    ]);
    await log.append([{ type: 'assistant.message', text: '开始第一步' }]);
    await store.apply([{ kind: 'update', id: 'w-1', status: 'done' }]);
    await log.append([{ type: 'user.message', text: '继续' }]);

    const outcome = await compactSession({
      log,
      llm: createFakeModelClient({ texts: ['前面在分步骤做事。'] }),
      model: 'test-model',
      lifecycleId: 'life-1',
      candidateSeq: await log.lastSeq(),
    });

    expect(outcome.status).toBe('completed');
    // 遮蔽范围盖到了会话日志的末尾——工作项流与它是两条流，压缩够不着。
    expect(outcome.status === 'completed' && outcome.maskedThroughSeq).toBeGreaterThanOrEqual(4);

    // 压缩是真发生了：被遮蔽的那段消息在模型历史里已经不复存在。
    const history = deriveMessages(SESSION_A, await log.records());
    expect(history.messages.map((message) => message.origin.sourceType)).toEqual([
      'system.prompt',
      'compaction.summary',
    ]);

    // 换新实例从盘上重读：树一条不少。
    expect(await ws.open(SESSION_A).load()).toEqual([
      { ...sessionItem('w-1', '第一步'), status: 'done' },
      sessionItem('w-2', '第二步'),
    ]);
  });
});

describe('替身不可信时不猜', () => {
  it('注入的函数报了成功却没留下那一项：报错，不把记录扔进随便哪条流', async () => {
    const ws = await fresh();
    const store = ws.open(SESSION_A, (items, operation) =>
      operation.kind === 'update'
        ? { ok: true, items, changed: [operation.id] }
        : fakeApply(items, operation),
    );
    await store.apply([{ kind: 'create', item: sessionItem('w-1', '一') }]);

    const error = await store.apply([{ kind: 'update', id: 'w-nobody', status: 'done' }]).then(
      () => undefined,
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(WorkError);
    expect((error as WorkError).code).toBe('not-found');
    // 那一批确实没有落盘：盘上仍然只有当初那条 create。
    expect((await workRecords(ws.sessionWorkFile(SESSION_A))).length).toBe(1);
  });
});

describe('只追加', () => {
  it('一次 update 是一条新记录，没有原地改写', async () => {
    const ws = await fresh();
    const store = ws.open(SESSION_A);
    await store.apply([{ kind: 'create', item: sessionItem('w-1', '原标题') }]);
    await store.apply([{ kind: 'update', id: 'w-1', title: '第二版' }]);
    await store.apply([{ kind: 'update', id: 'w-1', title: '第三版' }]);

    const records = await workRecords(ws.sessionWorkFile(SESSION_A));
    expect(records.length).toBe(3);
    // 第一条仍然是当初那次 create，一个字都没被后来的改动动过。
    const first = records[0];
    expect(first !== undefined && 'op' in first && first.op).toEqual({
      kind: 'create',
      item: sessionItem('w-1', '原标题'),
    });
    expect((await store.load())[0]?.title).toBe('第三版');
  });
});
