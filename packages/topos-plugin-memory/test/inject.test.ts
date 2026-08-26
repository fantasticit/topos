/**
 * 记忆注入（`topos-memory-plugins` §6.2）。
 *
 * 这里钉的是六件事，每一件少了都会让"记忆"退化成一段没人能复现的玄学：
 *
 *  1. **注入落成 `memory.injected` 会话事件**，且**注入进模型上下文的全部文本写在事件里**
 *     （design §7 推论一）——从日志重放出来的那条消息必须与事件正文**逐字相同**，
 *     投影不许在派生时拼任何前缀；
 *  2. **事件带 `scope`**：「这条是用户级还是工作区级」要在结构化字段里答得出来，
 *     而不是靠解析正文；
 *  3. **注入是幂等的**，判据是**内容指纹**而不是"这个进程注入过没有"——换一个全新的
 *     端口对象（等价于 fork / 重放 / 另一个运行）重来一次，结论必须一样；
 *  4. **压缩把上一条注入顶掉之后必须重发**——被摘要遮蔽的注入对模型来说已经不存在了；
 *  5. **跨工作区的记忆注入不进来**：越权判定在存储层，这里证明注入这条路上没有旁路；
 *  6. **空结果不注入**：往上下文里塞一句"没有相关记忆"是纯粹的噪音。
 *
 * 外加一条只能靠扫源码守的：**注入这条路上一次都不写记忆**（spec 的
 * 「长期记忆的写入必须显式」）。自动提取一旦回潮，不会有任何行为用例变红。
 *
 * 用真的 `openSessionLog` + `createLocalEventStore` 跑在临时目录上，投影用真的
 * `deriveMessages`：自己拼一份历史的话，第 1 条（逐字相同）就成了自证。
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/*
 * **引本包的入口，不是 `@/inject`**：`memory.injected` 的投影规则是 `src/register.ts`
 * 的 import 副作用装上的（"引了这个包，规则就已经在表里"）。只引 `@/inject` 的话，
 * 注入照样落盘，而下面那几条"重放出来的文本"会全部拿到空历史——正是这次外置里
 * 第一个被逮到的形态。
 */
import '@/index';
import {
  MEMORY_INJECTION_SCOPES,
  injectMemories,
  memoryLineOf,
  renderMemoryInjection,
  type MemoryReadPort,
} from '@/inject';
import {
  DEFAULT_MEMORY_FILE,
  createMemoryStore,
  type FourScopeMemoryStore,
  type MemoryDocStore,
} from '@/store';
import type { MemoryRecord, MemoryScope } from '@/types';
import { openSessionLog, type SessionLog } from '@core/session/log';
import { deriveMessages } from '@core/session/derive';
import type { ExtensionEvent, MemoryInjectedEvent, SessionEvent } from '@core/session/types';
import { registerModelVisibleEvent } from '@core/session/model-visible';
import { createAgentHomeLayout, type AgentHomeLayout } from '@core/scope/home';
import { createLocalDocStore } from '@core/store/local/doc-store';
import { createLocalEventStore } from '@core/store/local/event-store';
import type { DocStore } from '@core/store/types';

const USER = 'u1';
const WS_A = 'ws-a';
const WS_B = 'ws-b';
const SESSION = 'sess-1';
const NOW = 1_700_000_000_000;

const roots: string[] = [];

let home = '';
let layout: AgentHomeLayout;
let docs: DocStore;
let storeA: FourScopeMemoryStore;
let storeB: FourScopeMemoryStore;
let log: SessionLog;

function openStore(workspaceId: string, over: MemoryDocStore = docs): FourScopeMemoryStore {
  return createMemoryStore({
    docs: over,
    workspaceId,
    userMemoryDir: layout.user(USER).memoryDir,
    workspaceMemoryDir: layout.workspace(USER, workspaceId).memory,
    now: () => NOW,
  });
}

beforeEach(async () => {
  home = await mkdtemp(path.join(tmpdir(), 'topos-inject-'));
  roots.push(home);
  layout = createAgentHomeLayout(home);
  docs = createLocalDocStore({ root: home });
  storeA = openStore(WS_A);
  storeB = openStore(WS_B);
  log = openSessionLog({
    store: createLocalEventStore<SessionEvent>({ root: path.join(home, 'sessions') }),
    sessionId: SESSION,
  });
});

