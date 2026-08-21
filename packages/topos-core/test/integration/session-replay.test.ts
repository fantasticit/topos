import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  ModelVisibleNotLoggedError,
  assertModelVisibleLogged,
  createModelRequestAssembler,
  createProcessContext,
  deriveMessages,
  openSessionContext,
  openWorkspaceContext,
  type CompactionSummaryEvent,
  type MemoryInjectedEvent,
  type WorkInjectedEvent,
  type ModelMessage,
  type ProcessContext,
  type SessionContext,
  type WorkspaceContext,
} from '@/index';
import { registerModelVisibleEvent } from '@/session/model-visible';
import type { Disposer } from '@/registry/disposer';

import { dropHome, makeHome } from '../composition/support';

/**
 * P1 的验收核心（tasks 8.1）：**读一份历史会话 jsonl → 重建模型历史 → 与录制的请求逐条比对。**
 *
 * 它一次性验证四件本来分散在各模块单测里的事，且验证的是它们**接在一起**的样子：
 *
 *  1. **存储分片**：`main` 的历史横跨两个分片文件，跨片读取必须连续、无缺口、无重复；
 *  2. **会话日志**：进程重启后重新读盘（这里就是"从零打开一个从没写过的进程上下文"）
 *     仍能拿到同一段事实；
 *  3. **投影**：多轮对话、工具调用与工具报错、记忆注入、工作项注入、系统提示词热替换、
 *     压缩摘要"顶掉而非追加"——七种模型可见事件在同一段真实数据上一起生效；
 *  4. **「模型可见即已记录」不变量**：装配器在返回请求前重新读盘复核，真实数据上同样成立。
 *
 * 期望值是**手写的录制**，不是拿投影函数再跑一遍的产物——后者拿自己跟自己比，
 * 什么也证明不了。只有 `origin.digest` 不手写（它是 sha256），那一层由不变量覆盖：
 * `assemble()` 内部按 (role, content) 现算摘要与日志投影的集合比对，对不上就抛错。
 */
const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

const USER_ID = 'u1';
const WORKSPACE_ID = 'w1';

let installed: Disposer[] = [];

/**
 * **录制里的两种事件，投影规则已经不在 core 了。**
 *
 * 这份 jsonl 是一段真实会话，里面有 `memory.injected`（2 条）、`compaction.summary`
 * （1 条）与 `work.injected`（1 条）。三者的**类型**仍在 core（冻进 v1、已经写进历史
 * 日志），但投影规则随实现搬去了 `@topos/plugin-memory` / `-context` / `-work`——
 * 而 core 引不到它们（那是反向依赖）。
 *
 * 于是这里就地装上三条**与那三个包逐字同形**的规则（各是一次纯搬运，见
 * `projectMemoryInjected` / `projectCompactionSummary` / `projectWorkInjected`），
 * 让本文件继续测它该测的东西：
 * 分片读取、跨进程重放、`replace` 的站位、以及不变量复核。
 *
 * **代价如实写在这里，并且下面有一条用例把它钉住**：这三行等于一句假设——
 * "重放这段日志的那个进程装了那三个插件"。装配清单里少一个，那几条模型可见内容
 * 会被**静默跳过**（`derive.ts` 对没有投影器的事件就是跳过），重建出的历史比当时
 * 真正发出去的短，而没有任何一处报错。这是本次外置**真实付出的代价**，不是笔误。
 *
 * 「联合里每一支全仓都有人实现」由 `test/session/model-visible.test.ts` 那条跨包静态
 * 扫描守着；「这次运行装了谁」则只能由组合根的装配清单负责，两个宿主各有用例。
 */
