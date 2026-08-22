/**
 * `subagent_experts`：**派之前问「有谁可派」的那条路**。
 *
 * 它是「专家名单从系统提示词里撤掉」之后模型发现专家的唯一入口。撤名单省下的是
 * 每一轮 7 KB 多的字节；如果换来的是"模型再也不知道有谁"，那不是省钱，是把功能删了。
 *
 * ## 为什么不靠 `subagent_start` 拼错名字那条报错
 *
 * 那条路曾经是一次**假成功**：名字不存在时 `subagent_start` 照样返回"已起子代理 #…"，
 * 专家解析发生在异步的执行里，可选项要等一整轮之后随失败报告回来，树上还落下一条
 * failed 的工作项。**那个缺陷已经修掉**（解析提到了建容器之前，见
 * `subagent-unknown-expert.test.ts`），但它替代不了这一条：它仍然是**确认**的路，
 * 前提是手里先有一个名字，而判据是**不必先知道任何名字就能问出全部**。
 */
import { describe, expect, it } from 'vitest';

import type { ToolContext } from '@core/tools/types';
import type { ExpertSource, ResolvedExpert } from '@core/expert/types';

import { createSubagentTools } from '@/tools';

const CTX = {} as ToolContext;

const CONFIGS: Readonly<Record<string, string>> = {
  architect: JSON.stringify({
    name: 'architect',
    description: '把一堆需求拆成一份能落地的结构。',
    tools: ['Read'],
    mode: 'read-only',
  }),
  scout: JSON.stringify({
    name: 'scout',
    description: '大范围检索，只读。',
    tools: ['Read'],
    mode: 'read-only',
  }),
};

function experts(names: readonly string[] = ['architect', 'scout']): ExpertSource {
  return {
    list: async () => names,
    load: async (name: string) => CONFIGS[name] ?? null,
  };
}

function toolNamed(name: string, source: ExpertSource) {
  const found = createSubagentTools({
    registry: {} as never,
    work: {} as never,
    newId: () => 'x',
    experts: source,
    // 本文件只问"有谁可派"，一次都不派人——解析器在这条路上碰不到。
    resolveExpert: async () => ({}) as ResolvedExpert,
  }).find((tool) => tool.name === name);
  if (found === undefined) {
    throw new Error(`工具面里没有 ${name}`);
  }
  return found;
}

describe('subagent_experts', () => {
  it('列出每位专家的名字与适用时机——只有名字模型只能靠猜', async () => {
    const result = await toolNamed('subagent_experts', experts()).execute({}, CTX);

    expect(result.ok).toBe(true);
    expect(result.output).toContain('architect');
    expect(result.output).toContain('把一堆需求拆成一份能落地的结构');
    expect(result.output).toContain('scout');
    expect(result.output).toContain('大范围检索');
  });

  /** **不必先知道名字**：空入参就问得出全部。这条才是"发现"，而不是"确认"。 */
  it('不需要任何入参', () => {
    expect(toolNamed('subagent_experts', experts()).inputSchema.required ?? []).toEqual([]);
  });

  it('一位专家都没登记时说的是状态本身，不是一段空白', async () => {
    const result = await toolNamed('subagent_experts', experts([])).execute({}, CTX);

    expect(result.ok).toBe(true);
    expect(result.output).toContain('还没有登记任何专家');
  });
});