afterEach(async () => {
  await Promise.all(roots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** 日志里全部 `memory.injected` 事件，按序号。 */
async function injectedEvents(): Promise<readonly MemoryInjectedEvent[]> {
  const records = await log.records();
  return records
    .map((record) => record.value)
    .filter((event): event is MemoryInjectedEvent => event.type === 'memory.injected');
}

/** 重放：从日志派生模型历史，取由记忆注入派生出来的那些消息的正文。 */
async function replayedMemoryTexts(): Promise<readonly string[]> {
  const history = deriveMessages(SESSION, await log.records());
  return history.messages
    .filter((message) => message.origin.sourceType === 'memory.injected')
    .map((message) =>
      message.content.map((block) => (block.kind === 'text' ? block.text : '')).join(''),
    );
}

/**
 * 一个只记账、不多给一分权力的读取端口。
 *
 * 存在的意义是钉住第 5 条：注入这条路上调用存储时**没有第二个参数**可以指向别的工作区。
 */
function spyingPort(inner: FourScopeMemoryStore): {
  readonly port: MemoryReadPort;
  readonly calls: unknown[][];
} {
  const calls: unknown[][] = [];
  return {
    calls,
    port: {
      async list(...args: readonly unknown[]): Promise<readonly MemoryRecord[]> {
        calls.push([...args]);
        return inner.list(args[0] as MemoryScope);
      },
    } as MemoryReadPort,
  };
}

describe('注入落成会话事件，且模型看见的全部文本都在事件里', () => {
  it('检索到的记忆产出 memory.injected，事件带 scope 与全文', async () => {
    await storeA.write({
      scope: 'workspace',
      text: '部署脚本在 scripts/deploy.sh，跑之前要先构建',
    });
    await storeA.write({ scope: 'user', text: '我偏好用 pnpm，不用 npm' });

    const result = await injectMemories({ log, memory: storeA, query: '部署 pnpm', at: NOW });

    expect(result.injected.length).toBeGreaterThan(0);
    const events = await injectedEvents();
    // 每个作用域各一条：作用域是结构化字段，不用解析正文就能回答"这条是哪一级"。
    expect(events.map((event) => event.scope)).toEqual(['user', 'workspace']);
    for (const event of events) {
      expect(event.text).not.toBe('');
    }
  });

  it('从日志重放出来的文本与事件正文逐字相同（投影不拼任何前缀）', async () => {
    await storeA.write({ scope: 'workspace', text: '数据库禁止外键，引用用普通列加索引' });
    await injectMemories({ log, memory: storeA, query: '外键', at: NOW });

    const events = await injectedEvents();
    expect(events).toHaveLength(1);
    expect(await replayedMemoryTexts()).toEqual([events[0]?.text]);
  });

  it('包裹说明本身就在事件里——去掉事件正文就再也拿不到它', async () => {
    await storeA.write({ scope: 'user', text: '我偏好用 pnpm' });
    await injectMemories({ log, memory: storeA, query: 'pnpm', at: NOW });

    const [event] = await injectedEvents();
    const text = event?.text ?? '';
    // 正文不止一行：第一行是包裹说明，其余是记忆本身。若把包裹说明挪进投影函数，
    // 这里就只剩记忆正文，模型会以为那是它自己说过的话。
    expect(text.split('\n').length).toBeGreaterThan(1);
    expect(text).toContain('pnpm');
    // 重放出来的那条消息含**同一段**包裹说明——不是投影补的。
    expect((await replayedMemoryTexts())[0]).toBe(text);
  });
});

describe('注入是幂等的，判据是内容指纹', () => {
  it('同一批记忆连续注入两次，第二次什么都不写', async () => {
    await storeA.write({ scope: 'workspace', text: '构建命令是 pnpm build' });

    const first = await injectMemories({ log, memory: storeA, query: '构建', at: NOW });
    const second = await injectMemories({ log, memory: storeA, query: '构建', at: NOW });

    expect(first.injected).toHaveLength(1);
    expect(second.injected).toEqual([]);
    expect(second.skipped).toBe('unchanged');
    expect(await injectedEvents()).toHaveLength(1);
  });

  it('换一个全新的日志端口对象（等价于 fork / 重放 / 另一个运行）重来，结论不变', async () => {
    await storeA.write({ scope: 'workspace', text: '构建命令是 pnpm build' });
    await injectMemories({ log, memory: storeA, query: '构建', at: NOW });

    // 全新的 store + 全新的 SessionLog：进程内标志位在这里必然给出"没注入过"的错误答案。
    const reopened = openSessionLog({
      store: createLocalEventStore<SessionEvent>({ root: path.join(home, 'sessions') }),
      sessionId: SESSION,
    });
    const again = await injectMemories({ log: reopened, memory: storeA, query: '构建', at: NOW });

    expect(again.injected).toEqual([]);
    expect(await injectedEvents()).toHaveLength(1);
  });

  it('无标识的手工记录在宿主重启后标识不变，同一会话不会重复注入', async () => {
    const memoryDir = layout.workspace(USER, WS_A).memory;
    await mkdir(memoryDir, { recursive: true });
    await writeFile(
      path.join(memoryDir, DEFAULT_MEMORY_FILE),
      '{"text":"构建命令是 pnpm build"}\n',
      'utf8',
    );
    await injectMemories({ log, memory: storeA, query: '构建', at: NOW });

    const restarted = openStore(WS_A, createLocalDocStore({ root: home }));
    const again = await injectMemories({ log, memory: restarted, query: '构建', at: NOW });

    expect(again.injected).toEqual([]);
    expect(again.skipped).toBe('unchanged');
    expect(await injectedEvents()).toHaveLength(1);
  });

  it('日志里已有一条本进程从没写过的注入，照样算数（判据是日志，不是进程内标志）', async () => {
    await storeA.write({ scope: 'workspace', id: 'm1', text: '构建命令是 pnpm build' });
    // 手工伪造一条"上一个进程写下的"注入：本进程一次都没注入过。
    const preexisting = renderMemoryInjection('workspace', [
      { id: 'm1', scope: 'workspace', text: '构建命令是 pnpm build' },
    ]);
    await log.append([{ type: 'memory.injected', scope: 'workspace', text: preexisting, at: NOW }]);

    const result = await injectMemories({ log, memory: storeA, query: '构建', at: NOW });

    expect(result.injected).toEqual([]);
    expect(result.skipped).toBe('unchanged');
    expect(await injectedEvents()).toHaveLength(1);
  });

  it('换一个会话就要重新注入——幂等是"这条日志里有没有"，不是"这段文本发过没有"', async () => {
    await storeA.write({ scope: 'workspace', text: '构建命令是 pnpm build' });
    await injectMemories({ log, memory: storeA, query: '构建', at: NOW });

    const other = openSessionLog({
      store: createLocalEventStore<SessionEvent>({ root: path.join(home, 'sessions') }),
      sessionId: 'sess-2',
    });
    const second = await injectMemories({ log: other, memory: storeA, query: '构建', at: NOW });

    // 另一个会话的上下文里没有这条记忆，不给它就是让那个会话瞎着走。
    expect(second.injected).toHaveLength(1);
    expect(second.injected[0]?.text).toContain('pnpm build');
  });

  it('新增一条记忆后只注入新增的那一条，已经在上下文里的不重发', async () => {
    await storeA.write({ scope: 'workspace', id: 'm1', text: '构建命令是 pnpm build' });
    await injectMemories({ log, memory: storeA, query: '构建 测试', at: NOW });

    await storeA.write({ scope: 'workspace', id: 'm2', text: '测试命令是 pnpm test' });
    const second = await injectMemories({ log, memory: storeA, query: '构建 测试', at: NOW });

    expect(second.injected).toHaveLength(1);
    const text = second.injected[0]?.text ?? '';
    expect(text).toContain('pnpm test');
    expect(text).not.toContain('pnpm build');
  });

  /*
   * **遮蔽方由用例自己造，而不是引 `@topos/plugin-context`**。
   *
   * 本包的判据从来不是"有没有 `compaction.summary` 这种事件"，而是"投影里有没有一条
   * `replace`"（`maskBoundaryOf`）。用一条与压缩毫无关系的扩展事件来遮蔽，恰好把这件事
   * 钉住：换掉遮蔽方，注入的重发行为一个字都不能变。真压缩的端到端在装配面上另有其人。
   */
  const MASK_KEY = 'topos-test.mask';

  it('任何一条 replace 投影把上一条注入顶掉之后，同一批记忆必须重发', async () => {
    const off = registerModelVisibleEvent<ExtensionEvent>(MASK_KEY, (event) => ({
      kind: 'replace',
      role: 'user',
      replacesThroughSeq: Number(event.payload.replacesThroughSeq),
      content: [{ kind: 'text', text: String(event.payload.summary) }],
    }));
    try {
      await storeA.write({ scope: 'workspace', text: '构建命令是 pnpm build' });
      await injectMemories({ log, memory: storeA, query: '构建', at: NOW });
      const boundary = await log.lastSeq();
      await log.append([
        {
          type: 'extension',
          extType: MASK_KEY,
          payload: { summary: '前面聊了构建', replacesThroughSeq: boundary },
        },
      ]);

      const again = await injectMemories({ log, memory: storeA, query: '构建', at: NOW });

      expect(again.injected).toHaveLength(1);
      expect(again.injected[0]?.text).toContain('pnpm build');
    } finally {
      off();
    }
  });
});

describe('该不注入的时候一个字节都不写', () => {
  it('检索不到任何记忆时不产生事件', async () => {
    await storeA.write({ scope: 'workspace', text: '构建命令是 pnpm build' });

    const result = await injectMemories({ log, memory: storeA, query: '天气预报', at: NOW });

    expect(result.injected).toEqual([]);
    expect(result.skipped).toBe('empty');
    expect(await log.records()).toEqual([]);
  });

  it('记忆库整个是空的也不产生事件', async () => {
    const result = await injectMemories({ log, memory: storeA, query: '任何东西', at: NOW });

    expect(result.injected).toEqual([]);
    expect(await log.records()).toEqual([]);
  });
});

describe('跨工作区的记忆注入不进来', () => {
  it('工作区乙写的工作区级记忆，不出现在工作区甲的注入里', async () => {
    await storeB.write({ scope: 'workspace', text: '工作区乙的部署脚本是 deploy-b.sh' });
    await storeA.write({ scope: 'workspace', text: '工作区甲的部署脚本是 deploy-a.sh' });

    await injectMemories({ log, memory: storeA, query: '部署脚本', at: NOW });

    const events = await injectedEvents();
    const all = events.map((event) => event.text).join('\n');
    expect(all).toContain('deploy-a.sh');
    expect(all).not.toContain('deploy-b.sh');
  });

  it('用户级记忆跨工作区照常进来（与上一条恰成对照）', async () => {
    await storeB.write({ scope: 'user', text: '我偏好用 pnpm' });

    await injectMemories({ log, memory: storeA, query: 'pnpm', at: NOW });

    const events = await injectedEvents();
    expect(events.map((event) => event.scope)).toEqual(['user']);
    expect(events[0]?.text).toContain('pnpm');
  });

  it('注入只按作用域取记忆，拿不到"指定另一个工作区"的把手', async () => {
    await storeA.write({ scope: 'workspace', text: '部署脚本是 deploy-a.sh' });
    const spy = spyingPort(storeA);

    await injectMemories({ log, memory: spy.port, query: '部署', at: NOW });

    expect(spy.calls.length).toBeGreaterThan(0);
    // 每次调用只有作用域一个参数。多一个参数就是多一条越权读的路。
    for (const args of spy.calls) {
      expect(args).toHaveLength(1);
      expect(MEMORY_INJECTION_SCOPES).toContain(args[0]);
    }
  });
});

describe('渲染是纯函数', () => {
  const record = (patch: Partial<MemoryRecord> = {}): MemoryRecord => ({
    id: 'm1',
    scope: 'workspace',
    text: '构建命令是 pnpm build',
    ...patch,
  });

  it('同样的入参永远得到同样的文本', () => {
    const once = renderMemoryInjection('workspace', [record()]);
    const twice = renderMemoryInjection('workspace', [record()]);
    expect(once).toBe(twice);
    expect(once).not.toBe('');
  });

  it('没有记录就没有文本', () => {
    expect(renderMemoryInjection('workspace', [])).toBe('');
  });

  it('单条记忆的渲染里带得上标识——用户要据它去改那一条', () => {
    expect(memoryLineOf(record())).toContain('m1');
  });

  it('多行的记忆正文压成一行，指纹才是逐条可比的', () => {
    const line = memoryLineOf(record({ text: '第一行\n第二行' }));
    expect(line.split('\n')).toHaveLength(1);
    expect(line).toContain('第一行');
    expect(line).toContain('第二行');
  });
});

describe('注入这条路上一次都不写记忆', () => {
  it('注入之后长期记忆文件逐字节不变', async () => {
    await storeA.write({ scope: 'workspace', text: '构建命令是 pnpm build' });
    await storeA.write({ scope: 'user', text: '我偏好用 pnpm' });
    const wsFile = path.join(layout.workspace(USER, WS_A).memory, 'memory.jsonl');
    const userFile = path.join(layout.user(USER).memoryDir, 'memory.jsonl');
    const before = [await readFile(wsFile, 'utf8'), await readFile(userFile, 'utf8')];

    await injectMemories({ log, memory: storeA, query: '构建 pnpm', at: NOW });

    expect([await readFile(wsFile, 'utf8'), await readFile(userFile, 'utf8')]).toEqual(before);
  });

  it('源码里没有写入记忆的路径（防自动提取回潮）', async () => {
    const source = await readFile(
      path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/inject.ts'),
      'utf8',
    );
    // 端口本身只有 `list`，故任何 `write(` 都只可能是新长出来的自动提取。
    expect(source).not.toMatch(/\.write\s*\(/u);
  });
});
