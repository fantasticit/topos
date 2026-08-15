/**
 * tasks 6.2：流程从模板到强制的**整条路**。
 *
 * 这里不重测解析与实例化（各自 30 / 39 个用例已测透），测的是**接起来之后那句承诺
 * 还成不成立**：「确定性从写死的代码移到树上的约束」。因此每一步都走产品代码——
 * 真的模板文本、真的工具调用、真的 `work/tree.ts` 判定，一处替身都不用。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createLocalEventStore } from '@/store/local/event-store';
import type { EventStore } from '@/store/types';
import { createWorkflowTools } from '@/tools/workflow-tools';
import { createWorkTools } from '@/tools/work-tools';
import type { Tool, ToolContext } from '@/tools/types';
import type { WorkflowSource } from '@/workflow/index';
import { applyWorkOperation } from '@/work/tree';
import { createWorkStore } from '@/work/store';
import type { WorkStore } from '@/work/types';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const CTX = {} as ToolContext;

/**
 * 一份真的模板。**第一步是必经的**——它就是本文件全部断言的支点。
 */
const RELEASE = `---
description: 发版流程
whenToUse: 要发一个版本时
---

# 跑测试 [必经]

先把全量测试跑干净。红着就不许往下走。

# 打标签

给这次发版打个标签。
`;

function source(entries: Readonly<Record<string, string>>): WorkflowSource {
  return {
    async list() {
      return Object.keys(entries).map((name) => ({ name, description: `${name} 流程` }));
    },
    async load(name) {
      return entries[name] ?? null;
    },
  };
}

interface Harness {
  readonly load: Tool;
  readonly start: Tool;
  readonly update: Tool;
  readonly work: WorkStore;
  /** 换一个实例重新读盘——用来证明"中断后重来仍在原处"。 */
  reopen(): Harness;
}

function makeHarness(root: string): Harness {
  const store = createLocalEventStore({ root }) as EventStore<unknown>;
  const work = createWorkStore({
    session: { sessionId: 's1', streamId: 'session-s1', store },
    workspaceStore: store,
    applyOperation: applyWorkOperation,
  });
  let seq = 0;
  const [load, start] = createWorkflowTools({
    source: source({ release: RELEASE }),
    work,
    newId: () => `wf-${(seq += 1)}`,
  });
  const [, update] = createWorkTools({ store: work });
  return {
    load: load as Tool,
    start: start as Tool,
    update: update as Tool,
    work,
    reopen: () => makeHarness(root),
  };
}

async function makeTools(): Promise<Harness> {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-workflow-e2e-'));
  roots.push(root);
  return makeHarness(root);
}

/** 按标题找出那一项的标识——用例不该假设标识长什么样。 */
async function idOf(work: WorkStore, title: string): Promise<string> {
  const found = (await work.load()).find((item) => item.title.includes(title));
  return found?.id ?? '';
}

describe('集成：流程的一整条路', () => {
  it('加载正文 → 实例化 → 必经挡住后继 → 完成后放行', async () => {
    const tools = await makeTools();

    // 一、模型先读正文。散文（"红着就不许往下走"）在这里，树上没有。
    const body = await tools.load.execute({ name: 'release' }, CTX);
    expect(body.ok).toBe(true);
    expect(body.output).toContain('红着就不许往下走');

    // 二、由**运行时**解析并实例化——模型不经手，`[必经]` 不会退化成"模型觉得重要"。
    const started = await tools.start.execute({ name: 'release' }, CTX);
    expect(started.ok).toBe(true);

    const tag = await idOf(tools.work, '打标签');
    const test = await idOf(tools.work, '跑测试');

    // 三、必经的第一步还没完成，后继进不了进行中。**这就是"确定性移到树上"**。
    const blocked = await tools.update.execute({ id: tag, status: 'in_progress' }, CTX);
    expect(blocked.ok).toBe(false);
    expect(blocked.output).toContain('required-pending');

    // 四、把必经步骤做完，后继放行。
    await tools.update.execute({ id: test, status: 'in_progress' }, CTX);
    await tools.update.execute({ id: test, status: 'done' }, CTX);
    const released = await tools.update.execute({ id: tag, status: 'in_progress' }, CTX);

    expect(released.ok).toBe(true);
  });

  it('必经步骤失败同样挡住后继——"必经"说的是必须完成，不是必须收尾', async () => {
    const tools = await makeTools();
    await tools.start.execute({ name: 'release' }, CTX);
    const tag = await idOf(tools.work, '打标签');
    const test = await idOf(tools.work, '跑测试');

    await tools.update.execute({ id: test, status: 'in_progress' }, CTX);
    await tools.update.execute({ id: test, status: 'failed' }, CTX);
    const blocked = await tools.update.execute({ id: tag, status: 'in_progress' }, CTX);

    expect(blocked.ok).toBe(false);
    expect(blocked.output).toContain('required-pending');
  });

  it('中断后重来：已完成的步骤保持完成，从未完成处继续', async () => {
    const tools = await makeTools();
    await tools.start.execute({ name: 'release' }, CTX);
    const test = await idOf(tools.work, '跑测试');
    await tools.update.execute({ id: test, status: 'in_progress' }, CTX);
    await tools.update.execute({ id: test, status: 'done' }, CTX);

    // 换一个实例重新读盘 —— 等价于进程重启。
    const restarted = tools.reopen();
    const items = await restarted.work.load();
    const tag = await idOf(restarted.work, '打标签');

    // 已完成的仍然是完成的（spec 的验收点）……
    expect(items.find((item) => item.title.includes('跑测试'))?.status).toBe('done');
    // ……而且约束在重启之后照样生效：这次该放行了。
    const released = await restarted.update.execute({ id: tag, status: 'in_progress' }, CTX);
    expect(released.ok).toBe(true);
  });

  it('未知流程名列出有哪些可选——模型拼错时唯一能自救的信息', async () => {
    const tools = await makeTools();

    const result = await tools.start.execute({ name: '发版' }, CTX);

    expect(result.ok).toBe(false);
    expect(result.output).toContain('release');
  });
});
