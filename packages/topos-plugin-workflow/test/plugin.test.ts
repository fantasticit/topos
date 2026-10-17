/**
 * 插件接进一次运行的那一件东西：`workflowToolExtension`。
 *
 * 这是**搬家真正新增的代码**（其余四个模块一个字节都没改），因此判据要落在它自己
 * 承担的三件事上：降级的形态、标识生成器的性质、以及"拿到的存储原样用出去"。
 *
 * 搬走之前这三件事分别由 `composition/tools.ts` 里那个 `workflowTools` 函数的
 * 三行代码承担（`config.workflow === undefined || store === undefined` 的短路、
 * `${run.runId}-wf-${seq}` 的兜底、`config.workflow.newId ??` 的覆盖）。
 * 它们此前**一条用例都没有**——`workflow-wiring.test.ts` 测的是"工具表里有没有那两个
 * 名字"，短路的另一半（有 workflow 没有 work）碰巧被覆盖到，而标识生成那两行
 * 全仓零断言。搬出来顺带把这个洞补上。
 */
import { describe, expect, it } from 'vitest';

import type { RunContext, ToolExtensionContext } from '@topos/core';
import { WORK_CONFIG_KEY, type WorkId, type WorkStore } from '@topos/plugin-work';

import { WORKFLOW_TOOL_NAMES } from '@/tools';
import type { WorkflowSource } from '@/types';
import { workflowToolExtension } from '@/plugin';

import { memoryEventStore, memoryWorkStore } from './support';

/** 一份最小但**合法**的模板：本文件验装配与标识，解析有它自己那 30 条用例。 */
const REVIEW = `---
description: 走查一遍
---

# 读一遍
`;

function stubSource(): WorkflowSource {
  return {
    list: async () => [{ name: 'review', description: '走查一遍' }],
    load: async (name) => (name === 'review' ? REVIEW : null),
  };
}

/**
 * 一份最小的贡献上下文。
 *
 * `run` 只被读一个 `runId`（缺省生成器要它），因此这里刻意不去装配一个真的
 * `RunContext`——那要四层作用域全起一遍，而本文件一条断言都用不上它们。
 */
/**
 * 一份最小的贡献上下文。
 *
 * 存储不再由 core 递（`ToolExtensionContext.workStore` 随工作项外置一起没了），
 * 改成**把它放进配置口袋**——本包随后经 `workStoreFor(run, config)` 去取那一份。
 * 判据因此仍然落在"拿不拿得到存储"上，只是问的人换了。
 */
function context(workStore?: WorkStore, runId = 'run-7'): ToolExtensionContext {
  return {
    run: { runId } as unknown as RunContext,
    config: {
      ...(workStore === undefined
        ? {}
        : { extensions: { [WORK_CONFIG_KEY]: { store: workStore } } }),
    } as unknown as ToolExtensionContext['config'],
    knownToolNames: () => [],
    expertToolNames: () => undefined,
  };
}

function work(): WorkStore {
  return memoryWorkStore(memoryEventStore());
}

describe('流程的工具贡献', () => {
  it('有工作项存储就装上两件套', () => {
    const tools = workflowToolExtension({ source: stubSource() })(context(work()));

    expect(tools.map((tool) => tool.name)).toEqual([...WORKFLOW_TOOL_NAMES]);
  });

  /**
   * **没有工作项就整块不装**，与它此前住在核心里时逐字同义。
   *
   * 判据是"返回空表"而不是"抛错"：`workflow_start` 干的事就是把模板落成一棵工作项
   * 子树，没有落点时装上它，模型每次调用都会撞在一次写不进去的写入上——而那比
   * "这次部署没有流程"难查得多。降级形态照 `preview.seam` 那条样板。
   */
  it('没有工作项存储就整块不装，且不抛错', () => {
    const extension = workflowToolExtension({ source: stubSource() });

    expect(extension(context())).toEqual([]);
  });
});

/** 真跑一次 `workflow_start`，把落进树里的标识取出来。**不偷看内部闭包。** */
async function startedIds(store: WorkStore, runId: string): Promise<readonly WorkId[]> {
  const tools = workflowToolExtension({ source: stubSource() })(context(store, runId));
  const start = tools.find((tool) => tool.name === 'workflow_start');
  await start?.execute({ name: 'review' }, {} as never);
  return (await store.load()).map((item) => item.id);
}

describe('工作项标识的缺省生成', () => {
  /**
   * 缺省生成器**带运行标识**，而且序号在一次贡献里连续。
   *
   * 只用序号的话，同一个工作区里两次运行各自从 1 开始，第二次实例化的第一条就会撞上
   * 第一次那条的标识——落进树里得到一条 `duplicate-id`，而那时已经分不清是谁生成的了。
   */
  it('跨运行不撞：标识里带着运行标识', async () => {
    const shared = memoryEventStore();

    const first = await startedIds(memoryWorkStore(shared), 'run-a');
    const second = await startedIds(memoryWorkStore(shared), 'run-b');

    expect(first.length).toBeGreaterThan(0);
    // 第二次的每一条都是新的：撞了的话 `apply` 会整批被拒，树里根本不会多出东西。
    expect(second.length).toBe(first.length * 2);
    expect(new Set(second).size).toBe(second.length);
  });

  /** 宿主自己有一套编号规则时接得过去——这条此前零断言。 */
  it('宿主给了生成器就用宿主那一份', async () => {
    const store = memoryWorkStore(memoryEventStore());
    let seq = 0;
    const tools = workflowToolExtension({
      newId: () => () => `host-${String((seq += 1))}` as WorkId,
      source: stubSource(),
    })(context(store, 'run-7'));

    await tools
      .find((tool) => tool.name === 'workflow_start')
      ?.execute({ name: 'review' }, {} as never);

    expect((await store.load()).every((item) => item.id.startsWith('host-'))).toBe(true);
  });
});
