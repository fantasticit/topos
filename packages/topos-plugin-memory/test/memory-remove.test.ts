/**
 * `memory_remove`：**只删模型自己写下的那些**。
 *
 * 这条能力当初是刻意不给的（`memory/store.ts` 的第一条裁决、`tools/memory-tools.ts`
 * 原来那段注释），理由至今成立：删掉的东西没有第二份。现在开的是**有边界的一半**——
 * 判据来自两处现成的事实，不靠猜：
 *
 *  - 工具面写入时 `source` 由运行时定死为 `model`（模型伪造不了）；
 *  - 存储层把「没有 id 的一行」按人手写的处理，来源记为 `user`。
 *
 * 于是「模型自己写的」是一个可判定的谓词，而用户手写的记忆天然落在删除范围之外。
 * 判据取**白名单**（`source === 'model'` 才删）而不是黑名单（只挡 `source === 'user'`）：
 * 用户手写一行时**自带 id 但不写 source**，那一行的来源是 `undefined`——黑名单会把它
 * 判成可删，而它恰恰是用户的东西。这条差别由下面第三个用例钉住。
 *
 * 钉六件事：
 *  1. 删自己写的那条 → 盘上真的少一行（物理删，不是墓碑）；
 *  2. 用户手写的（无 id）删不掉，且盘上**一个字节没变**；
 *  3. 用户手写但自带 id 的（来源 `undefined`）同样删不掉；
 *  4. id 不存在 → 如实说找不到，**不静默成功**；
 *  5. 隔壁工作区的记忆删不掉；
 *  6. 检索结果标得出哪条删得掉，且标注与真实删除结果一致——否则模型只能靠试。
 */
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_MEMORY_FILE, createMemoryStore, type FourScopeMemoryStore } from '@/store';
import { createAgentHomeLayout, type AgentHomeLayout } from '@core/scope/home';
import { createLocalDocStore } from '@core/store/local/doc-store';
import type { DocStore } from '@core/store/types';
import { MEMORY_SOURCE_MARK_KEPT, MEMORY_SOURCE_MARK_OWN, createMemoryTools } from '@/tools';
import type { Tool, ToolContext } from '@core/tools/types';

const USER = 'u1';
const WS_A = 'ws-a';
const WS_B = 'ws-b';
const NOW = 1_700_000_000_000;

/** 记忆工具用不到调用上下文（不碰工作区文件、不执行命令）。这次强转本身就是那个事实。 */
const CTX = {} as ToolContext;

const roots: string[] = [];

let home = '';
let layout: AgentHomeLayout;
let docs: DocStore;
let storeA: FourScopeMemoryStore;
let storeB: FourScopeMemoryStore;
let tools: Readonly<Record<string, Tool>>;

function openStore(workspaceId: string): FourScopeMemoryStore {
  return createMemoryStore({
    docs,
    workspaceId,
    userMemoryDir: layout.user(USER).memoryDir,
    workspaceMemoryDir: layout.workspace(USER, workspaceId).memory,
    now: () => NOW,
  });
}

beforeEach(async () => {
  home = await mkdtemp(path.join(tmpdir(), 'topos-mem-remove-'));
  roots.push(home);
  layout = createAgentHomeLayout(home);
  docs = createLocalDocStore({ root: home });
  storeA = openStore(WS_A);
  storeB = openStore(WS_B);
  tools = Object.fromEntries(createMemoryTools({ store: storeA }).map((one) => [one.name, one]));
});