beforeAll(() => {
  installed = [
    registerModelVisibleEvent<MemoryInjectedEvent>('memory.injected', (event) => ({
      kind: 'message',
      role: 'user',
      content: [{ kind: 'text', text: event.text }],
    })),
    registerModelVisibleEvent<CompactionSummaryEvent>('compaction.summary', (event) => ({
      kind: 'replace',
      role: 'user',
      replacesThroughSeq: event.replacesThroughSeq,
      content: [{ kind: 'text', text: event.summary }],
    })),
    registerModelVisibleEvent<WorkInjectedEvent>('work.injected', (event) => ({
      kind: 'message',
      role: 'user',
      content: [{ kind: 'text', text: event.text }],
    })),
  ];
});

afterAll(() => {
  // 注册表是**进程级**的：不摘掉，同一次 vitest 里别的用例文件会看见这两条。
  for (const off of installed.splice(0)) {
    off();
  }
});

interface RecordedMessage {
  readonly role: string;
  readonly sourceType: string;
  readonly seq: number;
  readonly content: readonly unknown[];
}

interface RecordedRequest {
  readonly sessionId: string;
  readonly throughSeq: number;
  readonly messages: readonly RecordedMessage[];
}

async function loadRecording(name: string): Promise<RecordedRequest> {
  return JSON.parse(
    await readFile(path.join(fixtures, 'expected', `${name}.json`), 'utf8'),
  ) as RecordedRequest;
}

/** 把重建出的消息压回录制格式。`origin.digest` 不参与比对，理由见文件头。 */
function asRecorded(messages: readonly ModelMessage[]): RecordedMessage[] {
  return messages.map((message) => ({
    role: message.role,
    sourceType: message.origin.sourceType,
    seq: message.origin.seq,
    content: message.content as readonly unknown[],
  }));
}

/** 只看"模型看到了什么"，丢掉出身——派生出的会话与来源会话在这一层必须逐字相同。 */
function visibleOnly(messages: readonly ModelMessage[]): unknown[] {
  return messages.map((message) => ({ role: message.role, content: message.content }));
}

let home = '';
let runtime: ProcessContext;
let workspace: WorkspaceContext;

beforeEach(async () => {
  home = await makeHome('integration-replay');
  runtime = createProcessContext({ home });
  workspace = await openWorkspaceContext(runtime, { userId: USER_ID, workspaceId: WORKSPACE_ID });
  // 把录制的日志摆进 AGENT_HOME 该在的位置：<ws>/sessions/<sid>/events-*.jsonl。
  // 不经任何写入 API——重放要读的就是"别的进程当时留下的文件"。
  await cp(path.join(fixtures, 'sessions'), workspace.scope.paths.sessions, { recursive: true });
});

afterEach(async () => {
  runtime.dispose();
  await dropHome(home);
});

function openRecorded(sessionId: string): SessionContext {
  return openSessionContext(workspace, { sessionId });
}

