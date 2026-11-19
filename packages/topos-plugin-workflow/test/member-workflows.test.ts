import type { WorkAssignee, WorkId } from '@topos/plugin-work';
import { describe, expect, it } from 'vitest';

import { instantiateWorkflow } from '@/instantiate';
import { parseWorkflowTemplate } from '@/parse';

const prefix = '---\ndescription: 证据复核\n---\n';
const example =
  prefix +
  [
    '# 分工 [并行]',
    '## 收集证据 [成员:收集] [标识:collect]',
    '## 核对 [成员:核对] [前置:collect]',
  ].join('\n');

function plan(body: string, resolveMember?: (name: string) => WorkAssignee | undefined) {
  let id = 0;
  return instantiateWorkflow({
    template: parseWorkflowTemplate(body, 'review'),
    newId: () => `item-${++id}` as WorkId,
    ...(resolveMember === undefined ? {} : { resolveMember }),
  });
}

const member = (name: string): WorkAssignee | undefined =>
  ['收集', '核对'].includes(name)
    ? { kind: 'extension', extKind: 'fixture', params: {}, ref: name }
    : undefined;

describe('成员流程实例化', () => {
  it('把成员解析为执行者，把前置标识解析为本次生成的工作项', () => {
    const { operations, stepIds } = plan(example, member);
    expect(operations[1]).toMatchObject({ item: { parallelChildren: true } });
    expect(operations[2]).toMatchObject({
      item: { assignee: member('收集'), requiresOutput: true },
    });
    expect(operations[3]).toMatchObject({
      item: { assignee: member('核对'), requiresOutput: true, dependsOn: [stepIds[1]] },
    });
  });

  it('缺少团队、未知成员或未声明的前置都不会生成可提交的计划', () => {
    expect(() => plan(example)).toThrow();
    expect(() => plan(example.replace('成员:核对', '成员:未知'), member)).toThrow();
    expect(() => plan(example.replace('前置:collect', '前置:missing'), member)).toThrow();
  });

  it('拒绝两种执行者、前置自引用，以及成员步骤内嵌子步骤', () => {
    expect(() => plan(example.replace('标识:collect', '专家:expert'), member)).toThrow();
    expect(() =>
      plan(example.replace('标识:collect', '标识:collect] [前置:collect'), member),
    ).toThrow();
    expect(() => plan(`${example}\n### 子步骤`, member)).toThrow();
  });
});
