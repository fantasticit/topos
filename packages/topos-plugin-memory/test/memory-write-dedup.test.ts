/**
 * `memory_write` 的**写之前先查**。
 *
 * 记忆的整条纪律建立在「只有显式写入才会变」之上，代价是模型每想起一件事就会写一条：
 * 同一个会话里同一个事实被写三遍是实测出来的形态，而记忆会在此后**所有**会话里被
 * 检索出来——冗余条目不是占地方，是把检索结果挤满同义反复，真正有用的那条排不进前十。
 *
 * 判据必须是**无阈值、可解释**的，因为记忆是用户拿文本编辑器直接改的东西，他得看懂
 * 为什么某一条没写进去。这里取的是「规范化后相等或被既有条目包含」——不引入任何
 * 拍脑袋的相似度分数，也不会把一条真的更详细的新事实拦掉。
 *
 * 钉四条：
 *  1. 逐字相同（含空白与全角差异）→ 跳过，不落盘，且指得出撞上的是哪一条；
 *  2. 新的被既有条目**包含**（说得更少）→ 同样跳过；
 *  3. 新的**包含**既有条目（说得更多）→ 照写，并点名那条已被覆盖的旧条目；
 *  4. 去重**按作用域各论各的**：工作区级有了不影响用户级再记一条。
 */
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createMemoryStore, type FourScopeMemoryStore } from '@/store';
import { createAgentHomeLayout, type AgentHomeLayout } from '@core/scope/home';
import { createLocalDocStore } from '@core/store/local/doc-store';
import type { DocStore } from '@core/store/types';
import { createMemoryTools } from '@/tools';
import type { Tool, ToolContext } from '@core/tools/types';

const USER = 'u1';
const WS = 'ws-a';
const CTX = {} as ToolContext;

const roots: string[] = [];

let layout: AgentHomeLayout;
let docs: DocStore;
let store: FourScopeMemoryStore;
let write: Tool;

beforeEach(async () => {
  const home = await mkdtemp(path.join(tmpdir(), 'topos-mem-dedup-'));
  roots.push(home);
  layout = createAgentHomeLayout(home);
  docs = createLocalDocStore({ root: home });
  store = createMemoryStore({
    docs,
    workspaceId: WS,
    userMemoryDir: layout.user(USER).memoryDir,
    workspaceMemoryDir: layout.workspace(USER, WS).memory,
    now: () => 1_700_000_000_000,
  });
  write = createMemoryTools({ store }).find((tool) => tool.name === 'memory_write') as Tool;
});

afterEach(async () => {
  await Promise.all(roots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** 某一级记忆目录里落了几行。**数行数**，不数工具说了什么。 */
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

const wsDir = (): string => layout.workspace(USER, WS).memory;
const userDir = (): string => layout.user(USER).memoryDir;

describe('memory_write 写之前先查', () => {
  it('同一条事实写第二遍不落盘，且指得出撞上的是哪一条', async () => {
    const first = await write.execute({ text: '这个工作区的构建命令是 pnpm build' }, CTX);
    const second = await write.execute({ text: '这个工作区的构建命令是 pnpm build' }, CTX);

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(await lines(wsDir())).toBe(1);
    // 撞上的那条的标识必须出现在回话里——否则模型无从判断是该改写法还是该放弃。
    const id = (await store.list('workspace'))[0]?.id ?? '<none>';
    expect(second.output).toContain(id);
  });

  it('只差空白与全角半角同样算同一条——那是输入法差异，不是新事实', async () => {
    await write.execute({ text: '构建命令是 pnpm build' }, CTX);
    await write.execute({ text: '构建命令是　ｐｎｐｍ build ' }, CTX);

    expect(await lines(wsDir())).toBe(1);
  });

  it('新的说得更少（被既有条目包含）就不写：它一个字的新信息都没带来', async () => {
    await write.execute({ text: '构建命令是 pnpm build，跑测试用 pnpm test' }, CTX);
    const shorter = await write.execute({ text: '构建命令是 pnpm build' }, CTX);

    expect(shorter.ok).toBe(true);
    expect(await lines(wsDir())).toBe(1);
  });

  it('新的说得更多就照写，并点名那条已被它覆盖的旧条目', async () => {
    await write.execute({ text: '构建命令是 pnpm build' }, CTX);
    const older = (await store.list('workspace'))[0]?.id ?? '<none>';

    const richer = await write.execute({ text: '构建命令是 pnpm build，跑测试用 pnpm test' }, CTX);

    expect(richer.ok).toBe(true);
    expect(await lines(wsDir())).toBe(2);
    expect(richer.output).toContain(older);
  });

  it('内容真的不同就照写，去重不能把新事实吃掉', async () => {
    await write.execute({ text: '构建命令是 pnpm build' }, CTX);
    await write.execute({ text: '发布前必须跑一遍类型检查' }, CTX);

    expect(await lines(wsDir())).toBe(2);
  });

  it('去重按作用域各论各的：工作区级有了不挡用户级再记一条', async () => {
    await write.execute({ text: '构建命令是 pnpm build' }, CTX);
    const user = await write.execute({ text: '构建命令是 pnpm build', scope: 'user' }, CTX);

    expect(user.ok).toBe(true);
    expect(await lines(wsDir())).toBe(1);
    expect(await lines(userDir())).toBe(1);
  });
});