describe('集成：重放一份历史会话日志', () => {
  it('录制的日志确实横跨两个分片，且跨片读取连续无缺口', async () => {
    const session = openRecorded('main');

    const segments = await workspace.events.segments('main');
    const seqs = (await session.log.records()).map((record) => record.seq);

    expect(segments.map((segment) => [segment.index, segment.fromSeq, segment.toSeq])).toEqual([
      [0, 1, 12],
      [1, 13, 20],
    ]);
    expect(seqs).toEqual(Array.from({ length: 20 }, (_value, index) => index + 1));
  });

  it('重建出的模型历史与录制的请求逐条一致（会话进行到第 12 条事实时）', async () => {
    const recorded = await loadRecording('main-at-12');
    const session = openRecorded('main');

    const request = await createModelRequestAssembler({ log: session.log }).assemble({
      upToSeq: recorded.throughSeq,
    });

    expect(asRecorded(request.messages)).toEqual(recorded.messages);
    expect(request.throughSeq).toBe(recorded.throughSeq);
    expect(request.sessionId).toBe(recorded.sessionId);
  });

  it('重建出的模型历史与录制的请求逐条一致（走完全程）', async () => {
    const recorded = await loadRecording('main-full');
    const session = openRecorded('main');

    const request = await createModelRequestAssembler({ log: session.log }).assemble();

    expect(asRecorded(request.messages)).toEqual(recorded.messages);
    expect(request.throughSeq).toBe(recorded.throughSeq);
  });

  it('压缩摘要是替换而非追加：被它盖住的那一段消息不再出现在请求里', async () => {
    const session = openRecorded('main');

    const request = await createModelRequestAssembler({ log: session.log }).assemble();
    const seqs = request.messages.map((message) => message.origin.seq);

    // 摘要在第 18 条，声明顶掉第 12 条及之前**派生出的消息**——第 3～12 条各自都产生过
    // 一条消息，此刻一条不剩。而系统提示词不在 messages 里（它单独占位），
    // 因此第 14 条那份新提示词照常留下：两条规则必须同时成立，缺一条这条用例就没意义。
    expect(seqs.filter((seq) => seq <= 12)).toEqual([]);
    // **摘要排在幸存者之前，尽管它的序号最大。** 序号是记录时刻，而摘要代表的是
    // 被它顶掉的那段时间；按序号排会让模型先读到第 15～17 条、再读到一句
    // 「前情提要」——时序当场倒置。P4 压缩落地后这条才真正被走到（P1 只测过
    // 「遮蔽到最后一条」的情形，那时摘要放哪儿都一样，问题被掩盖了）。
    expect(seqs).toEqual([14, 18, 15, 16, 17, 19, 20]);
    expect(request.messages[0]?.role).toBe('system');
  });

  /**
   * **没装那个插件，历史就真的短了一截——而且一声不吭。**
   *
   * 这一条不是在测 core 的某个功能，它把上面那段 `beforeAll` 里的**假设**变成一条
   * 会红的断言：把记忆那条投影规则临时摘掉（等价于"这个进程没装
   * `@topos/plugin-memory`"），同一份日志重放出来的历史里，那两条模型可见内容
   * 直接消失，`deriveMessages` 不抛错、不留痕、不发通知。
   *
   * 为什么值得单独占一条用例：这是本次外置**唯一一处会让"模型可见即已记录"
   * 在重放侧失真**的地方，而它的现象是"少了几句话"——放在注释里没人会发现它变了，
   * 放在断言里，哪天有人给这条路补上兜底（比如遇到未知的模型可见事件时发一条
   * 通知），这条用例会红，那时该改的是这条用例，而不是悄悄接受它。
   */
  it('少装一个插件，那种事件的内容会被静默跳过——外置的代价，钉在这里', async () => {
    const session = openRecorded('main');
    const records = await session.log.records();
    /*
     * **截到第 12 条**。这份录制里唯一那条记忆注入在第 8 条，而第 18 条的压缩摘要
     * 顶掉了第 12 条及之前派生出的全部消息——走完全程的话它本来就不在结果里，
     * 那时"少了它"与"压缩盖住了它"分不开，断言会退化成 `0 === 0` 的空头支票。
     * 第一版正是这么写的，实测恒绿。
     */
    const upToSeq = 12;
    const withPlugin = deriveMessages('main', records, { upToSeq });

    // 摘掉记忆那一条（`installed[0]`），等价于这个进程没装 `@topos/plugin-memory`。
    installed[0]?.();
    const without = deriveMessages('main', records, { upToSeq });
    // 装回去，别影响本文件其余用例——注册表是进程级的。
    installed[0] = registerModelVisibleEvent<MemoryInjectedEvent>('memory.injected', (event) => ({
      kind: 'message',
      role: 'user',
      content: [{ kind: 'text', text: event.text }],
    }));

    // 前提：截到这里，那条注入**确实**在结果里，否则下面全是空头支票。
    expect(withPlugin.messages.map((one) => one.origin.seq)).toContain(8);
    // 少掉的**恰好**是它，别的一条不少——"整段历史都没了"是另一种毛病。
    expect(without.messages.map((one) => one.origin.seq)).toEqual(
      withPlugin.messages.map((one) => one.origin.seq).filter((seq) => seq !== 8),
    );
    // **静默**：截止序号一模一样，不抛错、不留痕。日志读到了，只是有一条没被解释。
    expect(without.throughSeq).toBe(withPlugin.throughSeq);
  });

  it('记账事件不进模型请求：日志里有、模型看不到是允许的', async () => {
    const session = openRecorded('main');

    const request = await createModelRequestAssembler({ log: session.log }).assemble();
    const seqs = new Set(request.messages.map((message) => message.origin.seq));
    const records = await session.log.records();

    // 逐条对账：每一条模型可见事件恰好占住一个序号，每一条记账事件一个都不占。
    // 只断言"第 1 条不在里面"太弱——那在压缩之后本来就成立。
    const bookkeeping = records
      .filter((record) => record.value.type.startsWith('session.'))
      .map((record) => record.seq);

    expect(bookkeeping).toEqual([1, 13]);
    expect(bookkeeping.filter((seq) => seqs.has(seq))).toEqual([]);
  });

  it('重启不丢历史：换一个进程上下文重新读盘，重建结果逐条相同', async () => {
    const first = await createModelRequestAssembler({
      log: openRecorded('main').log,
    }).assemble();

    const reopened = createProcessContext({ home });
    try {
      const workspaceAgain = await openWorkspaceContext(reopened, {
        userId: USER_ID,
        workspaceId: WORKSPACE_ID,
      });
      const second = await createModelRequestAssembler({
        log: openSessionContext(workspaceAgain, { sessionId: 'main' }).log,
      }).assemble();

      expect(asRecorded(second.messages)).toEqual(asRecorded(first.messages));
    } finally {
      reopened.dispose();
    }
  });
});

