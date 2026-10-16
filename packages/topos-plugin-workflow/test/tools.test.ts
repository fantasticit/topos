/**
 * 流程两件套从模板到**强制**的整条路。
 *
 * 这里不重测解析与实例化（各自 30 / 39 条已测透），测的是接起来之后那句承诺还成不成立：
 * 「确定性从写死的代码移到树上的约束」。每一步都走产品代码——真的模板文本、
 * 真的工具调用、真的 `work/tree.ts` 判定，一处替身都不用。
 *
 * ## 与它搬走之前那一版的差别，如实写在这里
 *
 * 核心里那一版用 `work_update` 这个工具去推进后继步骤，从而观察 `[必经]` 挡不挡得住。
 * **搬出来之后拿不到它**：`createWorkTools` 不在 `@topos/core` 的转出面上（内置工具的
 * 工厂刻意不转出，装配它们是组合根的事）。于是这里改成直接调 `WorkStore.apply`——
 * 判定本来就住在 `work/tree.ts`，工具那一层只是把入参转成一条 `update` 操作。
 * 换句话说，**断言下移了一层，守着的仍是同一条不变量**；真正丢掉的只有"工具的入参
 * 校验对不对"，而那从来是 `work-tools` 自己那份用例的事。
 *
 * 这也是本次搬家暴露出来的一处形状问题，已写进报告：跨能力块的集成用例
 * （流程的标记 × 工作项的强制）搬完之后**两个包都放不下**。
 */
import { describe, expect, it } from 'vitest';

import type { Tool, ToolContext } from '@topos/core';
import type { WorkId, WorkStore } from '@topos/plugin-work';

import { parseWorkflowMeta, parseWorkflowTemplate } from '@/parse';
import { createWorkflowTools } from '@/tools';
import { type WorkflowError, type WorkflowSource } from '@/types';

import { memoryEventStore, memoryWorkStore } from './support';

const CTX = {} as ToolContext;

/** 一份真的模板。**第一步是必经的**——它就是本文件全部断言的支点。 */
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

/** 一份**带 `whenToUse`** 的流程：清单里那半句"什么时候用"的来源。 */
const AUDIT = `---
description: 上线前走查
whenToUse: 要把一个改动放到生产上时
---

# 看一遍变更
`;

/** 一份把带子步骤的步骤交给专家的流程：解析时就该被拒。 */
const DELEGATED = `---
description: 审计
---

# 审计 [专家:security]

## 审计子步
`;

interface Harness {
  readonly load: {
    execute(input: unknown, ctx: ToolContext): Promise<{ ok: boolean; output: string }>;
  };
  readonly start: {
    execute(input: unknown, ctx: ToolContext): Promise<{ ok: boolean; output: string }>;
  };
  readonly work: WorkStore;
}

function harness(store = memoryEventStore()): Harness {
  const work = memoryWorkStore(store);
  let seq = 0;
  const [load, start] = createWorkflowTools({
    newId: () => `wf-${String((seq += 1))}` as WorkId,
    source: source({ release: RELEASE }),
    work,
  });
  return { load: load as Harness['load'], start: start as Harness['start'], work };
}

describe('流程工具类别', () => {
  it('插件声明读写效果，未分类的清单工具保持 other', () => {
    const tools = createWorkflowTools({
      newId: () => 'wf-1' as WorkId,
      source: source({ release: RELEASE }),
      work: memoryWorkStore(memoryEventStore()),
    });

    expect(tools.map((tool) => [tool.name, tool.kind ?? 'other'])).toEqual([
      ['workflow_load', 'read'],
      ['workflow_start', 'write'],
      ['workflow_list', 'other'],
    ]);
  });
});

/** 按标题找出那一项的标识——用例不该假设标识长什么样。 */
async function idOf(work: WorkStore, title: string): Promise<WorkId> {
  const found = (await work.load()).find((item) => item.title.includes(title));
  return found?.id ?? ('' as WorkId);
}

