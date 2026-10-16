/**
 * **交给专家的那一步，专家拿到的是完整的任务说明**：标题加上模板里该步标题下的正文。
 *
 * 走真实的解析 → 实例化 → 派发层 → 子代理接手器 → 账本，只把「起子会话」换成记录入参的
 * 替身。判据是结构化的：派出去的任务说明里含有夹具正文里那一个唯一标记串。
 */
import { describe, expect, it } from 'vitest';

import type { ResolvedExpert } from '@topos/core';
import {
  createWorkExecutorRegistry,
  dispatchingWorkStore,
  type WorkId,
  type WorkItem,
} from '@topos/plugin-work';
import {
  createSubagentAdopter,
  createSubagentRegistry,
  createSubagentWorkExecutorProvider,
  subagentParamsOf,
  type SubagentSpec,
} from '@topos/plugin-subagent';

import { instantiateWorkflow } from '@/instantiate';
import { parseWorkflowTemplate } from '@/parse';

import { memoryEventStore, memoryWorkStore } from './support';

const MARKER = 'zx-only-in-step-body-7f3';

const WORKFLOW = [
  '---',
  'description: 评审',
  '---',
  '',
  '# 审一遍结算模块 [专家:reviewer]',
  '',
  `只看退款路径，标记 ${MARKER}。`,
  '',
  '# 收尾',
  '',
].join('\n');

describe('流程专家步骤的任务说明', () => {
  it('解析 → 实例化 → 推进：派给专家的任务说明含该步正文', async () => {
    const raw = memoryWorkStore(memoryEventStore());
    const launched: SubagentSpec[] = [];
    const registry = createSubagentRegistry({
      store: raw,
      lifecycleId: 'life-1',
      launch: (spec) => {
        launched.push(spec);
        return { done: new Promise(() => undefined), abort: () => undefined };
      },
    });
    const adopt = createSubagentAdopter({
      registry,
      resolveExpert: async () => ({}) as ResolvedExpert,
    });
    const executors = createWorkExecutorRegistry({
      executors: createSubagentWorkExecutorProvider(
        () => registry,
        () => adopt,
      ).create({ run: {} as never, config: {} }).executors,
      onStalled: (problem) => {
        throw new Error(`派发停摆：${problem.message}`);
      },
    });
    const work = dispatchingWorkStore({ store: raw, registry: executors });
    let seq = 0;
    const created = instantiateWorkflow({
      template: parseWorkflowTemplate(WORKFLOW, 'review'),
      newId: () => `wf-${String((seq += 1))}` as WorkId,
    });
    await work.apply(created.operations);
    const step = (await work.load()).find(
      (one: WorkItem) => subagentParamsOf(one.assignee) !== undefined,
    );

    await work.apply([{ kind: 'update', id: step?.id ?? 'missing', status: 'in_progress' }]);

    expect(launched).toHaveLength(1);
    expect(launched[0]?.task).toContain(MARKER);
    // 没有正文的那一步不带 detail。
    const plain = (await work.load()).find((one: WorkItem) => one.title === '收尾');
    expect(plain?.detail).toBeUndefined();
  });
});