describe('集成：派生会话独立重建自己的历史', () => {
  it('录制的派生会话首条是 session.forked，写明来源与派生位置', async () => {
    const [first] = await openRecorded('side').log.records({ upToSeq: 1 });

    expect(first?.value).toMatchObject({
      type: 'session.forked',
      parentSessionId: 'main',
      parentSeq: 12,
      seedCount: 12,
    });
  });

  it('派生会话在派生点上重建出的历史，与来源会话逐字相同', async () => {
    const parent = openRecorded('main');
    const child = openRecorded('side');

    const parentHistory = deriveMessages('main', await parent.log.records({ upToSeq: 12 }), {
      upToSeq: 12,
    });
    // 子日志多出首条 session.forked，因此同一段历史在子会话里止于第 13 条。
    const childHistory = deriveMessages('side', await child.log.records({ upToSeq: 13 }), {
      upToSeq: 13,
    });

    expect(visibleOnly(childHistory.messages)).toEqual(visibleOnly(parentHistory.messages));
  });

  it('种子是复制不是指针：删掉来源会话的分片，派生会话照样重建得出来', async () => {
    const mainDir = path.join(workspace.scope.paths.sessions, 'main');
    for (const name of await readdir(mainDir)) {
      // 就地清空而不是删目录：模拟来源被归档 / 压缩掉，比"文件消失"更接近真实。
      await writeFile(path.join(mainDir, name), '', 'utf8');
    }

    const request = await createModelRequestAssembler({ log: openRecorded('side').log }).assemble();

    expect(request.messages.at(-1)?.content).toEqual([
      { kind: 'text', text: '好，那我们只看数量。' },
    ]);
    expect(request.messages.length).toBeGreaterThan(10);
  });

  it('派生之后各自追加互不影响：子会话的新消息不出现在来源会话里', async () => {
    const parent = await createModelRequestAssembler({ log: openRecorded('main').log }).assemble();
    const child = await createModelRequestAssembler({ log: openRecorded('side').log }).assemble();

    const childOnly = '换个方向：先不管校验器。';
    const textsOf = (messages: readonly ModelMessage[]): string[] =>
      messages.flatMap((message) =>
        message.content.flatMap((block) => (block.kind === 'text' ? [block.text] : [])),
      );

    expect(textsOf(child.messages)).toContain(childOnly);
    expect(textsOf(parent.messages)).not.toContain(childOnly);
  });
});