/** 把一项推进到进行中。走 `apply`，判定仍是 `work/tree.ts` 那一份。 */
function advance(work: WorkStore, id: WorkId): ReturnType<WorkStore['apply']> {
  return work.apply([{ kind: 'update', id, status: 'in_progress' }]);
}

/**
 * 一份**真的按 frontmatter 解析**的来源，与 Node 那一份同规矩（`list()` 只交元数据）。
 * 手写元数据的话，"描述与适用时机确实从模板里来"这件事就没人守了。
 */
function metaSource(entries: Readonly<Record<string, string>>): WorkflowSource {
  return {
    async list() {
      return Object.entries(entries).map(([name, body]) => parseWorkflowMeta(body, name));
    },
    async load(name) {
      return entries[name] ?? null;
    },
  };
}

function listToolOf(entries: Readonly<Record<string, string>>): Tool {
  const found = createWorkflowTools({
    newId: () => 'wf-1' as WorkId,
    source: metaSource(entries),
    work: memoryWorkStore(memoryEventStore()),
  }).find((tool) => tool.name === 'workflow_list');
  if (found === undefined) {
    throw new Error('工具面里没有 workflow_list');
  }
  return found;
}

/**
 * **`workflow_list`：不必先知道任何一个流程名，就问得出全部。**
 *
 * 在它之前，发现流程的唯一路是「随便给一个名字调 `workflow_load`，看它把可用清单
 * 列在错误里」——一条**要先猜对形状、且以一次失败为代价**的路。而
 * `56-skills` / `66-subagent` 两节早已把目录从提示词里撤走、改成按需检索
 * （`Skill` 不给 `name` 即列清单、零入参的 `subagent_experts`），流程这一档没跟上。
 */
describe('workflow_list', () => {
  it('列出每份流程的名字、描述与适用时机——只有名字模型只能靠猜', async () => {
    const result = await listToolOf({ release: RELEASE, audit: AUDIT }).execute({}, CTX);

    expect(result.ok).toBe(true);
    expect(result.output).toContain('release');
    expect(result.output).toContain('发版流程');
    expect(result.output).toContain('audit');
    expect(result.output).toContain('上线前走查');
    // 「什么时候用」是模型决定取不取正文的依据，不能只给名字。
    expect(result.output).toContain('要把一个改动放到生产上时');
  });

  /** **不必先知道名字**：空入参就问得出全部。这条才是"发现"，而不是"确认"。 */
  it('不需要任何入参', () => {
    expect(listToolOf({ release: RELEASE }).inputSchema.required ?? []).toEqual([]);
  });

  it('一份流程都没登记时说的是状态本身，不是一段空白', async () => {
    const result = await listToolOf({}).execute({}, CTX);

    expect(result.ok).toBe(true);
    expect(result.output).toContain('还没有登记任何流程');
  });

  /**
   * **清单里只放元数据，不放正文。** 放了正文，"先看清单再决定取不取"这一步就没有了，
   * 而每份正文都挤占上下文——那正是渐进加载要避免的事。
   */
  it('正文一个字都不在清单里', async () => {
    const result = await listToolOf({ release: RELEASE }).execute({}, CTX);

    expect(result.output).not.toContain('红着就不许往下走');
  });
});