afterEach(async () => {
  await Promise.all(roots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const write = (): Tool => tools.memory_write as Tool;
const search = (): Tool => tools.memory_search as Tool;
const remove = (): Tool => tools.memory_remove as Tool;

const wsDir = (): string => layout.workspace(USER, WS_A).memory;
const wsMemoryFile = (): string => path.join(wsDir(), DEFAULT_MEMORY_FILE);

/** 长期记忆两个目录的全部文件内容。**按字节比**，"没变"才不是靠条数蒙混。 */
async function longTermBytes(): Promise<readonly string[]> {
  const out: string[] = [];
  for (const dir of [layout.user(USER).memoryDir, wsDir()]) {
    let names: readonly string[];
    try {
      names = await readdir(dir);
    } catch {
      out.push(`${dir} <不存在>`);
      continue;
    }
    for (const name of [...names].sort()) {
      out.push(`${dir}/${name} ${await readFile(path.join(dir, name), 'utf8')}`);
    }
  }
  return out;
}

/** 某个目录里落了几行非空行。**数行数**，不数工具说了什么。 */
async function lines(dir: string): Promise<number> {
  let names: readonly string[];
  try {
    names = await readdir(dir);
  } catch {
    return 0;
  }
  let count = 0;
  for (const name of names) {
    const text = await readFile(path.join(dir, name), 'utf8');
    count += text.split('\n').filter((line) => line.trim() !== '').length;
  }
  return count;
}

/** 模拟用户拿文本编辑器手工加一行——那条与 `remove` 等价的路径。 */
async function appendManualLine(json: string): Promise<void> {
  await mkdir(wsDir(), { recursive: true });
  let existing = '';
  try {
    existing = await readFile(wsMemoryFile(), 'utf8');
  } catch {
    existing = '';
  }
  const prefix = existing === '' || existing.endsWith('\n') ? existing : `${existing}\n`;
  await writeFile(wsMemoryFile(), `${prefix}${json}\n`, 'utf8');
}

/** 工作区级里正文匹配的那条的标识。 */
async function idOf(text: string): Promise<string> {
  const hit = (await storeA.list('workspace')).find((one) => one.text === text);
  return hit?.id ?? '<未找到>';
}

describe('memory_remove：只删模型自己写下的那些', () => {
  it('模型自己写下的那条，删完盘上真的少一行（物理删，不是墓碑）', async () => {
    await write().execute({ text: '构建命令是 pnpm build' }, CTX);
    await write().execute({ text: '发布前必须跑一遍类型检查' }, CTX);
    const target = await idOf('构建命令是 pnpm build');

    const result = await remove().execute({ id: target }, CTX);

    expect(result.ok).toBe(true);
    expect(await lines(wsDir())).toBe(1);
    expect((await storeA.list('workspace')).map((one) => one.id)).not.toContain(target);
    // 另一条不许被殃及：删除是外科手术，只动那一行。
    expect((await storeA.list('workspace')).map((one) => one.text)).toEqual([
      '发布前必须跑一遍类型检查',
    ]);
  });

  it('用户手写的那条（没有 id 的一行）删不掉，且盘上一个字节没变', async () => {
    await appendManualLine(JSON.stringify({ text: '我偏好用 pnpm，别给我换成 npm' }));
    const target = await idOf('我偏好用 pnpm，别给我换成 npm');
    const before = await longTermBytes();

    const result = await remove().execute({ id: target }, CTX);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('invalid-input');
    // 拒绝要说清是哪一条，模型才知道这次拒绝不是它参数打错了。
    expect(result.output).toContain(target);
    expect(await longTermBytes()).toEqual(before);
  });

  it('用户手写但自带 id 的那条同样删不掉——来源不明不等于可以删', async () => {
    await appendManualLine(JSON.stringify({ id: 'ws-rule-1', text: '这个仓库禁止直接改 main' }));
    const before = await longTermBytes();

    const result = await remove().execute({ id: 'ws-rule-1' }, CTX);

    expect(result.ok).toBe(false);
    expect(await longTermBytes()).toEqual(before);
  });

  it('id 不存在时如实说找不到，不静默成功', async () => {
    await write().execute({ text: '构建命令是 pnpm build' }, CTX);
    const before = await longTermBytes();

    const result = await remove().execute({ id: 'mem-根本不存在' }, CTX);

    // 「删了个不存在的」与「删成功了」对模型是两回事：后者会让它以为清干净了。
    expect(result.ok).toBe(false);
    expect(result.output).toContain('mem-根本不存在');
    expect(await longTermBytes()).toEqual(before);
  });

  it('四级作用域里自己写的都删得掉', async () => {
    for (const scope of ['user', 'workspace', 'session', 'run'] as const) {
      await write().execute({ text: `${scope} 级的一条`, scope }, CTX);
      const target = (await storeA.list(scope))[0]?.id ?? '<未找到>';

      const result = await remove().execute({ id: target }, CTX);

      expect(result.ok).toBe(true);
      expect(await storeA.list(scope)).toEqual([]);
    }
  });

  it('隔壁工作区的记忆删不掉：工作区是记忆的命名空间边界', async () => {
    await storeB.write({ scope: 'workspace', id: 'b-1', text: '工作区乙的密钥在 secrets-b' });

    const result = await remove().execute({ id: 'b-1' }, CTX);

    expect(result.ok).toBe(false);
    expect((await storeB.list('workspace')).map((one) => one.id)).toEqual(['b-1']);
  });

  it('入参缺 id 走返回值通道，不抛异常', async () => {
    const missing = await remove().execute({}, CTX);
    expect(missing.ok).toBe(false);
    expect(missing.code).toBe('invalid-input');

    const blank = await remove().execute({ id: '   ' }, CTX);
    expect(blank.ok).toBe(false);
    expect(blank.code).toBe('invalid-input');
  });

  it('存储层炸了也返回失败，不抛出去', async () => {
    await write().execute({ text: '先写一条把文件建出来' }, CTX);
    const target = await idOf('先写一条把文件建出来');
    await writeFile(wsMemoryFile(), '{ 这不是 JSON\n', 'utf8');

    const result = await remove().execute({ id: target }, CTX);

    expect(result.ok).toBe(false);
    expect(result.code).toBeDefined();
  });
});

describe('memory_remove：存储说没删到就不冒充成功', () => {
  /**
   * 查到与删掉之间那条记录消失了（用户正好在编辑那个文件）。真存储上制造不出这个
   * 交错——存储层自己把读改写串行化了——所以判据挪到**存储面**这一层：给一个
   * `list` 说有、`remove` 说没删到的替身。这不是放宽断言，是把它放在有区分力的地方。
   */
  it('存储 remove 返回假时，工具报失败而不是报已删除', async () => {
    const ghost = {
      id: 'mem-ghost',
      text: '一条查得到但删的时候已经不在了的记忆',
      scope: 'workspace' as const,
      source: 'model' as const,
    };
    const flaky = {
      write: async (): Promise<never> => {
        throw new Error('本用例用不到写入');
      },
      list: async (scope: 'user' | 'workspace' | 'session' | 'run') =>
        scope === 'workspace' ? [ghost] : [],
      remove: async (): Promise<boolean> => false,
    };
    const tool = createMemoryTools({ store: flaky }).find(
      (one) => one.name === 'memory_remove',
    ) as Tool;

    const result = await tool.execute({ id: 'mem-ghost' }, CTX);

    expect(result.ok).toBe(false);
    expect(result.output).toContain('mem-ghost');
  });
});

describe('memory_search：标得出哪条删得掉', () => {
  it('模型写的与用户手写的标注不同，且标注与真实删除结果一致', async () => {
    await write().execute({ text: 'pnpm build 是这个工作区的构建命令' }, CTX);
    await appendManualLine(JSON.stringify({ text: '我偏好用 pnpm，别给我换成 npm' }));
    const own = await idOf('pnpm build 是这个工作区的构建命令');
    const manual = await idOf('我偏好用 pnpm，别给我换成 npm');

    const found = await search().execute({ text: 'pnpm' }, CTX);
    const rows = found.output.split('\n');
    const ownRow = rows.find((row) => row.includes(own)) ?? '';
    const manualRow = rows.find((row) => row.includes(manual)) ?? '';

    expect(ownRow).toContain(MEMORY_SOURCE_MARK_OWN);
    expect(manualRow).toContain(MEMORY_SOURCE_MARK_KEPT);
    // 标注不是装饰：它必须与真实的删除结果对得上，否则模型只能靠试，白费一次调用。
    expect((await remove().execute({ id: own }, CTX)).ok).toBe(true);
    expect((await remove().execute({ id: manual }, CTX)).ok).toBe(false);
  });
});