describe('集成：「模型可见即已记录」在真实数据上成立', () => {
  it('装配器返回的请求，每一条内容都能由日志重建', async () => {
    const session = openRecorded('main');

    const request = await createModelRequestAssembler({ log: session.log }).assemble();
    const history = deriveMessages('main', await session.log.records());

    expect(assertModelVisibleLogged(request, history)).toBe(undefined);
  });

  it('往重建结果里塞一条日志中不存在的消息，当场被抓出来并指明是哪一条', async () => {
    const session = openRecorded('main');
    const request = await createModelRequestAssembler({ log: session.log }).assemble();
    const history = deriveMessages('main', await session.log.records());
    const smuggled = {
      role: 'user',
      content: [{ kind: 'text', text: '这句话从没进过日志。' }],
    } as unknown as ModelMessage;
    const tampered = { ...request, messages: [...request.messages, smuggled] } as typeof request;

    let caught: unknown = null;
    try {
      assertModelVisibleLogged(tampered, history);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ModelVisibleNotLoggedError);
    expect((caught as ModelVisibleNotLoggedError).report.violations).toContainEqual(
      expect.objectContaining({ code: 'message.unminted', excerpt: '这句话从没进过日志。' }),
    );
  });

  it('日志被截断后，先前装配的请求不再能由它重建——漂移会被抓到而不是静悄悄发生', async () => {
    const session = openRecorded('main');
    const request = await createModelRequestAssembler({ log: session.log }).assemble();

    // 把末片清空：模拟"投影完成后日志少了内容"（写盘失败、外部截断、被别的写者抢号）。
    await writeFile(path.join(workspace.scope.paths.sessions, 'main', 'events-00001.jsonl'), '');
    const truncated = createProcessContext({ home });
    try {
      const workspaceAgain = await openWorkspaceContext(truncated, {
        userId: USER_ID,
        workspaceId: WORKSPACE_ID,
      });
      const afterTruncation = deriveMessages(
        'main',
        await openSessionContext(workspaceAgain, { sessionId: 'main' }).log.records(),
      );

      expect(() => assertModelVisibleLogged(request, afterTruncation)).toThrow(
        ModelVisibleNotLoggedError,
      );
    } finally {
      truncated.dispose();
    }
  });

  it('降级模式只告警不抛错，但违规报告一条不少（生产不该被一个断言打死）', async () => {
    const session = openRecorded('main');
    const request = await createModelRequestAssembler({ log: session.log }).assemble();
    const foreign = deriveMessages('other', await session.log.records());
    const warned: unknown[] = [];

    const report = assertModelVisibleLogged(request, foreign, {
      mode: 'lenient',
      warn: (value) => warned.push(value),
    });

    expect(report?.violations).toEqual([
      expect.objectContaining({ code: 'request.session-mismatch' }),
    ]);
    expect(warned).toEqual([report]);
  });
});

describe('集成：录制数据本身是自洽的', () => {
  it('会话目录就是布局说的那个位置，重放不依赖任何私下约定', async () => {
    const expected = runtime.layout.session(USER_ID, WORKSPACE_ID, 'main');

    await mkdir(expected.dir, { recursive: true });

    expect(path.join(workspace.scope.paths.sessions, 'main')).toBe(expected.dir);
    expect(path.basename(expected.eventsSegment(1))).toBe('events-00001.jsonl');
  });

  it('会话日志在沙箱边界之外：agent 改不到自己的真相来源', () => {
    expect(workspace.scope.paths.sessions.startsWith(workspace.scope.root)).toBe(false);
  });
});