describe('流程的一整条路', () => {
  it('加载正文 → 实例化 → 必经挡住后继 → 完成后放行', async () => {
    const tools = harness();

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
    const blocked = await advance(tools.work, tag);
    expect(blocked.ok).toBe(false);
    expect(blocked.ok ? '' : blocked.code).toBe('required-pending');

    // 四、把必经步骤做完，后继放行。
    await advance(tools.work, test);
    await tools.work.apply([{ kind: 'update', id: test, status: 'done' }]);

    expect((await advance(tools.work, tag)).ok).toBe(true);
  });

  it('必经步骤失败同样挡住后继——"必经"说的是必须完成，不是必须收尾', async () => {
    const tools = harness();
    await tools.start.execute({ name: 'release' }, CTX);
    const tag = await idOf(tools.work, '打标签');
    const test = await idOf(tools.work, '跑测试');

    await advance(tools.work, test);
    await tools.work.apply([{ kind: 'update', id: test, status: 'failed' }]);
    const blocked = await advance(tools.work, tag);

    expect(blocked.ok).toBe(false);
    expect(blocked.ok ? '' : blocked.code).toBe('required-pending');
  });

  it('中断后重来：已完成的步骤保持完成，约束照样生效', async () => {
    const store = memoryEventStore();
    const tools = harness(store);
    await tools.start.execute({ name: 'release' }, CTX);
    const test = await idOf(tools.work, '跑测试');
    await advance(tools.work, test);
    await tools.work.apply([{ kind: 'update', id: test, status: 'done' }]);

    // 换一个实例重新读同一条流 —— 等价于进程重启。
    const restarted = memoryWorkStore(store);
    const items = await restarted.load();
    const tag = await idOf(restarted, '打标签');

    expect(items.find((item) => item.title.includes('跑测试'))?.status).toBe('done');
    expect((await advance(restarted, tag)).ok).toBe(true);
  });

  it('未知流程名列出有哪些可选——模型拼错时唯一能自救的信息', async () => {
    const tools = harness();

    const result = await tools.start.execute({ name: '发版' }, CTX);

    expect(result.ok).toBe(false);
    expect(result.output).toContain('release');
  });

  /**
   * **整批不落地。** 模板自身不合法时（这里是层级跳跃），一条工作项都不许留下来——
   * 半棵树比没有树糟得多：模型会对着一棵它没打算要的子树继续推进。
   */
  it('模板不合法时一条工作项都不落地', async () => {
    const work = memoryWorkStore(memoryEventStore());
    let seq = 0;
    const [, start] = createWorkflowTools({
      newId: () => `wf-${String((seq += 1))}` as WorkId,
      source: source({ broken: '# 顶层\n\n### 跳了一层\n' }),
      work,
    });

    const result = await (start as Harness['start']).execute({ name: 'broken' }, CTX);

    expect(result.ok).toBe(false);
    expect(await work.load()).toEqual([]);
  });

  it('带子步骤的 [专家:x] 模板经 workflow_start 同样被拒、一条都不落地', async () => {
    const work = memoryWorkStore(memoryEventStore());
    let seq = 0;
    const [, start] = createWorkflowTools({
      newId: () => `wf-${String((seq += 1))}` as WorkId,
      source: source({ delegated: DELEGATED }),
      work,
    });

    const result = await (start as Harness['start']).execute({ name: 'delegated' }, CTX);

    expect(result.ok).toBe(false);
    // 与解析层是**同一个拒绝**：码与原因原样抬出来，不另说一遍。
    const parsed = (() => {
      try {
        parseWorkflowTemplate(DELEGATED, 'delegated');
      } catch (error) {
        return error as WorkflowError;
      }
      throw new Error('解析应当拒绝这份模板');
    })();
    expect(parsed.code).toBe('workflow-invalid');
    expect(result.output).toBe(`${parsed.code}：${parsed.message}`);
    expect(await work.load()).toEqual([]);
  });

  /**
   * **树拒绝时也要如实失败。**
   *
   * 上一条走的是解析失败（模板自己不合法），这一条走的是**落盘被拒**——模板没毛病，
   * 挂载点不存在。两条路的判定在两个不同的地方（`parseWorkflowTemplate` 抛错 vs
   * `WorkStore.apply` 返回 `ok:false`），因此必须各有一条用例。
   *
   * 这一条是变异检验逼出来的：把 `if (!applied.ok)` 改成 `if (false)`（把落盘失败
   * 当成功报给模型）时，此前**一条用例都没红**——搬家之前那份集成用例同样没覆盖它。
   * 模型会拿到「已按流程 release 建出 2 个步骤」，然后对着一棵根本不存在的子树推进。
   */
  it('挂载点不存在时如实失败，不谎报"已建出"', async () => {
    const tools = harness();

    const result = await tools.start.execute({ name: 'release', parentId: '不存在的项' }, CTX);

    expect(result.ok).toBe(false);
    expect(result.output).toContain('parent-missing');
    expect(await tools.work.load()).toEqual([]);
  });
});
